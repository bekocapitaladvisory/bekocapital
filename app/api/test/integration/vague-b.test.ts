import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import * as clients from '../../src/portefeuille/clients.js';
import * as comptes from '../../src/portefeuille/comptes.js';
import { exporterCompte } from '../../src/portefeuille/export.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool, utilisateurAvecRole } from './base.js';

const code = async (promesse: Promise<unknown>) => {
  try {
    await promesse;
  } catch (e) {
    if (e instanceof ErreurMetier) return e.code;
    throw e;
  }
  return 'AUCUNE_ERREUR';
};

async function tousLesComptes(tx: sql.Transaction, l: Lecteur) {
  const ids: number[] = [];
  for (let page = 1; ; page++) {
    const r = await comptes.listerComptes(tx, l, { page });
    ids.push(...r.lignes.map((c) => Number(c.id)));
    if (!r.suivante) return ids;
  }
}

const compteSensible = async (tx: sql.Transaction) => {
  const r = await requete(tx).query(`
    SELECT TOP (1) CAST(ct.id AS INT) AS id, CAST(ct.id_client AS INT) AS idClient, ct.numero
    FROM tenue.compte_titre ct WHERE ct.compte_sensible = 1 ORDER BY ct.id`);
  return r.recordset[0] as { id: number; idClient: number; numero: string } | undefined;
};

describe.skipIf(!baseDisponible)('vague B sur la base Beko', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('chaque compte repris : positions et soldes égaux à la somme des mouvements, cumul final égal au solde', () =>
    dansTransactionAnnulee(async (tx) => {
      const l: Lecteur = { idUtilisateur: await utilisateurAvecRole(tx, 'CONFORMITE'), voitSensibles: true };
      const ids = await tousLesComptes(tx, l);
      const total = await requete(tx).query(`SELECT COUNT(*) AS n FROM tenue.compte_titre`);
      expect(ids.length).toBe(Number(total.recordset[0]!.n));
      for (const id of ids) {
        const fiche = await comptes.ficheCompte(tx, l, id);
        for (const p of fiche.positions) expect(Number(p.quantiteMouvements), `${fiche.numero} ${p.code}`).toBe(Number(p.quantite));
        for (const e of fiche.especes) expect(Number(e.soldeMouvements), `${fiche.numero} ${e.numero}`).toBeCloseTo(Number(e.solde), 4);
        const [dernier] = (await comptes.mouvementsEspeces(tx, l, id, { page: 1 })).lignes;
        if (dernier && fiche.especes.length === 1) expect(Number(dernier.soldeApres)).toBeCloseTo(Number(fiche.especes[0]!.solde), 4);
      }
    }));

  it('compte sensible : masqué, ainsi que son titulaire, sans le droit', () =>
    dansTransactionAnnulee(async (tx) => {
      const sensible = await compteSensible(tx);
      if (!sensible) return;
      const id = await utilisateurAvecRole(tx, 'BACK_OFFICE');
      const sans: Lecteur = { idUtilisateur: id, voitSensibles: false };
      const avec: Lecteur = { idUtilisateur: id, voitSensibles: true };

      expect(await code(comptes.ficheCompte(tx, sans, sensible.id))).toBe('COMPTE_INCONNU');
      expect(await code(comptes.mouvementsEspeces(tx, sans, sensible.id, { page: 1 }))).toBe('COMPTE_INCONNU');
      expect(await code(clients.ficheClient(tx, sans, sensible.idClient))).toBe('CLIENT_INCONNU');
      expect((await comptes.listerComptes(tx, sans, { page: 1, recherche: sensible.numero })).lignes).toHaveLength(0);
      expect((await clients.listerClients(tx, sans, { page: 1, recherche: sensible.numero })).lignes).toHaveLength(0);

      expect((await comptes.ficheCompte(tx, avec, sensible.id)).numero).toBe(sensible.numero);
      expect((await clients.ficheClient(tx, avec, sensible.idClient)).comptes.map((c) => c.numero)).toContain(sensible.numero);
    }));

  it('périmètre d’agence : un utilisateur rattaché ne voit pas les comptes d’une autre agence', () =>
    dansTransactionAnnulee(async (tx) => {
      const idUtilisateur = await utilisateurAvecRole(tx, 'BACK_OFFICE');
      const l: Lecteur = { idUtilisateur, voitSensibles: false };
      const r = await requete(tx).query(`
        INSERT INTO referentiel.agence (code, libelle, actif) VALUES (N'ESSAI_A', N'Agence essai A', 1), (N'ESSAI_B', N'Agence essai B', 1);
        SELECT CAST(id AS INT) AS id, code FROM referentiel.agence WHERE code IN (N'ESSAI_A', N'ESSAI_B');
        SELECT TOP (1) CAST(id AS INT) AS id FROM tenue.compte_titre WHERE compte_sensible = 0 ORDER BY id;`);
      const recordsets = r.recordsets as unknown as Record<string, number | string>[][];
      const agence = (c: string) => Number(recordsets[0]!.find((a) => a.code === c)!.id);
      const idCompte = Number(recordsets[1]![0]!.id);
      const rattacher = (idAgence: number) =>
        requete(tx).input('u', sql.BigInt, idUtilisateur).input('a', sql.BigInt, idAgence).query(`
          DELETE FROM securite.utilisateur_perimetre WHERE id_utilisateur = @u AND type_perimetre = N'AGENCE';
          INSERT INTO securite.utilisateur_perimetre (id_utilisateur, type_perimetre, id_perimetre) VALUES (@u, N'AGENCE', @a);`);

      await requete(tx).input('c', sql.BigInt, idCompte).input('a', sql.BigInt, agence('ESSAI_A'))
        .query(`UPDATE tenue.compte_titre SET id_agence = @a WHERE id = @c`);
      await rattacher(agence('ESSAI_B'));
      expect(await code(comptes.ficheCompte(tx, l, idCompte))).toBe('COMPTE_INCONNU');
      const autre = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM tenue.compte_titre WHERE id_agence IS NULL AND compte_sensible = 0`);
      expect(await code(comptes.ficheCompte(tx, l, Number(autre.recordset[0]!.id)))).toBe('AUCUNE_ERREUR');
      await rattacher(agence('ESSAI_A'));
      expect(await code(comptes.ficheCompte(tx, l, idCompte))).toBe('AUCUNE_ERREUR');
    }));

  it('mouvements filtrés par dates et sens ; export CSV tracé au journal', () =>
    dansTransactionAnnulee(async (tx) => {
      const idUtilisateur = await utilisateurAvecRole(tx, 'BACK_OFFICE');
      const l: Lecteur = { idUtilisateur, voitSensibles: false };
      const r = await requete(tx).query(`
        SELECT TOP (1) CAST(ce.id_compte_titre AS INT) AS id, COUNT(*) AS n
        FROM tenue.mouvement_especes m JOIN tenue.compte_especes ce ON ce.id = m.id_compte_especes
        JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre WHERE ct.compte_sensible = 0
        GROUP BY ce.id_compte_titre ORDER BY COUNT(*) DESC`);
      const idCompte = Number(r.recordset[0]!.id);

      const tous = await comptes.mouvementsEspeces(tx, l, idCompte, { page: null });
      expect(tous.lignes).toHaveLength(Number(r.recordset[0]!.n));
      const debits = await comptes.mouvementsEspeces(tx, l, idCompte, { page: null, sens: 'DEBIT' });
      expect(debits.lignes.every((m) => m.sens === 'DEBIT')).toBe(true);
      const jour = String(tous.lignes.at(-1)!.dateValeur);
      const duJour = await comptes.mouvementsEspeces(tx, l, idCompte, { page: null, du: jour, au: jour });
      expect(duJour.lignes.length).toBeGreaterThan(0);
      expect(duJour.lignes.every((m) => m.dateValeur === jour)).toBe(true);

      const fichier = await exporterCompte(tx, { id: idUtilisateur, login: 'essai' }, l, idCompte, 'mouvements-especes', {});
      const rangees = fichier.contenu.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
      expect(rangees[0]).toMatch(/^Date valeur;Séance;Opération/);
      expect(rangees).toHaveLength(tous.lignes.length + 1);
      const audit = await requete(tx).input('c', sql.BigInt, idCompte).query(`
        SELECT TOP (1) action, detail FROM securite.evenement_audit
        WHERE entite = N'tenue.compte_titre' AND id_entite = @c ORDER BY id DESC`);
      expect(audit.recordset[0]!.action).toBe('EXPORTER');
      expect(JSON.parse(audit.recordset[0]!.detail as string)).toMatchObject({ export: 'mouvements-especes', lignes: tous.lignes.length });
    }));

  it('recherche : un joker saisi est cherché tel quel ; historique d’une fiche reprise', () =>
    dansTransactionAnnulee(async (tx) => {
      const l: Lecteur = { idUtilisateur: await utilisateurAvecRole(tx, 'CONFORMITE'), voitSensibles: true };
      expect((await clients.listerClients(tx, l, { page: 1, recherche: '%' })).lignes).toHaveLength(0);
      const r = await requete(tx).query(`
        SELECT TOP (1) CAST(h.id_ligne AS INT) AS id FROM securite.historique_modification h
        WHERE h.table_cible = N'referentiel.client' ORDER BY h.id`);
      const histo = await clients.historiqueClient(tx, l, Number(r.recordset[0]!.id), 1);
      expect(histo.lignes.length).toBeGreaterThan(0);
      expect(histo.lignes.some((h) => h.tableCible === 'referentiel.client')).toBe(true);
    }));
});
