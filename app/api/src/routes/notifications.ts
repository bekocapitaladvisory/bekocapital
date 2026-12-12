import { z } from 'zod';
import type { Contexte } from '../http/contexte.js';
import { parId } from '../http/schemas.js';
import * as notifications from '../noyau/notifications.js';

/** Cloche de l'en-tête (EXF-310) : chacun ne lit et ne marque que ses propres notifications. */
export function routesNotifications({ app, pool, exiger }: Contexte) {
  const session = exiger();

  // Interrogé toutes les 30 secondes par l'écran : ne prolonge pas la session.
  app.get('/api/notifications/etat', { preHandler: exiger(undefined, { prolonger: false }) }, async (requete) => {
    const { apres } = z.object({ apres: z.coerce.number().int().min(0).optional() }).parse(requete.query);
    return notifications.etat(pool, requete.session!.uid, apres ?? null);
  });

  app.get('/api/notifications', { preHandler: session }, async (requete) => {
    const f = z.object({
      nonLues: z.enum(['0', '1']).default('0').transform((v) => v === '1'),
      avant: z.coerce.number().int().min(1).optional(),
    }).parse(requete.query);
    return notifications.lister(pool, requete.session!.uid, f);
  });

  app.post('/api/notifications/:id/lue', { preHandler: session }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    await notifications.marquerLue(pool, requete.session!.uid, id);
    return reponse.code(204).send();
  });

  app.post('/api/notifications/lues', { preHandler: session }, async (requete, reponse) => {
    await notifications.toutMarquerLu(pool, requete.session!.uid);
    return reponse.code(204).send();
  });
}
