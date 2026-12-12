import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as evenements from '../tenue/evenementsValeurs.js';

const montant = z.number().min(0).max(1e15).refine((m) => Number.isInteger(m), 'Montant en francs CFA, sans décimale.');
const positif = z.number().positive().max(1e12);
const motif = z.object({ motif: z.string().trim().min(10).max(450) });
const nul = <T extends z.ZodTypeAny>(s: T) => s.nullish().transform((v) => v ?? null);

const parametres = z.object({
  dateReference: nul(dateIso),
  dateValeur: dateIso,
  libelle: optionnel(255),
  exercice: optionnel(32),
  dividendeUnitaire: nul(positif),
  quantiteAttribuee: nul(z.number().int().positive().max(1e9)),
  quantiteBase: nul(z.number().int().positive().max(1e9)),
  prixRompu: nul(positif),
  paiementRompus: z.boolean().default(false),
  coefficient: nul(z.number().int().min(2).max(1e6)),
  montantRecu: nul(montant),
  idBanque: nul(identifiant),
});

const saisie = parametres.extend({ type: z.enum(evenements.TYPES), idTitre: identifiant });

/** Événements sur valeurs : dividendes, remboursements de bons, attributions gratuites, fractionnements (EXF-180). */
export function routesEvenements({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('EVENEMENT.VALEUR.CONSULTER');
  const creer = exiger('EVENEMENT.VALEUR.CREER');
  const valider = exiger('EVENEMENT.VALEUR.VALIDER');

  app.get('/api/evenements', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      page, type: z.enum(evenements.TYPES), onglet: z.enum(evenements.ONGLETS).default('EN_ATTENTE'), recherche: texte(100),
    }).parse(requete.query);
    return evenements.lister(pool, f);
  });

  app.get('/api/evenements/compteurs', { preHandler: consulter }, async () => evenements.compteurs(pool));

  app.get('/api/evenements/candidats', { preHandler: creer }, async (requete) => {
    const { type } = z.object({ type: z.enum(evenements.TYPES) }).parse(requete.query);
    return evenements.candidats(pool, type);
  });

  app.post('/api/evenements', { preHandler: creer }, async (requete, reponse) => {
    const s = saisie.parse(requete.body);
    const r = await enTransaction(pool, (tx) => evenements.preparer(tx, auteur(requete), s));
    return reponse.code(201).send(r);
  });

  app.get('/api/evenements/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return evenements.fiche(pool, lecteur(requete.session), id);
  });

  app.put('/api/evenements/:id', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const p = parametres.parse(requete.body);
    return enTransaction(pool, (tx) => evenements.corriger(tx, auteur(requete), id, p));
  });

  app.post('/api/evenements/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => evenements.valider(tx, auteur(requete), id));
  });

  app.post('/api/evenements/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => evenements.rejeter(tx, auteur(requete), id, m));
  });

  app.post('/api/evenements/:id/annuler', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => evenements.annuler(tx, auteur(requete), id, m));
  });
}
