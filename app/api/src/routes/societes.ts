import { z } from 'zod';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { dateIso, identifiant, optionnel, page, parId, texte } from '../http/schemas.js';
import * as apporteurs from '../referentiel/apporteurs.js';
import * as societes from '../referentiel/societes.js';

const ref = identifiant.nullish().transform((v) => v ?? null);
const code = (max: number) => optionnel(max).transform((v) => v?.toUpperCase() ?? null);
const email = z.string().trim().email().max(255).nullish().or(z.literal('')).transform((v) => v || null);

const saisieSociete = z.object({
  code: z.string().trim().min(1).max(32).toUpperCase(),
  raisonSociale: z.string().trim().min(1).max(255),
  sigle: optionnel(64),
  codeBanque: optionnel(32),
  formeJuridique: code(64),
  secteurActivite: code(64),
  representant: optionnel(255),
  fonctionRepresentant: optionnel(128),
  adresse: optionnel(512),
  telephones: optionnel(128),
  email,
  siteWeb: optionnel(255),
  idPays: ref,
  numeroAgrement: optionnel(64),
  dateAgrement: dateIso.nullish().or(z.literal('')).transform((v) => v || null),
  roles: z.array(z.string().trim().min(1).max(32).toUpperCase()).max(20).transform((r) => [...new Set(r)]),
});

const saisieApporteur = z.object({
  nom: z.string().trim().min(1).max(255),
  prenom: optionnel(255),
  idSociete: ref,
  idGroupeClient: ref,
  adresse: optionnel(512),
  telephones: optionnel(128),
  email,
});

// Sociétés et apporteurs d'affaires (EXD-022).
export function routesSocietes({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('REFERENTIEL.SOCIETES.CONSULTER');
  const gerer = exiger('REFERENTIEL.SOCIETES.GERER');

  app.get('/api/societes', { preHandler: consulter }, async (requete) =>
    societes.listerSocietes(pool, z.object({ role: code(32).transform((v) => v ?? undefined), recherche: texte(100) }).parse(requete.query)));
  app.get('/api/societes/options', { preHandler: consulter }, async () => societes.optionsSocietes(pool));
  app.get('/api/societes/:id/historique', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    return societes.historiqueSociete(pool, id, z.object({ page }).parse(requete.query).page);
  });
  app.post('/api/societes', { preHandler: gerer }, async (requete, reponse) => {
    const corps = saisieSociete.parse(requete.body);
    return reponse.status(201).send(await enTransaction(pool, (tx) => societes.creerSociete(tx, auteur(requete), corps)));
  });
  app.put('/api/societes/:id', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisieSociete.extend({ actif: z.boolean() }).parse(requete.body);
    return enTransaction(pool, (tx) => societes.modifierSociete(tx, auteur(requete), id, corps));
  });

  app.get('/api/apporteurs', { preHandler: consulter }, async () => apporteurs.listerApporteurs(pool));
  app.get('/api/apporteurs/options', { preHandler: consulter }, async () => apporteurs.optionsApporteurs(pool));
  app.post('/api/apporteurs', { preHandler: gerer }, async (requete, reponse) => {
    const corps = saisieApporteur.parse(requete.body);
    return reponse.status(201).send(await enTransaction(pool, (tx) => apporteurs.creerApporteur(tx, auteur(requete), corps)));
  });
  app.put('/api/apporteurs/:id', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisieApporteur.extend({ actif: z.boolean() }).parse(requete.body);
    return enTransaction(pool, (tx) => apporteurs.modifierApporteur(tx, auteur(requete), id, corps));
  });
}
