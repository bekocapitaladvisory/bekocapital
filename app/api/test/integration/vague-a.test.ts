import { afterAll, describe, expect, it } from 'vitest';
import * as agences from '../../src/administration/agences.js';
import * as alertes from '../../src/administration/alertes.js';
import * as droits from '../../src/administration/droits.js';
import * as supervision from '../../src/administration/supervision.js';
import * as admin from '../../src/administration/utilisateurs.js';
import * as validation from '../../src/administration/validation.js';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import { dateSql } from '../../src/noyau/calendrier.js';
import { prochainNumero } from '../../src/noyau/numerotation.js';
import * as seances from '../../src/tenue/seance.js';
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

const ouverte = async (tx: sql.Transaction) => {
  const r = await requete(tx).query(`SELECT id, date_seance FROM tenue.seance WHERE statut = N'OUVERTE'`);
  return r.recordset[0] ? { id: Number(r.recordset[0].id), date: dateSql(r.recordset[0].date_seance) } : null;
};

/** Saisit et valide le cours de chaque titre coté actif pour la séance. */
const coursComplets = (tx: sql.Transaction, idSeance: number) =>
  requete(tx).input('s', sql.BigInt, idSeance).query(`
    UPDATE c SET cours_cloture = CASE WHEN c.cours_cloture > 0 THEN c.cours_cloture ELSE 1 END, valide = 1
    FROM referentiel.cours_titre c JOIN referentiel.titre t ON t.id = c.id_titre
    WHERE c.id_seance = @s AND t.statut = N'ACTIF' AND t.est_cote = 1;
    INSERT INTO referentiel.cours_titre (id_titre, id_seance, cours_cloture, valide)
    SELECT t.id, @s, 1, 1 FROM referentiel.titre t
    WHERE t.statut = N'ACTIF' AND t.est_cote = 1
      AND NOT EXISTS (SELECT 1 FROM referentiel.cours_titre c WHERE c.id_titre = t.id AND c.id_seance = @s);`);

describe.skipIf(!baseDisponible)('vague A sur la base Beko', { timeout: 60_000 }, () => {
  afterAll(fermerPool);

  it('séance : clôture refusée puis autorisée, ouverture, reprise exceptionnelle', () =>
    dansTransactionAnnulee(async (tx) => {
      const auteur = { id: await utilisateurAvecRole(tx, 'BACK_OFFICE'), login: 'essai_vague_a' };
      const courante = await ouverte(tx);
      expect(courante, 'la reprise laisse une séance ouverte').not.toBeNull();
      const idCourante = courante!.id;

      // ACC-001 : la séance reprise n'a pas ses cours validés.
      const refus = await seances.cloturerSeance(tx, auteur, idCourante);
      expect(refus.autorisee).toBe(false);
      expect(refus.seance.statut).toBe('OUVERTE');
      const controles = await requete(tx).input('s', sql.BigInt, idCourante)
        .query(`SELECT code_controle, resultat FROM tenue.seance_controle WHERE id_seance = @s AND cree_par = N'essai_vague_a'`);
      expect(controles.recordset).toContainEqual({ code_controle: 'CLOTURE_SEANCE', resultat: 'NON_AUTORISEE' });

      expect(await code(seances.ouvrirSeance(tx, auteur, '2026-11-17', new Date('2026-11-17T09:00:00Z')))).toBe('SEANCE_DEJA_OUVERTE');

      await coursComplets(tx, idCourante);
      const cloture = await seances.cloturerSeance(tx, auteur, idCourante);
      expect(cloture.autorisee).toBe(true);
      expect(cloture.seance.statut).toBe('CLOTUREE');
      expect(await code(seances.cloturerSeance(tx, auteur, idCourante))).toBe('SEANCE_NON_OUVERTE');

      // RGM-015 : reprise motivée de la dernière séance seulement.
      const avant = await requete(tx).query(`SELECT TOP (1) id FROM tenue.seance WHERE id <> ${idCourante} ORDER BY date_seance DESC`);
      expect(await code(seances.rouvrirSeance(tx, auteur, Number(avant.recordset[0]!.id), 'Correction de cours'))).toBe('SEANCE_NON_DERNIERE');
      const rouverte = await seances.rouvrirSeance(tx, auteur, idCourante, 'Cours de clôture erroné');
      expect(rouverte.statut).toBe('OUVERTE');
      expect((await seances.cloturerSeance(tx, auteur, idCourante)).autorisee).toBe(true);

      const lendemain = '2026-11-17';
      expect(await code(seances.ouvrirSeance(tx, auteur, '2026-11-18', new Date(`${lendemain}T09:00:00Z`)))).toBe('DATE_SEANCE_FUTURE');
      expect(await code(seances.ouvrirSeance(tx, auteur, '2026-11-21', new Date('2026-11-26T09:00:00Z')))).toBe('JOUR_NON_OUVRE');
      expect(await code(seances.ouvrirSeance(tx, auteur, courante!.date, new Date('2026-11-26T09:00:00Z')))).toBe('DATE_SEANCE_PASSEE');
      expect(await seances.dateProposee(tx, new Date('2026-11-26T09:00:00Z'))).toBe(lendemain);

      const nouvelle = await seances.ouvrirSeance(tx, auteur, lendemain, new Date('2026-11-26T09:00:00Z'));
      expect(nouvelle).toMatchObject({ dateSeance: lendemain, statut: 'OUVERTE' });
      expect(await code(seances.rouvrirSeance(tx, auteur, idCourante, 'Deux séances ouvertes'))).toBe('SEANCE_DEJA_OUVERTE');

      // L'audit désigne la séance concernée, plus la connexion.
      const audit = await requete(tx).input('s', sql.BigInt, nouvelle.id)
        .query(`SELECT action FROM securite.evenement_audit WHERE id_seance = @s AND entite = N'tenue.seance' AND id_entite = @s`);
      expect(audit.recordset.map((a) => a.action)).toEqual(['SEANCE_OUVERTE']);
    }));

  it('numérotation : un compteur par nature et par année, créé à la première demande', () =>
    dansTransactionAnnulee(async (tx) => {
      expect(await prochainNumero(tx, 'ESSAI', 2027, 'essai_vague_a')).toBe('ESSAI-2027-000001');
      expect(await prochainNumero(tx, 'ESSAI', 2027, 'essai_vague_a')).toBe('ESSAI-2027-000002');
      expect(await prochainNumero(tx, 'ESSAI', 2028, 'essai_vague_a')).toBe('ESSAI-2028-000001');
    }));

  it('droits des rôles : refus sur son propre rôle, attribution tracée ailleurs', () =>
    dansTransactionAnnulee(async (tx) => {
      const auteur = { id: await utilisateurAvecRole(tx, 'ADMIN_SYSTEME'), login: 'essai_vague_a' };
      expect(await code(droits.modifierDroit(tx, auteur, 'ADMIN_SYSTEME', 'SEANCE.OUVRIR', true))).toBe('ACTION_SUR_SOI_MEME');
      expect(await code(droits.modifierDroit(tx, auteur, 'GERANT', 'SEANCE', true))).toBe('DROIT_INCONNU');
      expect(await code(droits.modifierDroit(tx, auteur, 'CLIENT', 'SEANCE.CONSULTER', true))).toBe('DROIT_INCONNU');

      await droits.modifierDroit(tx, auteur, 'GERANT', 'SEANCE.OUVRIR', true);
      expect((await droits.droitsProfil(tx, 'GERANT')).find((d) => d.code === 'SEANCE.OUVRIR')?.autorise).toBe(true);
      await droits.modifierDroit(tx, auteur, 'GERANT', 'SEANCE.OUVRIR', false);
      expect((await droits.droitsProfil(tx, 'GERANT')).find((d) => d.code === 'SEANCE.OUVRIR')?.autorise).toBe(false);

      const audit = await requete(tx).query(`
        SELECT action FROM securite.evenement_audit
        WHERE entite = N'securite.profil_fonctionnalite' AND detail LIKE N'%"profil":"GERANT"%' ORDER BY id`);
      expect(audit.recordset.map((a) => a.action)).toEqual(['DROIT_ACCORDE', 'DROIT_RETIRE']);
    }));

  it('utilisateurs : agence de rattachement, désactivation qui ferme les sessions, historique des modifications', () =>
    dansTransactionAnnulee(async (tx) => {
      const auteur = { id: await utilisateurAvecRole(tx, 'ADMIN_SYSTEME'), login: 'essai_vague_a' };
      const cible = Number((await requete(tx).input('a', sql.BigInt, auteur.id)
        .query(`SELECT TOP (1) id FROM securite.utilisateur WHERE actif = 1 AND id <> @a ORDER BY id`)).recordset[0]!.id);
      const depuis = Number((await requete(tx).query(`SELECT COALESCE(MAX(id), 0) AS id FROM securite.evenement_audit`)).recordset[0]!.id);

      const siege = await agences.creerAgence(tx, auteur, { code: 'ESSAI-SIEGE', libelle: 'Siège', prefixe: 'S', suffixe: null, longueur: 8, adresse: null });
      expect(await code(agences.creerAgence(tx, auteur, { ...siege, libelle: 'Doublon' }))).toBe('CODE_AGENCE_EXISTANT');
      const annexe = await agences.creerAgence(tx, auteur, { code: 'ESSAI-ANNEXE', libelle: 'Annexe', prefixe: null, suffixe: null, longueur: null, adresse: null });

      await admin.rattacherAgence(tx, auteur, cible, siege.id);
      await admin.rattacherAgence(tx, auteur, cible, annexe.id);
      const rattachement = async () => (await admin.listerUtilisateurs(tx)).find((u) => Number(u.id) === cible)?.agence;
      expect(await rattachement()).toMatchObject({ code: 'ESSAI-ANNEXE' });
      expect((await agences.listerAgences(tx)).find((a) => a.id === annexe.id)?.utilisateurs).toBe(1);

      await agences.modifierAgence(tx, auteur, siege.id, { ...siege, libelle: 'Siège social', actif: false });
      const historique = await requete(tx).input('id', sql.BigInt, siege.id).query(`
        SELECT h.colonne, h.valeur_avant, h.valeur_apres FROM securite.historique_modification h
        WHERE h.table_cible = N'referentiel.agence' AND h.id_ligne = @id ORDER BY h.colonne`);
      expect(historique.recordset).toEqual([
        { colonne: 'actif', valeur_avant: 'true', valeur_apres: 'false' },
        { colonne: 'libelle', valeur_avant: 'Siège', valeur_apres: 'Siège social' },
      ]);
      expect(await code(admin.rattacherAgence(tx, auteur, cible, siege.id))).toBe('AGENCE_INACTIVE');
      await admin.rattacherAgence(tx, auteur, cible, null);
      expect(await rattachement()).toBeNull();

      expect(await code(admin.changerActivation(tx, auteur, auteur.id, false, 'Essai sur soi'))).toBe('ACTION_SUR_SOI_MEME');
      const session = Number((await requete(tx).input('u', sql.BigInt, cible).query(`
        INSERT INTO securite.connexion (id_utilisateur, adresse_ip, resultat) OUTPUT inserted.id VALUES (@u, N'127.0.0.1', N'SUCCES')`)).recordset[0]!.id);
      await admin.changerActivation(tx, auteur, cible, false, 'Départ de la société');
      const etat = await requete(tx).input('u', sql.BigInt, cible).input('c', sql.BigInt, session).query(`
        SELECT (SELECT actif FROM securite.utilisateur WHERE id = @u) AS actif,
               (SELECT date_deconnexion FROM securite.connexion WHERE id = @c) AS fin`);
      expect(etat.recordset[0]!.actif).toBe(false);
      expect(etat.recordset[0]!.fin).not.toBeNull();
      await admin.changerActivation(tx, auteur, cible, true, 'Retour dans la société');

      const audit = await requete(tx).input('u', sql.BigInt, cible).input('depuis', sql.BigInt, depuis).query(`
        SELECT action FROM securite.evenement_audit
        WHERE entite = N'securite.utilisateur' AND id_entite = @u AND id > @depuis ORDER BY id`);
      expect(audit.recordset.map((a) => a.action)).toEqual([
        'UTILISATEUR_AGENCE', 'UTILISATEUR_AGENCE', 'UTILISATEUR_AGENCE', 'UTILISATEUR_DESACTIVE', 'UTILISATEUR_ACTIVE',
      ]);
    }));

  it('règles de validation : double validation minimum, seuils cohérents, remplacement daté', () =>
    dansTransactionAnnulee(async (tx) => {
      const auteur = { id: await utilisateurAvecRole(tx, 'ADMIN_SYSTEME'), login: 'essai_vague_a' };
      const jour = '2026-11-26';
      const regle = (montantSeuil: number, nombreNiveaux: number, dateDebut = jour, codeProfilRequis: string | null = null) =>
        validation.creerPolitique(tx, auteur, { codeTypeOperation: type, montantSeuil, nombreNiveaux, codeProfilRequis, dateDebut }, jour);
      const type = (await validation.typesOperationValidables(tx)).find((t) => t.code !== 'REGUL_MANUELLE')!.code;

      expect(await code(regle(0, 1))).toBe('NIVEAUX_HORS_LIMITES');
      expect(await code(regle(0, 2, '2026-11-25'))).toBe('DATE_DEBUT_PASSEE');
      expect(await code(validation.creerPolitique(tx, auteur, { codeTypeOperation: 'REGUL_REPRISE', montantSeuil: 0, nombreNiveaux: 2, codeProfilRequis: null, dateDebut: jour }, jour)))
        .toBe('TYPE_OPERATION_INCONNU');

      const base = await regle(0, 2);
      const haute = await regle(50_000_000, 3, jour, 'DIRECTION');
      expect(await code(regle(100_000_000, 2))).toBe('NIVEAUX_INCOHERENTS');
      expect(await code(regle(0, 2))).toBe('REGLE_EXISTANTE');

      const plusTard = await regle(50_000_000, 4, '2026-12-01', 'DIRECTION');
      expect(plusTard.remplace).toBe(haute.id);
      const enVigueur = (await validation.listerPolitiques(tx, jour, false)).filter((p) => p.typeOperation.code === type);
      expect(enVigueur.map((p) => [p.montantSeuil, p.nombreNiveaux, p.dateDebut, p.dateFin])).toEqual([
        [0, 2, jour, null],
        [50_000_000, 3, jour, '2026-11-30'],
        [50_000_000, 4, '2026-12-01', null],
      ]);
      expect(validation.niveauxApplicables(enVigueur.filter((p) => p.dateFin === null), 80_000_000)).toBe(4);
      expect(validation.niveauxApplicables(enVigueur.filter((p) => p.dateFin === null), 10_000)).toBe(2);

      // Commencée aujourd'hui : elle s'applique jusqu'à ce soir.
      expect(await validation.cloturerPolitique(tx, auteur, base.id, jour)).toEqual({ annulee: false, dateFin: jour, retablie: null });
      expect(await code(validation.cloturerPolitique(tx, auteur, base.id, jour))).toBe('REGLE_INCONNUE');
      // À venir : supprimée, et la règle qu'elle remplaçait reprend.
      expect(await validation.cloturerPolitique(tx, auteur, plusTard.id, jour)).toEqual({ annulee: true, dateFin: null, retablie: haute.id });
      const apres = (await validation.listerPolitiques(tx, jour, false)).filter((p) => p.typeOperation.code === type);
      expect(apres.map((p) => [p.id, p.dateFin])).toEqual([[base.id, jour], [haute.id, null]]);
      // En vigueur depuis avant aujourd'hui : elle s'arrête hier.
      expect(await validation.cloturerPolitique(tx, auteur, haute.id, '2026-11-28')).toMatchObject({ annulee: false, dateFin: '2026-11-27' });
      const journal = await requete(tx).query(`
        SELECT action FROM securite.evenement_audit
        WHERE entite = N'securite.politique_validation' AND id_entite IN (${base.id}, ${haute.id}, ${plusTard.id}) ORDER BY id`);
      expect(journal.recordset.map((a) => a.action)).toEqual([
        'POLITIQUE_VALIDATION_CREEE', 'POLITIQUE_VALIDATION_CREEE', 'POLITIQUE_VALIDATION_CLOSE', 'POLITIQUE_VALIDATION_CREEE',
        'POLITIQUE_VALIDATION_CLOSE', 'POLITIQUE_VALIDATION_ANNULEE', 'POLITIQUE_VALIDATION_CLOSE',
      ]);
    }));

  it('alertes et supervision : configuration client, catalogue ALR, flux et exécutions', () =>
    dansTransactionAnnulee(async (tx) => {
      const auteur = { id: await utilisateurAvecRole(tx, 'ADMIN_SYSTEME'), login: 'essai_alertes' };
      const jour = '2026-11-26';
      const configs = await alertes.listerConfigurations(tx);
      expect(configs.length).toBeGreaterThan(0);
      const cible = configs[0]!;
      await alertes.modifierConfiguration(tx, auteur, cible.id, { valeur: 5_000_000, alerteClient: cible.alerteClient, actif: true });
      const catalogue = await alertes.listerReglesCatalogue(tx, jour);
      expect(catalogue.length).toBeGreaterThan(10);
      expect(new Set(catalogue.map((r) => r.famille)).size).toBeGreaterThan(10);
      if (catalogue[0]) {
        const actifAvant = catalogue[0].actif;
        await alertes.basculerRegleCatalogue(tx, auteur, catalogue[0].id, false);
        const apres = await alertes.listerReglesCatalogue(tx, jour);
        expect(apres.find((r) => r.id === catalogue[0]!.id)?.actif).toBe(false);
        await alertes.basculerRegleCatalogue(tx, auteur, catalogue[0].id, actifAvant);
      }
      const scenarios = await alertes.listerScenariosLabFt(tx, jour);
      if (scenarios[0]) {
        await alertes.modifierScenarioLabFt(tx, auteur, scenarios[0].id, {
          montantSeuil: scenarios[0].montantSeuil,
          periodeJours: scenarios[0].periodeJours,
          nombreOperations: scenarios[0].nombreOperations,
          actif: scenarios[0].actif,
        });
      }
      expect((await supervision.listerFluxPlanifies(tx)).length).toBeGreaterThan(0);
      const idExec = await supervision.enregistrerExecution(tx, {
        codeTraitement: 'ESSAI_VAGUE_A',
        statut: 'TERMINE',
        lignesTraitees: 1,
        compteRendu: 'Test',
        creePar: auteur.login,
      });
      expect(idExec).toBeGreaterThan(0);
      expect((await supervision.listerTraitements(tx, 1)).lignes.some((t) => t.codeTraitement === 'ESSAI_VAGUE_A')).toBe(true);
    }));
});
