import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import * as apporteurs from '../../src/referentiel/apporteurs.js';
import * as societes from '../../src/referentiel/societes.js';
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

const vide = {
  sigle: null, codeBanque: null, formeJuridique: null, secteurActivite: null, representant: null, fonctionRepresentant: null,
  adresse: null, telephones: null, email: null, siteWeb: null, idPays: null, numeroAgrement: null, dateAgrement: null,
};

describe.skipIf(!baseDisponible)('sociétés et apporteurs d’affaires', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('liste filtrée par type ; chaque rôle repris appartient à la liste des types de société', () =>
    dansTransactionAnnulee(async (tx) => {
      const banques = await societes.listerSocietes(tx, { role: 'BANQUE' });
      expect(banques.length).toBeGreaterThan(0);
      expect(banques.every((s) => s.roles.includes('BANQUE'))).toBe(true);
      expect((await societes.listerSocietes(tx, { recherche: 'AFB' })).map((s) => s.code)).toContain('10005');
      const options = await societes.optionsSocietes(tx);
      const codes = options.roles.map((r) => r.code);
      const tous = await societes.listerSocietes(tx, {});
      expect(tous.flatMap((s) => s.roles).every((r) => codes.includes(r as string))).toBe(true);
    }));

  it('crée une société, ajoute et retire ses rôles ; un rôle en usage ne se retire pas', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const saisie = { ...vide, code: 'ESSAI_SOC', raisonSociale: 'Société d’essai', codeBanque: '99999', roles: ['BANQUE', 'SGI'] };
      const s = await societes.creerSociete(tx, bo, saisie);
      expect(s.roles).toEqual(['BANQUE', 'SGI']);
      expect(await code(societes.creerSociete(tx, bo, saisie))).toBe('CODE_SOCIETE_EXISTANT');
      expect(await code(societes.creerSociete(tx, bo, { ...saisie, code: 'ESSAI_SOC2', roles: [] }))).toBe('ROLE_REQUIS');
      expect(await code(societes.creerSociete(tx, bo, { ...saisie, code: 'ESSAI_SOC2', roles: ['INCONNU'] }))).toBe('VALEUR_INCONNUE');

      const emetteur = await societes.modifierSociete(tx, bo, s.id, { ...saisie, roles: ['BANQUE', 'EMETTEUR'], actif: true });
      expect(emetteur.roles).toEqual(['BANQUE', 'EMETTEUR']);
      const e = await requete(tx).input('id', sql.BigInt, s.id).query(`SELECT COUNT(*) AS n FROM referentiel.emetteur WHERE id_societe = @id`);
      expect(e.recordset[0]!.n).toBe(1);

      await requete(tx).input('id', sql.BigInt, s.id).input('auteur', sql.NVarChar(128), 'essai_bo').query(`
        INSERT INTO referentiel.compte_bancaire_etablissement (id_societe, numero_compte, cree_par) VALUES (@id, N'ESSAI-0001', @auteur)`);
      expect(await code(societes.modifierSociete(tx, bo, s.id, { ...saisie, roles: ['EMETTEUR'], actif: true }))).toBe('ROLE_UTILISE');

      const sansEmetteur = await societes.modifierSociete(tx, bo, s.id, { ...saisie, telephones: '699 00 00 00', roles: ['BANQUE'], actif: false });
      expect(sansEmetteur).toMatchObject({ roles: ['BANQUE'], actif: false, telephones: '699 00 00 00' });
      const hist = await societes.historiqueSociete(tx, s.id, 1);
      expect(hist.lignes.map((l) => l.colonne)).toEqual(expect.arrayContaining(['roles', 'telephones', 'actif']));
    }));

  it('un dépositaire de titres garde son rôle', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const r = await requete(tx).query(`
        SELECT TOP (1) CAST(s.id AS INT) AS id FROM referentiel.societe s
        WHERE EXISTS (SELECT 1 FROM referentiel.titre t WHERE t.id_societe_depositaire = s.id)`);
      const dep = await societes.ficheSociete(tx, r.recordset[0]!.id as number);
      const saisie = { ...vide, ...dep, roles: dep.roles.filter((x) => x !== 'DEPOSITAIRE').concat(dep.roles.length === 1 ? ['AUTRE'] : []) };
      expect(await code(societes.modifierSociete(tx, bo, dep.id, { ...saisie, actif: dep.actif } as never))).toBe('ROLE_UTILISE');
    }));

  it('apporteur d’affaires : création, contrôle des rattachements, désactivation historisée', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const repris = await apporteurs.listerApporteurs(tx);
      expect(repris.reduce((n, a) => n + a.comptes, 0)).toBe(6);
      const options = await apporteurs.optionsApporteurs(tx);
      const saisie = {
        nom: 'ESSAI', prenom: 'Apporteur', idSociete: options.societes[0]!.id as number, idGroupeClient: options.groupes[0]!.id as number,
        adresse: null, telephones: '699 11 22 33', email: 'essai@example.com',
      };
      const a = await apporteurs.creerApporteur(tx, bo, saisie);
      expect(a).toMatchObject({ nom: 'ESSAI', actif: true, comptes: 0 });
      expect(await code(apporteurs.creerApporteur(tx, bo, { ...saisie, idSociete: 999_999_999 }))).toBe('SOCIETE_INCONNUE');
      expect(await code(apporteurs.creerApporteur(tx, bo, { ...saisie, idGroupeClient: 999_999_999 }))).toBe('GROUPE_INCONNU');
      const inactif = await apporteurs.modifierApporteur(tx, bo, a.id, { ...saisie, actif: false });
      expect(inactif.actif).toBe(false);
      const audit = await requete(tx).input('id', sql.BigInt, a.id).query(`
        SELECT action FROM securite.evenement_audit WHERE entite = N'referentiel.apporteur_affaires' AND id_entite = @id ORDER BY id`);
      expect(audit.recordset.map((l) => l.action)).toEqual(['APPORTEUR_CREE', 'APPORTEUR_DESACTIVE']);
    }));
});
