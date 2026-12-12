import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as interets from '../../src/tenue/interets.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { mouvementEspeces, pieceDe, soldeEspeces, tauxIrcmEssai } from './fixtures-evenements.js';
import { code, lecteurDe, porteurs } from './operations.js';

/** Compte opérationnel sans mouvement en octobre 2026, au solde d'ouverture positif ou nul. */
async function compteCalme(tx: sql.Transaction) {
  const r = await requete(tx).query(`
    SELECT TOP (1) CAST(ct.id AS INT) AS idCompteTitre, CAST(ce.id AS INT) AS idCompteEspeces,
           ISNULL((SELECT SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END) FROM tenue.mouvement_especes m
                   WHERE m.id_compte_especes = ce.id AND m.date_valeur < '2026-10-01'), 0) AS ouverture
    FROM tenue.compte_titre ct
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF' AND ce.statut = N'OPERATIONNEL'
    WHERE ct.statut = N'OPERATIONNEL'
      AND NOT EXISTS (SELECT 1 FROM tenue.mouvement_especes m WHERE m.id_compte_especes = ce.id AND m.date_valeur >= '2026-10-01')
      AND ISNULL((SELECT SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END) FROM tenue.mouvement_especes m
                  WHERE m.id_compte_especes = ce.id AND m.date_valeur < '2026-10-01'), 0) >= 0
    ORDER BY ct.id`);
  const c = r.recordset[0]!;
  return { idCompteTitre: c.idCompteTitre as number, idCompteEspeces: c.idCompteEspeces as number, ouverture: Number(c.ouverture) };
}

describe.skipIf(!baseDisponible)('vague C — intérêts créditeurs des comptes espèces', () => {
  afterAll(() => fermerPool());

  it('solde de fin de journée × taux du compte / 365, sans IRCM ; un mouvement tardif impose de recalculer', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const [dir] = await porteurs(tx, 'DIRECTION', 1);
      const l = lecteurDe(dir!);
      const c = await compteCalme(tx);

      await interets.fixerTaux(tx, dir!, l, { idCompteTitre: null, taux: 3.65, dateDebut: '2026-10-01', motif: 'Taux de la société' });
      await interets.fixerTaux(tx, dir!, l, { idCompteTitre: c.idCompteTitre, taux: 7.3, dateDebut: '2026-10-01', motif: 'Convention' });
      // Un taux saisi par erreur sur INT_CRED reste sans effet : l'IRCM ne frappe que les dividendes.
      await tauxIrcmEssai(tx, 'INT_CRED', 16.5);
      await mouvementEspeces(tx, c.idCompteTitre, c.idCompteEspeces, 'CREDIT', 1_000_000, '2026-10-01');
      await mouvementEspeces(tx, c.idCompteTitre, c.idCompteEspeces, 'DEBIT', 400_000, '2026-10-21');

      // 20 jours à ouverture + 1 000 000, 11 jours à ouverture + 600 000 ; 7,3 % / 365 = 0,0002 par jour.
      const nombres = (c.ouverture + 1_000_000) * 20 + (c.ouverture + 600_000) * 11;
      const brut = Math.round(nombres * 0.0002);

      const apercu = await interets.apercu(tx, l, '2026-10');
      expect(apercu.lignes.find((x) => x.idCompteEspeces === c.idCompteEspeces)).toMatchObject({
        nombres, jours: 31, tauxMin: 7.3, tauxMax: 7.3, brut,
      });

      const calcul = await interets.calculer(tx, bo!, '2026-10');
      expect(calcul).toMatchObject({ comptes: apercu.totaux.comptes, brut: apercu.totaux.brut });
      expect(await code(interets.calculer(tx, bo!, '2026-10'))).toBe('MOIS_CALCULE');
      expect(await code(interets.calculer(tx, bo!, '2026-11'))).toBe('MOIS_NON_TERMINE');
      expect(await code(interets.fixerTaux(tx, dir!, l, { idCompteTitre: null, taux: 4, dateDebut: '2026-10-15', motif: 'Trop tôt' })))
        .toBe('PERIODE_CALCULEE');
      expect((await interets.listerTaux(tx, l)).calculeJusquAu).toBe('2026-10-31');

      await mouvementEspeces(tx, c.idCompteTitre, c.idCompteEspeces, 'CREDIT', 100_000, '2026-10-31');
      expect(await code(interets.valider(tx, bo!, calcul.id))).toBe('VALIDATION_INTERDITE');
      expect(await code(interets.valider(tx, mo!, calcul.id))).toBe('CALCUL_PERIME');
      await interets.recalculer(tx, bo!, calcul.id);

      const brut2 = brut + 20;
      const avant = await soldeEspeces(tx, c.idCompteEspeces);
      expect((await interets.valider(tx, mo!, calcul.id)).statut).toBe('VALIDEE');
      expect(await soldeEspeces(tx, c.idCompteEspeces)).toBe(avant + brut2);

      const f = await interets.fiche(tx, l, calcul.id);
      expect(f.calcul.statut).toBe('VALIDEE');
      expect(f.lignes.every((x) => x.operation != null)).toBe(true);
      const op = await requete(tx).input('ce', sql.BigInt, c.idCompteEspeces).input('ref', sql.NVarChar(64), calcul.numero).query(`
        SELECT CAST(o.id AS INT) AS id, t.code FROM tenue.operation o JOIN referentiel.type_operation t ON t.id = o.id_type_operation
        WHERE o.reference = @ref AND o.id_compte_especes = @ce`);
      expect(op.recordset[0]!.code).toBe('INT_CRED');
      expect(await pieceDe(tx, op.recordset[0]!.id)).toEqual(expect.arrayContaining([
        expect.objectContaining({ compte: '67410000', debit: brut2 }),
        expect.objectContaining({ compte: '47310000', credit: brut2 }),
      ]));
    }), 120_000);

  it('rejet puis annulation par l’auteur : le mois redevient calculable ; sans taux, rien à calculer', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo, bo2] = await porteurs(tx, 'BACK_OFFICE', 2);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const [dir] = await porteurs(tx, 'DIRECTION', 1);
      const l = lecteurDe(dir!);
      expect(await code(interets.calculer(tx, bo!, '2026-09'))).toBe('AUCUN_INTERET');

      await interets.fixerTaux(tx, dir!, l, { idCompteTitre: null, taux: 2, dateDebut: '2026-09-01', motif: 'Taux de la société' });
      const calcul = await interets.calculer(tx, bo!, '2026-09');
      await interets.rejeter(tx, mo!, calcul.id, 'Taux à confirmer par la direction');
      expect(await code(interets.annuler(tx, bo2!, calcul.id, 'Calcul à refaire'))).toBe('ACTION_INTERDITE');
      await interets.annuler(tx, bo!, calcul.id, 'Calcul à refaire');
      expect((await interets.compteurs(tx)).ANNULEE).toBeGreaterThan(0);
      expect((await interets.calculer(tx, bo!, '2026-09')).comptes).toBe(calcul.comptes);
    }), 120_000);
});
