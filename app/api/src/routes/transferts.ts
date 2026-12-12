import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import * as transferts from '../marche/transferts.js';
import { lecteur } from '../portefeuille/visibilite.js';
import { comptesSaisissables } from '../tenue/mouvementsEspeces.js';

const motif = z.object({ motif: z.string().trim().min(10).max(450) });
const montant = z.number().min(0).max(1e15);
const nul = <T extends z.ZodTypeAny>(s: T) => s.nullish().transform((v) => v ?? null);

const saisie = z.object({
  type: z.enum(transferts.TYPES),
  libelle: z.string().trim().min(3).max(255),
  reference: optionnel(64),
  idCompteSource: nul(identifiant),
  idCompteDestination: nul(identifiant),
  idSocieteExterne: nul(identifiant),
  lignes: z.array(z.object({
    idTitre: identifiant,
    quantite: z.number().int().positive().max(1e12),
    cours: nul(z.number().positive().max(1e12)),
    fraisSdb: montant.default(0),
    fraisDepositaire: montant.default(0),
    referenceDepositaire: optionnel(64),
  })).min(1).max(50),
});

/** Transferts de titres et intégration de titres privés (EXF-170, EXF-174, RGM-055, RGM-056). */
export function routesTransferts({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('TRANSFERT.CONSULTER');
  const saisir = exiger('TRANSFERT.SAISIR');
  const valider = exiger('TRANSFERT.VALIDER');

  app.get('/api/transferts', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      page, onglet: z.enum(transferts.ONGLETS).default('EN_ATTENTE'), type: z.enum(transferts.TYPES).optional(), recherche: texte(100),
    }).parse(requete.query);
    return transferts.lister(pool, lecteur(requete.session), f);
  });

  app.get('/api/transferts/compteurs', { preHandler: consulter }, async (requete) => transferts.compteurs(pool, lecteur(requete.session)));

  app.get('/api/transferts/comptes', { preHandler: saisir }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return comptesSaisissables(pool, lecteur(requete.session), recherche);
  });

  app.get('/api/transferts/comptes/:id/positions', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return transferts.positionsCompte(pool, lecteur(requete.session), id);
  });

  app.get('/api/transferts/titres', { preHandler: saisir }, async (requete) => {
    const f = z.object({
      recherche: texte(100), nonCotes: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
    }).parse(requete.query);
    return transferts.titres(pool, f);
  });

  app.get('/api/transferts/societes', { preHandler: consulter }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return transferts.societes(pool, recherche);
  });

  app.post('/api/transferts', { preHandler: saisir }, async (requete, reponse) => {
    const s = saisie.parse(requete.body);
    const r = await enTransaction(pool, (tx) => transferts.saisir(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  app.post('/api/transferts/integrations', { preHandler: saisir }, async (requete, reponse) => {
    const s = z.object({
      idCompteTitre: identifiant, idTitre: identifiant, quantite: z.number().int().positive().max(1e12), cours: z.number().positive().max(1e12),
      libelle: optionnel(255), reference: optionnel(64),
    }).parse(requete.body);
    const r = await enTransaction(pool, (tx) => transferts.integrer(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  app.get('/api/transferts/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return transferts.fiche(pool, lecteur(requete.session), id, auteur(requete).login);
  });

  app.post('/api/transferts/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => transferts.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/transferts/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => transferts.rejeter(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/transferts/:id/annuler', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => transferts.annuler(tx, auteur(requete), lecteur(requete.session), id, m));
  });
}
