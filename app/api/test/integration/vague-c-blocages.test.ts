import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import * as blocages from '../../src/tenue/blocages.js';
import * as mvt from '../../src/tenue/mouvementsEspeces.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';

async function porteur(tx: sql.Transaction, profil: string): Promise<Auteur> {
  const login = `essai.${profil.toLowerCase()}.blocage`;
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

async function erreur(promesse: Promise<unknown>) {
  try {
    await promesse;
  } catch (e) {
    if (e instanceof ErreurMetier) return e.code;
    throw e;
  }
  return null;
}

async function soldes(tx: sql.Transaction, idCompteTitre: number) {
  const r = await requete(tx).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT se.solde, se.montant_disponible AS disponible, se.montant_bloque AS bloque
    FROM tenue.compte_especes ce JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
    WHERE ce.id_compte_titre = @ct AND ce.code_devise = N'XAF'`);
  const x = r.recordset[0]!;
  return { solde: Number(x.solde), disponible: Number(x.disponible), bloque: Number(x.bloque) };
}

describe.skipIf(!baseDisponible)('vague C — blocages manuels', () => {
  afterAll(() => fermerPool());

  it('blocage d’espèces validé par un autre : le disponible baisse, un retrait au-delà est refusé, la mainlevée le rend', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = await porteur(tx, 'BACK_OFFICE');
      const mo = await porteur(tx, 'MIDDLE_OFFICE');
      const l = lecteurDe(bo);
      const r = await requete(tx).query(`
        SELECT TOP 1 CAST(ct.id AS INT) AS id, ct.numero
        FROM tenue.compte_titre ct
        JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
        JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
        JOIN referentiel.client c ON c.id = ct.id_client
        WHERE ct.statut = N'OPERATIONNEL' AND ce.statut = N'OPERATIONNEL' AND c.id_tiers IS NOT NULL AND se.montant_disponible >= 20000
        ORDER BY ct.id`);
      const c = r.recordset[0] as { id: number; numero: string };
      const avant = await soldes(tx, c.id);
      const seance = (await mvt.optionsSaisie(tx)).seance!;

      expect(await erreur(blocages.demander(tx, bo, l, {
        nature: 'ESPECES', idCompteTitre: c.id, montant: avant.disponible + 1, motif: 'Saisie conservatoire du tribunal',
      }))).toBe('BLOCAGE_SUPERIEUR_DISPONIBLE');

      const montant = avant.disponible - 1000;
      const d = await blocages.demander(tx, bo, l, { nature: 'ESPECES', idCompteTitre: c.id, montant, motif: 'Saisie conservatoire du tribunal' });
      expect(d.niveaux).toBe(1);
      expect(await soldes(tx, c.id)).toEqual(avant);
      expect(await erreur(blocages.valider(tx, bo, l, d.id))).toBe('VALIDATION_INTERDITE');
      expect((await blocages.valider(tx, mo, lecteurDe(mo), d.id)).statut).toBe('VALIDEE');

      const bloque = await soldes(tx, c.id);
      expect(bloque).toEqual({ solde: avant.solde, disponible: 1000, bloque: avant.bloque + montant });

      // Le retrait ne peut plus prendre que le reliquat (ALR-024).
      const retrait: mvt.SaisieMouvement = {
        type: 'RTL', idCompteTitre: c.id, montant: 1001, modeReglement: 'ESP', numeroCheque: null, idBanque: null,
        origineFonds: null, numeroPiece: null, libelle: 'Retrait au-delà du blocage', dateValeur: seance.dateSeance,
      };
      expect(await erreur(mvt.saisirMouvement(tx, bo, l, retrait, null))).toBe('PROVISION_INSUFFISANTE');

      const situation = await blocages.situationBlocages(tx, l, c.id);
      const manuel = situation.blocages.find((b) => b.idPose === d.id)!;
      expect(manuel).toMatchObject({ nature: 'ESPECES', montant, manuel: true, demande: d.numero, mainleveeEnCours: null });

      // Mainlevée : une seule à la fois, validée par un autre ; le blocage est désactivé, le disponible revient.
      const ml = await blocages.demander(tx, bo, l, { nature: 'MAINLEVEE', idPose: d.id, motif: 'Mainlevée du tribunal reçue' });
      expect(await erreur(blocages.demander(tx, bo, l, { nature: 'MAINLEVEE', idPose: d.id, motif: 'Mainlevée en double' })))
        .toBe('DEMANDE_EN_COURS');
      expect((await blocages.situationBlocages(tx, l, c.id)).blocages.find((b) => b.idPose === d.id)!.mainleveeEnCours).toBe(ml.numero);
      await blocages.valider(tx, mo, lecteurDe(mo), ml.id);
      expect(await soldes(tx, c.id)).toEqual(avant);
      expect((await blocages.ficheDemande(tx, l, d.id)).demande.leve).toBe(true);
      expect(await erreur(blocages.demander(tx, bo, l, { nature: 'MAINLEVEE', idPose: d.id, motif: 'Mainlevée déjà faite' })))
        .toBe('BLOCAGE_INACTIF');

      const audit = await requete(tx).input('op', sql.BigInt, d.id).input('ml', sql.BigInt, ml.id).query(`
        SELECT action FROM securite.evenement_audit
        WHERE (entite = N'tenue.blocage_especes' AND JSON_VALUE(detail, '$.demande') IN (SELECT numero FROM tenue.operation WHERE id IN (@op, @ml)))
        ORDER BY id`);
      expect(audit.recordset.map((x) => x.action)).toEqual(['BLOCAGE_POSE', 'BLOCAGE_LEVE']);
    }));

  it('blocage de titres : la quantité disponible baisse, sans dépasser le disponible ; rejet puis nouvelle soumission', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = await porteur(tx, 'BACK_OFFICE');
      const mo = await porteur(tx, 'MIDDLE_OFFICE');
      const l = lecteurDe(bo);
      const r = await requete(tx).query(`
        SELECT TOP 1 CAST(p.id_compte_titre AS INT) AS idCompte, CAST(p.id_titre AS INT) AS idTitre, p.quantite, p.quantite_disponible AS disponible
        FROM tenue.position p JOIN tenue.compte_titre ct ON ct.id = p.id_compte_titre
        WHERE ct.statut = N'OPERATIONNEL' AND p.quantite_disponible >= 2
        ORDER BY p.id_compte_titre, p.id_titre`);
      const p = r.recordset[0] as { idCompte: number; idTitre: number; quantite: number; disponible: number };
      const disponible = Number(p.disponible);

      expect(await erreur(blocages.demander(tx, bo, l, {
        nature: 'TITRES', idCompteTitre: p.idCompte, idTitre: p.idTitre, quantite: disponible + 1, motif: 'Opposition sur les titres',
      }))).toBe('BLOCAGE_SUPERIEUR_DISPONIBLE');

      const d = await blocages.demander(tx, bo, l, {
        nature: 'TITRES', idCompteTitre: p.idCompte, idTitre: p.idTitre, quantite: 1, motif: 'Opposition sur les titres',
      });
      await blocages.rejeter(tx, mo, lecteurDe(mo), d.id, 'Copie de l’opposition non jointe');
      expect(await erreur(blocages.soumettre(tx, mo, lecteurDe(mo), d.id, 'Opposition jointe au dossier'))).toBe('ACTION_INTERDITE');
      await blocages.soumettre(tx, bo, l, d.id, 'Opposition jointe au dossier');
      await blocages.valider(tx, mo, lecteurDe(mo), d.id);

      const apres = await requete(tx).input('ct', sql.BigInt, p.idCompte).input('t', sql.BigInt, p.idTitre).query(`
        SELECT quantite, quantite_disponible AS disponible FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @t`);
      expect(Number(apres.recordset[0]!.quantite)).toBe(Number(p.quantite));
      expect(Number(apres.recordset[0]!.disponible)).toBe(disponible - 1);
      expect((await blocages.compteurs(tx, l)).ACTIFS).toBeGreaterThan(0);
      const actifs = await blocages.listerActifs(tx, l, { page: 1, recherche: d.numero });
      expect(actifs.lignes).toEqual([expect.objectContaining({ nature: 'TITRES', quantite: 1, manuel: true, demande: d.numero })]);
    }));
});
