import { z } from 'zod';
import * as agences from '../administration/agences.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { optionnel, parId } from '../http/schemas.js';

// Agences (EXF-294, EXF-300) : référentiel administrable, entre dans la composition du numéro de compte.
const saisieAgence = z.object({
  code: z.string().trim().min(1).max(32).regex(/^[A-Z0-9_-]+$/, 'Majuscules, chiffres, tiret ou souligné'),
  libelle: z.string().trim().min(1).max(255),
  prefixe: optionnel(16),
  suffixe: optionnel(16),
  longueur: z.number().int().min(1).max(32).nullish().transform((v) => v ?? null),
  adresse: optionnel(512),
});

export function routesAgences({ app, pool, exiger, auteur }: Contexte) {
  app.get('/api/agences', { preHandler: exiger(['ADMIN.UTILISATEURS.CONSULTER', 'ADMIN.REFERENTIELS.CONSULTER']) }, async () =>
    agences.listerAgences(pool));

  app.post('/api/agences', { preHandler: exiger('ADMIN.REFERENTIELS.GERER') }, async (requete, reponse) => {
    const corps = saisieAgence.parse(requete.body);
    return reponse.status(201).send(await enTransaction(pool, (tx) => agences.creerAgence(tx, auteur(requete), corps)));
  });

  app.put('/api/agences/:id', { preHandler: exiger('ADMIN.REFERENTIELS.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisieAgence.extend({ actif: z.boolean() }).parse(requete.body);
    await enTransaction(pool, (tx) => agences.modifierAgence(tx, auteur(requete), id, corps));
    return { ok: true };
  });
}
