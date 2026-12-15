import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant } from '../http/schemas.js';
import * as tdb from '../portefeuille/tableauDeBord.js';
import { lecteur } from '../portefeuille/visibilite.js';

const filtre = z.object({
  date: dateIso.optional(),
  idClient: identifiant.optional(),
  idCompteTitre: identifiant.optional(),
  segment: z.enum(Object.keys(tdb.SEGMENTS) as [tdb.Segment, ...tdb.Segment[]]).optional(),
  devise: z.string().trim().length(3).toUpperCase().optional(),
});

const periode = filtre.extend({ debut: dateIso.optional(), fin: dateIso.optional() });

// Tableau de bord de l'accueil (EXF-111 à EXF-113, EXF-116, RGM-017) : situation consolidée sous le droit du Portefeuille SDB.
export function routesTableauDeBord({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('COMPTE.PORTEFEUILLE_SDB.CONSULTER');

  app.get('/api/tableau-de-bord', { preHandler: consulter }, async (requete) =>
    tdb.tableauDeBord(pool, lecteur(requete.session), filtre.parse(requete.query)));

  app.get('/api/tableau-de-bord/evolution', { preHandler: consulter }, async (requete) =>
    tdb.evolution(pool, lecteur(requete.session), periode.parse(requete.query)));

  app.get('/api/tableau-de-bord/cibles', { preHandler: consulter }, async (requete) => {
    const { recherche } = z.object({ recherche: z.string().trim().max(100).default('') }).parse(requete.query);
    return tdb.chercherCibles(pool, lecteur(requete.session), recherche);
  });

  app.get('/api/tableau-de-bord/devises', { preHandler: consulter }, async () => tdb.devises(pool));

  app.get('/api/tableau-de-bord/titres', { preHandler: exiger('REFERENTIEL.COURS.CONSULTER') }, async () => tdb.titresCotes(pool));

  app.get('/api/tableau-de-bord/cours', { preHandler: exiger('REFERENTIEL.COURS.CONSULTER') }, async (requete) => {
    const q = z.object({ idTitre: identifiant, debut: dateIso, fin: dateIso }).parse(requete.query);
    return tdb.coursTitre(pool, q.idTitre, q.debut, q.fin);
  });

  app.get('/api/tableau-de-bord/export', { preHandler: [consulter, exiger('COMPTE.MOUVEMENTS.EXPORTER')] }, async (requete, reponse) => {
    const { format, ...f } = filtre.extend({ format: z.enum(['pdf', 'xlsx']) }).parse(requete.query);
    const fichier = await enTransaction(pool, (tx) => tdb.exporterTableau(tx, auteur(requete), lecteur(requete.session), f, format));
    return reponse
      .header('Content-Type', fichier.type)
      .header('Content-Disposition', `attachment; filename="${fichier.nom}"`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, no-store')
      .send(fichier.contenu);
  });
}
