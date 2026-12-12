import { afterAll, describe, expect, it } from 'vitest';
import * as an from '../../src/compta/aNouveaux.js';
import * as compta from '../../src/compta/comptabilite.js';
import { requete } from '../../src/db.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, lecteurDe, porteurs } from './operations.js';

const DATE = '2026-11-16';
const fr = (v: number) => v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const fichier = (lignes: string[]) => ({ nomFichier: 'balance-sage.csv', contenu: ['N° compte;Intitulé;Solde débiteur;Solde créditeur', ...lignes].join('\r\n') });

describe('reprise des soldes : lecture du fichier', () => {
  it('montants français ou anglais, séparateur deviné, lignes de titre écartées', () => {
    expect([an.montantLu('1 234 567,50'), an.montantLu('1,234,567.50'), an.montantLu('1.234.567,5'), an.montantLu(''), an.montantLu('abc')])
      .toEqual([1_234_567.5, 1_234_567.5, 1_234_567.5, 0, NaN]);
    const l = an.lireBalance('Compte,Libellé,Débit,Crédit\n57110000,Caisse,"1,000.00",0\nTotal classe 5,,"1,000.00",0\n');
    expect(l.separateur).toBe(',');
    expect(l.balance).toEqual([{ ligne: 2, compte: '57110000', libelle: 'Caisse', debit: 1000, credit: 0 }]);
    expect(l.ignorees).toHaveLength(1);
    expect(() => an.lireBalance('Numéro;Montant\n1;2')).toThrow(/Compte/);
  });
});

describe.skipIf(!baseDisponible)('Vague F — reprise des soldes de Sage en à-nouveaux (Q-88)', () => {
  afterAll(fermerPool);

  it('aperçu, ventilation par client, brouillon validé à quatre yeux, hors export, une reprise par exercice', () =>
    dansTransactionAnnulee(async (tx) => {
      const [a, b] = await porteurs(tx, 'COMPTABILITE', 2);
      const l = lecteurDe(a!);
      const reprise = (lignes: string[], ventiler = true) => ({ dateEcriture: DATE, ventiler, fichier: fichier(lignes) });

      // Soldes des clients à la veille : un premier aperçu sans le compte des clients les donne.
      const sonde = await an.apercu(tx, l, reprise(['52111000;Banque;1 000,00;', '44780000;Taxes;;1 000,00']));
      const clients = sonde.clients!.total;
      expect(clients).toBeGreaterThan(0);
      expect(sonde.clients!.sage).toBe(0);

      const brut = [
        `52111000;BGFI;${fr(clients + 1_500)};`,
        `47310000;Clients;;${fr(clients + 1_000)}`,
        '44780000;Taxes;;500,00',
        '44;Total État;;500,00',
        'Total classe 4;;;',
      ];
      const refus = await an.apercu(tx, l, reprise([...brut, '99999999;Inconnu;10,00;']));
      expect(refus.pret).toBe(false);
      expect(refus.erreurs.map((e) => e.motif)).toEqual([expect.stringMatching(/99999999 absent du plan/)]);

      const ap = await an.apercu(tx, l, reprise(brut));
      expect(ap.bloquants).toEqual([]);
      expect(ap.journal?.code).toBe('AN');
      expect(ap.ignorees.map((x) => x.motif)).toEqual([expect.stringMatching(/Compte de total 44/), expect.stringMatching(/sans numéro/)]);
      expect(ap.ignorees.map((x) => x.ligne)).toEqual([5, 6]);
      expect(ap.clients).toMatchObject({ sage: clients + 1_000, total: clients, ecart: 1_000 });
      expect(ap.piece).toMatchObject({ debit: clients + 1_500, credit: clients + 1_500, lignes: 2 + ap.clients!.lignes.length + 1 });

      const avant = await compta.compteurs(tx);
      const exportAvant = await compta.apercuExport(tx, '2026-11-01', '2026-11-30');
      const p = await an.creer(tx, a!, l, reprise(brut));
      expect(p.numero).toMatch(/^BRO-/);
      const lignes = await requete(tx).input('e', p.id).query(`
        SELECT c.numero, l.id_tiers AS tiers, l.debit, l.credit FROM compta.ecriture_ligne l
        JOIN compta.compte_general c ON c.id = l.id_compte_general WHERE l.id_ecriture_entete = @e`);
      const duClient = lignes.recordset.filter((x) => x.numero === '47310000');
      expect(duClient.filter((x) => x.tiers != null)).toHaveLength(ap.clients!.lignes.length);
      expect(duClient.filter((x) => x.tiers == null).map((x) => Number(x.credit))).toEqual([1_000]);

      expect(await code(compta.modifierPiece(tx, a!, p.id, {
        idJournal: 1, dateEcriture: DATE, libelle: 'x', numeroPiece: null, reference: null, lignes: [],
      }))).toBe('PIECE_AVEC_TIERS');
      expect(await code(compta.validerPiece(tx, a!, p.id))).toBe('VALIDEUR_AUTEUR');
      const v = await compta.validerPiece(tx, b!, p.id);
      expect(v.numero).toMatch(/^ECR-/);

      // Jamais remise à Sage : ni comptée à exporter, ni reprise par un lot.
      expect((await compta.compteurs(tx)).aExporter).toBe(avant.aExporter);
      expect((await compta.apercuExport(tx, '2026-11-01', '2026-11-30')).pieces).toBe(exportAvant.pieces);

      expect(await code(an.creer(tx, b!, l, reprise(brut)))).toBe('REPRISE_IMPOSSIBLE');

      // Corrigée par contre-passation : les tiers suivent ; validée, elle libère l'exercice.
      const cp = await compta.contrePasserPiece(tx, a!, p.id, { dateEcriture: DATE, motif: 'Balance Sage erronée' });
      const tiersCp = await requete(tx).input('e', cp.id).query(`SELECT COUNT(*) AS n FROM compta.ecriture_ligne WHERE id_ecriture_entete = @e AND id_tiers IS NOT NULL`);
      expect(tiersCp.recordset[0]!.n).toBe(ap.clients!.lignes.length);
      await compta.validerPiece(tx, b!, cp.id);
      expect((await an.apercu(tx, l, reprise(brut))).existante).toBeNull();
    }));
});
