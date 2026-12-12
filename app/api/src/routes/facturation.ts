import { z } from 'zod';
import * as facturation from '../compta/facturation.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';

const motif = z.object({ motif: z.string().trim().min(10).max(450) });
const periode = z.object({ debut: dateIso, fin: dateIso, libelle: z.string().trim().max(255).nullish() });
const codesRubriques = facturation.RUBRIQUES.map((r) => r.code) as [string, ...string[]];

const exoneration = z.object({
  typeCible: z.enum(facturation.CIBLES),
  idCompteTitre: identifiant.nullish().transform((v) => v ?? null),
  idGroupeClient: identifiant.nullish().transform((v) => v ?? null),
  idTitre: identifiant.nullish().transform((v) => v ?? null),
  codeRubrique: z.enum(codesRubriques).nullish().transform((v) => (v ?? null) as facturation.SaisieExoneration['codeRubrique']),
  dateDebut: dateIso,
  dateFin: dateIso.nullish().transform((v) => v ?? null),
  motif: z.string().trim().min(10).max(500),
});

const avoir = z.object({
  lignes: z.array(z.object({ code: z.enum(codesRubriques), ht: z.number().positive() })).max(codesRubriques.length).nullish()
    .transform((v) => (v?.length ? v : null) as facturation.SaisieAvoir['lignes']),
  motif: z.string().trim().min(10).max(450),
});

/** Facturation des droits de garde : calcul quotidien, campagnes, factures, exonérations (EXF-190, vague E). */
export function routesFacturation({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('FACTURATION.CONSULTER');
  const saisir = exiger('FACTURATION.SAISIR');
  const valider = exiger('FACTURATION.VALIDER');

  app.get('/api/facturation/compteurs', { preHandler: consulter }, async () => facturation.compteurs(pool));

  app.get('/api/facturation/journalier', { preHandler: consulter }, async () => facturation.journalier(pool));

  app.get('/api/facturation/journalier/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { page: p } = z.object({ page }).parse(requete.query);
    return facturation.detailSeance(pool, lecteur(requete.session), id, p);
  });

  app.post('/api/facturation/journalier/rattraper', { preHandler: saisir }, async (requete) =>
    enTransaction(pool, (tx) => facturation.rattraper(tx, auteur(requete))));

  app.get('/api/facturation/campagnes', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(facturation.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return facturation.lister(pool, f);
  });

  app.post('/api/facturation/apercu', { preHandler: saisir }, async (requete) => {
    const s = periode.parse(requete.body);
    const tx = pool.transaction();
    await tx.begin();
    try {
      return await facturation.apercu(tx, auteur(requete), lecteur(requete.session), s);
    } finally {
      await tx.rollback();
    }
  });

  app.post('/api/facturation/campagnes', { preHandler: saisir }, async (requete, reponse) => {
    const s = periode.parse(requete.body);
    const r = await enTransaction(pool, (tx) => facturation.creer(tx, auteur(requete), s));
    return reponse.code(201).send(r);
  });

  app.get('/api/facturation/campagnes/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return facturation.fiche(pool, lecteur(requete.session), id);
  });

  app.post('/api/facturation/campagnes/:id/recalculer', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => facturation.recalculer(tx, auteur(requete), id));
  });

  app.post('/api/facturation/campagnes/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => facturation.valider(tx, auteur(requete), id));
  });

  app.post('/api/facturation/campagnes/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => facturation.rejeter(tx, auteur(requete), id, m));
  });

  app.post('/api/facturation/campagnes/:id/annuler', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => facturation.annuler(tx, auteur(requete), id, m));
  });

  app.get('/api/facturation/factures', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      page, etat: z.enum(facturation.ETATS_FACTURE).default('A_REGLER'), recherche: texte(100), idCompte: identifiant.optional(),
    }).parse(requete.query);
    return facturation.listerFactures(pool, lecteur(requete.session), f);
  });

  app.post('/api/facturation/factures/:id/exclure', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { exclue } = z.object({ exclue: z.boolean() }).parse(requete.body);
    return enTransaction(pool, (tx) => facturation.exclure(tx, auteur(requete), id, exclue));
  });

  app.post('/api/facturation/factures/:id/prelever', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => facturation.prelever(tx, auteur(requete), id));
  });

  app.get('/api/facturation/factures/:id/creditable', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return facturation.creditableFacture(pool, id);
  });

  app.post('/api/facturation/factures/:id/avoirs', { preHandler: saisir }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const s = avoir.parse(requete.body);
    const r = await enTransaction(pool, (tx) => facturation.saisirAvoir(tx, auteur(requete), id, s));
    return reponse.code(201).send(r);
  });

  app.get('/api/facturation/avoirs', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, statut: z.enum(facturation.ETATS_AVOIR).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return facturation.listerAvoirs(pool, lecteur(requete.session), f);
  });

  app.post('/api/facturation/avoirs/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => facturation.deciderAvoir(tx, auteur(requete), id, 'VALIDER', null));
  });

  app.post('/api/facturation/avoirs/:id/annuler', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => facturation.deciderAvoir(tx, auteur(requete), id, 'ANNULER', m));
  });

  app.get('/api/facturation/exonerations/options', { preHandler: consulter }, async () => facturation.optionsExoneration(pool));

  app.get('/api/facturation/exonerations', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, statut: z.enum(facturation.ETATS_EXONERATION).default('EN_ATTENTE') }).parse(requete.query);
    return facturation.listerExonerations(pool, lecteur(requete.session), f);
  });

  app.post('/api/facturation/exonerations', { preHandler: saisir }, async (requete, reponse) => {
    const s = exoneration.parse(requete.body);
    const r = await enTransaction(pool, (tx) => facturation.saisirExoneration(tx, auteur(requete), s));
    return reponse.code(201).send(r);
  });

  app.post('/api/facturation/exonerations/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => facturation.deciderExoneration(tx, auteur(requete), id, 'VALIDER', null));
  });

  app.post('/api/facturation/exonerations/:id/annuler', { preHandler: saisir }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { motif: m } = motif.parse(requete.body);
    return enTransaction(pool, (tx) => facturation.deciderExoneration(tx, auteur(requete), id, 'ANNULER', m));
  });
}
