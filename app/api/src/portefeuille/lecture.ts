import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';

export type Ligne = Record<string, unknown>;
type Preparer = (r: sql.Request) => sql.Request;

export const decouper = <T>(lignes: T[]) => ({ lignes: lignes.slice(0, TAILLE_PAGE), suivante: lignes.length > TAILLE_PAGE });

export const jour = (colonne: string, alias: string) => `CONVERT(CHAR(10), ${colonne}, 23) AS ${alias}`;

/** Plusieurs lectures aux mêmes paramètres, l'une après l'autre : une transaction n'en accepte qu'une à la fois. */
export async function lireTout<K extends string>(ex: Executant, preparer: Preparer, lectures: Record<K, string>) {
  const lignes = {} as Record<K, Ligne[]>;
  for (const nom of Object.keys(lectures) as K[]) {
    lignes[nom] = (await preparer(requete(ex)).query(lectures[nom])).recordset;
  }
  return lignes;
}

/**
 * Modifications tracées (securite.historique_modification) des lignes désignées par `cibles`, une requête qui
 * rend des couples (table_cible, id_ligne).
 */
export async function historique(ex: Executant, page: number, preparer: Preparer, cibles: string) {
  const r = await preparer(requete(ex))
    .input('saut', sql.Int, (page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      WITH cibles (table_cible, id_ligne) AS (${cibles})
      SELECT CAST(h.id AS INT) AS id, e.survenu_le AS survenuLe, u.login, e.action, h.table_cible AS tableCible,
             CAST(h.id_ligne AS INT) AS idLigne, h.colonne, h.valeur_avant AS avant, h.valeur_apres AS apres,
             CAST(CASE WHEN e.legacy_id_atlantis IS NULL THEN 0 ELSE 1 END AS BIT) AS atlantis
      FROM securite.historique_modification h
      JOIN cibles c ON c.table_cible = h.table_cible AND c.id_ligne = h.id_ligne
      JOIN securite.evenement_audit e ON e.id = h.id_evenement_audit
      LEFT JOIN securite.utilisateur u ON u.id = e.id_utilisateur
      ORDER BY e.survenu_le DESC, h.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset);
}
