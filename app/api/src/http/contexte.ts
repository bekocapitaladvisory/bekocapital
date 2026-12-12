import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import type { Pool } from '../db.js';
import type { Session } from './session.js';

/** Ce dont un module de routes a besoin ; chaque module exporte une fonction (ctx: Contexte) => void. */
export interface Contexte extends Session {
  app: FastifyInstance;
  pool: Pool;
  config: Config;
}
