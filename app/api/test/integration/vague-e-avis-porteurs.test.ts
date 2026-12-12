import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { ETATS } from '../../src/reporting/etats.js';
import * as mailing from '../../src/reporting/mailing.js';
import type { Bloc } from '../../src/reporting/pdf.js';
import type { Courriel, Transport } from '../../src/reporting/transport.js';
import * as ev from '../../src/tenue/evenementsValeurs.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { comptesOperationnels, entreeTitres, tauxIrcmEssai } from './fixtures-evenements.js';
import { code, lecteurDe, porteurs } from './operations.js';
import { depotEssai } from './pieces.js';

const parametres = (p: Partial<ev.Parametres>): ev.Parametres => ({
  dateReference: null, dateValeur: '2026-11-16', libelle: null, exercice: null, dividendeUnitaire: null, quantiteAttribuee: null,
  quantiteBase: null, prixRompu: null, paiementRompus: false, coefficient: null, montantRecu: null, idBanque: null, ...p,
});

type Tableau = Extract<Bloc, { type: 'tableau' }>;
const lignesDe = (blocs: Bloc[]) =>
  Object.fromEntries(blocs.filter((b): b is Tableau => b.type === 'tableau').flatMap((b) => b.lignes.map((l) => [l.cellules[0], l.cellules[1]])));

async function adressesEssai(tx: sql.Transaction, comptes: { idCompteTitre: number }[]) {
  for (const [i, c] of comptes.entries()) {
    await requete(tx).input('ct', sql.BigInt, c.idCompteTitre).input('i', sql.Int, i + 1).query(`
      DECLARE @t BIGINT = (SELECT cl.id_tiers FROM tenue.compte_titre ct JOIN referentiel.client cl ON cl.id = ct.id_client WHERE ct.id = @ct);
      UPDATE referentiel.tiers_contact SET type_contact = N'EMAIL_ESSAI' WHERE id_tiers = @t AND type_contact = N'EMAIL';
      INSERT INTO referentiel.tiers_contact (id_tiers, type_contact, valeur, rang, principal, cree_par)
      VALUES (@t, N'EMAIL', CONCAT(N'porteur', @i, N'@essai.invalid'), 1, 1, N'essai');`);
  }
}

const depot = depotEssai();

describe.skipIf(!baseDisponible)('vague E — avis aux porteurs (EXF-181)', { timeout: 120_000 }, () => {
  afterAll(async () => {
    depot.vider();
    await fermerPool();
  });

  it('avis de dividende par porteur, puis diffusion aux porteurs de l’événement', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const l = lecteurDe(bo!);
      const comptes = await comptesOperationnels(tx, 4);
      const action = (await requete(tx).query(`
        SELECT TOP (1) CAST(ti.id AS INT) AS id FROM referentiel.titre ti
        WHERE ti.type_titre = N'ACT' AND NOT EXISTS (SELECT 1 FROM tenue.mouvement_titre m WHERE m.id_titre = ti.id)
          AND NOT EXISTS (SELECT 1 FROM tenue.evenement_valeur v WHERE v.id_titre = ti.id) ORDER BY ti.id`)).recordset[0]!.id as number;
      for (const [i, q] of [1000, 300, 7].entries()) await entreeTitres(tx, comptes[i]!.idCompteTitre, action, q, 10000, '2026-11-02');
      await tauxIrcmEssai(tx, 'PDV', 16.5);
      await adressesEssai(tx, comptes);

      const div = await ev.preparer(tx, bo!, {
        type: 'DIVIDENDE', idTitre: action, ...parametres({ dateReference: '2026-11-10', dividendeUnitaire: 2500, exercice: '2025', montantRecu: 3_267_500 }),
      });
      const numero = (await ev.fiche(tx, l, div.id)).evenement.numero;
      const avis = ETATS.DIVIDENDE_CLIENT!;
      expect(await code(avis.produire(tx, l, { Evenement: numero, NumeroCompte: comptes[0]!.numero }))).toBe('EVENEMENT_NON_VALIDE');
      expect(await code(mailing.resoudreDestinataires(tx, l, { evenement: numero }))).toBe('EVENEMENT_NON_VALIDE');
      await ev.valider(tx, mo!, div.id);

      const p = await avis.produire(tx, l, { Evenement: numero, NumeroCompte: comptes[0]!.numero });
      expect(p).toMatchObject({ fige: true, parametres: { Evenement: numero, NumeroCompte: comptes[0]!.numero } });
      expect(lignesDe(p.document.blocs)).toMatchObject({
        'Titres détenus à la date de détachement': '1 000', 'Montant brut': '2 500 000 XAF',
        'IRCM retenu (16,50 %)': '412 500 XAF', 'Net crédité': '2 087 500 XAF',
      });
      expect(await code(avis.produire(tx, l, { Evenement: numero, NumeroCompte: comptes[3]!.numero }))).toBe('PAS_PORTEUR');
      expect(await code(ETATS.AVIS_OPERATION_TITRE!.produire(tx, l, { Evenement: numero, NumeroCompte: comptes[0]!.numero }))).toBe('EVENEMENT_AUTRE_TYPE');
      expect(await code(avis.produire(tx, l, { Evenement: 'INCONNU-1', NumeroCompte: comptes[0]!.numero }))).toBe('EVENEMENT_INCONNU');

      // Diffusion aux porteurs : trois avis, le quatrième compte (entré sans droit) n'en reçoit pas.
      const d = await mailing.resoudreDestinataires(tx, l, { evenement: numero });
      expect(d.retenus.map((x) => x.numero).sort()).toEqual(comptes.slice(0, 3).map((c) => c.numero).sort());
      const envoi = await mailing.programmer(tx, bo!, l, {
        type: 'DIFFUSION', codeEtat: 'DIVIDENDE_CLIENT', objet: 'Avis de dividende {Evenement}', message: 'Compte {NumeroCompte}', cible: { evenement: numero },
      });
      expect(envoi.destinataires).toBe(3);

      const envoyes: Courriel[] = [];
      const t: Transport = { mode: 'essai', redirection: null, expediteur: 'beko@essai.invalid', envoyer: async (c) => { envoyes.push(c); return 'x'; } };
      await mailing.traiterBoite(tx, t, depot);
      expect(envoyes).toHaveLength(3);
      expect(envoyes.every((c) => c.objet === `Avis de dividende ${numero}` && c.pieces.length === 1)).toBe(true);
      expect(envoyes.find((c) => c.a[0] === 'porteur1@essai.invalid')!.pieces[0]!.nom).toBe(`avis-dividende-${numero}-${comptes[0]!.numero}.pdf`);
    }));
});
