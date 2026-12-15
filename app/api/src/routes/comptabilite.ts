import { resolve } from 'node:path';
import { z } from 'zod';
import * as affectations from '../compta/affectations.js';
import * as aNouveaux from '../compta/aNouveaux.js';
import * as compta from '../compta/comptabilite.js';
import * as etats from '../compta/etatsComptables.js';
import * as importSchemas from '../compta/importSchemas.js';
import { enTransaction } from '../db.js';
import type { Depot } from '../documents/documents.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';

const motif = z.object({ motif: z.string().trim().min(10).max(450) });
const montant = z.number().min(0).max(1e14).multipleOf(0.0001);

const compte = z.object({
  numero: z.string().trim().toUpperCase().regex(/^[0-9A-Z]{1,32}$/, 'Numéro de compte : chiffres et lettres, sans espace'),
  libelle: z.string().trim().min(1).max(255),
  abrege: optionnel(64),
  idCompteRattache: identifiant.nullish().transform((v) => v ?? null),
  natureCompte: optionnel(64),
  typeCompte: z.enum(compta.TYPES_COMPTE),
  actif: z.boolean().default(true),
});

const journal = z.object({
  code: z.string().trim().toUpperCase().regex(/^[0-9A-Z]{1,32}$/, 'Code de journal : chiffres et lettres, sans espace'),
  libelle: z.string().trim().min(1).max(255),
  typeJournal: z.enum(compta.TYPES_JOURNAL),
  idCompteContrepartie: identifiant.nullish().transform((v) => v ?? null),
});

const versionSchema = z.object({
  idTypeOperation: identifiant,
  libelle: z.string().trim().min(1).max(255),
  idJournal: identifiant,
  dateDebut: dateIso,
  lignes: z.array(z.object({
    idCompteGeneral: identifiant,
    idCompteNonResident: identifiant.nullish().transform((v) => v ?? null),
    sens: z.enum(['DEBIT', 'CREDIT']),
    composante: z.enum(compta.COMPOSANTES),
    libelle: optionnel(255),
  })).min(2).max(30),
});

const piece = z.object({
  idJournal: identifiant,
  dateEcriture: dateIso,
  libelle: z.string().trim().min(1).max(255),
  numeroPiece: optionnel(64),
  reference: optionnel(64),
  lignes: z.array(z.object({
    idCompteGeneral: identifiant, debit: montant.default(0), credit: montant.default(0), libelle: optionnel(255),
  })).min(1).max(200),
});

const periodeExport = z.object({ debut: dateIso, fin: dateIso });

const fichierCsv = z.object({ nomFichier: z.string().trim().min(1).max(255), contenu: z.string().min(1).max(900_000) });

const affectation = z.object({
  axe: z.enum(affectations.AXES),
  valeur: z.string().trim().min(1).max(64),
  resident: z.boolean().nullable(),
  composante: z.enum(affectations.COMPOSANTES_AFFECTABLES),
  idCompteGeneral: identifiant,
  dateDebut: dateIso,
});

const reprise = z.object({
  dateEcriture: dateIso,
  ventiler: z.boolean().default(true),
  fichier: z.object({ nomFichier: z.string().trim().min(1).max(255), contenu: z.string().min(1).max(2_000_000) }),
});

/** Module comptable : plan, journaux, périodes, schémas, pièces, pièces manuelles, exports vers Sage (EXF-250, EXF-251, vague F). */
export function routesComptabilite({ app, pool, config, exiger, auteur }: Contexte) {
  const depot: Depot = { racine: resolve(process.cwd(), config.DOCUMENTS_RACINE), tailleMax: config.DOCUMENTS_TAILLE_MAX_MO * 1_048_576 };
  const consulter = exiger('COMPTA.CONSULTER');
  const saisir = exiger('COMPTA.SAISIR');
  const valider = exiger('COMPTA.VALIDER');
  const parametrer = exiger('COMPTA.PARAMETRER');
  const cloturer = exiger('COMPTA.CLOTURER');

  app.get('/api/compta/compteurs', { preHandler: consulter }, async () => compta.compteurs(pool));
  app.get('/api/compta/options', { preHandler: consulter }, async () => compta.options(pool));
  app.get('/api/compta/controles', { preHandler: consulter }, async () => compta.controles(pool));

  // Plan de comptes et journaux
  app.get('/api/compta/comptes', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      page, recherche: texte(100), classe: z.string().regex(/^\d$/).optional(), type: z.enum(compta.TYPES_COMPTE).optional(),
      inactifs: z.enum(['0', '1']).default('0').transform((v) => v === '1'),
    }).parse(requete.query);
    return compta.listerComptes(pool, f);
  });
  app.post('/api/compta/comptes', { preHandler: parametrer }, async (requete, reponse) => {
    const s = compte.parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => compta.enregistrerCompte(tx, auteur(requete), null, s)));
  });
  app.put('/api/compta/comptes/:id', { preHandler: parametrer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = compte.parse(requete.body);
    return enTransaction(pool, (tx) => compta.enregistrerCompte(tx, auteur(requete), id, s));
  });

  app.get('/api/compta/journaux', { preHandler: consulter }, async () => compta.listerJournaux(pool));
  app.post('/api/compta/journaux', { preHandler: parametrer }, async (requete, reponse) => {
    const s = journal.parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => compta.enregistrerJournal(tx, auteur(requete), null, s)));
  });
  app.put('/api/compta/journaux/:id', { preHandler: parametrer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = journal.parse(requete.body);
    return enTransaction(pool, (tx) => compta.enregistrerJournal(tx, auteur(requete), id, s));
  });

  // Périodes
  app.get('/api/compta/periodes', { preHandler: consulter }, async (requete) => {
    const { exercice } = z.object({ exercice: z.coerce.number().int().min(2000).max(2100) }).parse(requete.query);
    return compta.listerPeriodes(pool, exercice);
  });
  app.post('/api/compta/exercices', { preHandler: parametrer }, async (requete, reponse) => {
    const { exercice } = z.object({ exercice: z.number().int().min(2000).max(2100) }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => compta.ouvrirExercice(tx, auteur(requete), exercice)));
  });
  app.post('/api/compta/periodes/:id/cloturer', { preHandler: cloturer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => compta.cloturerPeriode(tx, auteur(requete), id));
  });
  app.post('/api/compta/periodes/:id/rouvrir', { preHandler: cloturer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => compta.rouvrirPeriode(tx, auteur(requete), id, m));
  });

  // Schémas
  app.get('/api/compta/schemas', { preHandler: consulter }, async (requete) => {
    const f = z.object({ recherche: texte(100), historique: z.enum(['0', '1']).default('0').transform((v) => v === '1') }).parse(requete.query);
    return compta.listerSchemas(pool, f);
  });
  app.get('/api/compta/schemas/manquants', { preHandler: consulter }, async () => compta.typesSansSchema(pool));
  app.post('/api/compta/schemas', { preHandler: parametrer }, async (requete, reponse) => {
    const v = versionSchema.parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => compta.enregistrerVersionSchema(tx, auteur(requete), v)));
  });
  app.get('/api/compta/schemas/export', { preHandler: consulter }, async (_requete, reponse) =>
    reponse
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="schemas-comptables.csv"')
      .header('Cache-Control', 'no-store')
      .send(await importSchemas.exporter(pool)));
  app.post('/api/compta/schemas/import', { preHandler: parametrer, bodyLimit: 1_000_000 }, async (requete, reponse) => {
    const f = fichierCsv.parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => importSchemas.importer(tx, auteur(requete), f.nomFichier, f.contenu)));
  });

  // Affectations par axe (Q-96)
  app.get('/api/compta/affectations', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      historique: z.enum(['0', '1']).default('0').transform((v) => v === '1'), axe: z.enum(affectations.AXES).optional(),
    }).parse(requete.query);
    return affectations.lister(pool, f);
  });
  app.get('/api/compta/affectations/valeurs', { preHandler: consulter }, async () => affectations.valeursAxes(pool));
  app.post('/api/compta/affectations', { preHandler: parametrer }, async (requete, reponse) => {
    const s = affectation.parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => affectations.enregistrer(tx, auteur(requete), s)));
  });
  app.post('/api/compta/affectations/:id/terminer', { preHandler: parametrer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { dateFin } = z.object({ dateFin: dateIso }).parse(requete.body);
    return enTransaction(pool, (tx) => affectations.terminer(tx, auteur(requete), id, dateFin));
  });

  // Pièces
  app.get('/api/compta/pieces', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      page, statut: z.enum(compta.STATUTS_PIECE).optional(), origine: z.enum(compta.ORIGINES).optional(), idJournal: identifiant.optional(),
      debut: dateIso.optional(), fin: dateIso.optional(), compte: z.string().trim().regex(/^[0-9A-Za-z]{1,32}$/).optional(), recherche: texte(100),
    }).parse(requete.query);
    return compta.listerPieces(pool, f);
  });
  app.get('/api/compta/pieces/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return compta.fichePiece(pool, lecteur(requete.session), id);
  });
  app.post('/api/compta/pieces', { preHandler: saisir }, async (requete, reponse) => {
    const s = piece.parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => compta.creerPiece(tx, auteur(requete), s)));
  });
  app.put('/api/compta/pieces/:id', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = piece.parse(requete.body);
    return enTransaction(pool, (tx) => compta.modifierPiece(tx, auteur(requete), id, s));
  });
  app.delete('/api/compta/pieces/:id', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => compta.supprimerPiece(tx, auteur(requete), id));
  });
  app.post('/api/compta/pieces/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => compta.validerPiece(tx, auteur(requete), id));
  });
  app.post('/api/compta/pieces/:id/contrepasser', { preHandler: saisir }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const c = motif.extend({ dateEcriture: dateIso }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => compta.contrePasserPiece(tx, auteur(requete), id, c)));
  });

  // Reprise des soldes de Sage (à-nouveaux, Q-88)
  app.post('/api/compta/a-nouveaux/apercu', { preHandler: saisir, bodyLimit: 3_000_000 }, async (requete) =>
    aNouveaux.pourEcran(await aNouveaux.apercu(pool, lecteur(requete.session), reprise.parse(requete.body))));
  app.post('/api/compta/a-nouveaux', { preHandler: saisir, bodyLimit: 3_000_000 }, async (requete, reponse) => {
    const r = reprise.parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => aNouveaux.creer(tx, auteur(requete), lecteur(requete.session), r)));
  });

  // Exports vers Sage
  app.get('/api/compta/exports', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, statut: z.enum(compta.STATUTS_LOT).default('EN_ATTENTE') }).parse(requete.query);
    return compta.listerLots(pool, f);
  });
  app.get('/api/compta/exports/apercu', { preHandler: consulter }, async (requete) => {
    const p = periodeExport.parse(requete.query);
    return compta.apercuExport(pool, p.debut, p.fin);
  });
  app.get('/api/compta/exports/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return compta.ficheLot(pool, id);
  });
  app.post('/api/compta/exports', { preHandler: saisir }, async (requete, reponse) => {
    const s = periodeExport.extend({ libelle: optionnel(255) }).parse(requete.body);
    return reponse.code(201).send(await enTransaction(pool, (tx) => compta.creerLot(tx, auteur(requete), s)));
  });
  app.post('/api/compta/exports/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => compta.validerLot(tx, auteur(requete), depot, id));
  });
  app.post('/api/compta/exports/:id/annuler', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => compta.annulerLot(tx, auteur(requete), id, m));
  });
  app.get('/api/compta/exports/:id/fichier', { preHandler: consulter }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const f = await compta.fichierLot(pool, auteur(requete), depot, id);
    return reponse
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${encodeURIComponent(f.nom)}"; filename*=UTF-8''${encodeURIComponent(f.nom)}`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, no-store')
      .send(f.contenu);
  });

  // États comptables à l'écran ; leur PDF et leur export passent par la bibliothèque (codes COMPTA_*).
  const critereEtat = z.object({
    debut: dateIso, fin: dateIso,
    compte: z.string().trim().regex(/^[0-9A-Z]{1,32}$/i, 'Compte : chiffres et lettres, sans espace').optional().or(z.literal('').transform(() => undefined)),
    idJournal: identifiant.optional(),
    regroupement: z.coerce.number().int().min(0).max(8).optional(),
  });
  app.get('/api/compta/etats/balance', { preHandler: consulter }, async (requete) =>
    etats.balanceGenerale(pool, critereEtat.parse(requete.query)));
  app.get('/api/compta/etats/grand-livre', { preHandler: consulter }, async (requete) =>
    etats.grandLivre(pool, lecteur(requete.session), critereEtat.parse(requete.query)));
  app.get('/api/compta/etats/balance-tiers', { preHandler: consulter }, async (requete) =>
    etats.balanceTiers(pool, lecteur(requete.session), critereEtat.parse(requete.query)));
  app.get('/api/compta/etats/journal', { preHandler: consulter }, async (requete) =>
    etats.journal(pool, lecteur(requete.session), critereEtat.parse(requete.query)));
}
