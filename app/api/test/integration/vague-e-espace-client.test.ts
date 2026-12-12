import { afterAll, describe, expect, it } from 'vitest';
import { requete } from '../../src/db.js';
import { listerFactures } from '../../src/compta/facturation.js';
import { listerTransactions } from '../../src/marche/executions.js';
import { lister as listerOrdres } from '../../src/marche/ordres.js';
import { listerComptes } from '../../src/portefeuille/comptes.js';
import { syntheseCompte } from '../../src/portefeuille/espaceClient.js';
import * as biblio from '../../src/reporting/bibliotheque.js';
import { ETATS } from '../../src/reporting/etats.js';
import { ETATS_ESPACE_CLIENT } from '../../src/reporting/etatsEspaceClient.js';
import { nombre } from '../../src/reporting/pdf.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { lecteurDe, porteurs } from './operations.js';

const proche = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.02);

describe.skipIf(!baseDisponible)('vague E — espace client à 360° (EXF-125 à EXF-133)', { timeout: 180_000 }, () => {
  afterAll(fermerPool);

  it('indicateurs, caractéristiques, compte espèces, répartition et barème d’un compte', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = lecteurDe(bo!);
      const r = await requete(tx).query(`
        SELECT TOP (1) CAST(ct.id AS INT) AS id FROM tenue.compte_titre ct
        WHERE ct.statut = N'OPERATIONNEL' AND ct.id_client IS NOT NULL
          AND EXISTS (SELECT 1 FROM tenue.position po WHERE po.id_compte_titre = ct.id AND po.quantite > 0)
          AND EXISTS (SELECT 1 FROM tenue.compte_especes ce JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
                      WHERE ce.id_compte_titre = ct.id AND se.solde > 0)
        ORDER BY ct.numero`);
      const id = r.recordset[0]!.id as number;
      const s = await syntheseCompte(tx, l, id);

      const especes = (await requete(tx).query(`
        SELECT SUM(se.solde) AS solde, SUM(se.montant_disponible) AS disponible,
               SUM(CASE WHEN ce.decouvert_autorise = 1 THEN ISNULL(ce.montant_decouvert, 0) ELSE 0 END) AS decouvert
        FROM tenue.compte_especes ce JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id WHERE ce.id_compte_titre = ${id}`)).recordset[0]!;
      proche(s.especes.solde, Number(especes.solde));
      proche(s.especes.provision, Number(especes.disponible) + Number(especes.decouvert));
      expect(s.indicateurs.soldeEspeces).toBe(s.especes.solde);

      // Valorisation globale = titres + espèces ; la répartition par classe la reconstitue à 100 %.
      expect(s.lignes.length).toBeGreaterThan(0);
      proche(s.indicateurs.valorisationTitres, s.lignes.reduce((t, x) => t + x.valorisation, 0));
      proche(s.indicateurs.valorisationGlobale, s.indicateurs.valorisationTitres + s.indicateurs.soldeEspeces);
      proche(s.repartition.reduce((t, x) => t + x.valorisation, 0), s.indicateurs.valorisationGlobale);
      expect(Math.abs(s.repartition.reduce((t, x) => t + x.poids, 0) - 100)).toBeLessThan(0.1);
      expect(s.repartition.map((x) => x.code)).toContain('ESPECES');
      for (const x of s.lignes) expect(['ACTIONS', 'OBLIGATIONS', 'BONS', 'AUTRES']).toContain(x.classe);
      if (s.indicateurs.performance !== null) expect(Number.isFinite(s.indicateurs.performance)).toBe(true);

      expect(s.caracteristiques.dateOuverture).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(s.caracteristiques.tva).toBeGreaterThan(0);
      // Le barème retient pour chaque commission un seul niveau : compte, à défaut groupe, à défaut standard.
      expect(new Set(s.bareme.map((b) => b.code)).size).toBe(s.bareme.length);
      for (const b of s.bareme) expect(b.tranches.length).toBeGreaterThan(0);
      const garde = s.bareme.find((b) => b.code === 'COM_CONSERVATION');
      if (garde) expect(s.caracteristiques.droitGarde).toMatchObject({ niveau: garde.niveau, tranches: garde.tranches.length });
    }));

  it('ordres, transactions, factures et comptes filtrés sur un compte ou un client', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = lecteurDe(bo!);

      const ordres = await listerOrdres(tx, l, { onglet: 'TERMINES', page: 1 });
      if (ordres.lignes.length) {
        const idCompte = ordres.lignes[0]!.idCompteTitre as number;
        const filtres = await listerOrdres(tx, l, { onglet: 'TERMINES', page: 1, idCompte });
        expect(filtres.lignes.length).toBeGreaterThan(0);
        expect(filtres.lignes.every((o) => o.idCompteTitre === idCompte)).toBe(true);
      }

      const transactions = await listerTransactions(tx, l, { onglet: 'VALIDEE', page: 1 });
      if (transactions.lignes.length) {
        const numero = transactions.lignes[0]!.compte as string;
        const idCompte = (await requete(tx).query(`SELECT CAST(id AS INT) AS id FROM tenue.compte_titre WHERE numero = N'${numero}'`)).recordset[0]!.id;
        const filtrees = await listerTransactions(tx, l, { onglet: 'VALIDEE', page: 1, idCompte });
        expect(filtrees.lignes.length).toBeGreaterThan(0);
        expect(filtrees.lignes.every((t) => t.compte === numero)).toBe(true);
      }

      const factures = await listerFactures(tx, l, { etat: 'A_REGLER', page: 1 });
      if (factures.lignes.length) {
        const idCompte = factures.lignes[0]!.idCompteTitre as number;
        const filtrees = await listerFactures(tx, l, { etat: 'A_REGLER', page: 1, idCompte });
        expect(filtrees.lignes.every((f) => f.idCompteTitre === idCompte)).toBe(true);
      }

      // « Les 10 derniers comptes ouverts » et « tous les comptes du client » (EXF-126).
      const recents = await listerComptes(tx, l, { page: 1, tri: 'ouverture' });
      const dates = recents.lignes.map((c) => String(c.dateOuverture ?? ''));
      expect(dates).toEqual([...dates].sort().reverse());
      const client = (await requete(tx).query(`
        SELECT TOP (1) CAST(id_client AS INT) AS id, COUNT(*) AS nb FROM tenue.compte_titre WHERE id_client IS NOT NULL
        GROUP BY id_client HAVING COUNT(*) > 1 ORDER BY id_client`)).recordset[0];
      if (client) {
        const comptes = await listerComptes(tx, l, { page: 1, idClient: client.id });
        expect(comptes.lignes).toHaveLength(Math.min(client.nb, comptes.lignes.length));
        expect(comptes.lignes.every((c) => c.idClient === client.id)).toBe(true);
      }
    }));

  it('panneau des éditions transverses (EXF-128) : cinq états ajoutés, cohérents avec l’espace client', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = lecteurDe(bo!);

      const bib = await biblio.lireBibliotheque(tx);
      for (const code of Object.keys(ETATS_ESPACE_CLIENT)) {
        expect(bib.etats.find((e) => e.code === code)).toMatchObject({ disponible: true, actif: true, domaine: 'CLIENTS' });
        const p = await ETATS[code]!.produire(tx, l, {});
        expect(p.document.blocs.length).toBeGreaterThan(0);
      }
      for (const code of ['SITUATION_COMPTES_ESPECES', 'COMPTES_DORMANTS']) expect(bib.etats.find((e) => e.code === code)?.disponible).toBe(true);

      // La liste des portefeuilles valorise chaque compte comme son espace client.
      const p = await ETATS.PORTEFEUILLES_CLIENTS!.produire(tx, l, {});
      const table = p.document.blocs.find((b) => b.type === 'tableau');
      if (table?.type !== 'tableau') throw new Error('tableau attendu');
      const ligne = table.lignes.find((x) => x.style !== 'total')!;
      const id = (await requete(tx).query(`SELECT CAST(id AS INT) AS id FROM tenue.compte_titre WHERE numero = N'${ligne.cellules[0]}'`)).recordset[0]!.id;
      const s = await syntheseCompte(tx, l, id);
      expect(ligne.cellules[6]).toBe(nombre(s.indicateurs.valorisationGlobale, 0));

      // Comptes sous provision : exactement ceux dont disponible + découvert autorisé est négatif.
      await requete(tx).query(`
        UPDATE se SET montant_disponible = -12345, montant_bloque = se.solde + 12345
        FROM tenue.solde_especes se
        WHERE se.id_compte_especes = (SELECT TOP (1) ce.id FROM tenue.compte_especes ce JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
                                      WHERE ct.statut = N'OPERATIONNEL' AND ISNULL(ce.decouvert_autorise, 0) = 0 ORDER BY ce.id)`);
      const attendus = (await requete(tx).query(`
        SELECT COUNT(*) AS nb FROM tenue.compte_titre ct
        CROSS APPLY (SELECT ISNULL(SUM(se.montant_disponible), 0) + ISNULL(SUM(CASE WHEN ce.decouvert_autorise = 1 THEN ISNULL(ce.montant_decouvert, 0) ELSE 0 END), 0) AS provision
                     FROM tenue.compte_especes ce LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id WHERE ce.id_compte_titre = ct.id) x
        WHERE ct.statut <> N'CLOTURE' AND x.provision < 0`)).recordset[0]!.nb as number;
      expect(attendus).toBeGreaterThan(0);
      const sous = await ETATS.COMPTES_SOUS_PROVISION!.produire(tx, { ...l, voitSensibles: true }, {});
      const t2 = sous.document.blocs.find((b) => b.type === 'tableau');
      if (t2?.type !== 'tableau') throw new Error('tableau attendu');
      expect(t2.lignes.filter((x) => x.style !== 'total')).toHaveLength(attendus);
    }));
});
