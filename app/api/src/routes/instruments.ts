import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import * as emetteurs from '../referentiel/emetteurs.js';
import * as instruments from '../referentiel/instruments.js';
import * as tableaux from '../referentiel/tableaux.js';

const nombre = (max = 1e15) => z.number().nonnegative().max(max).nullish().transform((v) => v ?? null);
const entier = z.number().int().nonnegative().max(1000).nullish().transform((v) => v ?? null);
const date = dateIso.nullish().transform((v) => v ?? null);
const ref = identifiant.nullish().transform((v) => v ?? null);
const choix = <T extends readonly [string, ...string[]]>(valeurs: T) => z.enum(valeurs).nullish().transform((v) => v ?? null);
const code = (max: number) => optionnel(max).transform((v) => v?.toUpperCase() ?? null);

const saisieTitre = z.object({
  titre: z.object({
    code: z.string().trim().min(1).max(50),
    codeIsin: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/, 'Code ISIN : 2 lettres, 9 caractères, 1 chiffre').nullish()
      .or(z.literal('')).transform((v) => v || null),
    codeInterne: optionnel(50),
    libelle: z.string().trim().min(1).max(255),
    categorieTitre: code(64),
    idEmetteur: ref,
    idMarche: ref,
    idSocieteDepositaire: ref,
    codeDevise: z.string().trim().length(3).default('XAF'),
    valeurNominale: nombre(),
    coursSouscription: nombre(),
    estCote: z.boolean(),
    estFacture: z.boolean(),
    conserveDepositaire: z.boolean(),
    titrePrive: z.boolean(),
    dateEmission: date,
    dateInsertion: date,
    dateCotation: date,
    dateFin: date,
  }),
  obligation: z.object({
    typeMarche: choix(instruments.TYPES_MARCHE),
    modeAmortissement: code(64),
    typeCoupon: choix(instruments.TYPES_COUPON),
    tauxBrut: nombre(100),
    tauxIrcm: nombre(100),
    baseCalculInterets: choix(instruments.BASES_CALCUL),
    periodicite: code(32),
    nombrePeriodes: entier,
    nombreDifferes: entier,
    typeDiffere: choix(instruments.TYPES_DIFFERE),
    repartitionAmortissement: choix(instruments.REPARTITIONS),
    montantEmis: nombre(),
    dateJouissance: date,
    dateEcheance: date,
    dateLimiteSouscription: date,
    baseGenerationTableau: choix(instruments.BASES_GENERATION),
    decote: nombre(),
    volumeMin: nombre(),
    volumeMax: nombre(),
  }).optional(),
  bon: z.object({
    montantEmis: nombre(),
    dureeJours: z.number().int().positive().max(36500).nullish().transform((v) => v ?? null),
    tauxInteret: nombre(100),
    conventionTaux: choix(instruments.CONVENTIONS_BON),
    dateDebut: date,
    dateFin: date,
    baseCalculInterets: choix(instruments.BASES_CALCUL),
  }).optional(),
});

const saisieEmetteur = z.object({
  code: z.string().trim().min(1).max(32).toUpperCase(),
  raisonSociale: z.string().trim().min(1).max(255),
  sigle: optionnel(64),
  formeJuridique: optionnel(64),
  secteurActivite: z.string().trim().min(1).max(64),
  representant: optionnel(255),
  fonctionRepresentant: optionnel(128),
  adresse: optionnel(512),
  telephones: optionnel(128),
  email: z.string().trim().email().max(255).nullish().or(z.literal('')).transform((v) => v || null),
  siteWeb: optionnel(255),
  idPays: ref,
});

// Référentiel des instruments financiers (EXF-292, EXD-020, EXD-021).
export function routesInstruments({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('REFERENTIEL.TITRES.CONSULTER');

  app.get('/api/titres/options', { preHandler: consulter }, async () => instruments.optionsTitres(pool));
  app.get('/api/titres/compteurs', { preHandler: consulter }, async () => instruments.compterTitres(pool));

  app.get('/api/titres', { preHandler: consulter }, async (requete) => {
    const f = z.object({
      type: z.enum(instruments.TYPES_TITRE),
      vue: z.enum(['ACTIFS', 'ECHUS', 'INACTIFS', 'TOUS']).default('ACTIFS'),
      typeMarche: z.enum(instruments.TYPES_MARCHE).optional(),
      recherche: texte(100),
      page,
    }).parse(requete.query);
    return instruments.listerTitres(pool, f);
  });

  app.get('/api/titres/:id', { preHandler: consulter }, async (requete) => instruments.ficheTitre(pool, parId.parse(requete.params).id));

  app.get('/api/titres/:id/historique', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return instruments.historiqueTitre(pool, id, z.object({ page }).parse(requete.query).page);
  });

  app.post('/api/titres', { preHandler: exiger('REFERENTIEL.TITRES.CREER') }, async (requete, reponse) => {
    const corps = saisieTitre.extend({ type: z.enum(instruments.TYPES_TITRE) }).parse(requete.body);
    const fiche = await enTransaction(pool, (tx) => instruments.creerTitre(tx, auteur(requete), corps.type, corps));
    return reponse.status(201).send(fiche);
  });

  app.put('/api/titres/:id', { preHandler: exiger('REFERENTIEL.TITRES.MODIFIER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisieTitre.parse(requete.body);
    return enTransaction(pool, (tx) => instruments.modifierTitre(tx, auteur(requete), id, corps));
  });

  app.post('/api/titres/:id/statut', { preHandler: exiger('REFERENTIEL.TITRES.MODIFIER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = z.object({ statut: z.enum(instruments.STATUTS_TITRE), motif: z.string().trim().min(10).max(500) }).parse(requete.body);
    return enTransaction(pool, (tx) => instruments.changerStatutTitre(tx, auteur(requete), id, corps.statut, corps.motif));
  });

  // Tableau d'amortissement (RGM-083, RGM-131 à RGM-145) : calcul, brouillon corrigé, validation par une autre personne.
  const parTableau = z.object({ id: identifiant, idTableau: identifiant });
  app.get('/api/titres/:id/tableaux', { preHandler: consulter }, async (requete) => tableaux.listerTableaux(pool, parId.parse(requete.params).id));

  app.post('/api/titres/:id/tableaux/calcul', { preHandler: exiger('REFERENTIEL.TITRES.MODIFIER') }, async (requete) =>
    tableaux.calculerTableau(pool, parId.parse(requete.params).id));

  app.put('/api/titres/:id/tableaux/brouillon', { preHandler: exiger('REFERENTIEL.TITRES.MODIFIER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const montant = z.number().nonnegative().max(1e15);
    const corps = z.object({
      motif: z.string().trim().max(500).nullish().transform((v) => v || null),
      lignes: z.array(z.object({
        dateEcheance: dateIso,
        interets: montant,
        interetsCapitalises: montant.default(0),
        capitalRembourse: montant,
        titresAmortis: montant,
        valeurNominale: montant,
      })).min(1).max(600),
    }).parse(requete.body);
    return enTransaction(pool, (tx) => tableaux.enregistrerBrouillon(tx, auteur(requete), id, corps.lignes, corps.motif));
  });

  app.post('/api/titres/:id/tableaux/:idTableau/validation', { preHandler: exiger('REFERENTIEL.TITRES.VALIDER_TABLEAU') }, async (requete) => {
    const { id, idTableau } = parTableau.parse(requete.params);
    return enTransaction(pool, (tx) => tableaux.validerTableau(tx, auteur(requete), id, idTableau));
  });

  app.post('/api/titres/:id/tableaux/:idTableau/abandon', { preHandler: exiger('REFERENTIEL.TITRES.MODIFIER') }, async (requete) => {
    const { id, idTableau } = parTableau.parse(requete.params);
    return enTransaction(pool, (tx) => tableaux.abandonnerBrouillon(tx, auteur(requete), id, idTableau));
  });

  app.get('/api/emetteurs', { preHandler: consulter }, async (requete) =>
    emetteurs.listerEmetteurs(pool, z.object({ recherche: texte(100) }).parse(requete.query).recherche));

  app.get('/api/emetteurs/:id/historique', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return emetteurs.historiqueEmetteur(pool, id, z.object({ page }).parse(requete.query).page);
  });

  app.post('/api/emetteurs', { preHandler: exiger('REFERENTIEL.TITRES.CREER') }, async (requete, reponse) => {
    const corps = saisieEmetteur.parse(requete.body);
    return reponse.status(201).send(await enTransaction(pool, (tx) => emetteurs.creerEmetteur(tx, auteur(requete), corps)));
  });

  app.put('/api/emetteurs/:id', { preHandler: exiger('REFERENTIEL.TITRES.MODIFIER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisieEmetteur.extend({ actif: z.boolean() }).parse(requete.body);
    return enTransaction(pool, (tx) => emetteurs.modifierEmetteur(tx, auteur(requete), id, corps));
  });
}
