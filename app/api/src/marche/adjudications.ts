import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { enNombre, importer, RejetLigne, type Fichier } from '../echange/fichiers.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { situationCompteTitre } from '../tenue/mouvementsEspeces.js';
import { seanceOuverte } from './negociation.js';
import { compteOperationnel, exigerProvision, exigerUtilisateur, leverReservations, reserverEspeces } from './operations.js';
import { ouvrir, saisirLigne, TYPES_SOUSCRIPTIBLES } from './souscriptions.js';

/**
 * Adjudication de titres publics (EXF-153, DEC-04) : collecte des soumissions des clients (montant réservé), soumission
 * globale au Trésor, résultats saisis ou importés (format provisoire FLX-008, Q-58), puis service : chaque soumission
 * servie devient une souscription de compte, au prix servi, sur la souscription ouverte du titre ; le montant non servi
 * est libéré.
 *   OUVERTE → SOUMISE → RESULTATS → SERVIE ; ANNULEE tant que rien n'est servi.
 */

const ORIGINE = 'ADJUDICATION_SOUMISSION';
const FORMAT_RESULTATS = 'FLX-008';
const TOUS: Lecteur = { idUtilisateur: 0, voitSensibles: true };
export const ONGLETS = ['OUVERTE', 'SOUMISE', 'RESULTATS', 'SERVIE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const nombre = (v: unknown) => (v == null ? null : Number(v));

const ADJUDICATION = `
  SELECT CAST(a.id AS INT) AS id, a.statut, ${jour('a.date_adjudication', 'dateAdjudication')}, a.montant_annonce AS montantAnnonce,
         CAST(ti.id AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle, ti.type_titre AS typeTitre, a.cree_par AS creePar,
         (SELECT COUNT(*) FROM marche.adjudication_soumission x WHERE x.id_adjudication = a.id) AS soumissions,
         (SELECT ISNULL(SUM(x.montant_soumis), 0) FROM marche.adjudication_soumission x WHERE x.id_adjudication = a.id) AS montantSoumis
  FROM marche.adjudication a JOIN referentiel.titre ti ON ti.id = a.id_titre`;

const versAdjudication = (x: Record<string, unknown>) => ({
  ...x, montantAnnonce: nombre(x.montantAnnonce), soumissions: Number(x.soumissions), montantSoumis: Number(x.montantSoumis),
}) as {
  id: number; statut: Onglet; dateAdjudication: string; montantAnnonce: number | null; idTitre: number; titre: string; titreLibelle: string;
  typeTitre: string; creePar: string; soumissions: number; montantSoumis: number;
};

export async function lister(ex: Executant, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await requete(ex).input('statut', sql.NVarChar(32), f.onglet).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${ADJUDICATION}
      WHERE a.statut = @statut AND (@motif IS NULL OR ti.code LIKE @motif ESCAPE N'\\' OR ti.libelle LIKE @motif ESCAPE N'\\')
      ORDER BY a.date_adjudication DESC, a.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versAdjudication));
}

export async function compteurs(ex: Executant) {
  const r = await requete(ex).query(`SELECT statut, COUNT(*) AS n FROM marche.adjudication GROUP BY statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((o) => [o, n[o] ?? 0])) as Record<Onglet, number>;
}

async function lire(ex: Executant, id: number, verrou = false) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(
    `${ADJUDICATION.replace('FROM marche.adjudication a', `FROM marche.adjudication a${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)} WHERE a.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'ADJUDICATION_INCONNUE', 'Adjudication introuvable.');
  return versAdjudication(r.recordset[0]!);
}

const SOUMISSION = `
  SELECT CAST(x.id AS INT) AS id, CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, t.nom_ou_raison_sociale AS client,
         x.montant_soumis AS montantSoumis, x.taux_ou_prix_soumis AS prixSoumis, x.quantite_servie AS quantiteServie,
         x.taux_ou_prix_servi AS prixServi, CAST(l.id AS INT) AS idLigne, l.numero AS ligne, l.statut AS statutLigne, x.cree_par AS saisiPar
  FROM marche.adjudication_soumission x
  JOIN tenue.compte_titre ct ON ct.id = x.id_compte_titre
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
  LEFT JOIN marche.souscription_ligne l ON l.id = x.id_souscription_ligne`;

const versSoumission = (x: Record<string, unknown>) => ({
  ...x, montantSoumis: Number(x.montantSoumis), prixSoumis: nombre(x.prixSoumis), quantiteServie: nombre(x.quantiteServie), prixServi: nombre(x.prixServi),
}) as {
  id: number; idCompteTitre: number; compte: string; client: string | null; montantSoumis: number; prixSoumis: number | null;
  quantiteServie: number | null; prixServi: number | null; idLigne: number | null; ligne: string | null; statutLigne: string | null; saisiPar: string;
};

export async function fiche(ex: Executant, l: Lecteur, id: number) {
  const a = await lire(ex, id);
  const s = await avecLecteur(requete(ex), l).input('a', sql.BigInt, id).query(`${SOUMISSION} WHERE x.id_adjudication = @a AND ${compteVisible('ct')} ORDER BY x.id`);
  return {
    adjudication: a,
    soumissions: s.recordset.map(versSoumission),
    actions: {
      soumettre: a.statut === 'OUVERTE',
      transmettre: a.statut === 'OUVERTE' && a.soumissions > 0,
      resultats: a.statut === 'SOUMISE' || a.statut === 'RESULTATS',
      servir: a.statut === 'RESULTATS',
      annuler: ['OUVERTE', 'SOUMISE', 'RESULTATS'].includes(a.statut),
    },
  };
}

export async function creer(tx: sql.Transaction, auteur: Auteur, s: { idTitre: number; dateAdjudication: string; montantAnnonce: number | null }) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const t = await requete(tx).input('t', sql.BigInt, s.idTitre).query(`SELECT code, type_titre AS typeTitre, statut FROM referentiel.titre WHERE id = @t`);
  const titre = t.recordset[0];
  if (!titre) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  if (!['OBL', 'BON'].includes(titre.typeTitre as string) || titre.statut !== 'ACTIF') {
    throw new ErreurMetier(400, 'TITRE_NON_ADJUGEABLE', `${titre.code as string} n’est pas un titre public actif (obligation ou bon du Trésor).`);
  }
  if (s.dateAdjudication < seance.dateSeance) throw new ErreurMetier(400, 'DATE_PASSEE', 'La date d’adjudication ne précède pas la séance.');
  const deja = await requete(tx).input('t', sql.BigInt, s.idTitre).input('d', sql.Date, s.dateAdjudication).query(`
    SELECT 1 FROM marche.adjudication WHERE id_titre = @t AND date_adjudication = @d`);
  if (deja.recordset.length) throw new ErreurMetier(409, 'ADJUDICATION_EXISTANTE', `Une adjudication de ${titre.code as string} est déjà prévue ce jour-là.`);
  const r = await requete(tx).input('t', sql.BigInt, s.idTitre).input('d', sql.Date, s.dateAdjudication).input('type', sql.NVarChar(64), titre.typeTitre)
    .input('m', sql.Decimal(18, 4), s.montantAnnonce).input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.adjudication (id_titre, date_adjudication, type_titre, montant_annonce, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@t, @d, @type, @m, N'OUVERTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur, action: 'ADJUDICATION_CREEE', entite: 'marche.adjudication', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { titre: titre.code, date: s.dateAdjudication, montantAnnonce: s.montantAnnonce },
  });
  return { id };
}

/** Soumission d'un client : le montant soumis est réservé sur son compte (ALR-021 si la provision manque). */
export async function soumettre(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, s: { idCompteTitre: number; montantSoumis: number; prixSoumis: number | null },
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const a = await lire(tx, id, true);
  if (a.statut !== 'OUVERTE') throw new ErreurMetier(409, 'ADJUDICATION_FERMEE', 'La collecte des soumissions est close.');
  const compte = await compteOperationnel(tx, s.idCompteTitre);
  const sit = await situationCompteTitre(tx, l, s.idCompteTitre);
  exigerProvision(s.montantSoumis, sit.provision, 'cette soumission', 'ALR-022');
  const r = await requete(tx).input('a', sql.BigInt, id).input('ct', sql.BigInt, s.idCompteTitre).input('m', sql.Decimal(18, 4), s.montantSoumis)
    .input('p', sql.Decimal(18, 6), s.prixSoumis).input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.adjudication_soumission (id_adjudication, id_compte_titre, montant_soumis, taux_ou_prix_soumis, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@a, @ct, @m, @p, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idSoumission = Number(r.recordset[0]!.id);
  await reserverEspeces(tx, auteur, {
    idCompteEspeces: sit.idCompteEspeces, montant: s.montantSoumis, motif: `Soumission à l’adjudication ${a.titre} du ${a.dateAdjudication}`,
    origine: ORIGINE, idOrigine: idSoumission,
  });
  await auditer(tx, {
    idUtilisateur, action: 'ADJUDICATION_SOUMISSION', entite: 'marche.adjudication_soumission', idEntite: idSoumission, idConnexion: auteur.idConnexion,
    detail: { adjudication: id, compte: compte.numero, montant: s.montantSoumis, prix: s.prixSoumis },
  });
  return { id: idSoumission };
}

export async function retirer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, idSoumission: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const a = await lire(tx, id, true);
  if (a.statut !== 'OUVERTE') throw new ErreurMetier(409, 'ADJUDICATION_FERMEE', 'La collecte est close : la soumission ne se retire plus.');
  const r = await avecLecteur(requete(tx), l).input('a', sql.BigInt, id).input('s', sql.BigInt, idSoumission).query(`
    ${SOUMISSION} WHERE x.id_adjudication = @a AND x.id = @s AND ${compteVisible('ct')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'SOUMISSION_INCONNUE', 'Soumission introuvable.');
  await leverReservations(tx, auteur, ORIGINE, idSoumission);
  await requete(tx).input('s', sql.BigInt, idSoumission).query(`DELETE FROM marche.adjudication_soumission WHERE id = @s`);
  await auditer(tx, {
    idUtilisateur, action: 'ADJUDICATION_SOUMISSION_RETIREE', entite: 'marche.adjudication_soumission', idEntite: idSoumission,
    idConnexion: auteur.idConnexion, detail: { adjudication: id, compte: r.recordset[0]!.compte },
  });
  return { id: idSoumission };
}

async function changerStatut(tx: sql.Transaction, auteur: Auteur, id: number, statut: Onglet, action: string, detail: Record<string, unknown> = {}) {
  await requete(tx).input('id', sql.BigInt, id).input('statut', sql.NVarChar(32), statut).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.adjudication SET statut = @statut, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await auditer(tx, { idUtilisateur: auteur.id, action, entite: 'marche.adjudication', idEntite: id, idConnexion: auteur.idConnexion, detail });
}

/** Soumission globale au Trésor : la collecte se ferme ; le fichier des soumissions est rendu pour l'envoi (FLX-029). */
export async function transmettre(tx: sql.Transaction, auteur: Auteur, id: number) {
  exigerUtilisateur(auteur);
  const a = await lire(tx, id, true);
  if (a.statut !== 'OUVERTE') throw new ErreurMetier(409, 'ADJUDICATION_FERMEE', 'L’adjudication n’est plus en collecte.');
  if (!a.soumissions) throw new ErreurMetier(409, 'AUCUNE_SOUMISSION', 'Aucune soumission à transmettre.');
  await changerStatut(tx, auteur, id, 'SOUMISE', 'ADJUDICATION_TRANSMISE', { soumissions: a.soumissions, montant: a.montantSoumis });
  return { id, statut: 'SOUMISE' as const, fichier: await fichierSoumissions(tx, id) };
}

export async function fichierSoumissions(ex: Executant, id: number) {
  const a = await lire(ex, id);
  const s = await requete(ex).input('a', sql.BigInt, id).query(`${SOUMISSION} WHERE x.id_adjudication = @a ORDER BY x.id`);
  const lignes = s.recordset.map(versSoumission).map((x) => [a.titre, a.dateAdjudication, x.compte, x.montantSoumis, x.prixSoumis ?? ''].join(';'));
  return { nomFichier: `soumissions_${a.titre.replace(/\W+/g, '_')}_${a.dateAdjudication}.csv`, contenu: ['titre;date;compte;montant;prix', ...lignes].join('\n') };
}

/** Résultat d'une soumission : quantité servie (zéro si rejetée) et prix servi. */
export async function saisirResultat(
  tx: sql.Transaction, auteur: Auteur, id: number, idSoumission: number, r: { quantiteServie: number; prixServi: number | null },
) {
  exigerUtilisateur(auteur);
  const a = await lire(tx, id, true);
  if (!['SOUMISE', 'RESULTATS'].includes(a.statut)) throw new ErreurMetier(409, 'RESULTATS_IMPOSSIBLES', 'Les résultats se saisissent après la soumission globale.');
  if (r.quantiteServie > 0 && !(r.prixServi && r.prixServi > 0)) throw new ErreurMetier(400, 'PRIX_SERVI_REQUIS', 'Le prix servi est requis pour une soumission servie.');
  const u = await requete(tx).input('a', sql.BigInt, id).input('s', sql.BigInt, idSoumission).input('q', sql.Decimal(18, 6), r.quantiteServie)
    .input('p', sql.Decimal(18, 6), r.quantiteServie > 0 ? r.prixServi : null).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.adjudication_soumission SET quantite_servie = @q, taux_ou_prix_servi = @p, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @s AND id_adjudication = @a`);
  if (!u.rowsAffected[0]) throw new ErreurMetier(404, 'SOUMISSION_INCONNUE', 'Soumission introuvable.');
  if (a.statut === 'SOUMISE') await changerStatut(tx, auteur, id, 'RESULTATS', 'ADJUDICATION_RESULTATS');
  return { id: idSoumission };
}

/** Résultats importés du fichier du Trésor (format provisoire FLX-008) : une ligne par compte. */
export async function importerResultats(tx: sql.Transaction, auteur: Auteur, id: number, f: Fichier) {
  const seance = await seanceOuverte(tx);
  const a = await lire(tx, id, true);
  if (!['SOUMISE', 'RESULTATS'].includes(a.statut)) throw new ErreurMetier(409, 'RESULTATS_IMPOSSIBLES', 'Les résultats s’importent après la soumission globale.');
  const bilan = await importer(tx, auteur, {
    code: FORMAT_RESULTATS, idSeance: seance.id, dateSeance: seance.dateSeance, fichier: f, action: 'ADJUDICATION_RESULTATS_IMPORTES',
    traiter: async (x, m) => {
      const s = await requete(tx).input('a', sql.BigInt, id).input('c', sql.NVarChar(64), x.valeurs.compte ?? '').query(`
        SELECT CAST(x.id AS INT) AS id FROM marche.adjudication_soumission x JOIN tenue.compte_titre ct ON ct.id = x.id_compte_titre
        WHERE x.id_adjudication = @a AND (ct.numero = @c OR ct.ancien_numero = @c)`);
      if (!s.recordset.length) throw new RejetLigne('REJETEE', `Aucune soumission du compte ${x.valeurs.compte || '(vide)'} à cette adjudication.`);
      if (s.recordset.length > 1) throw new RejetLigne('REJETEE', `Le compte ${x.valeurs.compte} a plusieurs soumissions : saisissez ses résultats à l’écran.`);
      const q = enNombre(x.valeurs.quantiteServie ?? '', m.separateurDecimal);
      const p = x.valeurs.prixServi ? enNombre(x.valeurs.prixServi, m.separateurDecimal) : null;
      if (Number.isNaN(q) || q < 0 || (p != null && Number.isNaN(p))) throw new RejetLigne('REJETEE', 'Quantité ou prix servi illisible.');
      await saisirResultat(tx, auteur, id, Number(s.recordset[0]!.id), { quantiteServie: q, prixServi: p });
      return { type: 'marche.adjudication_soumission', id: Number(s.recordset[0]!.id) };
    },
  });
  await requete(tx).input('id', sql.BigInt, id).input('lot', sql.BigInt, bilan.idLot).query(`UPDATE marche.adjudication SET id_lot_import = @lot WHERE id = @id`);
  return bilan;
}

/**
 * Service : la réservation de chaque soumission est levée ; une soumission servie devient une souscription de compte au
 * prix servi, sur la souscription ouverte du titre (ouverte ici au besoin, date de valeur donnée). Le non-servi est libéré.
 */
export async function servir(tx: sql.Transaction, auteur: Auteur, id: number, p: { dateValeur: string }) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const a = await lire(tx, id, true);
  if (a.statut !== 'RESULTATS') throw new ErreurMetier(409, 'SERVICE_IMPOSSIBLE', 'Saisissez ou importez d’abord les résultats.');
  const s = (await requete(tx).input('a', sql.BigInt, id).query(`${SOUMISSION} WHERE x.id_adjudication = @a ORDER BY x.id`)).recordset.map(versSoumission);
  const sansResultat = s.filter((x) => x.quantiteServie == null);
  if (sansResultat.length) throw new ErreurMetier(409, 'RESULTATS_INCOMPLETS', `${sansResultat.length} soumission(s) sans résultat : complétez avant de servir.`);
  if (!TYPES_SOUSCRIPTIBLES.includes(a.typeTitre)) throw new ErreurMetier(400, 'TITRE_NON_SOUSCRIPTIBLE', `${a.titre} ne se souscrit pas.`);
  const servies = s.filter((x) => (x.quantiteServie ?? 0) > 0);
  let idSouscription: number | null = null;
  if (servies.length) {
    const ouverte = await requete(tx).input('t', sql.BigInt, a.idTitre).query(`
      SELECT CAST(id AS INT) AS id FROM marche.souscription WHERE id_titre = @t AND statut = N'EN_ATTENTE'`);
    idSouscription = ouverte.recordset.length
      ? Number(ouverte.recordset[0]!.id)
      : (await ouvrir(tx, auteur, { idTitre: a.idTitre, prixUnitaire: servies[0]!.prixServi!, dateValeur: p.dateValeur, libelle: `Adjudication ${a.titre} du ${a.dateAdjudication}` })).id;
  }
  let lignes = 0;
  for (const x of s) {
    await leverReservations(tx, auteur, ORIGINE, x.id);
    if (!(x.quantiteServie && x.quantiteServie > 0)) continue;
    const r = await saisirLigne(tx, auteur, TOUS, idSouscription!, {
      idCompteTitre: x.idCompteTitre, quantite: x.quantiteServie, prix: x.prixServi, tauxDecote: null, tauxSurcote: null, tauxPrecompte: null,
      tauxDecoteMarche: null, interetsCourus: null, sansFluxFinancier: false,
    });
    await requete(tx).input('s', sql.BigInt, x.id).input('l', sql.BigInt, r.id).query(`
      UPDATE marche.adjudication_soumission SET id_souscription_ligne = @l, modifie_le = SYSUTCDATETIME() WHERE id = @s`);
    lignes++;
  }
  await changerStatut(tx, auteur, id, 'SERVIE', 'ADJUDICATION_SERVIE', { soumissions: s.length, servies: lignes });
  await auditer(tx, {
    idUtilisateur, action: 'ADJUDICATION_LIGNES_CREEES', entite: 'marche.adjudication', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { souscription: idSouscription, lignes },
  });
  return { id, statut: 'SERVIE' as const, idSouscription, lignes, nonServies: s.length - lignes };
}

export async function annuler(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  exigerUtilisateur(auteur);
  const a = await lire(tx, id, true);
  if (!['OUVERTE', 'SOUMISE', 'RESULTATS'].includes(a.statut)) throw new ErreurMetier(409, 'ANNULATION_IMPOSSIBLE', 'L’adjudication est servie ou annulée.');
  const s = await requete(tx).input('a', sql.BigInt, id).query(`SELECT CAST(id AS INT) AS id FROM marche.adjudication_soumission WHERE id_adjudication = @a`);
  for (const x of s.recordset) await leverReservations(tx, auteur, ORIGINE, Number(x.id));
  await changerStatut(tx, auteur, id, 'ANNULEE', 'ADJUDICATION_ANNULEE', { motif });
  return { id, statut: 'ANNULEE' as const };
}

export const formatResultats = FORMAT_RESULTATS;
