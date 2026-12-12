import { z } from 'zod';
import { enTransaction } from '../db.js';
import { decrireFormat, listerLots } from '../echange/fichiers.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import * as adjudications from '../marche/adjudications.js';
import * as souscriptions from '../marche/souscriptions.js';
import { lecteur } from '../portefeuille/visibilite.js';
import { comptesSaisissables } from '../tenue/mouvementsEspeces.js';

const motif = z.object({ motif: z.string().trim().min(10).max(450) });
const tauxFacultatif = z.number().min(0).max(100).nullish().transform((v) => v ?? null);
const montant = z.number().positive().max(1e15);

const ligne = z.object({
  idCompteTitre: identifiant,
  quantite: z.number().int().positive().max(1e12),
  prix: montant.nullish().transform((v) => v ?? null),
  tauxDecote: tauxFacultatif,
  tauxSurcote: tauxFacultatif,
  tauxPrecompte: tauxFacultatif,
  tauxDecoteMarche: tauxFacultatif,
  interetsCourus: z.number().min(0).max(1e15).nullish().transform((v) => v ?? null),
  sansFluxFinancier: z.boolean().default(false),
});

const fichier = z.object({ nomFichier: z.string().trim().min(1).max(255), contenu: z.string().min(1).max(2_000_000) });
const idSoumission = z.object({ id: identifiant, idSoumission: identifiant });

/** Marché primaire : souscriptions, allocations, adjudications (EXF-150 à EXF-154, RGM-040, RGM-109 à RGM-114). */
export function routesSouscriptions({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('SOUSCRIPTION.CONSULTER');
  const gerer = exiger('SOUSCRIPTION.GERER');
  const saisir = exiger('SOUSCRIPTION.SAISIR');
  const valider = exiger('SOUSCRIPTION.VALIDER');

  app.get('/api/souscriptions', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(souscriptions.ONGLETS).default('OUVERTE'), recherche: texte(100) }).parse(requete.query);
    return souscriptions.lister(pool, f);
  });

  app.get('/api/souscriptions/compteurs', { preHandler: consulter }, async (requete) =>
    souscriptions.compteurs(pool, lecteur(requete.session)));

  app.get('/api/souscriptions/titres', { preHandler: consulter }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return souscriptions.titresSouscriptibles(pool, recherche);
  });

  app.get('/api/souscriptions/comptes', { preHandler: saisir }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return comptesSaisissables(pool, lecteur(requete.session), recherche);
  });

  app.post('/api/souscriptions', { preHandler: gerer }, async (requete, reponse) => {
    const o = z.object({ idTitre: identifiant, prixUnitaire: montant, dateValeur: dateIso, libelle: optionnel(255) }).parse(requete.body);
    const r = await enTransaction(pool, (tx) => souscriptions.ouvrir(tx, auteur(requete), o));
    return reponse.code(201).send(r);
  });

  // Souscriptions de compte, imports et adjudications : déclarés avant /api/souscriptions/:id.
  app.get('/api/souscriptions/lignes', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(souscriptions.ONGLETS_LIGNE).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return souscriptions.listerLignes(pool, lecteur(requete.session), f);
  });

  app.get('/api/souscriptions/lignes/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return souscriptions.ficheLigne(pool, lecteur(requete.session), id, auteur(requete).login);
  });

  app.get('/api/souscriptions/lignes/:id/avis', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return souscriptions.avis(pool, lecteur(requete.session), id);
  });

  app.put('/api/souscriptions/lignes/:id', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = ligne.parse(requete.body);
    return enTransaction(pool, (tx) => souscriptions.corrigerLigne(tx, auteur(requete), lecteur(requete.session), id, s));
  });

  app.post('/api/souscriptions/lignes/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => souscriptions.validerLigne(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/souscriptions/lignes/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => souscriptions.rejeterLigne(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/souscriptions/lignes/:id/annuler', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => souscriptions.annulerLigne(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.get('/api/souscriptions/imports', { preHandler: saisir }, async (requete) => {
    const { page: p } = z.object({ page }).parse(requete.query);
    return listerLots(pool, souscriptions.formatImport, p);
  });

  app.get('/api/souscriptions/imports/format', { preHandler: saisir }, async () => decrireFormat(pool, souscriptions.formatImport));

  app.post('/api/souscriptions/imports', { preHandler: saisir, bodyLimit: 3_000_000 }, async (requete, reponse) => {
    const f = fichier.parse(requete.body);
    const r = await enTransaction(pool, (tx) => souscriptions.importerLignes(tx, auteur(requete), f));
    return reponse.code(201).send(r);
  });

  // Adjudications (EXF-153)
  app.get('/api/souscriptions/adjudications', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(adjudications.ONGLETS).default('OUVERTE'), recherche: texte(100) }).parse(requete.query);
    return adjudications.lister(pool, f);
  });

  app.get('/api/souscriptions/adjudications/compteurs', { preHandler: consulter }, async () => adjudications.compteurs(pool));

  app.get('/api/souscriptions/adjudications/format', { preHandler: gerer }, async () => decrireFormat(pool, adjudications.formatResultats));

  app.post('/api/souscriptions/adjudications', { preHandler: gerer }, async (requete, reponse) => {
    const s = z.object({ idTitre: identifiant, dateAdjudication: dateIso, montantAnnonce: montant.nullish().transform((v) => v ?? null) }).parse(requete.body);
    const r = await enTransaction(pool, (tx) => adjudications.creer(tx, auteur(requete), s));
    return reponse.code(201).send(r);
  });

  app.get('/api/souscriptions/adjudications/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return adjudications.fiche(pool, lecteur(requete.session), id);
  });

  app.get('/api/souscriptions/adjudications/:id/fichier', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return adjudications.fichierSoumissions(pool, id);
  });

  app.post('/api/souscriptions/adjudications/:id/soumissions', { preHandler: saisir }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ idCompteTitre: identifiant, montantSoumis: montant, prixSoumis: montant.nullish().transform((v) => v ?? null) }).parse(requete.body);
    const r = await enTransaction(pool, (tx) => adjudications.soumettre(tx, auteur(requete), lecteur(requete.session), id, s));
    return reponse.code(201).send(r);
  });

  app.delete('/api/souscriptions/adjudications/:id/soumissions/:idSoumission', { preHandler: saisir }, async (requete) => {
    const p = idSoumission.parse(requete.params);
    return enTransaction(pool, (tx) => adjudications.retirer(tx, auteur(requete), lecteur(requete.session), p.id, p.idSoumission));
  });

  app.post('/api/souscriptions/adjudications/:id/transmettre', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => adjudications.transmettre(tx, auteur(requete), id));
  });

  app.put('/api/souscriptions/adjudications/:id/soumissions/:idSoumission/resultat', { preHandler: gerer }, async (requete) => {
    const p = idSoumission.parse(requete.params);
    const r = z.object({ quantiteServie: z.number().int().min(0).max(1e12), prixServi: montant.nullish().transform((v) => v ?? null) }).parse(requete.body);
    return enTransaction(pool, (tx) => adjudications.saisirResultat(tx, auteur(requete), p.id, p.idSoumission, r));
  });

  app.post('/api/souscriptions/adjudications/:id/resultats', { preHandler: gerer, bodyLimit: 3_000_000 }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const f = fichier.parse(requete.body);
    const r = await enTransaction(pool, (tx) => adjudications.importerResultats(tx, auteur(requete), id, f));
    return reponse.code(201).send(r);
  });

  app.post('/api/souscriptions/adjudications/:id/servir', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const p = z.object({ dateValeur: dateIso }).parse(requete.body);
    return enTransaction(pool, (tx) => adjudications.servir(tx, auteur(requete), id, p));
  });

  app.post('/api/souscriptions/adjudications/:id/annuler', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => adjudications.annuler(tx, auteur(requete), id, m));
  });

  // Souscription (en-tête)
  app.get('/api/souscriptions/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return souscriptions.fiche(pool, lecteur(requete.session), id);
  });

  app.post('/api/souscriptions/:id/cloturer', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => souscriptions.cloturer(tx, auteur(requete), id));
  });

  app.post('/api/souscriptions/:id/annuler', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => souscriptions.annuler(tx, auteur(requete), id, m));
  });

  app.post('/api/souscriptions/:id/allouer', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { quantiteOfferte } = z.object({ quantiteOfferte: z.number().int().positive().max(1e12) }).parse(requete.body);
    return enTransaction(pool, (tx) => souscriptions.allouer(tx, auteur(requete), lecteur(requete.session), id, quantiteOfferte));
  });

  app.post('/api/souscriptions/:id/estimation', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = ligne.parse(requete.body);
    return souscriptions.estimer(pool, lecteur(requete.session), id, s);
  });

  app.post('/api/souscriptions/:id/lignes', { preHandler: saisir }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const s = ligne.parse(requete.body);
    const r = await enTransaction(pool, (tx) => souscriptions.saisirLigne(tx, auteur(requete), lecteur(requete.session), id, s));
    return reponse.code(201).send(r);
  });
}
