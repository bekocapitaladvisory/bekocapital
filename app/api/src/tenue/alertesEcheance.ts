import type { FastifyBaseLogger } from 'fastify';
import { enregistrerExecution } from '../administration/supervision.js';
import { enTransaction, requete, sql, type Pool } from '../db.js';
import { PREAVIS_JOURS } from '../marche/nantissements.js';
import { declencher } from '../noyau/alertes.js';
import { jourDe, joursOuvresEntre } from '../noyau/calendrier.js';
import type { ObjetNotifie } from '../noyau/notifications.js';
import { joursFeries } from './seance.js';

/**
 * Alertes d'échéance (annexe technique, famille « échéances ») : une tâche quotidienne les lève dans la cloche des
 * profils destinataires de chaque règle, sans personne qui agit.
 *  - ALR-035 : nantissement dont la fin tombe dans les dix jours (RGM-063) ;
 *  - ALR-036 : nantissement échu, titres toujours nantis ;
 *  - ALR-037 : transfert de titres en attente depuis plus de trois jours ouvrés (RGM-056) ;
 *  - ALR-072 : suspens de rapprochement titres ouvert depuis plus de trois jours ouvrés (EXF-222) ;
 *  - ALR-114 : déclaration de soupçon en brouillon depuis plus d'un jour ouvré (Q-94) — à la conformité et à la
 *    direction seulement, sans nommer le client.
 * Une alerte n'est levée qu'une fois par objet ; pour un nantissement, une fois par date de fin, si bien qu'une
 * prorogation la fait lever de nouveau à l'approche de la nouvelle date.
 */

export const TRAITEMENT = 'ALERTES_ECHEANCE';
export const CODES = ['ALR-035', 'ALR-036', 'ALR-037', 'ALR-072', 'ALR-114'] as const;
export type CodeEcheance = (typeof CODES)[number];

/** Motif inscrit dans le journal : distingue ces alertes des refus d'une saisie. */
const MOTIF = 'SURVEILLANCE_ECHEANCE';
/** ALR-037 et ALR-072 : ancienneté tolérée, en jours ouvrés. */
const DELAI_JOURS_OUVRES = 3;
/** ALR-114 : délai de transmission d'une déclaration de soupçon, en jours ouvrés. */
const DELAI_DECLARATION = 1;
const INTERVALLE_MS = 30 * 60_000;

export interface AlerteLevee {
  code: CodeEcheance;
  objet: ObjetNotifie;
  id: number;
  numero: string;
  echeance: string | null;
}

export interface Balayage {
  jour: string;
  levees: AlerteLevee[];
  /** Situations toujours en cause mais déjà signalées. */
  dejaSignalees: number;
}

interface Cas extends AlerteLevee {
  idCompteTitre: number | null;
  message: string;
}

const enFrancais = (jour: string) => jour.split('-').reverse().join('/');
const cle = (c: AlerteLevee) => `${c.code}|${c.objet}|${c.id}|${c.echeance ?? ''}`;

async function nantissementsEchus(ex: sql.Transaction, aujourdhui: string): Promise<Cas[]> {
  const r = await requete(ex).input('j', sql.Date, aujourdhui).input('preavis', sql.Int, PREAVIS_JOURS).query(`
    SELECT CAST(n.id AS INT) AS id, n.numero_instruction AS numero, CONVERT(CHAR(10), n.date_fin, 23) AS dateFin,
           CAST(n.id_compte_titre AS INT) AS idCompteTitre, ct.numero AS compte
    FROM marche.nantissement n JOIN tenue.compte_titre ct ON ct.id = n.id_compte_titre
    WHERE n.statut IN (N'ACTIF', N'MAINLEVEE_EN_ATTENTE') AND n.date_fin IS NOT NULL AND n.date_fin <= DATEADD(DAY, @preavis, @j)`);
  return (r.recordset as { id: number; numero: string; dateFin: string; idCompteTitre: number; compte: string }[]).map((n) => {
    const echu = n.dateFin < aujourdhui;
    return {
      code: echu ? 'ALR-036' : 'ALR-035', objet: 'NANTISSEMENT', id: n.id, numero: n.numero, echeance: n.dateFin, idCompteTitre: n.idCompteTitre,
      message: echu
        ? `Nantissement ${n.numero}, compte ${n.compte} : échéance du ${enFrancais(n.dateFin)} dépassée, titres toujours nantis.`
        : `Nantissement ${n.numero}, compte ${n.compte} : échéance le ${enFrancais(n.dateFin)}, mainlevée ou prorogation à préparer.`,
    };
  });
}

async function transfertsEnAttente(ex: sql.Transaction, aujourdhui: string, feries: ReadonlySet<string>): Promise<Cas[]> {
  const r = await requete(ex).query(`
    SELECT CAST(t.id AS INT) AS id, t.numero, CONVERT(CHAR(10), t.date_operation, 23) AS depuis,
           CAST(COALESCE(t.id_compte_source, t.id_compte_destination) AS INT) AS idCompteTitre
    FROM marche.transfert_titre t WHERE t.statut = N'EN_ATTENTE'`);
  return (r.recordset as { id: number; numero: string; depuis: string; idCompteTitre: number | null }[]).flatMap((t) => {
    const jours = joursOuvresEntre(t.depuis, aujourdhui, feries);
    if (jours <= DELAI_JOURS_OUVRES) return [];
    return [{
      code: 'ALR-037' as const, objet: 'TRANSFERT' as const, id: t.id, numero: t.numero, echeance: null, idCompteTitre: t.idCompteTitre,
      message: `Transfert ${t.numero} saisi le ${enFrancais(t.depuis)}, toujours en attente : ${jours} jours ouvrés.`,
    }];
  });
}

async function suspensTitresOuverts(ex: sql.Transaction, aujourdhui: string, feries: ReadonlySet<string>): Promise<Cas[]> {
  const r = await requete(ex).query(`
    SELECT CAST(s.id AS INT) AS id, s.cree_le AS creeLe, CAST(s.id_compte_titre AS INT) AS idCompteTitre, ct.numero AS compte,
           ti.code AS titre, s.ecart_quantite AS ecart
    FROM tenue.rapprochement_suspens s
    JOIN referentiel.titre ti ON ti.id = s.id_titre
    LEFT JOIN tenue.compte_titre ct ON ct.id = s.id_compte_titre
    WHERE s.statut = N'OUVERT'`);
  return (r.recordset as { id: number; creeLe: Date; idCompteTitre: number | null; compte: string | null; titre: string; ecart: number | null }[])
    .flatMap((s) => {
      const depuis = jourDe(s.creeLe);
      const jours = joursOuvresEntre(depuis, aujourdhui, feries);
      if (jours <= DELAI_JOURS_OUVRES) return [];
      const ecart = s.ecart == null ? '' : ` (écart de ${Number(s.ecart)} titres)`;
      return [{
        code: 'ALR-072' as const, objet: 'SUSPENS' as const, id: s.id, numero: `n° ${s.id}`, echeance: null, idCompteTitre: s.idCompteTitre,
        message: `Suspens n° ${s.id}, compte ${s.compte ?? '—'}, titre ${s.titre}${ecart} : ouvert depuis le ${enFrancais(depuis)}, ${jours} jours ouvrés.`,
      }];
    });
}

async function declarationsNonTransmises(ex: sql.Transaction, aujourdhui: string, feries: ReadonlySet<string>): Promise<Cas[]> {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, reference, cree_le AS creeLe FROM conformite.declaration_soupcon WHERE statut = N'BROUILLON'`);
  return (r.recordset as { id: number; reference: string; creeLe: Date }[]).flatMap((d) => {
    const depuis = jourDe(d.creeLe);
    const jours = joursOuvresEntre(depuis, aujourdhui, feries);
    if (jours <= DELAI_DECLARATION) return [];
    return [{
      code: 'ALR-114' as const, objet: 'DECLARATION_SOUPCON' as const, id: d.id, numero: d.reference, echeance: null, idCompteTitre: null,
      message: `Déclaration de soupçon ${d.reference} ouverte le ${enFrancais(depuis)}, toujours à transmettre : ${jours} jours ouvrés.`,
    }];
  });
}

async function clesSignalees(ex: sql.Transaction): Promise<Set<string>> {
  const r = await requete(ex).input('motif', sql.NVarChar(64), MOTIF).query(`
    SELECT JSON_VALUE(detail, '$.cle') AS cle FROM securite.evenement_audit
    WHERE action = N'ALERTE_DECLENCHEE' AND entite = N'referentiel.alerte_regle' AND JSON_VALUE(detail, '$.refus') = @motif`);
  return new Set((r.recordset as { cle: string | null }[]).flatMap((x) => (x.cle ? [x.cle] : [])));
}

/** Lève les alertes dues au jour donné (AAAA-MM-JJ, Douala) qui ne l'ont pas encore été. */
export async function balayer(tx: sql.Transaction, aujourdhui: string): Promise<Balayage> {
  const nantissements = await nantissementsEchus(tx, aujourdhui);
  const ouverts = await requete(tx).query(`
    SELECT CONVERT(CHAR(10), MIN(d), 23) AS d FROM (
      SELECT MIN(date_operation) AS d FROM marche.transfert_titre WHERE statut = N'EN_ATTENTE'
      UNION ALL SELECT MIN(CAST(cree_le AS DATE)) FROM tenue.rapprochement_suspens WHERE statut = N'OUVERT' AND id_titre IS NOT NULL
      UNION ALL SELECT MIN(CAST(cree_le AS DATE)) FROM conformite.declaration_soupcon WHERE statut = N'BROUILLON') x`);
  const plusAncien = (ouverts.recordset[0]?.d as string | null) ?? aujourdhui;
  const feries = new Set((await joursFeries(tx, plusAncien)).keys());
  const cas = [
    ...nantissements,
    ...(await transfertsEnAttente(tx, aujourdhui, feries)),
    ...(await suspensTitresOuverts(tx, aujourdhui, feries)),
    ...(await declarationsNonTransmises(tx, aujourdhui, feries)),
  ];
  const signalees = await clesSignalees(tx);
  const levees: AlerteLevee[] = [];
  let dejaSignalees = 0;
  for (const c of cas) {
    const k = cle(c);
    if (signalees.has(k)) {
      dejaSignalees++;
      continue;
    }
    const regle = await declencher(tx, c.code, {
      idUtilisateur: null, refus: MOTIF, message: c.message, objet: { type: c.objet, id: c.id },
      contexte: { cle: k, numero: c.numero, ...(c.echeance ? { echeance: c.echeance } : {}), jour: aujourdhui },
      diffusion: 'DESTINATAIRES', idCompteTitre: c.idCompteTitre,
    });
    if (regle) levees.push({ code: c.code, objet: c.objet, id: c.id, numero: c.numero, echeance: c.echeance });
  }
  return { jour: aujourdhui, levees, dejaSignalees };
}

export function compteRendu(b: Balayage): string {
  const parCode = CODES.map((code) => `${code} : ${b.levees.filter((l) => l.code === code).length}`).join(' · ');
  return `${parCode} ; ${b.dejaSignalees} déjà signalée(s).`;
}

/**
 * Une exécution par jour, quel que soit le nombre d'instances de l'API : un verrou applicatif écarte les passages
 * simultanés, et le journal des traitements dit si le jour est déjà fait. Renvoie null si rien n'a été lancé.
 */
export async function lancer(pool: Pool, maintenant = new Date(), auteur = 'planificateur'): Promise<Balayage | null> {
  const aujourdhui = jourDe(maintenant);
  return enTransaction(pool, async (tx) => {
    const verrou = await requete(tx).input('ressource', sql.NVarChar(255), TRAITEMENT).query(`
      DECLARE @r INT;
      EXEC @r = sp_getapplock @Resource = @ressource, @LockMode = N'Exclusive', @LockOwner = N'Transaction', @LockTimeout = 0;
      SELECT @r AS r;`);
    if (Number(verrou.recordset[0]?.r) < 0) return null;
    const dernier = await requete(tx).input('code', sql.NVarChar(64), TRAITEMENT).query(`
      SELECT TOP (1) debut FROM securite.execution_traitement WHERE code_traitement = @code AND statut = N'TERMINE' ORDER BY debut DESC`);
    const debut = dernier.recordset[0]?.debut as Date | undefined;
    if (debut && jourDe(debut) === aujourdhui) return null;
    const b = await balayer(tx, aujourdhui);
    const seance = await requete(tx).query(`SELECT CAST(id AS INT) AS id FROM tenue.seance WHERE statut = N'OUVERTE'`);
    await enregistrerExecution(tx, {
      codeTraitement: TRAITEMENT, idSeance: (seance.recordset[0]?.id as number | undefined) ?? null, statut: 'TERMINE',
      lignesTraitees: b.levees.length, compteRendu: compteRendu(b), creePar: auteur,
    });
    return b;
  });
}

/** Passe au démarrage puis toutes les demi-heures ; seul le premier passage d'un jour travaille. Renvoie l'arrêt. */
export function planifier(pool: Pool, journal: Pick<FastifyBaseLogger, 'info' | 'error'>, intervalleMs = INTERVALLE_MS): () => void {
  let enCours = false;
  const tour = async () => {
    if (enCours) return;
    enCours = true;
    try {
      const b = await lancer(pool);
      if (b) journal.info({ traitement: TRAITEMENT, jour: b.jour, levees: b.levees.length }, compteRendu(b));
    } catch (e) {
      journal.error({ err: e, traitement: TRAITEMENT }, 'Alertes d’échéance : échec du traitement');
      await enTransaction(pool, (tx) => enregistrerExecution(tx, {
        codeTraitement: TRAITEMENT, statut: 'ERREUR', compteRendu: e instanceof Error ? e.message : String(e), creePar: 'planificateur',
      })).catch(() => undefined);
    } finally {
      enCours = false;
    }
  };
  void tour();
  const minuterie = setInterval(() => void tour(), intervalleMs);
  minuterie.unref();
  return () => clearInterval(minuterie);
}
