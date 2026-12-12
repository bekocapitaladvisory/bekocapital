import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import { tauxTva } from '../marche/frais.js';
import { compteOperationnel, exigerProvision, mouvementEspeces, type Seance } from '../marche/operations.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore, notifier } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { echeancesObligations, prix } from '../portefeuille/sdb.js';
import { nominalAmorti, type Obligation } from '../portefeuille/valorisation.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import {
  annoncerEtape, annoncerIssue, controlerValideur, etapesAffichees, lireEtapes, poserEtapes, rolesDuCircuit,
} from '../tenue/circuit.js';
import { arrondiFcfa } from '../tenue/fiscalite.js';
import { situationCompteTitre } from '../tenue/mouvementsEspeces.js';
import { genererPieceOperation } from './ecritures.js';

/**
 * Facturation des droits de garde (EXF-190, RGM-064, RGM-065, RGM-120 ; Q-11, Q-13, Q-72).
 *  - Calcul quotidien, à la clôture de chaque séance : chaque position conservée en date de valeur, valorisée au prix
 *    du portefeuille SDB, porte au taux annuel du barème (compte, groupe puis standard) les jours écoulés depuis la
 *    séance précédente, sur 365 jours. Exclus : comptes non dépositaires et compte propre, comptes du personnel,
 *    titres non facturables, exonérations validées. La gestion sous mandat ne frappe que les comptes en gestion privée.
 *  - Campagne : sur une période close, une facture par compte reprend les droits quotidiens non facturés ; elle suit
 *    le circuit par son opération (FAC_CAMPAGNE). À la dernière validation, les factures reçoivent leur numéro
 *    définitif et sont prélevées sur le compte espèces quand le disponible les couvre (FAC_REG, pièce comptable) ;
 *    sinon elles restent à régler.
 */

export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];
export const ETATS_FACTURE = ['A_REGLER', 'REGLEE', 'ANNULEE'] as const;
export const ETATS_EXONERATION = ['EN_ATTENTE', 'VALIDEE', 'ANNULEE'] as const;
export const CIBLES = ['COMPTE', 'GROUPE', 'TITRE', 'COMPTE_TITRE'] as const;

const TYPE_ENVELOPPE = 'FAC_CAMPAGNE';
const TYPE_REGLEMENT = 'FAC_REG';
const PREFIXE_CAMPAGNE = 'CFA';
const PREFIXE_FACTURE = 'FAC';
const PREFIXE_OPERATION = 'MVT';
const OBJET = 'FACTURATION';
const OBJET_EXONERATION = 'EXONERATION';
const BASE_JOURS = 365;
const MODE_PRELEVEMENT = 'PRE';
const CATEGORIES_EXCLUES = `N'NDE', N'NCND', N'CPR'`;
const GESTION_MANDAT = 'GESTION_PRIVEE';
const TOUS: Lecteur = { idUtilisateur: 0, voitSensibles: true };

/** Rubriques facturées, colonnes du calcul quotidien et composante du schéma de règlement. */
export const RUBRIQUES = [
  { code: 'COM_CONSERVATION', montant: 'droit_garde', taux: 'taux_droit_garde', composante: 'COMMISSION' },
  { code: 'COM_VALORISATION', montant: 'comval', taux: 'taux_comval', composante: 'COMMISSION_MARCHE' },
  { code: 'COM_ACTIF_EN_CONSERVATION', montant: 'com_actif', taux: 'taux_com_actif', composante: 'COMMISSION_MARCHE' },
  { code: 'COM_GSM', montant: 'gestion', taux: 'taux_gestion', composante: 'REVENU' },
] as const;
type CodeRubrique = (typeof RUBRIQUES)[number]['code'];
const LISTE_RUBRIQUES = RUBRIQUES.map((r) => `N'${r.code}'`).join(', ');

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

async function seanceOuverte(ex: Executant): Promise<Seance> {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const s = r.recordset[0] as Seance | undefined;
  if (!s) {
    throw refusAlerte('ALR-007', new ErreurMetier(409, 'SEANCE_FERMEE',
      'Aucune séance n’est ouverte : aucune facturation ne peut être faite ni validée (RGM-015).'));
  }
  return s;
}

const joursEntre = (de: string, a: string) => Math.round((Date.parse(a) - Date.parse(de)) / 86_400_000);

// ---------------------------------------------------------------------------------------------------------------
// Calcul quotidien

/** Positions en date de valeur au jour @d, sur les comptes et titres facturables. */
const POSITIONS = `
  pos AS (
    SELECT m.id_compte_titre, m.id_titre, SUM(CASE m.sens WHEN N'CREDIT' THEN m.quantite ELSE -m.quantite END) AS quantite
    FROM tenue.mouvement_titre m
    JOIN tenue.compte_titre ct ON ct.id = m.id_compte_titre
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
    JOIN referentiel.titre ti ON ti.id = m.id_titre
    WHERE m.date_valeur <= @d AND cc.code NOT IN (${CATEGORIES_EXCLUES}) AND ct.compte_personnel = 0 AND ti.est_facture = 1
    GROUP BY m.id_compte_titre, m.id_titre
    HAVING SUM(CASE m.sens WHEN N'CREDIT' THEN m.quantite ELSE -m.quantite END) > 0)`;

/** Prix unitaire de chaque titre détenu au jour, règle du portefeuille SDB ; les titres échus ne sont plus valorisés. */
async function prixDuJour(ex: Executant, d: string) {
  const r = await requete(ex).input('d', sql.Date, d).query(`
    WITH ${POSITIONS}
    SELECT CAST(ti.id AS INT) AS idTitre, ti.type_titre AS typeTitre, ti.est_cote AS estCote, ti.valeur_nominale AS valeurNominale,
           ti.cours_souscription AS coursSouscription, ob.mode_amortissement AS modeAmortissement, ob.type_marche AS typeMarche,
           ob.periodicite, ob.taux_net AS tauxNet, ob.taux_ircm AS tauxIrcm, ${jour('ob.date_jouissance', 'dateJouissance')},
           dc.cours_cloture AS dernierCours,
           CASE WHEN ti.date_fin < @d OR ob.date_echeance < @d OR ob.echue = 1 THEN 1 ELSE 0 END AS echu
    FROM (SELECT DISTINCT id_titre FROM pos) p
    JOIN referentiel.titre ti ON ti.id = p.id_titre
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    OUTER APPLY (SELECT TOP (1) co.cours_cloture FROM referentiel.cours_titre co JOIN tenue.seance s ON s.id = co.id_seance
                 WHERE co.id_titre = ti.id AND co.valide = 1 AND co.cours_cloture > 0 AND s.date_seance <= @d
                   AND (ti.date_cotation IS NULL OR s.date_seance >= ti.date_cotation)
                 ORDER BY s.date_seance DESC) dc`);
  const titres = r.recordset as {
    idTitre: number; typeTitre: string; estCote: boolean; valeurNominale: number | null; coursSouscription: number | null;
    modeAmortissement: string | null; typeMarche: string | null; periodicite: string | null; tauxNet: number | null;
    tauxIrcm: number | null; dateJouissance: string | null; dernierCours: number | null; echu: number;
  }[];
  const echeances = await echeancesObligations(ex, titres.filter((t) => t.typeTitre === 'OBL').map((t) => t.idTitre));
  const prixParTitre: { t: number; c: number }[] = [];
  for (const t of titres) {
    if (t.echu) continue;
    const valeurNominale = t.valeurNominale == null ? null : Number(t.valeurNominale);
    const obligation: Obligation | null = t.typeTitre === 'OBL'
      ? { ...t, valeurNominale: valeurNominale ?? 0, echeances: echeances.get(t.idTitre) ?? [] } : null;
    const nominal = obligation ? nominalAmorti(obligation, d) : valeurNominale;
    const { cours } = prix({
      typeTitre: t.typeTitre, estCote: t.estCote, valeurNominale, dernierCours: t.dernierCours == null ? null : Number(t.dernierCours),
      coursSouscription: t.coursSouscription == null ? null : Number(t.coursSouscription),
    }, nominal ?? 0);
    if (cours > 0) prixParTitre.push({ t: t.idTitre, c: cours });
  }
  return prixParTitre;
}

/** Taux annuel d'une rubrique pour la ligne b : barème du compte, du groupe, puis standard ; vide si exonérée. */
const tauxRubrique = (code: CodeRubrique, alias: string) => `
  OUTER APPLY (
    SELECT CASE
             WHEN ${code === 'COM_GSM' ? `ISNULL(b.mode_gestion, N'') <> N'${GESTION_MANDAT}' OR ` : ''}EXISTS (
               SELECT 1 FROM compta.exoneration_facturation x
               LEFT JOIN referentiel.type_commission xt ON xt.id = x.id_type_commission
               WHERE x.statut = N'VALIDEE' AND x.date_debut <= @d AND (x.date_fin IS NULL OR x.date_fin >= @d)
                 AND (x.id_type_commission IS NULL OR xt.code = N'${code}')
                 AND ((x.type_cible = N'COMPTE' AND x.id_compte_titre = b.id_compte_titre)
                      OR (x.type_cible = N'GROUPE' AND x.id_groupe_client = b.id_groupe_client)
                      OR (x.type_cible = N'TITRE' AND x.id_titre = b.id_titre)
                      OR (x.type_cible = N'COMPTE_TITRE' AND x.id_compte_titre = b.id_compte_titre AND x.id_titre = b.id_titre)))
             THEN NULL
             ELSE (SELECT TOP (1) bf.taux FROM referentiel.bareme_frais bf
                   JOIN referentiel.type_commission tc ON tc.id = bf.id_type_commission
                   WHERE tc.code = N'${code}' AND tc.actif = 1 AND bf.statut = N'ACTIF' AND bf.taux IS NOT NULL
                     AND bf.date_debut <= @d AND (bf.date_fin IS NULL OR bf.date_fin >= @d)
                     AND ((bf.niveau = N'COMPTE' AND bf.id_compte_titre = b.id_compte_titre)
                          OR (bf.niveau = N'GROUPE' AND bf.id_groupe_client = b.id_groupe_client)
                          OR bf.niveau = N'STANDARD')
                   ORDER BY CASE bf.niveau WHEN N'COMPTE' THEN 0 WHEN N'GROUPE' THEN 1 ELSE 2 END, bf.date_debut DESC)
           END AS taux) ${alias}`;

const droitDuJour = (alias: string) =>
  `CAST(ROUND(b.valorisation * ISNULL(${alias}.taux, 0) / 100.0 * @jours / ${BASE_JOURS}, 6) AS DECIMAL(18, 6))`;

/**
 * Droits de garde d'une séance clôturée : une ligne par compte et titre qui doit quelque chose. Sans effet si la séance
 * est déjà calculée. Rend le nombre de lignes et leur total TTC.
 */
export async function calculerDroitsGarde(tx: sql.Transaction, auteur: Auteur, idSeance: number) {
  const s = await requete(tx).input('s', sql.BigInt, idSeance).query(`
    SELECT ${jour('s.date_seance', 'dateSeance')}, s.statut, s.droits_garde_calcules AS calcule, s.est_seance_reprise AS reprise,
           ${jour('(SELECT MAX(p.date_seance) FROM tenue.seance p WHERE p.date_seance < s.date_seance)', 'precedente')}
    FROM tenue.seance s WITH (UPDLOCK, HOLDLOCK) WHERE s.id = @s`);
  const seance = s.recordset[0] as { dateSeance: string; statut: string; calcule: boolean; reprise: boolean; precedente: string | null } | undefined;
  if (!seance) throw new ErreurMetier(404, 'SEANCE_INCONNUE', 'Séance introuvable.');
  if (seance.calcule || seance.reprise) return { lignes: 0, montant: 0, deja: true };
  const jours = seance.precedente ? Math.max(1, joursEntre(seance.precedente, seance.dateSeance)) : 1;
  const prixParTitre = await prixDuJour(tx, seance.dateSeance);
  const tva = await tauxTva(tx, seance.dateSeance);
  const r = await requete(tx)
    .input('s', sql.BigInt, idSeance)
    .input('d', sql.Date, seance.dateSeance)
    .input('jours', sql.Int, jours)
    .input('tva', sql.Decimal(12, 6), tva)
    .input('prix', sql.NVarChar(sql.MAX), JSON.stringify(prixParTitre))
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      WITH ${POSITIONS},
      px AS (SELECT CAST(JSON_VALUE(value, '$.t') AS BIGINT) AS id_titre, CAST(JSON_VALUE(value, '$.c') AS DECIMAL(18, 6)) AS cours
             FROM OPENJSON(@prix)),
      b AS (SELECT p.id_compte_titre, p.id_titre, p.quantite, px.cours,
                   CAST(ROUND(p.quantite * px.cours, 4) AS DECIMAL(18, 4)) AS valorisation, ct.id_groupe_client, ct.mode_gestion
            FROM pos p JOIN px ON px.id_titre = p.id_titre JOIN tenue.compte_titre ct ON ct.id = p.id_compte_titre),
      m AS (SELECT b.id_compte_titre, b.id_titre, b.quantite, b.cours, b.valorisation,
                   dg.taux AS tdg, ${droitDuJour('dg')} AS dg, cv.taux AS tcv, ${droitDuJour('cv')} AS cv,
                   ca.taux AS tca, ${droitDuJour('ca')} AS ca, ge.taux AS tge, ${droitDuJour('ge')} AS ge
            FROM b ${tauxRubrique('COM_CONSERVATION', 'dg')} ${tauxRubrique('COM_VALORISATION', 'cv')}
                   ${tauxRubrique('COM_ACTIF_EN_CONSERVATION', 'ca')} ${tauxRubrique('COM_GSM', 'ge')}),
      t AS (SELECT m.*, CAST(ROUND((m.dg + m.cv + m.ca + m.ge) * @tva / 100.0, 6) AS DECIMAL(18, 6)) AS tva FROM m)
      INSERT INTO compta.droit_garde_journalier (id_seance, id_compte_titre, id_titre, quantite, cours, valorisation,
             taux_droit_garde, droit_garde, taux_comval, comval, taux_com_actif, com_actif, taux_gestion, gestion, tva, montant_total, cree_par)
      SELECT @s, id_compte_titre, id_titre, quantite, cours, valorisation, tdg, dg, tcv, cv, tca, ca, tge, ge, tva,
             dg + cv + ca + ge + tva, @auteur
      FROM t WHERE dg + cv + ca + ge > 0;
      UPDATE tenue.seance SET droits_garde_calcules = 1, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @s;
      SELECT COUNT(*) AS n, ISNULL(SUM(montant_total), 0) AS total FROM compta.droit_garde_journalier WHERE id_seance = @s;`);
  const n = Number(r.recordset[0]?.n ?? 0);
  const montant = Number(r.recordset[0]?.total ?? 0);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'DROITS_GARDE_CALCULES', entite: 'tenue.seance', idEntite: idSeance, idSeance,
    idConnexion: auteur.idConnexion, detail: { dateSeance: seance.dateSeance, jours, lignes: n, montant },
  });
  return { lignes: n, montant, deja: false };
}

/** Séances clôturées depuis l'entrée en vigueur du barème des droits de garde et pas encore calculées. */
const SEANCES_EN_RETARD = `
  SELECT CAST(s.id AS INT) AS id, ${jour('s.date_seance', 'dateSeance')} FROM tenue.seance s
  WHERE s.statut = N'CLOTUREE' AND s.droits_garde_calcules = 0 AND s.est_seance_reprise = 0
    AND (@fin IS NULL OR s.date_seance <= @fin)
    AND s.date_seance >= (SELECT MIN(bf.date_debut) FROM referentiel.bareme_frais bf
                          JOIN referentiel.type_commission tc ON tc.id = bf.id_type_commission
                          WHERE tc.code IN (${LISTE_RUBRIQUES}) AND bf.statut = N'ACTIF')`;

/** Calcule, dans l'ordre des dates, les séances en retard jusqu'au jour donné (toutes à défaut). */
export async function rattraper(tx: sql.Transaction, auteur: Auteur, jusquAu: string | null = null) {
  const r = await requete(tx).input('fin', sql.Date, jusquAu).query(`${SEANCES_EN_RETARD} ORDER BY s.date_seance`);
  let lignes = 0;
  for (const s of r.recordset as { id: number }[]) lignes += (await calculerDroitsGarde(tx, auteur, s.id)).lignes;
  return { seances: r.recordset.length, lignes };
}

/**
 * Séance rouverte : ses droits quotidiens s'effacent et seront recalculés à la nouvelle clôture. Refusé s'ils sont
 * déjà facturés.
 */
export async function oublierDroitsGarde(tx: sql.Transaction, idSeance: number) {
  const r = await requete(tx).input('s', sql.BigInt, idSeance).query(`
    SELECT COUNT(*) AS n FROM compta.droit_garde_journalier WHERE id_seance = @s AND id_facture IS NOT NULL`);
  if (Number(r.recordset[0]?.n ?? 0) > 0) {
    throw new ErreurMetier(409, 'DROITS_GARDE_FACTURES', 'Les droits de garde de cette séance sont déjà facturés : elle ne peut pas être rouverte.');
  }
  await requete(tx).input('s', sql.BigInt, idSeance).query(`
    DELETE FROM compta.droit_garde_journalier WHERE id_seance = @s;
    UPDATE tenue.seance SET droits_garde_calcules = 0 WHERE id = @s;`);
}

/** Dernières séances et leur calcul : nombre de lignes et total, séances en retard. */
export async function journalier(ex: Executant) {
  const r = await requete(ex).input('fin', sql.Date, null).query(`
    SELECT TOP (30) CAST(s.id AS INT) AS id, ${jour('s.date_seance', 'dateSeance')}, s.statut, s.droits_garde_calcules AS calcule,
           CAST(COUNT(dj.id) AS INT) AS lignes, CAST(COUNT(DISTINCT dj.id_compte_titre) AS INT) AS comptes,
           ISNULL(SUM(dj.valorisation), 0) AS valorisation, ISNULL(SUM(dj.droit_garde + dj.comval + dj.com_actif + dj.gestion), 0) AS ht,
           ISNULL(SUM(dj.tva), 0) AS tva, ISNULL(SUM(dj.montant_total), 0) AS total,
           CAST(SUM(CASE WHEN dj.id_facture IS NOT NULL THEN 1 ELSE 0 END) AS INT) AS facturees
    FROM tenue.seance s
    LEFT JOIN compta.droit_garde_journalier dj ON dj.id_seance = s.id
    WHERE s.est_seance_reprise = 0
    GROUP BY s.id, s.date_seance, s.statut, s.droits_garde_calcules
    ORDER BY s.date_seance DESC;
    ${SEANCES_EN_RETARD};
    SELECT ISNULL(SUM(dj.montant_total), 0) AS total, ${jour('MIN(s.date_seance)', 'depuis')}
    FROM compta.droit_garde_journalier dj JOIN tenue.seance s ON s.id = dj.id_seance WHERE dj.id_facture IS NULL;`);
  const [seances, retard, attente] = r.recordsets as unknown as Record<string, unknown>[][];
  const nb = (x: Record<string, unknown>, k: string) => Number(x[k]);
  return {
    seances: seances!.map((x) => ({
      ...x, valorisation: nb(x, 'valorisation'), ht: nb(x, 'ht'), tva: nb(x, 'tva'), total: nb(x, 'total'),
    })),
    enRetard: retard!.length,
    nonFacture: { total: Number(attente![0]?.total ?? 0), depuis: (attente![0]?.depuis as string | null) ?? null },
  };
}

/** Détail du calcul d'une séance : une ligne par compte et titre. */
export async function detailSeance(ex: Executant, l: Lecteur, idSeance: number, page: number) {
  const r = await avecLecteur(requete(ex), l).input('s', sql.BigInt, idSeance)
    .input('saut', sql.Int, (page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(dj.id AS INT) AS id, CASE WHEN ${compteVisible('ct')} THEN ct.numero END AS compte,
             CASE WHEN ${compteVisible('ct')} THEN t.nom_ou_raison_sociale END AS client,
             ti.code AS titre, dj.quantite, dj.cours, dj.valorisation, dj.taux_droit_garde AS tauxDroitGarde, dj.droit_garde AS droitGarde,
             dj.taux_comval AS tauxComval, dj.comval, dj.taux_com_actif AS tauxComActif, dj.com_actif AS comActif,
             dj.taux_gestion AS tauxGestion, dj.gestion, dj.tva, dj.montant_total AS total, f.numero AS facture
      FROM compta.droit_garde_journalier dj
      JOIN tenue.compte_titre ct ON ct.id = dj.id_compte_titre
      JOIN referentiel.titre ti ON ti.id = dj.id_titre
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN compta.facture f ON f.id = dj.id_facture
      WHERE dj.id_seance = @s
      ORDER BY ct.numero, ti.code
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  const num = ['quantite', 'cours', 'valorisation', 'tauxDroitGarde', 'droitGarde', 'tauxComval', 'comval', 'tauxComActif', 'comActif',
    'tauxGestion', 'gestion', 'tva', 'total'];
  return decouper(r.recordset.map((x) => {
    const y: Record<string, unknown> = { ...x };
    for (const k of num) y[k] = x[k] == null ? null : Number(x[k]);
    return y;
  }));
}

// ---------------------------------------------------------------------------------------------------------------
// Factures calculées

interface LigneFacture { code: CodeRubrique; idTypeCommission: number; base: number | null; taux: number | null; ht: number; tva: number }
interface FactureCalculee {
  idCompteTitre: number; idClient: number; valorisation: number; lignes: LigneFacture[]; ht: number; tva: number; ttc: number;
}

/** Droits quotidiens non facturés de la période, cumulés par compte et arrondis au franc par rubrique. */
async function calculerFactures(ex: Executant, debut: string, fin: string): Promise<FactureCalculee[]> {
  const sommes = RUBRIQUES.map((r) => `SUM(dj.${r.montant}) AS [m_${r.code}], MAX(dj.${r.taux}) AS [t_${r.code}]`).join(', ');
  const r = await requete(ex).input('debut', sql.Date, debut).input('fin', sql.Date, fin).query(`
    SELECT CAST(dj.id_compte_titre AS INT) AS idCompteTitre, CAST(ct.id_client AS INT) AS idClient, ${sommes}
    FROM compta.droit_garde_journalier dj
    JOIN tenue.seance s ON s.id = dj.id_seance
    JOIN tenue.compte_titre ct ON ct.id = dj.id_compte_titre
    WHERE s.date_seance BETWEEN @debut AND @fin AND dj.id_facture IS NULL AND ct.id_client IS NOT NULL
    GROUP BY dj.id_compte_titre, ct.id_client
    ORDER BY dj.id_compte_titre;
    SELECT CAST(id AS INT) AS id, code FROM referentiel.type_commission WHERE code IN (${LISTE_RUBRIQUES});`);
  const [lignes, types] = r.recordsets as unknown as Record<string, unknown>[][];
  const idType = new Map(types!.map((x) => [x.code as string, x.id as number]));
  const duree = joursEntre(debut, fin) + 1;
  const tva = await tauxTva(ex, fin);
  const factures: FactureCalculee[] = [];
  for (const x of lignes!) {
    const rubriques: LigneFacture[] = [];
    for (const rb of RUBRIQUES) {
      const somme = Number(x[`m_${rb.code}`] ?? 0);
      const ht = arrondiFcfa(somme);
      if (ht <= 0) continue;
      const taux = x[`t_${rb.code}`] == null ? null : Number(x[`t_${rb.code}`]);
      const base = taux ? Math.round(somme / ((taux / 100) * (duree / BASE_JOURS))) : null;
      rubriques.push({ code: rb.code, idTypeCommission: idType.get(rb.code)!, base, taux, ht, tva: arrondiFcfa((ht * tva) / 100) });
    }
    if (!rubriques.length) continue;
    const ht = rubriques.reduce((s, l) => s + l.ht, 0);
    const taxe = rubriques.reduce((s, l) => s + l.tva, 0);
    factures.push({
      idCompteTitre: x.idCompteTitre as number, idClient: x.idClient as number,
      valorisation: Math.max(0, ...rubriques.map((l) => l.base ?? 0)), lignes: rubriques, ht, tva: taxe, ttc: ht + taxe,
    });
  }
  return factures;
}

async function ecrireFactures(
  tx: sql.Transaction, auteur: Auteur, c: { id: number; numero: string; debut: string; fin: string; dateFacture: string },
  factures: FactureCalculee[],
) {
  const exclus = await requete(tx).input('c', sql.BigInt, c.id).query(`
    SELECT CAST(id_compte_titre AS INT) AS ct FROM compta.facture WHERE id_campagne_facturation = @c AND exclue = 1`);
  const exclues = new Set(exclus.recordset.map((x) => x.ct as number));
  await requete(tx).input('c', sql.BigInt, c.id).query(`
    DELETE FROM compta.facture_ligne WHERE id_facture IN (SELECT id FROM compta.facture WHERE id_campagne_facturation = @c);
    DELETE FROM compta.facture WHERE id_campagne_facturation = @c;`);
  const tva = await tauxTva(tx, c.fin);
  for (const [i, f] of factures.entries()) {
    const ins = await requete(tx)
      .input('numero', sql.NVarChar(64), `${c.numero}/${String(i + 1).padStart(4, '0')}`)
      .input('c', sql.BigInt, c.id)
      .input('client', sql.BigInt, f.idClient)
      .input('ct', sql.BigInt, f.idCompteTitre)
      .input('d', sql.Date, c.dateFacture)
      .input('debut', sql.Date, c.debut)
      .input('fin', sql.Date, c.fin)
      .input('valo', sql.Decimal(18, 4), f.valorisation)
      .input('ht', sql.Decimal(18, 4), f.ht)
      .input('tva', sql.Decimal(18, 4), f.tva)
      .input('ttc', sql.Decimal(18, 4), f.ttc)
      .input('exclue', sql.Bit, exclues.has(f.idCompteTitre))
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        DECLARE @ins TABLE (id BIGINT);
        INSERT INTO compta.facture (numero, type_piece, id_campagne_facturation, id_client, id_compte_titre, date_facture, periode_debut,
                                    periode_fin, valorisation, montant_ht, montant_tva, montant_ttc, statut, exclue, cree_par)
        OUTPUT INSERTED.id INTO @ins
        VALUES (@numero, N'FACTURE', @c, @client, @ct, @d, @debut, @fin, @valo, @ht, @tva, @ttc, N'EN_ATTENTE', @exclue, @auteur);
        SELECT CAST(id AS INT) AS id FROM @ins`);
    const idFacture = Number(ins.recordset[0]!.id);
    for (const l of f.lignes) {
      await requete(tx)
        .input('f', sql.BigInt, idFacture)
        .input('tc', sql.BigInt, l.idTypeCommission)
        .input('base', sql.Decimal(18, 4), l.base)
        .input('taux', sql.Decimal(12, 6), l.taux)
        .input('duree', sql.Int, joursEntre(c.debut, c.fin) + 1)
        .input('ht', sql.Decimal(18, 4), l.ht)
        .input('ttva', sql.Decimal(12, 6), tva)
        .input('tva', sql.Decimal(18, 4), l.tva)
        .input('auteur', sql.NVarChar(128), auteur.login).query(`
          INSERT INTO compta.facture_ligne (id_facture, id_type_commission, base, taux, duree_jours, montant_ht, taux_tva, montant_tva, cree_par)
          VALUES (@f, @tc, @base, @taux, @duree, @ht, @ttva, @tva, @auteur)`);
    }
  }
  return majTotaux(tx, c.id);
}

/** Totaux de la campagne et de son opération : factures non écartées. */
async function majTotaux(tx: sql.Transaction, idCampagne: number) {
  const r = await requete(tx).input('c', sql.BigInt, idCampagne).query(`
    DECLARE @ht DECIMAL(18, 4), @tva DECIMAL(18, 4), @n INT;
    SELECT @ht = ISNULL(SUM(montant_ht), 0), @tva = ISNULL(SUM(montant_tva), 0), @n = COUNT(*)
    FROM compta.facture WHERE id_campagne_facturation = @c AND exclue = 0;
    UPDATE compta.campagne_facturation SET total_ht = @ht, total_tva = @tva, total_ttc = @ht + @tva WHERE id = @c;
    UPDATE o SET montant_brut = @ht + @tva, total_frais = 0, montant_net = @ht + @tva
    FROM tenue.operation o JOIN compta.campagne_facturation c ON c.numero = o.reference
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.code = N'${TYPE_ENVELOPPE}'
    WHERE c.id = @c;
    SELECT @n AS factures, @ht AS ht, @tva AS tva, @ht + @tva AS ttc;`);
  const x = r.recordset[0]!;
  return { factures: Number(x.factures), ht: Number(x.ht), tva: Number(x.tva), ttc: Number(x.ttc) };
}

// ---------------------------------------------------------------------------------------------------------------
// Campagnes

export interface SaisieCampagne { debut: string; fin: string; libelle?: string | null }

async function controlerPeriode(ex: Executant, debut: string, fin: string, dateSeance: string, exclure: number | null) {
  if (debut > fin) throw new ErreurMetier(400, 'PERIODE_INVALIDE', 'La période commence après sa fin.');
  if (fin >= dateSeance) {
    throw new ErreurMetier(409, 'PERIODE_NON_CLOSE',
      `La période doit être close avant la séance du ${dateSeance} : sa dernière séance doit être clôturée.`);
  }
  const deja = await requete(ex).input('debut', sql.Date, debut).input('fin', sql.Date, fin).input('exclure', sql.BigInt, exclure).query(`
    SELECT TOP (1) numero, ${jour('periode_debut', 'debut')}, ${jour('periode_fin', 'fin')}
    FROM compta.campagne_facturation WITH (UPDLOCK, HOLDLOCK)
    WHERE type_facturation = N'DROIT_GARDE' AND statut <> N'ANNULEE' AND periode_debut <= @fin AND periode_fin >= @debut
      AND (@exclure IS NULL OR id <> @exclure)`);
  if (deja.recordset.length) {
    const d = deja.recordset[0]!;
    throw new ErreurMetier(409, 'PERIODE_FACTUREE', `La campagne ${d.numero as string} couvre déjà du ${d.debut as string} au ${d.fin as string}.`);
  }
}

/** Aperçu d'une campagne : séances en retard calculées dans la transaction, puis annulées. */
export async function apercu(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieCampagne) {
  const seance = await seanceOuverte(tx);
  await controlerPeriode(tx, s.debut, s.fin, seance.dateSeance, null);
  const rattrapage = await rattraper(tx, auteur, s.fin);
  const factures = await calculerFactures(tx, s.debut, s.fin);
  return { debut: s.debut, fin: s.fin, rattrapage, ...(await habiller(tx, l, factures)) };
}

async function habiller(ex: Executant, l: Lecteur, factures: FactureCalculee[]) {
  const ids = factures.map((f) => f.idCompteTitre);
  const comptes = new Map<number, { compte: string | null; client: string | null }>();
  if (ids.length) {
    const r = await avecLecteur(requete(ex), l).input('ids', sql.NVarChar(sql.MAX), ids.join(',')).query(`
      SELECT CAST(ct.id AS INT) AS id, CASE WHEN ${compteVisible('ct')} THEN ct.numero END AS compte,
             CASE WHEN ${compteVisible('ct')} THEN t.nom_ou_raison_sociale END AS client
      FROM tenue.compte_titre ct
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE ct.id IN (SELECT CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, N','))`);
    for (const x of r.recordset) comptes.set(x.id as number, { compte: x.compte, client: x.client });
  }
  return {
    factures: factures.map((f) => ({ ...f, ...(comptes.get(f.idCompteTitre) ?? { compte: null, client: null }) })),
    totaux: {
      factures: factures.length, ht: factures.reduce((s, f) => s + f.ht, 0), tva: factures.reduce((s, f) => s + f.tva, 0),
      ttc: factures.reduce((s, f) => s + f.ttc, 0),
    },
  };
}

export async function creer(tx: sql.Transaction, auteur: Auteur, s: SaisieCampagne) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  await controlerPeriode(tx, s.debut, s.fin, seance.dateSeance, null);
  const rattrapage = await rattraper(tx, auteur, s.fin);
  const factures = await calculerFactures(tx, s.debut, s.fin);
  if (!factures.length) {
    throw new ErreurMetier(409, 'AUCUN_DROIT', `Aucun droit de garde à facturer du ${s.debut} au ${s.fin} : vérifiez le barème et les séances calculées.`);
  }
  const numero = await prochainNumero(tx, PREFIXE_CAMPAGNE, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const libelle = s.libelle?.trim() || `Droits de garde du ${s.debut} au ${s.fin}`;
  const op = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(64), TYPE_ENVELOPPE)
    .input('seance', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance)
    .input('dv', sql.Date, s.fin)
    .input('libelle', sql.NVarChar(255), libelle.slice(0, 255))
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle, reference, canal, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @d, @dv, N'EN_ATTENTE', @libelle, @numero, N'GUICHET', @auteur
      FROM referentiel.type_operation t WHERE t.code = @type;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  if (!op.recordset.length) throw new ErreurMetier(500, 'TYPE_OPERATION_ABSENT', `Le type d’opération ${TYPE_ENVELOPPE} est absent : passez la migration 57.`);
  const idOperation = Number(op.recordset[0]!.id);
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('libelle', sql.NVarChar(255), libelle.slice(0, 255))
    .input('seance', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance)
    .input('debut', sql.Date, s.debut)
    .input('fin', sql.Date, s.fin)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO compta.campagne_facturation (numero, type_facturation, mode_calcul, libelle, id_seance, date_facturation, periode_debut,
                                               periode_fin, total_ht, total_tva, total_ttc, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, N'DROIT_GARDE', N'ENCOURS_QUOTIDIEN', @libelle, @seance, @d, @debut, @fin, 0, 0, 0, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  const totaux = await ecrireFactures(tx, auteur, { id, numero, debut: s.debut, fin: s.fin, dateFacture: seance.dateSeance }, factures);
  await poserEtapes(tx, auteur, idOperation, await rolesDuCircuit(tx, TYPE_ENVELOPPE, totaux.ttc, seance.dateSeance));
  await annoncerEtape(tx, auteur, OBJET, id, idOperation, `facturation ${numero} (${s.debut} au ${s.fin})`);
  await auditer(tx, {
    idUtilisateur, action: 'FACTURATION_CALCULEE', entite: 'compta.campagne_facturation', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { numero, debut: s.debut, fin: s.fin, rattrapage, ...totaux },
  });
  return { id, numero, statut: 'EN_ATTENTE' as const, rattrapage, ...totaux };
}

const LISTE = `
  SELECT CAST(c.id AS INT) AS id, c.numero, c.statut, c.libelle, ${jour('c.periode_debut', 'debut')}, ${jour('c.periode_fin', 'fin')},
         ${jour('c.date_facturation', 'dateFacturation')}, c.total_ht AS ht, c.total_tva AS tva, c.total_ttc AS ttc,
         (SELECT COUNT(*) FROM compta.facture f WHERE f.id_campagne_facturation = c.id AND f.exclue = 0) AS factures,
         (SELECT COUNT(*) FROM compta.facture f WHERE f.id_campagne_facturation = c.id AND f.statut = N'REGLEE') AS reglees,
         c.cree_par AS saisiPar, CAST(o.id AS INT) AS idOperation, o.motif_annulation AS motifAnnulation,
         (SELECT TOP 1 v.role_validateur FROM tenue.etape_validation v
          WHERE v.id_operation = o.id AND v.statut = N'EN_ATTENTE' ORDER BY v.niveau) AS roleAttendu
  FROM compta.campagne_facturation c
  JOIN tenue.operation o ON o.reference = c.numero
  JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.code = N'${TYPE_ENVELOPPE}'`;

const versCampagne = (x: Record<string, unknown>) => ({ ...x, ht: Number(x.ht ?? 0), tva: Number(x.tva ?? 0), ttc: Number(x.ttc ?? 0) });

export async function lister(ex: Executant, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await requete(ex)
    .input('onglet', sql.NVarChar(32), f.onglet)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
      WHERE c.type_facturation = N'DROIT_GARDE' AND c.statut = @onglet
        AND (@motif IS NULL OR c.numero LIKE @motif ESCAPE N'\\' OR c.libelle LIKE @motif ESCAPE N'\\')
      ORDER BY c.periode_debut DESC, c.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versCampagne));
}

export async function compteurs(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT statut, COUNT(*) AS n FROM compta.campagne_facturation WHERE type_facturation = N'DROIT_GARDE' GROUP BY statut;
    SELECT COUNT(*) AS n FROM compta.facture WHERE type_piece = N'FACTURE' AND statut = N'VALIDEE';
    SELECT COUNT(*) AS n FROM compta.exoneration_facturation WHERE statut = N'EN_ATTENTE';
    SELECT COUNT(*) AS n FROM compta.facture WHERE type_piece = N'AVOIR' AND statut = N'EN_ATTENTE';`);
  const [campagnes, aRegler, exonerations, avoirs] = r.recordsets as unknown as Record<string, unknown>[][];
  const n = Object.fromEntries(campagnes!.map((x) => [x.statut as string, Number(x.n)]));
  return {
    ...(Object.fromEntries(ONGLETS.map((o) => [o, n[o] ?? 0])) as Record<Onglet, number>),
    A_REGLER: Number(aRegler![0]?.n ?? 0),
    EXONERATIONS: Number(exonerations![0]?.n ?? 0),
    AVOIRS: Number(avoirs![0]?.n ?? 0),
  };
}

interface Campagne {
  id: number; numero: string; statut: Onglet; debut: string; fin: string; idOperation: number; saisiPar: string; ttc: number;
}

async function lireCampagne(ex: Executant, id: number, verrou = false): Promise<Campagne> {
  const r = await requete(ex).input('id', sql.BigInt, id).query(
    `${LISTE.replace('FROM compta.campagne_facturation c', `FROM compta.campagne_facturation c${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)}
     WHERE c.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'CAMPAGNE_INCONNUE', 'Campagne de facturation introuvable.');
  return versCampagne(r.recordset[0]!) as unknown as Campagne;
}

const FACTURES = `
  SELECT CAST(f.id AS INT) AS id, f.numero, f.statut, f.exclue, CAST(ct.id AS INT) AS idCompteTitre,
         CASE WHEN ${compteVisible('ct')} THEN ct.numero END AS compte,
         CASE WHEN ${compteVisible('ct')} THEN t.nom_ou_raison_sociale END AS client,
         ${jour('f.date_facture', 'dateFacture')}, ${jour('f.periode_debut', 'debut')}, ${jour('f.periode_fin', 'fin')},
         f.valorisation, f.montant_ht AS ht, f.montant_tva AS tva, f.montant_ttc AS ttc, f.mode_reglement AS modeReglement,
         o.numero AS operationReglement, ${jour('o.date_operation', 'dateReglement')}, c.numero AS campagne,
         CAST(c.id AS INT) AS idCampagne,
         (SELECT ISNULL(SUM(av.montant_ttc), 0) FROM compta.facture av
          WHERE av.id_facture_origine = f.id AND av.type_piece = N'AVOIR' AND av.statut = N'REGLEE') AS avoirs,
         CAST(CASE WHEN EXISTS (SELECT 1 FROM compta.facture av WHERE av.id_facture_origine = f.id AND av.type_piece = N'AVOIR'
                                  AND av.statut = N'EN_ATTENTE') THEN 1 ELSE 0 END AS BIT) AS avoirEnAttente
  FROM compta.facture f
  JOIN tenue.compte_titre ct ON ct.id = f.id_compte_titre
  LEFT JOIN referentiel.client cl ON cl.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = cl.id_tiers
  LEFT JOIN compta.campagne_facturation c ON c.id = f.id_campagne_facturation
  LEFT JOIN tenue.operation o ON o.id = f.id_operation_reglement`;

const versFacture = (x: Record<string, unknown>) => ({
  ...x, id: x.id as number, valorisation: x.valorisation == null ? null : Number(x.valorisation), ht: Number(x.ht), tva: Number(x.tva), ttc: Number(x.ttc),
  avoirs: Number(x.avoirs ?? 0), avoirEnAttente: Boolean(x.avoirEnAttente),
});

async function lignesDesFactures(ex: Executant, ids: number[]) {
  const parFacture = new Map<number, unknown[]>();
  if (!ids.length) return parFacture;
  const r = await requete(ex).input('ids', sql.NVarChar(sql.MAX), ids.join(',')).query(`
    SELECT CAST(l.id_facture AS INT) AS idFacture, tc.code, tc.libelle, l.base, l.taux, l.duree_jours AS duree, l.montant_ht AS ht,
           l.taux_tva AS tauxTva, l.montant_tva AS tva
    FROM compta.facture_ligne l JOIN referentiel.type_commission tc ON tc.id = l.id_type_commission
    WHERE l.id_facture IN (SELECT CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, N','))
    ORDER BY l.id_facture, tc.code`);
  for (const x of r.recordset) {
    const l = {
      code: x.code, libelle: x.libelle, base: x.base == null ? null : Number(x.base), taux: x.taux == null ? null : Number(x.taux),
      duree: x.duree, ht: Number(x.ht), tauxTva: x.tauxTva == null ? null : Number(x.tauxTva), tva: Number(x.tva),
    };
    parFacture.set(x.idFacture as number, [...(parFacture.get(x.idFacture as number) ?? []), l]);
  }
  return parFacture;
}

export async function fiche(ex: Executant, l: Lecteur, id: number) {
  const c = await lireCampagne(ex, id);
  let possible: { niveau: number; role: string } | null = null;
  let refus: string | null = null;
  if (c.statut === 'EN_ATTENTE') {
    try {
      possible = await controlerValideur(ex, l.idUtilisateur, c.saisiPar, await lireEtapes(ex, c.idOperation), 'campagne');
    } catch (e) {
      if (!(e instanceof ErreurMetier)) throw e;
      refus = e.message;
    }
  }
  const f = await avecLecteur(requete(ex), l).input('c', sql.BigInt, id).query(`
    ${FACTURES} WHERE f.id_campagne_facturation = @c ORDER BY ct.numero`);
  const factures = f.recordset.map(versFacture);
  const lignes = await lignesDesFactures(ex, factures.map((x) => x.id as number));
  return {
    campagne: c,
    factures: factures.map((x) => ({ ...x, lignes: lignes.get(x.id as number) ?? [] })),
    etapes: await etapesAffichees(ex, c.idOperation),
    validation: { possible, refus },
  };
}

function exigerAuteur(c: Campagne, auteur: Auteur) {
  if (c.saisiPar !== auteur.login) throw new ErreurMetier(403, 'ACTION_INTERDITE', 'Seul l’auteur de la campagne la recalcule, l’annule ou en écarte une facture.');
}

async function exigerModifiable(tx: sql.Transaction, c: Campagne) {
  if (c.statut !== 'REJETEE' && !(c.statut === 'EN_ATTENTE' && !(await lireEtapes(tx, c.idOperation)).some((x) => x.statut === 'VALIDEE'))) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seule une campagne rejetée, ou en attente sans aucune validation, se modifie.');
  }
}

/** Remet la campagne en attente et repose son circuit après une modification. */
async function resoumettre(tx: sql.Transaction, auteur: Auteur, seance: Seance, c: Campagne, ttc: number) {
  await requete(tx).input('id', sql.BigInt, c.id).input('op', sql.BigInt, c.idOperation).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE compta.campagne_facturation SET statut = N'EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
    UPDATE tenue.operation SET statut = N'EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  await poserEtapes(tx, auteur, c.idOperation, await rolesDuCircuit(tx, TYPE_ENVELOPPE, ttc, seance.dateSeance));
  await annoncerEtape(tx, auteur, OBJET, c.id, c.idOperation, `facturation ${c.numero}`);
}

/** Recalcul par son auteur : séances en retard calculées, droits et exonérations relus, circuit reposé. */
export async function recalculer(tx: sql.Transaction, auteur: Auteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const c = await lireCampagne(tx, id, true);
  exigerAuteur(c, auteur);
  await exigerModifiable(tx, c);
  const rattrapage = await rattraper(tx, auteur, c.fin);
  const factures = await calculerFactures(tx, c.debut, c.fin);
  if (!factures.length) throw new ErreurMetier(409, 'AUCUN_DROIT', 'Plus aucun droit de garde à facturer sur cette période : annulez la campagne.');
  const totaux = await ecrireFactures(tx, auteur, { id, numero: c.numero, debut: c.debut, fin: c.fin, dateFacture: seance.dateSeance }, factures);
  await resoumettre(tx, auteur, seance, c, totaux.ttc);
  await auditer(tx, {
    idUtilisateur, action: 'FACTURATION_RECALCULEE', entite: 'compta.campagne_facturation', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { numero: c.numero, avant: { ttc: c.ttc }, apres: totaux, rattrapage },
  });
  return { id, numero: c.numero, statut: 'EN_ATTENTE' as const, ...totaux };
}

/** Écarte une facture de la campagne, ou l'y remet ; ses droits restent à facturer par une campagne ultérieure. */
export async function exclure(tx: sql.Transaction, auteur: Auteur, idFacture: number, exclue: boolean) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const f = await requete(tx).input('f', sql.BigInt, idFacture).query(`
    SELECT CAST(id_campagne_facturation AS INT) AS idCampagne, numero FROM compta.facture WITH (UPDLOCK) WHERE id = @f`);
  const idCampagne = f.recordset[0]?.idCampagne as number | undefined;
  if (!idCampagne) throw new ErreurMetier(404, 'FACTURE_INCONNUE', 'Facture introuvable.');
  const c = await lireCampagne(tx, idCampagne, true);
  exigerAuteur(c, auteur);
  await exigerModifiable(tx, c);
  await requete(tx).input('f', sql.BigInt, idFacture).input('x', sql.Bit, exclue).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE compta.facture SET exclue = @x, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @f`);
  const totaux = await majTotaux(tx, c.id);
  if (!totaux.factures) throw new ErreurMetier(409, 'AUCUNE_FACTURE', 'Une campagne garde au moins une facture : annulez-la plutôt.');
  await resoumettre(tx, auteur, seance, c, totaux.ttc);
  await auditer(tx, {
    idUtilisateur, action: exclue ? 'FACTURE_ECARTEE' : 'FACTURE_REPRISE', entite: 'compta.facture', idEntite: idFacture,
    idConnexion: auteur.idConnexion, detail: { campagne: c.numero, facture: f.recordset[0]!.numero, ...totaux },
  });
  return { id: idFacture, exclue, ...totaux };
}

export async function valider(tx: sql.Transaction, auteur: Auteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const c = await lireCampagne(tx, id, true);
  if (c.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'La campagne n’est pas en attente de validation.');
  const etapes = await lireEtapes(tx, c.idOperation);
  const { niveau } = await controlerValideur(tx, idUtilisateur, c.saisiPar, etapes, 'campagne');
  const dernier = !etapes.some((x) => x.statut === 'EN_ATTENTE' && x.niveau > niveau);
  const issue = dernier ? await facturer(tx, auteur, seance, c) : null;

  await requete(tx).input('op', sql.BigInt, c.idOperation).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('dernier', sql.Bit, dernier).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      IF @dernier = 1
      BEGIN
        UPDATE tenue.operation SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;
        UPDATE compta.campagne_facturation SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(),
               modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
      END`);
  if (dernier) await annoncerIssue(tx, auteur, OBJET, id, c.idOperation, 'VALIDEE', { designation: `facturation ${c.numero}` });
  else await annoncerEtape(tx, auteur, OBJET, id, c.idOperation, `facturation ${c.numero}`);
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'FACTURATION_VALIDEE' : 'FACTURATION_NIVEAU_VALIDE', entite: 'compta.campagne_facturation',
    idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: c.numero, niveau, ttc: c.ttc, ...issue },
  });
  return { id, numero: c.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau, ...issue };
}

/**
 * Dernière validation : factures numérotées dans la suite continue, droits quotidiens rattachés, prélèvement de celles
 * que le disponible couvre. Refusée si les droits de la période ont changé depuis le calcul.
 */
async function facturer(tx: sql.Transaction, auteur: Auteur, seance: Seance, c: Campagne) {
  const enregistrees = await requete(tx).input('c', sql.BigInt, c.id).query(`
    SELECT CAST(id_compte_titre AS INT) AS ct, montant_ht AS ht FROM compta.facture WHERE id_campagne_facturation = @c`);
  const avant = new Map(enregistrees.recordset.map((x) => [x.ct as number, Number(x.ht)]));
  const refaites = await calculerFactures(tx, c.debut, c.fin);
  if (refaites.length !== avant.size || refaites.some((f) => avant.get(f.idCompteTitre) !== f.ht)) {
    throw new ErreurMetier(409, 'CALCUL_PERIME',
      'Des droits de garde, des exonérations ou des séances de la période ont changé depuis le calcul : son auteur la recalcule, puis elle est validée à nouveau.');
  }
  const r = await requete(tx).input('c', sql.BigInt, c.id).query(`
    SELECT CAST(f.id AS INT) AS id, CAST(f.id_compte_titre AS INT) AS ct, f.exclue FROM compta.facture f
    JOIN tenue.compte_titre ct ON ct.id = f.id_compte_titre
    WHERE f.id_campagne_facturation = @c ORDER BY ct.numero`);
  let emises = 0;
  let reglees = 0;
  for (const x of r.recordset as { id: number; ct: number; exclue: boolean }[]) {
    if (x.exclue) {
      await requete(tx).input('f', sql.BigInt, x.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE compta.facture SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @f`);
      continue;
    }
    const numero = await prochainNumero(tx, PREFIXE_FACTURE, Number(seance.dateSeance.slice(0, 4)), auteur.login);
    await requete(tx).input('f', sql.BigInt, x.id).input('numero', sql.NVarChar(64), numero).input('ct', sql.BigInt, x.ct)
      .input('d', sql.Date, seance.dateSeance).input('debut', sql.Date, c.debut).input('fin', sql.Date, c.fin)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE compta.facture SET numero = @numero, statut = N'VALIDEE', date_facture = @d, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id = @f;
        UPDATE dj SET id_facture = @f, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        FROM compta.droit_garde_journalier dj JOIN tenue.seance s ON s.id = dj.id_seance
        WHERE dj.id_compte_titre = @ct AND dj.id_facture IS NULL AND s.date_seance BETWEEN @debut AND @fin;`);
    emises++;
    if (await regler(tx, auteur, seance, x.id, false)) reglees++;
  }
  return { emises, reglees, aRegler: emises - reglees };
}

/**
 * Prélèvement d'une facture validée sur le compte espèces : opération FAC_REG validée, mouvement, pièce comptable.
 * Strict : refus motivé (compte inactif, provision insuffisante) ; sinon la facture reste simplement à régler.
 */
async function regler(tx: sql.Transaction, auteur: Auteur, seance: Seance, idFacture: number, strict: boolean): Promise<boolean> {
  const r = await requete(tx).input('f', sql.BigInt, idFacture).query(`
    SELECT f.numero, f.statut, CAST(f.id_compte_titre AS INT) AS ct, f.montant_ht AS ht, f.montant_tva AS tva, f.montant_ttc AS ttc,
           ${jour('f.periode_debut', 'debut')}, ${jour('f.periode_fin', 'fin')}
    FROM compta.facture f WITH (UPDLOCK, HOLDLOCK) WHERE f.id = @f;
    SELECT tc.code, l.montant_ht - ISNULL(a.ht, 0) AS ht FROM compta.facture_ligne l
    JOIN referentiel.type_commission tc ON tc.id = l.id_type_commission
    OUTER APPLY (${AVOIRS_IMPUTES('l')}) a
    WHERE l.id_facture = @f;
    SELECT ISNULL(SUM(montant_tva), 0) AS tva, ISNULL(SUM(montant_ttc), 0) AS ttc FROM compta.facture
    WHERE id_facture_origine = @f AND type_piece = N'AVOIR' AND statut = N'REGLEE';`);
  const [entetes, lignes, avoirs] = r.recordsets as unknown as Record<string, unknown>[][];
  const f = entetes![0];
  if (!f) throw new ErreurMetier(404, 'FACTURE_INCONNUE', 'Facture introuvable.');
  if (f.statut !== 'VALIDEE') {
    if (strict) throw new ErreurMetier(409, 'FACTURE_NON_A_REGLER', 'Seule une facture validée et non réglée se prélève.');
    return false;
  }
  const ttc = Number(f.ttc) - Number(avoirs![0]!.ttc);
  const tva = Number(f.tva) - Number(avoirs![0]!.tva);
  let compte: Awaited<ReturnType<typeof compteOperationnel>>;
  try {
    compte = await compteOperationnel(tx, f.ct as number);
    if (!compte.idCompteEspeces) throw new ErreurMetier(409, 'COMPTE_ESPECES_ABSENT', `Le compte ${compte.numero} n’a pas de compte espèces en francs CFA.`);
    exigerProvision(ttc, (await situationCompteTitre(tx, TOUS, compte.id)).provision, `la facture ${f.numero as string}`);
  } catch (e) {
    if (strict || !(e instanceof ErreurMetier)) throw e;
    return false;
  }
  const parRubrique = (codes: string[]) =>
    lignes!.filter((l) => codes.includes(l.code as string)).reduce((s, l) => s + Number(l.ht), 0);
  const numero = await prochainNumero(tx, PREFIXE_OPERATION, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const libelle = `Facture ${f.numero as string} : droits de garde du ${f.debut as string} au ${f.fin as string}`;
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(64), TYPE_REGLEMENT)
    .input('seance', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance)
    .input('libelle', sql.NVarChar(255), libelle.slice(0, 255))
    .input('reference', sql.NVarChar(64), f.numero as string)
    .input('ct', sql.BigInt, compte.id)
    .input('ce', sql.BigInt, compte.idCompteEspeces)
    .input('ttc', sql.Decimal(18, 4), ttc)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle, reference,
                                   id_compte_titre, id_compte_especes, montant_brut, total_frais, montant_net, canal, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @d, @d, N'VALIDEE', @libelle, @reference, @ct, @ce, @ttc, 0, @ttc, N'GUICHET', @auteur
      FROM referentiel.type_operation t WHERE t.code = @type;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  if (!ins.recordset.length) throw new ErreurMetier(500, 'TYPE_OPERATION_ABSENT', `Le type d’opération ${TYPE_REGLEMENT} est absent : passez la migration 57.`);
  const idOperation = Number(ins.recordset[0]!.id);
  await mouvementEspeces(tx, auteur, {
    idOperation, seance, idCompteEspeces: compte.idCompteEspeces!, sens: 'DEBIT', montant: ttc, dateValeur: seance.dateSeance,
  });
  await genererPieceOperation(tx, auteur, {
    idOperation,
    codeTypeOperation: TYPE_REGLEMENT,
    dateEcriture: seance.dateSeance,
    montants: {
      PRINCIPAL: ttc,
      COMMISSION: parRubrique(['COM_CONSERVATION']),
      COMMISSION_MARCHE: parRubrique(['COM_VALORISATION', 'COM_ACTIF_EN_CONSERVATION']),
      REVENU: parRubrique(['COM_GSM']),
      TVA: tva,
    },
    idTiers: compte.idTiers,
    nonResident: compte.resident === false,
    idCompteTresorerie: null,
    libelle: `${numero} ${libelle}`.slice(0, 255),
    numeroPiece: f.numero as string,
    reference: numero,
  });
  await requete(tx).input('f', sql.BigInt, idFacture).input('op', sql.BigInt, idOperation).input('mode', sql.NVarChar(64), MODE_PRELEVEMENT)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE compta.facture SET statut = N'REGLEE', mode_reglement = @mode, id_operation_reglement = @op,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @f`);
  return true;
}

/** Prélèvement demandé d'une facture restée à régler (provision insuffisante à la validation). */
export async function prelever(tx: sql.Transaction, auteur: Auteur, idFacture: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  await regler(tx, auteur, seance, idFacture, true);
  const f = await requete(tx).input('f', sql.BigInt, idFacture).query(`
    SELECT f.numero, f.montant_ttc AS ttc, o.numero AS operation FROM compta.facture f
    JOIN tenue.operation o ON o.id = f.id_operation_reglement WHERE f.id = @f`);
  const x = f.recordset[0]!;
  await auditer(tx, {
    idUtilisateur, action: 'FACTURE_PRELEVEE', entite: 'compta.facture', idEntite: idFacture, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { facture: x.numero, ttc: Number(x.ttc), operation: x.operation },
  });
  return { id: idFacture, numero: x.numero as string, operation: x.operation as string, statut: 'REGLEE' as const };
}

export async function rejeter(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const c = await lireCampagne(tx, id, true);
  if (c.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'La campagne n’est pas en attente de validation.');
  const { niveau } = await controlerValideur(tx, idUtilisateur, c.saisiPar, await lireEtapes(tx, c.idOperation), 'campagne');
  await requete(tx).input('op', sql.BigInt, c.idOperation).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('motif', sql.NVarChar(500), motif).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'REJETEE', valide_par = @u, valide_le = SYSUTCDATETIME(), motif = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      UPDATE tenue.operation SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;
      UPDATE compta.campagne_facturation SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;`);
  await annoncerIssue(tx, auteur, OBJET, id, c.idOperation, 'REJETEE', { motif, designation: `facturation ${c.numero}` });
  await auditer(tx, {
    idUtilisateur, action: 'FACTURATION_REJETEE', entite: 'compta.campagne_facturation', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: c.numero, niveau, motif },
  });
  return { id, numero: c.numero, statut: 'REJETEE' as const };
}

/** Annulation motivée par l'auteur : la période redevient facturable. */
export async function annuler(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const c = await lireCampagne(tx, id, true);
  exigerAuteur(c, auteur);
  if (c.statut !== 'EN_ATTENTE' && c.statut !== 'REJETEE') {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seule une campagne en attente ou rejetée s’annule.');
  }
  if (c.statut === 'EN_ATTENTE' && (await lireEtapes(tx, c.idOperation)).some((x) => x.statut === 'VALIDEE')) {
    throw new ErreurMetier(409, 'ANNULATION_INTERDITE', 'Une campagne déjà validée en partie ne s’annule pas.');
  }
  await requete(tx).input('id', sql.BigInt, id).input('op', sql.BigInt, c.idOperation).input('motif', sql.NVarChar(500), motif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE compta.facture SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id_campagne_facturation = @id;
      UPDATE compta.campagne_facturation SET statut = N'ANNULEE', motif_annulation = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id;
      UPDATE tenue.operation SET statut = N'ANNULEE', motif_annulation = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @op;
      UPDATE tenue.etape_validation SET statut = N'SANS_OBJET', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND statut = N'EN_ATTENTE';`);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'FACTURATION_ANNULEE', entite: 'compta.campagne_facturation', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: c.numero, motif },
  });
  return { id, numero: c.numero, statut: 'ANNULEE' as const };
}

// ---------------------------------------------------------------------------------------------------------------
// Factures

export async function listerFactures(
  ex: Executant, l: Lecteur, f: { etat: (typeof ETATS_FACTURE)[number]; recherche?: string; page: number; idCompte?: number },
) {
  const statut = f.etat === 'A_REGLER' ? 'VALIDEE' : f.etat;
  const r = await avecLecteur(requete(ex), l)
    .input('statut', sql.NVarChar(32), statut)
    .input('compte', sql.BigInt, f.idCompte ?? null)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${FACTURES}
      WHERE f.type_piece = N'FACTURE' AND f.statut = @statut AND ${compteVisible('ct')}
        AND (@compte IS NULL OR f.id_compte_titre = @compte)
        AND (@motif IS NULL OR f.numero LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\')
      ORDER BY f.date_facture DESC, f.numero DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  const page = decouper(r.recordset.map(versFacture));
  const lignes = await lignesDesFactures(ex, page.lignes.map((x) => x.id as number));
  return { ...page, lignes: page.lignes.map((x) => ({ ...x, lignes: lignes.get(x.id as number) ?? [] })) };
}

// ---------------------------------------------------------------------------------------------------------------
// Exonérations (RGM-065) : saisies puis validées par un autre utilisateur.

export interface SaisieExoneration {
  typeCible: (typeof CIBLES)[number];
  idCompteTitre: number | null;
  idGroupeClient: number | null;
  idTitre: number | null;
  codeRubrique: CodeRubrique | null;
  dateDebut: string;
  dateFin: string | null;
  motif: string;
}

export async function optionsExoneration(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT code, libelle FROM referentiel.type_commission WHERE code IN (${LISTE_RUBRIQUES}) ORDER BY code;
    SELECT CAST(id AS INT) AS id, code, libelle FROM referentiel.groupe_client ORDER BY libelle;
    SELECT CAST(ti.id AS INT) AS id, ti.code, ti.libelle FROM referentiel.titre ti
    WHERE ti.est_facture = 1 AND EXISTS (SELECT 1 FROM tenue.position p WHERE p.id_titre = ti.id AND p.quantite > 0)
    ORDER BY ti.code;`);
  const [rubriques, groupes, titres] = r.recordsets as unknown as Record<string, unknown>[][];
  return { rubriques, groupes, titres };
}

export async function listerExonerations(ex: Executant, l: Lecteur, f: { statut: (typeof ETATS_EXONERATION)[number]; page: number }) {
  const r = await avecLecteur(requete(ex), l)
    .input('statut', sql.NVarChar(32), f.statut)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(x.id AS INT) AS id, x.type_cible AS typeCible, x.statut,
             CASE WHEN ct.id IS NULL OR ${compteVisible('ct')} THEN ct.numero END AS compte, g.libelle AS groupe, ti.code AS titre,
             tc.code AS rubrique, tc.libelle AS rubriqueLibelle, ${jour('x.date_debut', 'dateDebut')}, ${jour('x.date_fin', 'dateFin')},
             x.motif, x.cree_par AS saisiPar, CONCAT(u.prenom, N' ', u.nom) AS validePar, CONVERT(CHAR(19), x.valide_le, 126) AS valideLe
      FROM compta.exoneration_facturation x
      LEFT JOIN tenue.compte_titre ct ON ct.id = x.id_compte_titre
      LEFT JOIN referentiel.groupe_client g ON g.id = x.id_groupe_client
      LEFT JOIN referentiel.titre ti ON ti.id = x.id_titre
      LEFT JOIN referentiel.type_commission tc ON tc.id = x.id_type_commission
      LEFT JOIN securite.utilisateur u ON u.id = x.valide_par
      WHERE x.statut = @statut
      ORDER BY x.date_debut DESC, x.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset);
}

export async function saisirExoneration(tx: sql.Transaction, auteur: Auteur, s: SaisieExoneration) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const veutCompte = s.typeCible === 'COMPTE' || s.typeCible === 'COMPTE_TITRE';
  const veutTitre = s.typeCible === 'TITRE' || s.typeCible === 'COMPTE_TITRE';
  if (veutCompte !== (s.idCompteTitre != null) || veutTitre !== (s.idTitre != null) || (s.typeCible === 'GROUPE') !== (s.idGroupeClient != null)) {
    throw new ErreurMetier(400, 'CIBLE_INCOMPLETE', 'Indiquez exactement la cible choisie : compte, groupe, titre, ou titre dans un compte.');
  }
  if (s.dateFin && s.dateFin < s.dateDebut) throw new ErreurMetier(400, 'PERIODE_INVALIDE', 'La fin précède le début.');
  const ins = await requete(tx)
    .input('type', sql.NVarChar(32), s.typeCible)
    .input('ct', sql.BigInt, s.idCompteTitre)
    .input('g', sql.BigInt, s.idGroupeClient)
    .input('t', sql.BigInt, s.idTitre)
    .input('rubrique', sql.NVarChar(64), s.codeRubrique)
    .input('debut', sql.Date, s.dateDebut)
    .input('fin', sql.Date, s.dateFin)
    .input('motif', sql.NVarChar(500), s.motif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @tc BIGINT = (SELECT id FROM referentiel.type_commission WHERE code = @rubrique);
      IF @rubrique IS NOT NULL AND @tc IS NULL THROW 51000, N'Rubrique inconnue.', 1;
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO compta.exoneration_facturation (type_cible, id_compte_titre, id_groupe_client, id_titre, id_type_commission, date_debut,
                                                  date_fin, motif, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@type, @ct, @g, @t, @tc, @debut, @fin, @motif, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  await notifier(tx, { droit: 'FACTURATION.VALIDER' }, {
    objet: OBJET_EXONERATION, id, nature: 'A_TRAITER', titre: 'À valider : exonération de facturation', message: s.motif,
  }, { sauf: auteur.id, compte: s.idCompteTitre ? { table: 'tenue.compte_titre', id: s.idCompteTitre } : undefined }, auteur.login);
  await auditer(tx, {
    idUtilisateur, action: 'EXONERATION_SAISIE', entite: 'compta.exoneration_facturation', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { ...s },
  });
  return { id, statut: 'EN_ATTENTE' as const };
}

/** Validation (jamais par son auteur) ou annulation d'une exonération ; une exonération validée s'arrête par sa date de fin. */
export async function deciderExoneration(
  tx: sql.Transaction, auteur: Auteur, id: number, decision: 'VALIDER' | 'ANNULER', motif: string | null,
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT statut, cree_par AS saisiPar FROM compta.exoneration_facturation WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  const x = r.recordset[0] as { statut: string; saisiPar: string } | undefined;
  if (!x) throw new ErreurMetier(404, 'EXONERATION_INCONNUE', 'Exonération introuvable.');
  if (x.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'L’exonération n’est plus en attente.');
  if (decision === 'VALIDER' && x.saisiPar === auteur.login) {
    throw refusAlerte('ALR-011', new ErreurMetier(403, 'VALIDATION_INTERDITE', 'L’auteur ne valide pas sa propre exonération (RGM-001).'));
  }
  await requete(tx).input('id', sql.BigInt, id).input('u', sql.BigInt, idUtilisateur).input('valider', sql.Bit, decision === 'VALIDER')
    .input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE compta.exoneration_facturation
      SET statut = CASE WHEN @valider = 1 THEN N'VALIDEE' ELSE N'ANNULEE' END,
          valide_par = CASE WHEN @valider = 1 THEN @u END, valide_le = CASE WHEN @valider = 1 THEN SYSUTCDATETIME() END,
          motif = CASE WHEN @motif IS NULL THEN motif ELSE LEFT(CONCAT(motif, N' — Annulation : ', @motif), 500) END,
          modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  await clore(tx, OBJET_EXONERATION, id);
  await auditer(tx, {
    idUtilisateur, action: decision === 'VALIDER' ? 'EXONERATION_VALIDEE' : 'EXONERATION_ANNULEE', entite: 'compta.exoneration_facturation',
    idEntite: id, idConnexion: auteur.idConnexion, detail: { motif },
  });
  return { id, statut: decision === 'VALIDER' ? ('VALIDEE' as const) : ('ANNULEE' as const) };
}

// ---------------------------------------------------------------------------------------------------------------
// Avoirs (EXD-014, RGM-064, Q-84) : saisis sur une facture émise, validés par une autre personne (RGM-001). Sur une
// facture réglée, l'avoir rembourse le compte espèces (FAC_AVOIR, pièce comptable) ; sur une facture à régler, il
// réduit ce qui reste à prélever, et l'annule s'il la couvre entièrement. Un avoir validé est « réglé » : remboursé
// ou imputé. Une facture n'a qu'un avoir en attente à la fois.

export const ETATS_AVOIR = ['EN_ATTENTE', 'REGLEE', 'ANNULEE'] as const;
const TYPE_AVOIR = 'FAC_AVOIR';
const PREFIXE_AVOIR = 'AVF';
const OBJET_AVOIR = 'AVOIR';

/** Avoirs passés d'une ligne de facture, pour sa rubrique. */
const AVOIRS_IMPUTES = (ligne: string) => `
  SELECT SUM(al.montant_ht) AS ht, SUM(al.montant_tva) AS tva
  FROM compta.facture av JOIN compta.facture_ligne al ON al.id_facture = av.id
  WHERE av.id_facture_origine = ${ligne}.id_facture AND av.type_piece = N'AVOIR' AND av.statut = N'REGLEE'
    AND al.id_type_commission = ${ligne}.id_type_commission`;

export interface SaisieAvoir {
  /** Montants hors taxes à créditer par rubrique ; vide : tout ce qui reste à créditer. */
  lignes: { code: CodeRubrique; ht: number }[] | null;
  motif: string;
}

interface Creditable {
  code: CodeRubrique; libelle: string; idTypeCommission: number; tauxTva: number; resteHt: number; resteTva: number;
}

/** Ce qui reste à créditer de chaque rubrique : facturé, moins les avoirs passés ou en attente (sauf celui désigné). */
async function creditable(ex: Executant, idFacture: number, sauf: number | null = null): Promise<Creditable[]> {
  const r = await requete(ex).input('f', sql.BigInt, idFacture).input('sauf', sql.BigInt, sauf).query(`
    SELECT tc.code, tc.libelle, CAST(l.id_type_commission AS INT) AS idTypeCommission, l.taux_tva AS tauxTva,
           l.montant_ht - ISNULL(a.ht, 0) AS resteHt, l.montant_tva - ISNULL(a.tva, 0) AS resteTva
    FROM compta.facture_ligne l
    JOIN referentiel.type_commission tc ON tc.id = l.id_type_commission
    OUTER APPLY (SELECT SUM(al.montant_ht) AS ht, SUM(al.montant_tva) AS tva
                 FROM compta.facture av JOIN compta.facture_ligne al ON al.id_facture = av.id
                 WHERE av.id_facture_origine = l.id_facture AND av.type_piece = N'AVOIR' AND al.id_type_commission = l.id_type_commission
                   AND av.statut IN (N'EN_ATTENTE', N'REGLEE') AND (@sauf IS NULL OR av.id <> @sauf)) a
    WHERE l.id_facture = @f
    ORDER BY tc.code`);
  return r.recordset.map((x) => ({
    code: x.code, libelle: x.libelle, idTypeCommission: x.idTypeCommission, tauxTva: x.tauxTva == null ? 0 : Number(x.tauxTva),
    resteHt: Number(x.resteHt), resteTva: Number(x.resteTva),
  }));
}

/** Lignes de l'avoir : la TVA suit le taux de la facture ; la dernière part d'une rubrique reprend toute sa TVA restante. */
function lignesAvoir(reste: Creditable[], demande: SaisieAvoir['lignes']) {
  const choisies = demande?.length ? demande : reste.filter((r) => r.resteHt > 0).map((r) => ({ code: r.code, ht: r.resteHt }));
  if (!choisies.length) throw new ErreurMetier(409, 'FACTURE_SOLDEE', 'La facture est déjà entièrement couverte par des avoirs.');
  if (new Set(choisies.map((c) => c.code)).size !== choisies.length) {
    throw new ErreurMetier(400, 'RUBRIQUE_EN_DOUBLE', 'Chaque rubrique ne figure qu’une fois dans un avoir.');
  }
  return choisies.map((c) => {
    const r = reste.find((x) => x.code === c.code);
    if (!r) throw new ErreurMetier(400, 'RUBRIQUE_ABSENTE', `La facture ne porte pas la rubrique ${c.code}.`);
    const ht = arrondiFcfa(c.ht);
    if (ht <= 0) throw new ErreurMetier(400, 'MONTANT_INVALIDE', `${r.libelle} : le montant à créditer doit être positif.`);
    if (ht > r.resteHt) {
      throw new ErreurMetier(409, 'AVOIR_EXCESSIF', `${r.libelle} : ${ht} XAF demandés, ${r.resteHt} XAF restent à créditer.`);
    }
    const tva = ht === r.resteHt ? r.resteTva : Math.min(r.resteTva, arrondiFcfa((ht * r.tauxTva) / 100));
    return { ...r, ht, tva };
  });
}

async function lireFactureOrigine(ex: Executant, idFacture: number) {
  const r = await requete(ex).input('f', sql.BigInt, idFacture).query(`
    SELECT f.numero, f.type_piece AS typePiece, f.statut, CAST(f.id_client AS INT) AS idClient, CAST(f.id_compte_titre AS INT) AS ct,
           ${jour('f.periode_debut', 'debut')}, ${jour('f.periode_fin', 'fin')},
           (SELECT COUNT(*) FROM compta.facture av WHERE av.id_facture_origine = f.id) AS avoirs,
           (SELECT COUNT(*) FROM compta.facture av WHERE av.id_facture_origine = f.id AND av.statut = N'EN_ATTENTE') AS enAttente
    FROM compta.facture f WITH (UPDLOCK, HOLDLOCK) WHERE f.id = @f`);
  const f = r.recordset[0] as {
    numero: string; typePiece: string; statut: string; idClient: number; ct: number; debut: string | null; fin: string | null;
    avoirs: number; enAttente: number;
  } | undefined;
  if (!f) throw new ErreurMetier(404, 'FACTURE_INCONNUE', 'Facture introuvable.');
  return f;
}

/** Ce qu'une facture permet encore de créditer, pour le formulaire de l'avoir. */
export async function creditableFacture(ex: Executant, idFacture: number) {
  const f = await lireFactureOrigine(ex, idFacture);
  return { numero: f.numero, statut: f.statut, enAttente: f.enAttente > 0, rubriques: await creditable(ex, idFacture) };
}

export async function saisirAvoir(tx: sql.Transaction, auteur: Auteur, idFacture: number, s: SaisieAvoir) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const o = await lireFactureOrigine(tx, idFacture);
  if (o.typePiece !== 'FACTURE' || !['VALIDEE', 'REGLEE'].includes(o.statut)) {
    throw new ErreurMetier(409, 'FACTURE_NON_EMISE', `La pièce ${o.numero} n’est pas une facture émise : elle ne reçoit pas d’avoir.`);
  }
  if (o.enAttente) throw new ErreurMetier(409, 'AVOIR_EN_ATTENTE', `Un avoir sur la facture ${o.numero} attend déjà sa validation.`);
  const lignes = lignesAvoir(await creditable(tx, idFacture), s.lignes);
  const ht = lignes.reduce((t, l) => t + l.ht, 0);
  const tva = lignes.reduce((t, l) => t + l.tva, 0);
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), `${o.numero}/A${o.avoirs + 1}`)
    .input('client', sql.BigInt, o.idClient)
    .input('ct', sql.BigInt, o.ct)
    .input('d', sql.Date, seance.dateSeance)
    .input('debut', sql.Date, o.debut)
    .input('fin', sql.Date, o.fin)
    .input('ht', sql.Decimal(18, 4), ht)
    .input('tva', sql.Decimal(18, 4), tva)
    .input('origine', sql.BigInt, idFacture)
    .input('motif', sql.NVarChar(500), s.motif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO compta.facture (numero, type_piece, id_client, id_compte_titre, date_facture, periode_debut, periode_fin, montant_ht,
                                  montant_tva, montant_ttc, statut, id_facture_origine, motif, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, N'AVOIR', @client, @ct, @d, @debut, @fin, @ht, @tva, @ht + @tva, N'EN_ATTENTE', @origine, @motif, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  for (const l of lignes) {
    await requete(tx).input('f', sql.BigInt, id).input('tc', sql.BigInt, l.idTypeCommission).input('ht', sql.Decimal(18, 4), l.ht)
      .input('ttva', sql.Decimal(12, 6), l.tauxTva).input('tva', sql.Decimal(18, 4), l.tva).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO compta.facture_ligne (id_facture, id_type_commission, montant_ht, taux_tva, montant_tva, cree_par)
        VALUES (@f, @tc, @ht, @ttva, @tva, @auteur)`);
  }
  await notifier(tx, { droit: 'FACTURATION.VALIDER' }, {
    objet: OBJET_AVOIR, id, nature: 'A_TRAITER', titre: `À valider : avoir sur la facture ${o.numero}`, message: s.motif,
  }, { sauf: auteur.id, compte: { table: 'tenue.compte_titre', id: o.ct } }, auteur.login);
  await auditer(tx, {
    idUtilisateur, action: 'AVOIR_SAISI', entite: 'compta.facture', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { facture: o.numero, motif: s.motif, ht, tva, ttc: ht + tva, lignes: lignes.map((l) => ({ code: l.code, ht: l.ht, tva: l.tva })) },
  });
  return { id, facture: o.numero, statut: 'EN_ATTENTE' as const, ht, tva, ttc: ht + tva };
}

/**
 * Validation (jamais par son auteur) ou annulation d'un avoir en attente. Validé, il reçoit son numéro définitif ; il
 * rembourse le compte espèces si la facture est réglée, sinon il est imputé sur ce qui reste à prélever.
 */
export async function deciderAvoir(tx: sql.Transaction, auteur: Auteur, id: number, decision: 'VALIDER' | 'ANNULER', motif: string | null) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT numero, type_piece AS typePiece, statut, cree_par AS saisiPar, CAST(id_facture_origine AS INT) AS origine,
           montant_ht AS ht, montant_tva AS tva, montant_ttc AS ttc
    FROM compta.facture WITH (UPDLOCK, HOLDLOCK) WHERE id = @id;
    SELECT tc.code, CAST(l.id_type_commission AS INT) AS idTypeCommission, l.montant_ht AS ht
    FROM compta.facture_ligne l JOIN referentiel.type_commission tc ON tc.id = l.id_type_commission WHERE l.id_facture = @id;`);
  const [entetes, lignes] = r.recordsets as unknown as Record<string, unknown>[][];
  const a = entetes![0] as { numero: string; typePiece: string; statut: string; saisiPar: string; origine: number; ht: number; tva: number; ttc: number } | undefined;
  if (!a || a.typePiece !== 'AVOIR') throw new ErreurMetier(404, 'AVOIR_INCONNU', 'Avoir introuvable.');
  if (a.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'L’avoir n’est plus en attente.');

  if (decision === 'ANNULER') {
    await requete(tx).input('id', sql.BigInt, id).input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE compta.facture
      SET statut = N'ANNULEE', motif = LEFT(CONCAT(motif, N' — Annulation : ', @motif), 500), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
    await clore(tx, OBJET_AVOIR, id);
    await auditer(tx, {
      idUtilisateur, action: 'AVOIR_ANNULE', entite: 'compta.facture', idEntite: id, idConnexion: auteur.idConnexion,
      detail: { avoir: a.numero, motif },
    });
    return { id, numero: a.numero, statut: 'ANNULEE' as const };
  }

  if (a.saisiPar === auteur.login) {
    throw refusAlerte('ALR-011', new ErreurMetier(403, 'VALIDATION_INTERDITE', 'L’auteur ne valide pas son propre avoir (RGM-001).'));
  }
  const seance = await seanceOuverte(tx);
  const o = await lireFactureOrigine(tx, a.origine);
  if (!['VALIDEE', 'REGLEE'].includes(o.statut)) {
    throw new ErreurMetier(409, 'FACTURE_NON_EMISE', `La facture ${o.numero} n’est plus émise : annulez l’avoir.`);
  }
  const reste = await creditable(tx, a.origine, id);
  for (const l of lignes!) {
    const r0 = reste.find((x) => x.code === l.code);
    if (!r0 || Number(l.ht) > r0.resteHt) {
      throw new ErreurMetier(409, 'AVOIR_EXCESSIF', `L’avoir dépasse ce qui reste à créditer sur la facture ${o.numero} : annulez-le et saisissez-le à nouveau.`);
    }
  }
  const numero = await prochainNumero(tx, PREFIXE_AVOIR, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ht = Number(a.ht);
  const tva = Number(a.tva);
  const ttc = Number(a.ttc);
  let idOperation: number | null = null;
  let operation: string | null = null;

  if (o.statut === 'REGLEE') {
    const compte = await compteOperationnel(tx, o.ct);
    if (!compte.idCompteEspeces) throw new ErreurMetier(409, 'COMPTE_ESPECES_ABSENT', `Le compte ${compte.numero} n’a pas de compte espèces en francs CFA.`);
    operation = await prochainNumero(tx, PREFIXE_OPERATION, Number(seance.dateSeance.slice(0, 4)), auteur.login);
    const libelle = `Avoir ${numero} sur la facture ${o.numero}`;
    const ins = await requete(tx)
      .input('numero', sql.NVarChar(64), operation)
      .input('type', sql.NVarChar(64), TYPE_AVOIR)
      .input('seance', sql.BigInt, seance.id)
      .input('d', sql.Date, seance.dateSeance)
      .input('libelle', sql.NVarChar(255), libelle)
      .input('reference', sql.NVarChar(64), numero)
      .input('ct', sql.BigInt, compte.id)
      .input('ce', sql.BigInt, compte.idCompteEspeces)
      .input('ttc', sql.Decimal(18, 4), ttc)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        DECLARE @ins TABLE (id BIGINT);
        INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle, reference,
                                     id_compte_titre, id_compte_especes, montant_brut, total_frais, montant_net, canal, cree_par)
        OUTPUT INSERTED.id INTO @ins
        SELECT @numero, t.id, @seance, @d, @d, N'VALIDEE', @libelle, @reference, @ct, @ce, @ttc, 0, @ttc, N'GUICHET', @auteur
        FROM referentiel.type_operation t WHERE t.code = @type;
        SELECT CAST(id AS INT) AS id FROM @ins`);
    if (!ins.recordset.length) throw new ErreurMetier(500, 'TYPE_OPERATION_ABSENT', `Le type d’opération ${TYPE_AVOIR} est absent : passez la migration 69.`);
    idOperation = Number(ins.recordset[0]!.id);
    await mouvementEspeces(tx, auteur, {
      idOperation, seance, idCompteEspeces: compte.idCompteEspeces, sens: 'CREDIT', montant: ttc, dateValeur: seance.dateSeance,
    });
    const montants = { PRINCIPAL: ttc, COMMISSION: 0, COMMISSION_MARCHE: 0, REVENU: 0, TVA: tva };
    for (const l of lignes!) montants[RUBRIQUES.find((x) => x.code === l.code)!.composante] += Number(l.ht);
    await genererPieceOperation(tx, auteur, {
      idOperation, codeTypeOperation: TYPE_AVOIR, dateEcriture: seance.dateSeance, montants, idTiers: compte.idTiers,
      nonResident: compte.resident === false, idCompteTresorerie: null, libelle: `${operation} ${libelle}`.slice(0, 255),
      numeroPiece: numero, reference: operation,
    });
  }

  const solde = o.statut === 'VALIDEE' && reste.every((x) => x.resteHt === Number(lignes!.find((l) => l.code === x.code)?.ht ?? 0));
  await requete(tx).input('id', sql.BigInt, id).input('numero', sql.NVarChar(64), numero).input('d', sql.Date, seance.dateSeance)
    .input('op', sql.BigInt, idOperation).input('mode', sql.NVarChar(64), idOperation ? MODE_PRELEVEMENT : null)
    .input('origine', sql.BigInt, a.origine).input('solde', sql.Bit, solde).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE compta.facture SET numero = @numero, statut = N'REGLEE', date_facture = @d, mode_reglement = @mode, id_operation_reglement = @op,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id;
      IF @solde = 1
        UPDATE compta.facture SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @origine;`);
  await clore(tx, OBJET_AVOIR, id);
  const issue = idOperation ? 'REMBOURSE' : solde ? 'FACTURE_ANNULEE' : 'IMPUTE';
  await auditer(tx, {
    idUtilisateur, action: 'AVOIR_VALIDE', entite: 'compta.facture', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { avoir: numero, facture: o.numero, ht, tva, ttc, issue, operation },
  });
  return { id, numero, facture: o.numero, statut: 'REGLEE' as const, issue, operation, ttc };
}

export async function listerAvoirs(ex: Executant, l: Lecteur, f: { statut: (typeof ETATS_AVOIR)[number]; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l)
    .input('statut', sql.NVarChar(32), f.statut)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(f.id AS INT) AS id, f.numero, f.statut, f.motif, f.cree_par AS saisiPar, ${jour('f.date_facture', 'dateAvoir')},
             f.montant_ht AS ht, f.montant_tva AS tva, f.montant_ttc AS ttc, o.numero AS operation,
             CAST(fo.id AS INT) AS idFacture, fo.numero AS facture, fo.statut AS statutFacture,
             CASE WHEN ${compteVisible('ct')} THEN ct.numero END AS compte,
             CASE WHEN ${compteVisible('ct')} THEN t.nom_ou_raison_sociale END AS client
      FROM compta.facture f
      JOIN compta.facture fo ON fo.id = f.id_facture_origine
      JOIN tenue.compte_titre ct ON ct.id = f.id_compte_titre
      LEFT JOIN referentiel.client cl ON cl.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = cl.id_tiers
      LEFT JOIN tenue.operation o ON o.id = f.id_operation_reglement
      WHERE f.type_piece = N'AVOIR' AND f.statut = @statut AND ${compteVisible('ct')}
        AND (@motif IS NULL OR f.numero LIKE @motif ESCAPE N'\\' OR fo.numero LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\')
      ORDER BY f.date_facture DESC, f.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  const page = decouper(r.recordset.map((x) => ({ ...x, id: x.id as number, ht: Number(x.ht), tva: Number(x.tva), ttc: Number(x.ttc) })));
  const lignes = await lignesDesFactures(ex, page.lignes.map((x) => x.id));
  return { ...page, lignes: page.lignes.map((x) => ({ ...x, lignes: lignes.get(x.id) ?? [] })) };
}
