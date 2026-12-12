import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import * as nantissements from '../../src/marche/nantissements.js';
import * as transferts from '../../src/marche/transferts.js';
import { jourPrecedent, jourSuivant, prochainJourOuvre } from '../../src/noyau/calendrier.js';
import { balayer, compteRendu } from '../../src/tenue/alertesEcheance.js';
import { joursFeries } from '../../src/tenue/seance.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { entreeTitres, seance } from './fixtures-evenements.js';
import { compteStandard, grilleEnVigueur } from './marche.js';
import { lecteurDe, porteurs } from './operations.js';

const plus = (jour: string, n: number) => {
  let j = jour;
  for (let i = 0; i < Math.abs(n); i++) j = n > 0 ? jourSuivant(j) : jourPrecedent(j);
  return j;
};

async function titre(tx: sql.Transaction) {
  const r = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.titre WHERE statut = N'ACTIF' AND est_cote = 1 AND type_titre = N'ACT' ORDER BY code`);
  return Number(r.recordset[0]!.id);
}

async function banque(tx: sql.Transaction) {
  const r = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.societe WHERE code <> N'BEKO' AND actif = 1 ORDER BY id`);
  return Number(r.recordset[0]!.id);
}

/** Profils des personnes alertées pour cet objet. */
async function alertes(tx: sql.Transaction, code: string, objet: string, id: number) {
  const r = await requete(tx).input('code', sql.NVarChar(16), code).input('objet', sql.NVarChar(64), objet).input('id', sql.BigInt, id).query(`
    SELECT CAST(n.id_utilisateur AS INT) AS u,
           (SELECT STRING_AGG(p.code, N',') FROM securite.utilisateur_profil up JOIN securite.profil p ON p.id = up.id_profil
            WHERE up.id_utilisateur = n.id_utilisateur) AS profils
    FROM securite.notification n WHERE n.code_alerte = @code AND n.type_entite = @objet AND n.id_entite = @id AND n.nature = N'ALERTE'`);
  return r.recordset as { u: number; profils: string }[];
}

const trouve = (b: Awaited<ReturnType<typeof balayer>>, code: string, id: number) => b.levees.some((l) => l.code === code && l.id === id);

describe.skipIf(!baseDisponible)('vague D — alertes d’échéance planifiées', () => {
  afterAll(() => fermerPool());

  it('nantissement : ALR-035 dans les dix jours, ALR-036 une fois échu, chacune une seule fois, aux profils destinataires', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const c = await compteStandard(tx, 1_000_000, s.d, 0);
      const t = await titre(tx);
      await entreeTitres(tx, c.idCompteTitre, t, 100, 10_000, '2026-06-01');
      const dateFin = plus(s.d, 30);
      const n = await nantissements.saisir(tx, bo!, lecteurDe(bo!), {
        idCompteTitre: c.idCompteTitre, idCompteNantissement: null, idSocieteBeneficiaire: await banque(tx), dateFin,
        motif: 'Essai alerte d’échéance', referenceDepositaire: null, fraisDepositaire: 0,
        lignes: [{ idTitre: t, quantite: 10, cours: 10_000 }],
      });
      await nantissements.valider(tx, mo!, lecteurDe(mo!), n.id);

      expect(trouve(await balayer(tx, plus(dateFin, -11)), 'ALR-035', n.id)).toBe(false);

      const approche = await balayer(tx, plus(dateFin, -5));
      expect(trouve(approche, 'ALR-035', n.id)).toBe(true);
      const alertes035 = await alertes(tx, 'ALR-035', 'NANTISSEMENT', n.id);
      expect(alertes035.length).toBeGreaterThan(0);
      for (const a of alertes035) expect(a.profils.split(',').some((p) => p === 'BACK_OFFICE' || p === 'GERANT')).toBe(true);
      expect(compteRendu(approche)).toMatch(/ALR-035 : [1-9]/);

      const lendemain = await balayer(tx, plus(dateFin, -4));
      expect(trouve(lendemain, 'ALR-035', n.id)).toBe(false);
      expect(lendemain.dejaSignalees).toBeGreaterThan(0);

      expect(trouve(await balayer(tx, plus(dateFin, 1)), 'ALR-036', n.id)).toBe(true);
      expect(trouve(await balayer(tx, plus(dateFin, 2)), 'ALR-036', n.id)).toBe(false);
      expect((await alertes(tx, 'ALR-036', 'NANTISSEMENT', n.id)).length).toBeGreaterThan(0);
    }));

  it('transfert en attente : ALR-037 au-delà de trois jours ouvrés, une seule fois', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      await grilleEnVigueur(tx, s.d);
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const source = await compteStandard(tx, 0, s.d, 1);
      const destination = await compteStandard(tx, 0, s.d, 2);
      const t = await titre(tx);
      await entreeTitres(tx, source.idCompteTitre, t, 10, 10_000, '2026-06-01');
      const tr = await transferts.saisir(tx, bo!, lecteurDe(bo!), {
        type: 'INTERNE', libelle: 'Essai ALR-037', reference: null, idCompteSource: source.idCompteTitre,
        idCompteDestination: destination.idCompteTitre, idSocieteExterne: null,
        lignes: [{ idTitre: t, quantite: 5, cours: null, fraisSdb: 0, fraisDepositaire: 0, referenceDepositaire: null }],
      });

      const feries = new Set((await joursFeries(tx, s.d)).keys());
      let troisieme = s.d;
      for (let i = 0; i < 3; i++) troisieme = prochainJourOuvre(troisieme, feries);
      expect(trouve(await balayer(tx, troisieme), 'ALR-037', tr.id)).toBe(false);
      const quatrieme = prochainJourOuvre(troisieme, feries);
      expect(trouve(await balayer(tx, quatrieme), 'ALR-037', tr.id)).toBe(true);
      expect(trouve(await balayer(tx, prochainJourOuvre(quatrieme, feries)), 'ALR-037', tr.id)).toBe(false);
      const recus = await alertes(tx, 'ALR-037', 'TRANSFERT', tr.id);
      for (const a of recus) expect(a.profils.split(',').some((p) => p === 'BACK_OFFICE' || p === 'MIDDLE_OFFICE')).toBe(true);
    }));

  it('suspens : ALR-072 sur un écart de titres ancien, jamais sur un écart d’espèces ni sur un suspens récent', () =>
    dansTransactionAnnulee(async (tx) => {
      const s = await seance(tx);
      const c = await compteStandard(tx, 0, s.d, 0);
      const t = await titre(tx);
      const r = await requete(tx).input('ct', sql.BigInt, c.idCompteTitre).input('ce', sql.BigInt, c.idCompteEspeces).input('t', sql.BigInt, t)
        .input('ancien', sql.DateTime2, new Date(`${plus(s.d, -20)}T09:00:00Z`)).input('recent', sql.DateTime2, new Date(`${s.d}T09:00:00Z`)).query(`
          DECLARE @ids TABLE (id BIGINT, nature NVARCHAR(16));
          INSERT INTO tenue.rapprochement_suspens (origine, id_compte_titre, id_titre, ecart_quantite, cree_le, cree_par)
          OUTPUT INSERTED.id, N'TITRES_ANCIEN' INTO @ids VALUES (N'REPRISE_ATLANTIS', @ct, @t, 15, @ancien, N'essai');
          INSERT INTO tenue.rapprochement_suspens (origine, id_compte_titre, id_titre, ecart_quantite, cree_le, cree_par)
          OUTPUT INSERTED.id, N'TITRES_RECENT' INTO @ids VALUES (N'REPRISE_ATLANTIS', @ct, @t, 5, @recent, N'essai');
          INSERT INTO tenue.rapprochement_suspens (origine, id_compte_titre, id_compte_especes, ecart_montant, cree_le, cree_par)
          OUTPUT INSERTED.id, N'ESPECES' INTO @ids VALUES (N'REPRISE_ATLANTIS', @ct, @ce, 25000, @ancien, N'essai');
          SELECT CAST(id AS INT) AS id, nature FROM @ids;`);
      const id = (nature: string) => Number((r.recordset as { id: number; nature: string }[]).find((x) => x.nature === nature)!.id);

      const b = await balayer(tx, s.d);
      expect(trouve(b, 'ALR-072', id('TITRES_ANCIEN'))).toBe(true);
      expect(trouve(b, 'ALR-072', id('TITRES_RECENT'))).toBe(false);
      expect(trouve(b, 'ALR-072', id('ESPECES'))).toBe(false);
      expect(trouve(await balayer(tx, s.d), 'ALR-072', id('TITRES_ANCIEN'))).toBe(false);

      const journal = await requete(tx).input('id', sql.NVarChar(16), String(id('TITRES_ANCIEN'))).query(`
        SELECT COUNT(*) AS n FROM securite.evenement_audit WHERE action = N'ALERTE_DECLENCHEE' AND JSON_VALUE(detail, '$.alerte') = N'ALR-072'
          AND JSON_VALUE(detail, '$.objet.type') = N'SUSPENS' AND JSON_VALUE(detail, '$.objet.id') = @id`);
      expect(Number(journal.recordset[0]!.n)).toBe(1);
    }));
});
