import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import * as tables from '../../src/referentiel/tables.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool, utilisateurAvecRole } from './base.js';

const code = async (promesse: Promise<unknown>) => {
  try {
    await promesse;
  } catch (e) {
    if (e instanceof ErreurMetier) return e.code;
    throw e;
  }
  return 'AUCUNE_ERREUR';
};

describe.skipIf(!baseDisponible)('tables de référence des paramètres généraux', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('chaque table se lit avec ses champs ; les compteurs annuels ne figurent pas parmi les plages de comptes', () =>
    dansTransactionAnnulee(async (tx) => {
      const { tables: liste, options } = await tables.catalogue(tx);
      expect(options.pays.length).toBeGreaterThan(200);
      for (const t of liste) await tables.listerLignes(tx, t.code);
      expect((await tables.listerLignes(tx, 'types-client')).find((l) => l.code === 'PP_NA')).toMatchObject({ typePersonne: 'PP', resident: true });
      const plages = await tables.listerLignes(tx, 'plages-comptes');
      expect(plages.length).toBeGreaterThanOrEqual(31);
      expect(plages.find((p) => p.code === 'BANQUE')).toMatchObject({ valeurMin: 140001, valeurMax: 149999 });
      expect(await code(tables.listerLignes(tx, 'inconnue'))).toBe('TABLE_INCONNUE');
    }));

  it('crée et modifie un segment ; le code est unique, figé et validé', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const id = await tables.creerLigne(tx, bo, 'segments', { code: 'essai_seg', libelle: 'Segment d’essai', prefixe: 'sg', longueur: 6 });
      expect(await code(tables.creerLigne(tx, bo, 'segments', { code: 'ESSAI_SEG', libelle: 'Doublon' }))).toBe('CODE_EXISTANT');
      expect(await code(tables.creerLigne(tx, bo, 'segments', { code: 'mauvais code!', libelle: 'x' }))).toBe('SAISIE_INVALIDE');
      await tables.modifierLigne(tx, bo, 'segments', id, { code: 'IGNORE', libelle: 'Segment renommé', prefixe: 'SG', longueur: 8 });
      expect((await tables.listerLignes(tx, 'segments')).find((l) => l.id === id))
        .toMatchObject({ code: 'ESSAI_SEG', libelle: 'Segment renommé', prefixe: 'SG', longueur: 8, usages: 0 });
      const audit = await requete(tx).input('id', sql.BigInt, id).query(`
        SELECT e.action FROM securite.evenement_audit e WHERE e.entite = N'referentiel.segment_client' AND e.id_entite = @id ORDER BY e.id`);
      expect(audit.recordset.map((l) => l.action)).toEqual(['REFERENCE_CREEE', 'REFERENCE_MODIFIEE']);
    }));

  it('plages de comptes : sans chevauchement, et une plage entamée garde ses numéros', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      expect(await code(tables.creerLigne(tx, bo, 'plages-comptes', { code: 'ESSAI', valeurMin: 145000, valeurMax: 146000 }))).toBe('PLAGE_CHEVAUCHEE');
      expect(await code(tables.creerLigne(tx, bo, 'plages-comptes', { code: 'ESSAI', valeurMin: 990010, valeurMax: 990001 }))).toBe('PLAGE_INCOHERENTE');
      const id = await tables.creerLigne(tx, bo, 'plages-comptes', { code: 'ESSAI PLAGE', valeurMin: 990001, valeurMax: 990999 });
      expect((await tables.listerLignes(tx, 'plages-comptes')).find((l) => l.id === id)).toMatchObject({ derniereValeur: 990000 });
      await requete(tx).input('id', sql.BigInt, id).query(`UPDATE referentiel.sequence_numerotation SET derniere_valeur = 990050 WHERE id = @id`);
      expect(await code(tables.modifierLigne(tx, bo, 'plages-comptes', id, { valeurMin: 990100, valeurMax: 990999 }))).toBe('PLAGE_ENTAMEE');
      expect(await code(tables.modifierLigne(tx, bo, 'plages-comptes', id, { valeurMin: 990001, valeurMax: 990040 }))).toBe('PLAGE_ENTAMEE');
      await tables.modifierLigne(tx, bo, 'plages-comptes', id, { valeurMin: 990001, valeurMax: 994999 });
    }));

  it('localités hiérarchisées ; la devise système et celle d’un marché actif ne se désactivent pas', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const ville = await tables.creerLigne(tx, bo, 'localites', { typeLocalite: 'VILLE', libelle: 'Ville d’essai', idParent: null, idPays: null });
      expect(await code(tables.creerLigne(tx, bo, 'localites', { typeLocalite: 'QUARTIER', libelle: 'Orphelin', idParent: null }))).toBe('PARENT_REQUIS');
      const commune = await tables.creerLigne(tx, bo, 'localites', { typeLocalite: 'COMMUNE', libelle: 'Commune d’essai', idParent: ville });
      expect(await code(tables.creerLigne(tx, bo, 'localites', { typeLocalite: 'VILLE', libelle: 'x', idParent: commune }))).toBe('PARENT_INTERDIT');
      expect(await code(tables.modifierLigne(tx, bo, 'localites', ville, { typeLocalite: 'QUARTIER', libelle: 'x', idParent: commune })))
        .toBe('LOCALITE_PARENTE');
      expect(await code(tables.modifierLigne(tx, bo, 'localites', commune, { typeLocalite: 'COMMUNE', libelle: 'x', idParent: commune })))
        .toBe('PARENT_INVALIDE');

      const devises = await tables.listerLignes(tx, 'devises');
      const xaf = devises.find((d) => d.code === 'XAF')!;
      const saisie = (d: typeof xaf, actif: boolean) => ({ libelle: d.libelle, symbole: d.symbole, nbDecimales: d.nbDecimales, actif });
      expect(await code(tables.modifierLigne(tx, bo, 'devises', xaf.id, saisie(xaf, false)))).toBe('DEVISE_SYSTEME');
      await requete(tx).query(`UPDATE referentiel.marche SET code_devise = N'EUR' WHERE id = (SELECT MIN(id) FROM referentiel.marche WHERE actif = 1)`);
      const eur = devises.find((d) => d.code === 'EUR')!;
      expect(await code(tables.modifierLigne(tx, bo, 'devises', eur.id, saisie(eur, false)))).toBe('DEVISE_UTILISEE');
      const gbp = devises.find((d) => d.code === 'GBP')!;
      await tables.modifierLigne(tx, bo, 'devises', gbp.id, saisie(gbp, false));
      expect((await tables.listerLignes(tx, 'devises')).find((d) => d.code === 'GBP')).toMatchObject({ actif: false });
    }));
});
