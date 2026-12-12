import { chargerConfig } from '../../src/config.js';
import { ouvrirPool, requete, sql, type Pool } from '../../src/db.js';

/**
 * Essais sur la base Beko locale. Chaque essai travaille dans une transaction annulée à la fin :
 * la base reste telle que la reprise l'a laissée. Sans .env ou sans base, les essais sont sautés.
 */
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url));
} catch {
  // Pas de .env : les essais d'intégration sont sautés.
}

export const baseDisponible = Boolean(process.env.DB_PASSWORD);

let pool: Pool | undefined;

export async function poolEssai(): Promise<Pool> {
  pool ??= await ouvrirPool(chargerConfig({ ...process.env, NODE_ENV: 'test', JWT_SECRET: 'x'.repeat(32) }));
  return pool;
}

export async function fermerPool() {
  await pool?.close();
  pool = undefined;
}

export async function dansTransactionAnnulee(travail: (tx: sql.Transaction) => Promise<void>) {
  const tx = new sql.Transaction(await poolEssai());
  await tx.begin();
  try {
    await travail(tx);
  } catch (e) {
    // Une requête encore en vol empêche l'annulation : l'erreur d'origine prime.
    await tx.rollback().catch(() => undefined);
    throw e;
  }
  await tx.rollback();
}

/** Un utilisateur qui détient le rôle demandé aujourd'hui ; seul son identifiant sert. */
export async function utilisateurAvecRole(tx: sql.Transaction, profil: string): Promise<number> {
  const r = await requete(tx).input('p', sql.NVarChar(32), profil).query(`
    SELECT TOP (1) up.id_utilisateur AS id FROM securite.utilisateur_profil up
    JOIN securite.profil p ON p.id = up.id_profil
    WHERE p.code = @p AND up.date_debut <= CAST(SYSUTCDATETIME() AS DATE)
      AND (up.date_fin IS NULL OR up.date_fin >= CAST(SYSUTCDATETIME() AS DATE))`);
  if (!r.recordset.length) throw new Error(`Aucun utilisateur avec le rôle ${profil}`);
  return Number(r.recordset[0]!.id);
}
