import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, parId } from '../http/schemas.js';
import * as pricing from '../valorisation/pricing.js';

const consulter = 'REFERENTIEL.PRICING.CONSULTER';
const calculer = 'REFERENTIEL.PRICING.CALCULER';
const valider = 'REFERENTIEL.PRICING.VALIDER';

const parSeance = z.object({ idSeance: identifiant });
const typeCourbe = z.string().trim().min(1).max(64);
const taux = z.number().gt(-0.5).lt(1);
const selection = z.object({ ids: z.array(identifiant).min(1).max(2000) });
const motif = z.string().trim().min(10).max(500);
const saisieCourbe = z.object({
  idSeance: identifiant,
  typeCourbe,
  methode: z.enum(['NELSON_SIEGEL', 'SVENSSON']).default('NELSON_SIEGEL'),
  points: z.array(z.object({ idTitre: identifiant, poids: z.number().min(0).max(100), taux: taux.nullish() })).min(1).max(2000),
});

// Pricing et courbe des taux (EXF-213, FON-10) : calculs par le service Python, enregistrement par l'API.
export function routesPricing({ app, pool, config, exiger, auteur }: Contexte) {
  const url = config.SIMULATION_URL;

  app.get('/api/pricing/types-courbe', { preHandler: exiger(consulter) }, async () => pricing.typesCourbe(pool));

  app.get('/api/pricing/seances/:idSeance/points', { preHandler: exiger(consulter) }, async (requete) => {
    const { idSeance } = parSeance.parse(requete.params);
    return pricing.proposerPoints(pool, url, idSeance);
  });

  app.get('/api/pricing/courbes', { preHandler: exiger(consulter) }, async (requete) => {
    const f = z.object({ typeCourbe: typeCourbe.optional(), limite: z.coerce.number().int().min(1).max(500).optional() }).parse(requete.query);
    return pricing.listerCourbes(pool, f);
  });

  app.get('/api/pricing/courbes/:id', { preHandler: exiger(consulter) }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return pricing.detailCourbe(pool, id);
  });

  // Calcul sans enregistrement : ouvert à qui consulte.
  app.post('/api/pricing/courbes/apercu', { preHandler: exiger(consulter) }, async (requete) =>
    pricing.apercuCourbe(pool, url, saisieCourbe.parse(requete.body)));

  app.post('/api/pricing/courbes', { preHandler: exiger(calculer) }, async (requete, reponse) => {
    const s = saisieCourbe.parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => pricing.calculerCourbe(tx, auteur(requete), url, s)));
  });

  app.post('/api/pricing/courbes/:id/validation', { preHandler: exiger(valider) }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { confirmerAnomalies } = z.object({ confirmerAnomalies: z.boolean().default(false) }).parse(requete.body ?? {});
    return enTransaction(pool, (tx) => pricing.validerCourbe(tx, auteur(requete), id, confirmerAnomalies));
  });

  app.post('/api/pricing/courbes/:id/rejet', { preHandler: exiger(valider) }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = z.object({ motif }).parse(requete.body);
    return enTransaction(pool, (tx) => pricing.rejeterCourbe(tx, auteur(requete), id, corps.motif));
  });

  app.get('/api/pricing/seances/:idSeance/prix', { preHandler: exiger(consulter) }, async (requete) => {
    const { idSeance } = parSeance.parse(requete.params);
    return pricing.listerPrix(pool, idSeance);
  });

  app.post('/api/pricing/seances/:idSeance/prix/calcul', { preHandler: exiger(calculer) }, async (requete) => {
    const { idSeance } = parSeance.parse(requete.params);
    const corps = z.object({ typeCourbe }).parse(requete.body);
    return enTransaction(pool, (tx) => pricing.calculerPrix(tx, auteur(requete), url, idSeance, corps.typeCourbe));
  });

  app.post('/api/pricing/seances/:idSeance/prix', { preHandler: exiger(calculer) }, async (requete, reponse) => {
    const { idSeance } = parSeance.parse(requete.params);
    const corps = z.object({ idTitre: identifiant, prixPiedCoupon: z.number().positive().max(1e12) }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => pricing.saisirPrix(tx, auteur(requete), url, { idSeance, ...corps })));
  });

  app.post('/api/pricing/seances/:idSeance/prix/validation', { preHandler: exiger(valider) }, async (requete) => {
    const { idSeance } = parSeance.parse(requete.params);
    const { ids } = selection.parse(requete.body);
    return enTransaction(pool, (tx) => pricing.validerPrix(tx, auteur(requete), idSeance, ids));
  });

  app.post('/api/pricing/seances/:idSeance/prix/rejet', { preHandler: exiger(valider) }, async (requete) => {
    const { idSeance } = parSeance.parse(requete.params);
    const corps = selection.extend({ motif }).parse(requete.body);
    return enTransaction(pool, (tx) => pricing.rejeterPrix(tx, auteur(requete), idSeance, corps.ids, corps.motif));
  });

  app.get('/api/pricing/ecarts-emetteur', { preHandler: exiger(consulter) }, async (requete) => {
    const { historique } = z.object({ historique: z.enum(['0', '1']).default('0') }).parse(requete.query);
    return pricing.listerSpreads(pool, historique === '1');
  });

  app.get('/api/pricing/emetteurs', { preHandler: exiger(consulter) }, async () => pricing.emetteursObligataires(pool));

  app.post('/api/pricing/ecarts-emetteur', { preHandler: exiger(calculer) }, async (requete, reponse) => {
    const s = z.object({ idEmetteur: identifiant, spread: z.number().min(-0.2).max(0.5), dateDebut: dateIso }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => pricing.enregistrerSpread(tx, auteur(requete), s)));
  });
}
