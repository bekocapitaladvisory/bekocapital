import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as interets from '../tenue/interets.js';

const mois = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mois AAAA-MM');
const motif = z.object({ motif: z.string().trim().min(10).max(450) });

const taux = z.object({
  idCompteTitre: identifiant.nullish().transform((v) => v ?? null),
  taux: z.number().min(0).max(99.999999).nullable(),
  dateDebut: dateIso,
  motif: z.string().trim().min(10).max(500),
});

/** Intérêts créditeurs des comptes espèces : taux, calcul mensuel, validation (Q-55). */
export function routesInterets({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('ESPECES.INTERETS.CONSULTER');
  const calculer = exiger('ESPECES.INTERETS.CALCULER');
  const valider = exiger('ESPECES.INTERETS.VALIDER');
  const gererTaux = exiger('ESPECES.INTERETS.TAUX');

  app.get('/api/interets/taux', { preHandler: consulter }, async (requete) => interets.listerTaux(pool, lecteur(requete.session)));

  app.post('/api/interets/taux', { preHandler: gererTaux }, async (requete) => {
    const s = taux.parse(requete.body);
    return enTransaction(pool, (tx) => interets.fixerTaux(tx, auteur(requete), lecteur(requete.session), s));
  });

  app.get('/api/interets', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(interets.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return interets.lister(pool, f);
  });

  app.get('/api/interets/compteurs', { preHandler: consulter }, async () => interets.compteurs(pool));

  app.get('/api/interets/apercu', { preHandler: calculer }, async (requete) => {
    const { mois: m } = z.object({ mois }).parse(requete.query);
    return interets.apercu(pool, lecteur(requete.session), m);
  });

  app.post('/api/interets', { preHandler: calculer }, async (requete, reponse) => {
    const { mois: m } = z.object({ mois }).parse(requete.body);
    const r = await enTransaction(pool, (tx) => interets.calculer(tx, auteur(requete), m));
    return reponse.code(201).send(r);
  });

  app.get('/api/interets/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return interets.fiche(pool, lecteur(requete.session), id);
  });

  app.post('/api/interets/:id/recalculer', { preHandler: calculer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => interets.recalculer(tx, auteur(requete), id));
  });

  app.post('/api/interets/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => interets.valider(tx, auteur(requete), id));
  });

  app.post('/api/interets/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => interets.rejeter(tx, auteur(requete), id, m));
  });

  app.post('/api/interets/:id/annuler', { preHandler: calculer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => interets.annuler(tx, auteur(requete), id, m));
  });
}
