import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import * as nantissements from '../marche/nantissements.js';
import * as successions from '../marche/successions.js';
import * as transferts from '../marche/transferts.js';
import { lecteur } from '../portefeuille/visibilite.js';
import { comptesSaisissables } from '../tenue/mouvementsEspeces.js';

const motif = z.object({ motif: z.string().trim().min(10).max(450) });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const nul = <T extends z.ZodTypeAny>(s: T) => s.nullish().transform((v) => v ?? null);
const montant = z.number().min(0).max(1e15);

const saisieNantissement = z.object({
  idCompteTitre: identifiant,
  idCompteNantissement: nul(identifiant),
  idSocieteBeneficiaire: identifiant,
  dateFin: nul(date),
  motif: z.string().trim().min(3).max(1000),
  referenceDepositaire: optionnel(128),
  fraisDepositaire: montant.default(0),
  lignes: z.array(z.object({ idTitre: identifiant, quantite: z.number().int().positive().max(1e12), cours: nul(z.number().positive().max(1e12)) })).min(1).max(50),
});

/** Nantissements et mainlevées (EXF-176), successions (EXF-177). */
export function routesGaranties({ app, pool, exiger, auteur }: Contexte) {
  const consulterN = exiger('NANTISSEMENT.CONSULTER');
  const saisirN = exiger('NANTISSEMENT.SAISIR');
  const validerN = exiger('NANTISSEMENT.VALIDER');
  const consulterS = exiger('SUCCESSION.CONSULTER');
  const saisirS = exiger('SUCCESSION.SAISIR');
  const validerS = exiger('SUCCESSION.VALIDER');

  // Nantissements

  app.get('/api/nantissements', { preHandler: consulterN }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(nantissements.ONGLETS).default('ACTIF'), recherche: texte(100) }).parse(requete.query);
    return nantissements.lister(pool, lecteur(requete.session), f);
  });

  app.get('/api/nantissements/compteurs', { preHandler: consulterN }, async (requete) => nantissements.compteurs(pool, lecteur(requete.session)));

  app.get('/api/nantissements/comptes', { preHandler: saisirN }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return comptesSaisissables(pool, lecteur(requete.session), recherche);
  });

  app.get('/api/nantissements/societes', { preHandler: saisirN }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return transferts.societes(pool, recherche);
  });

  app.get('/api/nantissements/comptes/:id/positions', { preHandler: saisirN }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return transferts.positionsCompte(pool, lecteur(requete.session), id);
  });

  app.post('/api/nantissements', { preHandler: saisirN }, async (requete, reponse) => {
    const s = saisieNantissement.parse(requete.body);
    const r = await enTransaction(pool, (tx) => nantissements.saisir(tx, auteur(requete), lecteur(requete.session), s));
    return reponse.code(201).send(r);
  });

  app.get('/api/nantissements/:id', { preHandler: consulterN }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return nantissements.fiche(pool, lecteur(requete.session), id, auteur(requete).login);
  });

  app.post('/api/nantissements/:id/valider', { preHandler: validerN }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => nantissements.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/nantissements/:id/rejeter', { preHandler: validerN }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => nantissements.rejeter(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/nantissements/:id/annuler', { preHandler: saisirN }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => nantissements.annuler(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/nantissements/:id/mainlevee', { preHandler: saisirN }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const s = z.object({ fraisSdb: montant.default(0), fraisDepositaire: montant.default(0) }).parse(requete.body ?? {});
    return enTransaction(pool, (tx) => nantissements.demanderMainlevee(tx, auteur(requete), lecteur(requete.session), id, s));
  });

  // Successions

  app.get('/api/successions', { preHandler: consulterS }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(successions.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return successions.lister(pool, lecteur(requete.session), f);
  });

  app.get('/api/successions/compteurs', { preHandler: consulterS }, async (requete) => successions.compteurs(pool, lecteur(requete.session)));

  app.get('/api/successions/comptes', { preHandler: saisirS }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return comptesSaisissables(pool, lecteur(requete.session), recherche);
  });

  app.get('/api/successions/tiers', { preHandler: saisirS }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return successions.tiers(pool, recherche);
  });

  app.post('/api/successions', { preHandler: saisirS }, async (requete, reponse) => {
    const d = z.object({ idCompteTitre: identifiant, dateDeces: date, observation: optionnel(2000) }).parse(requete.body);
    const r = await enTransaction(pool, (tx) => successions.declarer(tx, auteur(requete), lecteur(requete.session), d));
    return reponse.code(201).send(r);
  });

  app.get('/api/successions/:id', { preHandler: consulterS }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return successions.fiche(pool, lecteur(requete.session), id);
  });

  app.put('/api/successions/:id/ayants-droit', { preHandler: saisirS }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { ayantsDroit } = z.object({
      ayantsDroit: z.array(z.object({
        idTiers: identifiant, lienParente: optionnel(128), quotePart: z.number().positive().max(100), idCompteTitreDestination: nul(identifiant),
      })).max(30),
    }).parse(requete.body);
    return enTransaction(pool, (tx) => successions.enregistrerAyantsDroit(tx, auteur(requete), lecteur(requete.session), id, ayantsDroit));
  });

  app.post('/api/successions/:id/partager', { preHandler: saisirS }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => successions.partager(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/successions/:id/valider', { preHandler: validerS }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => successions.valider(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/successions/:id/rejeter', { preHandler: validerS }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => successions.rejeter(tx, auteur(requete), lecteur(requete.session), id, m));
  });

  app.post('/api/successions/:id/annuler', { preHandler: saisirS }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => successions.annuler(tx, auteur(requete), lecteur(requete.session), id, m));
  });
}
