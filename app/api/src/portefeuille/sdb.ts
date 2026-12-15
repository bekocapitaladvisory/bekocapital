import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe, prochainJourOuvre } from '../noyau/calendrier.js';
import { versCsv, type Colonne } from '../noyau/csv.js';
import { auditer } from '../securite/depot.js';
import { joursFeries } from '../tenue/seance.js';
import { jour } from './lecture.js';
import { couponCouru, JOURS_REGLEMENT, nominalAmorti, type Obligation } from './valorisation.js';
import { avecLecteur, compteVisible, type Lecteur } from './visibilite.js';

/**
 * Portefeuille SDB (EXF-117) : les titres conservés par la société, tous comptes confondus, comme
 * fn_GetPortefeuilleSGI d'Atlantis. Les comptes non dépositaires en sont exclus (RGM-018) ; ils ont leur propre vue,
 * comme le compte propre de la société.
 */
export const PERIMETRES = {
  CONSERVATION: { libelle: 'Titres conservés', exclus: ['NDE', 'NCND'], seuls: null },
  PROPRE: { libelle: 'Compte propre', exclus: null, seuls: ['CPR'] },
  NON_DEPOSITAIRE: { libelle: 'Non dépositaires', exclus: null, seuls: ['NDE', 'NCND'] },
} as const;
export type Perimetre = keyof typeof PERIMETRES;

const GROUPES = [
  { code: 'ACTIONS', libelle: 'Portefeuille Action', types: ['ACT', 'DRO'] },
  { code: 'OBLIGATIONS', libelle: 'Portefeuille Obligation', types: ['OBL'] },
  { code: 'BONS', libelle: 'Portefeuille Bon', types: ['BON'] },
  { code: 'AUTRES', libelle: 'Autres titres', types: [] as string[] },
];

/** Comment la ligne est valorisée ; affiché pour que l'utilisateur sache d'où vient le prix. */
export type SourceCours = 'COURS' | 'THEORIQUE' | 'SOUSCRIPTION' | 'NOMINAL';

/**
 * Derniers prix connus au jour pour le titre `ti` : cours de clôture validé (dc) et prix théorique validé du pricing
 * (dt, pied de coupon : le coupon couru s'ajoute à part). Colonnes : dernierCours, dateCours, prixTheorique,
 * dateTheorique ; `prix` choisit entre les deux (RGM-073).
 */
export const DERNIERS_PRIX = (jourParam: string) => `
    OUTER APPLY (SELECT TOP (1) co.cours_cloture, ${jour('s.date_seance', 'dateCours')}
                 FROM referentiel.cours_titre co JOIN tenue.seance s ON s.id = co.id_seance
                 WHERE co.id_titre = ti.id AND co.valide = 1 AND co.cours_cloture > 0 AND s.date_seance <= ${jourParam}
                   AND (ti.date_cotation IS NULL OR s.date_seance >= ti.date_cotation)
                 ORDER BY s.date_seance DESC) dc
    OUTER APPLY (SELECT TOP (1) pt.prix_pied_coupon, ${jour('s.date_seance', 'dateTheorique')}
                 FROM valorisation.prix_theorique pt JOIN tenue.seance s ON s.id = pt.id_seance
                 WHERE pt.id_titre = ti.id AND pt.statut = N'VALIDE' AND pt.prix_pied_coupon > 0 AND s.date_seance <= ${jourParam}
                 ORDER BY s.date_seance DESC) dt`;
export const COLONNES_PRIX = `dc.cours_cloture AS dernierCours, dc.dateCours, dt.prix_pied_coupon AS prixTheorique, dt.dateTheorique`;

export const filtrePerimetre = (p: Perimetre, alias: string) => {
  const { exclus, seuls } = PERIMETRES[p];
  const liste = (codes: readonly string[]) => codes.map((c) => `N'${c}'`).join(', ');
  return seuls ? `${alias}.code IN (${liste(seuls)})` : `${alias}.code NOT IN (${liste(exclus!)})`;
};

interface LigneBrute {
  idTitre: number;
  code: string;
  isin: string | null;
  libelle: string;
  typeTitre: string;
  estCote: boolean;
  valeurNominale: number | null;
  modeAmortissement: string | null;
  typeMarche: string | null;
  periodicite: string | null;
  tauxNet: number | null;
  tauxIrcm: number | null;
  dateJouissance: string | null;
  coursSouscription: number | null;
  dernierCours: number | null;
  dateCours: string | null;
  prixTheorique: number | null;
  dateTheorique: string | null;
  dateFin: string | null;
  echu: number;
  quantite: number;
  disponible: number;
  nantie: number;
  comptes: number;
}

/**
 * Prix unitaire, hiérarchie de RGM-073 sur la règle de fn_GetCoursTitre d'Atlantis : un bon au nominal ; le dernier
 * cours validé d'un titre coté, ou le prix théorique validé s'il est plus récent (à la même séance, le cours
 * l'emporte) ; sinon une action à son prix de souscription et une obligation à son nominal restant.
 */
export function prix(
  l: Pick<LigneBrute, 'typeTitre' | 'valeurNominale' | 'estCote' | 'dernierCours' | 'coursSouscription'>
    & Partial<Pick<LigneBrute, 'dateCours' | 'prixTheorique' | 'dateTheorique'>>,
  nominal: number,
): { cours: number; source: SourceCours } {
  if (l.typeTitre === 'BON') return { cours: l.valeurNominale ?? 0, source: 'NOMINAL' };
  const cours = l.estCote && l.dernierCours ? l.dernierCours : null;
  if (l.prixTheorique && (cours == null || (l.dateTheorique ?? '') > (l.dateCours ?? ''))) {
    return { cours: l.prixTheorique, source: 'THEORIQUE' };
  }
  if (cours) return { cours, source: 'COURS' };
  if (l.typeTitre === 'OBL') return { cours: nominal, source: 'NOMINAL' };
  if (l.coursSouscription) return { cours: l.coursSouscription, source: 'SOUSCRIPTION' };
  return { cours: nominal, source: 'NOMINAL' };
}

const arrondi = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export async function portefeuilleSdb(ex: Executant, perimetre: Perimetre, aujourdhui = jourDe(new Date())) {
  const r = await requete(ex).input('jour', sql.Date, aujourdhui).query(`
    WITH pos AS (
      SELECT po.id_titre, SUM(po.quantite) AS quantite, SUM(po.quantite_disponible) AS disponible,
             SUM(po.quantite_nantie) AS nantie, COUNT(*) AS comptes
      FROM tenue.position po
      JOIN tenue.compte_titre ct ON ct.id = po.id_compte_titre
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      WHERE po.quantite <> 0 AND ${filtrePerimetre(perimetre, 'cc')}
      GROUP BY po.id_titre)
    SELECT CAST(ti.id AS INT) AS idTitre, ti.code, ti.code_isin AS isin, ti.libelle, ti.type_titre AS typeTitre,
           ti.est_cote AS estCote, ti.valeur_nominale AS valeurNominale, ti.cours_souscription AS coursSouscription,
           ob.mode_amortissement AS modeAmortissement, ob.type_marche AS typeMarche, ob.periodicite,
           ob.taux_net AS tauxNet, ob.taux_ircm AS tauxIrcm, ${jour('ob.date_jouissance', 'dateJouissance')},
           ${COLONNES_PRIX},
           ${jour('COALESCE(ob.date_echeance, ti.date_fin)', 'dateFin')},
           CASE WHEN ti.date_fin < @jour OR ob.date_echeance < @jour OR ob.echue = 1 THEN 1 ELSE 0 END AS echu,
           pos.quantite, pos.disponible, pos.nantie, CAST(pos.comptes AS INT) AS comptes
    FROM pos
    JOIN referentiel.titre ti ON ti.id = pos.id_titre
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    ${DERNIERS_PRIX('@jour')}
    ORDER BY ti.type_titre, ti.code`);

  const brutes = r.recordset as LigneBrute[];
  const obligations = brutes.filter((l) => l.typeTitre === 'OBL').map((l) => l.idTitre);
  const echeances = await echeancesObligations(ex, obligations);
  const quantites = await quantitesParCompte(ex, perimetre, obligations);
  let reglement = aujourdhui;
  const feries = new Set((await joursFeries(ex, aujourdhui)).keys());
  for (let i = 0; i < JOURS_REGLEMENT; i++) reglement = prochainJourOuvre(reglement, feries);

  const lignes = brutes
    .filter((l) => !l.echu)
    .map((l) => {
      const obligation: Obligation | null =
        l.typeTitre === 'OBL' ? { ...l, valeurNominale: l.valeurNominale ?? 0, echeances: echeances.get(l.idTitre) ?? [] } : null;
      const nominal = obligation ? nominalAmorti(obligation, aujourdhui) : l.valeurNominale;
      const { cours, source } = prix(l, nominal ?? 0);
      // Arrondi compte par compte, comme Atlantis : le total des intérêts est celui des avis des clients.
      const coupon = obligation ? couponCouru(obligation, aujourdhui, reglement) : 0;
      const interets = (quantites.get(l.idTitre) ?? []).reduce((s, q) => s + Math.round(q * coupon), 0);
      return {
        idTitre: l.idTitre, code: l.code, isin: l.isin, libelle: l.libelle, typeTitre: l.typeTitre,
        quantite: Number(l.quantite), disponible: Number(l.disponible), nantie: Number(l.nantie), comptes: l.comptes,
        valeurNominale: nominal, nominalOrigine: l.valeurNominale,
        montant: arrondi(Number(l.quantite) * (nominal ?? 0)),
        cours, source, dateCours: source === 'COURS' ? l.dateCours : source === 'THEORIQUE' ? l.dateTheorique : null,
        interets,
        valorisation: arrondi(Number(l.quantite) * cours + interets),
        poids: 0,
      };
    });
  const total = lignes.reduce((s, l) => s + l.valorisation, 0);
  for (const l of lignes) l.poids = total ? (l.valorisation / total) * 100 : 0;

  const groupes = GROUPES.map((g) => {
    const membres = lignes.filter((l) =>
      g.types.length ? g.types.includes(l.typeTitre) : !GROUPES.some((x) => x.types.includes(l.typeTitre)),
    );
    return {
      code: g.code,
      libelle: g.libelle,
      lignes: membres,
      montant: arrondi(membres.reduce((s, l) => s + l.montant, 0)),
      interets: membres.reduce((s, l) => s + l.interets, 0),
      valorisation: arrondi(membres.reduce((s, l) => s + l.valorisation, 0)),
      poids: total ? (membres.reduce((s, l) => s + l.valorisation, 0) / total) * 100 : 0,
    };
  }).filter((g) => g.lignes.length || g.code !== 'AUTRES');

  return {
    aujourdhui,
    reglement,
    perimetre,
    total: {
      lignes: lignes.length,
      montant: arrondi(lignes.reduce((s, l) => s + l.montant, 0)),
      interets: lignes.reduce((s, l) => s + l.interets, 0),
      valorisation: arrondi(total),
    },
    groupes,
    echus: brutes
      .filter((l) => l.echu)
      .map((l) => ({ idTitre: l.idTitre, code: l.code, libelle: l.libelle, quantite: Number(l.quantite), comptes: l.comptes, dateFin: l.dateFin })),
  };
}

async function quantitesParCompte(ex: Executant, perimetre: Perimetre, titres: number[]) {
  const parTitre = new Map<number, number[]>();
  if (!titres.length) return parTitre;
  const r = await requete(ex).input('titres', sql.NVarChar(sql.MAX), titres.join(',')).query(`
    SELECT CAST(po.id_titre AS INT) AS idTitre, po.quantite
    FROM tenue.position po
    JOIN tenue.compte_titre ct ON ct.id = po.id_compte_titre
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
    WHERE po.quantite > 0 AND ${filtrePerimetre(perimetre, 'cc')}
      AND po.id_titre IN (SELECT CAST(value AS BIGINT) FROM STRING_SPLIT(@titres, ','))`);
  for (const q of r.recordset as { idTitre: number; quantite: number }[]) {
    parTitre.set(q.idTitre, [...(parTitre.get(q.idTitre) ?? []), Number(q.quantite)]);
  }
  return parTitre;
}

export async function echeancesObligations(ex: Executant, titres: number[]) {
  const parTitre = new Map<number, { date: string; nominal: number }[]>();
  if (!titres.length) return parTitre;
  const r = await requete(ex).input('titres', sql.NVarChar(sql.MAX), titres.join(',')).query(`
    SELECT CAST(a.id_titre AS INT) AS idTitre, ${jour('e.date_echeance', 'date')}, e.valeur_nominale AS nominal
    FROM referentiel.titre_tableau_amortissement a
    JOIN referentiel.titre_echeancier e ON e.id_tableau_amortissement = a.id
    WHERE a.statut = N'VALIDE' AND a.id_titre IN (SELECT CAST(value AS BIGINT) FROM STRING_SPLIT(@titres, ','))
    ORDER BY a.id_titre, e.date_echeance`);
  for (const e of r.recordset as { idTitre: number; date: string; nominal: number }[]) {
    parTitre.set(e.idTitre, [...(parTitre.get(e.idTitre) ?? []), { date: e.date, nominal: Number(e.nominal) }]);
  }
  return parTitre;
}

/** Extrait du titre : les comptes qui le détiennent et ses derniers mouvements, dans le périmètre choisi. */
export async function extraitTitre(ex: Executant, lecteur: Lecteur, idTitre: number, perimetre: Perimetre) {
  const entete = await requete(ex).input('id', sql.BigInt, idTitre).query(`
    SELECT CAST(id AS INT) AS id, code, code_isin AS isin, libelle, type_titre AS typeTitre, valeur_nominale AS valeurNominale
    FROM referentiel.titre WHERE id = @id`);
  if (!entete.recordset.length) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');

  const preparer = () => avecLecteur(requete(ex), lecteur).input('id', sql.BigInt, idTitre);
  const detenteurs = await preparer().query(`
    SELECT CAST(ct.id AS INT) AS idCompte, ct.numero, ct.intitule, cc.libelle AS categorie,
           CAST(c.id AS INT) AS idClient, t.nom_ou_raison_sociale AS client,
           po.quantite, po.quantite_disponible AS disponible, po.quantite_nantie AS nantie
    FROM tenue.position po
    JOIN tenue.compte_titre ct ON ct.id = po.id_compte_titre
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE po.id_titre = @id AND po.quantite <> 0 AND ${filtrePerimetre(perimetre, 'cc')} AND ${compteVisible('ct')}
    ORDER BY po.quantite DESC, ct.numero`);
  const masques = await preparer().query(`
    SELECT COUNT(*) AS comptes, ISNULL(SUM(po.quantite), 0) AS quantite
    FROM tenue.position po
    JOIN tenue.compte_titre ct ON ct.id = po.id_compte_titre
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
    WHERE po.id_titre = @id AND po.quantite <> 0 AND ${filtrePerimetre(perimetre, 'cc')} AND NOT ${compteVisible('ct')}`);
  const mouvements = await preparer().query(`
    SELECT TOP (50) CAST(m.id AS INT) AS id, ${jour('m.date_valeur', 'dateValeur')}, o.numero AS operation,
           tp.libelle AS typeOperation, CAST(ct.id AS INT) AS idCompte, ct.numero AS compte, m.sens, m.quantite,
           m.prix_unitaire AS prixUnitaire
    FROM tenue.mouvement_titre m
    JOIN tenue.compte_titre ct ON ct.id = m.id_compte_titre
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
    JOIN tenue.operation o ON o.id = m.id_operation
    JOIN referentiel.type_operation tp ON tp.id = o.id_type_operation
    WHERE m.id_titre = @id AND ${filtrePerimetre(perimetre, 'cc')} AND ${compteVisible('ct')}
    ORDER BY m.date_valeur DESC, m.id DESC`);
  const m = masques.recordset[0]!;
  return {
    titre: entete.recordset[0],
    detenteurs: detenteurs.recordset,
    masques: { comptes: Number(m.comptes), quantite: Number(m.quantite) },
    mouvements: mouvements.recordset,
  };
}

const LIBELLES_SOURCE: Record<SourceCours, string> = { COURS: 'Dernier cours', THEORIQUE: 'Prix théorique', SOUSCRIPTION: 'Prix de souscription', NOMINAL: 'Nominal' };

type LigneExport = Awaited<ReturnType<typeof portefeuilleSdb>>['groupes'][number]['lignes'][number] & { groupe: string };
const col = (titre: string, valeur: Colonne<LigneExport>['valeur']): Colonne<LigneExport> => ({ titre, valeur });
const COLONNES: Colonne<LigneExport>[] = [
  col('Portefeuille', (l) => l.groupe), col('Code', (l) => l.code), col('ISIN', (l) => l.isin), col('Libellé', (l) => l.libelle),
  col('Quantité', (l) => l.quantite), col('Disponible', (l) => l.disponible), col('Comptes', (l) => l.comptes),
  col('Valeur nominale', (l) => l.valeurNominale), col('Montant', (l) => l.montant), col('Cours', (l) => l.cours),
  col('Source du cours', (l) => LIBELLES_SOURCE[l.source]), col('Date du cours', (l) => l.dateCours),
  col('Intérêts courus', (l) => l.interets),
  col('Valorisation', (l) => l.valorisation), col('Poids (%)', (l) => arrondi(l.poids, 4)),
];

/** Export CSV, tracé au journal d'audit comme celui d'un compte. */
export async function exporterPortefeuilleSdb(ex: Executant, auteur: Auteur, perimetre: Perimetre) {
  const p = await portefeuilleSdb(ex, perimetre);
  const lignes = p.groupes.flatMap((g) => g.lignes.map((l) => ({ ...l, groupe: g.libelle })));
  await auditer(ex, {
    idUtilisateur: auteur.id,
    idConnexion: auteur.idConnexion,
    action: 'EXPORTER',
    entite: 'tenue.position',
    detail: { export: 'portefeuille-sdb', perimetre, lignes: lignes.length },
  });
  return { nomFichier: `portefeuille_sdb_${perimetre.toLowerCase()}_${p.aujourdhui}.csv`, contenu: versCsv(COLONNES, lignes) };
}
