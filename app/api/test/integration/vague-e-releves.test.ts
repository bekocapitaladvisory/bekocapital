import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as biblio from '../../src/reporting/bibliotheque.js';
import { ETATS } from '../../src/reporting/etats.js';
import { nombre, type Bloc } from '../../src/reporting/pdf.js';
import * as seances from '../../src/tenue/seance.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { comptesOperationnels, entreeTitres, mouvementEspeces, seance, soldeEspeces } from './fixtures-evenements.js';
import { code, porteurs } from './operations.js';
import { depotEssai } from './pieces.js';

const coursComplets = (tx: sql.Transaction, idSeance: number) =>
  requete(tx).input('s', sql.BigInt, idSeance).query(`
    UPDATE c SET cours_cloture = CASE WHEN c.cours_cloture > 0 THEN c.cours_cloture ELSE 1 END, valide = 1
    FROM referentiel.cours_titre c JOIN referentiel.titre t ON t.id = c.id_titre
    WHERE c.id_seance = @s AND t.statut = N'ACTIF' AND t.est_cote = 1;
    INSERT INTO referentiel.cours_titre (id_titre, id_seance, cours_cloture, valide)
    SELECT t.id, @s, 1, 1 FROM referentiel.titre t
    WHERE t.statut = N'ACTIF' AND t.est_cote = 1
      AND NOT EXISTS (SELECT 1 FROM referentiel.cours_titre c WHERE c.id_titre = t.id AND c.id_seance = @s);`);

type Tableau = Extract<Bloc, { type: 'tableau' }>;
const tableaux = (blocs: Bloc[]) => blocs.filter((b): b is Tableau => b.type === 'tableau');
const champs = (blocs: Bloc[]) => Object.fromEntries(blocs.flatMap((b) => (b.type === 'champs' ? b.champs : [])));

/** Facture émise (numérotée) d'essai : deux rubriques, TVA à 19,25 %. */
async function factureEmise(tx: sql.Transaction, idCompteTitre: number, numero: string, statut: 'VALIDEE' | 'EN_ATTENTE', d: string) {
  const r = await requete(tx).input('ct', sql.BigInt, idCompteTitre).input('n', sql.NVarChar(64), numero).input('st', sql.NVarChar(32), statut)
    .input('d', sql.Date, d).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO compta.facture (numero, type_piece, id_client, id_compte_titre, date_facture, periode_debut, periode_fin, valorisation,
                                  montant_ht, montant_tva, montant_ttc, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @n, N'FACTURE', ct.id_client, ct.id, @d, '2026-11-01', '2026-11-30', 4000000, 15000, 2888, 17888, @st, N'essai'
      FROM tenue.compte_titre ct WHERE ct.id = @ct;
      INSERT INTO compta.facture_ligne (id_facture, id_type_commission, base, taux, duree_jours, montant_ht, taux_tva, montant_tva, cree_par)
      SELECT i.id, tc.id, 4000000, v.taux, 30, v.ht, 19.25, v.tva, N'essai'
      FROM @ins i CROSS JOIN (VALUES (N'COM_CONSERVATION', 0.1, 10000, 1925), (N'COM_GSM', 0.05, 5000, 963)) v(code, taux, ht, tva)
      JOIN referentiel.type_commission tc ON tc.code = v.code;`);
  return r;
}

const depot = depotEssai();

describe.skipIf(!baseDisponible)('vague E — relevés de portefeuille et de compte espèces, facture PDF (EXF-262, EXF-371, CNF-004)', { timeout: 120_000 }, () => {
  afterAll(async () => {
    depot.vider();
    await fermerPool();
  });

  it('relevés provisoires sur la séance ouverte, figés après la clôture, réédités à l’identique', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const l = { idUtilisateur: bo!.id!, voitSensibles: true };
      const s = await seance(tx);
      const [c] = await comptesOperationnels(tx, 1);
      const titre = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id, code FROM referentiel.titre WHERE statut = N'ACTIF' AND type_titre = N'ACT' ORDER BY id`);
      const avant = await soldeEspeces(tx, c!.idCompteEspeces);
      await mouvementEspeces(tx, c!.idCompteTitre, c!.idCompteEspeces, 'CREDIT', 1_000_000, s.d);
      await mouvementEspeces(tx, c!.idCompteTitre, c!.idCompteEspeces, 'DEBIT', 250_000, s.d);
      await entreeTitres(tx, c!.idCompteTitre, Number(titre.recordset[0]!.id), 40, 12_500, s.d);
      const periode = { NumeroCompte: c!.numero, DateDebut: s.d, DateFin: s.d };

      const b = await biblio.lireBibliotheque(tx);
      for (const e of ['PORTEFEUILLE_TITRE_RELEVE', 'PORTEFEUILLE_TITRE_RELEVE_SANS_CMP', 'RELEVE_COMPTE_ESPECES', 'RELEVE_COMPTE_ESPECES_SOLDE']) {
        expect(b.etats.find((x) => x.code === e)).toMatchObject({ disponible: true });
      }
      expect(await code(biblio.editer(tx, bo!, l, depot, 'RELEVE_COMPTE_ESPECES_SOLDE', { ...periode, DateDebut: '2026-12-31', DateFin: '2026-12-01' })))
        .toBe('PARAMETRE_INVALIDE');
      expect(await code(biblio.editer(tx, bo!, l, depot, 'RELEVE_COMPTE_ESPECES_SOLDE', { NumeroCompte: c!.numero, DateFin: s.d }))).toBe('PARAMETRE_REQUIS');
      expect(await code(biblio.editer(tx, bo!, l, depot, 'RELEVE_COMPTE_ESPECES', periode)), 'désactivé dans Atlantis').toBe('ETAT_INACTIF');

      // Relevé espèces avec solde : ouverture, solde après chaque opération, clôture égale au solde du compte.
      const esp = await ETATS.RELEVE_COMPTE_ESPECES_SOLDE!.produire(tx, l, periode);
      expect(esp.fige).toBe(false);
      const [t] = tableaux(esp.document.blocs);
      expect(t!.lignes[0]!.cellules[6]).toBe(nombre(avant - (await mouvementsAnterieurs(tx, c!.idCompteEspeces, s.d))));
      const totaux = t!.lignes.at(-1)!;
      expect(totaux.style).toBe('total');
      expect(totaux.cellules[6]).toBe(nombre(await soldeEspeces(tx, c!.idCompteEspeces)));
      expect(t!.lignes.some((x) => x.cellules[5] === nombre(1_000_000))).toBe(true);
      const sansSolde = await ETATS.RELEVE_COMPTE_ESPECES!.produire(tx, l, periode);
      expect(champs(sansSolde.document.blocs)['Solde de clôture']).toBe(nombre(await soldeEspeces(tx, c!.idCompteEspeces)));

      // Relevé de portefeuille : répartition, composition, transactions de la période.
      const rel = await ETATS.PORTEFEUILLE_TITRE_RELEVE!.produire(tx, l, { ...periode, Date: s.d });
      expect(rel.fige).toBe(false);
      const [repartition, , , transactions] = tableaux(rel.document.blocs);
      expect(repartition!.lignes.at(-1)!.cellules[2]).toBe('100,00 %');
      expect(transactions!.lignes.find((x) => x.cellules[3] === titre.recordset[0]!.code && x.cellules[5] === 'Entrée')!.cellules[6]).toBe('40');

      // Clôture : les relevés arrêtés à la séance sont figés et se rééditent à l'identique.
      await coursComplets(tx, s.id);
      expect((await seances.cloturerSeance(tx, bo!, s.id)).autorisee).toBe(true);
      const e1 = await biblio.editer(tx, bo!, l, depot, 'RELEVE_COMPTE_ESPECES_SOLDE', periode);
      const e2 = await biblio.editer(tx, bo!, l, depot, 'PORTEFEUILLE_TITRE_RELEVE', { ...periode, Date: s.d });
      expect([e1.fige, e2.fige]).toEqual([true, true]);
      expect(e2.parametres).toEqual({ NumeroCompte: c!.numero, Date: s.d, DateDebut: s.d, DateFin: s.d });
      const lm = { idUtilisateur: mo!.id!, voitSensibles: true };
      expect(await biblio.reediter(tx, mo!, lm, depot, e1.id)).toMatchObject({ identique: true, fige: true });
      expect(await biblio.reediter(tx, mo!, lm, depot, e2.id)).toMatchObject({ identique: true, fige: true });
      const sansCmp = await biblio.editer(tx, bo!, l, depot, 'PORTEFEUILLE_TITRE_RELEVE_SANS_CMP', { ...periode, Date: s.d });
      expect(sansCmp.empreinte).not.toBe(e2.empreinte);

      const duCompte = await biblio.listerEditions(tx, l, { critere: { nom: 'NumeroCompte', valeur: c!.numero } });
      expect(duCompte.length).toBeGreaterThanOrEqual(5);
      expect(duCompte.every((x) => x.parametres.NumeroCompte === c!.numero)).toBe(true);
    }));

  it('facture émise éditée par son numéro, figée ; une facture non émise ne s’édite pas', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = { idUtilisateur: bo!.id!, voitSensibles: true };
      const s = await seance(tx);
      const [c] = await comptesOperationnels(tx, 1);
      const numero = `FAC-ESSAI-${Date.now()}`;
      await factureEmise(tx, c!.idCompteTitre, numero, 'VALIDEE', s.d);
      await factureEmise(tx, c!.idCompteTitre, `${numero}-P`, 'EN_ATTENTE', s.d);

      expect(await code(biblio.editer(tx, bo!, l, depot, 'DROIT_DE_GARDE_FACTURE_CLIENT', { Numero: 'FAC-INCONNUE' }))).toBe('FACTURE_INCONNUE');
      expect(await code(biblio.editer(tx, bo!, l, depot, 'DROIT_DE_GARDE_FACTURE_CLIENT', { Numero: `${numero}-P` }))).toBe('FACTURE_NON_EMISE');

      const p = await ETATS.DROIT_DE_GARDE_FACTURE_CLIENT!.produire(tx, l, { Numero: numero });
      expect(champs(p.document.blocs)).toMatchObject({ Facture: numero, Compte: c!.numero, 'Net à payer': `${nombre(17_888)} XAF` });
      const [lignes] = tableaux(p.document.blocs);
      expect(lignes!.lignes.map((x) => x.cellules[4])).toEqual([nombre(10_000), nombre(5_000), nombre(15_000)]);
      expect(p.document.blocs.some((b) => b.type === 'texte' && b.texte.includes('dix-sept mille huit cent quatre-vingt-huit'))).toBe(true);

      const e = await biblio.editer(tx, bo!, l, depot, 'DROIT_DE_GARDE_FACTURE_CLIENT', { Numero: numero });
      expect(e).toMatchObject({ fige: true, dateArrete: s.d, parametres: { Numero: numero, NumeroCompte: c!.numero } });

      // Réglée ensuite : le fichier ne change pas.
      await requete(tx).input('n', sql.NVarChar(64), numero).query(`UPDATE compta.facture SET statut = N'REGLEE' WHERE numero = @n`);
      expect(await biblio.reediter(tx, bo!, l, depot, e.id)).toMatchObject({ identique: true });
      const trouvees = await biblio.listerEditions(tx, l, { code: 'DROIT_DE_GARDE_FACTURE_CLIENT', critere: { nom: 'Numero', valeur: numero } });
      expect(trouvees).toHaveLength(2);
    }));
});

/** Mouvements du compte sur la séance, avant ceux du jeu d'essai : l'ouverture les exclut aussi. */
async function mouvementsAnterieurs(tx: sql.Transaction, idCompteEspeces: number, d: string) {
  const r = await requete(tx).input('ce', sql.BigInt, idCompteEspeces).input('d', sql.Date, d).query(`
    SELECT ISNULL(SUM(CASE me.sens WHEN N'CREDIT' THEN me.montant ELSE -me.montant END), 0) AS s
    FROM tenue.mouvement_especes me JOIN tenue.seance s ON s.id = me.id_seance
    WHERE me.id_compte_especes = @ce AND s.date_seance >= @d AND me.cree_par <> N'essai'`);
  return Number(r.recordset[0]!.s);
}
