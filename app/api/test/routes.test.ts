import { readFileSync } from 'node:fs';
import Fastify, { type RouteOptions } from 'fastify';
import { describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import type { Pool } from '../src/db.js';
import { creerSession, type Garde } from '../src/http/session.js';
import { enregistrerRoutes } from '../src/routes/index.js';

const PUBLIQUES = ['GET /api/sante', 'GET /api/editions/logo', 'GET /api/auth/accueil', 'POST /api/auth/connexion', 'POST /api/auth/deconnexion'];

/** Routes déclarées, avec les droits exigés par leur garde ; rien n'est exécuté, la base n'est pas sollicitée. */
function tableDesRoutes() {
  const app = Fastify();
  const routes: { cle: string; garde: Garde | null }[] = [];
  app.addHook('onRoute', (r: RouteOptions) => {
    const garde = [r.preHandler ?? []].flat().find((h): h is Garde => Array.isArray((h as Partial<Garde>).droits)) ?? null;
    for (const methode of [r.method].flat()) if (methode !== 'HEAD') routes.push({ cle: `${methode} ${r.url}`, garde });
  });
  const config = { NODE_ENV: 'test', SESSION_MINUTES: 30, DOCUMENTS_RACINE: '.', DOCUMENTS_TAILLE_MAX_MO: 10 } as Config;
  const pool = {} as Pool;
  enregistrerRoutes({ app, pool, config, ...creerSession(config, pool) });
  return routes;
}

/** Codes de droits créés par le script des données techniques. */
function droitsDeclares() {
  const sql = readFileSync(new URL('../../../migration/ddl/v2/90_donnees_techniques.sql', import.meta.url), 'utf8');
  return new Set([...sql.matchAll(/\(N'([A-Z_]+(?:\.[A-Z_]+)+)'/g)].map((m) => m[1]!));
}

describe('table des routes', () => {
  const routes = tableDesRoutes();

  it('chaque route non publique vérifie la session', () => {
    expect(routes.filter((r) => !r.garde).map((r) => r.cle).sort()).toEqual([...PUBLIQUES].sort());
  });

  it('chaque droit exigé existe dans 90_donnees_techniques.sql', () => {
    const declares = droitsDeclares();
    const inconnus = routes.flatMap((r) => (r.garde?.droits ?? []).filter((d) => !declares.has(d)).map((d) => `${r.cle} : ${d}`));
    expect(inconnus).toEqual([]);
  });

  it('pas de route déclarée deux fois', () => {
    const cles = routes.map((r) => r.cle);
    expect(cles.length).toBe(new Set(cles).size);
  });
});
