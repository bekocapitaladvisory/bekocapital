import { z } from 'zod';
import * as supervision from '../administration/supervision.js';
import type { Contexte } from '../http/contexte.js';
import { page, parId } from '../http/schemas.js';

// Supervision (EXF-300, RGM-016) : imports de fichiers, exécutions des traitements, flux planifiés.
export function routesSupervision({ app, pool, exiger }: Contexte) {
  const droit = exiger('ADMIN.SUPERVISION.CONSULTER');

  app.get('/api/supervision/imports', { preHandler: droit }, async (requete) => {
    const f = z
      .object({ page, statut: z.string().trim().max(32).optional(), format: z.string().trim().max(64).optional() })
      .parse(requete.query);
    return supervision.listerImports(pool, f);
  });

  app.get('/api/supervision/imports/statuts', { preHandler: droit }, async () => supervision.statutsImport(pool));

  app.get('/api/supervision/imports/:id', { preHandler: droit }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return supervision.detailImport(pool, id);
  });

  app.get('/api/supervision/traitements', { preHandler: droit }, async (requete) => {
    const { page: numeroPage } = z.object({ page }).parse(requete.query);
    return supervision.listerTraitements(pool, numeroPage);
  });

  app.get('/api/supervision/flux', { preHandler: droit }, async () => supervision.listerFluxPlanifies(pool));
}
