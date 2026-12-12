import { resolve } from 'node:path';
import { z } from 'zod';
import { enTransaction } from '../db.js';
import * as doc from '../documents/documents.js';
import { ErreurMetier } from '../erreurs.js';
import type { Contexte } from '../http/contexte.js';
import { identifiant, parId } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';

/** Pièces jointes (EXF-230, EXF-231), dossier client (EXF-134) et pièces exigées (RGM-025). */
export function routesDocuments({ app, pool, config, exiger, auteur }: Contexte) {
  const depot: doc.Depot = { racine: resolve(process.cwd(), config.DOCUMENTS_RACINE), tailleMax: config.DOCUMENTS_TAILLE_MAX_MO * 1_048_576 };
  const consulter = exiger('DOCUMENT.PIECES.CONSULTER');
  const deposer = exiger('DOCUMENT.PIECES.DEPOSER');
  const retirer = exiger('DOCUMENT.PIECES.RETIRER');
  const parametres = exiger('REFERENTIEL.PARAMETRES.CONSULTER');
  const gerer = exiger('REFERENTIEL.PARAMETRES.GERER');

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: depot.tailleMax }, (_r, corps, fini) => fini(null, corps));

  app.get('/api/documents', { preHandler: consulter }, async (requete) => {
    const { typeEntite, idEntite } = z.object({ typeEntite: z.enum(doc.ENTITES), idEntite: identifiant }).parse(requete.query);
    return doc.listerDocuments(pool, lecteur(requete.session), typeEntite, idEntite);
  });

  app.get('/api/documents/types', { preHandler: consulter }, async () => ({
    types: await doc.typesDocument(pool),
    extensions: doc.EXTENSIONS,
    tailleMax: depot.tailleMax,
  }));

  app.post('/api/documents', { preHandler: deposer, bodyLimit: depot.tailleMax }, async (requete, reponse) => {
    if (!Buffer.isBuffer(requete.body)) {
      throw new ErreurMetier(415, 'FICHIER_ATTENDU', 'Le fichier s’envoie tel quel (application/octet-stream).');
    }
    const meta = doc.metaDepot.parse(requete.query);
    const contenu = requete.body;
    const r = await enTransaction(pool, (tx) => doc.deposer(tx, auteur(requete), lecteur(requete.session), depot, meta, contenu));
    return reponse.code(201).send(r);
  });

  app.get('/api/documents/:id/fichier', { preHandler: consulter }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const { apercu } = z.object({ apercu: z.enum(['0', '1']).default('0') }).parse(requete.query);
    const f = await doc.lireFichier(pool, auteur(requete), lecteur(requete.session), depot, id);
    const enLigne = apercu === '1' && doc.APERCU.has(f.typeMime);
    return reponse
      .header('Content-Type', f.typeMime)
      .header('Content-Disposition', `${enLigne ? 'inline' : 'attachment'}; filename="${encodeURIComponent(f.nom)}"; filename*=UTF-8''${encodeURIComponent(f.nom)}`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, no-store')
      .send(f.contenu);
  });

  app.post('/api/documents/:id/retrait', { preHandler: retirer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif } = z.object({ motif: z.string().trim().max(500) }).parse(requete.body);
    return enTransaction(pool, (tx) => doc.retirer(tx, auteur(requete), lecteur(requete.session), id, motif));
  });

  app.post('/api/documents/:id/remplacement', { preHandler: deposer, bodyLimit: depot.tailleMax }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const meta = doc.metaRemplacement.parse(requete.query);
    const contenu = Buffer.isBuffer(requete.body) ? requete.body : null;
    const retrait = requete.session!.droits.fonctionnalites.includes('DOCUMENT.PIECES.RETIRER');
    const r = await enTransaction(pool, (tx) => doc.remplacer(tx, auteur(requete), lecteur(requete.session), depot, id, meta, contenu, retrait));
    return reponse.code(201).send(r);
  });

  app.get('/api/clients/:id/dossier', { preHandler: exiger('CLIENT.FICHE.CONSULTER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const voit = requete.session!.droits.fonctionnalites.includes('DOCUMENT.PIECES.CONSULTER');
    return doc.dossierClient(pool, lecteur(requete.session), id, voit);
  });

  app.get('/api/documents/exigences', { preHandler: parametres }, async () => ({
    exigences: await doc.listerExigences(pool),
    types: await doc.typesDocument(pool),
    typesCompte: await doc.typesCompte(pool),
  }));

  app.post('/api/documents/exigences', { preHandler: gerer }, async (requete, reponse) => {
    const s = doc.saisieExigence.parse(requete.body);
    const r = await enTransaction(pool, (tx) => doc.ajouterExigence(tx, auteur(requete), s));
    return reponse.code(201).send(r);
  });

  app.put('/api/documents/exigences/:id', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { obligatoire } = z.object({ obligatoire: z.boolean() }).parse(requete.body);
    return enTransaction(pool, (tx) => doc.changerExigence(tx, auteur(requete), id, obligatoire));
  });
}
