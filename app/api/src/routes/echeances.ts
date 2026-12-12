import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as echeances from '../tenue/echeances.js';

const montant = z.number().min(0).max(1e15).refine((m) => Number.isInteger(m), 'Montant en francs CFA, sans décimale.');
const motif = z.object({ motif: z.string().trim().min(10).max(450) });

const saisie = z.object({
  idEcheance: identifiant,
  dateValeur: dateIso,
  libelle: optionnel(255),
  capitalRecu: montant.nullish().transform((v) => v ?? null),
  interetRecu: montant.nullish().transform((v) => v ?? null),
  idBanque: identifiant.nullish().transform((v) => v ?? null),
});

const correction = z.object({
  dateValeur: dateIso,
  libelle: optionnel(255),
  capitalRecu: montant,
  interetRecu: montant,
  idBanque: identifiant.nullish().transform((v) => v ?? null),
  lignes: z.array(z.object({ id: identifiant, quantiteAmortie: z.number().int().min(0).max(1e12) })).max(5000),
});

/** Paiement des échéances obligataires aux porteurs (EXF-180 à EXF-183, RGM-060 à RGM-063). */
export function routesEcheances({ app, pool, config, exiger, auteur }: Contexte) {
  if (config.EVENEMENTS_ECHEANCES !== 'actif') return;
  const consulter = exiger('EVENEMENT.ECHEANCE.CONSULTER');
  const creer = exiger('EVENEMENT.ECHEANCE.CREER');
  const valider = exiger('EVENEMENT.ECHEANCE.VALIDER');

  app.get('/api/echeances', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(echeances.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return echeances.lister(pool, f);
  });

  app.get('/api/echeances/compteurs', { preHandler: consulter }, async () => echeances.compteurs(pool));

  app.get('/api/echeances/a-payer', { preHandler: creer }, async () => echeances.echeancesAPayer(pool));

  app.post('/api/echeances', { preHandler: creer }, async (requete, reponse) => {
    const s = saisie.parse(requete.body);
    const r = await enTransaction(pool, (tx) => echeances.preparer(tx, auteur(requete), s));
    return reponse.code(201).send(r);
  });

  app.get('/api/echeances/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return echeances.fiche(pool, lecteur(requete.session), id);
  });

  app.put('/api/echeances/:id', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const c = correction.parse(requete.body);
    return enTransaction(pool, (tx) => echeances.corriger(tx, auteur(requete), id, c));
  });

  app.post('/api/echeances/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => echeances.valider(tx, auteur(requete), id));
  });

  app.post('/api/echeances/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => echeances.rejeter(tx, auteur(requete), id, m));
  });

  app.post('/api/echeances/:id/annuler', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => echeances.annuler(tx, auteur(requete), id, m));
  });
}
