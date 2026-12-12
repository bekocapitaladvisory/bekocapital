import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { declencher, regleEnVigueur } from '../../src/noyau/alertes.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import { evaluerComptages } from '../../src/tenue/seance.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool, poolEssai } from './base.js';
import { compteProvisionne, deuxNiveaux, erreurMetier, lecteurDe, porteurs, saisie } from './operations.js';

/**
 * Porte de sortie de la vague C (PLAN_ARCHITECTURE_LIVRAISON §6) : une opération validée à deux niveaux produit ses
 * mouvements ; leur suppression est refusée par SQL ; une alerte bloquante du catalogue ALR est levée et affichée.
 */
describe.skipIf(!baseDisponible)('vague C — porte de sortie', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('opération validée à deux niveaux : mouvement passé, puis suppression refusée par SQL', async () => {
    const tx = new sql.Transaction(await poolEssai());
    await tx.begin();
    try {
      await deuxNiveaux(tx);
      const [bo1, bo2] = await porteurs(tx, 'BACK_OFFICE', 2);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 0);
      const op = await mvt.saisirMouvement(tx, bo1!, lecteurDe(bo1!), saisie(c.idCompteTitre, 'APL', 75_000), null);
      expect(op.niveaux).toBe(2);
      expect((await mvt.validerMouvement(tx, bo2!, lecteurDe(bo2!), op.id)).statut).toBe('EN_ATTENTE');
      expect((await mvt.validerMouvement(tx, mo!, lecteurDe(mo!), op.id)).statut).toBe('VALIDEE');

      const m = await requete(tx).input('op', sql.BigInt, op.id).query(`
        SELECT sens, montant FROM tenue.mouvement_especes WHERE id_operation = @op`);
      expect(m.recordset).toMatchObject([{ sens: 'CREDIT' }]);
      expect(Number(m.recordset[0]!.montant)).toBe(75_000);

      // La suppression lève une erreur du trigger, qui annule la transaction : c'est la dernière instruction de l'essai.
      const refus = await requete(tx).input('op', sql.BigInt, op.id)
        .query(`DELETE FROM tenue.mouvement_especes WHERE id_operation = @op`)
        .then(() => null, (e: Error) => e.message);
      expect(refus).toMatch(/mouvement/i);
    } finally {
      await tx.rollback().catch(() => undefined);
    }
  });

  it('alerte bloquante : retrait au-delà du disponible refusé avec ALR-024, journalisé, escaladé', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteProvisionne(tx, 0);

      const e = await erreurMetier(mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(c.idCompteTitre, 'RTL', c.disponible + 1), null));
      expect(e).toMatchObject({ code: 'PROVISION_INSUFFISANTE', alerte: 'ALR-024' });

      // Ce que la gestion des erreurs fait de ce refus : le libellé du catalogue, la trace, l'alerte aux profils en escalade.
      await requete(tx).query(`
        INSERT INTO referentiel.alerte_regle_destinataire (id_alerte_regle, code_profil, escalade, cree_par)
        SELECT ar.id, N'MIDDLE_OFFICE', 1, N'essai' FROM referentiel.alerte_regle ar
        WHERE ar.code = N'ALR-024' AND NOT EXISTS (
          SELECT 1 FROM referentiel.alerte_regle_destinataire d WHERE d.id_alerte_regle = ar.id AND d.code_profil = N'MIDDLE_OFFICE');
        UPDATE d SET escalade = 1 FROM referentiel.alerte_regle_destinataire d
        JOIN referentiel.alerte_regle ar ON ar.id = d.id_alerte_regle WHERE ar.code = N'ALR-024' AND d.code_profil = N'MIDDLE_OFFICE';`);
      const regle = await declencher(tx, e!.alerte!, { idUtilisateur: bo!.id, refus: e!.code, message: e!.message });
      expect(regle).toEqual({ code: 'ALR-024', libelle: 'Retrait ou virement supérieur au disponible', criticite: 'BLOQUANTE' });

      const trace = await requete(tx).input('u', sql.BigInt, bo!.id).query(`
        SELECT JSON_VALUE(detail, '$.alerte') AS alerte, JSON_VALUE(detail, '$.refus') AS refus
        FROM securite.evenement_audit WHERE id_utilisateur = @u AND action = N'ALERTE_DECLENCHEE'`);
      expect(trace.recordset).toEqual([{ alerte: 'ALR-024', refus: 'PROVISION_INSUFFISANTE' }]);
      const alerte = await requete(tx).input('u', sql.BigInt, mo!.id).query(`
        SELECT nature, criticite, code_alerte AS code, titre FROM securite.notification WHERE id_utilisateur = @u`);
      expect(alerte.recordset).toEqual([{
        nature: 'ALERTE', criticite: 'BLOQUANTE', code: 'ALR-024', titre: 'ALR-024 · Retrait ou virement supérieur au disponible',
      }]);
      const auteur = await requete(tx).input('u', sql.BigInt, bo!.id).query(`SELECT COUNT(*) AS n FROM securite.notification WHERE id_utilisateur = @u`);
      expect(auteur.recordset[0]!.n).toBe(0);

      // Une règle désactivée refuse toujours, sans trace d'alerte.
      await requete(tx).query(`UPDATE referentiel.alerte_regle SET actif = 0 WHERE code = N'ALR-024'`);
      expect(await regleEnVigueur(tx, 'ALR-024')).toBeNull();
      expect(await erreurMetier(mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(c.idCompteTitre, 'RTL', c.disponible + 1), null)))
        .toMatchObject({ code: 'PROVISION_INSUFFISANTE' });
    }));

  it('auto-validation refusée avec ALR-011 ; conditions de clôture de séance rattachées à ALR-002 à ALR-005', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const c = await compteProvisionne(tx, 0);
      const op = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(c.idCompteTitre, 'APL', 5_000), null);
      expect(await erreurMetier(mvt.validerMouvement(tx, bo!, lecteurDe(bo!), op.id))).toMatchObject({ code: 'VALIDATION_INTERDITE', alerte: 'ALR-011' });

      const e = evaluerComptages({ titresAttendus: 3, coursManquants: 1, coursNonValides: 2, saisiesEnAttente: 4, importeesEnAttente: 0, importeesInvalides: 1 });
      expect(e.conditions.filter((x) => !x.remplie).map((x) => x.alerte)).toEqual(['ALR-002', 'ALR-003', 'ALR-004', 'ALR-005']);
    }));
});
