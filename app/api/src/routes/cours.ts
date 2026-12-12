import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { identifiant } from '../http/schemas.js';
import * as cours from '../referentiel/cours.js';

const prix = z.number().nonnegative().max(1e12).nullish().transform((v) => v ?? null);
const pourcentage = z.number().nonnegative().max(1000).nullish().transform((v) => v ?? null);
const parSeance = z.object({ idSeance: identifiant });
const selection = z.object({ ids: z.array(identifiant).min(1).max(500) });

// Cotation (CDC §5.11.1) : saisie et validation des cours du jour, par séance.
export function routesCours({ app, pool, exiger, auteur }: Contexte) {
  app.get('/api/seances/:idSeance/cours', { preHandler: exiger('REFERENTIEL.COURS.CONSULTER') }, async (requete) => {
    const { idSeance } = parSeance.parse(requete.params);
    const q = z
      .object({ categorie: z.enum(['ACTION', 'OBLIGATION']).default('ACTION'), tous: z.enum(['0', '1']).default('0') })
      .parse(requete.query);
    return cours.listerCours(pool, idSeance, q.categorie, q.tous === '1');
  });

  app.put('/api/seances/:idSeance/cours', { preHandler: exiger('REFERENTIEL.COURS.SAISIR') }, async (requete) => {
    const { idSeance } = parSeance.parse(requete.params);
    const { lignes } = z
      .object({
        lignes: z
          .array(
            z.object({
              idTitre: identifiant,
              coursOuverture: prix,
              coursCloture: prix,
              coursCloturePourcentage: pourcentage,
              coursHaut: prix,
              coursBas: prix,
            }),
          )
          .min(1)
          .max(500),
      })
      .parse(requete.body);
    return enTransaction(pool, (tx) => cours.saisirCours(tx, auteur(requete), idSeance, lignes));
  });

  app.post('/api/seances/:idSeance/cours/validation', { preHandler: exiger('REFERENTIEL.COURS.VALIDER') }, async (requete) => {
    const { idSeance } = parSeance.parse(requete.params);
    const { ids } = selection.parse(requete.body);
    return enTransaction(pool, (tx) => cours.validerCours(tx, auteur(requete), idSeance, ids));
  });

  app.post('/api/seances/:idSeance/cours/annulation-validation', { preHandler: exiger('REFERENTIEL.COURS.VALIDER') }, async (requete) => {
    const { idSeance } = parSeance.parse(requete.params);
    const { ids, motif } = selection.extend({ motif: z.string().trim().min(10).max(500) }).parse(requete.body);
    return enTransaction(pool, (tx) => cours.annulerValidationCours(tx, auteur(requete), idSeance, ids, motif));
  });
}
