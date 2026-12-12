import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { enTransaction } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as editions from '../tenue/editionsEspeces.js';
import * as mvt from '../tenue/mouvementsEspeces.js';

const FORCER = 'ESPECES.MOUVEMENTS.FORCER';
const motif = z.object({ motif: z.string().trim().min(10).max(500) });

const saisie = z.object({
  type: z.string().trim().min(1).max(64),
  idCompteTitre: identifiant,
  montant: z.number().positive().max(1e14).refine((m) => Number.isInteger(m * 100), 'Deux décimales au plus.'),
  modeReglement: z.string().trim().min(1).max(64),
  numeroCheque: optionnel(64),
  idBanque: identifiant.nullish().transform((v) => v ?? null),
  origineFonds: optionnel(64),
  numeroPiece: optionnel(64),
  libelle: z.string().trim().min(3).max(255),
  dateValeur: dateIso,
});

const periode = z
  .object({ du: dateIso, au: dateIso, format: z.enum(['ECRAN', 'CSV']).default('ECRAN') })
  .refine((p) => p.du <= p.au, { message: 'La date de début dépasse la date de fin.', path: ['du'] });

// Mouvements sur compte espèces (EXF-140 à EXF-143) : apports, retraits, autres mouvements (seuls ou par lot),
// circuit de validation, annulation, forçage, extourne ; éditions.
export function routesMouvementsEspeces({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('ESPECES.MOUVEMENTS.CONSULTER');
  const creer = exiger('ESPECES.MOUVEMENTS.CREER');
  const valider = exiger('ESPECES.MOUVEMENTS.VALIDER');

  app.get('/api/mouvements-especes', { preHandler: consulter }, async (requete) => {
    const f = z
      .object({ page, onglet: z.enum(mvt.ONGLETS).default('EN_ATTENTE'), categorie: z.enum(mvt.CATEGORIES).optional(), recherche: texte(100) })
      .parse(requete.query);
    return mvt.listerMouvements(pool, lecteur(requete.session), f);
  });

  app.get('/api/mouvements-especes/compteurs', { preHandler: consulter }, async (requete) =>
    mvt.compteursMouvements(pool, lecteur(requete.session)),
  );

  app.get('/api/mouvements-especes/options', { preHandler: creer }, async () => mvt.optionsSaisie(pool));

  app.get('/api/mouvements-especes/comptes', { preHandler: creer }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return mvt.comptesSaisissables(pool, lecteur(requete.session), recherche);
  });

  const fichierCsv = (reponse: FastifyReply, nom: string, contenu: string) =>
    reponse
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${nom}"`)
      .header('Cache-Control', 'no-store')
      .send(contenu);

  app.get('/api/mouvements-especes/editions/journal', { preHandler: consulter }, async (requete, reponse) => {
    const { format, ...c } = periode.and(z.object({ categorie: z.enum(mvt.CATEGORIES).optional() })).parse(requete.query);
    return enTransaction(pool, async (tx) => {
      const j = await editions.journalMouvements(tx, lecteur(requete.session), c);
      await editions.tracerEdition(tx, auteur(requete), 'JOURNAL_MOUVEMENTS', format, c, j.lignes.length);
      return format === 'CSV' ? fichierCsv(reponse, `journal_mouvements_${c.du}_${c.au}.csv`, editions.journalEnCsv(j)) : j;
    });
  });

  app.get('/api/mouvements-especes/editions/situation', { preHandler: consulter }, async (requete, reponse) => {
    const { format, vue, ...p } = periode.and(z.object({ vue: z.enum(['DETAIL', 'COMPTE']).default('DETAIL') })).parse(requete.query);
    return enTransaction(pool, async (tx) => {
      const s = await editions.situationVersementsRetraits(tx, lecteur(requete.session), p, vue);
      await editions.tracerEdition(tx, auteur(requete), 'SITUATION_VERSEMENTS_RETRAITS', format, { ...p, vue }, s.totaux.nombre);
      return format === 'CSV'
        ? fichierCsv(reponse, `situation_versements_retraits_${vue.toLowerCase()}_${p.du}_${p.au}.csv`, editions.situationEnCsv(s))
        : s;
    });
  });

  app.get('/api/mouvements-especes/:id/recu', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return editions.recuMouvement(pool, null, lecteur(requete.session), id);
  });

  app.post('/api/mouvements-especes/:id/recu', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => editions.recuMouvement(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.get('/api/mouvements-especes/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return mvt.ficheMouvement(pool, lecteur(requete.session), id);
  });

  const controlerForcage = (droits: string[], forcage: string | null) => {
    if (forcage == null) return;
    if (!droits.includes(FORCER)) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Vous n’avez pas le droit de forcer un mouvement (RGM-004).');
    if (forcage.length < 10) throw new ErreurMetier(400, 'MOTIF_TROP_COURT', 'Le motif du forçage doit comporter au moins 10 caractères.');
  };

  app.post('/api/mouvements-especes', { preHandler: creer }, async (requete, reponse) => {
    const corps = saisie.extend({ forcage: optionnel(500) }).parse(requete.body);
    const { forcage, ...s } = corps;
    controlerForcage(requete.session!.droits.fonctionnalites, forcage);
    const r = await enTransaction(pool, (tx) => mvt.saisirMouvement(tx, auteur(requete), lecteur(requete.session), s, forcage));
    return reponse.status(201).send(r);
  });

  app.post('/api/mouvements-especes/lot', { preHandler: creer }, async (requete, reponse) => {
    const c = z.object({ lignes: z.array(saisie).min(1).max(200), forcage: optionnel(500) }).parse(requete.body);
    controlerForcage(requete.session!.droits.fonctionnalites, c.forcage);
    const r = await enTransaction(pool, (tx) => mvt.saisirLot(tx, auteur(requete), lecteur(requete.session), c.lignes, c.forcage));
    return reponse.status(201).send(r);
  });

  app.post('/api/mouvements-especes/:id/extourne', { preHandler: exiger('ESPECES.MOUVEMENTS.EXTOURNER') }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const c = z.object({ motif: z.string().trim().min(10).max(200), forcage: optionnel(500) }).parse(requete.body);
    controlerForcage(requete.session!.droits.fonctionnalites, c.forcage);
    const r = await enTransaction(pool, (tx) =>
      mvt.extournerMouvement(tx, auteur(requete), lecteur(requete.session), id, c.motif, c.forcage));
    return reponse.status(201).send(r);
  });

  app.put('/api/mouvements-especes/:id', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = saisie.parse(requete.body);
    return enTransaction(pool, (tx) => mvt.corrigerMouvement(tx, auteur(requete), lecteur(requete.session), id, s));
  });

  app.post('/api/mouvements-especes/:id/annulation', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const c = motif.parse(requete.body);
    return enTransaction(pool, (tx) => mvt.annulerMouvement(tx, auteur(requete), lecteur(requete.session), id, c.motif));
  });

  app.post('/api/mouvements-especes/:id/validation', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => mvt.validerMouvement(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/mouvements-especes/:id/rejet', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const c = motif.parse(requete.body);
    return enTransaction(pool, (tx) => mvt.rejeterMouvement(tx, auteur(requete), lecteur(requete.session), id, c.motif));
  });

  app.post('/api/mouvements-especes/:id/forcage', { preHandler: exiger(FORCER) }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const c = motif.parse(requete.body);
    return enTransaction(pool, (tx) => mvt.forcerMouvement(tx, auteur(requete), lecteur(requete.session), id, c.motif));
  });
}
