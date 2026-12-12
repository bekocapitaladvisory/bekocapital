import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as ovb from '../tenue/ordresVirement.js';

const ligne = z.object({
  idCompteTitre: identifiant,
  idCompteBancaireClient: identifiant,
  montant: z.number().positive().max(1e14).refine((m) => Number.isInteger(m * 100), 'Deux décimales au plus.'),
});

const saisie = z.object({
  idCompteBancaireEtablissement: identifiant,
  libelle: z.string().trim().min(3).max(200),
  dateValeur: dateIso,
  periodeDebut: dateIso.nullish().transform((v) => v ?? null),
  periodeFin: dateIso.nullish().transform((v) => v ?? null),
  lignes: z.array(ligne).min(1).max(200),
});

const motif = z.object({ motif: z.string().trim().min(10).max(450) });
const execution = z.object({ dateExecution: dateIso, reference: optionnel(64) });

/** Ordres de virement bancaire (EXF-146, RGM-034). */
export function routesOrdresVirement({ app, pool, config, exiger, auteur }: Contexte) {
  if (config.ORDRES_VIREMENT !== 'actif') return;
  const consulter = exiger('ESPECES.MOUVEMENTS.CONSULTER');
  const creer = exiger('ESPECES.MOUVEMENTS.CREER');
  const valider = exiger('ESPECES.MOUVEMENTS.VALIDER');

  app.get('/api/ordres-virement', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(ovb.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return ovb.listerOrdres(pool, lecteur(requete.session), f);
  });

  app.get('/api/ordres-virement/compteurs', { preHandler: consulter }, async (requete) =>
    ovb.compteursOrdres(pool, lecteur(requete.session)),
  );

  app.get('/api/ordres-virement/options', { preHandler: creer }, async () => ovb.optionsSaisie(pool));

  app.get('/api/ordres-virement/ribs', { preHandler: creer }, async (requete) => {
    const { idCompteTitre } = z.object({ idCompteTitre: z.coerce.number().int().positive() }).parse(requete.query);
    return ovb.ribsDuCompte(pool, lecteur(requete.session), idCompteTitre);
  });

  app.get('/api/ordres-virement/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return ovb.ficheOrdre(pool, lecteur(requete.session), id);
  });

  app.post('/api/ordres-virement', { preHandler: creer }, async (requete, reponse) => {
    const s = saisie.parse(requete.body);
    const r = await enTransaction(pool, (tx) => ovb.saisirOrdre(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.status(201).send(r);
  });

  app.post('/api/ordres-virement/:id/validation', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => ovb.validerOrdre(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/ordres-virement/:id/rejet', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const c = motif.parse(requete.body);
    return enTransaction(pool, (tx) => ovb.rejeterOrdre(tx, auteur(requete), lecteur(requete.session), id, c.motif));
  });

  app.post('/api/ordres-virement/:id/annulation', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const c = motif.parse(requete.body);
    return enTransaction(pool, (tx) => ovb.annulerOrdre(tx, auteur(requete), lecteur(requete.session), id, c.motif));
  });

  app.post('/api/ordres-virement/:id/execution', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const c = execution.parse(requete.body);
    return enTransaction(pool, (tx) => ovb.executerOrdre(tx, auteur(requete), lecteur(requete.session), id, c));
  });

  app.post('/api/ordres-virement/:id/edition', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => ovb.editerOrdre(tx, auteur(requete), lecteur(requete.session), id));
  });
}
