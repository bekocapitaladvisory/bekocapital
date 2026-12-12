import { z } from 'zod';
import * as journal from '../administration/journal.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, page, texte } from '../http/schemas.js';

// Journal d'audit et des connexions (EXN-023).
export function routesAudit({ app, pool, exiger }: Contexte) {
  app.get('/api/audit/evenements', { preHandler: exiger('ADMIN.AUDIT.CONSULTER') }, async (requete) => {
    const f = z
      .object({ du: dateIso.optional(), au: dateIso.optional(), login: texte(128), action: texte(64), entite: texte(128), page })
      .parse(requete.query);
    return journal.listerEvenements(pool, f);
  });

  app.get('/api/audit/actions', { preHandler: exiger('ADMIN.AUDIT.CONSULTER') }, async () => journal.actionsJournal(pool));

  app.get('/api/audit/connexions', { preHandler: exiger('ADMIN.AUDIT.CONSULTER') }, async (requete) => {
    const f = z.object({ du: dateIso.optional(), au: dateIso.optional(), login: texte(128), resultat: texte(32), page }).parse(requete.query);
    return journal.listerConnexions(pool, f);
  });
}
