import { z } from 'zod';
import * as marches from '../referentiel/marches.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { optionnel, parId } from '../http/schemas.js';

// Marchés boursiers (EXF-291, EXF-296) : référentiel administrable, choisi sur chaque instrument financier.
const saisieMarche = z.object({
  code: z.string().trim().min(1).max(32).regex(/^[A-Z0-9_-]+$/, 'Majuscules, chiffres, tiret ou souligné'),
  libelle: z.string().trim().min(1).max(255),
  zone: optionnel(64),
  codeDevise: z.string().trim().length(3).toUpperCase(),
  idCalendrier: z.number().int().positive().nullish().transform((v) => v ?? null),
});

export function routesMarches({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger(['ADMIN.REFERENTIELS.CONSULTER', 'REFERENTIEL.TITRES.CONSULTER']);
  const gerer = exiger('REFERENTIEL.MARCHES.GERER');

  app.get('/api/marches', { preHandler: consulter }, async () => marches.listerMarches(pool));
  app.get('/api/marches/options', { preHandler: consulter }, async () => marches.optionsMarche(pool));

  app.post('/api/marches', { preHandler: gerer }, async (requete, reponse) => {
    const corps = saisieMarche.parse(requete.body);
    return reponse.status(201).send(await enTransaction(pool, (tx) => marches.creerMarche(tx, auteur(requete), corps)));
  });

  app.put('/api/marches/:id', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisieMarche.extend({ actif: z.boolean() }).parse(requete.body);
    await enTransaction(pool, (tx) => marches.modifierMarche(tx, auteur(requete), id, corps));
    return { ok: true };
  });
}
