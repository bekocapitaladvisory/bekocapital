import { afterAll, describe, expect, it } from 'vitest';
import * as alertes from '../../src/conformite/alertes.js';
import { requete, sql } from '../../src/db.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, lecteurDe, porteurs, saisie } from './operations.js';

/** Compte en XAF d'un client non exposé et sans alerte, sans opération depuis au moins dix jours avant la séance. */
async function compteCalme(tx: sql.Transaction, sauf: number[] = []) {
  const r = await requete(tx).input('sauf', sql.NVarChar(sql.MAX), JSON.stringify(sauf)).query(`
    SELECT TOP (1) CAST(ct.id AS INT) AS idCompteTitre, CAST(ct.id_client AS INT) AS idClient
    FROM tenue.compte_titre ct
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF' AND ce.statut = N'OPERATIONNEL'
    WHERE ct.statut = N'OPERATIONNEL'
      AND ct.id_client NOT IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@sauf))
      AND NOT EXISTS (SELECT 1 FROM referentiel.client_kyc k WHERE k.id_client = ct.id_client AND (k.ppe = 1 OR k.proche_ppe = 1))
      AND NOT EXISTS (SELECT 1 FROM conformite.alerte a WHERE a.id_client = ct.id_client)
      AND NOT EXISTS (SELECT 1 FROM tenue.compte_titre c2 JOIN tenue.operation o ON o.id_compte_titre = c2.id
                      WHERE c2.id_client = ct.id_client AND o.date_operation >= '2026-11-06')
      AND EXISTS (SELECT 1 FROM tenue.mouvement_especes me WHERE me.id_compte_especes = ce.id)
      AND (SELECT COUNT(*) FROM tenue.compte_titre c3 WHERE c3.id_client = ct.id_client) = 1
    ORDER BY ct.id`);
  const c = r.recordset[0] as { idCompteTitre: number; idClient: number } | undefined;
  if (!c) throw new Error('Aucun compte calme pour l’essai.');
  return c;
}

/** Valide jusqu'au bout, chaque niveau par un porteur du rôle attendu. */
async function validerTout(tx: sql.Transaction, idOperation: number, valideurs: Map<string, Auteur>) {
  for (let i = 0; i < 5; i++) {
    const r = await requete(tx).input('op', sql.BigInt, idOperation).query(`
      SELECT TOP (1) role_validateur AS role FROM tenue.etape_validation WHERE id_operation = @op AND statut = N'EN_ATTENTE' ORDER BY niveau`);
    const role = r.recordset[0]?.role as string | undefined;
    if (!role) return;
    if (!valideurs.has(role)) valideurs.set(role, (await porteurs(tx, role, 1))[0]!);
    const v = valideurs.get(role)!;
    await mvt.validerMouvement(tx, v, lecteurDe(v), idOperation);
  }
}

async function alertesDe(tx: sql.Transaction, idClient: number) {
  const r = await requete(tx).input('c', sql.BigInt, idClient).query(`
    SELECT CAST(id AS INT) AS id, type_alerte AS type, statut, type_entite AS typeEntite, CAST(id_entite AS INT) AS idEntite,
           CAST(id_scenario_alerte AS INT) AS idScenario
    FROM conformite.alerte WHERE id_client = @c ORDER BY id`);
  return r.recordset as { id: number; type: string; statut: string; typeEntite: string; idEntite: number; idScenario: number | null }[];
}

async function notifications(tx: sql.Transaction, idAlerte: number) {
  const r = await requete(tx).input('a', sql.BigInt, idAlerte).query(`
    SELECT u.login, n.nature, n.code_alerte AS code, CAST(CASE WHEN n.traitee_le IS NULL THEN 0 ELSE 1 END AS BIT) AS traitee
    FROM securite.notification n JOIN securite.utilisateur u ON u.id = n.id_utilisateur
    WHERE n.type_entite = N'ALERTE_LABFT' AND n.id_entite = @a ORDER BY n.id`);
  return r.recordset as { login: string; nature: string; code: string | null; traitee: boolean }[];
}

const scenario = (tx: sql.Transaction, code: string, reglage: string) =>
  requete(tx).input('code', sql.NVarChar(32), code).query(`UPDATE conformite.scenario_alerte SET ${reglage} WHERE code = @code`);

/** Les scénarios de l'annexe valent depuis le 25/11/2026 ; la séance d'essai est du 16/11. */
const scenariosDesLe1erNovembre = (tx: sql.Transaction) =>
  requete(tx).query(`UPDATE conformite.scenario_alerte SET date_debut = '2026-11-01' WHERE date_debut > '2026-11-01'`);

describe.skipIf(!baseDisponible)('vague F — LAB-FT : scénarios et corbeille d’alertes (EXF-240 à EXF-242)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('les scénarios lèvent leurs alertes à la dernière validation, signalées à la seule conformité', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [conf] = await porteurs(tx, 'CONFORMITE', 1);
      const valideurs = new Map<string, Auteur>();
      await scenariosDesLe1erNovembre(tx);
      await scenario(tx, 'LABFT_REACTIVATION_DORMANT', 'actif = 0');

      // Seuil déclaratif : 5 000 000 XAF atteint.
      const a = await compteCalme(tx);
      const gros = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(a.idCompteTitre, 'APL', 5_000_000), null);
      expect(await alertesDe(tx, a.idClient)).toEqual([]);
      await validerTout(tx, gros.id, valideurs);
      const [seuil, ...autres] = await alertesDe(tx, a.idClient);
      expect(autres).toEqual([]);
      expect(seuil).toMatchObject({ type: 'MONTANT_INHABITUEL', statut: 'NOUVELLE', typeEntite: 'OPERATION', idEntite: gros.id });
      expect(seuil!.idScenario).toBeTruthy();
      const notes = await notifications(tx, seuil!.id);
      expect(notes).toContainEqual({ login: conf!.login, nature: 'ALERTE', code: 'ALR-105', traitee: false });
      expect(notes.some((n) => n.login === bo!.login || [...valideurs.values()].some((v) => v.login === n.login))).toBe(false);

      // Fractionnement : plus de trois apports sous le seuil en cinq jours, dont le cumul l'atteint ; une alerte par fenêtre.
      const b = await compteCalme(tx, [a.idClient]);
      for (let i = 1; i <= 5; i++) {
        const op = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(b.idCompteTitre, 'APL', 1_300_000), null);
        await validerTout(tx, op.id, valideurs);
        const levees = await alertesDe(tx, b.idClient);
        expect(levees.map((x) => x.type)).toEqual(i < 4 ? [] : ['FRACTIONNEMENT']);
        if (i === 4) expect(levees[0]!.idEntite).toBe(op.id);
      }

      // Compte dormant : aucun mouvement depuis plus de trois jours.
      await scenario(tx, 'LABFT_REACTIVATION_DORMANT', 'actif = 1, periode_jours = 3');
      const c = await compteCalme(tx, [a.idClient, b.idClient]);
      const reveil = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(c.idCompteTitre, 'APL', 10_000), null);
      await validerTout(tx, reveil.id, valideurs);
      expect((await alertesDe(tx, c.idClient)).map((x) => x.type)).toEqual(['COMPTE_INACTIF_REACTIVE']);

      // Client politiquement exposé : chaque opération, sans scénario (règle ALR-104).
      await scenario(tx, 'LABFT_REACTIVATION_DORMANT', 'actif = 0');
      const d = await compteCalme(tx, [a.idClient, b.idClient, c.idClient]);
      await requete(tx).input('c', sql.BigInt, d.idClient).query(`
        IF EXISTS (SELECT 1 FROM referentiel.client_kyc WHERE id_client = @c) UPDATE referentiel.client_kyc SET ppe = 1 WHERE id_client = @c
        ELSE INSERT INTO referentiel.client_kyc (id_client, ppe, cree_par) VALUES (@c, 1, N'essai')`);
      const ppe = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(d.idCompteTitre, 'APL', 10_000), null);
      await validerTout(tx, ppe.id, valideurs);
      const [alertePpe] = await alertesDe(tx, d.idClient);
      expect(alertePpe).toMatchObject({ type: 'OPERATION_CLIENT_PPE', idScenario: null });

      // Scénario désactivé : plus d'alerte.
      await scenario(tx, 'LABFT_SEUIL_DECLARATIF', 'actif = 0');
      const e = await compteCalme(tx, [a.idClient, b.idClient, c.idClient, d.idClient]);
      const sansAlerte = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(e.idCompteTitre, 'APL', 6_000_000), null);
      await validerTout(tx, sansAlerte.id, valideurs);
      expect(await alertesDe(tx, e.idClient)).toEqual([]);
    }));

  it('corbeille : affectation, analyse, décision, réouverture, dossier, classement groupé des alertes sans objet', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [c1, c2] = await porteurs(tx, 'CONFORMITE', 2);
      const valideurs = new Map<string, Auteur>();
      await scenariosDesLe1erNovembre(tx);
      await scenario(tx, 'LABFT_REACTIVATION_DORMANT', 'actif = 0');
      const compte = await compteCalme(tx);
      const op = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(compte.idCompteTitre, 'APL', 7_500_000), null);
      await validerTout(tx, op.id, valideurs);
      const [{ id }] = (await alertesDe(tx, compte.idClient)) as [{ id: number }];

      const liste = await alertes.lister(tx, lecteurDe(c1!), { page: 1, statut: 'OUVERTES', recherche: op.numero });
      expect(liste.lignes.map((x) => x.id)).toEqual([id]);
      expect(liste.lignes[0]).toMatchObject({ objet: op.numero, statut: 'NOUVELLE', reprise: false, scenario: 'LABFT_SEUIL_DECLARATIF' });
      const f0 = await alertes.fiche(tx, lecteurDe(c1!), id);
      expect(f0.operation).toMatchObject({ numero: op.numero, montant: 7_500_000, type: 'APL' });
      expect(f0.alerte).toMatchObject({ seuil: 5_000_000, statut: 'NOUVELLE' });

      expect(await code(alertes.affecter(tx, c1!, id, bo!.id!, null))).toBe('AFFECTATION_IMPOSSIBLE');
      expect(await alertes.affecter(tx, c1!, id, c2!.id!, 'Montant élevé à justifier')).toMatchObject({ statut: 'AFFECTEE' });
      expect(await notifications(tx, id)).toContainEqual({ login: c2!.login, nature: 'A_TRAITER', code: null, traitee: false });
      expect(await code(alertes.analyser(tx, c1!, id, 'Je regarde aussi ce dossier'))).toBe('ALERTE_AFFECTEE_AILLEURS');
      expect(await code(alertes.decider(tx, c1!, id, 'CLASSEMENT', 'Sans suite à mon avis'))).toBe('ALERTE_AFFECTEE_AILLEURS');
      expect(await alertes.analyser(tx, c2!, id, 'Origine des fonds : épargne, pièce justificative demandée')).toMatchObject({ statut: 'EN_ANALYSE' });
      expect(await alertes.decider(tx, c2!, id, 'CLASSEMENT', 'Justificatif reçu : vente d’un terrain')).toMatchObject({ statut: 'CLASSEE' });
      expect((await notifications(tx, id)).find((n) => n.nature === 'A_TRAITER')?.traitee).toBe(true);
      expect(await code(alertes.decider(tx, c2!, id, 'DECLARATION', 'Changement d’avis sur le dossier'))).toBe('ALERTE_CLOSE');
      expect(await code(alertes.analyser(tx, c2!, id, 'Une note de plus au dossier'))).toBe('ALERTE_CLOSE');
      expect(await alertes.rouvrir(tx, c1!, id, 'Nouvel élément : acte de vente non signé')).toMatchObject({ statut: 'EN_ANALYSE' });
      expect(await alertes.decider(tx, c1!, id, 'DECLARATION', 'Déclaration de soupçon à l’ANIF')).toMatchObject({ statut: 'DECLAREE' });

      const f = await alertes.fiche(tx, lecteurDe(c1!), id);
      expect(f.alerte).toMatchObject({ statut: 'DECLAREE', idAffecte: c1!.id });
      expect(f.alerte.clotureeLe).toBeTruthy();
      expect(f.dossier.map((x) => [x.action, x.decision, x.login])).toEqual([
        ['AFFECTATION', null, c1!.login],
        ['ANALYSE', null, c2!.login],
        ['DECISION', 'CLASSEMENT', c2!.login],
        ['REOUVERTURE', null, c1!.login],
        ['DECISION', 'DECLARATION', c1!.login],
      ]);

      // Les alertes reprises d'Atlantis dont l'objet a été annulé se classent en une fois.
      const avant = await alertes.compteurs(tx, c1!.id!);
      const { ids, tronque } = await alertes.ouvertesDuFiltre(tx, lecteurDe(c1!), { sansObjet: true, reprises: true });
      expect(tronque).toBe(false);
      expect(ids.length).toBe(avant.sansObjet);
      expect(ids.length).toBeGreaterThan(0);
      await alertes.affecter(tx, c1!, ids[0]!, c2!.id!, null);
      expect(await code(alertes.classerEnMasse(tx, c1!, ids, 'Objet annulé dans Atlantis : sans suite'))).toBe('CLASSEMENT_IMPOSSIBLE');
      const autres = ids.slice(1);
      expect(await alertes.classerEnMasse(tx, c1!, autres, 'Objet annulé dans Atlantis : sans suite')).toEqual({ classees: autres.length });
      const apres = await alertes.compteurs(tx, c1!.id!);
      expect(apres.sansObjet).toBe(1);
      expect(apres.statuts.CLASSEE).toBe(avant.statuts.CLASSEE + autres.length);
      expect(await code(alertes.classerEnMasse(tx, c1!, autres.slice(0, 1), 'Objet annulé dans Atlantis : sans suite'))).toBe('CLASSEMENT_IMPOSSIBLE');
      const dossier = await requete(tx).input('a', sql.BigInt, autres[0]).query(`
        SELECT action, decision FROM conformite.alerte_traitement WHERE id_alerte = @a ORDER BY id`);
      expect(dossier.recordset).toEqual([{ action: 'AFFECTATION', decision: null }, { action: 'DECISION', decision: 'CLASSEMENT' }]);
    }));
});
