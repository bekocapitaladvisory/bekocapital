import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { seanceOuverte } from '../../src/marche/negociation.js';
import { valoriserPositions } from '../../src/portefeuille/photographie.js';
import * as pricing from '../../src/valorisation/pricing.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, porteurs } from './operations.js';

/** Service de calcul lancé pour les essais, sur un port à part. */
const SIMULATION = fileURLToPath(new URL('../../../simulation', import.meta.url));
const UVICORN = `${SIMULATION}/.venv/bin/uvicorn`;
const PORT = 8765;
const URL_SIMULATION = `http://127.0.0.1:${PORT}`;
const TYPE = 'SOUVERAIN_CEMAC';

const alertes = async (tx: sql.Transaction, alerte: string) => Number((await requete(tx).query(`
  SELECT COUNT(*) AS n FROM securite.evenement_audit WHERE action = N'ALERTE_DECLENCHEE' AND JSON_VALUE(detail, '$.alerte') = N'${alerte}'
    AND survenu_le >= DATEADD(MINUTE, -5, SYSUTCDATETIME())`)).recordset[0]!.n);

async function viderPricing(tx: sql.Transaction) {
  await requete(tx).query(`
    DELETE FROM valorisation.prix_theorique; DELETE FROM valorisation.courbe_point; DELETE FROM valorisation.courbe;
    DELETE FROM valorisation.spread_emetteur;`);
}

/** Courbe validée insérée la veille, pour le contrôle des variations. */
async function courbeVeille(tx: sql.Transaction, date: string, beta0: number, idValideur: number) {
  await requete(tx).input('d', sql.Date, date).input('b0', sql.Decimal(18, 10), beta0).input('u', sql.BigInt, idValideur).query(`
    INSERT INTO valorisation.courbe (date_courbe, type_courbe, methode, beta0, beta1, beta2, tau, converge, statut, valide_par, valide_le, cree_par)
    VALUES (DATEADD(DAY, -1, @d), N'${TYPE}', N'NELSON_SIEGEL', @b0, -0.01, 0.0, 2.0, 1, N'VALIDEE', @u, SYSUTCDATETIME(), N'essai')`);
}

let service: ChildProcess | undefined;

describe.skipIf(!baseDisponible || !existsSync(UVICORN))('vague F — pricing et courbe des taux (EXF-213, FON-10, Q-97)', { timeout: 180_000 }, () => {
  beforeAll(async () => {
    service = spawn(UVICORN, ['beko_simulation.main:app', '--host', '127.0.0.1', '--port', String(PORT)], { cwd: SIMULATION, stdio: 'ignore' });
    for (let i = 0; i < 100; i++) {
      if (await fetch(`${URL_SIMULATION}/sante`).then((r) => r.ok).catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Le service de calcul n’a pas démarré.');
  });
  afterAll(async () => {
    service?.kill();
    await fermerPool();
  });

  it('courbe du jour : points proposés, calibrage, contrôles, validation à quatre yeux', () =>
    dansTransactionAnnulee(async (tx) => {
      await viderPricing(tx);
      const [gerant] = await porteurs(tx, 'GERANT', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const s = await seanceOuverte(tx);

      const { points } = await pricing.proposerPoints(tx, URL_SIMULATION, s.id);
      expect(points.length).toBeGreaterThan(10);
      for (const p of points) {
        expect(p.maturite).toBeGreaterThan(0);
        expect(Number.isFinite(p.taux)).toBe(true);
        const plausible = p.taux >= pricing.TAUX_PLAUSIBLES[0] && p.taux <= pricing.TAUX_PLAUSIBLES[1];
        expect(p.poids).toBe(p.maturite < pricing.MATURITE_MIN_PROPOSEE || !plausible ? 0 : 1);
      }

      // Trop peu de maturités : le service refuse le calibrage.
      expect(await code(pricing.calculerCourbe(tx, gerant!, URL_SIMULATION, {
        idSeance: s.id, typeCourbe: TYPE, methode: 'NELSON_SIEGEL', points: points.slice(0, 2).map((p) => ({ idTitre: p.idTitre, poids: 1 })),
      }))).toBe('CALCUL_IMPOSSIBLE');
      expect(await code(pricing.calculerCourbe(tx, gerant!, URL_SIMULATION, {
        idSeance: s.id, typeCourbe: 'INCONNU', methode: 'NELSON_SIEGEL', points: [{ idTitre: points[0]!.idTitre, poids: 1 }],
      }))).toBe('TYPE_COURBE_INCONNU');

      const saisie = { idSeance: s.id, typeCourbe: TYPE, methode: 'NELSON_SIEGEL' as const, points: points.map((p) => ({ idTitre: p.idTitre, poids: p.poids })) };
      // L'aperçu calibre sans rien écrire.
      const ecrits = async () => Number((await requete(tx).query(`
        SELECT (SELECT COUNT(*) FROM valorisation.courbe) + (SELECT COUNT(*) FROM securite.evenement_audit WHERE action = N'COURBE_CALCULEE') AS n`)).recordset[0]!.n);
      const avantApercu = await ecrits();
      const apercu = await pricing.apercuCourbe(tx, URL_SIMULATION, saisie);
      expect(await ecrits()).toBe(avantApercu);
      expect(apercu.courbe.converge).toBe(true);
      expect(apercu.residus).toHaveLength(points.length);

      const c = await pricing.calculerCourbe(tx, gerant!, URL_SIMULATION, saisie);
      expect((await pricing.detailCourbe(tx, c.id)).courbe.beta0).toBeCloseTo(apercu.courbe.beta0, 8);
      expect(c.converge).toBe(true);
      expect(c.anomalies).toEqual([]);
      const d = await pricing.detailCourbe(tx, c.id);
      expect(d.courbe.statut).toBe('CALCULEE');
      expect(d.courbe.dateCourbe).toBe(s.dateSeance);
      expect(d.observes).toHaveLength(points.length);
      expect(d.modele.map((x) => x.maturite)).toEqual(pricing.GRILLE);
      expect(d.courbe.beta0).toBeGreaterThan(0);
      expect(d.courbe.beta0).toBeLessThan(0.2);

      expect(await code(pricing.validerCourbe(tx, gerant!, c.id, false))).toBe('VALIDATION_INTERDITE');
      expect((await pricing.validerCourbe(tx, mo!, c.id, false)).statut).toBe('VALIDEE');
      expect((await pricing.courbeValidee(tx, TYPE, s.dateSeance))?.id).toBe(c.id);

      // Une seconde courbe du jour, Svensson, ne se valide qu'après rejet de la première.
      const c2 = await pricing.calculerCourbe(tx, gerant!, URL_SIMULATION, { ...saisie, methode: 'SVENSSON' });
      expect((await pricing.detailCourbe(tx, c2.id)).courbe.tau2).not.toBeNull();
      expect(await code(pricing.validerCourbe(tx, mo!, c2.id, false))).toBe('COURBE_DEJA_VALIDEE');
      await pricing.rejeterCourbe(tx, mo!, c.id, 'Remplacée par la courbe de Svensson.');
      expect((await pricing.validerCourbe(tx, mo!, c2.id, false)).statut).toBe('VALIDEE');
    }));

  it('variation anormale d’un paramètre (ALR-082) : confirmation exigée ; taux saisi tracé', () =>
    dansTransactionAnnulee(async (tx) => {
      await viderPricing(tx);
      const [gerant] = await porteurs(tx, 'GERANT', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const s = await seanceOuverte(tx);
      const { points } = await pricing.proposerPoints(tx, URL_SIMULATION, s.id);
      // Courbe de la veille à 2 % : le niveau du jour (autour des taux faciaux, 5 à 7 %) varie de plus de 50 points de base.
      await courbeVeille(tx, s.dateSeance, 0.02, mo!.id!);
      const avant = await alertes(tx, 'ALR-082');
      const long = points.filter((p) => p.poids > 0).at(-1)!;
      const c = await pricing.calculerCourbe(tx, gerant!, URL_SIMULATION, {
        idSeance: s.id, typeCourbe: TYPE, methode: 'NELSON_SIEGEL',
        points: points.map((p) => ({ idTitre: p.idTitre, poids: p.poids, taux: p.idTitre === long.idTitre ? p.taux + 0.001 : undefined })),
      });
      expect(c.anomalies.map((a) => a.parametre)).toContain('beta0');
      expect(await alertes(tx, 'ALR-082')).toBe(avant + 1);
      const audit = await requete(tx).input('id', sql.NVarChar(16), String(c.id)).query(`
        SELECT detail FROM securite.evenement_audit WHERE action = N'COURBE_CALCULEE' AND id_entite = @id`);
      const detail = JSON.parse(audit.recordset[0]!.detail as string) as { tauxSaisis: { idTitre: number }[]; source?: string };
      expect(detail.tauxSaisis.map((x) => x.idTitre)).toEqual([long.idTitre]);
      expect((await pricing.detailCourbe(tx, c.id)).courbe.source).toBe('COTATIONS_ET_SAISIES');

      expect(await code(pricing.validerCourbe(tx, mo!, c.id, false))).toBe('VARIATION_ANORMALE');
      expect((await pricing.validerCourbe(tx, mo!, c.id, true)).statut).toBe('VALIDEE');
    }));

  it('prix théoriques : courbe validée, écart d’émetteur, écart au marché (ALR-081), validation, prix saisi', () =>
    dansTransactionAnnulee(async (tx) => {
      await viderPricing(tx);
      const [gerant] = await porteurs(tx, 'GERANT', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const s = await seanceOuverte(tx);
      expect(await code(pricing.calculerPrix(tx, gerant!, URL_SIMULATION, s.id, TYPE))).toBe('PAS_DE_COURBE_VALIDEE');

      const { points } = await pricing.proposerPoints(tx, URL_SIMULATION, s.id);
      const c = await pricing.calculerCourbe(tx, gerant!, URL_SIMULATION, {
        idSeance: s.id, typeCourbe: TYPE, methode: 'NELSON_SIEGEL', points: points.map((p) => ({ idTitre: p.idTitre, poids: p.poids })),
      });
      await pricing.validerCourbe(tx, mo!, c.id, false);

      const r1 = await pricing.calculerPrix(tx, gerant!, URL_SIMULATION, s.id, TYPE);
      expect(r1.idCourbe).toBe(c.id);
      expect(r1.calcules).toBeGreaterThan(10);
      const avant = await pricing.listerPrix(tx, s.id);
      expect(avant).toHaveLength(r1.calcules);
      for (const p of avant) {
        expect(p.source).toBe('MODELE');
        expect(p.prix).toBeCloseTo(p.prixPiedCoupon! + p.couponCouru!, 6);
        if (p.prixMarche != null) expect(p.ecartMarche).toBeCloseTo((p.prixMarche - p.prixPiedCoupon!) / p.prixPiedCoupon!, 5);
      }

      // Écart de 5 % sur l'émetteur d'un titre long : son prix baisse, l'écart au cours dépasse 3 % (ALR-081).
      const cible = avant.filter((p) => p.duration != null && p.duration > 2 && p.prixMarche != null).at(-1)!;
      const emetteur = await requete(tx).input('t', sql.BigInt, cible.idTitre).query(`SELECT CAST(id_emetteur AS INT) AS id FROM referentiel.titre WHERE id = @t`);
      expect(await code(pricing.enregistrerSpread(tx, gerant!, { idEmetteur: emetteur.recordset[0]!.id as number, spread: 0.05, dateDebut: '2020-01-01' }))).toBe('DATE_PASSEE');
      await pricing.enregistrerSpread(tx, gerant!, { idEmetteur: emetteur.recordset[0]!.id as number, spread: 0.05, dateDebut: s.dateSeance });
      expect((await pricing.listerSpreads(tx, false)).map((x) => x.spread)).toEqual([0.05]);
      const alr081 = await alertes(tx, 'ALR-081');
      await pricing.calculerPrix(tx, gerant!, URL_SIMULATION, s.id, TYPE);
      expect(await alertes(tx, 'ALR-081')).toBe(alr081 + 1);
      const apres = (await pricing.listerPrix(tx, s.id)).find((p) => p.idTitre === cible.idTitre)!;
      expect(apres.spread).toBe(0.05);
      expect(apres.prixPiedCoupon!).toBeLessThan(cible.prixPiedCoupon!);
      expect(Math.abs(apres.ecartMarche!)).toBeGreaterThan(0.03);

      // Validation à quatre yeux ; une nouvelle validation remplace l'ancienne.
      expect(await code(pricing.validerPrix(tx, gerant!, s.id, [apres.id]))).toBe('VALIDATION_INTERDITE');
      expect(await pricing.validerPrix(tx, mo!, s.id, [apres.id])).toEqual({ valides: 1, remplaces: 0 });
      expect(await code(pricing.rejeterCourbe(tx, mo!, c.id, 'Essai de rejet d’une courbe utilisée.'))).toBe('COURBE_UTILISEE');

      const manuel = await pricing.saisirPrix(tx, gerant!, URL_SIMULATION, { idSeance: s.id, idTitre: cible.idTitre, prixPiedCoupon: 9_900 });
      expect(manuel.tauxActuariel).not.toBeNull();
      const ligne = (await pricing.listerPrix(tx, s.id)).find((p) => p.idTitre === cible.idTitre)!;
      expect(ligne).toMatchObject({ id: manuel.id, source: 'MANUEL', statut: 'CALCULE', prixPiedCoupon: 9_900, prixValide: apres.prixPiedCoupon });
      expect(await code(pricing.validerPrix(tx, gerant!, s.id, [manuel.id]))).toBe('VALIDATION_INTERDITE');
      expect(await pricing.validerPrix(tx, mo!, s.id, [manuel.id])).toEqual({ valides: 1, remplaces: 1 });
      const valides = await requete(tx).input('s', sql.BigInt, s.id).input('t', sql.BigInt, cible.idTitre).query(`
        SELECT source_prix AS source FROM valorisation.prix_theorique WHERE id_seance = @s AND id_titre = @t AND statut = N'VALIDE'`);
      expect(valides.recordset).toEqual([{ source: 'MANUEL' }]);
    }));

  it('hiérarchie des prix (RGM-073) : le prix théorique validé valorise une obligation sans cours plus récent', () =>
    dansTransactionAnnulee(async (tx) => {
      await viderPricing(tx);
      const [gerant] = await porteurs(tx, 'GERANT', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const s = await seanceOuverte(tx);
      // Une obligation in fine détenue, sans cours validé à la séance ouverte.
      const r = await requete(tx).input('d', sql.Date, s.dateSeance).input('s', sql.BigInt, s.id).query(`
        SELECT TOP (1) CAST(po.id_compte_titre AS INT) AS idCompte, CAST(po.id_titre AS INT) AS idTitre
        FROM tenue.position po
        JOIN referentiel.titre ti ON ti.id = po.id_titre AND ti.type_titre = N'OBL' AND ti.statut = N'ACTIF'
        JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id AND ob.echue = 0 AND ob.date_echeance > DATEADD(YEAR, 1, @d)
                                                 AND ob.mode_amortissement = N'IFN'
        WHERE po.quantite > 0
          AND NOT EXISTS (SELECT 1 FROM referentiel.cours_titre c WHERE c.id_titre = ti.id AND c.id_seance = @s AND c.valide = 1)
        ORDER BY po.quantite DESC`);
      const { idCompte, idTitre } = r.recordset[0] as { idCompte: number; idTitre: number };
      const avant = (await valoriserPositions(tx, s.dateSeance, idCompte)).find((p) => p.idTitre === idTitre)!;
      expect(avant.source).not.toBe('THEORIQUE');

      const saisi = await pricing.saisirPrix(tx, gerant!, URL_SIMULATION, { idSeance: s.id, idTitre, prixPiedCoupon: 9_876.5 });
      expect((await valoriserPositions(tx, s.dateSeance, idCompte)).find((p) => p.idTitre === idTitre)!.source).toBe(avant.source);
      await pricing.validerPrix(tx, mo!, s.id, [saisi.id]);
      const apres = (await valoriserPositions(tx, s.dateSeance, idCompte)).find((p) => p.idTitre === idTitre)!;
      expect(apres).toMatchObject({ source: 'THEORIQUE', cours: 9_876.5, interets: avant.interets });
      expect(apres.valorisation).toBeCloseTo(apres.quantite * 9_876.5 + apres.interets, 2);
    }));
});
