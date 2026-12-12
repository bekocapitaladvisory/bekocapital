import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { optionnel, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as ouv from '../tenue/ouvertures.js';

/** Demandes d'ouverture de compte et leur étude (EXF-120 à EXF-124, RGM-020 à RGM-023). */
export function routesOuvertures({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('CLIENT.FICHE.CONSULTER');
  const creer = exiger('COMPTE.OUVERTURE.CREER');
  const decider = exiger(['COMPTE.OUVERTURE.ETUDIER', 'COMPTE.OUVERTURE.VALIDER']);
  const valider = exiger('COMPTE.OUVERTURE.VALIDER');

  app.get('/api/ouvertures', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(ouv.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return ouv.listerDemandes(pool, lecteur(requete.session), f);
  });

  app.get('/api/ouvertures/compteurs', { preHandler: consulter }, async (requete) => ouv.compteurs(pool, lecteur(requete.session)));

  app.get('/api/ouvertures/options', { preHandler: consulter }, async () => ouv.options(pool));

  app.get('/api/ouvertures/clients', { preHandler: creer }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return ouv.clientsCandidats(pool, lecteur(requete.session), recherche);
  });

  app.post('/api/ouvertures', { preHandler: creer }, async (requete, reponse) => {
    const s = ouv.saisieOuverture.parse(requete.body);
    const r = await enTransaction(pool, (tx) => ouv.creer(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  app.post('/api/ouvertures/envoyer-tout', { preHandler: creer }, async (requete) =>
    enTransaction(pool, (tx) => ouv.envoyerTout(tx, auteur(requete), lecteur(requete.session))));

  app.get('/api/ouvertures/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return ouv.ficheDemande(pool, auteur(requete), lecteur(requete.session), id);
  });

  app.put('/api/ouvertures/:id', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = ouv.saisieOuverture.parse(requete.body);
    return enTransaction(pool, (tx) => ouv.modifier(tx, auteur(requete), lecteur(requete.session), id, s));
  });

  app.post('/api/ouvertures/:id/envoyer', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => ouv.envoyer(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/ouvertures/:id/avis', { preHandler: decider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { avis, observation } = z.object({ avis: z.enum(ouv.AVIS), observation: optionnel(2000) }).parse(requete.body);
    return enTransaction(pool, (tx) =>
      ouv.donnerAvis(tx, auteur(requete), lecteur(requete.session), requete.session!.droits.fonctionnalites, id, avis, observation));
  });

  app.post('/api/ouvertures/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => ouv.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/ouvertures/:id/annuler', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => ouv.annuler(tx, auteur(requete), lecteur(requete.session), id));
  });
}
