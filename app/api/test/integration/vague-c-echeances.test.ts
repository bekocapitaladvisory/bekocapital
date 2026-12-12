import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as echeances from '../../src/tenue/echeances.js';
import { tauxIrcm } from '../../src/tenue/fiscalite.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import {
  comptesOperationnels, entreeTitres, obligationAvecEcheance, pieceDe, soldeEspeces, tauxIrcmEssai,
} from './fixtures-evenements.js';
import { code, lecteurDe, porteurs } from './operations.js';

/** ACC-006 : VN 10 000, coupon unitaire 550, trois porteurs, dernière échéance in fine. */
const ACC_006 = { porteurs: [30000, 10256, 5154], nombre: 45410, valeurNominale: 10000, interets: 24_975_500, capital: 454_100_000 };

async function position(tx: sql.Transaction, idCompteTitre: number, idTitre: number) {
  const r = await requete(tx).input('ct', sql.BigInt, idCompteTitre).input('t', sql.BigInt, idTitre).query(`
    SELECT ISNULL((SELECT quantite FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @t), 0) AS q`);
  return Number(r.recordset[0]!.q);
}

describe.skipIf(!baseDisponible)('vague C — paiements d’échéance (coupons et remboursements)', () => {
  afterAll(() => fermerPool());

  it('ACC-006 : la dernière échéance rembourse 454 100 000 et paie 24 975 500 aux trois porteurs, sans IRCM', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const comptes = await comptesOperationnels(tx, 3);
      const o = await obligationAvecEcheance(tx, {
        date: '2026-11-16', nombre: ACC_006.nombre, titresAmortis: ACC_006.nombre, valeurNominale: ACC_006.valeurNominale, interets: ACC_006.interets,
      });
      for (const [i, q] of ACC_006.porteurs.entries()) await entreeTitres(tx, comptes[i]!.idCompteTitre, o.idTitre, q, 10000, '2026-06-01');
      // Un taux saisi par erreur sur REC reste sans effet : l'IRCM ne frappe que les dividendes.
      await tauxIrcmEssai(tx, 'REC', 16.5);
      const soldesAvant: number[] = [];
      for (const c of comptes) soldesAvant.push(await soldeEspeces(tx, c.idCompteEspeces));

      const aPayer = await echeances.echeancesAPayer(tx);
      expect(aPayer.echeances.find((x) => x.id === o.idEcheance)).toMatchObject({ couponUnitaire: 550, aVenir: false, anterieureReprise: false });

      const p = await echeances.preparer(tx, bo!, {
        idEcheance: o.idEcheance, dateValeur: '2026-11-16', libelle: null, capitalRecu: null, interetRecu: null, idBanque: null,
      });
      expect(p).toMatchObject({ porteurs: 3, niveaux: 1 });
      expect(await code(echeances.preparer(tx, bo!, {
        idEcheance: o.idEcheance, dateValeur: '2026-11-16', libelle: null, capitalRecu: null, interetRecu: null, idBanque: null,
      }))).toBe('EVENEMENT_EN_COURS');

      const f = await echeances.fiche(tx, lecteurDe(bo!), p.id);
      expect(f.evenement).toMatchObject({ capitalRecu: ACC_006.capital, interetRecu: ACC_006.interets, statut: 'EN_ATTENTE' });
      expect(f.lignes.map((x) => [x.quantiteAvant, x.quantiteAmortie, x.capital, x.interet]).sort((a, b) => b[0]! - a[0]!)).toEqual([
        [30000, 30000, 300_000_000, 16_500_000],
        [10256, 10256, 102_560_000, 5_640_800],
        [5154, 5154, 51_540_000, 2_834_700],
      ]);
      expect(f.totaux.net).toBe(ACC_006.capital + ACC_006.interets);
      expect(f.ecarts).toEqual({ capital: 0, interet: 0 });
      expect(f.validation.refus).toBeTruthy();

      // Une quantité amortie réduite déséquilibre la répartition : la validation est refusée (RGM-061).
      const petite = f.lignes.find((x) => x.quantiteAvant === 5154)!;
      const correction = (q: number): echeances.Correction => ({
        dateValeur: '2026-11-16', libelle: null, capitalRecu: ACC_006.capital, interetRecu: ACC_006.interets, idBanque: null,
        lignes: [{ id: petite.id, quantiteAmortie: q }],
      });
      await echeances.corriger(tx, bo!, p.id, correction(5000));
      expect((await echeances.fiche(tx, lecteurDe(bo!), p.id)).ecarts.capital).toBe(1_540_000);
      expect(await code(echeances.valider(tx, mo!, p.id))).toBe('EVENEMENT_DESEQUILIBRE');
      expect(await code(echeances.corriger(tx, bo!, p.id, correction(5155)))).toBe('QUANTITE_AMORTIE_INVALIDE');
      await echeances.corriger(tx, bo!, p.id, correction(5154));

      expect(await code(echeances.valider(tx, bo!, p.id))).toBe('VALIDATION_INTERDITE');
      const v = await echeances.valider(tx, mo!, p.id);
      expect(v).toMatchObject({ statut: 'VALIDEE', bilan: { operations: 3, capital: ACC_006.capital, interet: ACC_006.interets } });

      const apres = await echeances.fiche(tx, lecteurDe(mo!), p.id);
      for (const [i, c] of comptes.entries()) {
        expect(await position(tx, c.idCompteTitre, o.idTitre)).toBe(0);
        const ligne = apres.lignes.find((x) => x.idCompteTitre === c.idCompteTitre)!;
        expect(ligne.net).toBe(ligne.capital + ligne.interet);
        expect(await soldeEspeces(tx, c.idCompteEspeces)).toBe(soldesAvant[i]! + ligne.net);
      }

      const ops = await requete(tx).input('ref', sql.NVarChar(64), p.numero).query(`
        SELECT CAST(o.id AS INT) AS id, t.code, o.montant_net AS net, o.total_frais AS frais FROM tenue.operation o
        JOIN referentiel.type_operation t ON t.id = o.id_type_operation
        WHERE o.reference = @ref AND o.id_compte_titre IS NOT NULL ORDER BY o.montant_net DESC`);
      expect(ops.recordset.map((x) => x.code)).toEqual(['REC', 'REC', 'REC']);
      const premiere = ops.recordset[0]!;
      const piece = await pieceDe(tx, premiere.id);
      expect(piece.reduce((s, x) => s + x.debit - x.credit, 0)).toBe(0);
      expect(piece).toEqual(expect.arrayContaining([expect.objectContaining({ compte: '47310000', credit: 316_500_000 })]));
      expect(piece.some((x) => x.compte === '44780000')).toBe(false);
      expect(Number(premiere.frais)).toBe(0);

      const ec = await requete(tx).input('ec', sql.BigInt, o.idEcheance).query(`SELECT rembourse FROM referentiel.titre_echeancier WHERE id = @ec`);
      expect(ec.recordset[0]!.rembourse).toBe(true);
      expect((await echeances.echeancesAPayer(tx)).echeances.some((x) => x.id === o.idEcheance)).toBe(false);

      // Un paiement d'échéance ne s'extourne pas depuis l'écran des espèces.
      expect(await code(mvt.extournerMouvement(tx, bo!, lecteurDe(bo!), premiere.id, 'Erreur de paiement constatée', null)))
        .toBe('EXTOURNE_INTERDITE');
    }));

  it('l’IRCM ne frappe que les dividendes', () =>
    dansTransactionAnnulee(async (tx) => {
      await tauxIrcmEssai(tx, 'PIN', 16.5);
      const p = { typeTitre: 'OBL', resident: true, date: '2026-12-01' };
      expect(await tauxIrcm(tx, { ...p, typeOperation: 'PDV' })).toBe(10);
      expect(await tauxIrcm(tx, { ...p, typeOperation: 'PIN' })).toBe(0);
      expect(await tauxIrcm(tx, { ...p, typeOperation: 'INT_CRED' })).toBe(0);
    }));

  it('coupon seul : rejet, correction, annulation par l’auteur ; l’échéance redevient payable', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo, bo2] = await porteurs(tx, 'BACK_OFFICE', 2);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const [c] = await comptesOperationnels(tx, 1);
      const o = await obligationAvecEcheance(tx, { date: '2026-11-10', nombre: 1000, titresAmortis: 0, valeurNominale: 10000, interets: 625_000 });
      await entreeTitres(tx, c!.idCompteTitre, o.idTitre, 400, 10000, '2026-01-15');
      // Un achat postérieur à l'échéance n'ouvre pas droit au coupon.
      await entreeTitres(tx, c!.idCompteTitre, o.idTitre, 100, 10000, '2026-11-11');

      const saisie = { idEcheance: o.idEcheance, dateValeur: '2026-11-10', libelle: null, capitalRecu: null, interetRecu: null, idBanque: null };
      const p = await echeances.preparer(tx, bo!, saisie);
      const f = await echeances.fiche(tx, lecteurDe(bo!), p.id);
      expect(f.lignes).toEqual([expect.objectContaining({ quantiteAvant: 400, quantiteAmortie: 0, capital: 0, interet: 250_000, })]);

      await echeances.rejeter(tx, mo!, p.id, 'Montant reçu à confirmer avec l’émetteur');
      expect((await echeances.compteurs(tx)).REJETEE).toBeGreaterThan(0);
      expect(await code(echeances.annuler(tx, bo2!, p.id, 'Paiement préparé par erreur'))).toBe('ACTION_INTERDITE');
      await echeances.annuler(tx, bo!, p.id, 'Paiement préparé par erreur');
      expect((await echeances.echeancesAPayer(tx)).echeances.some((x) => x.id === o.idEcheance)).toBe(true);

      const p2 = await echeances.preparer(tx, bo!, saisie);
      const v = await echeances.valider(tx, mo!, p2.id);
      expect(v.bilan).toMatchObject({ operations: 1, capital: 0, interet: 250_000 });
      expect(await position(tx, c!.idCompteTitre, o.idTitre)).toBe(500);
      const op = await requete(tx).input('ref', sql.NVarChar(64), p2.numero).query(`
        SELECT t.code FROM tenue.operation o JOIN referentiel.type_operation t ON t.id = o.id_type_operation
        WHERE o.reference = @ref AND o.id_compte_titre IS NOT NULL`);
      expect(op.recordset.map((x) => x.code)).toEqual(['PIN']);
    }));

  it('un événement repris d’Atlantis resté en attente ne se valide pas, mais s’annule', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const r = await requete(tx).query(`
        SELECT TOP 1 CAST(id AS INT) AS id FROM tenue.evenement_valeur
        WHERE legacy_id_atlantis IS NOT NULL AND id_operation IS NULL AND statut = N'EN_ATTENTE'`);
      if (!r.recordset.length) return;
      const id = r.recordset[0]!.id as number;
      const f = await echeances.fiche(tx, lecteurDe(mo!), id);
      expect(f.evenement.repris).toBe(true);
      expect(f.validation.refus).toMatch(/annulez-le/);
      expect(await code(echeances.valider(tx, mo!, id))).toBe('OPERATION_NON_MODIFIABLE');
      expect((await echeances.annuler(tx, bo!, id, 'Repris d’Atlantis, à préparer de nouveau')).statut).toBe('ANNULEE');
    }));
});
