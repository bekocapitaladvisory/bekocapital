import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe, jourPrecedent } from '../noyau/calendrier.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';

/**
 * Surveillance des clients et interdiction d'opérer (EXF-240, Q-92), décidées par la conformité.
 *
 *  - Un client sous surveillance opère normalement ; chacune de ses opérations d'espèces validées lève une alerte
 *    dans la corbeille (scenarios.ts). Une seule surveillance en cours par client.
 *  - Une interdiction refuse, à la saisie comme à la validation, les opérations d'espèces et de titres du client :
 *    toutes, ou celles des types choisis. Les opérations de la maison (frais, revenus, événements, intérêts), les
 *    extournes et les changements d'état du compte ne sont pas concernés.
 *
 * Les dates sont des jours de séance, bornes comprises. Lever fixe la fin à la veille de la séance ; une mesure qui
 * commence à la séance (ou après) n'a encore rien produit : la lever la retire, le journal d'audit en garde la trace.
 * Le refus ne donne pas le motif : la personne au guichet n'a pas à le connaître, ni le client (pas d'avertissement).
 */

export const DROIT_GERER = 'CONFORMITE.SURVEILLANCE.GERER';
export const FAMILLES_INTERDITES = ['ESPECES', 'TITRES'] as const;

const dateFr = (d: string) => d.split('-').reverse().join('/');

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

/** Jour de référence : la séance ouverte, à défaut la date du jour. */
export async function jourDeReference(ex: Executant): Promise<string> {
  const r = await requete(ex).query(`SELECT ${jour('date_seance', 'd')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  return (r.recordset[0]?.d as string | undefined) ?? jourDe(new Date());
}

// ---------------------------------------------------------------------------------------------------------------
// Contrôle à la saisie et à la validation des opérations

/** Interdiction qui frappe ce type d'opération sur ce compte ce jour-là, ou rien. */
export async function interdictionApplicable(ex: Executant, idCompteTitre: number, codeType: string, date: string) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).input('type', sql.NVarChar(64), codeType).input('d', sql.Date, date)
    .query(`
      SELECT TOP (1) ${jour('i.date_debut', 'depuis')}, t.code AS client, ct.numero AS compte, ty.libelle AS typeLibelle,
             CAST(CASE WHEN i.id_type_operation IS NULL THEN 1 ELSE 0 END AS BIT) AS totale
      FROM tenue.compte_titre ct
      JOIN referentiel.client cl ON cl.id = ct.id_client
      JOIN referentiel.tiers t ON t.id = cl.id_tiers
      JOIN referentiel.type_operation ty ON ty.code = @type AND ty.famille IN (N'ESPECES', N'TITRES')
      JOIN conformite.interdiction_operation i ON i.id_client = cl.id
        AND (i.id_type_operation IS NULL OR i.id_type_operation = ty.id)
        AND i.date_debut <= @d AND (i.date_fin IS NULL OR i.date_fin >= @d)
      WHERE ct.id = @ct
      ORDER BY CASE WHEN i.id_type_operation IS NULL THEN 0 ELSE 1 END, i.date_debut`);
  const i = r.recordset[0] as { depuis: string; client: string; compte: string; typeLibelle: string; totale: boolean } | undefined;
  return i ? { ...i, totale: Boolean(i.totale) } : null;
}

/** Refuse l'opération si le client du compte est interdit d'opérer (EXF-240). */
export async function controlerInterdiction(ex: Executant, idCompteTitre: number, codeType: string, date: string) {
  const i = await interdictionApplicable(ex, idCompteTitre, codeType, date);
  if (!i) return;
  const portee = i.totale ? 'toute opération' : `les opérations « ${i.typeLibelle} »`;
  throw new ErreurMetier(409, 'CLIENT_INTERDIT_D_OPERER',
    `Le client ${i.client} (compte ${i.compte}) est interdit de ${portee} depuis le ${dateFr(i.depuis)}, sur décision de la conformité. `
    + 'Rapprochez-vous du responsable de la conformité.');
}

/** Même contrôle à la dernière validation d'une opération en attente ; une extourne passe toujours. */
export async function controlerInterdictionOperation(ex: Executant, idOperation: number) {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).query(`
    SELECT CAST(o.id_compte_titre AS INT) AS idCompteTitre, ty.code AS type, ${jour('o.date_operation', 'date')}
    FROM tenue.operation o JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    WHERE o.id = @op AND o.id_operation_contrepassee IS NULL AND o.id_compte_titre IS NOT NULL`);
  const o = r.recordset[0] as { idCompteTitre: number; type: string; date: string } | undefined;
  if (o) await controlerInterdiction(ex, o.idCompteTitre, o.type, o.date);
}

// ---------------------------------------------------------------------------------------------------------------
// Lecture

export interface FiltreMesures {
  page: number;
  enCours?: boolean;
  recherche?: string;
  idClient?: number;
}

const CLIENT = (alias: string) => `
  CAST(cl.id AS INT) AS idClient, t.code AS codeClient,
  CASE WHEN ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END AS nomClient,
  t.type_tiers AS typePersonne,
  CONVERT(CHAR(19), ${alias}.cree_le, 126) + 'Z' AS decideLe, LTRIM(CONCAT(u.prenom, N' ', u.nom)) AS decidePar`;

const RECHERCHE = `(@motif IS NULL OR t.code LIKE @motif ESCAPE N'\\' OR cl.numero_client LIKE @motif ESCAPE N'\\'
  OR (${clientVisible('cl')} AND t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'))`;

const enCours = (alias: string) => `(${alias}.date_fin IS NULL OR ${alias}.date_fin >= @ref)`;

export async function listerSurveillances(ex: Executant, l: Lecteur, f: FiltreMesures) {
  const ref = await jourDeReference(ex);
  const r = await avecLecteur(requete(ex), l)
    .input('ref', sql.Date, ref).input('enCours', sql.Bit, f.enCours ?? true).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('client', sql.BigInt, f.idClient ?? null)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(s.id AS INT) AS id, ${jour('s.date_debut', 'dateDebut')}, ${jour('s.date_fin', 'dateFin')}, s.motif,
             CAST(CASE WHEN ${enCours('s')} THEN 1 ELSE 0 END AS BIT) AS enCours,
             (SELECT COUNT(*) FROM conformite.alerte a WHERE a.id_client = cl.id AND a.type_alerte = N'OPERATION_CLIENT_SURVEILLE'
                AND CAST(a.date_alerte AS DATE) >= s.date_debut) AS alertes,
             ${CLIENT('s')}
      FROM conformite.client_surveillance s
      JOIN referentiel.client cl ON cl.id = s.id_client
      JOIN referentiel.tiers t ON t.id = cl.id_tiers
      LEFT JOIN securite.utilisateur u ON u.id = s.decide_par
      WHERE (@enCours = 0 OR ${enCours('s')}) AND (@client IS NULL OR cl.id = @client) AND ${RECHERCHE}
      ORDER BY s.date_debut DESC, s.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({ ...x, enCours: Boolean(x.enCours), alertes: Number(x.alertes) })));
}

export async function listerInterdictions(ex: Executant, l: Lecteur, f: FiltreMesures) {
  const ref = await jourDeReference(ex);
  const r = await avecLecteur(requete(ex), l)
    .input('ref', sql.Date, ref).input('enCours', sql.Bit, f.enCours ?? true).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('client', sql.BigInt, f.idClient ?? null)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(i.id AS INT) AS id, ${jour('i.date_debut', 'dateDebut')}, ${jour('i.date_fin', 'dateFin')}, i.motif,
             ty.code AS typeOperation, ty.libelle AS typeLibelle,
             CAST(CASE WHEN ${enCours('i')} THEN 1 ELSE 0 END AS BIT) AS enCours,
             ${CLIENT('i')}
      FROM conformite.interdiction_operation i
      JOIN referentiel.client cl ON cl.id = i.id_client
      JOIN referentiel.tiers t ON t.id = cl.id_tiers
      LEFT JOIN referentiel.type_operation ty ON ty.id = i.id_type_operation
      LEFT JOIN securite.utilisateur u ON u.id = i.decide_par
      WHERE (@enCours = 0 OR ${enCours('i')}) AND (@client IS NULL OR cl.id = @client) AND ${RECHERCHE}
      ORDER BY i.date_debut DESC, i.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({ ...x, enCours: Boolean(x.enCours) })));
}

export async function compteurs(ex: Executant) {
  const ref = await jourDeReference(ex);
  const r = await requete(ex).input('ref', sql.Date, ref).query(`
    SELECT (SELECT COUNT(*) FROM conformite.client_surveillance s WHERE ${enCours('s')}) AS surveillances,
           (SELECT COUNT(DISTINCT id_client) FROM conformite.interdiction_operation i WHERE ${enCours('i')}) AS interdits`);
  const c = r.recordset[0]!;
  return { surveillances: Number(c.surveillances), interdits: Number(c.interdits), jourDeReference: ref };
}

/** Clients visibles qui répondent à la recherche, pour choisir celui que vise une mesure. */
export async function chercherClients(ex: Executant, l: Lecteur, recherche: string | undefined) {
  const r = await avecLecteur(requete(ex), l).input('motif', sql.NVarChar(200), contient(recherche)).query(`
    SELECT TOP (30) CAST(cl.id AS INT) AS id, t.code, t.nom_ou_raison_sociale AS nom
    FROM referentiel.client cl JOIN referentiel.tiers t ON t.id = cl.id_tiers
    WHERE ${clientVisible('cl')} AND ${RECHERCHE}
    ORDER BY t.code`);
  return r.recordset as { id: number; code: string; nom: string }[];
}

/** Types qu'une interdiction peut viser : les opérations d'espèces et de titres saisies au guichet. */
export async function typesInterdisables(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT code, libelle, famille FROM referentiel.type_operation
    WHERE actif = 1 AND saisissable = 1 AND famille IN (N'ESPECES', N'TITRES') ORDER BY famille, libelle`);
  return r.recordset as { code: string; libelle: string; famille: string }[];
}

interface MesureEnCours { id: number; dateDebut: string; dateFin: string | null; motif: string | null }

/** Mesures en cours et correspondances à examiner d'un client, que la fiche client montre à la conformité. */
export async function mesuresDuClient(ex: Executant, idClient: number) {
  const ref = await jourDeReference(ex);
  const r = await requete(ex).input('c', sql.BigInt, idClient).input('ref', sql.Date, ref).query(`
    SELECT TOP (1) CAST(s.id AS INT) AS id, ${jour('s.date_debut', 'dateDebut')}, ${jour('s.date_fin', 'dateFin')}, s.motif
    FROM conformite.client_surveillance s WHERE s.id_client = @c AND ${enCours('s')} ORDER BY s.date_debut;
    SELECT CAST(i.id AS INT) AS id, ${jour('i.date_debut', 'dateDebut')}, ${jour('i.date_fin', 'dateFin')}, i.motif, ty.libelle AS typeLibelle
    FROM conformite.interdiction_operation i LEFT JOIN referentiel.type_operation ty ON ty.id = i.id_type_operation
    WHERE i.id_client = @c AND ${enCours('i')} ORDER BY i.date_debut;
    SELECT COUNT(*) AS n FROM conformite.filtrage_resultat fr JOIN conformite.filtrage f ON f.id = fr.id_filtrage
    JOIN referentiel.client cl ON cl.id_tiers = f.id_tiers WHERE cl.id = @c AND fr.decision = N'EN_ATTENTE';`);
  const [s, i, n] = r.recordsets as unknown as [MesureEnCours[], (MesureEnCours & { typeLibelle: string | null })[], { n: number }[]];
  return { surveillance: s[0] ?? null, interdictions: i, correspondancesAExaminer: Number(n[0]!.n) };
}

// ---------------------------------------------------------------------------------------------------------------
// Décisions

interface ClientCible { id: number; code: string; nom: string }

async function clientCible(ex: Executant, l: Lecteur, idClient: number): Promise<ClientCible> {
  const r = await avecLecteur(requete(ex), l).input('c', sql.BigInt, idClient).query(`
    SELECT CAST(cl.id AS INT) AS id, t.code, t.nom_ou_raison_sociale AS nom,
           CAST(CASE WHEN ${clientVisible('cl')} THEN 1 ELSE 0 END AS BIT) AS visible
    FROM referentiel.client cl JOIN referentiel.tiers t ON t.id = cl.id_tiers WHERE cl.id = @c`);
  const c = r.recordset[0] as (ClientCible & { visible: boolean }) | undefined;
  if (!c || !c.visible) throw new ErreurMetier(404, 'CLIENT_INCONNU', 'Client introuvable.');
  return c;
}

function bornes(debut: string, fin: string | null, ref: string) {
  if (debut < ref) throw new ErreurMetier(400, 'DATE_PASSEE', `Une mesure commence au plus tôt à la séance du ${dateFr(ref)}.`);
  if (fin && fin < debut) throw new ErreurMetier(400, 'DATES_INVALIDES', 'La fin précède le début.');
}

export interface SaisieSurveillance { idClient: number; dateDebut?: string | null; dateFin?: string | null; motif: string }

export async function placerSousSurveillance(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieSurveillance) {
  const moi = exigerUtilisateur(auteur);
  const c = await clientCible(tx, l, s.idClient);
  const ref = await jourDeReference(tx);
  const debut = s.dateDebut ?? ref;
  bornes(debut, s.dateFin ?? null, ref);
  const deja = await requete(tx).input('c', sql.BigInt, c.id).input('ref', sql.Date, ref).query(`
    SELECT ${jour('date_debut', 'd')} FROM conformite.client_surveillance WITH (UPDLOCK, HOLDLOCK)
    WHERE id_client = @c AND ${enCours('client_surveillance')}`);
  if (deja.recordset.length) {
    throw new ErreurMetier(409, 'DEJA_SOUS_SURVEILLANCE', `Le client ${c.code} est déjà sous surveillance depuis le ${dateFr(deja.recordset[0]!.d as string)}.`);
  }
  const r = await requete(tx).input('c', sql.BigInt, c.id).input('d', sql.Date, debut).input('f', sql.Date, s.dateFin ?? null)
    .input('motif', sql.NVarChar(sql.MAX), s.motif).input('u', sql.BigInt, moi).input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO conformite.client_surveillance (id_client, date_debut, date_fin, motif, decide_par, cree_par)
      OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@c, @d, @f, @motif, @u, @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'CLIENT_PLACE_SOUS_SURVEILLANCE', entite: 'conformite.client_surveillance', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { client: c.code, debut, fin: s.dateFin ?? null, motif: s.motif },
  });
  return { id };
}

export interface SaisieInterdiction {
  idClient: number;
  /** Vide : toutes les opérations. */
  types: string[];
  dateDebut?: string | null;
  dateFin?: string | null;
  motif: string;
}

export async function interdire(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieInterdiction) {
  const moi = exigerUtilisateur(auteur);
  const c = await clientCible(tx, l, s.idClient);
  const ref = await jourDeReference(tx);
  const debut = s.dateDebut ?? ref;
  bornes(debut, s.dateFin ?? null, ref);
  const permis = await typesInterdisables(tx);
  const types = [...new Set(s.types)];
  const inconnus = types.filter((t) => !permis.some((p) => p.code === t));
  if (inconnus.length) throw new ErreurMetier(400, 'TYPE_NON_INTERDISABLE', `Type d’opération qu’une interdiction ne vise pas : ${inconnus.join(', ')}.`);

  const existantes = await requete(tx).input('c', sql.BigInt, c.id).input('d', sql.Date, debut).input('f', sql.Date, s.dateFin ?? null)
    .query(`
      SELECT ty.code, ty.libelle FROM conformite.interdiction_operation i WITH (UPDLOCK, HOLDLOCK)
      LEFT JOIN referentiel.type_operation ty ON ty.id = i.id_type_operation
      WHERE i.id_client = @c AND (i.date_fin IS NULL OR i.date_fin >= @d) AND (@f IS NULL OR i.date_debut <= @f)`);
  const chevauchees = existantes.recordset as { code: string | null; libelle: string | null }[];
  if (chevauchees.some((x) => x.code === null)) {
    throw new ErreurMetier(409, 'INTERDICTION_EXISTANTE', `Le client ${c.code} est déjà interdit de toute opération sur cette période.`);
  }
  const doublons = types.length ? chevauchees.filter((x) => types.includes(x.code!)) : chevauchees;
  if (types.length && doublons.length) {
    throw new ErreurMetier(409, 'INTERDICTION_EXISTANTE', `Déjà interdit sur cette période : ${doublons.map((x) => x.libelle).join(', ')}.`);
  }

  const ids: number[] = [];
  for (const type of types.length ? types : [null]) {
    const r = await requete(tx).input('c', sql.BigInt, c.id).input('type', sql.NVarChar(64), type).input('d', sql.Date, debut)
      .input('f', sql.Date, s.dateFin ?? null).input('motif', sql.NVarChar(sql.MAX), s.motif).input('u', sql.BigInt, moi)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO conformite.interdiction_operation (id_client, id_type_operation, date_debut, date_fin, motif, decide_par, cree_par)
        OUTPUT CAST(INSERTED.id AS INT) AS id
        SELECT @c, (SELECT id FROM referentiel.type_operation WHERE code = @type), @d, @f, @motif, @u, @auteur`);
    ids.push(Number(r.recordset[0]!.id));
  }
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'CLIENT_INTERDIT_D_OPERER', entite: 'conformite.interdiction_operation', idEntite: ids[0],
    idConnexion: auteur.idConnexion,
    detail: { client: c.code, types: types.length ? types : 'TOUTES', debut, fin: s.dateFin ?? null, motif: s.motif, ids },
  });
  return { ids };
}

type Mesure = 'SURVEILLANCE' | 'INTERDICTION';
const TABLE: Record<Mesure, string> = { SURVEILLANCE: 'conformite.client_surveillance', INTERDICTION: 'conformite.interdiction_operation' };

/** Lève une mesure en cours : fin à la veille de la séance ; retirée si elle n'a pas encore commencé avant la séance. */
export async function lever(tx: sql.Transaction, auteur: Auteur, l: Lecteur, mesure: Mesure, id: number, motif: string) {
  exigerUtilisateur(auteur);
  const table = TABLE[mesure];
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT CAST(id_client AS INT) AS idClient, ${jour('date_debut', 'debut')}, ${jour('date_fin', 'fin')}, motif
    FROM ${table} WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  const m = r.recordset[0] as { idClient: number; debut: string; fin: string | null; motif: string | null } | undefined;
  if (!m) throw new ErreurMetier(404, 'MESURE_INCONNUE', 'Mesure introuvable.');
  const c = await clientCible(tx, l, m.idClient);
  const ref = await jourDeReference(tx);
  if (m.fin !== null && m.fin < ref) throw new ErreurMetier(409, 'MESURE_TERMINEE', `La mesure a pris fin le ${dateFr(m.fin)}.`);

  const retiree = m.debut >= ref;
  const fin = retiree ? null : jourPrecedent(ref);
  if (retiree) {
    await requete(tx).input('id', sql.BigInt, id).query(`DELETE FROM ${table} WHERE id = @id`);
  } else {
    const trace = `${m.motif ?? ''}\nLevée à la séance du ${dateFr(ref)} par ${auteur.login} : ${motif}`.trim();
    await requete(tx).input('id', sql.BigInt, id).input('f', sql.Date, fin).input('motif', sql.NVarChar(sql.MAX), trace)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE ${table} SET date_fin = @f, motif = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  }
  await auditer(tx, {
    idUtilisateur: auteur.id, action: mesure === 'SURVEILLANCE' ? 'SURVEILLANCE_LEVEE' : 'INTERDICTION_LEVEE', entite: table, idEntite: id,
    idConnexion: auteur.idConnexion, detail: { client: c.code, debut: m.debut, fin, retiree, motif, motifInitial: m.motif },
  });
  return { id, retiree, dateFin: fin };
}
