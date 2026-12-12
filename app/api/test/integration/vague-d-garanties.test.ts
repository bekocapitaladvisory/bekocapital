import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as nantissements from '../../src/marche/nantissements.js';
import * as successions from '../../src/marche/successions.js';
import * as transferts from '../../src/marche/transferts.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { entreeTitres, seance, soldeEspeces } from './fixtures-evenements.js';
import { compteStandard, equilibre, grilleEnVigueur, position } from './marche.js';
import { code, erreurMetier, lecteurDe, porteurs } from './operations.js';

async function titre(tx: sql.Transaction) {
  const r = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id, code FROM referentiel.titre WHERE statut = N'ACTIF' AND est_cote = 1 AND type_titre = N'ACT' ORDER BY code`);
  return r.recordset[0] as { id: number; code: string };
}

async function banque(tx: sql.Transaction) {
  const r = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.societe WHERE code <> N'BEKO' AND actif = 1 ORDER BY id`);
  return Number(r.recordset[0]!.id);
}

async function tiersDe(tx: sql.Transaction, idCompteTitre: number) {
  const r = await requete(tx).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT CAST(c.id_tiers AS INT) AS id FROM tenue.compte_titre ct JOIN referentiel.client c ON c.id = ct.id_client WHERE ct.id = @ct`);
  return Number(r.recordset[0]!.id);
}

describe.skipIf(!baseDisponible)('vague D — nantissements et successions', () => {
  afterAll(() => fermerPool());

  it('nantissement : commission au barème sur la valorisation, titres nantis (ALR-033 à la vente), mainlevée validée', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 1_000_000, s.d, 0);
      const t = await titre(tx);
      await entreeTitres(tx, c.idCompteTitre, t.id, 100, 10_000, '2026-06-01');
      const solde = await soldeEspeces(tx, c.idCompteEspeces);

      // 60 × 20 000 = 1 200 000 ; commission 0,20 % = 2 400 ; TVA 462 ; dépositaire 1 000.
      const r = await nantissements.saisir(tx, bo!, lecteurDe(bo!), {
        idCompteTitre: c.idCompteTitre, idCompteNantissement: null, idSocieteBeneficiaire: await banque(tx), dateFin: null,
        motif: 'Garantie de crédit', referenceDepositaire: 'NANT-DC-1', fraisDepositaire: 1_000,
        lignes: [{ idTitre: t.id, quantite: 60, cours: 20_000 }],
      });
      expect(r).toMatchObject({ valorisation: 1_200_000, frais: 3_862 });
      expect(await position(tx, c.idCompteTitre, t.id)).toMatchObject({ disponible: 40 });
      expect(await nantissements.valider(tx, mo!, lecteurDe(mo!), r.id)).toMatchObject({ statut: 'ACTIF' });
      expect(await soldeEspeces(tx, c.idCompteEspeces)).toBe(solde - 3_862);
      const nantie = await requete(tx).input('ct', sql.BigInt, c.idCompteTitre).input('t', sql.BigInt, t.id).query(`
        SELECT quantite_nantie AS n, quantite_disponible AS d FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @t`);
      expect([Number(nantie.recordset[0]!.n), Number(nantie.recordset[0]!.d)]).toEqual([60, 40]);
      const f = await nantissements.fiche(tx, lecteurDe(mo!), r.id, mo!.login);
      const p = await equilibre(tx, (await requete(tx).input('n', sql.BigInt, r.id).query(`
        SELECT TOP 1 CAST(id_operation AS INT) AS op FROM marche.nantissement_ligne WHERE id_nantissement = @n`)).recordset[0]!.op);
      expect([p.debit, p.credit]).toEqual([3_862, 3_862]);
      expect(f.actions.mainlevee).toBe(true);

      // Vendre 50 titres en entamerait 10 nantis : ALR-033.
      const vente = await erreurMetier(transferts.saisir(tx, bo!, lecteurDe(bo!), {
        type: 'SORTANT', libelle: 'Sortie de titres nantis', reference: null, idCompteSource: c.idCompteTitre, idCompteDestination: null,
        idSocieteExterne: await banque(tx), lignes: [{ idTitre: t.id, quantite: 50, cours: null, fraisSdb: 0, fraisDepositaire: 0, referenceDepositaire: null }],
      }));
      expect(vente?.alerte).toBe('ALR-033');

      await nantissements.demanderMainlevee(tx, bo!, lecteurDe(bo!), r.id, { fraisSdb: 0, fraisDepositaire: 0 });
      expect(await nantissements.valider(tx, mo!, lecteurDe(mo!), r.id)).toMatchObject({ statut: 'LEVE' });
      expect(await position(tx, c.idCompteTitre, t.id)).toMatchObject({ quantite: 100, disponible: 100 });
    }));

  it('succession : compte gelé et ALR-102, pièces et 100 % exigés, partage au plus fort reste, validé ensemble', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const defunt = await compteStandard(tx, 0, s.d, 0);
      const h1 = await compteStandard(tx, 0, s.d, 1);
      const h2 = await compteStandard(tx, 0, s.d, 2);
      const h3 = await compteStandard(tx, 0, s.d, 3);
      const t = await titre(tx);
      await entreeTitres(tx, defunt.idCompteTitre, t.id, 100, 12_000, '2026-06-01');

      const d = await successions.declarer(tx, bo!, lecteurDe(bo!), { idCompteTitre: defunt.idCompteTitre, dateDeces: s.d, observation: null });
      const alerte = await requete(tx).query(`
        SELECT COUNT(*) AS n FROM securite.evenement_audit WHERE action = N'ALERTE_DECLENCHEE' AND JSON_VALUE(detail, '$.alerte') = N'ALR-102'
          AND JSON_VALUE(detail, '$.succession') = N'${d.numero}'`);
      expect(Number(alerte.recordset[0]!.n)).toBe(1);
      // Compte gelé : plus aucun transfert depuis le compte du défunt (RGM-059).
      expect(await code(transferts.saisir(tx, bo!, lecteurDe(bo!), {
        type: 'INTERNE', libelle: 'Essai sur compte gelé', reference: null, idCompteSource: defunt.idCompteTitre, idCompteDestination: h1.idCompteTitre,
        idSocieteExterne: null, lignes: [{ idTitre: t.id, quantite: 1, cours: null, fraisSdb: 0, fraisDepositaire: 0, referenceDepositaire: null }],
      }))).toBe('COMPTE_INDISPONIBLE');

      const heritiers = [
        { idTiers: await tiersDe(tx, h1.idCompteTitre), lienParente: 'Conjoint', quotePart: 50, idCompteTitreDestination: h1.idCompteTitre },
        { idTiers: await tiersDe(tx, h2.idCompteTitre), lienParente: 'Enfant', quotePart: 25, idCompteTitreDestination: h2.idCompteTitre },
      ];
      await successions.enregistrerAyantsDroit(tx, bo!, lecteurDe(bo!), d.id, heritiers);
      expect(await code(successions.partager(tx, bo!, lecteurDe(bo!), d.id))).toBe('QUOTES_PARTS_INCOMPLETES');
      const parts = [{ ...heritiers[0]!, quotePart: 33.34 }, { ...heritiers[1]!, quotePart: 33.33 },
        { idTiers: await tiersDe(tx, h3.idCompteTitre), lienParente: 'Enfant', quotePart: 33.33, idCompteTitreDestination: h3.idCompteTitre }];
      await successions.enregistrerAyantsDroit(tx, bo!, lecteurDe(bo!), d.id, parts);
      expect(await code(successions.partager(tx, bo!, lecteurDe(bo!), d.id))).toBe('PIECES_LEGALES_REQUISES');
      await requete(tx).input('id', sql.BigInt, d.id).query(`
        INSERT INTO referentiel.document (type_entite, id_entite, id_type_document, nom_fichier, cree_par)
        VALUES (N'SUCCESSION', @id, (SELECT TOP 1 id FROM referentiel.type_document ORDER BY id), N'acte-de-deces.pdf', N'essai')`);

      const r = await successions.partager(tx, bo!, lecteurDe(bo!), d.id);
      expect(r.operations).toBe(6);
      expect((await erreurMetier(successions.valider(tx, bo!, lecteurDe(bo!), d.id)))?.alerte).toBe('ALR-011');
      expect(await successions.valider(tx, mo!, lecteurDe(mo!), d.id)).toMatchObject({ statut: 'PARTAGE' });
      // 100 × 33,34 % = 33,34 → 34 au plus fort reste ; 33 et 33 pour les deux autres.
      expect(await position(tx, h1.idCompteTitre, t.id)).toMatchObject({ quantite: 34, cmp: 12_000 });
      expect(await position(tx, h2.idCompteTitre, t.id)).toMatchObject({ quantite: 33 });
      expect(await position(tx, h3.idCompteTitre, t.id)).toMatchObject({ quantite: 33 });
      expect((await position(tx, defunt.idCompteTitre, t.id)).quantite).toBe(0);
      const visibles = await transferts.lister(tx, lecteurDe(mo!), { onglet: 'VALIDEE', recherche: d.numero, page: 1 });
      expect(visibles.lignes).toHaveLength(0);
    }));

  it('répartition au plus fort reste', () => {
    expect(successions.repartir(100, [33.34, 33.33, 33.33])).toEqual([34, 33, 33]);
    expect(successions.repartir(7, [50, 50])).toEqual([4, 3]);
    expect(successions.repartir(1, [25, 75])).toEqual([0, 1]);
  });
});
