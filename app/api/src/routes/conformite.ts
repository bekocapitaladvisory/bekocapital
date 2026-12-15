import { resolve } from 'node:path';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import * as alertes from '../conformite/alertes.js';
import * as declarations from '../conformite/declarations.js';
import * as filtrage from '../conformite/filtrage.js';
import * as doc from '../documents/documents.js';
import { ErreurMetier } from '../erreurs.js';
import * as historiques from '../conformite/historiques.js';
import * as inities from '../conformite/inities.js';
import * as listes from '../conformite/listes.js';
import * as surveillance from '../conformite/surveillance.js';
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
export function routesConformite(ctx: Contexte) {
  const { app, pool, exiger, auteur, config } = ctx;
  const consulter = exiger('CONFORMITE.ALERTES.CONSULTER');
  const traiter = exiger(alertes.DROIT_TRAITER);
  const depot: doc.Depot = { racine: resolve(process.cwd(), config.DOCUMENTS_RACINE), tailleMax: config.DOCUMENTS_TAILLE_MAX_MO * 1_048_576 };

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
    return enTransaction(pool, (tx) => (s.decision === 'DECLARATION'
      ? declarations.declarer(tx, auteur(requete), id, s.motif)
      : alertes.decider(tx, auteur(requete), id, s.decision, s.motif)));
  });
  app.post('/api/conformite/alertes/:id/rouvrir', { preHandler: traiter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ motif }).parse(requete.body);
    return enTransaction(pool, (tx) => declarations.rouvrirAlerte(tx, auteur(requete), id, s.motif));
  });
  app.post('/api/conformite/alertes/:id/pieces', { preHandler: traiter, bodyLimit: depot.tailleMax }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const m = metaPiece.parse(requete.query);
    const contenu = fichier(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => alertes.verserPiece(tx, auteur(requete), depot, id, m, contenu)));
  });
  app.get('/api/conformite/documents/:id/fichier', { preHandler: consulter }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const { apercu } = z.object({ apercu: z.enum(['0', '1']).default('0') }).parse(requete.query);
    const f = await doc.lireFichierConfidentiel(pool, auteur(requete), depot, id);
    return envoyer(reponse, f.nom, f.typeMime, f.contenu, apercu === '1' && doc.APERCU.has(f.typeMime));
  });
  app.post('/api/conformite/alertes/classer', { preHandler: traiter }, async (requete) => {
    const s = z.object({ ids: z.array(identifiant).min(1).max(alertes.CLASSEMENT_MAX), motif }).parse(requete.body);
    return enTransaction(pool, (tx) => alertes.classerEnMasse(tx, auteur(requete), s.ids, s.motif));
  });

  routesVigilance(ctx, consulter, traiter);
  routesHistoriques(ctx, consulter);
  routesDeclarations(ctx, consulter, traiter, depot);
}

const metaPiece = z.object({ nomFichier: z.string().trim().min(1).max(255), observations: optionnel(1000) });

const fichier = (corps: unknown): Buffer => {
  if (!Buffer.isBuffer(corps)) throw new ErreurMetier(415, 'FICHIER_ATTENDU', 'Le fichier s’envoie tel quel (application/octet-stream).');
  return corps;
};

const envoyer = (reponse: FastifyReply, nom: string, typeMime: string, contenu: Buffer, enLigne: boolean) => reponse
  .header('Content-Type', typeMime)
  .header('Content-Disposition', `${enLigne ? 'inline' : 'attachment'}; filename="${encodeURIComponent(nom)}"; filename*=UTF-8''${encodeURIComponent(nom)}`)
  .header('X-Content-Type-Options', 'nosniff')
  .header('Cache-Control', 'private, no-store')
  .send(contenu);

/** Déclarations de soupçon à l'ANIF (EXF-240, EXF-242, Q-94). */
function routesDeclarations(
  { app, pool, auteur }: Contexte, consulter: ReturnType<Contexte['exiger']>, traiter: ReturnType<Contexte['exiger']>, depot: doc.Depot,
) {
  app.get('/api/conformite/declarations/compteurs', { preHandler: consulter }, async () => declarations.compteurs(pool));
  app.get('/api/conformite/declarations', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, statut: z.enum(declarations.STATUTS).optional(), recherche: texte(100) }).parse(requete.query);
    return declarations.lister(pool, lecteur(requete.session), f);
  });
  app.get('/api/conformite/declarations/:id', { preHandler: consulter }, async (requete) =>
    declarations.fiche(pool, lecteur(requete.session), parId.parse(requete.params).id));
  app.get('/api/conformite/declarations/:id/fiche', { preHandler: consulter }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const f = await declarations.apercu(pool, lecteur(requete.session), id);
    return envoyer(reponse, f.nom, 'application/pdf', f.contenu, true);
  });
  app.put('/api/conformite/declarations/:id', { preHandler: traiter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { expose } = z.object({ expose: z.string().trim().min(10).max(20_000) }).parse(requete.body);
    return enTransaction(pool, (tx) => declarations.rediger(tx, auteur(requete), lecteur(requete.session), id, expose));
  });
  app.post('/api/conformite/declarations/:id/transmettre', { preHandler: traiter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { dateDeclaration } = z.object({ dateDeclaration: dateIso }).parse(requete.body);
    return enTransaction(pool, (tx) => declarations.transmettre(tx, auteur(requete), lecteur(requete.session), depot, id, dateDeclaration));
  });
  app.post('/api/conformite/declarations/:id/annuler', { preHandler: traiter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ motif }).parse(requete.body);
    return enTransaction(pool, (tx) => declarations.annuler(tx, auteur(requete), lecteur(requete.session), id, s.motif));
  });
  app.post('/api/conformite/declarations/:id/pieces', { preHandler: traiter, bodyLimit: depot.tailleMax }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const m = metaPiece.parse(requete.query);
    const contenu = fichier(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) =>
      declarations.verserPiece(tx, auteur(requete), lecteur(requete.session), depot, id, m, contenu)));
  });
}

const filtreHistorique = z.object({
  du: dateIso.optional(),
  au: dateIso.optional(),
  recherche: texte(100),
  montant: z.coerce.number().nonnegative().max(1e15).optional(),
  delai: z.coerce.number().int().min(0).max(3650).optional(),
  sens: z.enum(['APPORT', 'RETRAIT']).optional(),
});

/** Historiques des transactions LAB-FT (EXF-240, EXF-241, Q-93). */
function routesHistoriques({ app, pool, auteur }: Contexte, consulter: ReturnType<Contexte['exiger']>) {
  const historique = z.object({ historique: z.enum(historiques.HISTORIQUES) });
  app.get('/api/conformite/historiques/parametres', { preHandler: consulter }, async () => historiques.parametres(pool));
  app.get('/api/conformite/historiques/:historique', { preHandler: consulter }, async (requete) => {
    const { historique: h } = historique.parse(requete.params);
    return historiques.lister(pool, lecteur(requete.session), h, filtreHistorique.extend({ page }).parse(requete.query));
  });
  app.get('/api/conformite/historiques/:historique/export', { preHandler: consulter }, async (requete, reponse) => {
    const { historique: h } = historique.parse(requete.params);
    const f = filtreHistorique.parse(requete.query);
    const r = await enTransaction(pool, (tx) => historiques.exporter(tx, auteur(requete), lecteur(requete.session), h, f));
    return reponse
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${r.nom}"`)
      .header('Cache-Control', 'no-store')
      .send(r.contenu);
  });
}

const mesures = z.object({ page, enCours: drapeau, recherche: texte(100), idClient: identifiant.optional() });
const periode = { dateDebut: dateIso.nullish(), dateFin: dateIso.nullish(), motif };

const saisieEntree = z.object({
  type: z.enum(['PP', 'PM']),
  nom: z.string().trim().min(2).max(512),
  autresNoms: optionnel(4000),
  datesNaissance: optionnel(255),
  lieuNaissance: optionnel(255),
  typePiece: optionnel(64),
  numeroPiece: optionnel(128),
  idPays: identifiant.nullish().transform((v) => v ?? null),
  profession: optionnel(255),
  reference: optionnel(128),
  dateInscription: dateIso.nullish().transform((v) => v ?? null),
  commentaire: optionnel(4000),
});

/** Surveillance, interdiction d'opérer, listes, pays à risque et filtrage (EXF-240, EXF-241, Q-92). */
function routesVigilance({ app, pool, exiger, auteur }: Contexte, consulter: ReturnType<Contexte['exiger']>, traiter: ReturnType<Contexte['exiger']>) {
  const gererSurveillance = exiger(surveillance.DROIT_GERER);
  const gererListes = exiger(listes.DROIT_GERER);

  // Surveillance et interdiction d'opérer
  app.get('/api/conformite/surveillance/compteurs', { preHandler: consulter }, async () => ({
    ...(await surveillance.compteurs(pool)), ...(await filtrage.compteurs(pool)),
  }));
  app.get('/api/conformite/surveillance/types', { preHandler: consulter }, async () => surveillance.typesInterdisables(pool));
  app.get('/api/conformite/clients/:id/mesures', { preHandler: consulter }, async (requete) =>
    surveillance.mesuresDuClient(pool, parId.parse(requete.params).id));
  app.get('/api/conformite/clients', { preHandler: consulter }, async (requete) =>
    surveillance.chercherClients(pool, lecteur(requete.session), z.object({ recherche: texte(100) }).parse(requete.query).recherche));
  app.get('/api/conformite/surveillances', { preHandler: consulter }, async (requete) =>
    surveillance.listerSurveillances(pool, lecteur(requete.session), mesures.parse(requete.query)));
  app.get('/api/conformite/interdictions', { preHandler: consulter }, async (requete) =>
    surveillance.listerInterdictions(pool, lecteur(requete.session), mesures.parse(requete.query)));
  app.post('/api/conformite/surveillances', { preHandler: gererSurveillance }, async (requete, reponse) => {
    const s = z.object({ idClient: identifiant, ...periode }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => surveillance.placerSousSurveillance(tx, auteur(requete), lecteur(requete.session), s)));
  });
  app.post('/api/conformite/interdictions', { preHandler: gererSurveillance }, async (requete, reponse) => {
    const s = z.object({ idClient: identifiant, types: z.array(z.string().trim().min(1).max(64)).max(50), ...periode }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => surveillance.interdire(tx, auteur(requete), lecteur(requete.session), s)));
  });
  for (const [chemin, mesure] of [['surveillances', 'SURVEILLANCE'], ['interdictions', 'INTERDICTION']] as const) {
    app.post(`/api/conformite/${chemin}/:id/lever`, { preHandler: gererSurveillance }, async (requete) => {
      const { id } = parId.parse(requete.params);
      const s = z.object({ motif }).parse(requete.body);
      return enTransaction(pool, (tx) => surveillance.lever(tx, auteur(requete), lecteur(requete.session), mesure, id, s.motif));
    });
  }

  // Listes et inscrits
  app.get('/api/conformite/listes', { preHandler: consulter }, async () => listes.listerListes(pool));
  app.post('/api/conformite/listes', { preHandler: gererListes }, async (requete, reponse) => {
    const s = z.object({
      code: z.string().trim().min(2).max(32).regex(/^[A-Za-z0-9_-]+$/, 'Lettres, chiffres, tiret ou souligné'),
      libelle: z.string().trim().min(2).max(255), type: z.enum(listes.TYPES_LISTE), source: optionnel(255), dateVersion: dateIso,
    }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => listes.creerListe(tx, auteur(requete), s)));
  });
  app.put('/api/conformite/listes/:id', { preHandler: gererListes }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ libelle: z.string().trim().min(2).max(255), source: optionnel(255), actif: z.boolean() }).parse(requete.body);
    return enTransaction(pool, (tx) => listes.modifierListe(tx, auteur(requete), id, s));
  });
  app.post('/api/conformite/listes/:id/versions', { preHandler: gererListes, bodyLimit: 20_000_000 }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ dateVersion: dateIso, contenu: z.string().min(1).max(19_000_000), nomFichier: z.string().trim().min(1).max(255) }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => listes.importerVersion(tx, auteur(requete), id, s)));
  });
  app.get('/api/conformite/listes/:id/inscrits', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return listes.listerEntrees(pool, id, z.object({ page, recherche: texte(100), radiees: drapeau }).parse(requete.query));
  });
  app.post('/api/conformite/listes/:id/inscrits', { preHandler: gererListes }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const s = saisieEntree.parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => listes.ajouterEntree(tx, auteur(requete), id, s)));
  });
  app.put('/api/conformite/inscrits/:id', { preHandler: gererListes }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = saisieEntree.parse(requete.body);
    return enTransaction(pool, (tx) => listes.modifierEntree(tx, auteur(requete), id, s));
  });
  app.post('/api/conformite/inscrits/:id/radier', { preHandler: gererListes }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ date: dateIso, motif }).parse(requete.body);
    return enTransaction(pool, (tx) => listes.radierEntree(tx, auteur(requete), id, s.date, s.motif));
  });

  // Pays, fonctions et secteurs à risque
  app.get('/api/conformite/elements-risque', { preHandler: consulter }, async (requete) =>
    listes.listerElements(pool, z.object({ enCours: drapeau }).parse(requete.query).enCours ?? true));
  app.get('/api/conformite/elements-risque/options', { preHandler: consulter }, async () => listes.optionsElements(pool));
  app.get('/api/conformite/elements-risque/:id/clients', { preHandler: consulter }, async (requete) =>
    listes.clientsDeLElement(pool, lecteur(requete.session), parId.parse(requete.params).id));
  app.post('/api/conformite/elements-risque', { preHandler: gererListes }, async (requete, reponse) => {
    const s = z.object({
      type: z.enum(listes.TYPES_ELEMENT), idPays: identifiant.nullish().transform((v) => v ?? null), valeur: optionnel(64),
      cause: z.string().trim().min(5).max(900), dateDebut: dateIso, dateFin: dateIso.nullish().transform((v) => v ?? null),
    }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => listes.ajouterElement(tx, auteur(requete), s)));
  });
  app.post('/api/conformite/elements-risque/:id/terminer', { preHandler: gererListes }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ dateFin: dateIso, cause: z.string().trim().min(5).max(500) }).parse(requete.body);
    return enTransaction(pool, (tx) => listes.terminerElement(tx, auteur(requete), id, s.dateFin, s.cause));
  });

  // Registre des initiés
  app.get('/api/conformite/inities', { preHandler: consulter }, async (requete) => {
    const f = z.object({ enCours: drapeau, recherche: texte(100) }).parse(requete.query);
    return inities.lister(pool, lecteur(requete.session), { enCours: f.enCours ?? true, recherche: f.recherche });
  });
  app.get('/api/conformite/inities/titres', { preHandler: consulter }, async (requete) =>
    inities.chercherTitres(pool, z.object({ recherche: texte(100) }).parse(requete.query).recherche));
  app.post('/api/conformite/inities', { preHandler: gererListes }, async (requete, reponse) => {
    const s = z.object({
      idClient: identifiant, idTitre: identifiant, fonction: optionnel(255), dateDebut: dateIso, dateFin: dateIso.nullish().transform((v) => v ?? null),
    }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => inities.inscrire(tx, auteur(requete), lecteur(requete.session), s)));
  });
  app.post('/api/conformite/inities/:id/terminer', { preHandler: gererListes }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ dateFin: dateIso, motif: z.string().trim().min(5).max(500) }).parse(requete.body);
    return enTransaction(pool, (tx) => inities.terminer(tx, auteur(requete), id, s.dateFin, s.motif));
  });

  // Filtrage et correspondances
  app.get('/api/conformite/correspondances', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, decision: z.enum([...filtrage.DECISIONS, 'EN_ATTENTE', 'DECIDEE']).optional(), recherche: texte(100), idClient: identifiant.optional() })
      .parse(requete.query);
    return filtrage.listerCorrespondances(pool, lecteur(requete.session), f);
  });
  app.get('/api/conformite/filtrages', { preHandler: consulter }, async (requete) =>
    filtrage.listerFiltrages(pool, lecteur(requete.session), z.object({ page }).parse(requete.query).page));
  app.post('/api/conformite/filtrages', { preHandler: gererListes }, async (requete) => {
    const s = z.object({ idsTiers: z.array(identifiant).min(1).max(1000).optional() }).parse(requete.body ?? {});
    return enTransaction(pool, (tx) => filtrage.filtrer(tx, auteur(requete), { idsTiers: s.idsTiers, declencheur: 'MANUEL' }));
  });
  app.post('/api/conformite/correspondances/:id/decider', { preHandler: traiter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ decision: z.enum(filtrage.DECISIONS), commentaire: motif }).parse(requete.body);
    return enTransaction(pool, (tx) => filtrage.decider(tx, auteur(requete), id, s.decision, s.commentaire));
  });
}
