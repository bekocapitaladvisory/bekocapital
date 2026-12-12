import { TAILLE_PAGE } from '../administration/journal.js';
import { genererPieceOperation } from '../compta/ecritures.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourPrecedent } from '../noyau/calendrier.js';
import { clore } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { recalculerSoldeEspeces } from './caches.js';
import {
  annoncerEtape, annoncerIssue, controlerValideur, etapesAffichees, lireEtapes, poserEtapes, rolesDuCircuit,
} from './circuit.js';
import { arrondiFcfa } from './fiscalite.js';

/**
 * Intérêts créditeurs des comptes espèces (Q-55). Taux annuel de la société, daté, qu'un taux propre au compte remplace.
 * Chaque jour du mois, le solde de fin de journée en date de valeur, s'il est créditeur, porte intérêt au taux du
 * jour sur 365 jours. Le calcul d'un mois couvre tous les comptes opérationnels ou suspendus ; il suit le circuit par
 * son opération (INT_CALCUL, sans compte). À la dernière validation, chaque compte reçoit une opération INT_CRED
 * validée : intérêts crédités sans retenue (l'IRCM ne frappe que les dividendes), pièce comptable. Les soldes sont relus à la validation : un
 * mouvement passé depuis en date de valeur dans le mois impose de recalculer.
 */

export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const TYPE_ENVELOPPE = 'INT_CALCUL';
const TYPE_CREDIT = 'INT_CRED';
const PREFIXE_NUMERO = 'INT';
const PREFIXE_OPERATION = 'MVT';
const OBJET = 'INTERETS';
const BASE_JOURS = 365;
const ETATS_COMPTE = `N'OPERATIONNEL', N'SUSPENDU'`;

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

async function seanceOuverte(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const s = r.recordset[0] as { id: number; dateSeance: string } | undefined;
  if (!s) {
    throw refusAlerte('ALR-007', new ErreurMetier(409, 'SEANCE_FERMEE',
      'Aucune séance n’est ouverte : aucun calcul d’intérêts ne peut être fait ni validé (RGM-015).'));
  }
  return s;
}

/** Premier et dernier jour d'un mois AAAA-MM. */
export function bornesDuMois(mois: string) {
  const [a, m] = mois.split('-').map(Number) as [number, number];
  const fin = new Date(Date.UTC(a, m, 0));
  return { debut: `${mois}-01`, fin: fin.toISOString().slice(0, 10) };
}

// ---------------------------------------------------------------------------------------------------------------
// Taux

/** Taux de la société (historique) et taux propres aux comptes en vigueur ou à venir. */
export async function listerTaux(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT CAST(x.id AS INT) AS id, x.taux, ${jour('x.date_debut', 'dateDebut')}, ${jour('x.date_fin', 'dateFin')}, x.motif,
           x.cree_par AS saisiPar
    FROM tenue.taux_interet_crediteur x WHERE x.id_compte_especes IS NULL
    ORDER BY x.date_debut DESC;
    SELECT CAST(x.id AS INT) AS id, CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, ct.intitule,
           t.nom_ou_raison_sociale AS client, x.taux, ${jour('x.date_debut', 'dateDebut')}, ${jour('x.date_fin', 'dateFin')},
           x.motif, x.cree_par AS saisiPar
    FROM tenue.taux_interet_crediteur x
    JOIN tenue.compte_especes ce ON ce.id = x.id_compte_especes
    JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE (x.date_fin IS NULL OR x.date_fin >= CAST(GETDATE() AS DATE)) AND ${compteVisible('ct')}
    ORDER BY ct.numero, x.date_debut;
    SELECT ${jour('MAX(date_fin)', 'calculeJusquAu')} FROM tenue.calcul_interets WHERE statut <> N'ANNULEE';`);
  const [societe, comptes, borne] = r.recordsets as unknown as Record<string, unknown>[][];
  const versTaux = (x: Record<string, unknown>) => ({ ...x, taux: Number(x.taux) });
  return {
    societe: societe!.map(versTaux),
    comptes: comptes!.map(versTaux),
    calculeJusquAu: (borne![0]?.calculeJusquAu as string | null) ?? null,
  };
}

export interface SaisieTaux {
  /** Absent : taux de la société. */
  idCompteTitre: number | null;
  /** null pour un compte : son taux propre s'arrête, le taux de la société reprend. */
  taux: number | null;
  dateDebut: string;
  motif: string;
}

/**
 * Nouveau taux à compter d'une date postérieure au dernier mois calculé : le taux de même portée en vigueur s'arrête
 * la veille ; un taux qui part du même jour est remplacé.
 */
export async function fixerTaux(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieTaux) {
  const idUtilisateur = exigerUtilisateur(auteur);
  if (s.idCompteTitre == null && s.taux == null) throw new ErreurMetier(400, 'TAUX_MANQUANT', 'Indiquez le taux de la société.');
  const borne = await requete(tx).query(`
    SELECT ${jour('MAX(date_fin)', 'fin')} FROM tenue.calcul_interets WITH (UPDLOCK, HOLDLOCK) WHERE statut <> N'ANNULEE'`);
  const calcule = borne.recordset[0]?.fin as string | null;
  if (calcule && s.dateDebut <= calcule) {
    throw new ErreurMetier(409, 'PERIODE_CALCULEE',
      `Les intérêts sont calculés jusqu’au ${calcule} : un nouveau taux part au plus tôt le lendemain.`);
  }
  let idCompteEspeces: number | null = null;
  let compte: string | null = null;
  if (s.idCompteTitre != null) {
    const c = await avecLecteur(requete(tx), l).input('ct', sql.BigInt, s.idCompteTitre).query(`
      SELECT TOP (1) CAST(ce.id AS INT) AS id, ct.numero FROM tenue.compte_titre ct
      JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
      WHERE ct.id = @ct AND ${compteVisible('ct')} ORDER BY ce.id`);
    if (!c.recordset.length) throw new ErreurMetier(404, 'COMPTE_INCONNU', 'Compte introuvable, ou sans compte espèces en francs CFA.');
    idCompteEspeces = c.recordset[0]!.id as number;
    compte = c.recordset[0]!.numero as string;
  }
  const portee = 'id_compte_especes IS NULL AND @ce IS NULL OR id_compte_especes = @ce';
  const apres = await requete(tx).input('ce', sql.BigInt, idCompteEspeces).input('d', sql.Date, s.dateDebut).query(`
    SELECT ${jour('MIN(date_debut)', 'd')} FROM tenue.taux_interet_crediteur WITH (UPDLOCK, HOLDLOCK)
    WHERE (${portee}) AND date_debut > @d`);
  if (apres.recordset[0]?.d) {
    throw new ErreurMetier(409, 'TAUX_ULTERIEUR', `Un taux part déjà du ${apres.recordset[0].d as string} : modifiez-le plutôt.`);
  }
  await requete(tx)
    .input('ce', sql.BigInt, idCompteEspeces)
    .input('d', sql.Date, s.dateDebut)
    .input('veille', sql.Date, jourPrecedent(s.dateDebut))
    .input('taux', sql.Decimal(9, 6), s.taux)
    .input('motif', sql.NVarChar(500), s.motif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.taux_interet_crediteur SET date_fin = @veille, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE (${portee}) AND date_debut < @d AND (date_fin IS NULL OR date_fin >= @d);
      DELETE FROM tenue.taux_interet_crediteur WHERE (${portee}) AND date_debut = @d;
      IF @taux IS NOT NULL
        INSERT INTO tenue.taux_interet_crediteur (id_compte_especes, taux, date_debut, motif, cree_par)
        VALUES (@ce, @taux, @d, @motif, @auteur);`);
  await auditer(tx, {
    idUtilisateur, action: 'TAUX_INTERET_FIXE', entite: 'tenue.taux_interet_crediteur', idEntite: idCompteEspeces ?? undefined,
    idConnexion: auteur.idConnexion, detail: { compte: compte ?? 'société', taux: s.taux, dateDebut: s.dateDebut, motif: s.motif },
  });
  return { compte, taux: s.taux, dateDebut: s.dateDebut };
}

// ---------------------------------------------------------------------------------------------------------------
// Calcul

interface LigneCalculee {
  idCompteEspeces: number; idCompteTitre: number; soldeDebut: number; soldeFin: number;
  nombres: number; jours: number; tauxMin: number; tauxMax: number; brut: number;
}

/** Soldes de fin de journée, taux du jour et intérêts de chaque compte sur la période. */
async function calculerLignes(ex: Executant, debut: string, fin: string): Promise<LigneCalculee[]> {
  const r = await requete(ex).input('debut', sql.Date, debut).input('fin', sql.Date, fin).input('base', sql.Int, BASE_JOURS).query(`
    WITH jours AS (
      SELECT TOP (DATEDIFF(DAY, @debut, @fin) + 1)
             DATEADD(DAY, ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) - 1, @debut) AS d
      FROM sys.all_objects
    ), comptes AS (
      SELECT ce.id, CAST(ct.id AS INT) AS idCompteTitre
      FROM tenue.compte_especes ce
      JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      WHERE ce.code_devise = N'XAF' AND ct.statut IN (${ETATS_COMPTE}) AND ce.statut IN (${ETATS_COMPTE})
    ), ouverture AS (
      SELECT c.id, ISNULL(SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END), 0) AS s
      FROM comptes c LEFT JOIN tenue.mouvement_especes m ON m.id_compte_especes = c.id AND m.date_valeur < @debut
      GROUP BY c.id
    ), flux AS (
      SELECT m.id_compte_especes AS id, m.date_valeur AS d, SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END) AS f
      FROM tenue.mouvement_especes m WHERE m.date_valeur BETWEEN @debut AND @fin
      GROUP BY m.id_compte_especes, m.date_valeur
    ), soldes AS (
      SELECT c.id, j.d, o.s AS ouverture,
             o.s + SUM(ISNULL(f.f, 0)) OVER (PARTITION BY c.id ORDER BY j.d ROWS UNBOUNDED PRECEDING) AS solde
      FROM comptes c CROSS JOIN jours j
      JOIN ouverture o ON o.id = c.id
      LEFT JOIN flux f ON f.id = c.id AND f.d = j.d
    ), taux AS (
      SELECT s.id, s.d, s.ouverture, s.solde, COALESCE(tc.taux, tg.taux, 0) AS taux
      FROM soldes s
      OUTER APPLY (SELECT TOP (1) x.taux FROM tenue.taux_interet_crediteur x
                   WHERE x.id_compte_especes = s.id AND x.date_debut <= s.d AND (x.date_fin IS NULL OR x.date_fin >= s.d)
                   ORDER BY x.date_debut DESC) tc
      OUTER APPLY (SELECT TOP (1) x.taux FROM tenue.taux_interet_crediteur x
                   WHERE x.id_compte_especes IS NULL AND x.date_debut <= s.d AND (x.date_fin IS NULL OR x.date_fin >= s.d)
                   ORDER BY x.date_debut DESC) tg
    )
    SELECT CAST(t.id AS INT) AS idCompteEspeces, c.idCompteTitre, MAX(t.ouverture) AS soldeDebut,
           MAX(CASE WHEN t.d = @fin THEN t.solde END) AS soldeFin,
           SUM(CASE WHEN t.solde > 0 THEN t.solde ELSE 0 END) AS nombres,
           SUM(CASE WHEN t.solde > 0 AND t.taux > 0 THEN 1 ELSE 0 END) AS jours,
           MIN(t.taux) AS tauxMin, MAX(t.taux) AS tauxMax,
           SUM(CASE WHEN t.solde > 0 THEN CAST(t.solde AS DECIMAL(28, 4)) * t.taux ELSE 0 END) / (100.0 * @base) AS interet
    FROM taux t JOIN comptes c ON c.id = t.id
    GROUP BY t.id, c.idCompteTitre
    HAVING SUM(CASE WHEN t.solde > 0 AND t.taux > 0 THEN 1 ELSE 0 END) > 0
    ORDER BY t.id`);
  const lignes: LigneCalculee[] = [];
  for (const x of r.recordset) {
    const brut = arrondiFcfa(Number(x.interet));
    if (brut <= 0) continue;
    lignes.push({
      idCompteEspeces: x.idCompteEspeces as number, idCompteTitre: x.idCompteTitre as number,
      soldeDebut: Number(x.soldeDebut), soldeFin: Number(x.soldeFin), nombres: Number(x.nombres), jours: Number(x.jours),
      tauxMin: Number(x.tauxMin), tauxMax: Number(x.tauxMax), brut,
    });
  }
  return lignes;
}

async function controlerPeriode(ex: Executant, mois: string, dateSeance: string, exclure: number | null) {
  const { debut, fin } = bornesDuMois(mois);
  if (fin >= dateSeance) {
    throw new ErreurMetier(409, 'MOIS_NON_TERMINE', `Le mois ${mois} n’est pas terminé à la séance du ${dateSeance} : il se calcule à partir du lendemain de sa fin.`);
  }
  const deja = await requete(ex).input('d', sql.Date, debut).input('exclure', sql.BigInt, exclure).query(`
    SELECT numero FROM tenue.calcul_interets WITH (UPDLOCK, HOLDLOCK)
    WHERE date_debut = @d AND statut <> N'ANNULEE' AND (@exclure IS NULL OR id <> @exclure)`);
  if (deja.recordset.length) {
    throw new ErreurMetier(409, 'MOIS_CALCULE', `Les intérêts de ${mois} sont déjà calculés (${deja.recordset[0]!.numero as string}).`);
  }
  return { debut, fin };
}

/** Aperçu du calcul d'un mois, sans rien écrire. */
export async function apercu(ex: Executant, l: Lecteur, mois: string) {
  const seance = await seanceOuverte(ex);
  const { debut, fin } = await controlerPeriode(ex, mois, seance.dateSeance, null);
  const lignes = await calculerLignes(ex, debut, fin);
  return { debut, fin, ...(await habiller(ex, l, lignes)) };
}

/** Numéro et client de chaque compte ; un compte que le lecteur ne voit pas garde ses montants seulement. */
async function habiller(ex: Executant, l: Lecteur, lignes: LigneCalculee[]) {
  const ids = lignes.map((x) => x.idCompteTitre);
  const comptes = new Map<number, { compte: string | null; client: string | null; statut: string }>();
  if (ids.length) {
    const r = await avecLecteur(requete(ex), l).input('ids', sql.NVarChar(sql.MAX), ids.join(',')).query(`
      SELECT CAST(ct.id AS INT) AS id, ct.statut,
             CASE WHEN ${compteVisible('ct')} THEN ct.numero END AS compte,
             CASE WHEN ${compteVisible('ct')} THEN t.nom_ou_raison_sociale END AS client
      FROM tenue.compte_titre ct
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE ct.id IN (SELECT CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, N','))`);
    for (const x of r.recordset) comptes.set(x.id as number, { compte: x.compte, client: x.client, statut: x.statut });
  }
  return {
    lignes: lignes.map((x) => ({ ...x, ...(comptes.get(x.idCompteTitre) ?? { compte: null, client: null, statut: '' }) })),
    totaux: { comptes: lignes.length, brut: lignes.reduce((t, x) => t + x.brut, 0) },
  };
}

async function ecrireLignes(tx: sql.Transaction, auteur: Auteur, idCalcul: number, lignes: LigneCalculee[]) {
  await requete(tx).input('id', sql.BigInt, idCalcul).query(`DELETE FROM tenue.calcul_interets_ligne WHERE id_calcul_interets = @id`);
  for (const x of lignes) {
    await requete(tx)
      .input('id', sql.BigInt, idCalcul)
      .input('ce', sql.BigInt, x.idCompteEspeces)
      .input('sd', sql.Decimal(18, 4), x.soldeDebut)
      .input('sf', sql.Decimal(18, 4), x.soldeFin)
      .input('nombres', sql.Decimal(28, 4), x.nombres)
      .input('jours', sql.Int, x.jours)
      .input('tmin', sql.Decimal(9, 6), x.tauxMin)
      .input('tmax', sql.Decimal(9, 6), x.tauxMax)
      .input('brut', sql.Decimal(18, 4), x.brut)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.calcul_interets_ligne (id_calcul_interets, id_compte_especes, solde_debut, solde_fin, nombres, jours,
                                                 taux_min, taux_max, interet_brut, taux_ircm, ircm, interet_net, cree_par)
        VALUES (@id, @ce, @sd, @sf, @nombres, @jours, @tmin, @tmax, @brut, NULL, 0, @brut, @auteur)`);
  }
  return { comptes: lignes.length, brut: lignes.reduce((t, x) => t + x.brut, 0) };
}

async function ecrireTotaux(tx: sql.Transaction, idCalcul: number, idOperation: number, t: { comptes: number; brut: number }) {
  await requete(tx).input('id', sql.BigInt, idCalcul).input('op', sql.BigInt, idOperation).input('n', sql.Int, t.comptes)
    .input('brut', sql.Decimal(18, 4), t.brut).query(`
      UPDATE tenue.calcul_interets SET nombre_comptes = @n, total_brut = @brut, total_ircm = 0, total_net = @brut WHERE id = @id;
      UPDATE tenue.operation SET montant_brut = @brut, total_frais = 0, montant_net = @brut WHERE id = @op;`);
}

export async function calculer(tx: sql.Transaction, auteur: Auteur, mois: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const { debut, fin } = await controlerPeriode(tx, mois, seance.dateSeance, null);
  const lignes = await calculerLignes(tx, debut, fin);
  if (!lignes.length) {
    throw new ErreurMetier(409, 'AUCUN_INTERET', `Aucun compte ne porte d’intérêts pour ${mois} : vérifiez le taux de la société (Intérêts créditeurs › Taux).`);
  }
  const numero = await prochainNumero(tx, PREFIXE_NUMERO, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const libelle = `Intérêts créditeurs du ${debut} au ${fin}`;
  const op = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(64), TYPE_ENVELOPPE)
    .input('seance', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance)
    .input('dv', sql.Date, fin)
    .input('libelle', sql.NVarChar(255), libelle)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle, reference, canal, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @d, @dv, N'EN_ATTENTE', @libelle, @numero, N'GUICHET', @auteur
      FROM referentiel.type_operation t WHERE t.code = @type;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idOperation = Number(op.recordset[0]!.id);
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('op', sql.BigInt, idOperation)
    .input('debut', sql.Date, debut)
    .input('fin', sql.Date, fin)
    .input('base', sql.SmallInt, BASE_JOURS)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.calcul_interets (numero, id_operation, date_debut, date_fin, base_jours, nombre_comptes, total_brut,
                                         total_ircm, total_net, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, @op, @debut, @fin, @base, 0, 0, 0, 0, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  const totaux = await ecrireLignes(tx, auteur, id, lignes);
  await ecrireTotaux(tx, id, idOperation, totaux);
  const roles = await rolesDuCircuit(tx, TYPE_ENVELOPPE, totaux.brut, seance.dateSeance);
  await poserEtapes(tx, auteur, idOperation, roles);
  await annoncerEtape(tx, auteur, OBJET, id, idOperation, `intérêts créditeurs ${numero} (${mois})`);
  await auditer(tx, {
    idUtilisateur, action: 'INTERETS_CALCULES', entite: 'tenue.calcul_interets', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { numero, mois, ...totaux },
  });
  return { id, numero, statut: 'EN_ATTENTE' as const, ...totaux };
}

// ---------------------------------------------------------------------------------------------------------------
// Listes et fiche

const LISTE = `
  SELECT CAST(ci.id AS INT) AS id, ci.numero, ci.statut, ${jour('ci.date_debut', 'dateDebut')}, ${jour('ci.date_fin', 'dateFin')},
         ci.nombre_comptes AS comptes, ci.total_brut AS brut,
         ${jour('o.date_operation', 'dateOperation')}, o.cree_par AS saisiPar, CAST(ci.id_operation AS INT) AS idOperation,
         o.motif_annulation AS motifAnnulation,
         (SELECT TOP 1 v.role_validateur FROM tenue.etape_validation v
          WHERE v.id_operation = ci.id_operation AND v.statut = N'EN_ATTENTE' ORDER BY v.niveau) AS roleAttendu
  FROM tenue.calcul_interets ci
  JOIN tenue.operation o ON o.id = ci.id_operation`;

const versCalcul = (x: Record<string, unknown>) => ({ ...x, brut: Number(x.brut) });

export async function lister(ex: Executant, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await requete(ex)
    .input('onglet', sql.NVarChar(32), f.onglet)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
      WHERE ci.statut = @onglet AND (@motif IS NULL OR ci.numero LIKE @motif ESCAPE N'\\')
      ORDER BY ci.date_debut DESC, ci.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versCalcul));
}

export async function compteurs(ex: Executant) {
  const r = await requete(ex).query(`SELECT statut, COUNT(*) AS n FROM tenue.calcul_interets GROUP BY statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((o) => [o, n[o] ?? 0])) as Record<Onglet, number>;
}

interface Calcul {
  id: number; numero: string; statut: Onglet; dateDebut: string; dateFin: string; idOperation: number; saisiPar: string;
  brut: number;
}

async function lireCalcul(ex: Executant, id: number, verrou = false): Promise<Calcul> {
  const r = await requete(ex).input('id', sql.BigInt, id).query(
    `${LISTE.replace('FROM tenue.calcul_interets ci', `FROM tenue.calcul_interets ci${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)} WHERE ci.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'CALCUL_INCONNU', 'Calcul d’intérêts introuvable.');
  return versCalcul(r.recordset[0]!) as unknown as Calcul;
}

async function lireLignes(ex: Executant, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(x.id AS INT) AS id, CAST(ct.id AS INT) AS idCompteTitre, ct.statut,
           CASE WHEN ${compteVisible('ct')} THEN ct.numero END AS compte,
           CASE WHEN ${compteVisible('ct')} THEN t.nom_ou_raison_sociale END AS client,
           x.solde_debut AS soldeDebut, x.solde_fin AS soldeFin, x.nombres, x.jours, x.taux_min AS tauxMin, x.taux_max AS tauxMax,
           x.interet_brut AS brut, o.numero AS operation
    FROM tenue.calcul_interets_ligne x
    JOIN tenue.compte_especes ce ON ce.id = x.id_compte_especes
    JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    LEFT JOIN tenue.operation o ON o.id = x.id_operation
    WHERE x.id_calcul_interets = @id
    ORDER BY ct.numero`);
  return r.recordset.map((x) => ({
    ...x, soldeDebut: Number(x.soldeDebut), soldeFin: Number(x.soldeFin), nombres: Number(x.nombres), tauxMin: Number(x.tauxMin),
    tauxMax: Number(x.tauxMax), brut: Number(x.brut),
  }));
}

export async function fiche(ex: Executant, l: Lecteur, id: number) {
  const c = await lireCalcul(ex, id);
  let possible: { niveau: number; role: string } | null = null;
  let refus: string | null = null;
  if (c.statut === 'EN_ATTENTE') {
    try {
      possible = await controlerValideur(ex, l.idUtilisateur, c.saisiPar, await lireEtapes(ex, c.idOperation), 'calcul');
    } catch (e) {
      if (!(e instanceof ErreurMetier)) throw e;
      refus = e.message;
    }
  }
  return { calcul: c, lignes: await lireLignes(ex, l, id), etapes: await etapesAffichees(ex, c.idOperation), validation: { possible, refus } };
}

// ---------------------------------------------------------------------------------------------------------------
// Recalcul, validation, rejet, annulation

function exigerAuteur(c: Calcul, auteur: Auteur) {
  if (c.saisiPar !== auteur.login) throw new ErreurMetier(403, 'ACTION_INTERDITE', 'Seul l’auteur du calcul le recalcule ou l’annule.');
}

/** Lignes enregistrées, comparées au calcul refait sur les soldes du jour. */
async function lignesEnregistrees(ex: Executant, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CAST(id_compte_especes AS INT) AS idCompteEspeces, interet_brut AS brut FROM tenue.calcul_interets_ligne
    WHERE id_calcul_interets = @id`);
  return new Map(r.recordset.map((x) => [x.idCompteEspeces as number, Number(x.brut)]));
}

/** Recalcul par son auteur d'un calcul rejeté, ou en attente sans validation : soldes et taux relus, circuit reposé. */
export async function recalculer(tx: sql.Transaction, auteur: Auteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const c = await lireCalcul(tx, id, true);
  exigerAuteur(c, auteur);
  if (c.statut !== 'REJETEE' && !(c.statut === 'EN_ATTENTE' && !(await lireEtapes(tx, c.idOperation)).some((x) => x.statut === 'VALIDEE'))) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seul un calcul rejeté, ou en attente sans aucune validation, se recalcule.');
  }
  const lignes = await calculerLignes(tx, c.dateDebut, c.dateFin);
  if (!lignes.length) throw new ErreurMetier(409, 'AUCUN_INTERET', 'Aucun compte ne porte plus d’intérêts sur cette période : annulez le calcul.');
  const totaux = await ecrireLignes(tx, auteur, id, lignes);
  await ecrireTotaux(tx, id, c.idOperation, totaux);
  await requete(tx).input('id', sql.BigInt, id).input('op', sql.BigInt, c.idOperation).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.calcul_interets SET statut = N'EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
    UPDATE tenue.operation SET statut = N'EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  const roles = await rolesDuCircuit(tx, TYPE_ENVELOPPE, totaux.brut, seance.dateSeance);
  await poserEtapes(tx, auteur, c.idOperation, roles);
  await annoncerEtape(tx, auteur, OBJET, id, c.idOperation, `intérêts créditeurs ${c.numero}`);
  await auditer(tx, {
    idUtilisateur, action: 'INTERETS_RECALCULES', entite: 'tenue.calcul_interets', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { numero: c.numero, avant: { brut: c.brut }, apres: totaux },
  });
  return { id, numero: c.numero, statut: 'EN_ATTENTE' as const, ...totaux };
}

export async function valider(tx: sql.Transaction, auteur: Auteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const c = await lireCalcul(tx, id, true);
  if (c.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Le calcul n’est pas en attente de validation.');
  const etapes = await lireEtapes(tx, c.idOperation);
  const { niveau } = await controlerValideur(tx, idUtilisateur, c.saisiPar, etapes, 'calcul');
  const dernier = !etapes.some((x) => x.statut === 'EN_ATTENTE' && x.niveau > niveau);
  if (dernier) await crediter(tx, auteur, seance, c);

  await requete(tx).input('op', sql.BigInt, c.idOperation).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('dernier', sql.Bit, dernier).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      IF @dernier = 1
      BEGIN
        UPDATE tenue.operation SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;
        UPDATE tenue.calcul_interets SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
      END`);
  if (dernier) await annoncerIssue(tx, auteur, OBJET, id, c.idOperation, 'VALIDEE', { designation: `intérêts créditeurs ${c.numero}` });
  else await annoncerEtape(tx, auteur, OBJET, id, c.idOperation, `intérêts créditeurs ${c.numero}`);
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'INTERETS_VALIDES' : 'INTERETS_NIVEAU_VALIDE', entite: 'tenue.calcul_interets', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: c.numero, niveau, brut: c.brut },
  });
  return { id, numero: c.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau };
}

/** Un crédit par compte, avec sa retenue et sa pièce ; refusé si les soldes du mois ont changé depuis le calcul. */
async function crediter(tx: sql.Transaction, auteur: Auteur, seance: { id: number; dateSeance: string }, c: Calcul) {
  const enregistrees = await lignesEnregistrees(tx, c.id);
  const refaites = await calculerLignes(tx, c.dateDebut, c.dateFin);
  const different = refaites.length !== enregistrees.size || refaites.some((x) => {
    const e = enregistrees.get(x.idCompteEspeces);
    return e !== x.brut;
  });
  if (different) {
    throw new ErreurMetier(409, 'CALCUL_PERIME',
      'Des soldes, des taux ou des comptes du mois ont changé depuis le calcul : son auteur le recalcule, puis il est validé à nouveau.');
  }
  const r = await requete(tx).input('id', sql.BigInt, c.id).query(`
    SELECT CAST(x.id AS INT) AS id, CAST(x.id_compte_especes AS INT) AS idCompteEspeces, CAST(ct.id AS INT) AS idCompteTitre,
           ct.numero AS compte, CAST(t.id AS INT) AS idTiers, cl.resident, x.interet_brut AS brut
    FROM tenue.calcul_interets_ligne x
    JOIN tenue.compte_especes ce ON ce.id = x.id_compte_especes
    JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
    LEFT JOIN referentiel.client cl ON cl.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = cl.id_tiers
    WHERE x.id_calcul_interets = @id AND x.id_operation IS NULL
    ORDER BY ct.numero`);
  const libelle = `Intérêts créditeurs du ${c.dateDebut} au ${c.dateFin}`;
  for (const x of r.recordset) {
    const brut = Number(x.brut);
    const numero = await prochainNumero(tx, PREFIXE_OPERATION, Number(seance.dateSeance.slice(0, 4)), auteur.login);
    const ins = await requete(tx)
      .input('numero', sql.NVarChar(64), numero)
      .input('type', sql.NVarChar(64), TYPE_CREDIT)
      .input('seance', sql.BigInt, seance.id)
      .input('d', sql.Date, seance.dateSeance)
      .input('dv', sql.Date, c.dateFin)
      .input('libelle', sql.NVarChar(255), libelle)
      .input('reference', sql.NVarChar(64), c.numero)
      .input('ct', sql.BigInt, x.idCompteTitre)
      .input('ce', sql.BigInt, x.idCompteEspeces)
      .input('brut', sql.Decimal(18, 4), brut)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        DECLARE @ins TABLE (id BIGINT);
        INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle, reference,
                                     id_compte_titre, id_compte_especes, montant_brut, total_frais, montant_net, canal, cree_par)
        OUTPUT INSERTED.id INTO @ins
        SELECT @numero, t.id, @seance, @d, @dv, N'VALIDEE', @libelle, @reference, @ct, @ce, @brut, 0, @brut, N'GUICHET', @auteur
        FROM referentiel.type_operation t WHERE t.code = @type;
        SELECT CAST(id AS INT) AS id FROM @ins`);
    const idOp = Number(ins.recordset[0]!.id);
    await requete(tx).input('op', sql.BigInt, idOp).input('seance', sql.BigInt, seance.id).input('ce', sql.BigInt, x.idCompteEspeces)
      .input('m', sql.Decimal(18, 4), brut).input('dv', sql.Date, c.dateFin).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.mouvement_especes (id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, composante, cree_par)
        VALUES (@op, @seance, @ce, N'CREDIT', @m, @dv, N'INTERETS', @auteur)`);
    await recalculerSoldeEspeces(tx, x.idCompteEspeces as number);
    await genererPieceOperation(tx, auteur, {
      idOperation: idOp,
      codeTypeOperation: TYPE_CREDIT,
      dateEcriture: seance.dateSeance,
      montants: { CHARGE: brut, PRINCIPAL: brut },
      idTiers: (x.idTiers as number | null) ?? null,
      nonResident: x.resident === false,
      idCompteTresorerie: null,
      libelle: `${numero} ${libelle}`,
      numeroPiece: c.numero,
      reference: numero,
    });
    await requete(tx).input('l', sql.BigInt, x.id).input('op', sql.BigInt, idOp).query(`
      UPDATE tenue.calcul_interets_ligne SET id_operation = @op WHERE id = @l`);
  }
}

/** Rejet motivé : le calcul revient à son auteur, qui le recalcule ou l'annule. */
export async function rejeter(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const c = await lireCalcul(tx, id, true);
  if (c.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Le calcul n’est pas en attente de validation.');
  const { niveau } = await controlerValideur(tx, idUtilisateur, c.saisiPar, await lireEtapes(tx, c.idOperation), 'calcul');
  await requete(tx).input('op', sql.BigInt, c.idOperation).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('motif', sql.NVarChar(500), motif).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'REJETEE', valide_par = @u, valide_le = SYSUTCDATETIME(), motif = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      UPDATE tenue.operation SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;
      UPDATE tenue.calcul_interets SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;`);
  await annoncerIssue(tx, auteur, OBJET, id, c.idOperation, 'REJETEE', { motif, designation: `intérêts créditeurs ${c.numero}` });
  await auditer(tx, {
    idUtilisateur, action: 'INTERETS_REJETES', entite: 'tenue.calcul_interets', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: c.numero, niveau, motif },
  });
  return { id, numero: c.numero, statut: 'REJETEE' as const };
}

/** Annulation motivée par l'auteur : calcul rejeté, ou en attente sans validation. Le mois redevient calculable. */
export async function annuler(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const c = await lireCalcul(tx, id, true);
  exigerAuteur(c, auteur);
  if (c.statut !== 'EN_ATTENTE' && c.statut !== 'REJETEE') {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seul un calcul en attente ou rejeté s’annule.');
  }
  if (c.statut === 'EN_ATTENTE' && (await lireEtapes(tx, c.idOperation)).some((x) => x.statut === 'VALIDEE')) {
    throw new ErreurMetier(409, 'ANNULATION_INTERDITE', 'Un calcul déjà validé en partie ne s’annule pas.');
  }
  await requete(tx).input('id', sql.BigInt, id).input('op', sql.BigInt, c.idOperation).input('motif', sql.NVarChar(500), motif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.calcul_interets SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
      UPDATE tenue.operation SET statut = N'ANNULEE', motif_annulation = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @op;
      UPDATE tenue.etape_validation SET statut = N'SANS_OBJET', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND statut = N'EN_ATTENTE';`);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'INTERETS_ANNULES', entite: 'tenue.calcul_interets', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: c.numero, motif },
  });
  return { id, numero: c.numero, statut: 'ANNULEE' as const };
}
