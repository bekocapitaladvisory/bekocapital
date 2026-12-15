import { afterAll, describe, expect, it } from 'vitest';
import * as filtrage from '../../src/conformite/filtrage.js';
import * as listes from '../../src/conformite/listes.js';
import * as surveillance from '../../src/conformite/surveillance.js';
import { requete, sql } from '../../src/db.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { code, lecteurDe, porteurs, saisie } from './operations.js';

/** Compte en XAF d'une personne physique, sans mesure LAB-FT ni marque (sensible, personnel), seul compte du client. */
async function compteClient(tx: sql.Transaction, sauf: number[] = []) {
  const r = await requete(tx).input('sauf', sql.NVarChar(sql.MAX), JSON.stringify(sauf)).query(`
    SELECT TOP (1) CAST(ct.id AS INT) AS idCompteTitre, CAST(ct.id_client AS INT) AS idClient, CAST(cl.id_tiers AS INT) AS idTiers,
           t.code, t.nom_ou_raison_sociale AS nom
    FROM tenue.compte_titre ct
    JOIN referentiel.client cl ON cl.id = ct.id_client
    JOIN referentiel.tiers t ON t.id = cl.id_tiers AND t.type_tiers = N'PP'
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF' AND ce.statut = N'OPERATIONNEL'
    WHERE ct.statut = N'OPERATIONNEL' AND ct.id_client NOT IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@sauf))
      AND ISNULL(ct.compte_sensible, 0) = 0 AND ISNULL(ct.compte_personnel, 0) = 0
      AND NOT EXISTS (SELECT 1 FROM referentiel.client_kyc k WHERE k.id_client = ct.id_client AND (k.ppe = 1 OR k.proche_ppe = 1))
      AND (SELECT COUNT(*) FROM tenue.compte_titre c3 WHERE c3.id_client = ct.id_client) = 1
      AND LEN(t.nom_ou_raison_sociale) - LEN(REPLACE(t.nom_ou_raison_sociale, N' ', N'')) >= 1
    ORDER BY ct.id`);
  const c = r.recordset[0] as { idCompteTitre: number; idClient: number; idTiers: number; code: string; nom: string } | undefined;
  if (!c) throw new Error('Aucun compte pour l’essai.');
  return c;
}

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

/** Alertes levées pendant l'essai : celles reprises d'Atlantis sont écartées. */
async function typesAlertes(tx: sql.Transaction, idClient: number) {
  const r = await requete(tx).input('c', sql.BigInt, idClient).query(`
    SELECT type_alerte AS t FROM conformite.alerte WHERE id_client = @c AND cree_le >= DATEADD(HOUR, -1, SYSUTCDATETIME()) ORDER BY id`);
  return r.recordset.map((x) => x.t as string);
}

/** Aucun scénario : seules les alertes de la vigilance sont levées. */
const sansScenarios = (tx: sql.Transaction) => requete(tx).query(`UPDATE conformite.scenario_alerte SET actif = 0`);

const entree = (nom: string, type: 'PP' | 'PM' = 'PP'): listes.SaisieEntree => ({
  type, nom, autresNoms: null, datesNaissance: null, lieuNaissance: null, typePiece: null, numeroPiece: null, idPays: null,
  profession: 'Ministre', reference: null, dateInscription: null, commentaire: null,
});

/** Le même nom, mots inversés, sans accents et en majuscules : la façon dont une liste l'écrirait. */
const commeUneListe = (nom: string) => nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().split(' ').reverse().join(' ');

describe('vague F — LAB-FT : rapprochement des noms', () => {
  it('reconnaît un nom écrit autrement, pas un homonyme partiel', () => {
    expect(filtrage.similarite('NDONGO ASSAMBA Victor', 'Victor NDONGO-ASSAMBA')).toBe(100);
    expect(filtrage.similarite('Mohamed Ali', 'MOHAMMED ALI')).toBeGreaterThanOrEqual(filtrage.SEUIL_CORRESPONDANCE);
    expect(filtrage.similarite('Jean Paul MBARGA', 'MBARGA Jean')).toBeGreaterThanOrEqual(filtrage.SEUIL_CORRESPONDANCE);
    expect(filtrage.similarite('Paul BIYA', 'Paul MBARGA')).toBeLessThan(filtrage.SEUIL_CORRESPONDANCE);
    expect(filtrage.similarite('MBARGA', 'Jean MBARGA')).toBeLessThan(filtrage.SEUIL_CORRESPONDANCE);
    expect(filtrage.similarite('Société Générale SA', 'SOCIETE GENERALE')).toBe(100);
  });
});

describe.skipIf(!baseDisponible)('vague F — LAB-FT : surveillance, interdiction d’opérer, listes et filtrage (EXF-240, Q-92)', { timeout: 120_000 }, () => {
  afterAll(fermerPool);

  it('interdiction d’opérer : refus à la saisie et à la validation, par type ou pour tout, levée', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [conf] = await porteurs(tx, 'CONFORMITE', 1);
      const valideurs = new Map<string, Auteur>();
      await sansScenarios(tx);
      const a = await compteClient(tx);
      const l = lecteurDe(conf!);

      // Interdiction des seuls retraits.
      const { ids: [idRetraits] } = await surveillance.interdire(tx, conf!, l, { idClient: a.idClient, types: ['RTL'], motif: 'Retraits suspendus le temps de l’analyse' });
      expect(await code(mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(a.idCompteTitre, 'RTL', 1_000), null))).toBe('CLIENT_INTERDIT_D_OPERER');
      const apport = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(a.idCompteTitre, 'APL', 50_000), null);
      expect(await code(surveillance.interdire(tx, conf!, l, { idClient: a.idClient, types: ['RTL'], motif: 'Deuxième interdiction identique' })))
        .toBe('INTERDICTION_EXISTANTE');

      // Interdiction totale décidée entre la saisie et la validation : la validation est refusée.
      await surveillance.interdire(tx, conf!, l, { idClient: a.idClient, types: [], motif: 'Gel des avoirs en attente de décision' });
      expect(await code(validerTout(tx, apport.id, valideurs))).toBe('CLIENT_INTERDIT_D_OPERER');
      expect((await surveillance.listerInterdictions(tx, l, { page: 1, idClient: a.idClient })).lignes).toHaveLength(2);
      expect((await surveillance.mesuresDuClient(tx, a.idClient)).interdictions).toHaveLength(2);

      // Décidées à la séance, les interdictions levées le même jour sont retirées : l'apport se valide.
      const interdictions = (await surveillance.listerInterdictions(tx, l, { page: 1, idClient: a.idClient })).lignes as { id: number }[];
      for (const i of interdictions) {
        expect(await surveillance.lever(tx, conf!, l, 'INTERDICTION', i.id, 'Décision levée par le responsable')).toMatchObject({ retiree: true });
      }
      expect(interdictions.map((i) => i.id)).toContain(idRetraits);
      await validerTout(tx, apport.id, valideurs);
      expect((await surveillance.listerInterdictions(tx, l, { page: 1, idClient: a.idClient })).lignes).toEqual([]);

      // Une interdiction commencée avant la séance prend fin la veille, et reste dans l'historique.
      const ref = await surveillance.jourDeReference(tx);
      const { ids: [ancienne] } = await surveillance.interdire(tx, conf!, l, { idClient: a.idClient, types: [], motif: 'Interdiction déjà ancienne' });
      await requete(tx).input('id', sql.BigInt, ancienne).query(`UPDATE conformite.interdiction_operation SET date_debut = '2026-11-01' WHERE id = @id`);
      const levee = await surveillance.lever(tx, conf!, l, 'INTERDICTION', ancienne!, 'Fin de la mesure');
      expect(levee.retiree).toBe(false);
      expect(levee.dateFin! < ref).toBe(true);
      expect(await code(mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(a.idCompteTitre, 'APL', 1_000), null))).toBe('AUCUNE_ERREUR');
      expect((await surveillance.listerInterdictions(tx, l, { page: 1, idClient: a.idClient, enCours: false })).lignes).toHaveLength(1);
    }));

  it('surveillance et juridiction à risque : chaque opération validée lève son alerte', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [conf] = await porteurs(tx, 'CONFORMITE', 1);
      const valideurs = new Map<string, Auteur>();
      await sansScenarios(tx);
      const a = await compteClient(tx);
      const l = lecteurDe(conf!);

      await surveillance.placerSousSurveillance(tx, conf!, l, { idClient: a.idClient, motif: 'Opérations à suivre après signalement' });
      expect(await code(surveillance.placerSousSurveillance(tx, conf!, l, { idClient: a.idClient, motif: 'Une seconde fois' })))
        .toBe('DEJA_SOUS_SURVEILLANCE');
      const op = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(a.idCompteTitre, 'APL', 20_000), null);
      await validerTout(tx, op.id, valideurs);
      expect(await typesAlertes(tx, a.idClient)).toEqual(['OPERATION_CLIENT_SURVEILLE']);
      const notes = await requete(tx).input('c', sql.BigInt, a.idClient).query(`
        SELECT DISTINCT u.login FROM securite.notification n JOIN securite.utilisateur u ON u.id = n.id_utilisateur
        JOIN conformite.alerte a ON a.id = n.id_entite AND n.type_entite = N'ALERTE_LABFT' WHERE a.id_client = @c`);
      expect(notes.recordset.map((x) => x.login)).toContain(conf!.login);
      expect(notes.recordset.map((x) => x.login)).not.toContain(bo!.login);
      const [s] = (await surveillance.listerSurveillances(tx, l, { page: 1, idClient: a.idClient })).lignes as { id: number; alertes: number }[];
      expect(s!.alertes).toBe(1);
      expect(await surveillance.lever(tx, conf!, l, 'SURVEILLANCE', s!.id, 'Analyse terminée, rien à signaler')).toMatchObject({ retiree: true });

      // Pays de résidence inscrit parmi les juridictions à risque (ALR-111).
      const pays = await requete(tx).query(`SELECT TOP (1) CAST(id AS INT) AS id FROM referentiel.pays WHERE code_alpha2 = N'CM'`);
      const idPays = pays.recordset[0]!.id as number;
      await requete(tx).input('c', sql.BigInt, a.idClient).input('p', sql.BigInt, idPays).query(`UPDATE referentiel.client SET id_pays_residence = @p WHERE id = @c`);
      await listes.ajouterElement(tx, conf!, { type: 'PAYS', idPays, valeur: null, cause: 'Liste grise du GAFI (essai)', dateDebut: '2026-11-01', dateFin: null });
      expect(await code(listes.ajouterElement(tx, conf!, { type: 'PAYS', idPays, valeur: null, cause: 'En double', dateDebut: '2026-11-10', dateFin: null })))
        .toBe('DEJA_A_RISQUE');
      const [cm] = (await listes.listerElements(tx, true)).filter((e) => e.idPays === idPays);
      expect(cm!.clients).toBeGreaterThanOrEqual(1);
      expect((await listes.clientsDeLElement(tx, l, cm!.id)).map((c) => c.id)).toContain(a.idClient);
      const op2 = await mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(a.idCompteTitre, 'APL', 20_000), null);
      await validerTout(tx, op2.id, valideurs);
      expect(await typesAlertes(tx, a.idClient)).toEqual(['OPERATION_CLIENT_SURVEILLE', 'JURIDICTION_RISQUE']);
    }));

  it('listes et filtrage : correspondance à examiner, décisions et leurs mesures, nouvelle version, entrée en relation', () =>
    dansTransactionAnnulee(async (tx) => {
      const [bo] = await porteurs(tx, 'BACK_OFFICE', 1);
      const [conf] = await porteurs(tx, 'CONFORMITE', 1);
      const l = lecteurDe(conf!);
      const a = await compteClient(tx);
      const b = await compteClient(tx, [a.idClient]);

      // Liste de sanctions : l'inscription d'un nom proche d'un client le signale aussitôt.
      const { id: idSanctions } = await listes.creerListe(tx, conf!, { code: 'ESSAI_ONU', libelle: 'Sanctions ONU (essai)', type: 'SANCTION', source: null, dateVersion: '2026-11-01' });
      expect(await code(listes.creerListe(tx, conf!, { code: 'essai_onu', libelle: 'Doublon', type: 'SANCTION', source: null, dateVersion: '2026-11-02' })))
        .toBe('LISTE_EXISTANTE');
      const ajout = await listes.ajouterEntree(tx, conf!, idSanctions, entree(commeUneListe(a.nom)));
      expect(ajout.filtrage).toMatchObject({ signales: 1, correspondances: 1 });
      expect(await typesAlertes(tx, a.idClient)).toContain('CORRESPONDANCE_LISTE');
      expect(await code(filtrage.exigerFiltrageLeve(tx, a.idClient))).toBe('FILTRAGE_A_EXAMINER');
      expect(await code(filtrage.exigerFiltrageLeve(tx, b.idClient))).toBe('AUCUNE_ERREUR');

      // Un nouveau filtrage ne la signale pas deux fois ; il est tracé pour le client désigné.
      expect(await filtrage.filtrer(tx, conf!, { idsTiers: [a.idTiers], declencheur: 'MANUEL' })).toMatchObject({ signales: 0 });
      const [c1] = (await filtrage.listerCorrespondances(tx, l, { page: 1, decision: 'EN_ATTENTE', idClient: a.idClient })).lignes as { id: number; score: number }[];
      expect(c1!.score).toBeGreaterThanOrEqual(filtrage.SEUIL_CORRESPONDANCE);

      // Confirmée sur une liste de sanctions : interdiction totale, entrée en relation refusée.
      expect(await filtrage.decider(tx, conf!, c1!.id, 'CONFIRMEE', 'Même date et même lieu de naissance')).toMatchObject({ mesure: 'INTERDICTION' });
      expect(await code(filtrage.decider(tx, conf!, c1!.id, 'ECARTEE', 'Changement d’avis'))).toBe('DEJA_DECIDEE');
      expect(await code(mvt.saisirMouvement(tx, bo!, lecteurDe(bo!), saisie(a.idCompteTitre, 'APL', 1_000), null))).toBe('CLIENT_INTERDIT_D_OPERER');
      expect(await code(filtrage.exigerFiltrageLeve(tx, a.idClient))).toBe('CLIENT_SUR_LISTE_DE_SANCTIONS');
      expect((await filtrage.listerCorrespondances(tx, l, { page: 1, decision: 'DECIDEE', idClient: a.idClient })).lignes)
        .toMatchObject([{ id: c1!.id, decision: 'CONFIRMEE' }]);
      expect(await surveillance.mesuresDuClient(tx, a.idClient)).toMatchObject({
        surveillance: null, interdictions: [{ typeLibelle: null }], correspondancesAExaminer: 0,
      });
      expect((await surveillance.mesuresDuClient(tx, b.idClient)).correspondancesAExaminer).toBe(0);

      // Liste créée vide : le premier fichier la remplit, quelle que soit sa date, sans nouvelle version.
      const { id: idInterne } = await listes.creerListe(tx, conf!, { code: 'ESSAI_INT', libelle: 'Interne (essai)', type: 'INTERNE', source: null, dateVersion: '2026-11-10' });
      const premier = await listes.importerVersion(tx, conf!, idInterne, { dateVersion: '2026-11-05', contenu: 'type;nom\nPM;SOCIETE FICTIVE ESSAI\n', nomFichier: 'interne.csv' });
      expect(premier).toMatchObject({ id: idInterne, inscrits: 1 });
      expect((await listes.listerListes(tx)).filter((x) => x.code === 'ESSAI_INT').map((x) => [x.dateVersion, x.actif, x.inscrits]))
        .toEqual([['2026-11-05', true, 1]]);

      // Liste de PPE : écartée (homonyme), la personne n'est plus signalée, même dans la version suivante de la liste.
      const { id: idPpe } = await listes.creerListe(tx, conf!, { code: 'ESSAI_PPE', libelle: 'PPE (essai)', type: 'PPE', source: null, dateVersion: '2026-11-01' });
      await listes.ajouterEntree(tx, conf!, idPpe, entree(commeUneListe(b.nom)));
      const [c2] = (await filtrage.listerCorrespondances(tx, l, { page: 1, decision: 'EN_ATTENTE', idClient: b.idClient })).lignes as { id: number }[];
      await filtrage.decider(tx, conf!, c2!.id, 'ECARTEE', 'Homonyme : date de naissance différente');
      expect(await code(filtrage.exigerFiltrageLeve(tx, b.idClient))).toBe('AUCUNE_ERREUR');
      const csv = `type;nom;autres_noms;pays;date_inscription\nPP;${commeUneListe(b.nom)};;CM;01/11/2026\nPM;"SOCIETE ESSAI, FILIALE";ESSAI SA;;\n`;
      const version = await listes.importerVersion(tx, conf!, idPpe, { dateVersion: '2026-11-10', contenu: csv, nomFichier: 'ppe.csv' });
      expect(version).toMatchObject({ inscrits: 2, filtrage: { signales: 0 } });
      expect((await listes.listerListes(tx)).filter((x) => x.code === 'ESSAI_PPE').map((x) => [x.actif, x.inscrits])).toEqual([[true, 2], [false, 1]]);
      expect(await code(listes.importerVersion(tx, conf!, version.id, { dateVersion: '2026-11-05', contenu: csv, nomFichier: 'ppe.csv' })))
        .toBe('VERSION_ANTERIEURE');
      expect(await code(listes.importerVersion(tx, conf!, version.id, { dateVersion: '2026-11-12', contenu: 'type;nom\nXX;Quelqu’un\n', nomFichier: 'x.csv' })))
        .toBe('LIGNES_REJETEES');

      // Confirmée sur une liste de PPE : le client devient politiquement exposé.
      const c = await compteClient(tx, [a.idClient, b.idClient]);
      const { id: idInscritC } = await listes.ajouterEntree(tx, conf!, version.id, entree('NOM SANS RAPPORT AUCUN'));
      expect((await surveillance.mesuresDuClient(tx, c.idClient)).correspondancesAExaminer).toBe(0);
      // Corrigé, l'inscrit est rapproché de nouveau.
      expect((await listes.modifierEntree(tx, conf!, idInscritC, entree(commeUneListe(c.nom)))).filtrage!.signales).toBeGreaterThanOrEqual(1);
      expect((await surveillance.mesuresDuClient(tx, c.idClient)).correspondancesAExaminer).toBe(1);
      const [c3] = (await filtrage.listerCorrespondances(tx, l, { page: 1, decision: 'EN_ATTENTE', idClient: c.idClient })).lignes as { id: number }[];
      expect(await filtrage.decider(tx, conf!, c3!.id, 'CONFIRMEE', 'Ministre en fonction, confirmé')).toMatchObject({ mesure: 'PPE' });
      const kyc = await requete(tx).input('c', sql.BigInt, c.idClient).query(`SELECT ppe, fonction_ppe AS f FROM referentiel.client_kyc WHERE id_client = @c`);
      expect(kyc.recordset[0]).toMatchObject({ ppe: true, f: 'Ministre' });

      // Radié, l'inscrit n'est plus rapproché.
      const inscrits = (await listes.listerEntrees(tx, version.id, { page: 1 })).lignes as { id: number }[];
      await listes.radierEntree(tx, conf!, inscrits[0]!.id, '2026-11-15', 'Radié par l’autorité');
      expect((await listes.listerEntrees(tx, version.id, { page: 1 })).lignes).toHaveLength(inscrits.length - 1);

      // Entrée en relation : le filtrage du client est tracé, même sans correspondance.
      const d = await compteClient(tx, [a.idClient, b.idClient, c.idClient]);
      expect(await filtrage.filtrerEntreeEnRelation(tx, bo!, d.idClient)).toMatchObject({ clients: 1, signales: 0 });
      const traces = await requete(tx).input('t', sql.BigInt, d.idTiers).query(`
        SELECT declencheur, resultat, effectue_par AS par FROM conformite.filtrage WHERE id_tiers = @t AND declencheur = N'ENTREE_RELATION'`);
      expect(traces.recordset).toEqual([{ declencheur: 'ENTREE_RELATION', resultat: 'AUCUNE_CORRESPONDANCE', par: null }]);
    }));
});
