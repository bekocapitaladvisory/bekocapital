import { afterAll, describe, expect, it } from 'vitest';
import * as securite from '../../src/administration/securiteAcces.js';
import type { Config } from '../../src/config.js';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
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

const controle = { CONTROLE_PLAGES_ADRESSES: 'actif' } as Config;
const robuste: securite.SaisiePolitique = {
  libelle: 'Stratégie d’essai',
  longueurMin: 12,
  complexite: 'AlphaNumLetMajCarSpec',
  dureeVieJours: 90,
  tentativesAvantVerrouillage: 5,
  historique: 5,
};

describe('plancher de robustesse', () => {
  it('signale chaque manque de la stratégie Atlantis active et accepte une stratégie robuste', () => {
    expect(securite.ecartsPlancher(robuste)).toEqual([]);
    expect(
      securite.ecartsPlancher({ longueurMin: 6, complexite: 'Libre', dureeVieJours: 180, tentativesAvantVerrouillage: 5, historique: 5 }),
    ).toHaveLength(2);
    expect(
      securite.ecartsPlancher({ ...robuste, dureeVieJours: null, tentativesAvantVerrouillage: 8, historique: null }),
    ).toHaveLength(3);
  });
});

describe.skipIf(!baseDisponible)('sécurité des accès', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('liste les stratégies reprises : une seule active, la stratégie Atlantis signalée sous le plancher', () =>
    dansTransactionAnnulee(async (tx) => {
      const etat = await securite.lireSecurite(tx, controle, '192.168.1.20');
      const actives = etat.politiques.filter((p) => p.actif);
      expect(actives).toHaveLength(1);
      expect(actives[0]).toMatchObject({ libelle: 'Stratégie 01', reprise: true, longueurMin: 6, complexite: 'Libre' });
      expect(actives[0]!.ecarts.length).toBeGreaterThan(0);
      expect(etat.plages.find((p) => p.debut === '192.168.1.15')).toMatchObject({ fin: '192.168.1.25', adresses: 11, actif: true });
      expect(etat).toMatchObject({ controlePlages: true, adresseCourante: '192.168.1.20', adresseCouranteAutorisee: true });
      expect(etat.comptes.actifs).toBeGreaterThan(0);
    }));

  it('refuse d’enregistrer ou d’activer une stratégie trop faible ; une seule active même sous la base', () =>
    dansTransactionAnnulee(async (tx) => {
      const adm = { id: await utilisateurAvecRole(tx, 'ADMIN_SYSTEME'), login: 'essai_adm' };
      expect(await code(securite.creerPolitique(tx, adm, { ...robuste, longueurMin: 6 }))).toBe('POLITIQUE_NON_CONFORME');
      expect(await code(securite.creerPolitique(tx, adm, { ...robuste, libelle: 'Stratégie 01' }))).toBe('POLITIQUE_EN_DOUBLE');

      const faible = (await securite.lireSecurite(tx, controle, '127.0.0.1')).politiques.find((p) => !p.actif && p.ecarts.length);
      expect(await code(securite.activerPolitique(tx, adm, faible!.id, false))).toBe('POLITIQUE_NON_CONFORME');

      const id = await securite.creerPolitique(tx, adm, robuste);
      await expect(
        requete(tx).input('id', sql.BigInt, id).query(`UPDATE securite.politique_mot_de_passe SET actif = 1 WHERE id = @id`),
      ).rejects.toThrow(/UX_politique_mdp_active/);
    }));

  it('active une stratégie, désactive la précédente, force le changement des mots de passe et trace le tout', () =>
    dansTransactionAnnulee(async (tx) => {
      const adm = { id: await utilisateurAvecRole(tx, 'ADMIN_SYSTEME'), login: 'essai_adm' };
      const id = await securite.creerPolitique(tx, adm, robuste);
      await securite.modifierPolitique(tx, adm, id, { ...robuste, longueurMin: 10 });

      const { comptesForces } = await securite.activerPolitique(tx, adm, id, true);
      expect(comptesForces).toBeGreaterThan(0);
      expect(await code(securite.activerPolitique(tx, adm, id, false))).toBe('POLITIQUE_DEJA_ACTIVE');

      const etat = await securite.lireSecurite(tx, controle, '127.0.0.1');
      expect(etat.politiques.filter((p) => p.actif).map((p) => p.id)).toEqual([id]);
      expect(etat.comptes.aChanger).toBe(etat.comptes.actifs);

      const audit = await requete(tx).input('id', sql.BigInt, id).query(`
        SELECT e.action, h.colonne, h.valeur_avant, h.valeur_apres FROM securite.evenement_audit e
        LEFT JOIN securite.historique_modification h ON h.id_evenement_audit = e.id
        WHERE e.entite = N'securite.politique_mot_de_passe' AND e.id_entite = @id ORDER BY e.id, h.colonne`);
      expect(audit.recordset.map((l) => [l.action, l.colonne, l.valeur_avant, l.valeur_apres])).toEqual([
        ['POLITIQUE_MDP_CREEE', null, null, null],
        ['POLITIQUE_MDP_MODIFIEE', 'longueur_min', '12', '10'],
        ['POLITIQUE_MDP_ACTIVEE', 'actif', 'false', 'true'],
      ]);
    }));

  it('gère les plages d’adresses sans laisser l’administrateur se couper l’accès', () =>
    dansTransactionAnnulee(async (tx) => {
      const adm = { id: await utilisateurAvecRole(tx, 'ADMIN_SYSTEME'), login: 'essai_adm' };
      const poste = '192.168.1.20';
      const plage = { debut: '10.0.0.1', fin: '10.0.0.50', actif: true };
      expect(await code(securite.creerPlage(tx, controle, adm, poste, { ...plage, fin: '10.0.0.0' }))).toBe('PLAGE_INVERSEE');
      expect(await code(securite.creerPlage(tx, controle, adm, poste, { ...plage, debut: 'poste-12' }))).toBe('ADRESSE_INVALIDE');
      expect(await code(securite.creerPlage(tx, controle, adm, '172.16.0.4', plage))).toBe('AUTO_EXCLUSION');

      const id = await securite.creerPlage(tx, controle, adm, poste, plage);
      await securite.modifierPlage(tx, controle, adm, poste, id, { ...plage, actif: false });
      const etat = await securite.lireSecurite(tx, controle, poste);
      expect(etat.plages.find((p) => p.id === id)).toMatchObject({ actif: false, adresses: 50 });

      for (const p of etat.plages.filter((x) => x.actif && x.id !== id)) {
        const r = await code(securite.modifierPlage(tx, controle, adm, poste, p.id, { debut: p.debut, fin: p.fin, actif: false }));
        if (r === 'AUTO_EXCLUSION') return;
      }
      throw new Error('Désactiver toutes les plages aurait dû être refusé.');
    }));
});
