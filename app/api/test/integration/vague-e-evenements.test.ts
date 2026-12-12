import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as ev from '../../src/tenue/evenementsValeurs.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { comptesOperationnels, entreeTitres, pieceDe, soldeEspeces, tauxIrcmEssai } from './fixtures-evenements.js';
import { code, lecteurDe, porteurs } from './operations.js';

const parametres = (p: Partial<ev.Parametres>): ev.Parametres => ({
  dateReference: null, dateValeur: '2026-11-16', libelle: null, exercice: null, dividendeUnitaire: null, quantiteAttribuee: null,
  quantiteBase: null, prixRompu: null, paiementRompus: false, coefficient: null, montantRecu: null, idBanque: null, ...p,
});

/** Titre du type, sans aucun mouvement ni événement : ses porteurs sont ceux de l'essai. */
async function titreVierge(tx: sql.Transaction, type: string) {
  const r = await requete(tx).input('type', sql.NVarChar(64), type).query(`
    SELECT TOP (1) CAST(ti.id AS INT) AS id, ti.code FROM referentiel.titre ti
    WHERE ti.type_titre = @type AND NOT EXISTS (SELECT 1 FROM tenue.mouvement_titre m WHERE m.id_titre = ti.id)
      AND NOT EXISTS (SELECT 1 FROM tenue.evenement_valeur v WHERE v.id_titre = ti.id)
    ORDER BY ti.id`);
  return r.recordset[0] as { id: number; code: string };
}

async function position(tx: sql.Transaction, idCompteTitre: number, idTitre: number) {
  const r = await requete(tx).input('ct', sql.BigInt, idCompteTitre).input('t', sql.BigInt, idTitre).query(`
    SELECT ISNULL(quantite, 0) AS q, cmp FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @t`);
  const x = r.recordset[0];
  return { q: Number(x?.q ?? 0), cmp: x?.cmp == null ? null : Number(x.cmp) };
}

async function operationDe(tx: sql.Transaction, numero: string) {
  const r = await requete(tx).input('n', sql.NVarChar(64), numero).query(`
    SELECT CAST(o.id AS INT) AS id, t.code FROM tenue.operation o JOIN referentiel.type_operation t ON t.id = o.id_type_operation
    WHERE o.numero = @n`);
  return r.recordset[0] as { id: number; code: string };
}

describe.skipIf(!baseDisponible)('vague E — événements sur valeurs', () => {
  afterAll(() => fermerPool());

  it('dividende avec IRCM, attribution gratuite avec rompus, puis fractionnement d’une action', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const comptes = await comptesOperationnels(tx, 4);
      const action = await titreVierge(tx, 'ACT');
      await requete(tx).input('t', sql.BigInt, action.id).query(`UPDATE referentiel.titre SET valeur_nominale = 10000 WHERE id = @t`);
      const quantites = [1000, 300, 7];
      for (const [i, q] of quantites.entries()) await entreeTitres(tx, comptes[i]!.idCompteTitre, action.id, q, 10000, '2026-11-02');
      // Entré après le détachement du dividende : il n'y a pas droit, mais il reçoit l'attribution.
      await entreeTitres(tx, comptes[3]!.idCompteTitre, action.id, 30, 12000, '2026-11-12');
      await tauxIrcmEssai(tx, 'PDV', 16.5);

      expect(await code(ev.preparer(tx, bo!, { type: 'DIVIDENDE', idTitre: action.id, ...parametres({ dateReference: '2026-11-01', dividendeUnitaire: 2500 }) })))
        .toBe('AUCUN_PORTEUR');
      expect((await ev.candidats(tx, 'DIVIDENDE')).titres.some((t) => t.id === action.id)).toBe(true);

      // Dividende : 2 500 brut par titre, IRCM 16,5 %, le montant reçu saisi faux bloque la validation (RGM-061).
      const div = await ev.preparer(tx, bo!, {
        type: 'DIVIDENDE', idTitre: action.id,
        ...parametres({ dateReference: '2026-11-10', dividendeUnitaire: 2500, exercice: '2025', montantRecu: 3_000_000 }),
      });
      expect(div).toMatchObject({ porteurs: 3, niveaux: 1 });
      expect(await code(ev.preparer(tx, bo!, {
        type: 'DIVIDENDE', idTitre: action.id, ...parametres({ dateReference: '2026-11-10', dividendeUnitaire: 2500 }),
      }))).toBe('EVENEMENT_EN_COURS');
      let f = await ev.fiche(tx, lecteurDe(bo!), div.id);
      expect(f.lignes.map((l) => [l.quantiteAvant, l.brut, l.retenue, l.net]).sort((a, b) => b[0]! - a[0]!)).toEqual([
        [1000, 2_500_000, 412_500, 2_087_500],
        [300, 750_000, 123_750, 626_250],
        [7, 17_500, 2_888, 14_612],
      ]);
      expect(f.ecart).toBe(3_000_000 - 3_267_500);
      expect(await code(ev.valider(tx, mo!, div.id))).toBe('EVENEMENT_DESEQUILIBRE');
      await ev.corriger(tx, bo!, div.id, parametres({ dateReference: '2026-11-10', dividendeUnitaire: 2500, exercice: '2025' }));
      f = await ev.fiche(tx, lecteurDe(bo!), div.id);
      expect(f.ecart).toBe(0);
      expect(f.evenement).toMatchObject({ montantRecu: 3_267_500, dividendeUnitaire: 2500, statut: 'EN_ATTENTE' });

      const soldesAvant: number[] = [];
      for (const c of comptes) soldesAvant.push(await soldeEspeces(tx, c.idCompteEspeces));
      expect(await code(ev.valider(tx, bo!, div.id))).toBe('VALIDATION_INTERDITE');
      const v = await ev.valider(tx, mo!, div.id);
      expect(v).toMatchObject({ statut: 'VALIDEE', bilan: { operations: 3, brut: 3_267_500, retenue: 539_138, net: 2_728_362 } });
      expect(await soldeEspeces(tx, comptes[0]!.idCompteEspeces) - soldesAvant[0]!).toBe(2_087_500);
      expect(await soldeEspeces(tx, comptes[3]!.idCompteEspeces)).toBe(soldesAvant[3]);
      const ligne = (await ev.fiche(tx, lecteurDe(mo!), div.id)).lignes.find((l) => l.idCompteTitre === comptes[0]!.idCompteTitre)!;
      const op = await operationDe(tx, ligne.operation!);
      expect(op.code).toBe('PDV');
      expect(await pieceDe(tx, op.id)).toEqual([
        { compte: '57110000', debit: 2_500_000, credit: 0 },
        { compte: '47310000', debit: 0, credit: 2_087_500 },
        { compte: '44780000', debit: 0, credit: 412_500 },
      ]);

      // Attribution gratuite : 1 pour 3, rompus payés 9 000 le titre.
      const atg = await ev.preparer(tx, bo!, {
        type: 'ATTRIBUTION_GRATUITE', idTitre: action.id,
        ...parametres({ dateReference: '2026-11-14', quantiteAttribuee: 1, quantiteBase: 3, paiementRompus: true, prixRompu: 9000 }),
      });
      expect(atg.porteurs).toBe(4);
      f = await ev.fiche(tx, lecteurDe(bo!), atg.id);
      expect(f.lignes.map((l) => [l.quantiteAvant, l.quantiteAttribuee, l.rompu, l.brut]).sort((a, b) => b[0]! - a[0]!)).toEqual([
        [1000, 333, 0.333333, 3000],
        [300, 100, 0, 0],
        [30, 10, 0, 0],
        [7, 2, 0.333333, 3000],
      ]);
      expect(f.evenement.montantRecu).toBe(6000);
      const cmpAvant = (await position(tx, comptes[0]!.idCompteTitre, action.id)).cmp!;
      expect(await ev.valider(tx, mo!, atg.id)).toMatchObject({ statut: 'VALIDEE', bilan: { operations: 4, titres: 445, net: 6000 } });
      const p0 = await position(tx, comptes[0]!.idCompteTitre, action.id);
      expect(p0.q).toBe(1333);
      expect(p0.cmp!).toBeCloseTo((cmpAvant * 1000) / 1333, 4);
      expect((await position(tx, comptes[3]!.idCompteTitre, action.id)).q).toBe(40);
      const lAtg = (await ev.fiche(tx, lecteurDe(mo!), atg.id)).lignes.find((l) => l.idCompteTitre === comptes[0]!.idCompteTitre)!;
      expect(await pieceDe(tx, (await operationDe(tx, lAtg.operation!)).id)).toEqual([
        { compte: '57110000', debit: 3000, credit: 0 },
        { compte: '47310000', debit: 0, credit: 3000 },
      ]);

      // Fractionnement par 2 après l'attribution : quantités doublées, coût conservé, nominal divisé.
      expect(await code(ev.preparer(tx, bo!, {
        type: 'FRACTIONNEMENT', idTitre: action.id, ...parametres({ dateReference: '2026-11-17', coefficient: 1 }),
      }))).toBe('COEFFICIENT_INVALIDE');
      const fra = await ev.preparer(tx, bo!, {
        type: 'FRACTIONNEMENT', idTitre: action.id, ...parametres({ dateReference: '2026-11-17', coefficient: 2 }),
      });
      const cmp1333 = p0.cmp!;
      expect(await ev.valider(tx, mo!, fra.id)).toMatchObject({ statut: 'VALIDEE', bilan: { operations: 4, titres: 1333 + 400 + 40 + 9, net: 0 } });
      const p0b = await position(tx, comptes[0]!.idCompteTitre, action.id);
      expect(p0b.q).toBe(2666);
      expect(p0b.cmp!).toBeCloseTo(cmp1333 / 2, 4);
      const vn = await requete(tx).input('t', sql.BigInt, action.id).query(`SELECT valeur_nominale AS vn FROM referentiel.titre WHERE id = @t`);
      expect(Number(vn.recordset[0]!.vn)).toBe(5000);
      const lFra = (await ev.fiche(tx, lecteurDe(mo!), fra.id)).lignes[0]!;
      expect(await pieceDe(tx, (await operationDe(tx, lFra.operation!)).id)).toEqual([]);
    }));

  it('remboursement de bon : rejet, correction, puis toute la position sort au nominal', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const comptes = await comptesOperationnels(tx, 2);
      const bon = await titreVierge(tx, 'BON');
      await requete(tx).input('t', sql.BigInt, bon.id).query(`
        UPDATE referentiel.titre SET valeur_nominale = 1000000, date_fin = '2026-11-16' WHERE id = @t`);
      await entreeTitres(tx, comptes[0]!.idCompteTitre, bon.id, 5, 980000, '2026-06-01');
      await entreeTitres(tx, comptes[1]!.idCompteTitre, bon.id, 3, 985000, '2026-06-01');

      const c = await ev.candidats(tx, 'REMBOURSEMENT_BON');
      expect(c.titres.find((t) => t.id === bon.id)).toMatchObject({ porteurs: 2, quantite: 8, valeurNominale: 1_000_000, aVenir: false });
      expect(await code(ev.preparer(tx, bo!, { type: 'DIVIDENDE', idTitre: bon.id, ...parametres({ dateReference: '2026-11-10', dividendeUnitaire: 10 }) })))
        .toBe('TITRE_INADAPTE');

      const r = await ev.preparer(tx, bo!, { type: 'REMBOURSEMENT_BON', idTitre: bon.id, ...parametres({ montantRecu: 7_000_000 }) });
      expect(await code(ev.preparer(tx, bo!, { type: 'REMBOURSEMENT_BON', idTitre: bon.id, ...parametres({}) }))).toBe('EVENEMENT_EN_COURS');
      expect((await ev.fiche(tx, lecteurDe(bo!), r.id)).ecart).toBe(-1_000_000);
      expect(await ev.rejeter(tx, mo!, r.id, 'Le montant reçu ne correspond pas à l’avis du dépositaire.')).toMatchObject({ statut: 'REJETEE' });
      expect(await code(ev.valider(tx, mo!, r.id))).toBe('OPERATION_NON_MODIFIABLE');
      expect(await code(ev.corriger(tx, mo!, r.id, parametres({})))).toBe('ACTION_INTERDITE');
      await ev.corriger(tx, bo!, r.id, parametres({ montantRecu: 8_000_000 }));
      expect((await ev.compteurs(tx)).REMBOURSEMENT_BON.EN_ATTENTE).toBeGreaterThanOrEqual(1);

      const avant = await soldeEspeces(tx, comptes[0]!.idCompteEspeces);
      expect(await ev.valider(tx, mo!, r.id)).toMatchObject({ statut: 'VALIDEE', bilan: { operations: 2, brut: 8_000_000, titres: 8 } });
      expect((await position(tx, comptes[0]!.idCompteTitre, bon.id)).q).toBe(0);
      expect(await soldeEspeces(tx, comptes[0]!.idCompteEspeces) - avant).toBe(5_000_000);
      const l = (await ev.fiche(tx, lecteurDe(mo!), r.id)).lignes.find((x) => x.idCompteTitre === comptes[0]!.idCompteTitre)!;
      expect(l).toMatchObject({ quantiteAmortie: 5, quantiteApres: 0, net: 5_000_000, statut: 'VALIDE' });
      const op = await operationDe(tx, l.operation!);
      expect(op.code).toBe('REB');
      expect(await pieceDe(tx, op.id)).toEqual([
        { compte: '57110000', debit: 5_000_000, credit: 0 },
        { compte: '47310000', debit: 0, credit: 5_000_000 },
      ]);
      expect((await ev.candidats(tx, 'REMBOURSEMENT_BON')).titres.some((t) => t.id === bon.id)).toBe(false);
      expect(await code(ev.annuler(tx, bo!, r.id, 'Annulation après validation, refusée.'))).toBe('OPERATION_NON_MODIFIABLE');
    }));
});
