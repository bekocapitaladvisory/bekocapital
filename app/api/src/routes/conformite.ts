import { z } from 'zod';
import * as alertes from '../conformite/alertes.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';

const drapeau = z.enum(['0', '1']).optional().transform((v) => (v === undefined ? undefined : v === '1'));

const filtre = z.object({
  statut: z.enum([...alertes.STATUTS, 'OUVERTES']).optional(),
  type: texte(64),
  recherche: texte(100),
  du: dateIso.optional(),
  au: dateIso.optional(),
  aMoi: drapeau,
  sansObjet: drapeau,
  reprises: drapeau,
});

const motif = z.string().trim().min(10).max(4000);

/** Corbeille d'alertes LAB-FT (EXF-242, vague F). */
export function routesConformite({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('CONFORMITE.ALERTES.CONSULTER');
  const traiter = exiger(alertes.DROIT_TRAITER);

  app.get('/api/conformite/alertes/compteurs', { preHandler: consulter }, async (requete) => alertes.compteurs(pool, requete.session!.uid));
  app.get('/api/conformite/alertes/options', { preHandler: consulter }, async () => alertes.options(pool));
  app.get('/api/conformite/alertes', { preHandler: consulter }, async (requete) => {
    const f = filtre.extend({ page }).parse(requete.query);
    return alertes.lister(pool, lecteur(requete.session), f);
  });
  app.get('/api/conformite/alertes/a-classer', { preHandler: traiter }, async (requete) =>
    alertes.ouvertesDuFiltre(pool, lecteur(requete.session), filtre.parse(requete.query)));
  app.get('/api/conformite/alertes/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return alertes.fiche(pool, lecteur(requete.session), id);
  });

  app.post('/api/conformite/alertes/:id/affecter', { preHandler: traiter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ idUtilisateur: identifiant, commentaire: optionnel(1000) }).parse(requete.body);
    return enTransaction(pool, (tx) => alertes.affecter(tx, auteur(requete), id, s.idUtilisateur, s.commentaire));
  });
  app.post('/api/conformite/alertes/:id/analyser', { preHandler: traiter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { note } = z.object({ note: motif }).parse(requete.body);
    return enTransaction(pool, (tx) => alertes.analyser(tx, auteur(requete), id, note));
  });
  app.post('/api/conformite/alertes/:id/decider', { preHandler: traiter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ decision: z.enum(alertes.DECISIONS), motif }).parse(requete.body);
    return enTransaction(pool, (tx) => alertes.decider(tx, auteur(requete), id, s.decision, s.motif));
  });
  app.post('/api/conformite/alertes/:id/rouvrir', { preHandler: traiter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ motif }).parse(requete.body);
    return enTransaction(pool, (tx) => alertes.rouvrir(tx, auteur(requete), id, s.motif));
  });
  app.post('/api/conformite/alertes/classer', { preHandler: traiter }, async (requete) => {
    const s = z.object({ ids: z.array(identifiant).min(1).max(alertes.CLASSEMENT_MAX), motif }).parse(requete.body);
    return enTransaction(pool, (tx) => alertes.classerEnMasse(tx, auteur(requete), s.ids, s.motif));
  });
}
