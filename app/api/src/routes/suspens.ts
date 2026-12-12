import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { parId } from '../http/schemas.js';
import { validerRegularisationManuelle } from '../tenue/regularisation.js';
import * as suspens from '../tenue/suspens.js';
import { lecteur } from '../portefeuille/visibilite.js';

export function routesSuspens({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('COMPTE.SUSPENS.CONSULTER');

  app.get('/api/suspens/compteur', { preHandler: consulter }, async (requete) =>
    suspens.compteurSuspensOuverts(pool, lecteur(requete.session)),
  );

  app.get('/api/suspens', { preHandler: consulter }, async (requete) => {
    const q = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        statut: z.enum(['OUVERT', 'CLOS']).optional(),
        origine: z.enum(['REPRISE_ATLANTIS', 'RELEVE_EXTERNE']).optional(),
        recherche: z.string().optional(),
      })
      .parse(requete.query);
    return suspens.listerSuspens(pool, lecteur(requete.session), q);
  });

  app.get('/api/suspens/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return suspens.ficheSuspens(pool, lecteur(requete.session), id);
  });

  app.post('/api/suspens/:id/cloture', { preHandler: exiger('COMPTE.SUSPENS.TRAITER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = z.object({ commentaire: z.string().trim().min(10).max(4000) }).parse(requete.body);
    return enTransaction(pool, (tx) => suspens.cloturerSuspens(tx, auteur(requete), lecteur(requete.session), id, corps.commentaire));
  });

  app.post('/api/suspens/:id/contre-passation', { preHandler: exiger('COMPTE.SUSPENS.TRAITER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = z.object({ motif: z.string().trim().min(10).max(500) }).parse(requete.body);
    return enTransaction(pool, (tx) => suspens.contrePasserSuspens(tx, auteur(requete), lecteur(requete.session), id, corps.motif));
  });

  app.post('/api/regularisations/:id/valider', { preHandler: exiger('COMPTE.REGUL.VALIDER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => validerRegularisationManuelle(tx, auteur(requete), id));
  });
}