import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';

/**
 * Notifications internes (EXF-310, Q-18) : la cloche de l'en-tête. Elles s'écrivent dans la transaction de l'action
 * qui les cause ; une action annulée n'en laisse aucune.
 *  - À TRAITER : un objet attend une décision (validation, étude) ; close pour tous dès qu'une personne l'a traité.
 *  - INFORMATION : le sort d'une saisie, pour son auteur (validée, rejetée, ajournée).
 *  - ALERTE : une règle du catalogue ALR s'est déclenchée ; elle s'affiche en fenêtre surgissante.
 */

export const OBJETS = [
  'MOUVEMENT_ESPECES', 'VIREMENT_INTERNE', 'ETAT_COMPTE', 'BLOCAGE', 'DEMANDE_OUVERTURE', 'SEANCE', 'ECHEANCE', 'INTERETS',
  'ORDRE', 'TRANSACTION', 'SOUSCRIPTION', 'TRANSFERT', 'NEGOCIATION', 'DOSSIER', 'PLACEMENT', 'NANTISSEMENT', 'SUCCESSION', 'SUSPENS',
  'FACTURATION', 'EXONERATION', 'AVOIR', 'EVENEMENT_VALEUR', 'ALERTE_LABFT', 'DECLARATION_SOUPCON', 'COURBE',
] as const;
export type ObjetNotifie = (typeof OBJETS)[number];
export type NatureNotification = 'A_TRAITER' | 'INFORMATION' | 'ALERTE';

export interface Envoi {
  /** Objet que la notification ouvre ; aucun pour une alerte qui ne porte sur rien de précis. */
  objet: ObjetNotifie | null;
  id: number | null;
  titre: string;
  message?: string | null;
  nature: NatureNotification;
  criticite?: string | null;
  codeAlerte?: string | null;
}

/**
 * Destinataires : les porteurs d'un profil (rôle d'un niveau de validation), ceux d'un droit, ou une personne.
 * Le compte (ou la demande d'ouverture) restreint aux utilisateurs qui le voient : agences et comptes sensibles.
 */
export type Destinataires =
  | { profil: string }
  | { droit: string }
  | { login: string }
  | { idUtilisateur: number };

export interface Portee {
  /** Personne qui agit : elle sait déjà ce qu'elle vient de faire. */
  sauf?: number | null;
  compte?: { table: 'tenue.compte_titre' | 'tenue.demande_ouverture_compte'; id: number };
}

const PORTE_LE_JOUR = (alias: string) =>
  `${alias}.date_debut <= CAST(GETDATE() AS DATE) AND (${alias}.date_fin IS NULL OR ${alias}.date_fin >= CAST(GETDATE() AS DATE))`;

/** Même règle que compteVisible (portefeuille/visibilite.ts), évaluée pour chaque destinataire u. */
const VOIT_LE_COMPTE = (table: string) => `EXISTS (
  SELECT 1 FROM ${table} c WHERE c.id = @compte
    AND (c.compte_sensible = 0 OR EXISTS (
          SELECT 1 FROM securite.utilisateur_profil ups
          JOIN securite.profil_fonctionnalite pf ON pf.id_profil = ups.id_profil AND pf.autorise = 1
          JOIN securite.fonctionnalite f ON f.id = pf.id_fonctionnalite AND f.code = N'COMPTE.SENSIBLES.CONSULTER'
          WHERE ups.id_utilisateur = u.id AND ${PORTE_LE_JOUR('ups')}))
    AND (c.id_agence IS NULL
         OR NOT EXISTS (SELECT 1 FROM securite.utilisateur_perimetre pe WHERE pe.id_utilisateur = u.id AND pe.type_perimetre = N'AGENCE')
         OR EXISTS (SELECT 1 FROM securite.utilisateur_perimetre pe
                    WHERE pe.id_utilisateur = u.id AND pe.type_perimetre = N'AGENCE' AND pe.id_perimetre = c.id_agence)))`;

function cible(d: Destinataires): string {
  if ('profil' in d) {
    return `EXISTS (SELECT 1 FROM securite.utilisateur_profil up JOIN securite.profil p ON p.id = up.id_profil
                    WHERE up.id_utilisateur = u.id AND p.code = @cible AND ${PORTE_LE_JOUR('up')})`;
  }
  if ('droit' in d) {
    return `EXISTS (SELECT 1 FROM securite.utilisateur_profil up
                    JOIN securite.profil_fonctionnalite pf ON pf.id_profil = up.id_profil AND pf.autorise = 1
                    JOIN securite.fonctionnalite f ON f.id = pf.id_fonctionnalite
                    WHERE up.id_utilisateur = u.id AND f.code = @cible AND ${PORTE_LE_JOUR('up')})`;
  }
  return 'login' in d ? 'u.login = @cible' : 'u.id = @cible';
}

const valeurCible = (d: Destinataires): string =>
  'profil' in d ? d.profil : 'droit' in d ? d.droit : 'login' in d ? d.login : String(d.idUtilisateur);

/** Inscrit la notification pour chaque destinataire actif ; renvoie leur nombre. */
export async function notifier(ex: Executant, destinataires: Destinataires, e: Envoi, portee: Portee = {}, auteur = 'application') {
  const r = await requete(ex)
    .input('cible', sql.NVarChar(128), valeurCible(destinataires))
    .input('sauf', sql.BigInt, portee.sauf ?? null)
    .input('compte', sql.BigInt, portee.compte?.id ?? null)
    .input('titre', sql.NVarChar(255), e.titre.slice(0, 255))
    .input('message', sql.NVarChar(sql.MAX), e.message ?? null)
    .input('objet', sql.NVarChar(64), e.objet)
    .input('id', sql.BigInt, e.id)
    .input('nature', sql.NVarChar(32), e.nature)
    .input('criticite', sql.NVarChar(32), e.criticite ?? null)
    .input('code', sql.NVarChar(16), e.codeAlerte ?? null)
    .input('auteur', sql.NVarChar(128), auteur).query(`
      INSERT INTO securite.notification (id_utilisateur, titre, message, type_entite, id_entite, nature, criticite, code_alerte, cree_par)
      SELECT u.id, @titre, @message, @objet, @id, @nature, @criticite, @code, @auteur
      FROM securite.utilisateur u
      WHERE u.actif = 1
        AND (u.date_debut_validite IS NULL OR u.date_debut_validite <= CAST(GETDATE() AS DATE))
        AND (u.date_fin_validite IS NULL OR u.date_fin_validite >= CAST(GETDATE() AS DATE))
        AND (@sauf IS NULL OR u.id <> @sauf)
        AND ${cible(destinataires)}
        ${portee.compte ? `AND ${VOIT_LE_COMPTE(portee.compte.table)}` : ''};
      SELECT @@ROWCOUNT AS n;`);
  return Number(r.recordset[0]?.n ?? 0);
}

/** L'objet a été traité (validé, rejeté, annulé, étudié) : ses notifications « à traiter » se closent pour tous. */
export async function clore(ex: Executant, objet: ObjetNotifie, id: number) {
  await requete(ex).input('objet', sql.NVarChar(64), objet).input('id', sql.BigInt, id).query(`
    UPDATE securite.notification SET traitee_le = SYSUTCDATETIME()
    WHERE type_entite = @objet AND id_entite = @id AND nature = N'A_TRAITER' AND traitee_le IS NULL`);
}

// ---------------------------------------------------------------------------------------------------------------
// Boîte de l'utilisateur

export interface Notification {
  id: number;
  titre: string;
  message: string | null;
  objet: ObjetNotifie | null;
  idObjet: number | null;
  nature: NatureNotification;
  criticite: string | null;
  codeAlerte: string | null;
  lue: boolean;
  traitee: boolean;
  le: string;
}

const COLONNES = `
  CAST(n.id AS INT) AS id, n.titre, n.message, n.type_entite AS objet, CAST(n.id_entite AS INT) AS idObjet, n.nature,
  n.criticite, n.code_alerte AS codeAlerte, n.lue, CAST(CASE WHEN n.traitee_le IS NULL THEN 0 ELSE 1 END AS BIT) AS traitee,
  CONVERT(CHAR(19), n.cree_le, 126) + 'Z' AS le`;

const versNotification = (l: Record<string, unknown>): Notification => ({
  ...(l as unknown as Notification),
  lue: Boolean(l.lue),
  traitee: Boolean(l.traitee),
});

/** Non lue : ni lue, ni close (un objet traité par un autre ne réclame plus d'attention). */
const NON_LUE = 'n.lue = 0 AND n.traitee_le IS NULL';

export async function compteurs(ex: Executant, idUtilisateur: number) {
  const r = await requete(ex).input('u', sql.BigInt, idUtilisateur).query(`
    SELECT COUNT(*) AS nonLues,
           ISNULL(SUM(CASE WHEN n.nature = N'A_TRAITER' THEN 1 ELSE 0 END), 0) AS aTraiter,
           ISNULL((SELECT MAX(CAST(id AS INT)) FROM securite.notification WHERE id_utilisateur = @u), 0) AS dernier
    FROM securite.notification n WHERE n.id_utilisateur = @u AND ${NON_LUE}`);
  const c = r.recordset[0]!;
  return { nonLues: Number(c.nonLues), aTraiter: Number(c.aTraiter), dernier: Number(c.dernier) };
}

/** État de la cloche : compteurs et notifications arrivées depuis `apres` (fenêtres surgissantes), non lues seulement. */
export async function etat(ex: Executant, idUtilisateur: number, apres: number | null) {
  const c = await compteurs(ex, idUtilisateur);
  if (apres == null || c.dernier <= apres) return { ...c, nouvelles: [] as Notification[] };
  const r = await requete(ex).input('u', sql.BigInt, idUtilisateur).input('apres', sql.BigInt, apres).query(`
    SELECT TOP (5) ${COLONNES} FROM securite.notification n
    WHERE n.id_utilisateur = @u AND n.id > @apres AND ${NON_LUE}
    ORDER BY n.id DESC`);
  return { ...c, nouvelles: r.recordset.map(versNotification) };
}

export async function lister(ex: Executant, idUtilisateur: number, f: { nonLues: boolean; avant?: number }) {
  const r = await requete(ex).input('u', sql.BigInt, idUtilisateur).input('avant', sql.BigInt, f.avant ?? null).query(`
    SELECT TOP (31) ${COLONNES} FROM securite.notification n
    WHERE n.id_utilisateur = @u AND (@avant IS NULL OR n.id < @avant) ${f.nonLues ? `AND ${NON_LUE}` : ''}
    ORDER BY n.id DESC`);
  const lignes = r.recordset.map(versNotification);
  return { lignes: lignes.slice(0, 30), suivante: lignes.length > 30 };
}

export async function marquerLue(ex: Executant, idUtilisateur: number, id: number) {
  const r = await requete(ex).input('u', sql.BigInt, idUtilisateur).input('id', sql.BigInt, id).query(`
    UPDATE securite.notification SET lue = 1, lue_le = COALESCE(lue_le, SYSUTCDATETIME()) WHERE id = @id AND id_utilisateur = @u;
    SELECT @@ROWCOUNT AS n;`);
  if (!Number(r.recordset[0]?.n)) throw new ErreurMetier(404, 'NOTIFICATION_INCONNUE', 'Notification introuvable.');
}

export async function toutMarquerLu(ex: Executant, idUtilisateur: number) {
  await requete(ex).input('u', sql.BigInt, idUtilisateur).query(`
    UPDATE securite.notification SET lue = 1, lue_le = SYSUTCDATETIME() WHERE id_utilisateur = @u AND lue = 0`);
}
