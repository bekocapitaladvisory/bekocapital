import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import { lecteur } from '../portefeuille/visibilite.js';
import * as vir from '../tenue/virementsInternes.js';

const ligne = z.object({
  idCompteTitre: identifiant,
  idSociete: identifiant.nullish().transform((v) => v ?? null),
  montant: z.number().positive().max(1e14).refine((m) => Number.isInteger(m * 100), 'Deux décimales au plus.'),
  frais: z.number().min(0).max(1e14).nullish().transform((v) => v ?? null),
});

const saisie = z.object({
  idCompteTitreEmetteur: identifiant,
  idSocieteEmetteur: identifiant.nullish().transform((v) => v ?? null),
  libelle: z.string().trim().min(3).max(255),
  dateValeur: dateIso,
  numeroPiece: optionnel(64),
  lignes: z.array(ligne).min(1).max(50),
});

const motif = z.object({ motif: z.string().trim().min(10).max(500) });

/** Virements espèce internes (EXF-145). */
export function routesVirementsInternes({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('ESPECES.MOUVEMENTS.CONSULTER');
  const creer = exiger('ESPECES.MOUVEMENTS.CREER');
  const valider = exiger('ESPECES.MOUVEMENTS.VALIDER');

  app.get('/api/virements-internes', { preHandler: consulter }, async (requete) => {
    const f = z.object({ page, onglet: z.enum(vir.ONGLETS).default('EN_ATTENTE'), recherche: texte(100) }).parse(requete.query);
    return vir.listerVirements(pool, lecteur(requete.session), f);
  });

  app.get('/api/virements-internes/compteurs', { preHandler: consulter }, async (requete) =>
    vir.compteursVirements(pool, lecteur(requete.session)),
  );

  app.get('/api/virements-internes/options', { preHandler: creer }, async () => vir.optionsSaisie(pool));

  app.get('/api/virements-internes/comptes', { preHandler: creer }, async (requete) => {
    const { recherche } = z.object({ recherche: texte(100) }).parse(requete.query);
    return vir.comptesSaisissables(pool, lecteur(requete.session), recherche);
  });

  app.get('/api/virements-internes/:id', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return vir.ficheVirement(pool, lecteur(requete.session), id);
  });

  app.post('/api/virements-internes', { preHandler: creer }, async (requete) =>
    enTransaction(pool, (tx) => vir.saisirVirement(tx, auteur(requete), lecteur(requete.session), saisie.parse(requete.body))),
  );

  app.post('/api/virements-internes/:id/valider', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => vir.validerVirement(tx, auteur(requete), lecteur(requete.session), id));
  });

  app.post('/api/virements-internes/:id/rejeter', { preHandler: valider }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) =>
      vir.rejeterVirement(tx, auteur(requete), lecteur(requete.session), id, motif.parse(requete.body).motif),
    );
  });

  app.post('/api/virements-internes/:id/annuler', { preHandler: creer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return enTransaction(pool, (tx) => vir.annulerVirement(tx, auteur(requete), lecteur(requete.session), id));
  });
}