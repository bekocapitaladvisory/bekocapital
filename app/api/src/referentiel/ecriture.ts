import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { dateSql } from '../noyau/calendrier.js';
import { auditer, historiser, type Valeur } from '../securite/depot.js';

/** Champ de l'API → colonne SQL. Les tables et colonnes sont des constantes du code, jamais une saisie. */
export type Correspondance = Record<string, string>;
export type Colonnes = Record<string, Valeur>;

const typeSql = (v: Valeur) => (typeof v === 'boolean' ? sql.Bit : typeof v === 'number' ? sql.Decimal(22, 6) : sql.NVarChar(sql.MAX));

/** Valeur lue en base, ramenée à la forme de la saisie : date au format AAAA-MM-JJ, décimal en nombre. */
export const normaliser = (v: unknown): Valeur => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return dateSql(v);
  if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') return v;
  return String(v);
};

export const versColonnes = (saisie: Record<string, unknown>, c: Correspondance): Colonnes =>
  Object.fromEntries(Object.entries(c).filter(([champ]) => champ in saisie).map(([champ, col]) => [col, normaliser(saisie[champ])]));

export const depuisLigne = (ligne: Record<string, unknown>, c: Correspondance) =>
  Object.fromEntries(Object.entries(c).map(([champ, col]) => [champ, normaliser(ligne[col])]));

function avecValeurs(rq: sql.Request, valeurs: Colonnes) {
  Object.values(valeurs).forEach((v, i) => rq.input(`v${i}`, typeSql(v), v));
  return rq;
}

export async function inserer(tx: sql.Transaction, table: string, valeurs: Colonnes, auteur: Auteur, avecId = true): Promise<number> {
  const cols = Object.keys(valeurs);
  const r = await avecValeurs(requete(tx), valeurs).input('auteur', sql.NVarChar(128), auteur.login).query(`
    INSERT INTO ${table} (${cols.join(', ')}, cree_par)
    ${avecId ? 'OUTPUT inserted.id' : ''}
    VALUES (${cols.map((_, i) => `@v${i}`).join(', ')}, @auteur)`);
  return avecId ? Number(r.recordset[0]!.id) : 0;
}

/** Lit la ligne verrouillée, met à jour les colonnes changées ; rend les colonnes changées et les valeurs avant. */
export async function mettreAJour(tx: sql.Transaction, table: string, cle: string, id: number, valeurs: Colonnes, auteur: Auteur) {
  const cols = Object.keys(valeurs);
  const r = await requete(tx).input('id', sql.BigInt, id).query(`SELECT ${cols.join(', ')} FROM ${table} WITH (UPDLOCK, HOLDLOCK) WHERE ${cle} = @id`);
  if (!r.recordset.length) return null;
  const avant = Object.fromEntries(cols.map((c) => [c, normaliser(r.recordset[0]![c])]));
  const texte = (v: Valeur) => (v === null ? null : typeof v === 'number' ? String(Number(v)) : String(v));
  const changees = cols.filter((c) => texte(avant[c]!) !== texte(valeurs[c]!));
  if (changees.length) {
    const apres = Object.fromEntries(changees.map((c) => [c, valeurs[c]!]));
    await avecValeurs(requete(tx), apres).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE ${table}
      SET ${changees.map((c, i) => `${c} = @v${i}`).join(', ')}, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE ${cle} = @id`);
  }
  return { avant, changees };
}

/** Une modification : un événement d'audit et l'historique avant/après de chaque table touchée. */
export async function tracerModification(
  tx: sql.Transaction,
  auteur: Auteur,
  action: string,
  entite: string,
  idEntite: number,
  lignes: { table: string; id: number; avant: Colonnes; apres: Colonnes; changees: string[] }[],
  detail: Record<string, unknown> = {},
) {
  const touchees = lignes.filter((l) => l.changees.length);
  if (!touchees.length) return false;
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action, entite, idEntite, idConnexion: auteur.idConnexion,
    detail: { ...detail, colonnes: touchees.flatMap((l) => l.changees) },
  });
  for (const l of touchees) {
    const garder = (o: Colonnes) => Object.fromEntries(l.changees.map((c) => [c, o[c] ?? null]));
    await historiser(tx, idEv, l.table, l.id, garder(l.avant), garder(l.apres));
  }
  return true;
}

/** Code d'une liste administrable (EXF-294) : doit exister dans son domaine. Une valeur désactivée reste lisible. */
export async function verifierListe(ex: Executant, domaine: string, code: string | null | undefined, champ: string) {
  if (!code) return;
  const r = await requete(ex).input('d', sql.NVarChar(64), domaine).input('c', sql.NVarChar(64), code)
    .query(`SELECT 1 AS ok FROM referentiel.liste_valeur WHERE code_domaine = @d AND code = @c`);
  if (!r.recordset.length) throw new ErreurMetier(400, 'VALEUR_INCONNUE', `${champ} : « ${code} » n’existe pas dans la liste.`);
}
