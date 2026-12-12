import { z } from 'zod';
import type { Contexte } from '../http/contexte.js';
import { page, parId, texte } from '../http/schemas.js';
import * as clients from '../portefeuille/clients.js';
import { lecteur } from '../portefeuille/visibilite.js';

// Clients (FON-02, FON-13) : liste, fiche et historique des modifications, en lecture.
export function routesClients({ app, pool, exiger }: Contexte) {
  const droit = exiger('CLIENT.FICHE.CONSULTER');

  app.get('/api/clients', { preHandler: droit }, async (requete) => {
    const f = z
      .object({ page, recherche: texte(100), statut: texte(32), typePersonne: z.enum(['PP', 'PM']).optional() })
      .parse(requete.query);
    return clients.listerClients(pool, lecteur(requete.session), f);
  });

  app.get('/api/clients/statuts', { preHandler: droit }, async () => clients.statutsClient(pool));

  app.get('/api/clients/:id', { preHandler: droit }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return clients.ficheClient(pool, lecteur(requete.session), id);
  });

  app.get('/api/clients/:id/historique', { preHandler: droit }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { page: numero } = z.object({ page }).parse(requete.query);
    return clients.historiqueClient(pool, lecteur(requete.session), id, numero);
  });
}
