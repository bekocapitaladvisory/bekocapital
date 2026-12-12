import sql from 'mssql';
import type { Config } from './config.js';

export type Pool = sql.ConnectionPool;
/** Pool ou transaction : de quoi lancer une requête. */
export type Executant = sql.ConnectionPool | sql.Transaction;

export async function ouvrirPool(config: Config): Promise<Pool> {
  const pool = new sql.ConnectionPool({
    server: config.DB_SERVER,
    port: config.DB_PORT,
    database: config.DB_NAME,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    options: {
      encrypt: true,
      trustServerCertificate: config.DB_TRUST_SERVER_CERTIFICATE,
    },
    pool: { max: 10, min: 0, idleTimeoutMillis: 30_000 },
  });
  return pool.connect();
}

export const requete = (executant: Executant) => new sql.Request(executant as sql.ConnectionPool);

export async function enTransaction<T>(pool: Pool, travail: (tx: sql.Transaction) => Promise<T>): Promise<T> {
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const resultat = await travail(tx);
    await tx.commit();
    return resultat;
  } catch (erreur) {
    await tx.rollback();
    throw erreur;
  }
}

export { sql };
