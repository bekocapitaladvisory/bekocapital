import { requete, sql, type Executant } from '../db.js';
import { auditer } from '../securite/depot.js';
import { notifier, type ObjetNotifie } from './notifications.js';

/**
 * Contrôles bloquants du catalogue ALR (EXD-051, annexe technique). Le refus lui-même est une règle de gestion, codée
 * là où elle s'applique (`refusAlerte` dans erreurs.ts) ; le catalogue en donne le libellé et la criticité, et décide
 * s'il est journalisé : une règle désactivée dans Administration › Alertes refuse toujours, sans trace d'alerte.
 * Le refus s'affiche à la personne qui agit. Les profils inscrits « en escalade » dans les destinataires de la règle
 * reçoivent en plus une alerte dans leur cloche.
 */

export interface RegleDeclenchee {
  code: string;
  libelle: string;
  criticite: string;
}

export interface Declenchement {
  idUtilisateur: number | null;
  idConnexion?: number;
  /** Ce qui a été refusé : code d'erreur et message affiché, ou condition de clôture. */
  refus: string;
  message: string;
  objet?: { type: ObjetNotifie; id: number };
  contexte?: Record<string, unknown>;
  /**
   * ESCALADE (défaut) : un refus montré à la personne qui agit, relayé aux seuls profils en escalade.
   * DESTINATAIRES : une surveillance sans personne qui agit, adressée à tous les profils destinataires de la règle.
   */
  diffusion?: 'ESCALADE' | 'DESTINATAIRES';
  /** Compte titres en cause : seuls les destinataires qui le voient sont alertés (agences, comptes sensibles). */
  idCompteTitre?: number | null;
}

/** Règle en vigueur ce jour pour ce code, si elle est active. */
export async function regleEnVigueur(ex: Executant, code: string): Promise<RegleDeclenchee | null> {
  const r = await requete(ex).input('code', sql.NVarChar(16), code).query(`
    SELECT TOP (1) CAST(id AS INT) AS id, code, libelle, criticite FROM referentiel.alerte_regle
    WHERE code = @code AND actif = 1 AND date_debut <= CAST(GETDATE() AS DATE) AND (date_fin IS NULL OR date_fin >= CAST(GETDATE() AS DATE))
    ORDER BY version DESC`);
  const l = r.recordset[0] as (RegleDeclenchee & { id: number }) | undefined;
  return l ? { code: l.code, libelle: libelleCourt(l.libelle), criticite: l.criticite } : null;
}

/** Le libellé importé de l'annexe colle le déclencheur et sa condition (« Retrait … disponible Montant … ») : on garde le déclencheur. */
export const libelleCourt = (libelle: string) => {
  const coupe = /^(.+?[a-zéèêàùç%)\d])\s+(?=[A-ZÉÈÀ][a-zéèêàùç'’])/u.exec(libelle);
  return (coupe?.[1] ?? libelle).trim();
};

/**
 * Journalise le déclenchement (ALERTE_DECLENCHEE) et alerte les profils en escalade, ou tous les destinataires de la
 * règle (diffusion DESTINATAIRES). À appeler hors de la transaction refusée (elle est annulée) : avec le pool, ou dans
 * une transaction qui sera validée.
 */
export async function declencher(ex: Executant, code: string, d: Declenchement): Promise<RegleDeclenchee | null> {
  const regle = await regleEnVigueur(ex, code);
  if (!regle) return null;
  await auditer(ex, {
    idUtilisateur: d.idUtilisateur,
    action: 'ALERTE_DECLENCHEE',
    entite: 'referentiel.alerte_regle',
    idConnexion: d.idConnexion,
    detail: { alerte: regle.code, criticite: regle.criticite, refus: d.refus, message: d.message, ...(d.objet ? { objet: d.objet } : {}), ...d.contexte },
  });
  const tous = d.diffusion === 'DESTINATAIRES';
  const profils = await requete(ex).input('code', sql.NVarChar(16), code).input('tous', sql.Bit, tous).query(`
    SELECT DISTINCT d.code_profil AS profil FROM referentiel.alerte_regle_destinataire d
    JOIN referentiel.alerte_regle ar ON ar.id = d.id_alerte_regle
    WHERE ar.code = @code AND ar.actif = 1 AND (@tous = 1 OR d.escalade = 1)`);
  for (const { profil } of profils.recordset as { profil: string }[]) {
    await notifier(ex, { profil }, {
      objet: d.objet?.type ?? null, id: d.objet?.id ?? null, nature: 'ALERTE', criticite: regle.criticite, codeAlerte: regle.code,
      titre: `${regle.code} · ${regle.libelle}`, message: d.message,
    }, { sauf: d.idUtilisateur, ...(d.idCompteTitre ? { compte: { table: 'tenue.compte_titre', id: d.idCompteTitre } } : {}) });
  }
  return regle;
}
