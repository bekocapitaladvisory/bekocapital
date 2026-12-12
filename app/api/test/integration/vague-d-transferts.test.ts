import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as transferts from '../../src/marche/transferts.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { entreeTitres, seance, soldeEspeces } from './fixtures-evenements.js';
import { compteStandard, equilibre, grilleEnVigueur, position } from './marche.js';
import { code, erreurMetier, lecteurDe, porteurs } from './operations.js';

async function titre(tx: sql.Transaction, cote: boolean) {
  const r = await requete(tx).input('c', sql.Bit, cote).query(`
    SELECT TOP (1) CAST(id AS INT) AS id, code FROM referentiel.titre WHERE statut = N'ACTIF' AND est_cote = @c ORDER BY code`);
  return r.recordset[0] as { id: number; code: string };
}

async function societeExterne(tx: sql.Transaction) {
  const r = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.societe WHERE code <> N'BEKO' AND actif = 1 ORDER BY id`);
  return Number(r.recordset[0]!.id);
}

describe.skipIf(!baseDisponible)('vague D — transferts de titres et intégration de titres privés', () => {
  afterAll(() => fermerPool());

  it('transfert interne : titres réservés, deux opérations validées ensemble, CMP repris, frais et pièce SC_TRT', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const a = await compteStandard(tx, 1_000_000, s.d, 0);
      const b = await compteStandard(tx, 0, s.d, 1);
      const t = await titre(tx, true);
      await entreeTitres(tx, a.idCompteTitre, t.id, 100, 12_000, '2026-06-01');
      const soldeAvant = await soldeEspeces(tx, a.idCompteEspeces);

      const ligne = { idTitre: t.id, quantite: 40, cours: null, fraisSdb: 10_000, fraisDepositaire: 2_000, referenceDepositaire: 'DCBR-1' };
      const saisie: transferts.SaisieTransfert = {
        type: 'INTERNE', libelle: 'Transfert interne de test', reference: 'TF-TEST-1', idCompteSource: a.idCompteTitre,
        idCompteDestination: b.idCompteTitre, idSocieteExterne: null, lignes: [ligne],
      };
      expect((await erreurMetier(transferts.saisir(tx, bo!, lecteurDe(bo!), { ...saisie, lignes: [{ ...ligne, quantite: 101 }] })))?.alerte).toBe('ALR-032');

      // Frais : 10 000 + TVA 1 925 + dépositaire 2 000 = 13 925, réservés sur le compte qui livre.
      const r = await transferts.saisir(tx, bo!, lecteurDe(bo!), saisie);
      expect(r).toMatchObject({ frais: 13_925 });
      expect(r.numero).toMatch(/^TRF-/);
      expect(await position(tx, a.idCompteTitre, t.id)).toMatchObject({ quantite: 100, disponible: 60 });

      expect((await erreurMetier(transferts.valider(tx, bo!, lecteurDe(bo!), r.id)))?.alerte).toBe('ALR-011');
      expect(await transferts.valider(tx, mo!, lecteurDe(mo!), r.id)).toMatchObject({ statut: 'VALIDEE' });
      expect(await position(tx, a.idCompteTitre, t.id)).toMatchObject({ quantite: 60, disponible: 60, cmp: 12_000 });
      expect(await position(tx, b.idCompteTitre, t.id)).toMatchObject({ quantite: 40, cmp: 12_000 });
      expect(await soldeEspeces(tx, a.idCompteEspeces)).toBe(soldeAvant - 13_925);

      const f = await transferts.fiche(tx, lecteurDe(mo!), r.id, mo!.login);
      expect(f.transfert).toMatchObject({ statut: 'VALIDEE', type: 'INTERNE' });
      expect(f.lignes[0]!.idOperationDestination).not.toBeNull();
      const p = await equilibre(tx, f.lignes[0]!.idOperation!);
      expect([p.debit, p.credit]).toEqual([13_925, 13_925]);
      expect(p.lignes.find((x) => x.compte === '52111000')).toMatchObject({ credit: 2_000 });
      expect(p.lignes.find((x) => x.compte === '70610020')).toMatchObject({ credit: 10_000 });
    }));

  it('transfert sortant rejeté puis annulé : réservation levée, rien d’écrit', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const a = await compteStandard(tx, 0, s.d, 0);
      const t = await titre(tx, true);
      await entreeTitres(tx, a.idCompteTitre, t.id, 50, 10_000, '2026-06-01');
      const r = await transferts.saisir(tx, bo!, lecteurDe(bo!), {
        type: 'SORTANT', libelle: 'Transfert vers une banque', reference: 'TF-TEST-2', idCompteSource: a.idCompteTitre, idCompteDestination: null,
        idSocieteExterne: await societeExterne(tx), lignes: [{ idTitre: t.id, quantite: 50, cours: null, fraisSdb: 0, fraisDepositaire: 0, referenceDepositaire: null }],
      });
      expect((await position(tx, a.idCompteTitre, t.id)).disponible).toBe(0);
      await transferts.rejeter(tx, mo!, lecteurDe(mo!), r.id, 'Référence DCBR à confirmer');
      expect(await code(transferts.valider(tx, mo!, lecteurDe(mo!), r.id))).toBe('TRANSFERT_NON_MODIFIABLE');
      await transferts.annuler(tx, bo!, lecteurDe(bo!), r.id, 'Instruction retirée par le client');
      expect(await position(tx, a.idCompteTitre, t.id)).toMatchObject({ quantite: 50, disponible: 50 });
    }));

  it('intégration de titres privés : non coté seulement, position créée sans flux financier', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const a = await compteStandard(tx, 0, s.d, 0);
      const cote = await titre(tx, true);
      const prive = await titre(tx, false);
      const solde = await soldeEspeces(tx, a.idCompteEspeces);
      expect(await code(transferts.integrer(tx, bo!, lecteurDe(bo!), {
        idCompteTitre: a.idCompteTitre, idTitre: cote.id, quantite: 10, cours: 1_000, libelle: null, reference: null,
      }))).toBe('TITRE_COTE');
      const r = await transferts.integrer(tx, bo!, lecteurDe(bo!), {
        idCompteTitre: a.idCompteTitre, idTitre: prive.id, quantite: 250, cours: 20_000, libelle: null, reference: 'DEMAT-1',
      });
      expect(r.frais).toBe(0);
      await transferts.valider(tx, mo!, lecteurDe(mo!), r.id);
      expect(await position(tx, a.idCompteTitre, prive.id)).toMatchObject({ quantite: 250, cmp: 20_000 });
      expect(await soldeEspeces(tx, a.idCompteEspeces)).toBe(solde);
    }));
});
