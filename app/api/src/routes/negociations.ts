import { z } from 'zod';
import { enTransaction } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Contexte } from '../http/contexte.js';
import { identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import * as dossiers from '../marche/dossiers.js';
import * as horsBourse from '../marche/horsBourse.js';
import * as transferts from '../marche/transferts.js';
import { lecteur } from '../portefeuille/visibilite.js';
import { comptesSaisissables } from '../tenue/mouvementsEspeces.js';

const motif = z.object({ motif: z.string().trim().min(10).max(450) });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const nul = <T extends z.ZodTypeAny>(s: T) => s.nullish().transform((v) => v ?? null);
const taux = z.number().min(0).max(100);
const prix = z.number().positive().max(1e12);

const saisieDossier = z.object({
  idCompteCedant: identifiant,
  idCompteAcquereur: identifiant,
  dateAutorisation: nul(date),
  tauxSdb: nul(taux),
  tauxBvmac: taux.default(dossiers.TAUX_BVMAC_DOSSIER),
  tauxDcu: taux.default(dossiers.TAUX_DCU_DOSSIER),
  lignes: z.array(z.object({ idTitre: identifiant, quantite: z.number().int().positive().max(1e12), prixUnitaire: prix, cours: prix })).min(1).max(50),
});

const saisieHorsBourse = z.object({
  marche: z.enum(horsBourse.TYPES),
  sens: z.enum(horsBourse.SENS),
  idCompteTitre: identifiant,
  idTitre: identifiant,
  quantite: z.number().int().positive().max(1e12),
  cours: prix,
  interets: z.number().min(0).max(1e15).default(0),
  dateValeur: nul(date),
  idSocieteContrepartie: nul(identifiant),
  referenceDepositaire: optionnel(64),
  tauxClient: nul(taux),
  tauxSdb: nul(taux),
  prixSdb: nul(prix),
});

/** Transactions sur dossier (EXF-171, EXF-172) et transactions hors bourse : gré à gré, titres privés, monétaire (EXF-173 à EXF-175). */
export function routesNegociations({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('NEGOCIATION.CONSULTER');
  const saisir = exiger('NEGOCIATION.SAISIR');
  const valider = exiger('NEGOCIATION.VALIDER');

  app.get('/api/negociations/comptes', { preHandler: saisir }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return comptesSaisissables(pool, lecteur(requete.session), recherche);
  });

  app.get('/api/negociations/societes', { preHandler: saisir }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return transferts.societes(pool, recherche);
  });

  app.get('/api/negociations/comptes/:id/positions', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return transferts.positionsCompte(pool, lecteur(requete.session), id);
  });

  // Transactions sur dossier

  app.get('/api/negociations/dossiers', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(dossiers.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return dossiers.lister(pool, lecteur(requete.session), f);
  });

  app.get('/api/negociations/dossiers/compteurs', { preHandler: consulter }, async (requete) => dossiers.compteurs(pool, lecteur(requete.session)));

  app.post('/api/negociations/dossiers', { preHandler: saisir }, async (requete, reponse) => {
    const s = saisieDossier.parse(requete.body);
    const r = await enTransaction(pool, (tx) => dossiers.saisir(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  app.get('/api/negociations/dossiers/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return dossiers.fiche(pool, lecteur(requete.session), id, auteur(requete).login);
  });

  app.post('/api/negociations/dossiers/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => dossiers.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/negociations/dossiers/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => dossiers.rejeter(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/negociations/dossiers/:id/annuler', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => dossiers.annuler(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  // Gré à gré, titres privés, marché monétaire

  app.get('/api/negociations', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      page, onglet: z.enum(horsBourse.ONGLETS).default('EN_ATTENTE'), marche: z.enum(horsBourse.TYPES).optional(), recherche: texte(100),
    }).parse(requete.query);
    return horsBourse.lister(pool, lecteur(requete.session), f);
  });

  app.get('/api/negociations/compteurs', { preHandler: consulter }, async (requete) => {
    const { marche } = z.object({ marche: z.enum(horsBourse.TYPES).optional() }).parse(requete.query);
    return horsBourse.compteurs(pool, lecteur(requete.session), marche);
  });

  app.get('/api/negociations/titres', { preHandler: saisir }, async (requete) => {
    const f = z.object({ marche: z.enum(horsBourse.TYPES), recherche: texte(100) }).parse(requete.query);
    return horsBourse.titres(pool, f);
  });

  app.post('/api/negociations/estimation', { preHandler: saisir }, async (requete) => {
    const s = saisieHorsBourse.parse(requete.body);
    return horsBourse.estimer(pool, lecteur(requete.session), s);
  });

  app.post('/api/negociations', { preHandler: saisir }, async (requete, reponse) => {
    const s = saisieHorsBourse.parse(requete.body);
    const r = await enTransaction(pool, (tx) => horsBourse.saisir(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  /** « Tout valider » : chaque transaction dans sa propre transaction SQL ; un refus n'arrête pas les suivantes. */
  app.post('/api/negociations/valider', { preHandler: valider }, async (requete) => {
    const { ids } = z.object({ ids: z.array(identifiant).min(1).max(200) }).parse(requete.body);
    const resultats = [];
    for (const id of ids) {
      try {
        resultats.push(await enTransaction(pool, (tx) => horsBourse.valider(tx, auteur(requete), lecteur(requete.session), id)));
      } catch (err) {
        if (!(err instanceof ErreurMetier)) throw err;
        resultats.push({ id, erreur: err.message, code: err.code });
      }
    }
    return { resultats };
  });

  app.get('/api/negociations/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return horsBourse.fiche(pool, lecteur(requete.session), id, auteur(requete).login);
  });

  app.post('/api/negociations/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => horsBourse.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/negociations/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => horsBourse.rejeter(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/negociations/:id/annuler', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => horsBourse.annuler(tx, auteur(requete), lecteur(requete.session), id, m));
  });
}
