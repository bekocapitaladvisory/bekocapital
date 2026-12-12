import { afterAll, describe, expect, it } from 'vitest';
import { requete, type sql } from '../../src/db.js';
import * as comptes from '../../src/portefeuille/comptes.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool, poolEssai, utilisateurAvecRole } from './base.js';

/**
 * Porte de sortie de la vague B : ce que le back office voit sur la fiche de chaque compte repris
 * est égal à Atlantis (solde apparent, position affichée = dernier report + transactions de l'année).
 * Demande la base AtlantisBeko sur le même serveur ; sans elle, l'essai est sauté.
 */
const atlantisDisponible = async () => {
  if (!baseDisponible) return false;
  try {
    await (await poolEssai()).request().query(`SELECT TOP (1) 1 FROM AtlantisBeko.dbo.Compte`);
    return true;
  } catch {
    return false;
  } finally {
    await fermerPool();
  }
};

const cle = (compte: number, titre: number) => `${compte}/${titre}`;

async function attenduAtlantis(tx: sql.Transaction) {
  const r = await requete(tx).query(`
    DECLARE @an DATE = DATEFROMPARTS(YEAR((SELECT MAX(DateJournee) FROM AtlantisBeko.dbo.Journee)), 1, 1);
    SELECT CAST(ct.id AS INT) AS idCompte, ct.numero, ISNULL(c.SoldeApparent, 0) AS solde
    FROM AtlantisBeko.dbo.Compte c
    LEFT JOIN tenue.compte_titre ct ON ct.legacy_id_atlantis = c.IdCompte;
    SELECT CAST(ct.id AS INT) AS idCompte, CAST(ti.id AS INT) AS idTitre,
           SUM(ISNULL(t.QuantiteCreditee, 0) - ISNULL(t.QuantiteDebitee, 0)) AS quantite
    FROM AtlantisBeko.dbo.[Transaction] t
    JOIN tenue.compte_titre ct ON ct.legacy_id_atlantis = t.IdCompte
    JOIN referentiel.titre ti ON ti.legacy_id_atlantis = t.IdTitre
    WHERE t.IsDeleted = 0 AND ((t.Report = 1 AND t.DateOperation = @an) OR (t.Report = 0 AND t.DateOperation >= @an))
    GROUP BY ct.id, ti.id
    HAVING SUM(ISNULL(t.QuantiteCreditee, 0) - ISNULL(t.QuantiteDebitee, 0)) <> 0;
    SELECT CAST(ce.id_compte_titre AS INT) AS idCompte,
           SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END) AS net
    FROM tenue.mouvement_especes m
    JOIN tenue.compte_especes ce ON ce.id = m.id_compte_especes
    JOIN tenue.operation o ON o.id = m.id_operation
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    WHERE m.legacy_id_atlantis IS NULL AND ty.code <> N'REGUL_REPRISE'
    GROUP BY ce.id_compte_titre;`);
  const [soldes, positions, saisis] = r.recordsets as unknown as [
    { idCompte: number | null; numero: string | null; solde: number }[],
    { idCompte: number; idTitre: number; quantite: number }[],
    { idCompte: number; net: number }[],
  ];
  return {
    soldes,
    positions: new Map(positions.map((p) => [cle(p.idCompte, p.idTitre), Number(p.quantite)])),
    // Mouvements passés dans Beko depuis la reprise : la porte compare la reprise, pas l'exploitation qui suit.
    saisisBeko: new Map(saisis.map((s) => [s.idCompte, Number(s.net)])),
  };
}

describe.skipIf(!(await atlantisDisponible()))('porte de sortie B : fiches de compte égales à Atlantis', { timeout: 300_000 }, () => {
  afterAll(fermerPool);

  it('chaque compte repris affiche le solde et les positions d’Atlantis', () =>
    dansTransactionAnnulee(async (tx) => {
      const l: Lecteur = { idUtilisateur: await utilisateurAvecRole(tx, 'BACK_OFFICE'), voitSensibles: true };
      const { soldes, positions, saisisBeko } = await attenduAtlantis(tx);
      expect(soldes.length).toBeGreaterThan(100);
      // Les lignes Compte sans numéro sont des demandes d'ouverture, sans compte dans Beko ni solde.
      expect(soldes.filter((a) => a.idCompte == null && Number(a.solde) !== 0)).toEqual([]);

      const vues = new Map<string, number>();
      let totalAtlantis = 0;
      let totalFiches = 0;
      for (const a of soldes) {
        if (a.idCompte == null) continue;
        const fiche = await comptes.ficheCompte(tx, l, a.idCompte);
        const solde = fiche.especes.reduce((s, e) => s + Number(e.solde), 0) - (saisisBeko.get(a.idCompte) ?? 0);
        expect(solde, `solde du compte ${a.numero}`).toBeCloseTo(Number(a.solde), 2);
        totalAtlantis += Number(a.solde);
        totalFiches += solde;
        for (const p of fiche.positions) {
          if (Number(p.quantite) !== 0) vues.set(cle(a.idCompte, p.idTitre), Number(p.quantite));
        }
      }
      expect(totalFiches).toBeCloseTo(totalAtlantis, 2);

      const ecarts = [...new Set([...positions.keys(), ...vues.keys()])].filter((k) => positions.get(k) !== vues.get(k));
      expect(ecarts).toEqual([]);
      expect(positions.size).toBeGreaterThan(100);
      expect(vues.size).toBe(positions.size);
    }));
});
