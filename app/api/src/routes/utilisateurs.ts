import { z } from 'zod';
import * as admin from '../administration/utilisateurs.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, parId } from '../http/schemas.js';

const aujourdhui = () => new Date().toISOString().slice(0, 10);

export function routesUtilisateurs({ app, pool, exiger, auteur }: Contexte) {
  app.get('/api/utilisateurs', { preHandler: exiger('ADMIN.UTILISATEURS.CONSULTER') }, async () => admin.listerUtilisateurs(pool));

  app.post('/api/utilisateurs', { preHandler: exiger('ADMIN.UTILISATEURS.GERER') }, async (requete, reponse) => {
    const corps = z
      .object({
        login: z.string().trim().min(3).max(128).regex(/^[A-Za-z0-9._-]+$/, 'Lettres, chiffres, point, tiret ou souligné'),
        nom: z.string().trim().min(1).max(128),
        prenom: z.string().trim().max(128).nullish(),
        email: z.email().max(255).nullish(),
        fonction: z.string().trim().max(128).nullish(),
      })
      .parse(requete.body);
    const cree = await admin.creerUtilisateur(pool, auteur(requete), corps);
    return reponse.status(201).send(cree);
  });

  app.post('/api/utilisateurs/:id/mot-de-passe-provisoire', { preHandler: exiger('ADMIN.UTILISATEURS.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return admin.attribuerMotDePasseProvisoire(pool, auteur(requete), id);
  });

  app.post('/api/utilisateurs/:id/activation', { preHandler: exiger('ADMIN.UTILISATEURS.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = z.object({ actif: z.boolean(), motif: z.string().trim().min(5, 'Motif de 5 caractères au moins').max(500) }).parse(requete.body);
    await enTransaction(pool, (tx) => admin.changerActivation(tx, auteur(requete), id, corps.actif, corps.motif));
    return { ok: true };
  });

  app.put('/api/utilisateurs/:id/agence', { preHandler: exiger('ADMIN.UTILISATEURS.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = z.object({ idAgence: identifiant.nullable() }).parse(requete.body);
    await enTransaction(pool, (tx) => admin.rattacherAgence(tx, auteur(requete), id, corps.idAgence));
    return { ok: true };
  });

  // Rôles d'un utilisateur : relèvent des droits des rôles, pas de la gestion des comptes.
  app.post('/api/utilisateurs/:id/profils', { preHandler: exiger('ADMIN.ROLES.GERER') }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const corps = z.object({ codeProfil: z.string().trim().min(1).max(32), dateDebut: dateIso.optional() }).parse(requete.body);
    const r = await admin.affecterProfil(pool, auteur(requete), id, corps.codeProfil, corps.dateDebut ?? aujourdhui());
    return reponse.status(201).send(r);
  });

  app.post('/api/utilisateurs/:id/profils/:idAffectation/cloture', { preHandler: exiger('ADMIN.ROLES.GERER') }, async (requete) => {
    const { id, idAffectation } = z.object({ id: identifiant, idAffectation: identifiant }).parse(requete.params);
    const corps = z.object({ dateFin: dateIso.optional() }).parse(requete.body ?? {});
    await admin.cloturerAffectation(pool, auteur(requete), id, idAffectation, corps.dateFin ?? aujourdhui());
    return { ok: true };
  });
}
