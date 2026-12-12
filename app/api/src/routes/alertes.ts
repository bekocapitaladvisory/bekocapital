import { z } from 'zod';
import * as alertes from '../administration/alertes.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { parId } from '../http/schemas.js';
import { jourDe } from '../noyau/calendrier.js';

// Paramétrage des alertes (EXF-300) : seuils client, catalogue ALR, scénarios LAB-FT.
export function routesAlertes({ app, pool, exiger, auteur }: Contexte) {
  app.get('/api/alertes/configuration', { preHandler: exiger('ADMIN.ALERTES.CONSULTER') }, async () => alertes.listerConfigurations(pool));

  app.put('/api/alertes/configuration/:id', { preHandler: exiger('ADMIN.ALERTES.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = z
      .object({
        valeur: z.number().min(0).nullable(),
        alerteClient: z.boolean(),
        actif: z.boolean(),
      })
      .parse(requete.body);
    await enTransaction(pool, (tx) => alertes.modifierConfiguration(tx, auteur(requete), id, corps));
    return { ok: true };
  });

  app.get('/api/alertes/catalogue', { preHandler: exiger('ADMIN.ALERTES.CONSULTER') }, async () =>
    alertes.listerReglesCatalogue(pool, jourDe(new Date())));

  app.post('/api/alertes/catalogue/:id/activation', { preHandler: exiger('ADMIN.ALERTES.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { actif } = z.object({ actif: z.boolean() }).parse(requete.body);
    await enTransaction(pool, (tx) => alertes.basculerRegleCatalogue(tx, auteur(requete), id, actif));
    return { ok: true };
  });

  app.get('/api/alertes/scenarios', { preHandler: exiger('ADMIN.ALERTES.CONSULTER') }, async () =>
    alertes.listerScenariosLabFt(pool, jourDe(new Date())));

  app.put('/api/alertes/scenarios/:id', { preHandler: exiger('ADMIN.ALERTES.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = z
      .object({
        montantSeuil: z.number().min(0).nullable(),
        periodeJours: z.number().int().min(1).nullable(),
        nombreOperations: z.number().int().min(1).nullable(),
        actif: z.boolean(),
      })
      .parse(requete.body);
    await enTransaction(pool, (tx) => alertes.modifierScenarioLabFt(tx, auteur(requete), id, corps));
    return { ok: true };
  });
}
