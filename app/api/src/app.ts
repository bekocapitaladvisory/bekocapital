import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import Fastify from 'fastify';
import type { Config } from './config.js';
import type { Pool } from './db.js';
import { installerGestionErreurs } from './http/erreurs.js';
import { COOKIE, creerSession } from './http/session.js';
import { enregistrerRoutes } from './routes/index.js';

export async function construireApp(config: Config, pool: Pool) {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { redact: ['req.headers.cookie', 'req.body'] },
    bodyLimit: 1_000_000,
    trustProxy: config.PROXY_DE_CONFIANCE,
  });

  await app.register(cookie);
  await app.register(jwt, {
    secret: config.JWT_SECRET,
    cookie: { cookieName: COOKIE, signed: false },
    sign: { expiresIn: `${config.SESSION_MINUTES}m` },
  });

  installerGestionErreurs(app, pool);
  enregistrerRoutes({ app, pool, config, ...creerSession(config, pool) });

  return app;
}
