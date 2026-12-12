import { z } from 'zod';
import * as listes from '../referentiel/listes.js';
import * as calendriers from '../referentiel/calendriers.js';
import * as tables from '../referentiel/tables.js';
import { enTransaction } from '../db.js';
import type { Contexte } from '../http/contexte.js';
import { optionnel, parId } from '../http/schemas.js';

// Paramètres généraux (EXF-293 à EXF-295) : listes de valeurs, tables de référence, calendriers de jours ouvrés, cours de change.
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date AAAA-MM-JJ');
const code = (max: number) => z.string().trim().min(1).max(max).toUpperCase().regex(/^[A-Z0-9_-]+$/, 'Majuscules, chiffres, tiret ou souligné');

const saisieValeur = z.object({
  libelle: z.string().trim().min(1).max(255),
  ordre: z.number().int().min(0).nullish().transform((v) => v ?? null),
  typePersonne: z.enum(['PP', 'PM']).nullish().transform((v) => v ?? null),
  valeurNumerique: z.number().nullish().transform((v) => v ?? null),
  codeRegulateur: optionnel(32),
  dateDebut: date.nullish().transform((v) => v ?? null),
  dateFin: date.nullish().transform((v) => v ?? null),
});

const parTable = z.object({ table: z.string().max(64) });

const saisieCalendrier = z.object({
  libelle: z.string().trim().min(1).max(255),
  idPays: z.number().int().positive().nullish().transform((v) => v ?? null),
});

export function routesParametres({ app, pool, exiger, auteur }: Contexte) {
  const consulter = exiger('REFERENTIEL.PARAMETRES.CONSULTER');
  const gerer = exiger('REFERENTIEL.PARAMETRES.GERER');

  app.get('/api/listes', { preHandler: consulter }, async () => listes.listerDomaines(pool));

  app.get('/api/listes/:domaine', { preHandler: consulter }, async (requete) => {
    const { domaine } = z.object({ domaine: z.string().max(64) }).parse(requete.params);
    return listes.listerValeurs(pool, domaine);
  });

  app.post('/api/listes/:domaine', { preHandler: gerer }, async (requete, reponse) => {
    const { domaine } = z.object({ domaine: z.string().max(64) }).parse(requete.params);
    const corps = saisieValeur.extend({ code: code(64) }).parse(requete.body);
    const { code: c, ...valeur } = corps;
    const id = await enTransaction(pool, (tx) => listes.creerValeur(tx, auteur(requete), domaine, c, valeur));
    return reponse.status(201).send({ id });
  });

  app.put('/api/listes/valeurs/:id', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisieValeur.extend({ actif: z.boolean() }).parse(requete.body);
    await enTransaction(pool, (tx) => listes.modifierValeur(tx, auteur(requete), id, corps));
    return { ok: true };
  });

  app.get('/api/tables-reference', { preHandler: consulter }, async () => tables.catalogue(pool));

  app.get('/api/tables-reference/:table', { preHandler: consulter }, async (requete) => {
    const { table } = parTable.parse(requete.params);
    return tables.listerLignes(pool, table);
  });

  app.post('/api/tables-reference/:table', { preHandler: gerer }, async (requete, reponse) => {
    const { table } = parTable.parse(requete.params);
    const id = await enTransaction(pool, (tx) => tables.creerLigne(tx, auteur(requete), table, requete.body));
    return reponse.status(201).send({ id });
  });

  app.put('/api/tables-reference/:table/:id', { preHandler: gerer }, async (requete) => {
    const { table, id } = parTable.extend({ id: z.coerce.number().int().positive() }).parse(requete.params);
    await enTransaction(pool, (tx) => tables.modifierLigne(tx, auteur(requete), table, id, requete.body));
    return { ok: true };
  });

  app.get('/api/calendriers', { preHandler: consulter }, async () => calendriers.listerCalendriers(pool));

  app.post('/api/calendriers', { preHandler: gerer }, async (requete, reponse) => {
    const corps = saisieCalendrier.extend({ code: code(32) }).parse(requete.body);
    const id = await enTransaction(pool, (tx) => calendriers.creerCalendrier(tx, auteur(requete), corps));
    return reponse.status(201).send({ id });
  });

  app.put('/api/calendriers/:id', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const corps = saisieCalendrier.parse(requete.body);
    await enTransaction(pool, (tx) => calendriers.modifierCalendrier(tx, auteur(requete), id, corps));
    return { ok: true };
  });

  app.get('/api/calendriers/:id/jours', { preHandler: consulter }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { annee } = z.object({ annee: z.coerce.number().int().min(1990).max(2100) }).parse(requete.query);
    return calendriers.listerJoursFeries(pool, id, annee);
  });

  app.post('/api/calendriers/:id/jours', { preHandler: gerer }, async (requete, reponse) => {
    const { id } = parId.parse(requete.params);
    const corps = z.object({ date, libelle: z.string().trim().min(1).max(255) }).parse(requete.body);
    const idJour = await enTransaction(pool, (tx) => calendriers.ajouterJourFerie(tx, auteur(requete), id, corps.date, corps.libelle));
    return reponse.status(201).send({ id: idJour });
  });

  app.delete('/api/jours-feries/:id', { preHandler: gerer }, async (requete) => {
    const { id } = parId.parse(requete.params);
    await enTransaction(pool, (tx) => calendriers.retirerJourFerie(tx, auteur(requete), id));
    return { ok: true };
  });

  app.get('/api/cours-change', { preHandler: exiger('REFERENTIEL.COURS.CONSULTER') }, async (requete) => {
    const { seance } = z.object({ seance: z.coerce.number().int().positive().optional() }).parse(requete.query);
    return calendriers.listerCoursChange(pool, seance ?? null);
  });

  app.put('/api/seances/:id/cours-change', { preHandler: exiger('REFERENTIEL.COURS.SAISIR') }, async (requete) => {
    const { id } = parId.parse(requete.params);
    const { lignes } = z.object({
      lignes: z.array(z.object({
        devise: z.string().trim().length(3).toUpperCase(),
        taux: z.number().positive().max(1e9),
        source: optionnel(32),
      })).min(1).max(200),
    }).parse(requete.body);
    return enTransaction(pool, (tx) => calendriers.saisirCoursChange(tx, auteur(requete), id, lignes));
  });
}
