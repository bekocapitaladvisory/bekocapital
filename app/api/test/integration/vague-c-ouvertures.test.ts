import { afterAll, describe, expect, it } from 'vitest';
import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import * as ouv from '../../src/tenue/ouvertures.js';
import { baseDisponible, dansTransactionAnnulee, fermerPool } from './base.js';
import { depotEssai, joindre } from './pieces.js';

async function porteur(tx: sql.Transaction, profil: string): Promise<Auteur> {
  const login = `essai.${profil.toLowerCase()}.ouv`;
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
const ETUDIER = ['COMPTE.OUVERTURE.ETUDIER'];
const VALIDER = ['COMPTE.OUVERTURE.VALIDER'];

async function erreur(promesse: Promise<unknown>) {
  try {
    await promesse;
  } catch (e) {
    if (e instanceof ErreurMetier) return e.code;
    throw e;
  }
  return null;
}

async function references(tx: sql.Transaction) {
  const r = await requete(tx).query(`
    SELECT (SELECT CAST(id AS INT) FROM referentiel.type_client WHERE code = N'PP_NA') AS typePP,
           (SELECT CAST(id AS INT) FROM referentiel.type_client WHERE code = N'PM_NA') AS typePM,
           (SELECT CAST(id AS INT) FROM referentiel.categorie_compte WHERE code = N'CLT') AS client,
           (SELECT CAST(id AS INT) FROM referentiel.categorie_compte WHERE code = N'CN') AS nantissement,
           (SELECT CAST(id AS INT) FROM referentiel.groupe_client WHERE code = N'IND') AS groupe,
           (SELECT CAST(id AS INT) FROM referentiel.pays WHERE code_alpha2 = N'CM') AS pays,
           (SELECT TOP 1 CAST(r.id_societe AS INT) FROM referentiel.societe_role r WHERE r.role = N'BANQUE' ORDER BY r.id_societe) AS banque,
           (SELECT CAST(id AS INT) FROM tenue.seance WHERE statut = N'OUVERTE') AS seance`);
  const x = r.recordset[0] as Record<string, number | null>;
  if (!x.seance) throw new Error('Une séance ouverte est nécessaire à l’essai.');
  return x as Record<string, number>;
}

const PROFIL = {
  niveauConnaissance: 'BONNE', horizonPlacement: 'PLUS_DE_5_ANS', aversionRisque: 'MOYEN', objectifInvestissement: 'CROISSANCE',
  tranchePatrimoine: 'ENTRE_DE_2_ET_10_MILLIONS', typesPlacement: ['ACTIONS', 'OBLIGATIONS'], profilResultat: 'EQUILIBRE',
};

describe.skipIf(!baseDisponible)('vague C — ouverture de compte', () => {
  const depot = depotEssai();
  afterAll(async () => {
    depot.vider();
    await fermerPool();
  });

  it('personne physique : saisie, ajournement, étude favorable, validation à quatre yeux ; compte supplémentaire', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = await porteur(tx, 'BACK_OFFICE');
      const cnf = await porteur(tx, 'CONFORMITE');
      const mo = await porteur(tx, 'MIDDLE_OFFICE');
      const ref = await references(tx);

      const brouillon = ouv.saisieOuverture.parse({
        mode: 'PP',
        client: {
          idTypeClient: ref.typePP, physique: { civilite: 'MONSIEUR', nom: 'Essai', prenom: 'Ouverture', dateNaissance: '1985-03-12', nationalite: 'CM' },
          adresse: 'Rue de l’essai, Bonapriso', idPays: ref.pays, telephone: '+237 600 00 00 00', email: 'essai.ouverture@example.cm',
          origineFonds: 'SALAIRE', trancheRevenu: 'ENTRE_DE_5_ET_10_MILLIONS', typeProfession: 'SALARIE',
        },
        compte: { intitule: 'ESSAI OUVERTURE', typeCompte: 'INDIVIDUEL', idCategorieCompte: ref.client, idGroupeClient: ref.groupe, modeGestion: 'GESTION_LIBRE' },
        profil: PROFIL,
        bareme: { tauxCourtage: 0.4 },
        comptesBancaires: ref.banque ? [{ idBanque: ref.banque, numeroCompte: '10005 00001 12345678901 22' }] : [],
      });
      const { id, numero } = await ouv.creer(tx, bo, lecteurDe(bo), brouillon);
      expect(numero).toMatch(/^OUV-\d{4}-\d{6}$/);

      let fiche = await ouv.ficheDemande(tx, bo, lecteurDe(bo), id);
      expect(fiche.demande.statut).toBe('EN_ATTENTE');
      expect(fiche.demande.statutClient).toBe('PROSPECT');
      expect(fiche.manquants).toContain('Pièce d’identité : type, numéro et date d’expiration');
      expect(fiche.manquants).toEqual(expect.arrayContaining(['Pièce manquante : CNI', 'Pièce manquante : Signature', "Pièce manquante : Photo d'identité"]));
      expect(await erreur(ouv.envoyer(tx, bo, lecteurDe(bo), id))).toBe('DOSSIER_INCOMPLET');

      const complet = ouv.saisieOuverture.parse({
        ...brouillon,
        client: { ...brouillon.client, piece: { type: 'CNI', numero: '112233445', dateDelivrance: '2022-01-10', dateExpiration: '2032-01-09' } },
      });
      await ouv.modifier(tx, bo, lecteurDe(bo), id, complet);
      expect(await erreur(ouv.envoyer(tx, bo, lecteurDe(bo), id))).toBe('DOSSIER_INCOMPLET');
      await joindre(tx, bo, lecteurDe(bo), depot, 'DEMANDE_OUVERTURE', id, 'DOC_1', { dateFinValidite: '2032-01-09' });
      await joindre(tx, bo, lecteurDe(bo), depot, 'CLIENT', fiche.demande.idClient, 'DOC_3', { format: 'png' });
      await joindre(tx, bo, lecteurDe(bo), depot, 'CLIENT', fiche.demande.idClient, 'DOC_4', { format: 'jpg' });
      fiche = await ouv.ficheDemande(tx, bo, lecteurDe(bo), id);
      expect(fiche.manquants).toEqual([]);
      expect(fiche.saisie.client?.piece?.numero).toBe('112233445');
      expect(fiche.saisie.bareme.tauxCourtage).toBe(0.4);

      await ouv.envoyer(tx, bo, lecteurDe(bo), id);
      expect(await erreur(ouv.modifier(tx, bo, lecteurDe(bo), id, complet))).toBe('DEMANDE_NON_MODIFIABLE');
      expect(await erreur(ouv.donnerAvis(tx, bo, lecteurDe(bo), ETUDIER, id, 'FAVORABLE', null))).toBe('VALIDATION_INTERDITE');
      expect(await erreur(ouv.donnerAvis(tx, cnf, lecteurDe(cnf), ETUDIER, id, 'AJOURNE', 'court'))).toBe('MOTIF_REQUIS');
      expect(await erreur(ouv.donnerAvis(tx, cnf, lecteurDe(cnf), VALIDER, id, 'FAVORABLE', null))).toBe('ACCES_REFUSE');

      await ouv.donnerAvis(tx, cnf, lecteurDe(cnf), ETUDIER, id, 'AJOURNE', 'Justificatif de domicile à joindre au dossier.');
      expect((await ouv.ficheDemande(tx, bo, lecteurDe(bo), id)).demande.statut).toBe('AJOURNEE');
      await ouv.envoyer(tx, bo, lecteurDe(bo), id);
      await ouv.donnerAvis(tx, cnf, lecteurDe(cnf), ETUDIER, id, 'FAVORABLE', 'Dossier KYC conforme.');

      fiche = await ouv.ficheDemande(tx, cnf, lecteurDe(cnf), id);
      expect(fiche.demande.statut).toBe('ETUDIEE');
      expect(fiche.avis.map((a) => a.avis)).toEqual(['AJOURNE', 'FAVORABLE']);
      expect(fiche.refus.validation).toMatch(/étudié/);
      expect(await erreur(ouv.valider(tx, cnf, lecteurDe(cnf), id))).toBe('VALIDATION_INTERDITE');
      expect(await erreur(ouv.valider(tx, bo, lecteurDe(bo), id))).toBe('VALIDATION_INTERDITE');

      const ouvert = await ouv.valider(tx, mo, lecteurDe(mo), id);
      expect(ouvert.statut).toBe('ACCEPTEE');
      expect(ouvert.compte).toMatch(/^CCPP\d{6}$/);

      const compte = (await requete(tx).input('id', sql.BigInt, ouvert.idCompteTitre).query(`
        SELECT ct.numero, ct.statut, ct.intitule, c.statut AS statutClient,
               (SELECT COUNT(*) FROM tenue.compte_especes ce WHERE ce.id_compte_titre = ct.id AND ce.numero = ct.numero AND ce.statut = N'OPERATIONNEL') AS especes,
               (SELECT p.profil_resultat FROM tenue.compte_profil_investissement p WHERE p.id_compte_titre = ct.id) AS profil,
               (SELECT COUNT(*) FROM tenue.compte_profil_placement pl JOIN tenue.compte_profil_investissement p ON p.id = pl.id_compte_profil_investissement
                WHERE p.id_compte_titre = ct.id) AS placements,
               (SELECT COUNT(*) FROM tenue.compte_bancaire_client b WHERE b.id_compte_titre = ct.id) AS rib,
               (SELECT b.taux FROM referentiel.bareme_frais b JOIN referentiel.type_commission tc ON tc.id = b.id_type_commission
                WHERE b.niveau = N'COMPTE' AND b.id_compte_titre = ct.id AND tc.code = N'COM_COURTAGE_ACTION') AS courtage,
               (SELECT COUNT(*) FROM tenue.compte_changement_statut cs WHERE cs.id_compte_titre = ct.id AND cs.statut_apres = N'OPERATIONNEL') AS historique
        FROM tenue.compte_titre ct JOIN referentiel.client c ON c.id = ct.id_client WHERE ct.id = @id`)).recordset[0]!;
      expect(compte).toMatchObject({ numero: ouvert.compte, statut: 'OPERATIONNEL', intitule: 'ESSAI OUVERTURE', statutClient: 'ACTIF', especes: 1, profil: 'EQUILIBRE', placements: 2, historique: 1 });
      expect(compte.rib).toBe(ref.banque ? 1 : 0);
      expect(Number(compte.courtage)).toBe(0.4);
      expect((await ouv.listerDemandes(tx, lecteurDe(bo), { onglet: 'ACCEPTEE', recherche: numero, page: 1 })).lignes[0]).toMatchObject({ compte: ouvert.compte });

      // Compte supplémentaire pour le même client, désormais actif : compte de nantissement du personnel (RGM-023, RGM-024).
      const fiche1 = await ouv.ficheDemande(tx, bo, lecteurDe(bo), id);
      const second = ouv.saisieOuverture.parse({
        mode: 'EXISTANT', idClient: fiche1.demande.idClient,
        compte: { intitule: 'ESSAI NANTISSEMENT', typeCompte: 'INDIVIDUEL', idCategorieCompte: ref.nantissement, idGroupeClient: ref.groupe,
                  modeGestion: 'GESTION_SOUS_MANDAT', comptePersonnel: true },
        profil: PROFIL,
        bareme: { tauxDroitGarde: 0.2 },
      });
      const d2 = await ouv.creer(tx, bo, lecteurDe(bo), second);
      expect((await ouv.ficheDemande(tx, bo, lecteurDe(bo), d2.id)).manquants).toEqual(['N° de convention de mandat (gestion sous mandat)']);
      expect(await erreur(ouv.modifier(tx, bo, lecteurDe(bo), d2.id, { ...second, idClient: fiche1.demande.idClient + 1 }))).toBe('CLIENT_FIXE');
      await ouv.modifier(tx, bo, lecteurDe(bo), d2.id, { ...second, compte: { ...second.compte, numeroConvention: 'GSM-2026-001' } });
      const lot = await ouv.envoyerTout(tx, bo, lecteurDe(bo));
      expect(lot.envoyees).toContain(d2.numero);
      await ouv.donnerAvis(tx, cnf, lecteurDe(cnf), ETUDIER, d2.id, 'FAVORABLE', null);
      const ouvert2 = await ouv.valider(tx, mo, lecteurDe(mo), d2.id);
      expect(ouvert2.compte).toMatch(/^NAPP\d{6}$/);
      expect(Number(ouvert2.compte.slice(4))).toBe(Number(ouvert.compte.slice(4)) + 1);
      const garde = (await requete(tx).input('id', sql.BigInt, ouvert2.idCompteTitre).query(`
        SELECT b.taux FROM referentiel.bareme_frais b JOIN referentiel.type_commission tc ON tc.id = b.id_type_commission
        WHERE b.niveau = N'COMPTE' AND b.id_compte_titre = @id AND tc.code = N'COM_CONSERVATION'`)).recordset[0]!;
      expect(Number(garde.taux)).toBe(0);
    }));

  it('client repris sans origine des fonds : elle se saisit sur la demande et passe au compte', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = await porteur(tx, 'BACK_OFFICE');
      const ref = await references(tx);
      const r = await requete(tx).query(`
        SELECT TOP 1 CAST(c.id AS INT) AS id, t.type_tiers AS typePersonne FROM referentiel.client c JOIN referentiel.tiers t ON t.id = c.id_tiers
        WHERE c.statut = N'ACTIF' AND NOT EXISTS (SELECT 1 FROM referentiel.client_situation_financiere sf WHERE sf.id_client = c.id AND sf.origine_fonds IS NOT NULL)
        ORDER BY c.id`);
      const client = r.recordset[0] as { id: number; typePersonne: 'PP' | 'PM' } | undefined;
      if (!client) return;
      const saisie = ouv.saisieOuverture.parse({
        mode: 'EXISTANT', idClient: client.id,
        compte: { intitule: 'ESSAI ORIGINE', typeCompte: client.typePersonne === 'PM' ? 'PERSONNE_MORALE' : 'INDIVIDUEL', idCategorieCompte: ref.client,
                  idGroupeClient: ref.groupe, modeGestion: 'GESTION_LIBRE' },
        profil: PROFIL,
      });
      const { id } = await ouv.creer(tx, bo, lecteurDe(bo), saisie);
      expect((await ouv.ficheDemande(tx, bo, lecteurDe(bo), id)).manquants).toContain('Origine des fonds');
      expect(await erreur(ouv.modifier(tx, bo, lecteurDe(bo), id, { ...saisie, compte: { ...saisie.compte, origineFonds: 'INCONNUE' } })))
        .toBe('VALEUR_INCONNUE');
      await ouv.modifier(tx, bo, lecteurDe(bo), id, { ...saisie, compte: { ...saisie.compte, origineFonds: 'EPARGNE' } });
      const fiche = await ouv.ficheDemande(tx, bo, lecteurDe(bo), id);
      expect(fiche.manquants).not.toContain('Origine des fonds');
      expect(fiche.saisie.compte.origineFonds).toBe('EPARGNE');
    }));

  it('personne morale : type de compte contrôlé, rejet motivé définitif, annulation', () =>
    dansTransactionAnnulee(async (tx) => {
      const bo = await porteur(tx, 'BACK_OFFICE');
      const cnf = await porteur(tx, 'CONFORMITE');
      const ref = await references(tx);

      const saisie = ouv.saisieOuverture.parse({
        mode: 'PM',
        client: {
          idTypeClient: ref.typePM, morale: { raisonSociale: 'Essai Industries', formeJuridique: 'SA', rccm: 'RC/DLA/2020/B/0001' },
          adresse: 'Zone industrielle de Bassa', idPays: ref.pays, email: 'contact@essai-industries.cm', origineFonds: 'AUTRES',
        },
        compte: { intitule: 'ESSAI INDUSTRIES SA', typeCompte: 'INDIVIDUEL', idCategorieCompte: ref.client, idGroupeClient: ref.groupe, modeGestion: 'GESTION_LIBRE' },
        profil: PROFIL,
      });
      expect(await erreur(ouv.creer(tx, bo, lecteurDe(bo), { ...saisie, client: { ...saisie.client!, idTypeClient: ref.typePP } })))
        .toBe('TYPE_CLIENT_INCOMPATIBLE');
      const { id } = await ouv.creer(tx, bo, lecteurDe(bo), saisie);
      expect((await ouv.ficheDemande(tx, bo, lecteurDe(bo), id)).manquants)
        .toEqual(['Type de compte : « Titre Personne Morale » pour une personne morale', "Pièce manquante : Photo d'identité", 'Pièce manquante : Signature']);
      const pm = (await ouv.ficheDemande(tx, bo, lecteurDe(bo), id)).demande.idClient;
      await joindre(tx, bo, lecteurDe(bo), depot, 'CLIENT', pm, 'DOC_3');
      await joindre(tx, bo, lecteurDe(bo), depot, 'TIERS', (await requete(tx).input('c', sql.BigInt, pm).query(`SELECT CAST(id_tiers AS INT) AS t FROM referentiel.client WHERE id = @c`)).recordset[0]!.t, 'DOC_4');
      await ouv.modifier(tx, bo, lecteurDe(bo), id, { ...saisie, compte: { ...saisie.compte, typeCompte: 'PERSONNE_MORALE' } });
      await ouv.envoyer(tx, bo, lecteurDe(bo), id);
      await ouv.donnerAvis(tx, cnf, lecteurDe(cnf), ETUDIER, id, 'DEFAVORABLE', 'Bénéficiaires effectifs non identifiés.');
      const fiche = await ouv.ficheDemande(tx, bo, lecteurDe(bo), id);
      expect(fiche.demande.statut).toBe('REJETEE');
      expect(await erreur(ouv.envoyer(tx, bo, lecteurDe(bo), id))).toBe('DEMANDE_NON_MODIFIABLE');
      expect(await erreur(ouv.annuler(tx, bo, lecteurDe(bo), id))).toBe('ANNULATION_INTERDITE');

      const autre = await ouv.creer(tx, bo, lecteurDe(bo), saisie);
      await ouv.annuler(tx, bo, lecteurDe(bo), autre.id);
      const c = await ouv.compteurs(tx, lecteurDe(bo));
      expect(c.REJETEE).toBeGreaterThanOrEqual(1);
      expect(c.ANNULEE).toBeGreaterThanOrEqual(1);
    }));
});
