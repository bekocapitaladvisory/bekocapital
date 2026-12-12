import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { identifiant, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as etats from '../tenue/etatsCompte.js';

const motif = z.object({ motif: z.string().trim().min(10).max(255) });

/** Suspension, levée de suspension et clôture de compte (EXF-138, RGM-026, RGM-027) ; attestation de clôture. */
export function routesEtatsCompte({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('COMPTE.FICHE.CONSULTER');
  const creer = exiger('COMPTE.ETAT.CREER');
  const valider = exiger('COMPTE.ETAT.VALIDER');

  app.get('/api/etats-compte', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(etats.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return etats.listerDemandes(pool, lecteur(requete.session), f);
  });

  app.get('/api/etats-compte/compteurs', { preHandler: consulter }, async (requete) => etats.compteurs(pool, lecteur(requete.session)));

  app.get('/api/etats-compte/comptes', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, etat: z.enum(etats.ETATS_LISTES), recherche: texte(100) }).parse(requete.query);
    return etats.listerComptes(pool, lecteur(requete.session), f);
  });

  app.get('/api/etats-compte/candidats', { preHandler: creer }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return etats.comptesCandidats(pool, lecteur(requete.session), recherche);
  });

  app.get('/api/etats-compte/comptes/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return etats.situationEtat(pool, lecteur(requete.session), id);
  });

  app.get('/api/etats-compte/comptes/:id/attestation', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return etats.attestationCloture(pool, null, lecteur(requete.session), id);
  });

  app.post('/api/etats-compte/comptes/:id/attestation', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => etats.attestationCloture(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/etats-compte', { preHandler: creer }, async (requete, reponse) => {
    const s = z.object({ idCompteTitre: identifiant, action: z.enum(etats.ACTIONS) }).and(motif).parse(requete.body);
    const r = await enTransaction(pool, (tx) => etats.demander(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  app.get('/api/etats-compte/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return etats.ficheDemande(pool, lecteur(requete.session), id);
  });

  app.post('/api/etats-compte/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => etats.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/etats-compte/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = z.object({ motif: z.string().trim().min(10).max(500) }).parse(requete.body);
    return enTransaction(pool, (tx) => etats.rejeter(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/etats-compte/:id/soumettre', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => etats.soumettre(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/etats-compte/:id/annuler', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => etats.annuler(tx, auteur(requete), lecteur(requete.session), id));
  });
}
