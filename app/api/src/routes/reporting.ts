import { resolve } from 'node:path';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Depot } from '../documents/documents.js';
import type { Contexte } from '../http/contexte.js';
import { parId } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as biblio from '../reporting/bibliotheque.js';
import { FORMATS_EXPORT } from '../reporting/export.js';

const parCode = z.object({ code: z.string().trim().min(1).max(64) });
const corpsEdition = z.object({ parametres: z.record(z.string(), z.string().max(200)).default({}) });

const pdf = (reponse: FastifyReply, nom: string, contenu: Buffer, enLigne: boolean) =>
  reponse
    .header('Content-Type', 'application/pdf')
    .header('Content-Disposition', `${enLigne ? 'inline' : 'attachment'}; filename="${encodeURIComponent(nom)}"; filename*=UTF-8''${encodeURIComponent(nom)}`)
    .header('X-Content-Type-Options', 'nosniff')
    .header('Cache-Control', 'private, no-store')
    .send(contenu);

// Bibliothèque d'états et archive des éditions (EXF-260, EXF-264, EXF-265, CNF-004).
export function routesReporting({ app, pool, config, exiger, auteur }: Contexte) {
  const depot: Depot = { racine: resolve(process.cwd(), config.DOCUMENTS_RACINE), tailleMax: config.DOCUMENTS_TAILLE_MAX_MO * 1_048_576 };
  const consulter = exiger('REPORTING.CONSULTER');
  const editer = exiger('REPORTING.EDITER');

  app.get('/api/reporting/etats', { preHandler: consulter }, async (requete) => biblio.lireBibliotheque(pool, lecteur(requete.session)));

  app.put('/api/reporting/etats/:code/actif', { preHandler: exiger('REPORTING.ADMINISTRER') }, async (requete, reponse) => {
    const { code } = parCode.parse(requete.params);
    const { actif } = z.object({ actif: z.boolean() }).parse(requete.body);
    await enTransaction(pool, (tx) => biblio.activerEtat(tx, auteur(requete), code, actif));
    return reponse.status(204).send();
  });

  app.post('/api/reporting/etats/:code/apercu', { preHandler: editer }, async (requete, reponse) => {
    const { code } = parCode.parse(requete.params);
    const { parametres } = corpsEdition.parse(requete.body ?? {});
    const f = await biblio.apercu(pool, auteur(requete), lecteur(requete.session), code, parametres);
    return pdf(reponse, f.nom, f.contenu, true);
  });

  app.post('/api/reporting/etats/:code/editions', { preHandler: editer }, async (requete, reponse) => {
    const { code } = parCode.parse(requete.params);
    const { parametres } = corpsEdition.parse(requete.body ?? {});
    const e = await enTransaction(pool, (tx) => biblio.editer(tx, auteur(requete), lecteur(requete.session), depot, code, parametres));
    return reponse.status(201).send(e);
  });

  app.get('/api/reporting/editions', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      code: z.string().trim().max(64).optional(),
      critere: z.enum(biblio.CRITERES_EDITION).optional(),
      valeur: z.string().trim().min(1).max(128).optional(),
    }).parse(requete.query);
    const critere = f.critere && f.valeur ? { nom: f.critere, valeur: f.valeur } : null;
    return biblio.listerEditions(pool, lecteur(requete.session), { code: f.code || null, critere });
  });

  app.get('/api/reporting/editions/:id/fichier', { preHandler: consulter }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const { apercu } = z.object({ apercu: z.enum(['0', '1']).default('1') }).parse(requete.query);
    const f = await biblio.fichierEdition(pool, auteur(requete), lecteur(requete.session), depot, id);
    return pdf(reponse, f.nom, f.contenu, apercu === '1');
  });

  app.post('/api/reporting/editions/:id/reedition', { preHandler: editer }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const r = await enTransaction(pool, (tx) => biblio.reediter(tx, auteur(requete), lecteur(requete.session), depot, id));
    return reponse.status(201).send(r);
  });

  // Export Excel ou CSV et édition en masse (EXF-262).
  app.get('/api/reporting/seance-au', { preHandler: editer }, async (requete) => {
    const { date } = z.object({ date: z.iso.date() }).parse(requete.query);
    return { seance: await biblio.derniereSeanceAu(pool, date) };
  });

  app.post('/api/reporting/etats/:code/export', { preHandler: editer }, async (requete, reponse) => {
    const { code } = parCode.parse(requete.params);
    const { parametres, format } = corpsEdition.extend({ format: z.enum(FORMATS_EXPORT) }).parse(requete.body ?? {});
    const f = await biblio.exporter(pool, auteur(requete), lecteur(requete.session), code, parametres, format);
    return reponse
      .header('Content-Type', f.type)
      .header('Content-Disposition', `attachment; filename="${encodeURIComponent(f.nom)}"; filename*=UTF-8''${encodeURIComponent(f.nom)}`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, no-store')
      .send(f.contenu);
  });

  app.post('/api/reporting/etats/:code/masse', { preHandler: editer }, async (requete, reponse) => {
    const { code } = parCode.parse(requete.params);
    const corps = corpsEdition.extend({
      cible: z.union([
        z.object({ comptes: z.array(z.string().trim().min(1).max(50)).min(1).max(biblio.MASSE_MAX) }),
        z.object({ tous: z.literal(true), categorie: z.string().trim().max(16).nullish(), gestion: z.enum(['MANDAT', 'LIBRE']).nullish() }),
      ]),
    }).parse(requete.body ?? {});
    const r = await biblio.editerEnMasse(pool, auteur(requete), lecteur(requete.session), depot, code, corps.parametres, corps.cible);
    return reponse.status(201).send(r);
  });

  app.post('/api/reporting/editions/assemblage', { preHandler: consulter }, async (requete, reponse) => {
    const { ids } = z.object({ ids: z.array(z.number().int().positive()).min(1).max(biblio.MASSE_MAX) }).parse(requete.body ?? {});
    const f = await biblio.assemblerEditions(pool, auteur(requete), lecteur(requete.session), depot, ids);
    return pdf(reponse, f.nom, f.contenu, true);
  });
}
