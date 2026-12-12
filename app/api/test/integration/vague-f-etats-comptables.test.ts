import { afterAll, describe, expect, it } from 'vitest';
import * as compta from '../../src/compta/comptabilite.js';
import * as etats from '../../src/compta/etatsComptables.js';
import { requete, sql } from '../../src/db.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import * as biblio from '../../src/reporting/bibliotheque.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, lecteurDe, porteurs } from './operations.js';
import { depotEssai } from './pieces.js';

async function compteDe(tx: sql.Transaction, classe: string) {
  const r = await requete(tx).input('c', sql.NVarChar(8), classe).query(`
    SELECT TOP 1 CAST(id AS INT) AS id, numero FROM compta.compte_general
    WHERE classe = @c AND type_compte = N'DETAIL' AND actif = 1 ORDER BY numero`);
  return r.recordset[0] as { id: number; numero: string };
}

/** Pièce manuelle validée à quatre yeux. */
async function piece(tx: sql.Transaction, a: Auteur, b: Auteur, date: string, debit: number, credit: number, montant: number) {
  const od = await requete(tx).query(`SELECT CAST(id AS INT) AS id FROM compta.journal WHERE code = N'OD'`);
  const p = await compta.creerPiece(tx, a, {
    idJournal: od.recordset[0]!.id, dateEcriture: date, libelle: `Essai du ${date}`, numeroPiece: null, reference: null,
    lignes: [
      { idCompteGeneral: debit, debit: montant, credit: 0, libelle: null },
      { idCompteGeneral: credit, debit: 0, credit: montant, libelle: null },
    ],
  });
  await compta.validerPiece(tx, b, p.id);
  return p.id;
}

const ZERO = { reportDebit: 0, reportCredit: 0, mouvementDebit: 0, mouvementCredit: 0, soldeDebit: 0, soldeCredit: 0 };
const ligne = (b: Awaited<ReturnType<typeof etats.balanceGenerale>>, numero: string) => b.lignes.find((x) => x.numero === numero) ?? { ...ZERO };
const net = (x: { reportDebit: number; reportCredit: number }) => x.reportDebit - x.reportCredit;

describe.skipIf(!baseDisponible)('Vague F — états comptables (EXF-250)', () => {
  afterAll(fermerPool);

  it('balance, grand livre et journal : report OHADA, brouillons exclus, regroupement, centralisation', async () => {
    await dansTransactionAnnulee(async (tx) => {
      const [a, b] = await porteurs(tx, 'COMPTABILITE', 2);
      const banque = await compteDe(tx, '5');
      const charge = await compteDe(tx, '6');
      const produit = await compteDe(tx, '7');
      const fevrier = { debut: '2027-02-01', fin: '2027-02-28' };
      const avant = await etats.balanceGenerale(tx, fevrier);
      const livreAvant = await etats.grandLivre(tx, lecteurDe(a!), { ...fevrier, compte: banque.numero });

      await piece(tx, a!, b!, '2026-12-01', banque.id, produit.id, 500);
      await piece(tx, a!, b!, '2027-01-10', banque.id, produit.id, 1000);
      const p2 = await piece(tx, a!, b!, '2027-02-05', charge.id, banque.id, 300);
      const od = await requete(tx).query(`SELECT CAST(id AS INT) AS id FROM compta.journal WHERE code = N'OD'`);
      const brouillon = await compta.creerPiece(tx, a!, {
        idJournal: od.recordset[0]!.id, dateEcriture: '2027-02-06', libelle: 'Brouillon', numeroPiece: null, reference: null,
        lignes: [{ idCompteGeneral: charge.id, debit: 99, credit: 0, libelle: null }, { idCompteGeneral: banque.id, debit: 0, credit: 99, libelle: null }],
      });

      const apres = await etats.balanceGenerale(tx, fevrier);
      expect(apres.equilibree).toBe(true);
      // Trésorerie (bilan) : tout ce qui précède février, décembre 2026 compris.
      expect(net(ligne(apres, banque.numero)) - net(ligne(avant, banque.numero))).toBe(1500);
      expect(ligne(apres, banque.numero).mouvementCredit - ligne(avant, banque.numero).mouvementCredit).toBe(300);
      // Produit (gestion) : le report repart du 1er janvier 2027, décembre 2026 n'y est plus.
      expect(net(ligne(avant, produit.numero)) - net(ligne(apres, produit.numero))).toBe(1000);
      // Le brouillon n'entre pas : seule la pièce validée de février mouvemente la charge.
      expect(ligne(apres, charge.numero).mouvementDebit - ligne(avant, charge.numero).mouvementDebit).toBe(300);
      expect(apres.total.mouvementDebit).toBe(apres.total.mouvementCredit);

      const classe5 = apres.classes.find((c) => c.classe === '5')!;
      expect(classe5.libelle).toBe('Comptes de trésorerie');
      const groupes = await etats.balanceGenerale(tx, { ...fevrier, regroupement: 2 });
      const prefixe = banque.numero.slice(0, 2);
      const detail = apres.lignes.filter((x) => x.numero.startsWith(prefixe));
      const groupe = groupes.lignes.find((x) => x.numero === prefixe)!;
      expect(groupe.soldeDebit - groupe.soldeCredit).toBeCloseTo(detail.reduce((t, x) => t + x.soldeDebit - x.soldeCredit, 0), 4);
      expect(groupes.total.mouvementDebit).toBe(apres.total.mouvementDebit);

      const livre = await etats.grandLivre(tx, lecteurDe(a!), { ...fevrier, compte: banque.numero });
      const compteLivre = livre.comptes.find((x) => x.numero === banque.numero)!;
      const reportAvant = livreAvant.comptes.find((x) => x.numero === banque.numero)?.report ?? 0;
      expect(compteLivre.report - reportAvant).toBe(1500);
      const mvt = compteLivre.lignes.find((x) => x.idPiece === p2)!;
      expect(mvt.credit).toBe(300);
      expect(compteLivre.lignes.some((x) => x.idPiece === brouillon.id)).toBe(false);
      expect(compteLivre.solde).toBe(compteLivre.report + compteLivre.debit - compteLivre.credit);

      const j = await etats.journal(tx, lecteurDe(a!), { ...fevrier, idJournal: od.recordset[0]!.id });
      expect(j.pieces.some((x) => x.idPiece === p2)).toBe(true);
      expect(j.pieces.some((x) => x.idPiece === brouillon.id)).toBe(false);
      expect(j.pieces.every((x) => x.journal === 'OD' && x.debit === x.credit)).toBe(true);
      const centralise = j.centralisation.find((x) => x.journal === 'OD' && x.mois === '2027-02')!;
      expect(centralise.pieces).toBe(j.pieces.length);
      expect(centralise.debit).toBe(j.total.debit);

      expect(await code(etats.balanceGenerale(tx, { debut: '2027-03-01', fin: '2027-02-01' }))).toBe('PARAMETRE_INVALIDE');
    });
  });

  it('balance des tiers : totaux égaux aux lignes portant un tiers, clients non visibles regroupés', async () => {
    await dansTransactionAnnulee(async (tx) => {
      const [a] = await porteurs(tx, 'COMPTABILITE', 1);
      const periode = { debut: '2026-01-01', fin: '2026-12-31' };
      const b = await etats.balanceTiers(tx, lecteurDe(a!), periode);
      const attendu = await requete(tx).query(`
        SELECT ISNULL(SUM(l.debit), 0) AS debit, ISNULL(SUM(l.credit), 0) AS credit
        FROM compta.ecriture_ligne l JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
        WHERE l.id_tiers IS NOT NULL AND e.statut IN (N'VALIDEE', N'EXPORTEE') AND e.date_ecriture BETWEEN '2026-01-01' AND '2026-12-31'`);
      expect(b.total.mouvementDebit).toBe(Number(attendu.recordset[0]!.debit));
      expect(b.total.mouvementCredit).toBe(Number(attendu.recordset[0]!.credit));
      for (const c of b.comptes) {
        const lignes = b.lignes.filter((x) => x.compte === c.compte);
        expect(lignes.length).toBe(c.tiers);
        expect(lignes.filter((x) => !x.visible).length).toBeLessThanOrEqual(1);
      }
      expect(b.lignes.filter((x) => !x.visible).every((x) => x.code === null && x.tiers === 'Tiers non visibles')).toBe(true);
    });
  });

  it('bibliothèque : états comptables réservés à COMPTA.CONSULTER, PDF et Excel', async () => {
    await dansTransactionAnnulee(async (tx) => {
      const [compta1] = await porteurs(tx, 'COMPTABILITE', 1);
      const [gerant] = await porteurs(tx, 'GERANT', 1);
      const comptable = { ...lecteurDe(compta1!), fonctionnalites: ['REPORTING.CONSULTER', 'COMPTA.CONSULTER'] };
      const autre = { ...lecteurDe(gerant!), fonctionnalites: ['REPORTING.CONSULTER'] };
      const codes = (b: Awaited<ReturnType<typeof biblio.lireBibliotheque>>) => b.etats.map((e) => e.code);

      expect(codes(await biblio.lireBibliotheque(tx, comptable))).toEqual(expect.arrayContaining([
        'COMPTA_BALANCE_GENERALE', 'COMPTA_GRAND_LIVRE', 'COMPTA_BALANCE_TIERS', 'COMPTA_JOURNAL',
      ]));
      expect(codes(await biblio.lireBibliotheque(tx, autre)).some((c) => c.startsWith('COMPTA_'))).toBe(false);
      expect(codes(await biblio.lireBibliotheque(tx)).some((c) => c.startsWith('COMPTA_'))).toBe(false);

      const p = { DateDebut: '2026-11-01', DateFin: '2026-11-30' };
      expect(await code(biblio.apercu(tx, gerant!, autre, 'COMPTA_GRAND_LIVRE', p))).toBe('ETAT_INCONNU');
      const pdf = await biblio.apercu(tx, compta1!, comptable, 'COMPTA_BALANCE_GENERALE', { ...p, Regroupement: '2' });
      expect(pdf.contenu.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.nom).toBe('balance-generale-2026-11-01-2026-11-30.pdf');
      const journal = await biblio.apercu(tx, compta1!, comptable, 'COMPTA_JOURNAL', { ...p, Journal: 'cai' });
      expect(journal.nom).toBe('journal-cai-2026-11-01-2026-11-30.pdf');
      expect(await code(biblio.apercu(tx, compta1!, comptable, 'COMPTA_JOURNAL', { ...p, Journal: 'ZZZ' }))).toBe('PARAMETRE_INVALIDE');
      const xlsx = await biblio.exporter(tx, compta1!, comptable, 'COMPTA_BALANCE_TIERS', p, 'xlsx');
      expect(xlsx.nom).toBe('balance-tiers-2026-11-01-2026-11-30.xlsx');
      expect(await code(biblio.exporter(tx, gerant!, autre, 'COMPTA_BALANCE_TIERS', p, 'xlsx'))).toBe('ETAT_INCONNU');

      const ed = await biblio.editer(tx, compta1!, comptable, depotEssai(), 'COMPTA_BALANCE_GENERALE', p);
      expect((await biblio.listerEditions(tx, comptable, { code: 'COMPTA_BALANCE_GENERALE' })).some((x) => x.id === ed.id)).toBe(true);
      expect(await biblio.listerEditions(tx, autre, { code: 'COMPTA_BALANCE_GENERALE' })).toEqual([]);
      expect(await code(biblio.fichierEdition(tx, gerant!, autre, depotEssai(), ed.id))).toBe('EDITION_INCONNUE');
    });
  });
});
