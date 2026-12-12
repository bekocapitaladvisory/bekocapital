import { z } from 'zod';
import * as droits from '../administration/droits.js';
import * as admin from '../administration/utilisateurs.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';

const parCode = z.object({ code: z.string().trim().min(1).max(32) });

export function routesDroits({ app, pool, exiger, auteur }: Contexte) {
  app.get('/api/profils', { preHandler: exiger('ADMIN.ROLES.CONSULTER') }, async () => admin.listerProfils(pool));

  app.get('/api/profils/:code/droits', { preHandler: exiger('ADMIN.ROLES.CONSULTER') }, async (requete) => {
    const { code } = parCode.parse(requete.params);
    return droits.droitsProfil(pool, code);
  });

  app.post('/api/profils/:code/droits', { preHandler: exiger('ADMIN.ROLES.GERER') }, async (requete) => {
    const { code } = parCode.parse(requete.params);
    const corps = z.object({ fonctionnalite: z.string().trim().min(1).max(128), autorise: z.boolean() }).parse(requete.body);
    await enTransaction(pool, (tx) => droits.modifierDroit(tx, auteur(requete), code, corps.fonctionnalite, corps.autorise));
    return { ok: true };
  });
}
