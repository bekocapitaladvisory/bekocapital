import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { appliquerPrixRevient, recalculerPosition, type MouvementPrixRevient } from '../../src/tenue/caches.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';

/** Porte un mouvement de titres à la position, comme le fera la validation d'une opération sur titres. */
async function porter(tx: sql.Transaction, ct: number, titre: number, m: MouvementPrixRevient) {
  await requete(tx).input('ct', sql.BigInt, ct).input('titre', sql.BigInt, titre).input('sens', sql.NVarChar(8), m.sens)
    .input('q', sql.Decimal(18, 6), m.quantite).input('prix', sql.Decimal(18, 6), m.prix ?? null).query(`
      DECLARE @seance BIGINT = (SELECT id FROM tenue.seance WHERE statut = N'OUVERTE');
      DECLARE @op TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, statut, id_compte_titre, id_titre, quantite, cree_par)
      OUTPUT INSERTED.id INTO @op
      SELECT CONCAT(N'ESSAI-CMP-', NEWID()), t.id, @seance, CAST(GETDATE() AS DATE), N'VALIDEE', @ct, @titre, @q, N'essai'
      FROM referentiel.type_operation t WHERE t.code = IIF(@sens = N'CREDIT', N'ACH', N'VTT');
      INSERT INTO tenue.mouvement_titre (id_operation, id_seance, id_compte_titre, id_titre, sens, quantite, prix_unitaire, date_valeur, cree_par)
      SELECT id, @seance, @ct, @titre, @sens, @q, @prix, CAST(GETDATE() AS DATE), N'essai' FROM @op;`);
  await recalculerPosition(tx, ct, titre);
  await appliquerPrixRevient(tx, ct, titre, m);
  const r = await requete(tx).input('ct', sql.BigInt, ct).input('titre', sql.BigInt, titre).query(`
    SELECT quantite, cmp, cout_acquisition AS cout FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @titre`);
  const x = r.recordset[0]!;
  return { quantite: Number(x.quantite), cmp: x.cmp == null ? null : Number(x.cmp), cout: x.cout == null ? null : Number(x.cout) };
}

describe.skipIf(!baseDisponible)('vague C — prix de revient (CMP)', () => {
  afterAll(() => fermerPool());

  it('moyenne pondérée à l’entrée, inchangé à la sortie, remis à zéro quand la position s’annule', () =>
    dansTransactionAnnulee(async (tx) => {
      const r = await requete(tx).query(`
        SELECT TOP 1 CAST(ct.id AS INT) AS ct, CAST(ti.id AS INT) AS titre
        FROM tenue.compte_titre ct CROSS JOIN referentiel.titre ti
        WHERE ct.statut = N'OPERATIONNEL' AND ti.type_titre = N'ACT'
          AND NOT EXISTS (SELECT 1 FROM tenue.mouvement_titre m WHERE m.id_compte_titre = ct.id AND m.id_titre = ti.id)
        ORDER BY ct.id, ti.id`);
      const { ct, titre } = r.recordset[0] as { ct: number; titre: number };

      // Exemple du cahier des charges (SECTIONS_5_6) : 150 à 18 200, puis 50 à 19 760 → 18 590.
      expect(await porter(tx, ct, titre, { sens: 'CREDIT', quantite: 150, prix: 18200 })).toEqual({ quantite: 150, cmp: 18200, cout: 2730000 });
      expect(await porter(tx, ct, titre, { sens: 'CREDIT', quantite: 50, prix: 19760 })).toEqual({ quantite: 200, cmp: 18590, cout: 3718000 });
      expect(await porter(tx, ct, titre, { sens: 'DEBIT', quantite: 120 })).toEqual({ quantite: 80, cmp: 18590, cout: 1487200 });
      // Entrée au coût détenu (contre-passation) : le coût ne bouge pas.
      expect(await porter(tx, ct, titre, { sens: 'CREDIT', quantite: 20 })).toEqual({ quantite: 100, cmp: 18590, cout: 1859000 });
      expect(await porter(tx, ct, titre, { sens: 'DEBIT', quantite: 100 })).toEqual({ quantite: 0, cmp: null, cout: null });
      expect(await porter(tx, ct, titre, { sens: 'CREDIT', quantite: 10, prix: 21000 })).toEqual({ quantite: 10, cmp: 21000, cout: 210000 });
      // Entrée sans prix (régularisation) : coût inconnu jusqu'au retour à zéro.
      expect(await porter(tx, ct, titre, { sens: 'CREDIT', quantite: 5, prix: null })).toEqual({ quantite: 15, cmp: null, cout: null });
      expect(await porter(tx, ct, titre, { sens: 'CREDIT', quantite: 5, prix: 20000 })).toEqual({ quantite: 20, cmp: null, cout: null });
      await porter(tx, ct, titre, { sens: 'DEBIT', quantite: 20 });
      expect(await porter(tx, ct, titre, { sens: 'CREDIT', quantite: 3, prix: 1000.5 })).toEqual({ quantite: 3, cmp: 1000.5, cout: 3001.5 });
    }));
});
