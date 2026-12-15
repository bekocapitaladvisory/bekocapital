import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { valoriserPositions } from '../../src/portefeuille/photographie.js';
import * as sdb from '../../src/portefeuille/sdb.js';
import * as tdb from '../../src/portefeuille/tableauDeBord.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool, utilisateurAvecRole } from './base.js';

/**
 * fn_GetPortefeuilleSGIRepartition d'Atlantis (tableau de bord, ACC-018) : espèces des comptes conservés et actions,
 * à la dernière séance reprise et à la précédente. Les obligations s'en écartent des lignes saisies depuis la reprise.
 */
const ATLANTIS = {
  '2026-11-16': { especes: 7_889_618.64, actions: 572_620_000 },
  '2026-11-13': { especes: 191_392_368.64, actions: 572_620_000 },
};

const DROITS_ALERTES = ['SEANCE.CONSULTER', 'COMPTE.SUSPENS.CONSULTER', 'CONFORMITE.ALERTES.CONSULTER'];

async function lecteurBo(tx: sql.Transaction, fonctionnalites: string[] = DROITS_ALERTES): Promise<Lecteur> {
  return { idUtilisateur: await utilisateurAvecRole(tx, 'BACK_OFFICE'), voitSensibles: true, fonctionnalites };
}

describe.skipIf(!baseDisponible)('vague F — tableau de bord (EXF-111 à EXF-113, EXF-116, RGM-017)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('pourcentages arrondis qui totalisent 100 %', () => {
    expect(tdb.pourcentages([1, 1, 1])).toEqual([33.34, 33.33, 33.33]);
    expect(tdb.pourcentages([0, 0])).toEqual([0, 0]);
    expect(tdb.pourcentages([7_889_618.5, 572_620_000, 26_316_019_607, 0]).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 10);
  });

  it('situation consolidée : celle d’Atlantis, à la séance comme à une date passée', () =>
    dansTransactionAnnulee(async (tx) => {
      const l = await lecteurBo(tx);
      for (const [date, a] of Object.entries(ATLANTIS)) {
        const t = await tdb.tableauDeBord(tx, l, { date });
        expect(t.arrete).toBe(date);
        expect(t.devise).toBe('XAF');
        expect(Math.abs(t.indicateurs.especes - a.especes)).toBeLessThan(1);
        expect(t.repartition.find((c) => c.code === 'ACTIONS')!.valeur).toBe(a.actions);
        expect(t.indicateurs.globale).toBeCloseTo(t.indicateurs.especes + t.indicateurs.titres, 2);
        expect(t.repartition.reduce((s, c) => s + c.pourcentage, 0)).toBeCloseTo(100, 10);
        expect(t.repartition.reduce((s, c) => s + c.valeur, 0)).toBeCloseTo(t.indicateurs.globale, 2);
      }
      const seance = await tdb.tableauDeBord(tx, l, { date: '2026-11-16' });
      const p = await sdb.portefeuilleSdb(tx, 'CONSERVATION', '2026-11-16');
      expect(seance.indicateurs.titres).toBe(p.total.valorisation);
    }));

  it('filtres : compte, segment, devise ; périmètre du lecteur', () =>
    dansTransactionAnnulee(async (tx) => {
      const l = await lecteurBo(tx);
      const tout = await tdb.tableauDeBord(tx, l, {});
      const r = await requete(tx).query(`
        SELECT TOP (1) CAST(po.id_compte_titre AS INT) AS id FROM tenue.position po
        JOIN tenue.compte_titre ct ON ct.id = po.id_compte_titre
        JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
        WHERE po.quantite > 0 AND cc.code NOT IN (N'NDE', N'NCND') GROUP BY po.id_compte_titre ORDER BY COUNT(*) DESC`);
      const idCompteTitre = r.recordset[0]!.id as number;
      const unCompte = await tdb.tableauDeBord(tx, l, { idCompteTitre });
      const attendu = (await valoriserPositions(tx, tout.arrete, idCompteTitre)).reduce((s, x) => s + x.valorisation, 0);
      expect(unCompte.indicateurs.titres).toBeCloseTo(attendu, 2);
      expect(unCompte.indicateurs.comptesTitres).toBe(1);
      expect(unCompte.filtres.compte).toMatch(/ — /);

      const retail = await tdb.tableauDeBord(tx, l, { segment: 'RETAIL' });
      const inst = await tdb.tableauDeBord(tx, l, { segment: 'INSTITUTIONNEL' });
      expect(retail.indicateurs.titres).toBeGreaterThan(0);
      expect(inst.indicateurs.titres).toBeGreaterThan(0);
      expect(retail.indicateurs.globale + inst.indicateurs.globale).toBeLessThanOrEqual(tout.indicateurs.globale + 0.01);

      const autre = await tdb.tableauDeBord(tx, l, { devise: 'EUR' });
      expect(autre.indicateurs.globale).toBe(0);

      await requete(tx).input('id', sql.BigInt, idCompteTitre).query('UPDATE tenue.compte_titre SET compte_sensible = 1 WHERE id = @id');
      const restreint = await tdb.tableauDeBord(tx, { ...l, voitSensibles: false }, {});
      expect(restreint.indicateurs.titres).toBeCloseTo(tout.indicateurs.titres - unCompte.indicateurs.titres, 2);
    }));

  it('zone d’alertes selon les droits ; soldes débiteurs à l’arrêté', () =>
    dansTransactionAnnulee(async (tx) => {
      const complet = await tdb.tableauDeBord(tx, await lecteurBo(tx), {});
      expect(complet.alertes.map((a) => a.code)).toEqual(['OPERATIONS_EN_ATTENTE', 'SUSPENS', 'CONFORMITE', 'SOLDES_DEBITEURS']);
      const sansDroit = await tdb.tableauDeBord(tx, await lecteurBo(tx, []), {});
      expect(sansDroit.alertes.map((a) => a.code)).toEqual(['OPERATIONS_EN_ATTENTE', 'SOLDES_DEBITEURS']);
      expect(sansDroit.alertes[0]!.lien).toBeNull();

      const juin = await tdb.tableauDeBord(tx, await lecteurBo(tx), { date: '2026-06-30' });
      const debiteurs = juin.alertes.find((a) => a.code === 'SOLDES_DEBITEURS')!;
      expect(debiteurs.nombre).toBe(juin.soldesDebiteurs.length);
      expect(juin.soldesDebiteurs.every((d) => d.solde < 0)).toBe(true);
    }));

  it('évolutions : portefeuille en fin de mois, courtage mois par mois, cours d’un titre', () =>
    dansTransactionAnnulee(async (tx) => {
      expect(tdb.datesEvolution('2026-01-15', '2026-04-10')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-10']);
      expect(tdb.datesEvolution('2026-03-01', '2026-03-31')).toEqual(['2026-03-31']);
      const l = await lecteurBo(tx);
      const t = await tdb.tableauDeBord(tx, l, {});
      const e = await tdb.evolution(tx, l, {});
      expect(e.fin).toBe(t.arrete);
      expect(e.portefeuille.at(-1)!.globale).toBe(t.indicateurs.globale);
      expect(e.frais).toHaveLength(13);
      expect(e.frais.some((m) => m.courtage > 0)).toBe(true);
      await expect(tdb.evolution(tx, l, { debut: '2020-01-01' })).rejects.toMatchObject({ code: 'PERIODE_TROP_LONGUE' });

      const titres = await tdb.titresCotes(tx);
      expect(titres.length).toBeGreaterThan(0);
      const cours = await tdb.coursTitre(tx, titres[0]!.id, '2020-01-01', t.arrete);
      expect(cours.length).toBeGreaterThan(0);
      expect(cours.map((c) => c.date)).toEqual([...cours.map((c) => c.date)].sort());
      expect(cours.at(-1)!.cours).toBe(titres[0]!.dernierCours);
    }));

  it('exports PDF et Excel, tracés au journal', () =>
    dansTransactionAnnulee(async (tx) => {
      const l = await lecteurBo(tx);
      const auteur = { id: l.idUtilisateur, login: 'essai_bo' };
      const pdf = await tdb.exporterTableau(tx, auteur, l, { segment: 'RETAIL' }, 'pdf');
      expect(pdf.contenu.subarray(0, 4).toString()).toBe('%PDF');
      const xlsx = await tdb.exporterTableau(tx, auteur, l, {}, 'xlsx');
      expect(xlsx.contenu.subarray(0, 2).toString()).toBe('PK');
      const audit = await requete(tx).input('u', sql.BigInt, l.idUtilisateur).query(`
        SELECT detail FROM securite.evenement_audit WHERE id_utilisateur = @u AND action = N'EXPORTER' AND entite = N'tableau_de_bord'
        ORDER BY id`);
      expect(audit.recordset.map((a) => JSON.parse(a.detail as string).format)).toEqual(['pdf', 'xlsx']);
    }));
});
