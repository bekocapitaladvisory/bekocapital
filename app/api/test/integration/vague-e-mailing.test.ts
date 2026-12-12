import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as mailing from '../../src/reporting/mailing.js';
import { dateFr } from '../../src/reporting/pdf.js';
import type { Courriel, Transport } from '../../src/reporting/transport.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { comptesOperationnels, seance } from './fixtures-evenements.js';
import { code, porteurs } from './operations.js';
import { depotEssai } from './pieces.js';

/** Transport d'essai : garde les courriels ; `panne` fait échouer chaque envoi. */
function transportEssai() {
  const envoyes: Courriel[] = [];
  const t: Transport & { envoyes: Courriel[]; panne: boolean } = {
    mode: 'essai', redirection: null, expediteur: 'beko@essai.invalid', envoyes, panne: false,
    async envoyer(c) {
      if (t.panne) throw new Error('Serveur de messagerie injoignable');
      envoyes.push(c);
      return `essai-${envoyes.length}`;
    },
  };
  return t;
}

/** Les adresses des comptes deviennent client<i>@essai.invalid (principale) et copie<i>@essai.invalid. */
async function adressesEssai(tx: sql.Transaction, comptes: { idCompteTitre: number }[]) {
  for (const [i, c] of comptes.entries()) {
    await requete(tx).input('ct', sql.BigInt, c.idCompteTitre).input('i', sql.Int, i + 1).query(`
      DECLARE @t BIGINT = (SELECT cl.id_tiers FROM tenue.compte_titre ct JOIN referentiel.client cl ON cl.id = ct.id_client WHERE ct.id = @ct);
      UPDATE referentiel.tiers_contact SET type_contact = N'EMAIL_ESSAI' WHERE id_tiers = @t AND type_contact = N'EMAIL';
      INSERT INTO referentiel.tiers_contact (id_tiers, type_contact, valeur, rang, principal, cree_par)
      VALUES (@t, N'EMAIL', CONCAT(N'copie', @i, N'@essai.invalid'), 2, 0, N'essai'),
             (@t, N'EMAIL', CONCAT(N'client', @i, N'@essai.invalid'), 1, 1, N'essai');`);
  }
}

const statutDe = async (tx: sql.Transaction, id: number) =>
  (await requete(tx).input('id', sql.BigInt, id).query(`SELECT statut FROM reporting.mail WHERE id = @id`)).recordset[0]!.statut as string;

const depot = depotEssai();

describe.skipIf(!baseDisponible)('vague E — mailing : boîte d’envoi, diffusion, relance, annulation (EXF-270, EXF-271, RGM-076, RGM-077)', { timeout: 120_000 }, () => {
  afterAll(async () => {
    depot.vider();
    await fermerPool();
  });

  it('diffuse un relevé à deux comptes, chacun le sien, champs remplacés et pièce archivée', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = { idUtilisateur: bo!.id!, voitSensibles: true };
      const s = await seance(tx);
      const comptes = await comptesOperationnels(tx, 2);
      await adressesEssai(tx, comptes);

      const d = await mailing.resoudreDestinataires(tx, l, { comptes: [...comptes.map((c) => c.numero), 'INCONNU-999'] });
      expect(d.inconnus).toEqual(['INCONNU-999']);
      expect(d.retenus.find((x) => x.numero === comptes[0]!.numero)).toMatchObject({ email: 'client1@essai.invalid', copie: 'copie1@essai.invalid' });

      expect(await code(mailing.programmer(tx, bo!, l, {
        type: 'PUBLIC', codeEtat: 'PORTEFEUILLE_TITRE_SITUATION', objet: 'x', cible: { comptes: [comptes[0]!.numero] },
      }))).toBe('ETAT_INTERDIT');
      expect(await code(mailing.programmer(tx, bo!, l, {
        type: 'DIFFUSION', codeEtat: 'PORTEFEUILLE_TITRE_SITUATION', parametres: {}, objet: 'x', cible: { comptes: [comptes[0]!.numero] },
      }))).toBe('PARAMETRE_REQUIS');
      expect(await code(mailing.programmer(tx, bo!, l, {
        type: 'DIFFUSION', codeEtat: 'PORTEFEUILLE_TITRE_SITUATION', parametres: { Date: s.d }, objet: 'x', cible: { comptes: ['INCONNU-999'] },
      }))).toBe('COMPTE_INCONNU');
      expect(await code(mailing.programmer(tx, bo!, l, {
        type: 'PUBLIC', objet: 'x', cible: { comptes: [comptes[0]!.numero] }, dateEnvoi: '2000-01-01',
      }))).toBe('DATE_PASSEE');

      const p = await mailing.programmer(tx, bo!, l, {
        type: 'DIFFUSION', codeEtat: 'PORTEFEUILLE_TITRE_SITUATION', parametres: { Date: s.d },
        objet: 'Situation {NumeroCompte} au {Date}', message: 'Bonjour {Titulaire},<br/>votre situation est jointe.',
        cible: { comptes: comptes.map((c) => c.numero) },
      });
      expect(p.destinataires).toBe(2);
      expect(p.numero).toMatch(/^MAIL/);
      expect((await mailing.compteurs(tx)).BOITE).toBeGreaterThanOrEqual(1);
      expect((await mailing.lister(tx, { onglet: 'BOITE', recherche: p.numero, page: 1 })).lignes.map((x) => x.id)).toEqual([p.id]);

      const t = transportEssai();
      const bilans = await mailing.traiterBoite(tx, t, depot);
      expect(bilans.find((b) => b.numero === p.numero)).toMatchObject({ envoyes: 2, echecs: 0, enAttente: 0 });
      expect(await statutDe(tx, p.id)).toBe('ENVOYE');

      const premier = t.envoyes.find((c) => c.a[0] === 'client1@essai.invalid')!;
      expect(premier.cc).toEqual(['copie1@essai.invalid']);
      expect(premier.de).toBe('beko@essai.invalid');
      expect(premier.objet).toBe(`Situation ${comptes[0]!.numero} au ${dateFr(s.d)}`);
      expect(premier.texte).toContain('votre situation est jointe.');
      expect(premier.texte).not.toContain('<br/>');
      expect(premier.pieces).toHaveLength(1);
      expect(premier.pieces[0]!.contenu.subarray(0, 4).toString()).toBe('%PDF');

      const f = await mailing.fiche(tx, l, p.id);
      expect(f.destinataires.every((x) => x.statut === 'ENVOYE' && x.idEdition != null)).toBe(true);
      const editions = await requete(tx).input('m', sql.BigInt, p.id).query(`
        SELECT JSON_VALUE(e.parametres, '$.NumeroCompte') AS compte FROM reporting.mail_destinataire d
        JOIN reporting.edition e ON e.id = d.id_edition WHERE d.id_mail = @m ORDER BY compte`);
      expect(editions.recordset.map((x) => x.compte)).toEqual(comptes.map((c) => c.numero).sort());

      // Déjà servi : un nouveau passage ne renvoie rien.
      await mailing.traiterBoite(tx, t, depot);
      expect(t.envoyes).toHaveLength(2);
    }));

  it('trois échecs mènent aux non envoyés, la relance repart ; l’annulation vide la boîte', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = { idUtilisateur: bo!.id!, voitSensibles: true };
      const [c] = await comptesOperationnels(tx, 1);
      await adressesEssai(tx, [c!]);
      const t = transportEssai();
      t.panne = true;

      const p = await mailing.programmer(tx, bo!, l, { type: 'PUBLIC', objet: 'Information {Societe}', message: 'Avis', cible: { comptes: [c!.numero] } });

      // Serveur de messagerie introuvable (connexion coupée) : message lisible, aucune tentative perdue.
      const coupe: typeof t = { ...t, envoyer: async () => { throw Object.assign(new Error('getaddrinfo ENOTFOUND smtp.resend.com'), { code: 'ENOTFOUND' }); } };
      await mailing.traiterBoite(tx, coupe, depot);
      expect(await statutDe(tx, p.id)).toBe('EN_ATTENTE');
      expect((await mailing.fiche(tx, l, p.id)).destinataires[0]).toMatchObject({ statut: 'EN_ATTENTE', tentatives: 0 });
      expect((await mailing.fiche(tx, l, p.id)).destinataires[0]!.erreur).toMatch(/connexion internet/);

      for (let i = 1; i <= mailing.TENTATIVES_MAX; i++) {
        await mailing.traiterBoite(tx, t, depot);
        expect(await statutDe(tx, p.id)).toBe(i < mailing.TENTATIVES_MAX ? 'EN_ATTENTE' : 'NON_ENVOYE');
      }
      const echec = (await mailing.fiche(tx, l, p.id)).destinataires[0]!;
      expect(echec).toMatchObject({ statut: 'ECHEC', tentatives: 3, erreur: 'Serveur de messagerie injoignable' });
      expect(await code(mailing.annuler(tx, bo!, p.id, 'trop tard'))).toBe('ENVOI_NON_ANNULABLE');

      const r = await mailing.relancer(tx, bo!, p.id);
      expect(r.relances).toBe(1);
      expect(await code(mailing.relancer(tx, bo!, p.id))).toBe('ENVOI_NON_RELANCABLE');
      t.panne = false;
      await mailing.traiterBoite(tx, t, depot);
      expect(await statutDe(tx, p.id)).toBe('ENVOYE');
      expect(t.envoyes[0]!.objet).not.toContain('{Societe}');

      const plus = await mailing.programmer(tx, bo!, l, {
        type: 'PUBLIC', objet: 'Plus tard', cible: { comptes: [c!.numero] }, dateEnvoi: '2099-01-01', heureEnvoi: '08:00',
      });
      await mailing.traiterBoite(tx, t, depot);
      expect(await statutDe(tx, plus.id)).toBe('EN_ATTENTE');
      await mailing.annuler(tx, bo!, plus.id, 'Message retiré');
      expect(await statutDe(tx, plus.id)).toBe('ANNULE');
      expect((await mailing.fiche(tx, l, plus.id)).destinataires[0]!.statut).toBe('ANNULE');
      const audit = await requete(tx).input('id', sql.BigInt, plus.id).query(`
        SELECT action FROM securite.evenement_audit WHERE entite = N'reporting.mail' AND id_entite = @id ORDER BY id`);
      expect(audit.recordset.map((x) => x.action)).toEqual(['MAIL_PROGRAMME', 'MAIL_ANNULE']);
    }));

  it('une facture part en mail privé à son seul compte', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const l = { idUtilisateur: bo!.id!, voitSensibles: true };
      const s = await seance(tx);
      const [a, b] = await comptesOperationnels(tx, 2);
      await adressesEssai(tx, [a!, b!]);
      const numero = `FAC-ESSAI-MAIL-${Date.now()}`;
      await requete(tx).input('ct', sql.BigInt, a!.idCompteTitre).input('n', sql.NVarChar(64), numero).input('d', sql.Date, s.d).query(`
        INSERT INTO compta.facture (numero, type_piece, id_client, id_compte_titre, date_facture, periode_debut, periode_fin, valorisation,
                                    montant_ht, montant_tva, montant_ttc, statut, cree_par)
        SELECT @n, N'FACTURE', ct.id_client, ct.id, @d, '2026-11-01', '2026-11-30', 1000000, 1000, 193, 1193, N'VALIDEE', N'essai'
        FROM tenue.compte_titre ct WHERE ct.id = @ct;`);

      const facture = { codeEtat: 'DROIT_DE_GARDE_FACTURE_CLIENT', parametres: { Numero: numero }, objet: 'Facture {Numero}' };
      expect(await code(mailing.programmer(tx, bo!, l, { ...facture, type: 'DIFFUSION', cible: { comptes: [a!.numero] } }))).toBe('ETAT_D_UN_SEUL_COMPTE');
      expect(await code(mailing.programmer(tx, bo!, l, { ...facture, type: 'PRIVE', cible: { comptes: [a!.numero, b!.numero] } }))).toBe('UN_SEUL_COMPTE');
      expect(await code(mailing.programmer(tx, bo!, l, { ...facture, type: 'PRIVE', cible: { comptes: [b!.numero] } }))).toBe('ETAT_AUTRE_COMPTE');

      const p = await mailing.programmer(tx, bo!, l, { ...facture, type: 'PRIVE', cible: { comptes: [a!.numero] } });
      const t = transportEssai();
      await mailing.traiterBoite(tx, t, depot);
      expect(await statutDe(tx, p.id)).toBe('ENVOYE');
      expect(t.envoyes[0]).toMatchObject({ a: ['client1@essai.invalid'], objet: `Facture ${numero}` });
      expect(t.envoyes[0]!.pieces).toHaveLength(1);
    }));
});
