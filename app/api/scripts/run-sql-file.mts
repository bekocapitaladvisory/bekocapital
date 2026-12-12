import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chargerConfig } from '../src/config.js';
import { ouvrirPool, requete } from '../src/db.js';

const fichier = process.argv[2];
if (!fichier) throw new Error('Usage: npx tsx scripts/run-sql-file.mts <path.sql>');
const sql = readFileSync(fichier, 'utf8');
const batches = sql.split(/^\s*GO\s*$/gim).map((b) => b.trim()).filter((b) => b && !b.startsWith('--') && b !== 'USE Beko;');
const pool = await ouvrirPool(chargerConfig());
for (const b of batches) await requete(pool).batch(b);
await pool.close();
console.log('OK', fichier);