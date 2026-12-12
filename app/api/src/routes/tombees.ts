import { z } from 'zod';
import type { Contexte } from '../http/contexte.js';
import { dateIso } from '../http/schemas.js';
import * as tombees from '../referentiel/tombees.js';

const code = z.string().trim().min(1).max(64).optional();
const criteres = z.object({ du: dateIso, au: dateIso, typeTitre: code, typeMarche: code, modeAmortissement: code });

/** Calendrier des tombées de coupons (EXF-114, EXF-115) et bandeau des prochains paiements (EXF-040). */
export function routesTombees({ app, pool, exiger }: Contexte) {
  const consulter = exiger('REFERENTIEL.TITRES.CONSULTER');

  app.get('/api/tombees', { preHandler: consulter }, async (requete) => tombees.lister(pool, criteres.parse(requete.query)));

  app.get('/api/tombees/filtres', { preHandler: consulter }, async () => tombees.filtres(pool));

  // Bandeau de l'écran commun : toute session ouverte, comme l'en-tête des éditions.
  app.get('/api/tombees/bandeau', { preHandler: exiger() }, async () => tombees.bandeau(pool));
}
