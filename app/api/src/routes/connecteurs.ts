import { z } from 'zod';
import { enTransaction } from '../db.js';
import * as connecteurs from '../echange/connecteurs.js';
import { decrireFormat, listerLots } from '../echange/fichiers.js';
import { ErreurMetier } from '../erreurs.js';
import type { Contexte } from '../http/contexte.js';
import { identifiant, optionnel, page, parId } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';

const fichier = z.object({ nomFichier: z.string().trim().min(1).max(255), contenu: z.string().min(1).max(2_000_000) });
const LIMITE = 3_000_000;

/** Connecteurs d'entrée : cours (EXF-212), mouvements d'espèces (EXF-144), relevé du dépositaire (EXF-222). */
export function routesConnecteurs({ app, pool, exiger, auteur }: Contexte) {
  const coursConsulter = exiger('REFERENTIEL.COURS.CONSULTER');
  const coursSaisir = exiger('REFERENTIEL.COURS.SAISIR');
  const especesConsulter = exiger('ESPECES.MOUVEMENTS.CONSULTER');
  const especesCreer = exiger('ESPECES.MOUVEMENTS.CREER');
  const suspensConsulter = exiger('COMPTE.SUSPENS.CONSULTER');
  const rapprocher = exiger('COMPTE.RAPPROCHEMENT.TRAITER');

  // Cours (FLX-007)

  app.get('/api/imports/cours/format', { preHandler: coursConsulter }, async () => decrireFormat(pool, connecteurs.FORMAT_COURS));
  app.get('/api/imports/cours', { preHandler: coursConsulter }, async (requete) => {
    const f = z.object({ page }).parse(requete.query);
    return listerLots(pool, connecteurs.FORMAT_COURS, f.page);
  });
  app.post('/api/imports/cours', { preHandler: coursSaisir, bodyLimit: LIMITE }, async (requete, reponse) => {
    const f = fichier.parse(requete.body);
    try {
      return reponse.code(201).send(await enTransaction(pool, (tx) => connecteurs.importerCours(tx, auteur(requete), f)));
    } catch (err) {
      if (err instanceof ErreurMetier && err.code !== 'FICHIER_DEJA_IMPORTE') {
        await connecteurs.signalerEchecCours(pool, auteur(requete), f, err.message);
      }
      throw err;
    }
  });

  // Mouvements d'espèces (FLX-017)

  app.get('/api/imports/especes/format', { preHandler: especesConsulter }, async () => decrireFormat(pool, connecteurs.FORMAT_ESPECES));
  app.get('/api/imports/especes', { preHandler: especesConsulter }, async (requete) => {
    const f = z.object({ page }).parse(requete.query);
    return listerLots(pool, connecteurs.FORMAT_ESPECES, f.page);
  });
  app.post('/api/imports/especes', { preHandler: especesCreer, bodyLimit: LIMITE }, async (requete, reponse) => {
    const f = fichier.parse(requete.body);
    const r = await enTransaction(pool, (tx) => connecteurs.importerEspeces(tx, auteur(requete), lecteur(requete.session), f));
    return reponse.code(201).send(r);
  });

  // Relevé du dépositaire (FLX-010) et rapprochement

  app.get('/api/rapprochements/format', { preHandler: suspensConsulter }, async () => decrireFormat(pool, connecteurs.FORMAT_DEPOSITAIRE));
  app.get('/api/rapprochements/depositaires', { preHandler: suspensConsulter }, async () => connecteurs.depositaires(pool));
  app.get('/api/rapprochements', { preHandler: suspensConsulter }, async (requete) => {
    const f = z.object({ page }).parse(requete.query);
    return connecteurs.listerReleves(pool, f.page);
  });
  app.post('/api/rapprochements', { preHandler: rapprocher, bodyLimit: LIMITE }, async (requete, reponse) => {
    const p = z.object({
      fichier, idSociete: identifiant, dateReleve: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), libelle: optionnel(255),
    }).parse(requete.body);
    const r = await enTransaction(pool, (tx) => connecteurs.importerReleve(tx, auteur(requete), p));
    return reponse.code(201).send(r);
  });
  app.get('/api/rapprochements/:id', { preHandler: suspensConsulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return connecteurs.ficheReleve(pool, id);
  });
  app.post('/api/rapprochements/:id/rapprocher', { preHandler: rapprocher }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => connecteurs.rapprocher(tx, auteur(requete), id));
  });
}
