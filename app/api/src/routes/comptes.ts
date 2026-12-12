import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, page, parId, texte } from '../http/schemas.js';
import * as comptes from '../portefeuille/comptes.js';
import { syntheseCompte } from '../portefeuille/espaceClient.js';
import { exporterCompte } from '../portefeuille/export.js';
import * as sdb from '../portefeuille/sdb.js';
import { lecteur } from '../portefeuille/visibilite.js';

const filtreMouvements = z
  .object({
    du: dateIso.optional(),
    au: dateIso.optional(),
    sens: z.enum(['DEBIT', 'CREDIT']).optional(),
    idTitre: identifiant.optional(),
  })
  .refine((f) => !f.du || !f.au || f.du <= f.au, { message: 'La date de début dépasse la date de fin.', path: ['du'] });

// Comptes (FON-03, FON-05) : fiche, positions, soldes et mouvements en lecture seule, export CSV.
export function routesComptes({ app, pool, exiger, auteur }: Contexte) {
  const droit = exiger('COMPTE.FICHE.CONSULTER');

  app.get('/api/comptes', { preHandler: droit }, async (requete) => {
    const f = z.object({
      page, recherche: texte(100), statut: texte(32), typeCompte: texte(64), idClient: identifiant.optional(),
      tri: z.enum(['numero', 'ouverture']).default('numero'),
    }).parse(requete.query);
    return comptes.listerComptes(pool, lecteur(requete.session), f);
  });

  app.get('/api/comptes/filtres', { preHandler: droit }, async () => comptes.valeursFiltresComptes(pool));

  app.get('/api/comptes/:id', { preHandler: droit }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return comptes.ficheCompte(pool, lecteur(requete.session), id);
  });

  app.get('/api/comptes/:id/synthese', { preHandler: droit }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return syntheseCompte(pool, lecteur(requete.session), id);
  });

  app.get('/api/comptes/:id/mouvements-titres', { preHandler: droit }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const f = filtreMouvements.and(z.object({ page })).parse(requete.query);
    return comptes.mouvementsTitres(pool, lecteur(requete.session), id, f);
  });

  app.get('/api/comptes/:id/mouvements-especes', { preHandler: droit }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const f = filtreMouvements.and(z.object({ page })).parse(requete.query);
    return comptes.mouvementsEspeces(pool, lecteur(requete.session), id, f);
  });

  app.get('/api/comptes/:id/historique', { preHandler: droit }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { page: numero } = z.object({ page }).parse(requete.query);
    return comptes.historiqueCompte(pool, lecteur(requete.session), id, numero);
  });

  app.get('/api/comptes/:id/export/:nature', { preHandler: exiger('COMPTE.MOUVEMENTS.EXPORTER') }, async (requete, reponse) => {
    const { id, nature } = parId
      .extend({ nature: z.enum(['positions', 'mouvements-titres', 'mouvements-especes']) })
      .parse(requete.params);
    const filtre = filtreMouvements.parse(requete.query);
    const fichier = await enTransaction(pool, (tx) =>
      exporterCompte(tx, auteur(requete), lecteur(requete.session), id, nature, filtre),
    );
    return reponse
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${fichier.nomFichier.replace(/[^\w.-]/g, '_')}"`)
      .header('Cache-Control', 'no-store')
      .send(fichier.contenu);
  });

  // Portefeuille SDB (EXF-117, RGM-018) : titres conservés par la société, tous comptes confondus.
  const droitSdb = exiger('COMPTE.PORTEFEUILLE_SDB.CONSULTER');
  const perimetre = z.object({
    perimetre: z.enum(Object.keys(sdb.PERIMETRES) as [sdb.Perimetre, ...sdb.Perimetre[]]).default('CONSERVATION'),
  });

  app.get('/api/portefeuille-sdb', { preHandler: droitSdb }, async (requete) => {
    const { perimetre: p } = perimetre.parse(requete.query);
    return sdb.portefeuilleSdb(pool, p);
  });

  app.get('/api/portefeuille-sdb/titres/:id', { preHandler: droitSdb }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { perimetre: p } = perimetre.parse(requete.query);
    return sdb.extraitTitre(pool, lecteur(requete.session), id, p);
  });

  app.get('/api/portefeuille-sdb/export', { preHandler: [droitSdb, exiger('COMPTE.MOUVEMENTS.EXPORTER')] }, async (requete, reponse) => {
    const { perimetre: p } = perimetre.parse(requete.query);
    const fichier = await enTransaction(pool, (tx) => sdb.exporterPortefeuilleSdb(tx, auteur(requete), p));
    return reponse
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${fichier.nomFichier}"`)
      .header('Cache-Control', 'no-store')
      .send(fichier.contenu);
  });
}
