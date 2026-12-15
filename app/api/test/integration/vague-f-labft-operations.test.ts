import { afterAll, describe, expect, it } from 'vitest';
import * as declarations from '../../src/conformite/declarations.js';
import * as inities from '../../src/conformite/inities.js';
import * as scenarios from '../../src/conformite/scenarios.js';
import * as surveillance from '../../src/conformite/surveillance.js';
import { requete, sql } from '../../src/db.js';
import { seanceOuverte } from '../../src/marche/negociation.js';
import { creerOperation } from '../../src/marche/operations.js';
import { ETATS, etatsInterdits } from '../../src/reporting/etats.js';
import type { DocumentEtat } from '../../src/reporting/pdf.js';
import { balayer } from '../../src/tenue/alertesEcheance.js';
import * as vir from '../../src/tenue/virementsInternes.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, lecteurDe, porteurs } from './operations.js';

/** Compte d'un client sans aucune mesure ni marque LAB-FT, seul compte du client ; avec au moins `minimum` XAF disponibles. */
async function compteNeutre(tx: sql.Transaction, sauf: number[] = [], minimum = 0) {
  const r = await requete(tx).input('sauf', sql.NVarChar(sql.MAX), JSON.stringify(sauf)).input('m', sql.Decimal(18, 4), minimum).query(`
    SELECT TOP (1) CAST(ct.id AS INT) AS idCompteTitre, CAST(ct.id_client AS INT) AS idClient
    FROM tenue.compte_titre ct
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF' AND ce.statut = N'OPERATIONNEL'
    JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id AND se.montant_disponible >= @m
    WHERE ct.statut = N'OPERATIONNEL' AND ISNULL(ct.compte_sensible, 0) = 0 AND ISNULL(ct.compte_personnel, 0) = 0
      AND ct.id_client NOT IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@sauf))
      AND NOT EXISTS (SELECT 1 FROM referentiel.client_kyc k WHERE k.id_client = ct.id_client AND (k.ppe = 1 OR k.proche_ppe = 1))
      AND (SELECT COUNT(*) FROM tenue.compte_titre c3 WHERE c3.id_client = ct.id_client) = 1
    ORDER BY se.montant_disponible DESC, ct.id`);
  const c = r.recordset[0] as { idCompteTitre: number; idClient: number } | undefined;
  if (!c) throw new Error('Aucun compte pour l’essai.');
  return c;
}

/** Aucun pays à risque : seules les règles visées par l'essai lèvent une alerte. */
const sansPaysARisque = (tx: sql.Transaction) => requete(tx).query(`
  UPDATE conformite.element_risque SET date_fin = '2000-01-01', date_debut = '2000-01-01' WHERE type_element = N'PAYS'`);

async function typesAlertes(tx: sql.Transaction, idClient: number) {
  const r = await requete(tx).input('c', sql.BigInt, idClient).query(`
    SELECT type_alerte AS t FROM conformite.alerte WHERE id_client = @c AND cree_le >= DATEADD(HOUR, -1, SYSUTCDATETIME()) ORDER BY id`);
  return r.recordset.map((x) => x.t as string);
}

async function achat(tx: sql.Transaction, auteur: Awaited<ReturnType<typeof porteurs>>[number], idCompteTitre: number, idTitre: number) {
  const seance = await seanceOuverte(tx);
  return creerOperation(tx, auteur, {
    type: 'ACH', prefixe: 'ESSAI', seance, dateValeur: seance.dateSeance, libelle: 'Achat d’essai', idCompteTitre, idCompteEspeces: null,
    idTitre, quantite: 10, prix: 1_000, brut: 10_000, net: 10_000,
  });
}

const textes = (d: DocumentEtat) => d.blocs.flatMap((b) =>
  b.type === 'tableau' ? b.lignes.flatMap((l) => l.cellules) : b.type === 'texte' ? [b.texte] : []);

describe.skipIf(!baseDisponible)('vague F — LAB-FT : règles client sur toute opération, initiés, ALR-114, états (Q-95)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('opération de titres : compte du personnel, compte sensible, initié du titre ; registre des initiés', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [conf] = await porteurs(tx, 'CONFORMITE', 1);
      const l = lecteurDe(conf!);
      await sansPaysARisque(tx);
      const a = await compteNeutre(tx);
      const titre = (await inities.chercherTitres(tx, undefined))[0]!;
      const ref = await surveillance.jourDeReference(tx);

      // Sans marque, l'achat ne lève rien.
      const op0 = await achat(tx, bo!, a.idCompteTitre, titre.id);
      expect(await scenarios.surveillerOperation(tx, bo!, op0.id)).toEqual([]);

      // Initié du titre, compte du personnel et sensible : trois alertes, chacune pour sa règle.
      const { id: idInitie } = await inities.inscrire(tx, conf!, l, { idClient: a.idClient, idTitre: titre.id, fonction: 'Administrateur', dateDebut: '2026-11-01', dateFin: null });
      expect(await code(inities.inscrire(tx, conf!, l, { idClient: a.idClient, idTitre: titre.id, fonction: null, dateDebut: ref, dateFin: null })))
        .toBe('DEJA_INITIE');
      expect((await inities.lister(tx, l, { enCours: true, recherche: titre.code })).map((i) => [i.id, i.enVigueur])).toContainEqual([idInitie, true]);
      await requete(tx).input('ct', sql.BigInt, a.idCompteTitre).query(`
        UPDATE tenue.compte_titre SET compte_personnel = 1, compte_sensible = 1 WHERE id = @ct`);
      const op1 = await achat(tx, bo!, a.idCompteTitre, titre.id);
      const levees = await scenarios.surveillerOperation(tx, bo!, op1.id);
      expect(levees.map((x) => x.type).sort()).toEqual([scenarios.TYPE_COMPTE_SENSIBLE, scenarios.TYPE_INITIE, scenarios.TYPE_PERSONNEL].sort());

      // Chaque alerte va à la conformité, jamais à qui a saisi l'opération.
      const notes = await requete(tx).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(levees.map((x) => x.id))).query(`
        SELECT a.type_alerte AS type, u.login FROM conformite.alerte a
        JOIN securite.notification n ON n.type_entite = N'ALERTE_LABFT' AND n.id_entite = a.id
        JOIN securite.utilisateur u ON u.id = n.id_utilisateur
        WHERE a.id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
      for (const type of [scenarios.TYPE_COMPTE_SENSIBLE, scenarios.TYPE_INITIE, scenarios.TYPE_PERSONNEL]) {
        const logins = notes.recordset.filter((x) => x.type === type).map((x) => x.login as string);
        expect(logins).toContain(conf!.login);
        expect(logins).not.toContain(bo!.login);
      }

      // Inscription terminée la veille : plus d'alerte d'initié.
      await requete(tx).input('ct', sql.BigInt, a.idCompteTitre).query(`
        UPDATE tenue.compte_titre SET compte_personnel = 0, compte_sensible = 0 WHERE id = @ct`);
      const veille = new Date(Date.parse(`${ref}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      expect(await code(inities.terminer(tx, conf!, idInitie, '2026-10-01', 'Avant le début'))).toBe('DATES_INVALIDES');
      await inities.terminer(tx, conf!, idInitie, veille, 'Fin de mandat au conseil');
      const op2 = await achat(tx, bo!, a.idCompteTitre, titre.id);
      expect(await scenarios.surveillerOperation(tx, bo!, op2.id)).toEqual([]);
      expect((await inities.lister(tx, l, { enCours: true, recherche: titre.code })).map((i) => i.id)).not.toContain(idInitie);
      expect((await inities.lister(tx, l, { enCours: false, recherche: titre.code })).map((i) => i.id)).toContain(idInitie);
    }));

  it('virement interne : le bénéficiaire sous surveillance lève son alerte, pas l’émetteur', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [mo] = await porteurs(tx, 'MIDDLE_OFFICE', 1);
      const [conf] = await porteurs(tx, 'CONFORMITE', 1);
      await sansPaysARisque(tx);
      await requete(tx).query(`UPDATE conformite.scenario_alerte SET actif = 0`);
      const emetteur = await compteNeutre(tx, [], 50_000);
      const beneficiaire = await compteNeutre(tx, [emetteur.idClient]);
      await surveillance.placerSousSurveillance(tx, conf!, lecteurDe(conf!), { idClient: beneficiaire.idClient, motif: 'Fonds reçus à suivre' });

      const opt = await vir.optionsSaisie(tx);
      const { id } = await vir.saisirVirement(tx, bo!, lecteurDe(bo!), {
        idCompteTitreEmetteur: emetteur.idCompteTitre, idSocieteEmetteur: null, libelle: 'Virement d’essai', dateValeur: opt.seance!.dateSeance,
        numeroPiece: 'LABFT-TEST', lignes: [{ idCompteTitre: beneficiaire.idCompteTitre, idSociete: null, montant: 20_000, frais: 0 }],
      });
      for (let i = 0; i < 3; i++) {
        const v = await vir.validerVirement(tx, mo!, lecteurDe(mo!), id).catch(async (e) => {
          if ((e as { code?: string }).code !== 'VALIDATION_DEJA_FAITE') throw e;
          const [autre] = await porteurs(tx, 'DIRECTION', 1);
          return vir.validerVirement(tx, autre!, lecteurDe(autre!), id);
        });
        if (v.statut === 'VALIDEE') break;
      }
      expect(await typesAlertes(tx, beneficiaire.idClient)).toEqual([scenarios.TYPE_SURVEILLANCE]);
      expect(await typesAlertes(tx, emetteur.idClient)).toEqual([]);
    }));

  it('ALR-114 : déclaration en brouillon depuis plus d’un jour ouvré, signalée une fois ; états LAB-FT réservés', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [conf] = await porteurs(tx, 'CONFORMITE', 1);
      const l = lecteurDe(conf!);
      await sansPaysARisque(tx);
      const a = await compteNeutre(tx);
      const titre = (await inities.chercherTitres(tx, undefined))[0]!;
      await requete(tx).input('ct', sql.BigInt, a.idCompteTitre).query(`UPDATE tenue.compte_titre SET compte_personnel = 1 WHERE id = @ct`);
      const op = await achat(tx, bo!, a.idCompteTitre, titre.id);
      const [alerte] = await scenarios.surveillerOperation(tx, bo!, op.id);
      const { idDeclaration, reference } = await declarations.declarer(tx, conf!, alerte!.id, 'Achats répétés du personnel avant publication');

      const aujourdhui = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Douala' }).format(new Date());
      const neuve = await balayer(tx, aujourdhui);
      expect(neuve.levees.filter((x) => x.code === 'ALR-114' && x.id === idDeclaration)).toEqual([]);
      await requete(tx).input('id', sql.BigInt, idDeclaration).query(`
        UPDATE conformite.declaration_soupcon SET cree_le = DATEADD(DAY, -10, cree_le) WHERE id = @id`);
      const ancienne = await balayer(tx, aujourdhui);
      expect(ancienne.levees.filter((x) => x.id === idDeclaration)).toMatchObject([{ code: 'ALR-114', objet: 'DECLARATION_SOUPCON', numero: reference }]);
      expect((await balayer(tx, aujourdhui)).levees.filter((x) => x.id === idDeclaration)).toEqual([]);

      // États : l'alerte, la déclaration et l'initié y figurent ; réservés au droit de la conformité.
      const periode = { DateDebut: '2026-01-01', DateFin: aujourdhui };
      expect(textes((await ETATS.LABFT_REGISTRE_ALERTES!.produire(tx, l, periode)).document)).toContain(op.numero);
      expect(textes((await ETATS.LABFT_SYNTHESE_ALERTES!.produire(tx, l, periode)).document)).toContain('TOTAL');
      expect(textes((await ETATS.LABFT_REGISTRE_DECLARATIONS!.produire(tx, l, periode)).document)).toContain(reference);
      await inities.inscrire(tx, conf!, l, { idClient: a.idClient, idTitre: titre.id, fonction: 'Directeur financier', dateDebut: '2026-11-01', dateFin: null });
      expect(textes((await ETATS.LABFT_MESURES_VIGILANCE!.produire(tx, l, {})).document)).toContain(titre.code);
      const labft = ['LABFT_REGISTRE_ALERTES', 'LABFT_SYNTHESE_ALERTES', 'LABFT_REGISTRE_DECLARATIONS', 'LABFT_MESURES_VIGILANCE'];
      expect(etatsInterdits({ idUtilisateur: bo!.id!, voitSensibles: true, fonctionnalites: [] })).toEqual(expect.arrayContaining(labft));
      expect(etatsInterdits({ idUtilisateur: conf!.id!, voitSensibles: true, fonctionnalites: ['CONFORMITE.ALERTES.CONSULTER'] }))
        .not.toEqual(expect.arrayContaining(['LABFT_REGISTRE_ALERTES']));
      const envoyables = await requete(tx).query(`
        SELECT code FROM reporting.etat WHERE code LIKE N'LABFT[_]%' AND (envoyable = 1 OR domaine <> N'LABFT')`);
      expect(envoyables.recordset).toEqual([]);
    }));
});
