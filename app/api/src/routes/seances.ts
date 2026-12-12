import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, parId } from '../http/schemas.js';
import * as resumes from '../tenue/resumeSeance.js';
import * as seances from '../tenue/seance.js';

const corpsMotif = z.object({ motif: z.string().trim().min(10, 'Motif de 10 caractères au moins').max(500) });

// Séance de bourse (CDC §5.1). L'état de la séance s'affiche dans l'en-tête pour tout utilisateur connecté (EXF-100).
export function routesSeances({ app, pool, exiger, auteur }: Contexte) {
  app.get('/api/seances/courante', { preHandler: exiger() }, async () => seances.seanceCourante(pool));

  app.get('/api/seances', { preHandler: exiger('SEANCE.CONSULTER') }, async () => seances.listerSeances(pool, 60));

  app.get('/api/seances/date-proposee', { preHandler: exiger('SEANCE.OUVRIR') }, async () => ({
    dateSeance: await seances.dateProposee(pool, new Date()),
  }));

  app.get('/api/seances/:id/conditions', { preHandler: exiger('SEANCE.CONSULTER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return seances.evaluerCloture(pool, id);
  });

  app.get('/api/seances/:id/controles', { preHandler: exiger('SEANCE.CONSULTER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return seances.controlesConserves(pool, id);
  });

  app.post('/api/seances', { preHandler: exiger('SEANCE.OUVRIR') }, async (requete, reponse) => {
    const corps = z.object({ dateSeance: dateIso }).parse(requete.body);
    const seance = await enTransaction(pool, (tx) => seances.ouvrirSeance(tx, auteur(requete), corps.dateSeance, new Date()));
    return reponse.status(201).send(seance);
  });

  app.post('/api/seances/:id/cloture', { preHandler: exiger('SEANCE.CLOTURER') }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const resultat = await enTransaction(pool, (tx) => seances.cloturerSeance(tx, auteur(requete), id));
    if (!resultat.autorisee) {
      return reponse.status(409).send({
        code: 'CLOTURE_NON_AUTORISEE',
        message: 'Clôture non autorisée : des conditions de clôture ne sont pas remplies (RGM-012).',
        conditions: resultat.conditions,
      });
    }
    return resultat;
  });

  app.post('/api/seances/:id/reouverture', { preHandler: exiger('SEANCE.ROUVRIR') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = corpsMotif.parse(requete.body);
    return enTransaction(pool, (tx) => seances.rouvrirSeance(tx, auteur(requete), id, corps.motif));
  });

  // Résumé de séance (EXF-102, RGM-013) : générer, éditer, valider, annuler la validation.
  app.get('/api/seances/:id/resume', { preHandler: exiger('SEANCE.CONSULTER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return resumes.lireResume(pool, id);
  });

  app.post('/api/seances/:id/resume', { preHandler: exiger('SEANCE.RESUME.GENERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => resumes.genererResume(tx, auteur(requete), id));
  });

  app.post('/api/seances/:id/resume/validation', { preHandler: exiger('SEANCE.RESUME.VALIDER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => resumes.validerResume(tx, auteur(requete), id));
  });

  app.post('/api/seances/:id/resume/annulation-validation', { preHandler: exiger('SEANCE.RESUME.VALIDER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = corpsMotif.parse(requete.body);
    return enTransaction(pool, (tx) => resumes.annulerValidation(tx, auteur(requete), id, corps.motif));
  });

  app.post('/api/seances/:id/resume/edition', { preHandler: exiger('SEANCE.CONSULTER') }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    await resumes.tracerEdition(pool, auteur(requete), id);
    return reponse.status(204).send();
  });
}
