import { z } from 'zod';
import * as securite from '../administration/securiteAcces.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { parId } from '../http/schemas.js';

const { BORNES } = securite;
const borne = ([min, max]: readonly [number, number]) => z.number().int().min(min).max(max);

const schemaPolitique = z.object({
  libelle: z.string().trim().min(1).max(255),
  longueurMin: borne(BORNES.longueur),
  complexite: z.enum(securite.COMPLEXITES),
  dureeVieJours: borne(BORNES.dureeVie).nullable(),
  tentativesAvantVerrouillage: borne(BORNES.tentatives).nullable(),
  historique: borne(BORNES.historique).nullable(),
});

const schemaPlage = z.object({
  debut: z.string().trim().min(7).max(45),
  fin: z.string().trim().min(7).max(45),
  actif: z.boolean(),
});

// Sécurité des accès (EXF-300, EXT-010) : stratégie de mot de passe et plages d'adresses autorisées.
export function routesSecuriteAcces({ app, pool, config, exiger, auteur }: Contexte) {
  app.get('/api/securite-acces', { preHandler: exiger('ADMIN.SECURITE.CONSULTER') }, async (requete) =>
    securite.lireSecurite(pool, config, requete.ip));

  app.post('/api/securite-acces/politiques', { preHandler: exiger('ADMIN.SECURITE.GERER') }, async (requete, reponse) => {
    const corps = schemaPolitique.parse(requete.body);
    const id = await enTransaction(pool, (tx) => securite.creerPolitique(tx, auteur(requete), corps));
    return reponse.status(201).send({ id });
  });

  app.put('/api/securite-acces/politiques/:id', { preHandler: exiger('ADMIN.SECURITE.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = schemaPolitique.parse(requete.body);
    await enTransaction(pool, (tx) => securite.modifierPolitique(tx, auteur(requete), id, corps));
    return { ok: true };
  });

  app.post('/api/securite-acces/politiques/:id/activation', { preHandler: exiger('ADMIN.SECURITE.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { forcerChangement } = z.object({ forcerChangement: z.boolean() }).parse(requete.body);
    return enTransaction(pool, (tx) => securite.activerPolitique(tx, auteur(requete), id, forcerChangement));
  });

  app.post('/api/securite-acces/plages', { preHandler: exiger('ADMIN.SECURITE.GERER') }, async (requete, reponse) => {
    const corps = schemaPlage.parse(requete.body);
    const id = await enTransaction(pool, (tx) => securite.creerPlage(tx, config, auteur(requete), requete.ip, corps));
    return reponse.status(201).send({ id });
  });

  app.put('/api/securite-acces/plages/:id', { preHandler: exiger('ADMIN.SECURITE.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = schemaPlage.parse(requete.body);
    await enTransaction(pool, (tx) => securite.modifierPlage(tx, config, auteur(requete), requete.ip, id, corps));
    return { ok: true };
  });
}
