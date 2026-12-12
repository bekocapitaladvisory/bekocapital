import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import * as editions from '../marche/editionsOrdres.js';
import * as executions from '../marche/executions.js';
import * as ordres from '../marche/ordres.js';
import * as ordresGroupes from '../marche/ordresGroupes.js';
import * as suspensReglement from '../marche/suspensReglement.js';
import { lecteur } from '../portefeuille/visibilite.js';

const motif = z.object({ motif: z.string().trim().min(10).max(450) });
const heure = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Heure attendue au format HH:MM').nullish().transform((v) => v ?? null);
const quantite = z.number().int().positive().max(1e12);
const cours = z.number().positive().max(1e12);

const estimation = z.object({
  idCompteTitre: identifiant,
  idTitre: identifiant,
  sens: z.enum(ordres.SENS),
  typeOrdre: z.enum(ordres.TYPES_ORDRE),
  quantite,
  coursLimite: cours.nullish().transform((v) => v ?? null),
});

const saisie = estimation.extend({
  validite: z.enum(ordres.VALIDITES),
  dateValidite: dateIso.nullish().transform((v) => v ?? null),
  canalReception: z.enum(ordres.CANAUX),
  heureReception: heure,
  reference: optionnel(64),
  observation: optionnel(4000),
});

const transmission = z.object({
  modeTransmission: z.enum(ordres.MODES_TRANSMISSION),
  referenceMarche: optionnel(64),
});

const execution = z.object({
  dateExecution: dateIso.nullish().transform((v) => v ?? null),
  heure,
  quantite,
  cours,
  referenceMarche: z.string().trim().min(1).max(64),
  contrepartie: optionnel(128),
});

const periode = z
  .object({ du: dateIso, au: dateIso, format: z.enum(['ECRAN', 'CSV']).default('ECRAN') })
  .refine((p) => p.du <= p.au, { message: 'La date de début dépasse la date de fin.', path: ['du'] });

const fichier = z.object({
  nomFichier: z.string().trim().min(1).max(255),
  contenu: z.string().min(1).max(2_000_000),
});

/** Ordres de bourse, exécutions et transactions (EXF-160 à EXF-164, EXF-178, RGM-050 à RGM-054). */
export function routesOrdres({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('ORDRE.BOURSE.CONSULTER');
  const creer = exiger('ORDRE.BOURSE.CREER');
  const valider = exiger('ORDRE.BOURSE.VALIDER');
  const transmettre = exiger('ORDRE.BOURSE.TRANSMETTRE');
  const saisirExecution = exiger('ORDRE.EXECUTION.SAISIR');
  const validerExecution = exiger('ORDRE.EXECUTION.VALIDER');

  app.get('/api/ordres', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      page, onglet: z.enum(ordres.ONGLETS).default('A_VALIDER'), recherche: texte(100), idCompte: identifiant.optional(),
    }).parse(requete.query);
    return ordres.lister(pool, lecteur(requete.session), f);
  });

  app.get('/api/ordres/compteurs', { preHandler: consulter }, async (requete) => ordres.compteurs(pool, lecteur(requete.session)));

  app.get('/api/ordres/options', { preHandler: consulter }, async () => ordres.options(pool));

  app.get('/api/ordres/comptes', { preHandler: creer }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return ordres.comptesSaisissables(pool, lecteur(requete.session), recherche);
  });

  app.post('/api/ordres/estimation', { preHandler: creer }, async (requete) => {
    const d = estimation.parse(requete.body);
    return ordres.estimer(pool, lecteur(requete.session), d);
  });

  app.post('/api/ordres', { preHandler: creer }, async (requete, reponse) => {
    const s = saisie.parse(requete.body);
    const r = await enTransaction(pool, (tx) => ordres.saisir(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  // Exécutions et transactions, déclarées avant /api/ordres/:id.
  app.get('/api/ordres/transactions', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      page, onglet: z.enum(executions.ONGLETS_TRANSACTION).default('EN_ATTENTE'), recherche: texte(100), idCompte: identifiant.optional(),
    }).parse(requete.query);
    return executions.listerTransactions(pool, lecteur(requete.session), f);
  });

  app.get('/api/ordres/transactions/compteurs', { preHandler: consulter }, async (requete) =>
    executions.compteursTransactions(pool, lecteur(requete.session)));

  app.get('/api/ordres/transactions/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return executions.ficheTransaction(pool, lecteur(requete.session), id);
  });

  app.post('/api/ordres/transactions/:id/valider', { preHandler: validerExecution }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => executions.validerTransaction(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/ordres/transactions/:id/rejeter', { preHandler: validerExecution }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => executions.rejeterTransaction(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/ordres/transactions/:id/annuler', { preHandler: saisirExecution }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => executions.annulerExecution(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.get('/api/ordres/imports', { preHandler: saisirExecution }, async (requete) => {
    const { page: p } = z.object({ page }).parse(requete.query);
    return executions.listerLots(pool, p);
  });

  app.get('/api/ordres/imports/format', { preHandler: saisirExecution }, async () => executions.formatImport(pool));

  app.post('/api/ordres/imports', { preHandler: saisirExecution, bodyLimit: 3_000_000 }, async (requete, reponse) => {
    const f = fichier.parse(requete.body);
    const r = await enTransaction(pool, (tx) => executions.importerExecutions(tx, auteur(requete), f));
    return reponse.code(201).send(r);
  });

  // Éditions (EXF-160, EXF-164) : l'aperçu ne trace rien, chaque tirage d'un document client est inscrit au journal.
  const fichierCsv = (reponse: FastifyReply, nom: string, contenu: string) =>
    reponse
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${nom}"`)
      .header('Cache-Control', 'no-store')
      .send(contenu);

  app.get('/api/ordres/editions/carnet', { preHandler: consulter }, async (requete, reponse) => {
    const { format, ...c } = periode.and(z.object({
      etat: z.enum(editions.ETATS_CARNET).default('EN_COURS'),
      nominatif: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    })).parse(requete.query);
    return enTransaction(pool, async (tx) => {
      const k = await editions.carnetOrdres(tx, lecteur(requete.session), c);
      await editions.tracerEdition(tx, auteur(requete), c.nominatif ? 'CARNET_ORDRES_NOMINATIF' : 'CARNET_ORDRES', format, c, k.lignes.length);
      return format === 'CSV'
        ? fichierCsv(reponse, `carnet_ordres${c.nominatif ? '_nominatif' : ''}_${c.du}_${c.au}.csv`, editions.carnetEnCsv(k))
        : k;
    });
  });

  app.get('/api/ordres/editions/executes', { preHandler: consulter }, async (requete, reponse) => {
    const { format, ...p } = periode.parse(requete.query);
    return enTransaction(pool, async (tx) => {
      const e = await editions.ordresExecutes(tx, lecteur(requete.session), p);
      await editions.tracerEdition(tx, auteur(requete), 'ORDRES_EXECUTES', format, p, e.lignes.length);
      return format === 'CSV' ? fichierCsv(reponse, `ordres_executes_${p.du}_${p.au}.csv`, editions.executesEnCsv(e)) : e;
    });
  });

  for (const [chemin, modele] of [['avis', 'AVIS_OPERE'], ['bordereau', 'BORDEREAU_RL']] as const) {
    app.get(`/api/ordres/transactions/:id/${chemin}`, { preHandler: consulter }, async (requete) => {
      const { id } = parId.parse(requete.params);
      return editions.documentTransaction(pool, null, lecteur(requete.session), id, modele);
    });
    app.post(`/api/ordres/transactions/:id/${chemin}`, { preHandler: consulter }, async (requete) => {
      const { id } = parId.parse(requete.params);
      return enTransaction(pool, (tx) => editions.documentTransaction(tx, auteur(requete), lecteur(requete.session), id, modele));
    });
  }

  // Suspens de règlement-livraison (EXF-164) et ordres groupés, déclarés avant /api/ordres/:id.
  app.get('/api/ordres/suspens-reglement', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, recherche: texte(100) }).parse(requete.query);
    return suspensReglement.lister(pool, lecteur(requete.session), f);
  });

  app.get('/api/ordres/suspens-reglement/compteur', { preHandler: consulter }, async (requete) =>
    suspensReglement.compteur(pool, lecteur(requete.session)));

  app.post('/api/ordres/suspens-reglement/:id/confirmer', { preHandler: validerExecution }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const b = z.object({ dateExecution: dateIso, referenceDepositaire: optionnel(64) }).parse(requete.body);
    return enTransaction(pool, (tx) => suspensReglement.confirmerDepositaire(tx, auteur(requete), lecteur(requete.session), id, b));
  });

  app.get('/api/ordres/groupes', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, recherche: texte(100) }).parse(requete.query);
    return ordresGroupes.lister(pool, lecteur(requete.session), f);
  });

  const criteresGroupe = {
    idGroupeClient: identifiant.nullish().transform((v) => v ?? null),
    modeGestion: optionnel(64),
    profilInvestissement: optionnel(64),
    idTypeClient: identifiant.nullish().transform((v) => v ?? null),
  };

  app.post('/api/ordres/groupes/preview', { preHandler: creer }, async (requete) => {
    const c = z.object(criteresGroupe).parse(requete.body);
    return ordresGroupes.comptesEligibles(pool, lecteur(requete.session), c);
  });

  const groupeSaisie = z.object({
    libelle: optionnel(255),
    ...criteresGroupe,
    ordre: saisie.omit({ idCompteTitre: true }),
    lignes: z.array(z.object({ idCompteTitre: identifiant, quantite })).optional(),
  });

  app.post('/api/ordres/groupes', { preHandler: creer }, async (requete, reponse) => {
    const s = groupeSaisie.parse(requete.body);
    const r = await enTransaction(pool, (tx) => ordresGroupes.saisir(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  app.get('/api/ordres/groupes/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return ordresGroupes.fiche(pool, lecteur(requete.session), id, auteur(requete).login);
  });

  app.post('/api/ordres/groupes/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => ordresGroupes.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/ordres/groupes/:id/transmettre', { preHandler: transmettre }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const t = transmission.parse(requete.body);
    return enTransaction(pool, (tx) => ordresGroupes.transmettre(tx, auteur(requete), lecteur(requete.session), id, t));
  });

  app.post('/api/ordres/groupes/:id/annuler', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => ordresGroupes.annuler(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.get('/api/ordres/:id/fiche-demande', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return editions.ficheDemandeOrdre(pool, null, lecteur(requete.session), id);
  });

  app.post('/api/ordres/:id/fiche-demande', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => editions.ficheDemandeOrdre(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.get('/api/ordres/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return ordres.fiche(pool, lecteur(requete.session), id, auteur(requete).login);
  });

  app.put('/api/ordres/:id', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = saisie.parse(requete.body);
    return enTransaction(pool, (tx) => ordres.corriger(tx, auteur(requete), lecteur(requete.session), id, s));
  });

  app.post('/api/ordres/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => ordres.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/ordres/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => ordres.rejeter(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/ordres/:id/transmettre', { preHandler: transmettre }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const t = transmission.parse(requete.body);
    return enTransaction(pool, (tx) => ordres.transmettre(tx, auteur(requete), lecteur(requete.session), id, t));
  });

  app.post('/api/ordres/:id/annuler', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => ordres.annuler(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/ordres/:id/executions', { preHandler: saisirExecution }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const e = execution.parse(requete.body);
    const r = await enTransaction(pool, (tx) =>
      executions.saisirExecution(tx, auteur(requete), lecteur(requete.session), { ...e, idOrdre: id }));
    return reponse.code(201).send(r);
  });
}
