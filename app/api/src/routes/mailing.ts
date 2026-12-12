import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { parId } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as mailing from '../reporting/mailing.js';

const jourIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cible = z.union([
  z.object({ comptes: z.array(z.string().trim().min(1).max(50)).min(1).max(5000) }),
  z.object({
    tous: z.literal(true),
    categorie: z.string().trim().max(16).nullish(),
    gestion: z.enum(['MANDAT', 'LIBRE']).nullish(),
  }),
  z.object({ evenement: z.string().trim().min(1).max(64) }),
]);
const saisie = z.object({
  type: z.enum(mailing.TYPES_ENVOI),
  codeEtat: z.string().trim().max(64).nullish(),
  parametres: z.record(z.string(), z.string().max(200)).default({}),
  objet: z.string().trim().min(1).max(255),
  message: z.string().max(20_000).nullish(),
  cible,
  dateEnvoi: jourIso.nullish(),
  heureEnvoi: z.string().regex(/^\d{2}:\d{2}$/).nullish(),
});

// Mailing (EXF-270, EXF-271, EXD-017) : boîte d'envoi, envois, modèles.
export function routesMailing({ app, pool, config, exiger, auteur }: Contexte) {
  const consulter = exiger('MAILING.CONSULTER');
  const envoyer = exiger('MAILING.ENVOYER');

  app.get('/api/mailing/parametres', { preHandler: consulter }, async () => ({
    actif: config.MAILING === 'actif',
    transport: config.MAIL_TRANSPORT,
    redirection: config.MAIL_REDIRECTION ?? null,
    tentativesMax: mailing.TENTATIVES_MAX,
  }));

  app.get('/api/mailing/compteurs', { preHandler: consulter }, async () => mailing.compteurs(pool));

  app.get('/api/mailing/envois', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      onglet: z.enum(mailing.ONGLETS_MAILING).default('BOITE'),
      recherche: z.string().trim().max(100).optional(),
      page: z.coerce.number().int().positive().default(1),
    }).parse(requete.query);
    return mailing.lister(pool, { onglet: f.onglet, recherche: f.recherche || undefined, page: f.page });
  });

  app.get('/api/mailing/envois/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return mailing.fiche(pool, lecteur(requete.session), id);
  });

  app.post('/api/mailing/destinataires', { preHandler: envoyer }, async (requete) => {
    const c = cible.parse(requete.body);
    const { avecEtat } = z.object({ avecEtat: z.boolean().default(false) }).parse(requete.body ?? {});
    const d = await mailing.resoudreDestinataires(pool, lecteur(requete.session), c, { avecEtat });
    return {
      retenus: d.retenus.length,
      apercu: d.retenus.slice(0, 200).map((x) => ({ numero: x.numero, titulaire: x.titulaire, email: x.email, copie: x.copie })),
      sansAdresse: d.sansAdresse,
      autreMode: d.autreMode,
      inconnus: d.inconnus,
    };
  });

  app.post('/api/mailing/envois', { preHandler: envoyer }, async (requete, reponse) => {
    const s = saisie.parse(requete.body);
    const r = await enTransaction(pool, (tx) => mailing.programmer(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.status(201).send(r);
  });

  app.post('/api/mailing/envois/:id/annulation', { preHandler: envoyer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif } = z.object({ motif: z.string().trim().min(3).max(500) }).parse(requete.body);
    return enTransaction(pool, (tx) => mailing.annuler(tx, auteur(requete), id, motif));
  });

  app.post('/api/mailing/envois/:id/relance', { preHandler: envoyer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => mailing.relancer(tx, auteur(requete), id));
  });

  app.get('/api/mailing/modeles', { preHandler: consulter }, async () => mailing.listerModeles(pool));

  app.put('/api/mailing/modeles/:code', { preHandler: exiger('MAILING.ADMINISTRER') }, async (requete, reponse) => {
    const { code } = z.object({ code: z.string().trim().min(1).max(64) }).parse(requete.params);
    const s = z.object({
      objet: z.string().max(255).nullable(),
      message: z.string().max(20_000).nullable(),
      actif: z.boolean(),
    }).parse(requete.body);
    await enTransaction(pool, (tx) => mailing.modifierModele(tx, auteur(requete), code, s));
    return reponse.status(204).send();
  });
}
