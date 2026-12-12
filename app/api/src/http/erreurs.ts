import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { Pool } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import { declencher } from '../noyau/alertes.js';

export function installerGestionErreurs(app: FastifyInstance, pool: Pool) {
  app.setErrorHandler(async (erreur, requete, reponse) => {
    if (erreur instanceof ErreurMetier) {
      let alerte = null;
      if (erreur.alerte) {
        // La transaction refusée est annulée : le déclenchement se journalise à part.
        try {
          alerte = await declencher(pool, erreur.alerte, {
            idUtilisateur: requete.session?.uid ?? null,
            idConnexion: requete.session?.cnx,
            refus: erreur.code,
            message: erreur.message,
            contexte: { url: requete.url, methode: requete.method },
          });
        } catch (e) {
          requete.log.error(e);
        }
      }
      return reponse.status(erreur.statut).send({
        code: erreur.code, message: erreur.message, details: erreur.details, ...(alerte ? { alerte } : {}),
      });
    }
    if (erreur instanceof ZodError) {
      return reponse.status(400).send({
        code: 'SAISIE_INVALIDE',
        message: 'Saisie invalide.',
        details: erreur.issues.map((i) => `${i.path.join('.')} : ${i.message}`),
      });
    }
    const statut = (erreur as { statusCode?: number }).statusCode;
    if (statut && statut >= 400 && statut < 500) {
      return reponse.status(statut).send({ code: 'REQUETE_INVALIDE', message: 'Requête invalide.' });
    }
    requete.log.error(erreur);
    return reponse.status(500).send({ code: 'ERREUR_INTERNE', message: 'Erreur interne.' });
  });
}
