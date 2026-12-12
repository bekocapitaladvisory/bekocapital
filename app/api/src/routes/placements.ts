import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import * as placements from '../marche/placementsDat.js';
import { lecteur } from '../portefeuille/visibilite.js';

const motif = z.object({ motif: z.string().trim().min(10).max(450) });
const montant = z.number().positive().max(1e15);
const taux = z.number().min(0).max(100);

export function routesPlacements({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('PLACEMENT.CONSULTER');
  const saisir = exiger('PLACEMENT.SAISIR');
  const valider = exiger('PLACEMENT.VALIDER');

  app.get('/api/placements', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(placements.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return placements.lister(pool, lecteur(requete.session), f);
  });

  app.get('/api/placements/options', { preHandler: consulter }, async () => placements.options(pool));

  app.get('/api/placements/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return placements.fiche(pool, lecteur(requete.session), id, auteur(requete).login);
  });

  const saisiePlacement = z.object({
    idCompteTitre: identifiant,
    idTitre: identifiant,
    idSociete: identifiant,
    montant,
    tauxClient: taux,
    dateDebut: dateIso,
    dateFin: dateIso,
    libelle: optionnel(255),
    reconductionTacite: z.boolean().optional(),
  });

  app.post('/api/placements', { preHandler: saisir }, async (requete, reponse) => {
    const s = saisiePlacement.parse(requete.body);
    const r = await enTransaction(pool, (tx) => placements.saisir(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  app.post('/api/placements/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => placements.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/placements/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => placements.rejeter(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  const saisieRemb = z.object({
    capitalRembourse: z.number().min(0),
    interetsPayes: z.number().min(0),
    montantIrcm: z.number().min(0).nullish().transform((v) => v ?? null),
    dateOperation: dateIso.nullish().transform((v) => v ?? null),
  });

  app.post('/api/placements/:id/remboursements', { preHandler: saisir }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const s = saisieRemb.parse(requete.body);
    const r = await enTransaction(pool, (tx) => placements.saisirRemboursement(tx, auteur(requete), lecteur(requete.session), id, s));
    return reponse.code(201).send(r);
  });

  app.post('/api/placements/remboursements/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => placements.validerRemboursement(tx, auteur(requete), lecteur(requete.session), id));
  });
}