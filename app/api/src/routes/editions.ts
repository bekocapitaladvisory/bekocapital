import { z } from 'zod';
import { enTransaction } from '../db.js';
import { documentCompte, MODELES } from '../editions/documentsCompte.js';
import { enteteEdition, logoEtablissement } from '../editions/entete.js';
import { ErreurMetier } from '../erreurs.js';
import type { Contexte } from '../http/contexte.js';
import { identifiant } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';

const parDocument = z.object({ id: identifiant, modele: z.enum(MODELES) });

// En-tête commun des éditions (EXF-265) : toute session ouverte, puisque chaque écran qui édite en a besoin.
export function routesEditions({ app, pool, exiger, auteur }: Contexte) {
  const session = exiger();
  const consulterCompte = exiger('COMPTE.FICHE.CONSULTER');

  app.get('/api/editions/entete', { preHandler: session }, async () => enteteEdition(pool));

  // Documents du compte (EXF-135) : l'aperçu ne laisse pas de trace, le tirage s'inscrit à l'historique du compte.
  app.get('/api/comptes/:id/editions/:modele', { preHandler: consulterCompte }, async (requete) => {
    const { id, modele } = parDocument.parse(requete.params);
    return documentCompte(pool, null, lecteur(requete.session), id, modele);
  });

  app.post('/api/comptes/:id/editions/:modele', { preHandler: consulterCompte }, async (requete) => {
    const { id, modele } = parDocument.parse(requete.params);
    return enTransaction(pool, (tx) => documentCompte(tx, auteur(requete), lecteur(requete.session), id, modele));
  });

  // Public : logo de la société (sidebar, connexion) — pas d’information métier.
  app.get('/api/editions/logo', async (_requete, reponse) => {
    const logo = await logoEtablissement(pool);
    if (!logo) throw new ErreurMetier(404, 'LOGO_ABSENT', 'Aucun logo n’est déclaré pour la société.');
    return reponse.header('Content-Type', logo.type).header('Cache-Control', 'public, max-age=3600').send(logo.octets);
  });
}
