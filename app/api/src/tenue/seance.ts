import { calculerDroitsGarde, oublierDroitsGarde } from '../compta/facturation.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import { expirerOrdres } from '../marche/reservations.js';
import { declencher } from '../noyau/alertes.js';
import type { Auteur } from '../noyau/auteur.js';
import { dateSql, estWeekEnd, jourDe, prochainJourOuvre } from '../noyau/calendrier.js';
import { oublierPhotographie, photographierSeance } from '../portefeuille/photographie.js';
import { COURS_RENSEIGNE } from '../referentiel/cours.js';
import { auditer } from '../securite/depot.js';
import { listeSqlStatutsTermines, STATUT_LIGNE_IMPORT_INVALIDE } from './statuts.js';

export interface Seance {
  id: number;
  dateSeance: string;
  statut: 'OUVERTE' | 'CLOTUREE';
  ouverteLe: Date | null;
  ouvertePar: string | null;
  clotureeLe: Date | null;
  clotureePar: string | null;
  estSeanceReprise: boolean;
}

/** Conditions de clôture du CDC (RGM-012), dans l'ordre de son tableau. */
export const CONDITIONS = {
  COURS_SAISIS: 'Saisie des cours du jour',
  COURS_VALIDES: 'Validation des cours du jour',
  TRANSACTIONS_EN_ATTENTE: 'Validation des transactions en attente',
  TRANSACTIONS_IMPORTEES_EN_ATTENTE: 'Validation des transactions importées et en attente',
  TRANSACTIONS_IMPORTEES_INVALIDES: 'Annulation des transactions importées et invalides',
} as const;
export const SYNTHESE = 'CLOTURE_SEANCE';

export type CodeCondition = keyof typeof CONDITIONS;

/** Contrôle bloquant du catalogue ALR que chaque condition non remplie déclenche. */
export const ALERTES_CLOTURE: Record<CodeCondition, string> = {
  COURS_SAISIS: 'ALR-002',
  COURS_VALIDES: 'ALR-003',
  TRANSACTIONS_EN_ATTENTE: 'ALR-004',
  TRANSACTIONS_IMPORTEES_EN_ATTENTE: 'ALR-004',
  TRANSACTIONS_IMPORTEES_INVALIDES: 'ALR-005',
};

export interface Condition {
  code: CodeCondition;
  alerte: string;
  libelle: string;
  remplie: boolean;
  /** Nombre d'éléments qui empêchent la clôture. */
  restants: number;
  detail: string;
}

export interface EvaluationCloture {
  autorisee: boolean;
  conditions: Condition[];
}

export interface Comptages {
  titresAttendus: number;
  coursManquants: number;
  coursNonValides: number;
  saisiesEnAttente: number;
  importeesEnAttente: number;
  importeesInvalides: number;
}

export function evaluerComptages(c: Comptages): EvaluationCloture {
  const condition = (code: CodeCondition, restants: number, detail: string): Condition => ({
    code,
    alerte: ALERTES_CLOTURE[code],
    libelle: CONDITIONS[code],
    remplie: restants === 0,
    restants,
    detail,
  });
  const conditions = [
    condition('COURS_SAISIS', c.coursManquants, `${c.titresAttendus - c.coursManquants} cours saisis sur ${c.titresAttendus} titres cotés actifs`),
    condition('COURS_VALIDES', c.coursNonValides, `${c.titresAttendus - c.coursNonValides} cours validés sur ${c.titresAttendus}`),
    condition('TRANSACTIONS_EN_ATTENTE', c.saisiesEnAttente, `${c.saisiesEnAttente} opération(s) saisie(s) non validée(s)`),
    condition('TRANSACTIONS_IMPORTEES_EN_ATTENTE', c.importeesEnAttente, `${c.importeesEnAttente} opération(s) importée(s) non validée(s)`),
    condition('TRANSACTIONS_IMPORTEES_INVALIDES', c.importeesInvalides, `${c.importeesInvalides} ligne(s) importée(s) invalide(s) non annulée(s)`),
  ];
  return { autorisee: conditions.every((x) => x.remplie), conditions };
}

const versSeance = (s: Record<string, unknown>): Seance => ({
  id: Number(s.id),
  dateSeance: dateSql(s.date_seance as Date),
  statut: s.statut as Seance['statut'],
  ouverteLe: (s.ouverte_le as Date | null) ?? null,
  ouvertePar: (s.ouverte_par as string | null) ?? null,
  clotureeLe: (s.cloturee_le as Date | null) ?? null,
  clotureePar: (s.cloturee_par as string | null) ?? null,
  estSeanceReprise: Boolean(s.est_seance_reprise),
});

const SELECT_SEANCE = `
  SELECT s.id, s.date_seance, s.statut, s.ouverte_le, uo.login AS ouverte_par, s.cloturee_le,
         uc.login AS cloturee_par, s.est_seance_reprise
  FROM tenue.seance s
  LEFT JOIN securite.utilisateur uo ON uo.id = s.ouverte_par
  LEFT JOIN securite.utilisateur uc ON uc.id = s.cloturee_par`;

/** Séance ouverte, et à défaut la dernière séance : l'en-tête l'affiche en permanence (EXF-100). */
/** Séance ouverte requise pour toute écriture métier (RGM-015). */
export async function idSeanceOuverte(ex: Executant): Promise<number> {
  const r = await requete(ex).query(`SELECT CAST(id AS INT) AS id FROM tenue.seance WHERE statut = N'OUVERTE'`);
  if (!r.recordset.length) {
    throw refusAlerte('ALR-007', new ErreurMetier(409, 'SEANCE_FERMEE', 'Aucune séance n’est ouverte : aucune opération ne peut être saisie (RGM-015).'));
  }
  return Number(r.recordset[0]!.id);
}

export async function seanceCourante(ex: Executant): Promise<{ ouverte: Seance | null; derniere: Seance | null }> {
  const r = await requete(ex).query(`${SELECT_SEANCE}
    WHERE s.id IN (SELECT id FROM tenue.seance WHERE statut = N'OUVERTE'
                   UNION ALL SELECT TOP (1) id FROM tenue.seance ORDER BY date_seance DESC)`);
  const seances = r.recordset.map(versSeance);
  return {
    ouverte: seances.find((s) => s.statut === 'OUVERTE') ?? null,
    derniere: seances.sort((a, b) => b.dateSeance.localeCompare(a.dateSeance))[0] ?? null,
  };
}

export async function listerSeances(ex: Executant, limite: number): Promise<Seance[]> {
  const r = await requete(ex).input('n', sql.Int, limite).query(`${SELECT_SEANCE}
    WHERE s.id IN (SELECT TOP (@n) id FROM tenue.seance ORDER BY date_seance DESC)
    ORDER BY s.date_seance DESC`);
  return r.recordset.map(versSeance);
}

async function seanceParId(ex: Executant, id: number, verrouiller = false): Promise<Seance> {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`${SELECT_SEANCE}
    WHERE s.id = (SELECT id FROM tenue.seance ${verrouiller ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} WHERE id = @id)`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'SEANCE_INCONNUE', 'Séance introuvable.');
  return versSeance(r.recordset[0]!);
}

/**
 * Titres dont le cours du jour est attendu : titres actifs cotés. Atlantis crée une ligne de cours
 * pour presque tous les titres et n'en valide qu'une partie ; ce périmètre est à confirmer par BEKO.
 */
export async function evaluerCloture(ex: Executant, idSeance: number): Promise<EvaluationCloture> {
  const r = await requete(ex).input('s', sql.BigInt, idSeance).input('invalide', sql.NVarChar(32), STATUT_LIGNE_IMPORT_INVALIDE).query(`
    WITH attendus AS (SELECT t.id FROM referentiel.titre t WHERE t.statut = N'ACTIF' AND t.est_cote = 1)
    SELECT
      (SELECT COUNT(*) FROM attendus) AS titresAttendus,
      (SELECT COUNT(*) FROM attendus a WHERE NOT EXISTS (
         SELECT 1 FROM referentiel.cours_titre c WHERE c.id_titre = a.id AND c.id_seance = @s AND ${COURS_RENSEIGNE('c')})) AS coursManquants,
      (SELECT COUNT(*) FROM attendus a WHERE NOT EXISTS (
         SELECT 1 FROM referentiel.cours_titre c WHERE c.id_titre = a.id AND c.id_seance = @s AND ${COURS_RENSEIGNE('c')} AND c.valide = 1)) AS coursNonValides,
      (SELECT COUNT(*) FROM tenue.operation o
       WHERE o.id_seance = @s AND o.id_lot_import IS NULL AND o.statut NOT IN (${listeSqlStatutsTermines})) AS saisiesEnAttente,
      (SELECT COUNT(*) FROM tenue.operation o
       WHERE o.id_seance = @s AND o.id_lot_import IS NOT NULL AND o.statut NOT IN (${listeSqlStatutsTermines})) AS importeesEnAttente,
      (SELECT COUNT(*) FROM echange.lot_import_ligne l JOIN echange.lot_import li ON li.id = l.id_lot_import
       WHERE li.id_seance = @s AND l.statut = @invalide) AS importeesInvalides`);
  const c = r.recordset[0]!;
  return evaluerComptages({
    titresAttendus: c.titresAttendus,
    coursManquants: c.coursManquants,
    coursNonValides: c.coursNonValides,
    saisiesEnAttente: c.saisiesEnAttente,
    importeesEnAttente: c.importeesEnAttente,
    importeesInvalides: c.importeesInvalides,
  });
}

export interface ControleConserve {
  code: string;
  libelle: string;
  alerte: string | null;
  remplie: boolean;
  detail: string | null;
  le: Date;
  par: string | null;
}

/** Conditions conservées lors de la dernière tentative de clôture de la séance, synthèse comprise. */
export async function controlesConserves(ex: Executant, idSeance: number): Promise<ControleConserve[]> {
  const r = await requete(ex).input('s', sql.BigInt, idSeance).input('synthese', sql.NVarChar(64), SYNTHESE).query(`
    DECLARE @fin BIGINT = (SELECT MAX(id) FROM tenue.seance_controle WHERE id_seance = @s AND code_controle = @synthese);
    DECLARE @debut BIGINT = COALESCE((SELECT MAX(id) FROM tenue.seance_controle
                                      WHERE id_seance = @s AND code_controle = @synthese AND id < @fin), 0);
    SELECT code_controle AS code, resultat, detail, evalue_le AS le, cree_par AS par
    FROM tenue.seance_controle WHERE id_seance = @s AND id > @debut AND id <= @fin ORDER BY id`);
  return r.recordset.map((c) => {
    const code = c.code as string;
    const condition = code in CONDITIONS ? (code as CodeCondition) : null;
    const detail = (() => {
      try {
        return (JSON.parse((c.detail as string | null) ?? '{}') as { detail?: string }).detail ?? null;
      } catch {
        return null;
      }
    })();
    return {
      code,
      libelle: condition ? CONDITIONS[condition] : 'Clôture de séance',
      alerte: condition ? ALERTES_CLOTURE[condition] : null,
      remplie: c.resultat === 'OK' || c.resultat === 'AUTORISEE',
      detail,
      le: c.le as Date,
      par: (c.par as string | null) ?? null,
    };
  });
}

/** Jours fériés du calendrier de la société et de celui du marché de l'établissement. */
export async function joursFeries(ex: Executant, depuis: string): Promise<Map<string, string>> {
  const r = await requete(ex).input('depuis', sql.Date, depuis).query(`
    SELECT j.date_ferie, j.libelle FROM referentiel.jour_ferie j
    JOIN referentiel.calendrier c ON c.id = j.id_calendrier
    WHERE j.date_ferie >= @depuis
      AND (c.code = N'SOCIETE' OR c.id IN (SELECT m.id_calendrier FROM referentiel.etablissement e
                                           JOIN referentiel.marche m ON m.id = e.id_marche))`);
  return new Map(r.recordset.map((j) => [dateSql(j.date_ferie as Date), (j.libelle as string | null) ?? 'Jour férié']));
}

async function derniereDate(ex: Executant, verrouiller = false): Promise<string | null> {
  const r = await requete(ex).query(`
    SELECT MAX(date_seance) AS d FROM tenue.seance ${verrouiller ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}`);
  const d = r.recordset[0]?.d as Date | null;
  return d ? dateSql(d) : null;
}

/** Premier jour ouvré après la dernière séance. */
export async function dateProposee(ex: Executant, maintenant: Date): Promise<string> {
  const derniere = (await derniereDate(ex)) ?? jourDe(maintenant);
  return prochainJourOuvre(derniere, new Set((await joursFeries(ex, derniere)).keys()));
}

export async function ouvrirSeance(tx: sql.Transaction, auteur: Auteur, dateSeance: string, maintenant: Date): Promise<Seance> {
  const ouverte = await requete(tx).query(`
    SELECT date_seance FROM tenue.seance WITH (UPDLOCK, HOLDLOCK) WHERE statut = N'OUVERTE'`);
  if (ouverte.recordset.length) {
    const jour = dateSql(ouverte.recordset[0]!.date_seance as Date);
    throw refusAlerte('ALR-001', new ErreurMetier(409, 'SEANCE_DEJA_OUVERTE', `La séance du ${jour} est ouverte : clôturez-la avant d’en ouvrir une autre (RGM-010).`));
  }
  const derniere = await derniereDate(tx, true);
  if (derniere && dateSeance <= derniere) {
    throw new ErreurMetier(409, 'DATE_SEANCE_PASSEE', `La date doit suivre celle de la dernière séance (${derniere}).`);
  }
  if (dateSeance > jourDe(maintenant)) {
    throw new ErreurMetier(400, 'DATE_SEANCE_FUTURE', 'Une séance ne s’ouvre pas à une date future.');
  }
  if (estWeekEnd(dateSeance)) {
    throw new ErreurMetier(400, 'JOUR_NON_OUVRE', 'Une séance ne s’ouvre pas un samedi ou un dimanche.');
  }
  const ferie = (await joursFeries(tx, dateSeance)).get(dateSeance);
  if (ferie) throw new ErreurMetier(400, 'JOUR_FERIE', `Jour férié : ${ferie}.`);

  const r = await requete(tx)
    .input('d', sql.Date, dateSeance)
    .input('u', sql.BigInt, auteur.id)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO tenue.seance (date_seance, statut, ouverte_le, ouverte_par, cree_par)
      OUTPUT inserted.id
      VALUES (@d, N'OUVERTE', SYSUTCDATETIME(), @u, @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'SEANCE_OUVERTE',
    entite: 'tenue.seance',
    idEntite: id,
    idSeance: id,
    idConnexion: auteur.idConnexion,
    detail: { dateSeance },
  });
  return seanceParId(tx, id);
}

/**
 * Évalue les conditions (RGM-012) et les conserve pour preuve, que la clôture passe ou non.
 * La transaction doit être validée dans les deux cas.
 */
export async function cloturerSeance(tx: sql.Transaction, auteur: Auteur, idSeance: number): Promise<EvaluationCloture & { seance: Seance }> {
  const seance = await seanceParId(tx, idSeance, true);
  if (seance.statut !== 'OUVERTE') {
    throw new ErreurMetier(409, 'SEANCE_NON_OUVERTE', `La séance du ${seance.dateSeance} est déjà clôturée.`);
  }
  const evaluation = await evaluerCloture(tx, idSeance);
  const lignes = [
    ...evaluation.conditions.map((c) => ({ code: c.code, resultat: c.remplie ? 'OK' : 'KO', detail: { restants: c.restants, detail: c.detail } })),
    { code: SYNTHESE, resultat: evaluation.autorisee ? 'AUTORISEE' : 'NON_AUTORISEE', detail: {} },
  ];
  for (const l of lignes) {
    await requete(tx)
      .input('s', sql.BigInt, idSeance)
      .input('code', sql.NVarChar(64), l.code)
      .input('resultat', sql.NVarChar(32), l.resultat)
      .input('detail', sql.NVarChar(sql.MAX), JSON.stringify(l.detail))
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.seance_controle (id_seance, code_controle, resultat, detail, cree_par)
        VALUES (@s, @code, @resultat, @detail, @auteur)`);
  }
  const conditions = Object.fromEntries(evaluation.conditions.map((c) => [c.code, c.remplie]));
  await requete(tx)
    .input('s', sql.BigInt, idSeance)
    .input('u', sql.BigInt, auteur.id)
    .input('saisis', sql.Bit, conditions.COURS_SAISIS)
    .input('valides', sql.Bit, conditions.COURS_VALIDES)
    .input('cloturer', sql.Bit, evaluation.autorisee)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.seance
      SET cours_saisis = @saisis, cours_valides = @valides,
          statut = CASE WHEN @cloturer = 1 THEN N'CLOTUREE' ELSE statut END,
          cloturee_le = CASE WHEN @cloturer = 1 THEN SYSUTCDATETIME() ELSE cloturee_le END,
          cloturee_par = CASE WHEN @cloturer = 1 THEN @u ELSE cloturee_par END,
          modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @s`);
  const ordresExpires = evaluation.autorisee ? await expirerOrdres(tx, auteur, seance.dateSeance) : 0;
  if (evaluation.autorisee) await calculerDroitsGarde(tx, auteur, idSeance);
  const photographie = evaluation.autorisee ? await photographierSeance(tx, idSeance, seance.dateSeance) : null;
  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: evaluation.autorisee ? 'SEANCE_CLOTUREE' : 'SEANCE_CLOTURE_REFUSEE',
    entite: 'tenue.seance',
    idEntite: idSeance,
    idSeance,
    idConnexion: auteur.idConnexion,
    detail: evaluation.autorisee
      ? { dateSeance: seance.dateSeance, ordresExpires, photographie }
      : { dateSeance: seance.dateSeance, conditionsNonRemplies: evaluation.conditions.filter((c) => !c.remplie).map((c) => c.code) },
  });
  for (const code of new Set(evaluation.conditions.filter((c) => !c.remplie).map((c) => c.alerte))) {
    const causes = evaluation.conditions.filter((c) => !c.remplie && c.alerte === code);
    await declencher(tx, code, {
      idUtilisateur: auteur.id, idConnexion: auteur.idConnexion, refus: 'SEANCE_CLOTURE_REFUSEE',
      message: causes.map((c) => `${c.libelle} : ${c.detail}`).join(' ; '),
      objet: { type: 'SEANCE', id: idSeance },
      contexte: { dateSeance: seance.dateSeance, conditions: causes.map((c) => c.code) },
    });
  }
  return { ...evaluation, seance: await seanceParId(tx, idSeance) };
}

/** Reprise d'une séance clôturée : procédure exceptionnelle, motivée et tracée (RGM-015). */
export async function rouvrirSeance(tx: sql.Transaction, auteur: Auteur, idSeance: number, motif: string): Promise<Seance> {
  const ouverte = await requete(tx).query(`
    SELECT date_seance FROM tenue.seance WITH (UPDLOCK, HOLDLOCK) WHERE statut = N'OUVERTE'`);
  if (ouverte.recordset.length) {
    const jour = dateSql(ouverte.recordset[0]!.date_seance as Date);
    throw new ErreurMetier(409, 'SEANCE_DEJA_OUVERTE', `La séance du ${jour} est ouverte : une seule séance peut l’être (RGM-010).`);
  }
  const seance = await seanceParId(tx, idSeance, true);
  if (seance.statut !== 'CLOTUREE' || seance.estSeanceReprise) {
    throw new ErreurMetier(409, 'SEANCE_NON_ROUVRABLE', 'Cette séance ne peut pas être rouverte.');
  }
  if (seance.dateSeance !== (await derniereDate(tx, true))) {
    throw new ErreurMetier(409, 'SEANCE_NON_DERNIERE', 'Seule la dernière séance peut être rouverte.');
  }
  const resume = await requete(tx).input('s', sql.BigInt, idSeance)
    .query(`SELECT 1 FROM tenue.seance_resume WHERE id_seance = @s AND statut = N'VALIDE'`);
  if (resume.recordset.length) {
    throw new ErreurMetier(409, 'RESUME_VALIDE', 'Le résumé de cette séance est validé : annulez d’abord sa validation (EXF-102).');
  }
  await oublierDroitsGarde(tx, idSeance);
  await oublierPhotographie(tx, idSeance);
  await requete(tx).input('s', sql.BigInt, idSeance).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.seance
    SET statut = N'OUVERTE', cloturee_le = NULL, cloturee_par = NULL, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @s`);
  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'SEANCE_ROUVERTE',
    entite: 'tenue.seance',
    idEntite: idSeance,
    idSeance,
    idConnexion: auteur.idConnexion,
    detail: { dateSeance: seance.dateSeance, motif, clotureeLe: seance.clotureeLe, clotureePar: seance.clotureePar },
  });
  return seanceParId(tx, idSeance);
}
