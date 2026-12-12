import { requete, sql, type Executant } from '../db.js';
import { dateSql } from '../noyau/calendrier.js';

export const TAILLE_PAGE = 50;

export interface FiltreJournal {
  du?: string;
  au?: string;
  login?: string;
  action?: string;
  entite?: string;
  page: number;
}

export interface FiltreConnexions {
  du?: string;
  au?: string;
  login?: string;
  resultat?: string;
  page: number;
}

/** Une ligne de plus que la page indique s'il y a une page suivante, sans compter toute la table. */
const decouper = <T>(lignes: T[]) => ({ lignes: lignes.slice(0, TAILLE_PAGE), suivante: lignes.length > TAILLE_PAGE });

export async function listerEvenements(ex: Executant, f: FiltreJournal) {
  const r = await requete(ex)
    .input('du', sql.Date, f.du ?? null)
    .input('au', sql.Date, f.au ?? null)
    .input('login', sql.NVarChar(128), f.login ?? null)
    .input('action', sql.NVarChar(64), f.action ?? null)
    .input('entite', sql.NVarChar(128), f.entite ?? null)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT e.id, e.survenu_le AS survenuLe, u.login, e.action, e.entite, e.id_entite AS idEntite,
             s.date_seance AS dateSeance, e.detail, CASE WHEN e.legacy_id_atlantis IS NULL THEN 0 ELSE 1 END AS atlantis
      FROM securite.evenement_audit e
      LEFT JOIN securite.utilisateur u ON u.id = e.id_utilisateur
      LEFT JOIN tenue.seance s ON s.id = e.id_seance
      WHERE (@du IS NULL OR e.survenu_le >= @du)
        AND (@au IS NULL OR e.survenu_le < DATEADD(DAY, 1, CAST(@au AS DATETIME2(3))))
        AND (@login IS NULL OR u.login = @login)
        AND (@action IS NULL OR e.action = @action)
        AND (@entite IS NULL OR e.entite = @entite)
      ORDER BY e.survenu_le DESC, e.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(
    r.recordset.map((e) => ({
      ...e,
      idEntite: e.idEntite === null ? null : Number(e.idEntite),
      dateSeance: e.dateSeance ? dateSql(e.dateSeance) : null,
      atlantis: Boolean(e.atlantis),
    })),
  );
}

export async function actionsJournal(ex: Executant): Promise<string[]> {
  const r = await requete(ex).query(`SELECT DISTINCT action FROM securite.evenement_audit ORDER BY action`);
  return r.recordset.map((a) => a.action as string);
}

export async function listerConnexions(ex: Executant, f: FiltreConnexions) {
  const r = await requete(ex)
    .input('du', sql.Date, f.du ?? null)
    .input('au', sql.Date, f.au ?? null)
    .input('login', sql.NVarChar(128), f.login ?? null)
    .input('resultat', sql.NVarChar(32), f.resultat ?? null)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT c.id, c.date_connexion AS dateConnexion, u.login, c.adresse_ip AS adresseIp, c.resultat,
             c.date_deconnexion AS dateDeconnexion
      FROM securite.connexion c
      LEFT JOIN securite.utilisateur u ON u.id = c.id_utilisateur
      WHERE (@du IS NULL OR c.date_connexion >= @du)
        AND (@au IS NULL OR c.date_connexion < DATEADD(DAY, 1, CAST(@au AS DATETIME2(3))))
        AND (@login IS NULL OR u.login = @login)
        AND (@resultat IS NULL OR c.resultat = @resultat)
      ORDER BY c.date_connexion DESC, c.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset);
}
