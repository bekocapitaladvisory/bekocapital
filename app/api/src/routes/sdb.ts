import { z } from 'zod';
import * as banques from '../compta/banques.js';
import * as baremes from '../referentiel/baremes.js';
import * as sdb from '../referentiel/sdb.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { identifiant, optionnel, parId } from '../http/schemas.js';
import { jourDe } from '../noyau/calendrier.js';

// Paramètres SDB (EXF-290) : identification, barèmes standard et par groupe, groupes de clients, banques et leur compte
// de trésorerie, comptes bancaires de la société, personnel.
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date AAAA-MM-JJ');
const idOuNul = z.number().int().positive().nullish().transform((v) => v ?? null);
const montant = z.number().min(0).max(1e15).nullish().transform((v) => v ?? null);

const saisieIdentification = z.object({
  raisonSociale: z.string().trim().min(1).max(255),
  formeJuridique: optionnel(64),
  numeroAgrement: z.string().trim().min(1).max(64),
  dateAgrement: date,
  codeDepositaire: z.string().trim().min(1).max(32),
  codeSociete: optionnel(32),
  rccm: optionnel(64),
  capitalSocial: montant,
  adresse: z.string().trim().min(1).max(512),
  adressePostale: z.string().trim().min(1).max(255),
  ville: optionnel(128),
  telephones: optionnel(128),
  email: z.string().trim().email().max(255).nullish().or(z.literal('')).transform((v) => v || null),
  siteWeb: optionnel(255),
  idMarche: z.number().int().positive(),
});

const saisieCompte = z.object({
  idSociete: z.number().int().positive(),
  numeroCompte: z.string().trim().min(1).max(64),
  iban: z.string().trim().max(34).nullish().transform((v) => (v ? v.replace(/\s/g, '').toUpperCase() : null)),
  codeDevise: z.string().trim().length(3).toUpperCase(),
  idCompteGeneral: idOuNul,
});

const saisiePersonnel = z.object({
  nom: z.string().trim().min(1).max(128),
  prenom: optionnel(128),
  fonction: optionnel(128),
  idUtilisateur: idOuNul,
});

const saisieGroupe = z.object({
  libelle: z.string().trim().min(1).max(255),
  modeGestion: optionnel(64),
  typePersonne: z.enum(['PP', 'PM']).nullish().transform((v) => v ?? null),
});

const tranche = z.object({
  montantMin: montant,
  montantMax: montant,
  taux: z.number().min(0).max(100).nullish().transform((v) => v ?? null),
  frais: montant,
  fraisMin: montant,
  fraisMax: montant,
});

const cibleBareme = z.object({ groupe: z.coerce.number().int().positive().optional() });

export function routesSdb({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('REFERENTIEL.PARAMETRES.CONSULTER');
  const gerer = exiger('REFERENTIEL.PARAMETRES.GERER');
  const tarifer = exiger('REFERENTIEL.BAREMES.GERER');
  const aujourdhui = () => jourDe(new Date());

  app.get('/api/sdb/options', { preHandler: consulter }, async () => sdb.optionsSdb(pool));
  app.get('/api/sdb/identification', { preHandler: consulter }, async () => sdb.lireIdentification(pool));
  app.put('/api/sdb/identification', { preHandler: gerer }, async (requete) => {
    const corps = saisieIdentification.parse(requete.body);
    await enTransaction(pool, (tx) => sdb.modifierIdentification(tx, auteur(requete), corps));
    return { ok: true };
  });

  app.get('/api/sdb/comptes-bancaires', { preHandler: consulter }, async () => sdb.listerComptesBancaires(pool));
  app.post('/api/sdb/comptes-bancaires', { preHandler: gerer }, async (requete, reponse) => {
    const corps = saisieCompte.parse(requete.body);
    return reponse.status(201).send({ id: await enTransaction(pool, (tx) => sdb.creerCompteBancaire(tx, auteur(requete), corps)) });
  });
  app.put('/api/sdb/comptes-bancaires/:id', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisieCompte.extend({ actif: z.boolean() }).parse(requete.body);
    await enTransaction(pool, (tx) => sdb.modifierCompteBancaire(tx, auteur(requete), id, corps));
    return { ok: true };
  });

  app.get('/api/sdb/banques', { preHandler: consulter }, async () => banques.listerBanques(pool));
  app.put('/api/sdb/banques/:id', { preHandler: exiger('COMPTA.BANQUES.GERER') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { idCompteGeneral } = z.object({ idCompteGeneral: identifiant }).parse(requete.body);
    await enTransaction(pool, (tx) => banques.affecterCompteBanque(tx, auteur(requete), id, idCompteGeneral));
    return { ok: true };
  });

  app.get('/api/sdb/personnel', { preHandler: consulter }, async () => sdb.listerPersonnel(pool));
  app.post('/api/sdb/personnel', { preHandler: gerer }, async (requete, reponse) => {
    const corps = saisiePersonnel.parse(requete.body);
    return reponse.status(201).send({ id: await enTransaction(pool, (tx) => sdb.creerPersonnel(tx, auteur(requete), corps)) });
  });
  app.put('/api/sdb/personnel/:id', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisiePersonnel.extend({ actif: z.boolean() }).parse(requete.body);
    await enTransaction(pool, (tx) => sdb.modifierPersonnel(tx, auteur(requete), id, corps));
    return { ok: true };
  });

  app.get('/api/sdb/groupes', { preHandler: consulter }, async () => sdb.listerGroupes(pool));
  app.post('/api/sdb/groupes', { preHandler: gerer }, async (requete, reponse) => {
    const corps = saisieGroupe.extend({
      code: z.string().trim().min(1).max(32).toUpperCase().regex(/^[A-Z0-9_-]+$/, 'Majuscules, chiffres, tiret ou souligné'),
    }).parse(requete.body);
    const { code, ...groupe } = corps;
    return reponse.status(201).send({ id: await enTransaction(pool, (tx) => sdb.creerGroupe(tx, auteur(requete), code, groupe)) });
  });
  app.put('/api/sdb/groupes/:id', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisieGroupe.extend({ actif: z.boolean() }).parse(requete.body);
    await enTransaction(pool, (tx) => sdb.modifierGroupe(tx, auteur(requete), id, corps));
    return { ok: true };
  });

  app.get('/api/sdb/baremes', { preHandler: consulter }, async (requete) => {
    const { groupe } = cibleBareme.parse(requete.query);
    return { aujourdhui: aujourdhui(), commissions: await baremes.listerBaremes(pool, groupe ?? null, aujourdhui()) };
  });
  app.post('/api/sdb/baremes', { preHandler: tarifer }, async (requete) => {
    const corps = z.object({
      idGroupe: idOuNul,
      idTypeCommission: z.number().int().positive(),
      dateDebut: date,
      periodicite: z.enum(baremes.PERIODICITES),
      tranches: z.array(tranche).max(20),
    }).parse(requete.body);
    await enTransaction(pool, (tx) => baremes.programmerVersion(tx, auteur(requete), corps, aujourdhui()));
    return { ok: true };
  });
  app.post('/api/sdb/baremes/annulation', { preHandler: tarifer }, async (requete) => {
    const corps = z.object({ idGroupe: idOuNul, idTypeCommission: z.number().int().positive(), dateEffet: date }).parse(requete.body);
    await enTransaction(pool, (tx) =>
      baremes.annulerProgrammation(tx, auteur(requete), corps.idGroupe, corps.idTypeCommission, corps.dateEffet, aujourdhui()));
    return { ok: true };
  });
}
