import { afterAll, describe, expect, it } from 'vitest';
import { requete } from '../../src/db.js';
import * as executions from '../../src/marche/executions.js';
import * as ordres from '../../src/marche/ordres.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import { baseDisponible, fermerPool, poolEssai } from './base.js';

/** Les ordres et transactions repris d'Atlantis s'affichent comme ceux saisis dans l'application. */
describe.skipIf(!baseDisponible)('vague D — lecture des ordres et transactions repris', () => {
  afterAll(fermerPool);
  const tous: Lecteur = { idUtilisateur: 0, voitSensibles: true };

  it('chaque onglet, chaque fiche d’ordre et chaque fiche de transaction se lisent', async () => {
    const pool = await poolEssai();
    await ordres.options(pool);
    await ordres.compteurs(pool, tous);
    await executions.compteursTransactions(pool, tous);
    await executions.formatImport(pool);
    await executions.listerLots(pool, 1);
    for (const onglet of ordres.ONGLETS) await ordres.lister(pool, tous, { onglet, page: 1, recherche: 'a' });
    for (const onglet of executions.ONGLETS_TRANSACTION) await executions.listerTransactions(pool, tous, { onglet, page: 1, recherche: 'a' });

    const idsOrdres = (await requete(pool).query('SELECT CAST(id AS INT) AS id FROM marche.ordre')).recordset.map((x) => x.id as number);
    const echecs: string[] = [];
    for (const id of idsOrdres) {
      await ordres.fiche(pool, tous, id, 'lecture').catch((e: Error) => echecs.push(`ordre ${id} : ${e.message}`));
    }
    // L'écran ne montre que les transactions de bourse ; marché monétaire et titres privés viendront avec leurs écrans.
    const idsTransactions = (await requete(pool).query(`
      SELECT CAST(id_operation AS INT) AS id FROM marche.transaction_titre WHERE type_transaction = N'BOURSE'`))
      .recordset.map((x) => x.id as number);
    for (const id of idsTransactions) {
      await executions.ficheTransaction(pool, tous, id).catch((e: Error) => echecs.push(`transaction ${id} : ${e.message}`));
    }
    expect(echecs).toEqual([]);
    expect(idsOrdres.length).toBeGreaterThan(0);
    expect(idsTransactions.length).toBeGreaterThan(0);

    // Le détail d'un événement d'Atlantis est un texte libre.
    const atlantis = await requete(pool).query(`SELECT TOP (1) CAST(id_ordre AS INT) AS id FROM marche.ordre_evenement WHERE ISJSON(detail) = 0`);
    if (atlantis.recordset[0]) {
      const f = await ordres.fiche(pool, tous, atlantis.recordset[0].id as number, 'lecture');
      expect(f.evenements.some((e) => typeof e.detail?.texte === 'string')).toBe(true);
      expect(Object.values(f.actions).some(Boolean)).toBe(false);
    }
  });
});
