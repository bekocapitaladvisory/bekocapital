import { z } from 'zod';
import * as validation from '../administration/validation.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, parId } from '../http/schemas.js';
import { jourDe } from '../noyau/calendrier.js';

// Règles de validation (RGM-003, ARB-08) : seuils de montant et rôles des valideurs.
export function routesValidation({ app, pool, exiger, auteur }: Contexte) {
  app.get('/api/validation/types-operation', { preHandler: exiger('ADMIN.VALIDATION.CONSULTER') }, async () =>
    validation.typesOperationValidables(pool));

  app.get('/api/validation/politiques', { preHandler: exiger('ADMIN.VALIDATION.CONSULTER') }, async (requete) => {
    const { historique } = z.object({ historique: z.enum(['0', '1']).default('0') }).parse(requete.query);
    return validation.listerPolitiques(pool, jourDe(new Date()), historique === '1');
  });

  app.post('/api/validation/politiques', { preHandler: exiger('ADMIN.VALIDATION.GERER') }, async (requete, reponse) => {
    const aujourdhui = jourDe(new Date());
    const corps = z
      .object({
        codeTypeOperation: z.string().trim().min(1).max(64),
        montantSeuil: z.number().min(0).max(1e13),
        nombreNiveaux: z.number().int(),
        codeProfilRequis: z.string().trim().min(1).max(32).nullish().transform((v) => v ?? null),
        dateDebut: dateIso.optional(),
      })
      .parse(requete.body);
    const cree = await enTransaction(pool, (tx) =>
      validation.creerPolitique(tx, auteur(requete), { ...corps, dateDebut: corps.dateDebut ?? aujourdhui }, aujourdhui));
    return reponse.status(201).send(cree);
  });

  app.post('/api/validation/politiques/:id/cloture', { preHandler: exiger('ADMIN.VALIDATION.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => validation.cloturerPolitique(tx, auteur(requete), id, jourDe(new Date())));
  });
}
