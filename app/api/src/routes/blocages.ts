import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { identifiant, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as blocages from '../tenue/blocages.js';

const motif = z.string().trim().min(10).max(255);

const saisie = z.discriminatedUnion('nature', [
  z.object({ nature: z.literal('ESPECES'), idCompteTitre: identifiant, montant: z.number().positive().max(1e15), motif }),
  z.object({ nature: z.literal('TITRES'), idCompteTitre: identifiant, idTitre: identifiant, quantite: z.number().positive().max(1e12), motif }),
  z.object({ nature: z.literal('MAINLEVEE'), idPose: identifiant, motif }),
]);

/** Blocages manuels d'espèces et de titres, et leur mainlevée (RGM-051, EXF-131). */
export function routesBlocages({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('COMPTE.FICHE.CONSULTER');
  const creer = exiger('COMPTE.BLOCAGE.CREER');
  const valider = exiger('COMPTE.BLOCAGE.VALIDER');

  app.get('/api/blocages', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(blocages.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return blocages.listerDemandes(pool, lecteur(requete.session), f);
  });

  app.get('/api/blocages/actifs', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, recherche: texte(100) }).parse(requete.query);
    return blocages.listerActifs(pool, lecteur(requete.session), f);
  });

  app.get('/api/blocages/compteurs', { preHandler: consulter }, async (requete) => blocages.compteurs(pool, lecteur(requete.session)));

  app.get('/api/blocages/candidats', { preHandler: creer }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return blocages.comptesCandidats(pool, lecteur(requete.session), recherche);
  });

  app.get('/api/blocages/comptes/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return blocages.situationBlocages(pool, lecteur(requete.session), id);
  });

  app.post('/api/blocages', { preHandler: creer }, async (requete, reponse) => {
    const s = saisie.parse(requete.body);
    const r = await enTransaction(pool, (tx) => blocages.demander(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  app.get('/api/blocages/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return blocages.ficheDemande(pool, lecteur(requete.session), id);
  });

  app.post('/api/blocages/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => blocages.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/blocages/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = z.object({ motif: z.string().trim().min(10).max(500) }).parse(requete.body);
    return enTransaction(pool, (tx) => blocages.rejeter(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/blocages/:id/soumettre', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = z.object({ motif }).parse(requete.body);
    return enTransaction(pool, (tx) => blocages.soumettre(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/blocages/:id/annuler', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => blocages.annuler(tx, auteur(requete), lecteur(requete.session), id));
  });
}
