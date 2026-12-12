import { requete, sql, type Executant, type Pool } from '../db.js';
import type { PolitiqueMotDePasse } from './politique.js';
import type { PlageAdresse } from './plages.js';

export interface UtilisateurConnexion {
  id: number;
  login: string;
  empreinte: string | null;
  doitChanger: boolean;
  dureeVerrouillage: number | null;
  actif: boolean;
  dateDebutValidite: Date | null;
  dateFinValidite: Date | null;
}

export type ResultatConnexion =
  | 'SUCCES'
  | 'LOGIN_INCONNU'
  | 'ECHEC_MOT_DE_PASSE'
  | 'VERROUILLE'
  | 'INACTIF'
  | 'ADRESSE_NON_AUTORISEE'
  | 'SANS_MOT_DE_PASSE';

export async function politiqueActive(pool: Pool): Promise<PolitiqueMotDePasse> {
  const r = await pool.request().query(`
    SELECT TOP (1) longueur_min, complexite, duree_vie, tentatives_avant_verrouillage, historique
    FROM securite.politique_mot_de_passe WHERE actif = 1 ORDER BY id`);
  const p = r.recordset[0];
  if (!p) throw new Error('Aucune politique de mot de passe active.');
  return {
    longueurMin: p.longueur_min,
    complexite: p.complexite,
    dureeVieJours: p.duree_vie,
    tentativesAvantVerrouillage: p.tentatives_avant_verrouillage,
    historique: p.historique,
  };
}

export async function plagesActives(pool: Pool): Promise<PlageAdresse[]> {
  const r = await pool.request().query(`
    SELECT adresse_debut, adresse_fin FROM securite.plage_adresse_autorisee WHERE actif = 1`);
  return r.recordset.map((p) => ({ debut: p.adresse_debut, fin: p.adresse_fin }));
}

export async function utilisateurParLogin(pool: Pool, login: string): Promise<UtilisateurConnexion | null> {
  const r = await pool.request().input('login', sql.NVarChar(128), login).query(`
    SELECT id, login, empreinte_mot_de_passe, doit_changer_mot_de_passe, duree_verrouillage,
           actif, date_debut_validite, date_fin_validite
    FROM securite.utilisateur WHERE login = @login`);
  const u = r.recordset[0];
  return u ? versUtilisateur(u) : null;
}

export async function utilisateurParId(pool: Pool, id: number): Promise<UtilisateurConnexion | null> {
  const r = await pool.request().input('id', sql.BigInt, id).query(`
    SELECT id, login, empreinte_mot_de_passe, doit_changer_mot_de_passe, duree_verrouillage,
           actif, date_debut_validite, date_fin_validite
    FROM securite.utilisateur WHERE id = @id`);
  const u = r.recordset[0];
  return u ? versUtilisateur(u) : null;
}

function versUtilisateur(u: Record<string, unknown>): UtilisateurConnexion {
  return {
    id: Number(u.id),
    login: String(u.login),
    empreinte: (u.empreinte_mot_de_passe as string | null) ?? null,
    doitChanger: Boolean(u.doit_changer_mot_de_passe),
    dureeVerrouillage: (u.duree_verrouillage as number | null) ?? null,
    actif: Boolean(u.actif),
    dateDebutValidite: (u.date_debut_validite as Date | null) ?? null,
    dateFinValidite: (u.date_fin_validite as Date | null) ?? null,
  };
}

export function estDansValidite(u: UtilisateurConnexion, maintenant: Date): boolean {
  const jour = maintenant.toISOString().slice(0, 10);
  if (u.dateDebutValidite && u.dateDebutValidite.toISOString().slice(0, 10) > jour) return false;
  if (u.dateFinValidite && u.dateFinValidite.toISOString().slice(0, 10) < jour) return false;
  return u.actif;
}

/** Échecs consécutifs depuis le dernier succès ou le dernier changement de mot de passe. */
export async function echecsRecents(pool: Pool, idUtilisateur: number): Promise<Date[]> {
  const r = await pool.request().input('id', sql.BigInt, idUtilisateur).query(`
    DECLARE @depuis DATETIME2(3) = (
      SELECT MAX(d) FROM (
        SELECT MAX(date_connexion) AS d FROM securite.connexion WHERE id_utilisateur = @id AND resultat = N'SUCCES'
        UNION ALL
        SELECT MAX(cree_le) FROM securite.historique_mot_de_passe WHERE id_utilisateur = @id) x);
    SELECT date_connexion FROM securite.connexion
    WHERE id_utilisateur = @id AND resultat = N'ECHEC_MOT_DE_PASSE'
      AND (@depuis IS NULL OR date_connexion > @depuis)`);
  return r.recordset.map((c) => c.date_connexion as Date);
}

export async function dernierChangementMotDePasse(pool: Pool, idUtilisateur: number): Promise<Date | null> {
  const r = await pool.request().input('id', sql.BigInt, idUtilisateur).query(`
    SELECT MAX(cree_le) AS d FROM securite.historique_mot_de_passe WHERE id_utilisateur = @id`);
  return (r.recordset[0]?.d as Date | null) ?? null;
}

export async function empreintesRecentes(pool: Pool, idUtilisateur: number, nombre: number): Promise<string[]> {
  if (nombre <= 0) return [];
  const r = await pool.request().input('id', sql.BigInt, idUtilisateur).input('n', sql.Int, nombre).query(`
    SELECT TOP (@n) empreinte FROM securite.historique_mot_de_passe
    WHERE id_utilisateur = @id ORDER BY cree_le DESC, id DESC`);
  return r.recordset.map((h) => h.empreinte as string);
}

export async function enregistrerConnexion(
  pool: Pool,
  idUtilisateur: number | null,
  adresseIp: string,
  resultat: ResultatConnexion,
): Promise<number> {
  const r = await pool
    .request()
    .input('id', sql.BigInt, idUtilisateur)
    .input('ip', sql.NVarChar(45), adresseIp.slice(0, 45))
    .input('resultat', sql.NVarChar(32), resultat).query(`
      INSERT INTO securite.connexion (id_utilisateur, date_connexion, adresse_ip, resultat)
      OUTPUT inserted.id VALUES (@id, SYSUTCDATETIME(), @ip, @resultat)`);
  return Number(r.recordset[0]!.id);
}

export async function sessionOuverte(pool: Pool, idConnexion: number, idUtilisateur: number): Promise<boolean> {
  const r = await pool.request().input('c', sql.BigInt, idConnexion).input('u', sql.BigInt, idUtilisateur).query(`
    SELECT 1 AS ok FROM securite.connexion
    WHERE id = @c AND id_utilisateur = @u AND resultat = N'SUCCES' AND date_deconnexion IS NULL`);
  return r.recordset.length === 1;
}

export async function fermerSession(pool: Pool, idConnexion: number): Promise<void> {
  await pool.request().input('c', sql.BigInt, idConnexion).query(`
    UPDATE securite.connexion SET date_deconnexion = SYSUTCDATETIME()
    WHERE id = @c AND date_deconnexion IS NULL`);
}

export interface EvenementAudit {
  idUtilisateur: number | null;
  action: string;
  entite?: string;
  idEntite?: number;
  /** Séance de bourse (tenue.seance). Par défaut, la séance ouverte au moment de l'événement. */
  idSeance?: number;
  /** Ligne de securite.connexion de la session ; versée dans le détail. */
  idConnexion?: number;
  detail?: Record<string, unknown>;
}

/** Inscrit l'événement au journal et renvoie son identifiant. */
export async function auditer(executant: Executant, e: EvenementAudit): Promise<number> {
  const detail = e.idConnexion === undefined ? e.detail : { ...e.detail, connexion: e.idConnexion };
  const r = await requete(executant)
    .input('u', sql.BigInt, e.idUtilisateur)
    .input('action', sql.NVarChar(64), e.action)
    .input('entite', sql.NVarChar(128), e.entite ?? null)
    .input('idEntite', sql.BigInt, e.idEntite ?? null)
    .input('seance', sql.BigInt, e.idSeance ?? null)
    .input('detail', sql.NVarChar(sql.MAX), detail ? JSON.stringify(detail) : null).query(`
      INSERT INTO securite.evenement_audit (survenu_le, id_utilisateur, action, entite, id_entite, id_seance, detail)
      OUTPUT inserted.id
      VALUES (SYSUTCDATETIME(), @u, @action, @entite, @idEntite,
              COALESCE(@seance, (SELECT id FROM tenue.seance WHERE statut = N'OUVERTE')), @detail)`);
  return Number(r.recordset[0]!.id);
}

export type Valeur = string | number | boolean | null;

/**
 * Valeurs avant et après de chaque colonne modifiée d'une ligne (EXD-034), rattachées à l'événement d'audit.
 * Les colonnes inchangées ne sont pas inscrites.
 */
export async function historiser(
  tx: sql.Transaction,
  idEvenement: number,
  table: string,
  idLigne: number,
  avant: Record<string, Valeur>,
  apres: Record<string, Valeur>,
): Promise<string[]> {
  const texte = (v: Valeur | undefined) => (v === null || v === undefined ? null : String(v));
  const colonnes = Object.keys(apres).filter((c) => texte(avant[c]) !== texte(apres[c]));
  for (const colonne of colonnes) {
    await requete(tx)
      .input('e', sql.BigInt, idEvenement)
      .input('t', sql.NVarChar(128), table)
      .input('l', sql.BigInt, idLigne)
      .input('c', sql.NVarChar(128), colonne)
      .input('av', sql.NVarChar(sql.MAX), texte(avant[colonne]))
      .input('ap', sql.NVarChar(sql.MAX), texte(apres[colonne])).query(`
        INSERT INTO securite.historique_modification (id_evenement_audit, table_cible, id_ligne, colonne, valeur_avant, valeur_apres)
        VALUES (@e, @t, @l, @c, @av, @ap)`);
  }
  return colonnes;
}

/** Remplace le mot de passe et l'inscrit dans l'historique, dans une même transaction. */
export async function definirMotDePasse(
  pool: Pool,
  idUtilisateur: number,
  empreinte: string,
  doitChanger: boolean,
  auteur: string,
  audit: EvenementAudit,
): Promise<void> {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx)
      .input('id', sql.BigInt, idUtilisateur)
      .input('e', sql.NVarChar(255), empreinte)
      .input('dc', sql.Bit, doitChanger)
      .input('auteur', sql.NVarChar(128), auteur).query(`
        UPDATE securite.utilisateur
        SET empreinte_mot_de_passe = @e, doit_changer_mot_de_passe = @dc,
            modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id = @id;
        INSERT INTO securite.historique_mot_de_passe (id_utilisateur, empreinte) VALUES (@id, @e);`);
    await auditer(tx, audit);
    await tx.commit();
  } catch (erreur) {
    await tx.rollback();
    throw erreur;
  }
}

export interface Droits {
  profils: string[];
  fonctionnalites: string[];
}

export async function droitsUtilisateur(pool: Pool, idUtilisateur: number): Promise<Droits> {
  const r = await pool.request().input('id', sql.BigInt, idUtilisateur).query(`
    DECLARE @jour DATE = CAST(SYSUTCDATETIME() AS DATE);
    SELECT DISTINCT p.code AS profil, f.code AS fonctionnalite
    FROM securite.utilisateur_profil up
    JOIN securite.profil p ON p.id = up.id_profil
    LEFT JOIN securite.profil_fonctionnalite pf ON pf.id_profil = p.id AND pf.autorise = 1
    LEFT JOIN securite.fonctionnalite f ON f.id = pf.id_fonctionnalite
    WHERE up.id_utilisateur = @id AND up.date_debut <= @jour AND (up.date_fin IS NULL OR up.date_fin >= @jour)`);
  const profils = new Set<string>();
  const fonctionnalites = new Set<string>();
  for (const ligne of r.recordset) {
    profils.add(ligne.profil);
    if (ligne.fonctionnalite) fonctionnalites.add(ligne.fonctionnalite);
  }
  return { profils: [...profils].sort(), fonctionnalites: [...fonctionnalites].sort() };
}
