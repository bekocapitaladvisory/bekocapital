import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import * as etats from '../../src/tenue/etatsCompte.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import * as vir from '../../src/tenue/virementsInternes.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';

async function porteur(tx: sql.Transaction, profil: string): Promise<Auteur> {
  const login = `essai.${profil.toLowerCase()}.etat`;
  const r = await requete(tx).input('login', sql.NVarChar(128), login).input('p', sql.NVarChar(32), profil).query(`
    DELETE FROM securite.utilisateur_profil WHERE id_utilisateur IN (SELECT id FROM securite.utilisateur WHERE login = @login);
    DELETE FROM securite.utilisateur WHERE login = @login;
    DECLARE @ins TABLE (id BIGINT);
    INSERT INTO securite.utilisateur (login, nom, cree_par) OUTPUT INSERTED.id INTO @ins VALUES (@login, N'Essai', N'essai');
    INSERT INTO securite.utilisateur_profil (id_utilisateur, id_profil, date_debut, cree_par)
    SELECT i.id, p.id, CAST(GETDATE() AS DATE), N'essai' FROM @ins i CROSS JOIN securite.profil p WHERE p.code = @p;
    SELECT CAST(id AS INT) AS id FROM @ins`);
  return { id: Number(r.recordset[0]!.id), login };
}

const lecteurDe = (a: Auteur): Lecteur => ({ idUtilisateur: a.id!, voitSensibles: true });

const SANS_AVOIRS = `
  NOT EXISTS (SELECT 1 FROM tenue.compte_especes ce JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
              WHERE ce.id_compte_titre = ct.id AND (se.solde <> 0 OR se.montant_bloque <> 0))
  AND NOT EXISTS (SELECT 1 FROM tenue.position p WHERE p.id_compte_titre = ct.id AND p.quantite <> 0)
  AND NOT EXISTS (SELECT 1 FROM tenue.rapprochement_suspens rs WHERE rs.statut = N'OUVERT' AND rs.id_compte_titre = ct.id)
  AND NOT EXISTS (SELECT 1 FROM tenue.operation o WHERE o.id_compte_titre = ct.id AND o.statut IN (N'EN_ATTENTE', N'REJETEE'))`;

async function compte(tx: sql.Transaction, vide: boolean) {
  const r = await requete(tx).query(`
    SELECT TOP 1 CAST(ct.id AS INT) AS id, ct.numero
    FROM tenue.compte_titre ct
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
    JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
    JOIN referentiel.client c ON c.id = ct.id_client
    WHERE ct.statut = N'OPERATIONNEL' AND ce.statut = N'OPERATIONNEL' AND c.id_tiers IS NOT NULL
      AND ${vide ? SANS_AVOIRS : 'se.montant_disponible >= 10000'}
    ORDER BY ct.id`);
  if (!r.recordset.length) throw new Error(`Aucun compte ${vide ? 'sans avoirs' : 'approvisionné'} pour l’essai.`);
  return r.recordset[0] as { id: number; numero: string };
}

async function erreur(promesse: Promise<unknown>) {
  try {
    await promesse;
  } catch (e) {
    if (e instanceof ErreurMetier) return e.code;
    throw e;
  }
  return null;
}

async function etatDuCompte(tx: sql.Transaction, id: number) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT ct.statut, CONVERT(CHAR(10), ct.date_suspension, 23) AS suspension, CONVERT(CHAR(10), ct.date_cloture, 23) AS cloture,
           (SELECT STRING_AGG(ce.statut, N',') FROM tenue.compte_especes ce WHERE ce.id_compte_titre = ct.id) AS especes
    FROM tenue.compte_titre ct WHERE ct.id = @id`);
  return r.recordset[0] as { statut: string; suspension: string | null; cloture: string | null; especes: string };
}

describe.skipIf(!baseDisponible)('vague C — suspension, levée et clôture de compte', () => {
  afterAll(() => fermerPool());

  it('suspension validée par le middle office : le compte refuse toute opération, puis la levée le rouvre', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = await porteur(tx, 'BACK_OFFICE');
      const mo = await porteur(tx, 'MIDDLE_OFFICE');
      const l = lecteurDe(bo);
      const c = await compte(tx, false);
      const seance = (await mvt.optionsSaisie(tx)).seance!;

      const avant = await etats.situationEtat(tx, l, c.id);
      expect(avant.actions).toEqual(['SUSPENSION', 'CLOTURE']);
      expect(avant.obstaclesCloture.length).toBeGreaterThan(0);

      const d = await etats.demander(tx, bo, l, { idCompteTitre: c.id, action: 'SUSPENSION', motif: 'Réquisition judiciaire reçue ce jour' });
      expect(d.niveaux).toBe(1);
      expect(await erreur(etats.demander(tx, bo, l, { idCompteTitre: c.id, action: 'CLOTURE', motif: 'Deuxième demande en parallèle' })))
        .toBe('DEMANDE_EN_COURS');
      expect(await erreur(etats.valider(tx, bo, l, d.id))).toBe('VALIDATION_INTERDITE');
      expect((await etats.ficheDemande(tx, lecteurDe(mo), d.id)).validation.possible?.niveau).toBe(1);
      expect((await etats.valider(tx, mo, lecteurDe(mo), d.id)).statut).toBe('VALIDEE');

      const suspendu = await etatDuCompte(tx, c.id);
      expect(suspendu).toMatchObject({ statut: 'SUSPENDU', suspension: seance.dateSeance });
      const trace = await requete(tx).input('op', sql.BigInt, d.id).query(`
        SELECT statut_avant, statut_apres, motif FROM tenue.compte_changement_statut WHERE id_operation = @op`);
      expect(trace.recordset).toEqual([{ statut_avant: 'OPERATIONNEL', statut_apres: 'SUSPENDU', motif: 'Réquisition judiciaire reçue ce jour' }]);

      // RGM-026 : consultable, mais aucune nouvelle opération.
      expect((await mvt.comptesSaisissables(tx, l, c.numero)).map((x) => x.idCompteTitre)).not.toContain(c.id);
      const saisie: mvt.SaisieMouvement = {
        type: 'APL', idCompteTitre: c.id, montant: 1000, modeReglement: 'ESP', numeroCheque: null, idBanque: null,
        origineFonds: null, numeroPiece: null, libelle: 'Apport sur compte suspendu', dateValeur: seance.dateSeance,
      };
      expect(await erreur(mvt.saisirMouvement(tx, bo, l, saisie, null))).toBe('COMPTE_INDISPONIBLE');
      const autre = await requete(tx).input('id', sql.BigInt, c.id).query(`
        SELECT TOP 1 CAST(ct.id AS INT) AS id FROM tenue.compte_titre ct
        JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
        JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
        WHERE ct.statut = N'OPERATIONNEL' AND ct.id <> @id AND se.montant_disponible >= 1000`);
      expect(await erreur(vir.saisirVirement(tx, bo, l, {
        idCompteTitreEmetteur: autre.recordset[0]!.id, idSocieteEmetteur: null, libelle: 'Vers un compte suspendu',
        dateValeur: seance.dateSeance, numeroPiece: null, lignes: [{ idCompteTitre: c.id, idSociete: null, montant: 1000, frais: null }],
      }))).toBe('COMPTE_INDISPONIBLE');
      expect(await erreur(etats.demander(tx, bo, l, { idCompteTitre: c.id, action: 'SUSPENSION', motif: 'Suspension en double' })))
        .toBe('ETAT_INCOMPATIBLE');
      expect(await erreur(etats.demander(tx, bo, l, { idCompteTitre: c.id, action: 'CLOTURE', motif: 'Clôture avec avoirs' })))
        .toBe('CLOTURE_IMPOSSIBLE');

      // Levée : rejet motivé, nouvelle soumission par l'auteur, validation.
      const levee = await etats.demander(tx, bo, l, { idCompteTitre: c.id, action: 'LEVEE', motif: 'Mainlevée de la réquisition' });
      await etats.rejeter(tx, mo, lecteurDe(mo), levee.id, 'Pièce de mainlevée non jointe au dossier');
      expect(await erreur(etats.soumettre(tx, mo, lecteurDe(mo), levee.id, 'Mainlevée jointe au dossier'))).toBe('ACTION_INTERDITE');
      expect((await etats.soumettre(tx, bo, l, levee.id, 'Mainlevée jointe au dossier client')).statut).toBe('EN_ATTENTE');
      await etats.valider(tx, mo, lecteurDe(mo), levee.id);
      expect(await etatDuCompte(tx, c.id)).toMatchObject({ statut: 'OPERATIONNEL', suspension: null });
      expect((await mvt.comptesSaisissables(tx, l, c.numero)).map((x) => x.idCompteTitre)).toContain(c.id);
    }));

  it('clôture d’un compte sans avoirs : refusée tant qu’une opération est en cours, puis attestation', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = await porteur(tx, 'BACK_OFFICE');
      const mo = await porteur(tx, 'MIDDLE_OFFICE');
      const l = lecteurDe(bo);
      const c = await compte(tx, true);
      const seance = (await mvt.optionsSaisie(tx)).seance!;

      expect((await etats.situationEtat(tx, l, c.id)).obstaclesCloture).toEqual([]);
      const d = await etats.demander(tx, bo, l, { idCompteTitre: c.id, action: 'CLOTURE', motif: 'Demande écrite du client du 30/11' });

      // Un apport saisi entre la demande et sa validation bloque la clôture.
      const apport = await mvt.saisirMouvement(tx, bo, l, {
        type: 'APL', idCompteTitre: c.id, montant: 5000, modeReglement: 'ESP', numeroCheque: null, idBanque: null,
        origineFonds: null, numeroPiece: null, libelle: 'Apport tardif', dateValeur: seance.dateSeance,
      }, null);
      expect(await erreur(etats.valider(tx, mo, lecteurDe(mo), d.id))).toBe('CLOTURE_IMPOSSIBLE');
      await mvt.annulerMouvement(tx, bo, l, apport.id, 'Saisi par erreur après la demande de clôture');

      expect(await erreur(etats.attestationCloture(tx, null, l, c.id))).toBe('COMPTE_NON_CLOTURE');
      await etats.valider(tx, mo, lecteurDe(mo), d.id);
      expect(await etatDuCompte(tx, c.id)).toMatchObject({ statut: 'CLOTURE', cloture: seance.dateSeance, especes: 'CLOTURE' });
      expect((await etats.situationEtat(tx, l, c.id)).actions).toEqual([]);

      const apercu = await etats.attestationCloture(tx, null, l, c.id);
      expect(apercu).toMatchObject({
        numero: c.numero, dateCloture: seance.dateSeance, demande: d.numero, exemplaire: 1, reference: `ACL-${c.numero}-01`,
      });
      await etats.attestationCloture(tx, bo, l, c.id);
      expect((await etats.attestationCloture(tx, null, l, c.id)).duplicata).toBe(true);

      const liste = await etats.listerComptes(tx, l, { etat: 'CLOTURE', recherche: c.numero, page: 1 });
      expect(liste.lignes.map((x) => x.id)).toContain(c.id);
    }));
});
