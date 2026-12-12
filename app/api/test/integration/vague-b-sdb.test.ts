import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import * as baremes from '../../src/referentiel/baremes.js';
import * as sdb from '../../src/referentiel/sdb.js';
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

const AUJOURDHUI = '2027-03-01';
const taux = (t: number) => ({ montantMin: null, montantMax: null, taux: t, frais: null, fraisMin: null, fraisMax: null });

describe.skipIf(!baseDisponible)('paramètres SDB', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('identification : lecture de la société reprise, modification tracée', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const avant = await sdb.lireIdentification(tx);
      expect(avant).toMatchObject({ raisonSociale: 'BEKO CAPITAL ADVISORY SA', deviseSysteme: 'XAF' });
      const saisie = {
        ...avant, adressePostale: 'BP 1234 Douala', ville: 'Douala', idMarche: avant.idMarche!,
      } as unknown as sdb.SaisieIdentification;
      await sdb.modifierIdentification(tx, bo, saisie);
      expect(await sdb.lireIdentification(tx)).toMatchObject({ adressePostale: 'BP 1234 Douala', ville: 'Douala' });
      expect(await code(sdb.modifierIdentification(tx, bo, { ...saisie, formeJuridique: 'INCONNUE' }))).not.toBe('AUCUNE_ERREUR');
    }));

  it('comptes bancaires, personnel et groupes : contrôles et désactivation', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const options = await sdb.optionsSdb(tx);
      const banque = options.banques[0]!;
      const compte = { idSociete: banque.id, numeroCompte: 'ESSAI-001', iban: null, codeDevise: 'XAF', idCompteGeneral: null };
      const idCompte = await sdb.creerCompteBancaire(tx, bo, compte);
      expect(await code(sdb.creerCompteBancaire(tx, bo, compte))).toBe('COMPTE_EXISTANT');
      const pasBanque = await requete(tx).query(`
        SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.societe s
        WHERE NOT EXISTS (SELECT 1 FROM referentiel.societe_role r WHERE r.id_societe = s.id AND r.role = N'BANQUE')`);
      expect(await code(sdb.creerCompteBancaire(tx, bo, { ...compte, idSociete: pasBanque.recordset[0]!.id as number, numeroCompte: 'X' })))
        .toBe('BANQUE_INCONNUE');
      await sdb.modifierCompteBancaire(tx, bo, idCompte, { ...compte, actif: false });
      expect((await sdb.listerComptesBancaires(tx)).find((c) => c.id === idCompte)).toMatchObject({ actif: false, banque: banque.code });

      const u = options.utilisateurs[0]!;
      const idP = await sdb.creerPersonnel(tx, bo, { nom: 'ESSAI', prenom: 'Personne', fonction: 'Test', idUtilisateur: u.id });
      expect(await code(sdb.creerPersonnel(tx, bo, { nom: 'AUTRE', prenom: null, fonction: null, idUtilisateur: u.id }))).toBe('UTILISATEUR_DEJA_LIE');
      await sdb.modifierPersonnel(tx, bo, idP, { nom: 'ESSAI', prenom: 'Personne', fonction: 'Test', idUtilisateur: u.id, actif: false });

      const idG = await sdb.creerGroupe(tx, bo, 'ESSAI_GRP', { libelle: 'Groupe d’essai', modeGestion: null, typePersonne: 'PM' });
      expect(await code(sdb.creerGroupe(tx, bo, 'ESSAI_GRP', { libelle: 'x', modeGestion: null, typePersonne: null }))).toBe('CODE_GROUPE_EXISTANT');
      await sdb.modifierGroupe(tx, bo, idG, { libelle: 'Groupe renommé', modeGestion: null, typePersonne: null, actif: false });
      expect((await sdb.listerGroupes(tx)).find((g) => g.id === idG)).toMatchObject({ libelle: 'Groupe renommé', actif: false, clients: 0 });
    }));

  it('barème : une nouvelle version clôt la précédente la veille ; le passé ne change pas ; une version à venir s’annule', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const lire = async (jour: string) => (await baremes.listerBaremes(tx, null, jour)).find((c) => c.code === 'COM_COURTAGE_ACTION')!;
      const avant = await lire(AUJOURDHUI);
      expect(avant.enVigueur?.tranches[0]?.taux).toBe(0.5);
      const id = avant.id;
      const base = { idGroupe: null, idTypeCommission: id, periodicite: 'A_L_EXECUTION' as const };

      expect(await code(baremes.programmerVersion(tx, bo, { ...base, dateDebut: '2027-02-28', tranches: [taux(0.6)] }, AUJOURDHUI))).toBe('DATE_PASSEE');
      expect(await code(baremes.programmerVersion(tx, bo, { ...base, dateDebut: '2027-04-01', tranches: [{ ...taux(0.6), frais: 1000 }] }, AUJOURDHUI)))
        .toBe('MODE_CALCUL');

      await baremes.programmerVersion(tx, bo, { ...base, dateDebut: '2027-04-01', tranches: [taux(0.6)] }, AUJOURDHUI);
      expect(await code(baremes.programmerVersion(tx, bo, { ...base, dateDebut: '2027-03-15', tranches: [taux(0.7)] }, AUJOURDHUI)))
        .toBe('VERSION_POSTERIEURE');
      const programme = await lire(AUJOURDHUI);
      expect(programme.enVigueur).toMatchObject({ dateFin: '2027-03-31' });
      expect(programme.aVenir.map((v) => [v.dateDebut, v.tranches[0]!.taux])).toEqual([['2027-04-01', 0.6]]);
      expect((await lire('2027-04-02')).enVigueur?.tranches[0]?.taux).toBe(0.6);
      expect((await lire('2026-12-01')).enVigueur?.tranches[0]?.taux).toBe(0.5);

      expect(await code(baremes.annulerProgrammation(tx, bo, null, id, '2027-04-01', '2027-04-01'))).toBe('DEJA_EN_VIGUEUR');
      await baremes.annulerProgrammation(tx, bo, null, id, '2027-04-01', AUJOURDHUI);
      const annule = await lire(AUJOURDHUI);
      expect(annule.enVigueur).toMatchObject({ dateFin: null });
      expect(annule.aVenir).toEqual([]);
    }));

  it('barème de groupe : tranches continues, arrêt de la dérogation, le standard reprend', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const idG = await sdb.creerGroupe(tx, bo, 'ESSAI_TAR', { libelle: 'Tarif d’essai', modeGestion: null, typePersonne: null });
      const nant = (await baremes.listerBaremes(tx, idG, AUJOURDHUI)).find((c) => c.code === 'COM_NANTISSEMENT_SGI')!;
      expect(nant.enVigueur).toBeNull();
      expect(nant.standard?.tranches).toHaveLength(4);
      const base = { idGroupe: idG, idTypeCommission: nant.id, periodicite: 'A_L_EXECUTION' as const, dateDebut: AUJOURDHUI };
      const t = (min: number | null, max: number | null, x: number) => ({ ...taux(x), montantMin: min, montantMax: max });

      expect(await code(baremes.programmerVersion(tx, bo, { ...base, tranches: [t(0, 1000, 0.2), t(2000, null, 0.1)] }, AUJOURDHUI)))
        .toBe('TRANCHES_DISCONTINUES');
      expect(await code(baremes.programmerVersion(tx, bo, { ...base, tranches: [] }, AUJOURDHUI))).toBe('RIEN_A_ARRETER');
      await baremes.programmerVersion(tx, bo, { ...base, tranches: [t(0, 1000, 0.2), t(1000, null, 0.1)] }, AUJOURDHUI);
      expect((await baremes.listerBaremes(tx, idG, AUJOURDHUI)).find((c) => c.id === nant.id)!.enVigueur?.tranches).toHaveLength(2);

      await baremes.programmerVersion(tx, bo, { ...base, dateDebut: '2027-06-01', tranches: [] }, AUJOURDHUI);
      expect((await baremes.listerBaremes(tx, idG, '2027-06-01')).find((c) => c.id === nant.id)!.enVigueur).toBeNull();

      const audit = await requete(tx).input('u', sql.BigInt, bo.id).query(`
        SELECT action FROM securite.evenement_audit WHERE id_utilisateur = @u AND action LIKE N'BAREME%' ORDER BY id`);
      expect(audit.recordset.map((a) => a.action)).toEqual(['BAREME_VERSION_PROGRAMMEE', 'BAREME_ARRETE']);
    }));
});
