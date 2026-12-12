import { afterAll, describe, expect, it } from 'vitest';
import { requete, type Executant } from '../../src/db.js';
import { enteteEdition, logoEtablissement } from '../../src/editions/entete.js';
import { lireBibliotheque } from '../../src/reporting/bibliotheque.js';
import { ETATS } from '../../src/reporting/etats.js';
import { rendrePdf } from '../../src/reporting/pdf.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { lecteurDe, porteurs } from './operations.js';

const AVIS = ['AVIS_OPERER', 'FCP_AVIS_OPERER', 'SOUSCRIPTION_CLIENT', 'AVIS_TRANSFERT_TITRE', 'AVIS_NANTISSEMENT'];

const premiere = async (ex: Executant, q: string) => (await requete(ex).query(q)).recordset[0] as Record<string, string> | undefined;

const code = (p: Promise<unknown>) => p.then(() => 'OK', (e: { code?: string }) => e.code ?? String(e));

describe.skipIf(!baseDisponible)('vague E — avis du marché (EXF-263)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('avis d’opéré, de souscription, de transfert et de nantissement, par pièce ou par séance, sur pièces validées', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = { ...lecteurDe(bo!), voitSensibles: true };

      const bib = await lireBibliotheque(tx);
      for (const c of AVIS) expect(bib.etats.find((e) => e.code === c), c).toMatchObject({ disponible: true, actif: true });
      const souscription = bib.etats.find((e) => e.code === 'SOUSCRIPTION_CLIENT')!;
      expect(souscription.parametres.map((p) => p.nom)).toEqual(['NumeroCompte', 'Numero']);
      expect(bib.etats.find((e) => e.code === 'AVIS_OPERER')!.parametres.map((p) => p.nom)).toEqual(['NumeroCompte', 'Numero', 'Date']);

      // Avis d'opéré : une transaction dénouée, puis toutes celles du compte à sa séance.
      const t = (await premiere(tx, `
        SELECT TOP (1) o.numero, ct.numero AS compte, tt.sens, CONVERT(CHAR(10), s.date_seance, 23) AS d
        FROM marche.transaction_titre tt JOIN tenue.operation o ON o.id = tt.id_operation JOIN tenue.seance s ON s.id = o.id_seance
        JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
        WHERE o.statut = N'VALIDEE' ORDER BY o.id DESC`))!;
      const opere = await ETATS.AVIS_OPERER!.produire(tx, l, { NumeroCompte: t.compte, Numero: t.numero });
      expect(opere).toMatchObject({ fige: true, parametres: { NumeroCompte: t.compte, Numero: t.numero } });
      const tableau = opere.document.blocs.find((b) => b.type === 'tableau');
      expect(tableau && tableau.type === 'tableau' && tableau.lignes.at(-1)!.cellules[0]).toBe(t.sens === 'ACHAT' ? 'Net à votre débit' : 'Net à votre crédit');
      const parSeance = await ETATS.AVIS_OPERER!.produire(tx, l, { NumeroCompte: t.compte, Date: t.d });
      expect(parSeance.parametres).toEqual({ NumeroCompte: t.compte, Date: t.d });
      expect(await code(ETATS.AVIS_OPERER!.produire(tx, l, { NumeroCompte: t.compte }))).toBe('PARAMETRE_REQUIS');
      expect(await code(ETATS.AVIS_OPERER!.produire(tx, l, { NumeroCompte: t.compte, Numero: 'INCONNU-0' }))).toBe('PIECE_INCONNUE');

      // Une transaction non dénouée n'a pas d'avis.
      const nonDenouee = await premiere(tx, `
        SELECT TOP (1) o.numero, ct.numero AS compte FROM marche.transaction_titre tt JOIN tenue.operation o ON o.id = tt.id_operation
        JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre WHERE o.statut <> N'VALIDEE'`);
      if (nonDenouee) {
        expect(await code(ETATS.AVIS_OPERER!.produire(tx, l, { NumeroCompte: nonDenouee.compte, Numero: nonDenouee.numero }))).toBe('AVIS_INDISPONIBLE');
      }

      // Avis de souscription : par numéro de ligne ou par numéro d'émission.
      const s = (await premiere(tx, `
        SELECT TOP (1) l.numero, so.numero AS emission, ct.numero AS compte FROM marche.souscription_ligne l
        JOIN marche.souscription so ON so.id = l.id_souscription JOIN tenue.compte_titre ct ON ct.id = l.id_compte_titre
        WHERE l.statut = N'VALIDEE' ORDER BY l.id`))!;
      const avisSouscription = await ETATS.SOUSCRIPTION_CLIENT!.produire(tx, l, { NumeroCompte: s.compte, Numero: s.numero });
      expect(avisSouscription).toMatchObject({ fige: true, parametres: { NumeroCompte: s.compte, Numero: s.numero } });
      expect((await ETATS.SOUSCRIPTION_CLIENT!.produire(tx, l, { NumeroCompte: s.compte, Numero: s.emission })).document.blocs.length)
        .toBeGreaterThanOrEqual(avisSouscription.document.blocs.length);
      expect(await code(ETATS.SOUSCRIPTION_CLIENT!.produire(tx, l, { NumeroCompte: s.compte }))).toBe('PARAMETRE_REQUIS');

      // Avis de transfert : vu du compte qui cède et, pour un transfert interne, du compte qui reçoit.
      const tr = (await premiere(tx, `
        SELECT TOP (1) t.numero, cs.numero AS source, cd.numero AS destination FROM marche.transfert_titre t
        JOIN tenue.compte_titre cs ON cs.id = t.id_compte_source LEFT JOIN tenue.compte_titre cd ON cd.id = t.id_compte_destination
        WHERE t.statut = N'VALIDEE' ORDER BY IIF(t.type_transfert = N'INTERNE', 0, 1), t.id`))!;
      const sortie = await ETATS.AVIS_TRANSFERT_TITRE!.produire(tx, l, { NumeroCompte: tr.source, Numero: tr.numero });
      const champs = sortie.document.blocs.filter((b) => b.type === 'champs').flatMap((b) => (b.type === 'champs' ? b.champs : []));
      expect(champs).toContainEqual(['Sens', 'Sortie de titres']);
      if (tr.destination) {
        const entree = await ETATS.AVIS_TRANSFERT_TITRE!.produire(tx, l, { NumeroCompte: tr.destination, Numero: tr.numero });
        expect(entree.document.blocs.filter((b) => b.type === 'champs').flatMap((b) => (b.type === 'champs' ? b.champs : [])))
          .toContainEqual(['Sens', 'Entrée de titres']);
      }

      // Pas de nantissement ni d'ordre de fonds repris : l'avis le dit au lieu d'un document vide.
      expect(await code(ETATS.AVIS_NANTISSEMENT!.produire(tx, l, { NumeroCompte: t.compte, Numero: 'INCONNU-0' }))).toBe('PIECE_INCONNUE');
      expect(await code(ETATS.FCP_AVIS_OPERER!.produire(tx, l, { NumeroCompte: t.compte, Date: t.d }))).toBe('AUCUNE_PIECE');

      // Rendu PDF réel, une pièce et une séance.
      const entete = await enteteEdition(tx);
      const logo = await logoEtablissement(tx);
      for (const prod of [opere, parSeance, avisSouscription, sortie]) {
        expect((await rendrePdf(prod.document, entete, logo)).subarray(0, 5).toString()).toBe('%PDF-');
      }
    }));
});
