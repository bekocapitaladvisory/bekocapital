import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as sdb from '../../src/portefeuille/sdb.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool, utilisateurAvecRole } from './base.js';

/** Dernière séance reprise ; fn_GetPortefeuilleSGI d'Atlantis donne à cette date 43 lignes et ce total. */
const DERNIERE_SEANCE = '2026-11-16';
const TOTAL_ATLANTIS = 26_888_598_121;

describe.skipIf(!baseDisponible)('portefeuille SDB', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('titres conservés : identiques au portefeuille SGI d’Atlantis, non dépositaires exclus (RGM-018)', () =>
    dansTransactionAnnulee(async (tx) => {
      const p = await sdb.portefeuilleSdb(tx, 'CONSERVATION', DERNIERE_SEANCE);
      expect(p.total.lignes).toBe(43);
      expect(p.total.valorisation).toBe(TOTAL_ATLANTIS);
      expect(p.groupes.map((g) => g.code)).toEqual(['ACTIONS', 'OBLIGATIONS', 'BONS']);
      const lignes = p.groupes.flatMap((g) => g.lignes);
      expect(lignes.reduce((s, l) => s + l.poids, 0)).toBeCloseTo(100, 6);
      expect(lignes.find((l) => l.code === 'EOTD 22/27')).toMatchObject({ quantite: 1_202_102, source: 'COURS', interets: 693_596_389 });
      expect(lignes.find((l) => l.code === 'BCA')).toMatchObject({ source: 'SOUSCRIPTION', cours: 100_000, interets: 0 });

      const nd = await sdb.portefeuilleSdb(tx, 'NON_DEPOSITAIRE', DERNIERE_SEANCE);
      expect(nd.total.lignes).toBeGreaterThan(0);
      const conserves = new Set(lignes.map((l) => `${l.idTitre}:${l.quantite}`));
      expect(nd.groupes.flatMap((g) => g.lignes).some((l) => conserves.has(`${l.idTitre}:${l.quantite}`))).toBe(false);
    }));

  it('extrait du titre : détenteurs et mouvements, comptes masqués comptés sans être montrés', () =>
    dansTransactionAnnulee(async (tx) => {
      const p = await sdb.portefeuilleSdb(tx, 'CONSERVATION', DERNIERE_SEANCE);
      const eotd = p.groupes.flatMap((g) => g.lignes).find((l) => l.code === 'EOTD 22/27')!;
      const idUtilisateur = await utilisateurAvecRole(tx, 'BACK_OFFICE');
      const tous = await sdb.extraitTitre(tx, { idUtilisateur, voitSensibles: true }, eotd.idTitre, 'CONSERVATION');
      expect(tous.detenteurs.length).toBe(eotd.comptes);
      expect(tous.detenteurs.reduce((s, d) => s + Number(d.quantite), 0)).toBe(eotd.quantite);
      expect(tous.masques.comptes).toBe(0);
      expect(tous.mouvements.length).toBeGreaterThan(0);

      const sensible = tous.detenteurs[0]!;
      await requete(tx).input('id', sql.BigInt, sensible.idCompte).query('UPDATE tenue.compte_titre SET compte_sensible = 1 WHERE id = @id');
      const restreint = await sdb.extraitTitre(tx, { idUtilisateur, voitSensibles: false }, eotd.idTitre, 'CONSERVATION');
      expect(restreint.detenteurs.some((d) => d.idCompte === sensible.idCompte)).toBe(false);
      expect(restreint.masques).toEqual({ comptes: 1, quantite: Number(sensible.quantite) });
      expect(restreint.mouvements.some((m) => m.idCompte === sensible.idCompte)).toBe(false);
    }));

  it('export CSV tracé au journal', () =>
    dansTransactionAnnulee(async (tx) => {
      const id = await utilisateurAvecRole(tx, 'BACK_OFFICE');
      const f = await sdb.exporterPortefeuilleSdb(tx, { id, login: 'essai_bo' }, 'CONSERVATION');
      expect(f.contenu.split('\r\n').filter(Boolean).length).toBeGreaterThan(40);
      const audit = await requete(tx).input('u', sql.BigInt, id).query(`
        SELECT TOP (1) detail FROM securite.evenement_audit WHERE id_utilisateur = @u AND action = N'EXPORTER' ORDER BY id DESC`);
      expect(JSON.parse(audit.recordset[0]!.detail as string)).toMatchObject({ export: 'portefeuille-sdb', perimetre: 'CONSERVATION' });
    }));
});
