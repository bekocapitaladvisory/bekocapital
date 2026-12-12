import { resolve } from 'node:path';
import { construireApp } from './app.js';
import { chargerConfig } from './config.js';
import { ouvrirPool } from './db.js';
import { planifier as planifierMailing } from './reporting/mailing.js';
import { creerTransport } from './reporting/transport.js';
import { planifier as planifierAlertesEcheance } from './tenue/alertesEcheance.js';

const config = chargerConfig();
const pool = await ouvrirPool(config);
const app = await construireApp(config, pool);

if (config.CONTROLE_PLAGES_ADRESSES === 'inactif') {
  app.log.warn('Contrôle des plages d’adresses désactivé (développement uniquement).');
}

const taches: (() => void)[] = [];

const arreter = async () => {
  for (const t of taches) t();
  await app.close();
  await pool.close();
  process.exit(0);
};
process.on('SIGINT', arreter);
process.on('SIGTERM', arreter);

await app.listen({ port: config.PORT, host: '127.0.0.1' });

if (config.ALERTES_ECHEANCE === 'actif') taches.push(planifierAlertesEcheance(pool, app.log));
if (config.MAILING === 'actif') {
  const depot = { racine: resolve(process.cwd(), config.DOCUMENTS_RACINE), tailleMax: config.DOCUMENTS_TAILLE_MAX_MO * 1_048_576 };
  taches.push(planifierMailing(pool, creerTransport(config), depot, app.log));
  if (config.MAIL_TRANSPORT === 'fichier') app.log.warn(`Mailing : aucun courriel ne part, ils sont écrits dans ${config.MAIL_DOSSIER}.`);
}
