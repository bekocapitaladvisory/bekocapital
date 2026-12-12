/** Print shell-safe exports for vars codegen needs (do not `source` full .env — selectors break bash). */
import { config } from 'dotenv';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
config({ path: join(dir, '.env') });

const shellQuote = (s) => `'${String(s).replace(/'/g, `'\"'\"'`)}'`;

const vars = {
  BASE_URL: process.env.BASE_URL || 'http://192.168.1.97:3050',
  LOGIN_PATH: process.env.LOGIN_PATH || '/#/access/signin',
  STORAGE_STATE: process.env.STORAGE_STATE || '../output/playwright-auth.json',
};

for (const [k, v] of Object.entries(vars)) {
  console.log(`export ${k}=${shellQuote(v)}`);
}
