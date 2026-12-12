import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as dossiers from '../../src/marche/dossiers.js';
import * as horsBourse from '../../src/marche/horsBourse.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { entreeTitres, seance, soldeEspeces } from './fixtures-evenements.js';
import { compteStandard, equilibre, grilleEnVigueur, position } from './marche.js';
import { code, erreurMetier, lecteurDe, porteurs } from './operations.js';

async function titre(tx: sql.Transaction, type: string, cote: boolean) {
  const r = await requete(tx).input('t', sql.NVarChar(8), type).input('c', sql.Bit, cote).query(`
    SELECT TOP (1) CAST(id AS INT) AS id, code FROM referentiel.titre WHERE statut = N'ACTIF' AND type_titre = @t AND est_cote = @c ORDER BY code`);
  return r.recordset[0] as { id: number; code: string };
}

const horsBourseVide = { interets: 0, dateValeur: null, idSocieteContrepartie: null, referenceDepositaire: null, tauxClient: null, tauxSdb: null, prixSdb: null };

describe.skipIf(!baseDisponible)('vague D — transactions sur dossier et hors bourse', () => {
  afterAll(() => fermerPool());

  it('transaction sur dossier : frais RGM-117 comme Atlantis (16 133 par partie), dénouement croisé et pièces équilibrées', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const cedant = await compteStandard(tx, 0, s.d, 0);
      const acquereur = await compteStandard(tx, 2_000_000, s.d, 1);
      const t = await titre(tx, 'ACT', true);
      await entreeTitres(tx, cedant.idCompteTitre, t.id, 30, 80_000, '2026-06-01');
      const soldeC = await soldeEspeces(tx, cedant.idCompteEspeces);
      const soldeA = await soldeEspeces(tx, acquereur.idCompteEspeces);
      const saisie: dossiers.SaisieDossier = {
        idCompteCedant: cedant.idCompteTitre, idCompteAcquereur: acquereur.idCompteTitre, dateAutorisation: s.d,
        tauxSdb: null, tauxBvmac: 0.2, tauxDcu: 0.1, lignes: [{ idTitre: t.id, quantite: 20, prixUnitaire: 88_000, cours: 90_000 }],
      };
      expect((await erreurMetier(dossiers.saisir(tx, bo!, lecteurDe(bo!), { ...saisie, lignes: [{ ...saisie.lignes[0]!, quantite: 31 }] })))?.alerte).toBe('ALR-032');

      const r = await dossiers.saisir(tx, bo!, lecteurDe(bo!), saisie);
      expect(r).toMatchObject({ totalCedant: 1_743_867, totalAcquereur: 1_776_133 });
      expect(await position(tx, cedant.idCompteTitre, t.id)).toMatchObject({ quantite: 30, disponible: 10 });

      expect((await erreurMetier(dossiers.valider(tx, bo!, lecteurDe(bo!), r.id)))?.alerte).toBe('ALR-011');
      expect(await dossiers.valider(tx, mo!, lecteurDe(mo!), r.id)).toMatchObject({ statut: 'VALIDEE' });
      expect(await position(tx, cedant.idCompteTitre, t.id)).toMatchObject({ quantite: 10, disponible: 10 });
      expect(await position(tx, acquereur.idCompteTitre, t.id)).toMatchObject({ quantite: 20, cmp: 88_000 });
      expect(await soldeEspeces(tx, cedant.idCompteEspeces)).toBe(soldeC + 1_743_867);
      expect(await soldeEspeces(tx, acquereur.idCompteEspeces)).toBe(soldeA - 1_776_133);

      const f = await dossiers.fiche(tx, lecteurDe(mo!), r.id, mo!.login);
      expect(f.dossier).toMatchObject({ statut: 'VALIDEE', negocie: 1_760_000 });
      expect(f.frais.filter((x) => x.partie === 'CEDANT').map((x) => [x.nature, x.montant]))
        .toEqual([['COURTAGE', 9_000], ['COURTAGE_BVMAC', 3_600], ['DCU', 1_800], ['TVA', 1_733]]);
      expect(f.pieces).toHaveLength(2);
      for (const op of [f.lignes[0]!.idOperationCedant!, f.lignes[0]!.idOperationAcquereur!]) {
        const p = await equilibre(tx, op);
        expect(p.debit).toBe(p.credit);
        expect(p.debit).toBeGreaterThan(0);
      }
    }));

  it('transaction sur dossier annulée : réservations levées des deux côtés', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const cedant = await compteStandard(tx, 0, s.d, 0);
      const acquereur = await compteStandard(tx, 500_000, s.d, 1);
      const t = await titre(tx, 'ACT', true);
      await entreeTitres(tx, cedant.idCompteTitre, t.id, 5, 10_000, '2026-06-01');
      const soldeA = await soldeEspeces(tx, acquereur.idCompteEspeces);
      expect((await erreurMetier(dossiers.saisir(tx, bo!, lecteurDe(bo!), {
        idCompteCedant: cedant.idCompteTitre, idCompteAcquereur: acquereur.idCompteTitre, dateAutorisation: null,
        tauxSdb: 0.5, tauxBvmac: 0.2, tauxDcu: 0.1, lignes: [{ idTitre: t.id, quantite: 5, prixUnitaire: 200_000, cours: 200_000 }],
      })))?.alerte).toBe('ALR-021');
      const r = await dossiers.saisir(tx, bo!, lecteurDe(bo!), {
        idCompteCedant: cedant.idCompteTitre, idCompteAcquereur: acquereur.idCompteTitre, dateAutorisation: null,
        tauxSdb: 0.5, tauxBvmac: 0, tauxDcu: 0, lignes: [{ idTitre: t.id, quantite: 5, prixUnitaire: 10_000, cours: 10_000 }],
      });
      await dossiers.annuler(tx, bo!, lecteurDe(bo!), r.id, 'Autorisation BVMAC non obtenue');
      expect(await position(tx, cedant.idCompteTitre, t.id)).toMatchObject({ quantite: 5, disponible: 5 });
      expect(await soldeEspeces(tx, acquereur.idCompteEspeces)).toBe(soldeA);
      const disponible = await requete(tx).input('ce', sql.BigInt, acquereur.idCompteEspeces).query(`
        SELECT COUNT(*) AS n FROM tenue.blocage_especes WHERE id_compte_especes = @ce AND type_origine = N'TRANSACTION_DOSSIER' AND actif = 1`);
      expect(Number(disponible.recordset[0]!.n)).toBe(0);
    }));

  it('marché monétaire : courtage BTA, marge conservée, marge négative refusée, dénouement et pièce SC_ACH', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 20_000_000, s.d, 0);
      const bon = await titre(tx, 'BON', false);
      const solde = await soldeEspeces(tx, c.idCompteEspeces);
      const saisie: horsBourse.SaisieHorsBourse = {
        ...horsBourseVide, marche: 'MONETAIRE', sens: 'ACHAT', idCompteTitre: c.idCompteTitre, idTitre: bon.id, quantite: 1_000, cours: 9_800,
        tauxClient: 4.5, tauxSdb: 5, prixSdb: 9_750,
      };
      expect(await code(horsBourse.saisir(tx, bo!, lecteurDe(bo!), { ...saisie, prixSdb: 9_900 }))).toBe('MARGE_NEGATIVE');
      // 9 800 000 brut ; courtage BTA 0,1 % = 9 800 ; TVA 19,25 % = 1 887.
      const r = await horsBourse.saisir(tx, bo!, lecteurDe(bo!), saisie);
      expect(r).toMatchObject({ brut: 9_800_000, frais: 11_687, net: 9_811_687, marge: 50_000 });
      expect(await horsBourse.valider(tx, mo!, lecteurDe(mo!), r.id)).toMatchObject({ statut: 'VALIDEE' });
      expect(await position(tx, c.idCompteTitre, bon.id)).toMatchObject({ quantite: 1_000 });
      expect(await soldeEspeces(tx, c.idCompteEspeces)).toBe(solde - 9_811_687);
      const p = await equilibre(tx, r.id);
      expect([p.debit, p.credit]).toEqual([9_811_687, 9_811_687]);
      const f = await horsBourse.fiche(tx, lecteurDe(mo!), r.id, mo!.login);
      expect(f.negociation).toMatchObject({ marche: 'MONETAIRE', marge: 50_000, prixSdb: 9_750 });
    }));

  it('titres privés et gré à gré : non coté exigé, contrepartie exigée, vente réservée puis rejetée et annulée', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 0, s.d, 0);
      const cote = await titre(tx, 'ACT', true);
      const prive = await titre(tx, 'ACT', false);
      await entreeTitres(tx, c.idCompteTitre, prive.id, 100, 10_000, '2026-06-01');
      const base = { ...horsBourseVide, sens: 'VENTE' as const, idCompteTitre: c.idCompteTitre, quantite: 40, cours: 12_000 };
      expect(await code(horsBourse.saisir(tx, bo!, lecteurDe(bo!), { ...base, marche: 'TITRE_PRIVE', idTitre: cote.id }))).toBe('TITRE_COTE');
      expect(await code(horsBourse.saisir(tx, bo!, lecteurDe(bo!), { ...base, marche: 'GRE_A_GRE', idTitre: prive.id }))).toBe('CONTREPARTIE_REQUISE');
      const r = await horsBourse.saisir(tx, bo!, lecteurDe(bo!), { ...base, marche: 'TITRE_PRIVE', idTitre: prive.id });
      expect(await position(tx, c.idCompteTitre, prive.id)).toMatchObject({ disponible: 60 });
      await horsBourse.rejeter(tx, mo!, lecteurDe(mo!), r.id, 'Prix à confirmer avec le client');
      await horsBourse.annuler(tx, bo!, lecteurDe(bo!), r.id, 'Vente abandonnée par le client');
      expect(await position(tx, c.idCompteTitre, prive.id)).toMatchObject({ quantite: 100, disponible: 100 });
    }));
});
