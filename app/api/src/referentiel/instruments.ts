import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { contient } from '../noyau/recherche.js';
import { decouper, historique } from '../portefeuille/lecture.js';
import { auditer, historiser } from '../securite/depot.js';
import { depuisLigne, inserer, mettreAJour, tracerModification, verifierListe, versColonnes, type Correspondance } from './ecriture.js';

/** Onglets du référentiel des instruments (EXF-292). */
export const TYPES_TITRE = ['OBL', 'ACT', 'BON', 'OPC', 'DRO', 'DAT'] as const;
export type TypeTitre = (typeof TYPES_TITRE)[number];
/** Statuts d'un titre (EXD-020) ; INACTIF = désactivé. */
export const STATUTS_TITRE = ['ACTIF', 'SUSPENDU', 'ECHU', 'INACTIF'] as const;
export type StatutTitre = (typeof STATUTS_TITRE)[number];
/** Énumérations lues par les calculs : elles ne sont pas des listes administrables. */
export const TYPES_MARCHE = ['MARCHE_FINANCIER', 'MARCHE_MONETAIRE'] as const;
export const TYPES_COUPON = ['FIXE', 'VARIABLE', 'ZERO_COUPON'] as const;
export const BASES_CALCUL = ['EXACT_365', 'EXACT_366', 'EXACT_360', '30_360'] as const;
export const BASES_GENERATION = ['BASE_360_360', 'BASE_365_360', 'BASE_365_365'] as const;
export const CONVENTIONS_BON = ['PRECOMPTE', 'IN_FINE'] as const;
export const TYPES_DIFFERE = ['PARTIEL', 'TOTAL'] as const;
export const REPARTITIONS = ['NOMINAL', 'QUANTITE'] as const;

const TITRE: Correspondance = {
  code: 'code', codeIsin: 'code_isin', codeInterne: 'code_interne', libelle: 'libelle', categorieTitre: 'categorie_titre',
  idEmetteur: 'id_emetteur', idMarche: 'id_marche', idSocieteDepositaire: 'id_societe_depositaire', codeDevise: 'code_devise',
  valeurNominale: 'valeur_nominale', coursSouscription: 'cours_souscription', estCote: 'est_cote', estFacture: 'est_facture',
  conserveDepositaire: 'conserve_depositaire', titrePrive: 'titre_prive', dateEmission: 'date_emission',
  dateInsertion: 'date_insertion', dateCotation: 'date_cotation', dateFin: 'date_fin',
};
const OBLIGATION: Correspondance = {
  typeMarche: 'type_marche', modeAmortissement: 'mode_amortissement', typeCoupon: 'type_coupon', tauxBrut: 'taux_brut',
  tauxIrcm: 'taux_ircm', tauxNet: 'taux_net', baseCalculInterets: 'base_calcul_interets', periodicite: 'periodicite',
  nombrePeriodes: 'nombre_periodes', nombreDifferes: 'nombre_differes', typeDiffere: 'type_differe',
  repartitionAmortissement: 'repartition_amortissement', montantEmis: 'montant_emis',
  dateJouissance: 'date_jouissance', dateEcheance: 'date_echeance', dateLimiteSouscription: 'date_limite_souscription',
  baseGenerationTableau: 'base_generation_tableau', decote: 'decote', volumeMin: 'volume_min', volumeMax: 'volume_max',
};
const BON: Correspondance = {
  montantEmis: 'montant_emis', dureeJours: 'duree_jours', tauxInteret: 'taux_interet', conventionTaux: 'convention_taux',
  dateDebut: 'date_debut', dateFin: 'date_fin', baseCalculInterets: 'base_calcul_interets',
};

type Valeurs = Record<string, string | number | boolean | null>;
export interface SaisieTitre {
  titre: Valeurs & { code: string; libelle: string; codeIsin: string | null };
  obligation?: Valeurs;
  bon?: Valeurs;
}

/** Champs obligatoires de la fiche d'une obligation (EXD-020). */
const OBLIGATOIRES_OBLIGATION: [string, 'titre' | 'obligation', string][] = [
  ['idMarche', 'titre', 'Marché boursier'], ['codeIsin', 'titre', 'Code ISIN'], ['idEmetteur', 'titre', 'Émetteur'],
  ['valeurNominale', 'titre', 'Valeur nominale'], ['typeMarche', 'obligation', 'Type de marché'],
  ['montantEmis', 'obligation', 'Montant émis'], ['tauxBrut', 'obligation', 'Taux brut'], ['tauxIrcm', 'obligation', 'Taux IRCM'],
  ['dateJouissance', 'obligation', 'Date de jouissance'], ['nombrePeriodes', 'obligation', 'Nombre d’échéances'],
  ['nombreDifferes', 'obligation', 'Nombre de différés'], ['typeDiffere', 'obligation', 'Type de différé'],
  ['modeAmortissement', 'obligation', 'Mode d’amortissement'], ['periodicite', 'obligation', 'Périodicité'],
  ['baseCalculInterets', 'obligation', 'Base de calcul des intérêts'],
  ['baseGenerationTableau', 'obligation', 'Base de génération du tableau'],
];

const TABLE = 'referentiel.titre';

export interface FiltreTitres {
  type: TypeTitre;
  vue: 'ACTIFS' | 'ECHUS' | 'INACTIFS' | 'TOUS';
  typeMarche?: (typeof TYPES_MARCHE)[number];
  recherche?: string;
  page: number;
}

const STATUTS_VUE: Record<FiltreTitres['vue'], string[] | null> = {
  ACTIFS: ['ACTIF', 'SUSPENDU'],
  ECHUS: ['ECHU'],
  INACTIFS: ['INACTIF'],
  TOUS: null,
};

export async function listerTitres(ex: Executant, f: FiltreTitres) {
  const r = await requete(ex)
    .input('type', sql.NVarChar(64), f.type)
    .input('statuts', sql.NVarChar(200), STATUTS_VUE[f.vue] ? JSON.stringify(STATUTS_VUE[f.vue]) : null)
    .input('typeMarche', sql.NVarChar(64), f.typeMarche ?? null)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(t.id AS INT) AS id, t.code, t.code_isin AS codeIsin, t.libelle, t.type_titre AS typeTitre, t.statut,
             t.est_cote AS estCote, COALESCE(s.sigle, s.raison_sociale) AS emetteur, m.libelle AS marche,
             o.type_marche AS typeMarche, o.taux_brut AS tauxBrut, CONVERT(CHAR(10), COALESCE(o.date_echeance, t.date_fin), 23) AS echeance,
             (SELECT COUNT(*) FROM tenue.position p WHERE p.id_titre = t.id AND p.quantite <> 0) AS detenteurs
      FROM referentiel.titre t
      LEFT JOIN referentiel.emetteur e ON e.id = t.id_emetteur
      LEFT JOIN referentiel.societe s ON s.id = e.id_societe
      LEFT JOIN referentiel.marche m ON m.id = t.id_marche
      LEFT JOIN referentiel.titre_obligataire o ON o.id_titre = t.id
      WHERE t.type_titre = @type
        AND (@statuts IS NULL OR t.statut IN (SELECT value FROM OPENJSON(@statuts)))
        AND (@typeMarche IS NULL OR o.type_marche = @typeMarche)
        AND (@motif IS NULL OR t.code LIKE @motif ESCAPE N'\\' OR t.code_isin LIKE @motif ESCAPE N'\\'
             OR t.libelle LIKE @motif ESCAPE N'\\' OR s.raison_sociale LIKE @motif ESCAPE N'\\')
      ORDER BY t.code
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((t) => ({ ...t, estCote: Boolean(t.estCote) })));
}

/** Nombre de titres par onglet, pour les compteurs de l'écran. */
export async function compterTitres(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT t.type_titre AS type, o.type_marche AS typeMarche, t.statut, COUNT(*) AS n
    FROM referentiel.titre t LEFT JOIN referentiel.titre_obligataire o ON o.id_titre = t.id
    GROUP BY t.type_titre, o.type_marche, t.statut`);
  return r.recordset as { type: string; typeMarche: string | null; statut: string; n: number }[];
}

export async function ficheTitre(ex: Executant, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT t.*, COALESCE(s.sigle, s.raison_sociale) AS emetteur, m.libelle AS marche, d.raison_sociale AS depositaire,
           (SELECT COUNT(*) FROM tenue.position p WHERE p.id_titre = t.id AND p.quantite <> 0) AS detenteurs,
           (SELECT SUM(p.quantite) FROM tenue.position p WHERE p.id_titre = t.id) AS quantiteTotale
    FROM referentiel.titre t
    LEFT JOIN referentiel.emetteur e ON e.id = t.id_emetteur
    LEFT JOIN referentiel.societe s ON s.id = e.id_societe
    LEFT JOIN referentiel.marche m ON m.id = t.id_marche
    LEFT JOIN referentiel.societe d ON d.id = t.id_societe_depositaire
    WHERE t.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  const t = r.recordset[0]!;
  const details = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT o.* FROM referentiel.titre_obligataire o WHERE o.id_titre = @id;
    SELECT b.* FROM referentiel.titre_bon b WHERE b.id_titre = @id;
    SELECT TOP (1) CONVERT(CHAR(10), s.date_seance, 23) AS dateSeance, c.cours_cloture AS cours,
           c.cours_cloture_pourcentage AS coursPourcentage
    FROM referentiel.cours_titre c JOIN tenue.seance s ON s.id = c.id_seance
    WHERE c.id_titre = @id AND c.valide = 1 AND (c.cours_cloture > 0 OR c.cours_cloture_pourcentage > 0)
    ORDER BY s.date_seance DESC;
    SELECT TOP (1) version, statut, (SELECT COUNT(*) FROM referentiel.titre_echeancier e WHERE e.id_tableau_amortissement = a.id) AS echeances
    FROM referentiel.titre_tableau_amortissement a WHERE a.id_titre = @id ORDER BY CASE WHEN statut = N'VALIDE' THEN 0 ELSE 1 END, version DESC;`);
  const [obligation, bon, cours, tableau] = details.recordsets as Record<string, unknown>[][];
  return {
    id,
    typeTitre: t.type_titre as TypeTitre,
    statut: t.statut as StatutTitre,
    ...depuisLigne(t, TITRE),
    emetteur: t.emetteur ?? null,
    marche: t.marche ?? null,
    depositaire: t.depositaire ?? null,
    detenteurs: Number(t.detenteurs),
    quantiteTotale: t.quantiteTotale === null ? null : Number(t.quantiteTotale),
    obligation: obligation?.[0] ? depuisLigne(obligation[0], OBLIGATION) : null,
    bon: bon?.[0] ? depuisLigne(bon[0], BON) : null,
    dernierCours: cours?.[0] ?? null,
    tableauAmortissement: tableau?.[0] ?? null,
    creeLe: t.cree_le as Date,
    creePar: (t.cree_par as string | null) ?? null,
    modifieLe: (t.modifie_le as Date | null) ?? null,
    modifiePar: (t.modifie_par as string | null) ?? null,
    reprisAtlantis: t.legacy_id_atlantis !== null,
  };
}

/** Taux net d'une obligation : taux brut diminué de l'IRCM (RGM-083). */
export const tauxNet = (brut: number | null, ircm: number | null) =>
  brut === null || ircm === null ? null : Math.round(brut * (1 - ircm / 100) * 1e6) / 1e6;

async function controler(ex: Executant, type: TypeTitre, s: SaisieTitre, saufId: number | null) {
  if (type === 'OBL') {
    const manquants = OBLIGATOIRES_OBLIGATION.filter(([champ, bloc]) => {
      const v = bloc === 'titre' ? s.titre[champ] : s.obligation?.[champ];
      return v === null || v === undefined || v === '';
    }).map(([, , libelle]) => libelle);
    if (manquants.length) {
      throw new ErreurMetier(400, 'CHAMPS_OBLIGATOIRES', 'Champs obligatoires d’une obligation (EXD-020) :', [manquants.join(', ')]);
    }
  }
  const t = s.titre;
  if (t.dateEmission && t.dateFin && String(t.dateFin) < String(t.dateEmission)) {
    throw new ErreurMetier(400, 'DATES_INCOHERENTES', 'La date de fin précède la date d’émission.');
  }
  const o = s.obligation;
  if (o?.dateJouissance && o.dateEcheance && String(o.dateEcheance) <= String(o.dateJouissance)) {
    throw new ErreurMetier(400, 'DATES_INCOHERENTES', 'L’échéance doit suivre la date de jouissance.');
  }
  if (type === 'OBL' && o) {
    const mode = o.modeAmortissement;
    if (mode !== 'IFN' && Number(o.nombreDifferes) >= Number(o.nombrePeriodes)) {
      throw new ErreurMetier(400, 'PERIODES_INCOHERENTES', 'Le nombre de différés doit être inférieur au nombre d’échéances (RGM-142).');
    }
    if (mode === 'IFN' && Number(o.nombreDifferes) > 0 && o.typeDiffere === 'TOTAL') {
      throw new ErreurMetier(400, 'DIFFERE_TOTAL_IN_FINE', 'Le différé total n’est pas admis pour une obligation in fine (RGM-143).');
    }
    if (mode === 'ACS' && !o.repartitionAmortissement) {
      throw new ErreurMetier(400, 'CHAMPS_OBLIGATOIRES', 'Annuités constantes : indiquez la répartition de l’amortissement (EXD-023).');
    }
  }
  if (o?.volumeMin != null && o.volumeMax != null && Number(o.volumeMax) < Number(o.volumeMin)) {
    throw new ErreurMetier(400, 'VOLUMES_INCOHERENTS', 'Le volume maximum est inférieur au volume minimum.');
  }

  const doublon = await requete(ex)
    .input('code', sql.NVarChar(50), t.code)
    .input('isin', sql.NVarChar(50), t.codeIsin)
    .input('id', sql.BigInt, saufId).query(`
      SELECT TOP (1) code, CASE WHEN code = @code THEN N'symbole' ELSE N'ISIN' END AS champ
      FROM referentiel.titre WITH (UPDLOCK, HOLDLOCK)
      WHERE (code = @code OR (@isin IS NOT NULL AND code_isin = @isin)) AND (@id IS NULL OR id <> @id)`);
  if (doublon.recordset.length) {
    const d = doublon.recordset[0]!;
    throw new ErreurMetier(409, 'TITRE_EXISTANT', `Ce ${d.champ} est déjà utilisé par le titre ${d.code}.`);
  }

  const refs = await requete(ex)
    .input('e', sql.BigInt, t.idEmetteur ?? null)
    .input('m', sql.BigInt, t.idMarche ?? null)
    .input('id', sql.BigInt, saufId)
    .input('d', sql.BigInt, t.idSocieteDepositaire ?? null)
    .input('dev', sql.NVarChar(3), t.codeDevise ?? null).query(`
      SELECT CASE WHEN @e IS NULL OR EXISTS (SELECT 1 FROM referentiel.emetteur WHERE id = @e) THEN 1 ELSE 0 END AS e,
             CASE WHEN @m IS NULL OR EXISTS (SELECT 1 FROM referentiel.marche WHERE id = @m) THEN 1 ELSE 0 END AS m,
             CASE WHEN @m IS NULL OR EXISTS (SELECT 1 FROM referentiel.marche WHERE id = @m AND actif = 1)
                    OR EXISTS (SELECT 1 FROM referentiel.titre WHERE id = @id AND id_marche = @m) THEN 1 ELSE 0 END AS mActif,
             CASE WHEN @d IS NULL OR EXISTS (SELECT 1 FROM referentiel.societe_role WHERE id_societe = @d AND role = N'DEPOSITAIRE') THEN 1 ELSE 0 END AS d,
             CASE WHEN @dev IS NULL OR EXISTS (SELECT 1 FROM referentiel.devise WHERE code_iso = @dev) THEN 1 ELSE 0 END AS dev`);
  const ok = refs.recordset[0]!;
  if (!ok.e) throw new ErreurMetier(400, 'EMETTEUR_INCONNU', 'Émetteur introuvable.');
  if (!ok.m) throw new ErreurMetier(400, 'MARCHE_INCONNU', 'Marché introuvable.');
  if (!ok.mActif) throw new ErreurMetier(400, 'MARCHE_INACTIF', 'Ce marché est désactivé : il n’accepte plus de nouveaux titres.');
  if (!ok.d) throw new ErreurMetier(400, 'DEPOSITAIRE_INCONNU', 'Ce dépositaire n’est pas déclaré comme tel.');
  if (!ok.dev) throw new ErreurMetier(400, 'DEVISE_INCONNUE', 'Devise inconnue.');

  await verifierListe(ex, 'CATEGORIE_TITRE', t.categorieTitre as string | null, 'Catégorie');
  await verifierListe(ex, 'MODE_AMORTISSEMENT', o?.modeAmortissement as string | null, 'Mode d’amortissement');
  await verifierListe(ex, 'PERIODICITE', o?.periodicite as string | null, 'Périodicité');
}

const avecTauxNet = (o: Valeurs | undefined) =>
  o ? { ...o, tauxNet: tauxNet((o.tauxBrut as number | null) ?? null, (o.tauxIrcm as number | null) ?? null) } : undefined;

export async function creerTitre(tx: sql.Transaction, auteur: Auteur, type: TypeTitre, s: SaisieTitre) {
  await controler(tx, type, s, null);
  const id = await inserer(tx, TABLE, { ...versColonnes(s.titre, TITRE), type_titre: type, statut: 'ACTIF' }, auteur);
  const obligation = type === 'OBL' ? avecTauxNet(s.obligation) : undefined;
  if (obligation) await inserer(tx, 'referentiel.titre_obligataire', { id_titre: id, ...versColonnes(obligation, OBLIGATION) }, auteur, false);
  if (type === 'BON' && s.bon) await inserer(tx, 'referentiel.titre_bon', { id_titre: id, ...versColonnes(s.bon, BON) }, auteur, false);
  if (type === 'DAT') await inserer(tx, 'referentiel.titre_dat', { id_titre: id }, auteur, false);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'TITRE_CREE', entite: TABLE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { code: s.titre.code, type },
  });
  await historiser(tx, idEv, TABLE, id, {}, versColonnes(s.titre, TITRE));
  return ficheTitre(tx, id);
}

/** Modification d'un titre ; le type ne change pas. Chaque colonne changée entre à l'historique (EXD-033). */
export async function modifierTitre(tx: sql.Transaction, auteur: Auteur, id: number, s: SaisieTitre) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`SELECT type_titre FROM referentiel.titre WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  const type = r.recordset[0]!.type_titre as TypeTitre;
  await controler(tx, type, s, id);

  const lignes = [];
  const apresTitre = versColonnes(s.titre, TITRE);
  const t = (await mettreAJour(tx, TABLE, 'id', id, apresTitre, auteur))!;
  lignes.push({ table: TABLE, id, avant: t.avant, apres: apresTitre, changees: t.changees });

  const blocs: [string, Correspondance, Valeurs | undefined][] = [
    ['referentiel.titre_obligataire', OBLIGATION, type === 'OBL' ? avecTauxNet(s.obligation) : undefined],
    ['referentiel.titre_bon', BON, type === 'BON' ? s.bon : undefined],
  ];
  for (const [table, c, valeurs] of blocs) {
    if (!valeurs) continue;
    const apres = versColonnes(valeurs, c);
    const maj = await mettreAJour(tx, table, 'id_titre', id, apres, auteur);
    if (maj) lignes.push({ table, id, avant: maj.avant, apres, changees: maj.changees });
    else {
      await inserer(tx, table, { id_titre: id, ...apres }, auteur, false);
      lignes.push({ table, id, avant: {}, apres, changees: Object.keys(apres) });
    }
  }
  await tracerModification(tx, auteur, 'TITRE_MODIFIE', TABLE, id, lignes, { code: s.titre.code });
  return ficheTitre(tx, id);
}

/** Suspendre, déclarer échu, désactiver ou réactiver un titre (EXF-292) ; motif obligatoire. */
export async function changerStatutTitre(tx: sql.Transaction, auteur: Auteur, id: number, statut: StatutTitre, motif: string) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`SELECT code, statut FROM referentiel.titre WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  const { code, statut: avant } = r.recordset[0]!;
  if (avant === statut) throw new ErreurMetier(409, 'STATUT_INCHANGE', `Le titre ${code} est déjà au statut ${statut}.`);
  await requete(tx).input('id', sql.BigInt, id).input('s', sql.NVarChar(32), statut).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE referentiel.titre SET statut = @s, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'TITRE_STATUT_MODIFIE', entite: TABLE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { code, avant, apres: statut, motif },
  });
  await historiser(tx, idEv, TABLE, id, { statut: avant }, { statut });
  return ficheTitre(tx, id);
}

export const historiqueTitre = (ex: Executant, id: number, page: number) =>
  historique(ex, page, (r) => r.input('id', sql.BigInt, id), `
    SELECT N'referentiel.titre', @id UNION ALL SELECT N'referentiel.titre_obligataire', @id
    UNION ALL SELECT N'referentiel.titre_bon', @id`);

/** Valeurs des listes de la fiche titre. */
export async function optionsTitres(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(e.id AS INT) AS id, s.code, COALESCE(s.sigle, s.raison_sociale) AS libelle, s.actif
    FROM referentiel.emetteur e JOIN referentiel.societe s ON s.id = e.id_societe ORDER BY libelle;
    SELECT CAST(id AS INT) AS id, code, libelle, actif FROM referentiel.marche ORDER BY libelle;
    SELECT CAST(s.id AS INT) AS id, s.code, s.raison_sociale AS libelle, s.actif FROM referentiel.societe s
    WHERE EXISTS (SELECT 1 FROM referentiel.societe_role r WHERE r.id_societe = s.id AND r.role = N'DEPOSITAIRE') ORDER BY libelle;
    SELECT code_iso AS code, libelle FROM referentiel.devise ORDER BY devise_systeme DESC, code_iso;
    SELECT code_domaine AS domaine, code, libelle, actif FROM referentiel.liste_valeur
    WHERE code_domaine IN (N'CATEGORIE_TITRE', N'MODE_AMORTISSEMENT', N'PERIODICITE', N'SECTEUR_ACTIVITE', N'FORME_JURIDIQUE')
    ORDER BY code_domaine, ordre, libelle;
    SELECT CAST(id AS INT) AS id, libelle FROM referentiel.pays ORDER BY libelle;`);
  const [emetteurs, marches, depositaires, devises, listes, pays] = r.recordsets as Record<string, unknown>[][];
  const parDomaine = (d: string) => listes!.filter((l) => l.domaine === d).map(({ code, libelle, actif }) => ({ code, libelle, actif: Boolean(actif) }));
  return {
    emetteurs, marches, depositaires, devises, pays,
    categories: parDomaine('CATEGORIE_TITRE'),
    modesAmortissement: parDomaine('MODE_AMORTISSEMENT'),
    periodicites: parDomaine('PERIODICITE'),
    secteurs: parDomaine('SECTEUR_ACTIVITE'),
    formesJuridiques: parDomaine('FORME_JURIDIQUE'),
  };
}
