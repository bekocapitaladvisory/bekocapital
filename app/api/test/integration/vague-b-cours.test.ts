import { afterAll, describe, expect, it } from 'vitest';
import { requete } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import * as cours from '../../src/referentiel/cours.js';
import { evaluerCloture } from '../../src/tenue/seance.js';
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

describe.skipIf(!baseDisponible)('cotation : saisie et validation des cours', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('saisie par le back office, validation par une autre personne, modification qui retire la validation', () =>
    dansTransactionAnnulee(async (tx) => {
      const r = await requete(tx).query(`SELECT CAST(id AS INT) AS id FROM tenue.seance WHERE statut = N'OUVERTE'`);
      const idSeance = r.recordset[0]?.id as number | undefined;
      if (!idSeance) return;
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      const mo = { id: await utilisateurAvecRole(tx, 'MIDDLE_OFFICE'), login: 'essai_mo' };

      const avant = await cours.listerCours(tx, idSeance, 'ACTION', false);
      const titre = avant.lignes[0]!;
      const saisie = { idTitre: titre.idTitre, coursOuverture: 1000, coursCloture: 1050, coursCloturePourcentage: null, coursHaut: 1100, coursBas: 990 };

      expect(await code(cours.saisirCours(tx, bo, idSeance, [{ ...saisie, coursCloture: 0 }]))).toBe('COURS_CLOTURE_REQUIS');
      expect(await code(cours.saisirCours(tx, bo, idSeance, [{ ...saisie, coursHaut: 900 }]))).toBe('COURS_HAUT_BAS');
      await cours.saisirCours(tx, bo, idSeance, [saisie]);
      expect((await cours.saisirCours(tx, bo, idSeance, [saisie])).modifies).toBe(0);

      const ligne = (await cours.listerCours(tx, idSeance, 'ACTION', false)).lignes.find((l) => l.idTitre === titre.idTitre)!;
      expect(ligne.coursCloture).toBe(1050);
      expect(ligne.source).toBe('SAISIE');
      expect(await code(cours.validerCours(tx, bo, idSeance, [ligne.idCours!]))).toBe('VALIDATION_INTERDITE');
      expect((await cours.validerCours(tx, mo, idSeance, [ligne.idCours!])).valides).toBe(1);

      const modif = await cours.saisirCours(tx, bo, idSeance, [{ ...saisie, coursCloture: 1060 }]);
      expect(modif.devalides).toBe(1);
      const apres = (await cours.listerCours(tx, idSeance, 'ACTION', false)).lignes.find((l) => l.idTitre === titre.idTitre)!;
      expect(apres.valide).toBe(false);
    }));

  it('la clôture compte les cours validés ; une séance clôturée refuse la saisie', () =>
    dansTransactionAnnulee(async (tx) => {
      const r = await requete(tx).query(`
        SELECT (SELECT CAST(id AS INT) FROM tenue.seance WHERE statut = N'OUVERTE') AS ouverte,
               (SELECT TOP (1) CAST(id AS INT) FROM tenue.seance WHERE statut = N'CLOTUREE' ORDER BY date_seance DESC) AS cloturee`);
      const { ouverte, cloturee } = r.recordset[0] as { ouverte: number | null; cloturee: number | null };
      const bo = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_bo' };
      if (cloturee) {
        const titre = (await cours.listerCours(tx, cloturee, 'ACTION', false)).lignes[0]!;
        const saisie = { idTitre: titre.idTitre, coursOuverture: null, coursCloture: 10, coursCloturePourcentage: null, coursHaut: null, coursBas: null };
        expect(await code(cours.saisirCours(tx, bo, cloturee, [saisie]))).toBe('SEANCE_NON_OUVERTE');
      }
      if (!ouverte) return;

      // Les cours repris d'Atlantis sont saisis par un utilisateur d'Atlantis : le back office peut les valider.
      const avant = (await evaluerCloture(tx, ouverte)).conditions.find((c) => c.code === 'COURS_VALIDES')!;
      const a = await cours.listerCours(tx, ouverte, 'ACTION', false);
      const ids = a.lignes.filter((l) => l.idCours && !l.valide && ((l.coursCloture ?? 0) > 0 || (l.coursCloturePourcentage ?? 0) > 0)).map((l) => l.idCours!);
      if (!ids.length) return;
      await cours.validerCours(tx, bo, ouverte, ids);
      const apres = (await evaluerCloture(tx, ouverte)).conditions.find((c) => c.code === 'COURS_VALIDES')!;
      expect(apres.restants).toBe(avant.restants - ids.length);
    }));
});
