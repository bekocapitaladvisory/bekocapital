import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe } from '../noyau/calendrier.js';
import { clore } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer, historiser } from '../securite/depot.js';
import {
  annoncerEtape, annoncerIssue, controlerValideur, etapesAffichees, lireEtapes, poserEtapes, rolesDuCircuit,
} from './circuit.js';

/**
 * État du compte (EXF-138, RGM-026, RGM-027, RGM-130) : suspendre, lever la suspension, clôturer. Chaque changement
 * est une demande motivée (opération de la famille ETAT_COMPTE, sans montant) qui suit le circuit de validation ;
 * à la dernière validation, le compte change d'état et le changement est inscrit dans tenue.compte_changement_statut.
 * Un compte suspendu ou clôturé reste consultable et refuse toute nouvelle opération (contrôle des saisies).
 */

export const ACTIONS = ['SUSPENSION', 'LEVEE', 'CLOTURE'] as const;
export type Action = (typeof ACTIONS)[number];

const REGLES: Record<Action, { type: string; depuis: string[]; vers: string; libelle: string }> = {
  SUSPENSION: { type: 'CPT_SUSPENSION', depuis: ['OPERATIONNEL'], vers: 'SUSPENDU', libelle: 'suspension' },
  LEVEE: { type: 'CPT_LEVEE_SUSPENSION', depuis: ['SUSPENDU'], vers: 'OPERATIONNEL', libelle: 'levée de suspension' },
  CLOTURE: { type: 'CPT_CLOTURE', depuis: ['OPERATIONNEL', 'SUSPENDU'], vers: 'CLOTURE', libelle: 'clôture' },
};
const actionDuType = (type: string) => ACTIONS.find((a) => REGLES[a].type === type)!;

export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];
export const ETATS_LISTES = ['SUSPENDU', 'CLOTURE'] as const;
export type EtatListe = (typeof ETATS_LISTES)[number];

const PREFIXE_NUMERO = 'MVT';
const FAMILLE = 'ETAT_COMPTE';
const ATTESTATION_EDITEE = 'ATTESTATION_CLOTURE_EDITEE';
const EN_COURS = `N'EN_ATTENTE', N'REJETEE'`;

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

async function seanceOuverte(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const s = r.recordset[0] as { id: number; dateSeance: string } | undefined;
  if (!s) {
    throw refusAlerte('ALR-007', new ErreurMetier(409, 'SEANCE_FERMEE',
      'Aucune séance n’est ouverte : aucun changement d’état ne peut être demandé ni validé (RGM-015).'));
  }
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Situation d'un compte : état, avoirs, demande en cours, actions possibles

interface Avoirs {
  solde: number;
  disponible: number;
  bloque: number;
  especesNonSoldees: number;
  lignesTitres: number;
  operationsEnCours: number;
  suspensOuverts: number;
}

async function lireAvoirs(ex: Executant, idCompteTitre: number, exclure: number | null): Promise<Avoirs> {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).input('exclure', sql.BigInt, exclure).query(`
    SELECT ISNULL((SELECT SUM(se.solde) FROM tenue.compte_especes ce
                   JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id WHERE ce.id_compte_titre = @ct), 0) AS solde,
           ISNULL((SELECT SUM(se.montant_disponible) FROM tenue.compte_especes ce
                   JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id WHERE ce.id_compte_titre = @ct), 0) AS disponible,
           ISNULL((SELECT SUM(se.montant_bloque) FROM tenue.compte_especes ce
                   JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id WHERE ce.id_compte_titre = @ct), 0) AS bloque,
           (SELECT COUNT(*) FROM tenue.compte_especes ce JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
            WHERE ce.id_compte_titre = @ct AND (se.solde <> 0 OR se.montant_bloque <> 0)) AS especesNonSoldees,
           (SELECT COUNT(*) FROM tenue.position p WHERE p.id_compte_titre = @ct AND p.quantite <> 0) AS lignesTitres,
           (SELECT COUNT(*) FROM tenue.operation o
            JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
            WHERE o.statut IN (${EN_COURS}) AND ty.famille <> N'${FAMILLE}' AND (@exclure IS NULL OR o.id <> @exclure)
              AND (o.id_compte_titre = @ct
                   OR o.id_compte_especes IN (SELECT id FROM tenue.compte_especes WHERE id_compte_titre = @ct)
                   OR o.id IN (SELECT v.id_operation FROM tenue.virement_interne v
                               JOIN tenue.virement_interne_ligne l ON l.id_virement_interne = v.id
                               JOIN tenue.compte_especes ce ON ce.id = l.id_compte_especes_beneficiaire
                               WHERE ce.id_compte_titre = @ct))) AS operationsEnCours,
           (SELECT COUNT(*) FROM tenue.rapprochement_suspens rs
            WHERE rs.statut = N'OUVERT' AND (rs.id_compte_titre = @ct
                  OR rs.id_compte_especes IN (SELECT id FROM tenue.compte_especes WHERE id_compte_titre = @ct))) AS suspensOuverts`);
  const x = r.recordset[0]!;
  return {
    solde: Number(x.solde),
    disponible: Number(x.disponible),
    bloque: Number(x.bloque),
    especesNonSoldees: Number(x.especesNonSoldees),
    lignesTitres: Number(x.lignesTitres),
    operationsEnCours: Number(x.operationsEnCours),
    suspensOuverts: Number(x.suspensOuverts),
  };
}

/** Ce qui empêche la clôture (RGM-027) : avoirs non nuls, opérations en cours, suspens ouverts. Vide : clôture possible. */
function obstaclesCloture(a: Avoirs): string[] {
  const o: string[] = [];
  if (a.especesNonSoldees > 0) {
    o.push(`Le solde espèces n’est pas nul (${a.solde.toLocaleString('fr-FR')} FCFA${a.bloque ? `, dont ${a.bloque.toLocaleString('fr-FR')} réservés` : ''}) : prélevez les frais et restituez le solde au client d’abord.`);
  }
  if (a.lignesTitres > 0) o.push(`${a.lignesTitres} ligne${a.lignesTitres > 1 ? 's' : ''} de titres non soldée${a.lignesTitres > 1 ? 's' : ''} : les titres doivent être cédés ou transférés.`);
  if (a.operationsEnCours > 0) {
    o.push(`${a.operationsEnCours} opération${a.operationsEnCours > 1 ? 's' : ''} en attente ou rejetée${a.operationsEnCours > 1 ? 's' : ''} sur le compte : à valider ou à annuler.`);
  }
  if (a.suspensOuverts > 0) o.push(`${a.suspensOuverts} suspens de rapprochement ouvert${a.suspensOuverts > 1 ? 's' : ''} : à lever avant de clôturer.`);
  return o;
}

interface CompteEtat {
  id: number; numero: string; intitule: string | null; statut: string; client: string | null; numeroClient: string | null;
  dateOuverture: string | null; dateSuspension: string | null; dateCloture: string | null;
}

async function lireCompte(ex: Executant, l: Lecteur, id: number, verrou = false): Promise<CompteEtat> {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(ct.id AS INT) AS id, ct.numero, ct.intitule, ct.statut, t.nom_ou_raison_sociale AS client, c.numero_client AS numeroClient,
           ${jour('ct.date_ouverture', 'dateOuverture')}, ${jour('ct.date_suspension', 'dateSuspension')}, ${jour('ct.date_cloture', 'dateCloture')}
    FROM tenue.compte_titre ct ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE ct.id = @id AND ${compteVisible('ct')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'COMPTE_INCONNU', 'Compte introuvable.');
  return r.recordset[0] as CompteEtat;
}

async function demandeEnCours(ex: Executant, idCompteTitre: number) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT TOP 1 CAST(o.id AS INT) AS id, o.numero, o.statut, ty.code AS type
    FROM tenue.operation o JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    WHERE o.id_compte_titre = @ct AND ty.famille = N'${FAMILLE}' AND o.statut IN (${EN_COURS})
    ORDER BY o.id DESC`);
  const d = r.recordset[0] as { id: number; numero: string; statut: string; type: string } | undefined;
  return d ? { id: d.id, numero: d.numero, statut: d.statut, action: actionDuType(d.type) } : null;
}

/** État du compte, avoirs, demande en cours et actions possibles : pour la fiche du compte et la saisie d'une demande. */
export async function situationEtat(ex: Executant, l: Lecteur, idCompteTitre: number) {
  const compte = await lireCompte(ex, l, idCompteTitre);
  const avoirs = await lireAvoirs(ex, idCompteTitre, null);
  const demande = await demandeEnCours(ex, idCompteTitre);
  return {
    compte,
    avoirs,
    demande,
    actions: demande ? [] : ACTIONS.filter((a) => REGLES[a].depuis.includes(compte.statut)),
    obstaclesCloture: obstaclesCloture(avoirs),
  };
}

/** Comptes visibles qui ne sont pas clôturés, pour choisir celui d'une demande. */
export async function comptesCandidats(ex: Executant, l: Lecteur, recherche?: string) {
  const r = await avecLecteur(requete(ex), l).input('motif', sql.NVarChar(200), contient(recherche)).query(`
    SELECT TOP 20 CAST(ct.id AS INT) AS id, ct.numero, ct.intitule, ct.statut, t.nom_ou_raison_sociale AS client
    FROM tenue.compte_titre ct
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE ${compteVisible('ct')} AND ct.statut IN (N'OPERATIONNEL', N'SUSPENDU')
      AND (@motif IS NULL OR ct.numero LIKE @motif ESCAPE N'\\' OR ct.ancien_numero LIKE @motif ESCAPE N'\\'
           OR ct.intitule LIKE @motif ESCAPE N'\\' OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\')
    ORDER BY ct.numero`);
  return r.recordset as { id: number; numero: string; intitule: string | null; statut: string; client: string | null }[];
}

// ---------------------------------------------------------------------------------------------------------------
// Listes

const LISTE = `
  SELECT CAST(o.id AS INT) AS id, o.numero, o.statut, ty.code AS type, ty.libelle AS typeLibelle,
         ${jour('o.date_operation', 'dateOperation')}, o.libelle AS motif, o.cree_par AS saisiPar,
         CONVERT(CHAR(19), o.cree_le, 126) AS saisiLe,
         CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, ct.intitule, ct.statut AS statutCompte,
         t.nom_ou_raison_sociale AS client,
         (SELECT TOP 1 e.role_validateur FROM tenue.etape_validation e
          WHERE e.id_operation = o.id AND e.statut = N'EN_ATTENTE' ORDER BY e.niveau) AS roleAttendu
  FROM tenue.operation o
  JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.famille = N'${FAMILLE}'
  JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers`;

const versDemande = (x: Record<string, unknown>) => ({ ...x, action: actionDuType(x.type as string) });

export async function listerDemandes(ex: Executant, l: Lecteur, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l)
    .input('onglet', sql.NVarChar(32), f.onglet)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
      WHERE ${compteVisible('ct')} AND o.statut = @onglet
        AND (@motif IS NULL OR o.numero LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\'
             OR ct.intitule LIKE @motif ESCAPE N'\\' OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\')
      ORDER BY o.date_operation DESC, o.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versDemande));
}

export async function compteurs(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT o.statut AS cle, COUNT(*) AS n
    FROM tenue.operation o
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.famille = N'${FAMILLE}'
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    WHERE ${compteVisible('ct')}
    GROUP BY o.statut
    UNION ALL
    SELECT ct.statut, COUNT(*) FROM tenue.compte_titre ct
    WHERE ${compteVisible('ct')} AND ct.statut IN (N'SUSPENDU', N'CLOTURE')
    GROUP BY ct.statut`);
  const n = (cle: string) => r.recordset.filter((x) => x.cle === cle).reduce((s, x) => s + Number(x.n), 0);
  return {
    ...Object.fromEntries(ONGLETS.map((o) => [o, n(o)])),
    SUSPENDU: n('SUSPENDU'),
    CLOTURE: n('CLOTURE'),
  } as Record<Onglet | EtatListe, number>;
}

/**
 * Taux d'une commission pour le compte à une date : barème du compte, sinon de son groupe, sinon standard (RGM-082).
 * Le courtage affiché est celui des actions, comme la colonne unique d'Atlantis.
 */
const tauxBareme = (code: string, alias: string) => `(
  SELECT TOP (1) b.taux FROM referentiel.bareme_frais b
  JOIN referentiel.type_commission tc ON tc.id = b.id_type_commission AND tc.code = N'${code}'
  WHERE b.statut = N'ACTIF' AND b.date_debut <= @jour AND (b.date_fin IS NULL OR b.date_fin >= @jour)
    AND ((b.niveau = N'COMPTE' AND b.id_compte_titre = ct.id)
         OR (b.niveau = N'GROUPE' AND b.id_groupe_client = ct.id_groupe_client)
         OR b.niveau = N'STANDARD')
  ORDER BY CASE b.niveau WHEN N'COMPTE' THEN 0 WHEN N'GROUPE' THEN 1 ELSE 2 END, b.montant_min) AS ${alias}`;

/** Comptes suspendus ou clôturés, avec les colonnes de l'écran Suspension de compte (EXF-138). */
export async function listerComptes(ex: Executant, l: Lecteur, f: { etat: EtatListe; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l)
    .input('etat', sql.NVarChar(32), f.etat)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      DECLARE @jour DATE = COALESCE((SELECT date_seance FROM tenue.seance WHERE statut = N'OUVERTE'), CAST(GETDATE() AS DATE));
      SELECT CAST(ct.id AS INT) AS id, ct.numero, ct.intitule, ct.type_compte AS typeCompte, cc.libelle AS categorie,
             ct.mode_gestion AS modeGestion, ct.compte_sensible AS sensible, t.nom_ou_raison_sociale AS client,
             ${jour('ct.date_suspension', 'dateSuspension')}, ${jour('ct.date_cloture', 'dateCloture')},
             ISNULL((SELECT SUM(se.solde) FROM tenue.compte_especes ce
                     JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id WHERE ce.id_compte_titre = ct.id), 0) AS solde,
             ISNULL((SELECT SUM(se.montant_disponible) FROM tenue.compte_especes ce
                     JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id WHERE ce.id_compte_titre = ct.id), 0) AS disponible,
             ${tauxBareme('COM_COURTAGE_ACTION', 'tauxCourtage')},
             ${tauxBareme('COM_CONSERVATION', 'tauxDroitGarde')},
             (SELECT TOP (1) cs.motif FROM tenue.compte_changement_statut cs
              WHERE cs.id_compte_titre = ct.id AND cs.statut_apres = ct.statut ORDER BY cs.date_effet DESC, cs.id DESC) AS motif
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE ${compteVisible('ct')} AND ct.statut = @etat
        AND (@motif IS NULL OR ct.numero LIKE @motif ESCAPE N'\\' OR ct.intitule LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\')
      ORDER BY COALESCE(ct.date_cloture, ct.date_suspension) DESC, ct.numero
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({
    ...x,
    solde: Number(x.solde),
    disponible: Number(x.disponible),
    tauxCourtage: x.tauxCourtage == null ? null : Number(x.tauxCourtage),
    tauxDroitGarde: x.tauxDroitGarde == null ? null : Number(x.tauxDroitGarde),
  })));
}

// ---------------------------------------------------------------------------------------------------------------
// Demande : saisie, fiche, validation, rejet, annulation, nouvelle soumission

interface Demande {
  id: number; numero: string; statut: string; action: Action; motif: string; saisiPar: string;
  idCompteTitre: number; idSeance: number; dateOperation: string;
}

async function lireDemande(ex: Executant, l: Lecteur, id: number, verrou = false): Promise<Demande> {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, o.statut, ty.code AS type, o.libelle AS motif, o.cree_par AS saisiPar,
           CAST(o.id_compte_titre AS INT) AS idCompteTitre, CAST(o.id_seance AS INT) AS idSeance, ${jour('o.date_operation', 'dateOperation')}
    FROM tenue.operation o ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.famille = N'${FAMILLE}'
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    WHERE o.id = @id AND ${compteVisible('ct')}`);
  const d = r.recordset[0];
  if (!d) throw new ErreurMetier(404, 'DEMANDE_INCONNUE', 'Demande introuvable.');
  return { ...d, action: actionDuType(d.type) } as Demande;
}

/** Contrôles d'une demande, à la saisie comme à la validation : état de départ, et pour une clôture, avoirs nuls. */
function controlerDemande(compte: CompteEtat, action: Action, avoirs: Avoirs) {
  const regle = REGLES[action];
  if (!regle.depuis.includes(compte.statut)) {
    const attendu = action === 'LEVEE' ? 'suspendu' : action === 'SUSPENSION' ? 'opérationnel' : 'opérationnel ou suspendu';
    throw new ErreurMetier(409, 'ETAT_INCOMPATIBLE', `Le compte ${compte.numero} est ${compte.statut.toLowerCase()} : une ${regle.libelle} demande un compte ${attendu}.`);
  }
  if (action === 'CLOTURE') {
    const obstacles = obstaclesCloture(avoirs);
    if (obstacles.length) throw new ErreurMetier(422, 'CLOTURE_IMPOSSIBLE', `Clôture impossible (RGM-027). ${obstacles.join(' ')}`);
  }
}

export async function demander(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: { idCompteTitre: number; action: Action; motif: string }) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const compte = await lireCompte(tx, l, s.idCompteTitre, true);
  const enCours = await demandeEnCours(tx, s.idCompteTitre);
  if (enCours) {
    throw new ErreurMetier(409, 'DEMANDE_EN_COURS', `La demande de ${REGLES[enCours.action].libelle} ${enCours.numero} est déjà en cours sur ce compte : traitez-la d’abord.`);
  }
  controlerDemande(compte, s.action, await lireAvoirs(tx, s.idCompteTitre, null));

  const numero = await prochainNumero(tx, PREFIXE_NUMERO, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(32), REGLES[s.action].type)
    .input('seance', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance)
    .input('motif', sql.NVarChar(255), s.motif)
    .input('ct', sql.BigInt, s.idCompteTitre)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_effet, statut, libelle,
                                   id_compte_titre, canal, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @d, @d, N'EN_ATTENTE', @motif, @ct, N'GUICHET', @auteur
      FROM referentiel.type_operation t WHERE t.code = @type;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  const roles = await rolesDuCircuit(tx, REGLES[s.action].type, 0, seance.dateSeance);
  await poserEtapes(tx, auteur, id, roles);
  await annoncerEtape(tx, auteur, 'ETAT_COMPTE', id, id);
  await auditer(tx, {
    idUtilisateur, action: 'ETAT_COMPTE_DEMANDE', entite: 'tenue.operation', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { numero, compte: compte.numero, demande: s.action, motif: s.motif, niveaux: roles.length },
  });
  return { id, numero, statut: 'EN_ATTENTE' as const, niveaux: roles.length };
}

export async function ficheDemande(ex: Executant, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`${LISTE} WHERE o.id = @id AND ${compteVisible('ct')}`);
  const x = r.recordset[0];
  if (!x) throw new ErreurMetier(404, 'DEMANDE_INCONNUE', 'Demande introuvable.');
  const demande = versDemande(x) as ReturnType<typeof versDemande> & { statut: string; saisiPar: string; idCompteTitre: number };
  const avoirs = await lireAvoirs(ex, demande.idCompteTitre, null);
  let possible: { niveau: number; role: string } | null = null;
  let refus: string | null = null;
  if (demande.statut === 'EN_ATTENTE') {
    try {
      possible = await controlerValideur(ex, l.idUtilisateur, demande.saisiPar, await lireEtapes(ex, id), 'demande');
    } catch (e) {
      if (!(e instanceof ErreurMetier)) throw e;
      refus = e.message;
    }
  }
  return {
    demande,
    avoirs,
    obstaclesCloture: demande.action === 'CLOTURE' && demande.statut !== 'VALIDEE' ? obstaclesCloture(avoirs) : [],
    etapes: await etapesAffichees(ex, id),
    validation: { possible, refus },
  };
}

export async function valider(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const d = await lireDemande(tx, l, id, true);
  if (d.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'La demande n’est pas en attente de validation.');
  const seance = await seanceOuverte(tx);
  const etapes = await lireEtapes(tx, id);
  const { niveau } = await controlerValideur(tx, idUtilisateur, d.saisiPar, etapes, 'demande');
  const dernier = !etapes.some((e) => e.statut === 'EN_ATTENTE' && e.niveau > niveau);

  if (dernier) {
    const compte = await lireCompte(tx, l, d.idCompteTitre, true);
    controlerDemande(compte, d.action, await lireAvoirs(tx, d.idCompteTitre, id));
    const vers = REGLES[d.action].vers;
    const apres = {
      statut: vers,
      date_suspension: d.action === 'SUSPENSION' ? seance.dateSeance : d.action === 'LEVEE' ? null : compte.dateSuspension,
      date_cloture: d.action === 'CLOTURE' ? seance.dateSeance : compte.dateCloture,
    };
    await requete(tx)
      .input('ct', sql.BigInt, d.idCompteTitre)
      .input('statut', sql.NVarChar(32), vers)
      .input('ds', sql.Date, apres.date_suspension)
      .input('dc', sql.Date, apres.date_cloture)
      .input('cloture', sql.Bit, d.action === 'CLOTURE')
      .input('avant', sql.NVarChar(32), compte.statut)
      .input('d', sql.Date, seance.dateSeance)
      .input('motif', sql.NVarChar(1000), d.motif)
      .input('op', sql.BigInt, id)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.compte_titre
        SET statut = @statut, date_suspension = @ds, date_cloture = @dc, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id = @ct;
        IF @cloture = 1
          UPDATE tenue.compte_especes SET statut = N'CLOTURE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
          WHERE id_compte_titre = @ct;
        INSERT INTO tenue.compte_changement_statut (id_compte_titre, statut_avant, statut_apres, date_effet, motif, id_operation, cree_par)
        VALUES (@ct, @avant, @statut, @d, @motif, @op, @auteur);`);
    const ev = await auditer(tx, {
      idUtilisateur, action: `COMPTE_${vers === 'OPERATIONNEL' ? 'SUSPENSION_LEVEE' : vers}`, entite: 'tenue.compte_titre',
      idEntite: d.idCompteTitre, idSeance: seance.id, idConnexion: auteur.idConnexion,
      detail: { compte: compte.numero, demande: d.numero, motif: d.motif },
    });
    await historiser(tx, ev, 'tenue.compte_titre', d.idCompteTitre,
      { statut: compte.statut, date_suspension: compte.dateSuspension, date_cloture: compte.dateCloture }, apres);
  }

  await requete(tx).input('op', sql.BigInt, id).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('dernier', sql.Bit, dernier).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      IF @dernier = 1
        UPDATE tenue.operation SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  if (dernier) await annoncerIssue(tx, auteur, 'ETAT_COMPTE', id, id, 'VALIDEE');
  else await annoncerEtape(tx, auteur, 'ETAT_COMPTE', id, id);
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'ETAT_COMPTE_VALIDE' : 'ETAT_COMPTE_NIVEAU_VALIDE', entite: 'tenue.operation', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: d.numero, niveau },
  });
  return { id, numero: d.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau };
}

/** Rejet motivé : la demande revient à son auteur, qui la soumet à nouveau ou l'annule (EXF-021). */
export async function rejeter(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const d = await lireDemande(tx, l, id, true);
  if (d.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'La demande n’est pas en attente de validation.');
  const { niveau } = await controlerValideur(tx, idUtilisateur, d.saisiPar, await lireEtapes(tx, id), 'demande');
  await requete(tx).input('op', sql.BigInt, id).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'REJETEE', valide_par = @u, valide_le = SYSUTCDATETIME(), motif = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      UPDATE tenue.operation SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  await annoncerIssue(tx, auteur, 'ETAT_COMPTE', id, id, 'REJETEE', { motif });
  await auditer(tx, {
    idUtilisateur, action: 'ETAT_COMPTE_REJETE', entite: 'tenue.operation', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: d.numero, niveau, motif },
  });
  return { id, numero: d.numero, statut: 'REJETEE' as const };
}

function exigerAuteur(d: Demande, auteur: Auteur) {
  if (d.saisiPar !== auteur.login) throw new ErreurMetier(403, 'ACTION_INTERDITE', 'Seul l’auteur de la demande la soumet à nouveau ou l’annule.');
}

/** Nouvelle soumission d'une demande rejetée, avec un motif revu : le circuit repart du premier niveau. */
export async function soumettre(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const d = await lireDemande(tx, l, id, true);
  exigerAuteur(d, auteur);
  if (d.statut !== 'REJETEE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seule une demande rejetée se soumet à nouveau.');
  const seance = await seanceOuverte(tx);
  controlerDemande(await lireCompte(tx, l, d.idCompteTitre, true), d.action, await lireAvoirs(tx, d.idCompteTitre, id));
  await requete(tx).input('op', sql.BigInt, id).input('motif', sql.NVarChar(255), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.operation SET statut = N'EN_ATTENTE', libelle = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op`);
  const roles = await rolesDuCircuit(tx, REGLES[d.action].type, 0, seance.dateSeance);
  await poserEtapes(tx, auteur, id, roles);
  await annoncerEtape(tx, auteur, 'ETAT_COMPTE', id, id);
  await auditer(tx, {
    idUtilisateur, action: 'ETAT_COMPTE_SOUMIS', entite: 'tenue.operation', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: d.numero, motifAvant: d.motif, motif },
  });
  return { id, numero: d.numero, statut: 'EN_ATTENTE' as const };
}

/** Annulation par l'auteur : demande rejetée, ou en attente dont aucun niveau n'est encore validé. */
export async function annuler(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const d = await lireDemande(tx, l, id, true);
  exigerAuteur(d, auteur);
  if (d.statut !== 'EN_ATTENTE' && d.statut !== 'REJETEE') {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seule une demande en attente ou rejetée s’annule.');
  }
  if (d.statut === 'EN_ATTENTE' && (await lireEtapes(tx, id)).some((e) => e.statut === 'VALIDEE')) {
    throw new ErreurMetier(409, 'ANNULATION_INTERDITE', 'Une demande déjà validée en partie ne s’annule pas.');
  }
  await requete(tx).input('op', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.operation SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op`);
  await clore(tx, 'ETAT_COMPTE', id);
  await auditer(tx, {
    idUtilisateur, action: 'ETAT_COMPTE_ANNULE', entite: 'tenue.operation', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: d.numero },
  });
  return { id, numero: d.numero, statut: 'ANNULEE' as const };
}

// ---------------------------------------------------------------------------------------------------------------
// Attestation de clôture (RGM-027, EXF-135)

/** Attestation d'un compte clôturé ; avec un tireur, le tirage est inscrit à l'historique du compte. */
export async function attestationCloture(ex: Executant, tireur: Auteur | null, l: Lecteur, idCompteTitre: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, idCompteTitre).input('action', sql.NVarChar(64), ATTESTATION_EDITEE).query(`
    SELECT ct.numero, ct.intitule, ct.statut, cc.libelle AS categorie,
           COALESCE((SELECT TOP (1) lv.libelle FROM referentiel.liste_valeur lv
                     WHERE lv.code_domaine = N'TYPE_COMPTE' AND lv.code = ct.type_compte), ct.type_compte) AS typeCompte,
           ${jour('ct.date_ouverture', 'dateOuverture')}, ${jour('ct.date_cloture', 'dateCloture')},
           t.nom_ou_raison_sociale AS client, c.numero_client AS numeroClient,
           (SELECT TOP (1) CONCAT_WS(N', ', NULLIF(a.adresse, N''), lo.libelle, pa.libelle)
            FROM referentiel.tiers_adresse a
            LEFT JOIN referentiel.localite lo ON lo.id = a.id_localite
            LEFT JOIN referentiel.pays pa ON pa.id = a.id_pays
            WHERE a.id_tiers = t.id
            ORDER BY CASE a.type_adresse WHEN N'GEOGRAPHIQUE' THEN 0 WHEN N'POSTALE' THEN 1 ELSE 2 END, a.id) AS adresse,
           cs.motif, o.numero AS demande,
           (SELECT TOP (1) CONCAT(u.prenom, N' ', u.nom) FROM tenue.etape_validation ev
            JOIN securite.utilisateur u ON u.id = ev.valide_par
            WHERE ev.id_operation = o.id AND ev.statut = N'VALIDEE' ORDER BY ev.niveau DESC) AS validePar,
           (SELECT COUNT(*) FROM securite.evenement_audit j
            WHERE j.entite = N'tenue.compte_titre' AND j.id_entite = ct.id AND j.action = @action) AS tirages
    FROM tenue.compte_titre ct
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    OUTER APPLY (SELECT TOP (1) x.motif, x.id_operation FROM tenue.compte_changement_statut x
                 WHERE x.id_compte_titre = ct.id AND x.statut_apres = N'CLOTURE' ORDER BY x.date_effet DESC, x.id DESC) cs
    LEFT JOIN tenue.operation o ON o.id = cs.id_operation
    WHERE ct.id = @id AND ${compteVisible('ct')}`);
  const x = r.recordset[0];
  if (!x) throw new ErreurMetier(404, 'COMPTE_INCONNU', 'Compte introuvable.');
  if (x.statut !== 'CLOTURE') throw new ErreurMetier(409, 'COMPTE_NON_CLOTURE', 'L’attestation de clôture ne s’édite que pour un compte clôturé.');
  const exemplaire = Number(x.tirages) + 1;
  if (tireur) {
    await auditer(ex, {
      idUtilisateur: tireur.id, idConnexion: tireur.idConnexion, action: ATTESTATION_EDITEE,
      entite: 'tenue.compte_titre', idEntite: idCompteTitre, detail: { compte: x.numero, exemplaire },
    });
  }
  return {
    numero: x.numero as string,
    intitule: (x.intitule as string | null) ?? null,
    typeCompte: (x.typeCompte as string | null) ?? null,
    categorie: x.categorie as string,
    dateOuverture: (x.dateOuverture as string | null) ?? null,
    dateCloture: (x.dateCloture as string | null) ?? null,
    client: (x.client as string | null) ?? null,
    numeroClient: (x.numeroClient as string | null) ?? null,
    adresse: (x.adresse as string | null) || null,
    motif: (x.motif as string | null) ?? null,
    demande: (x.demande as string | null) ?? null,
    validePar: (x.validePar as string | null)?.trim() || null,
    reference: `ACL-${x.numero}-${String(exemplaire).padStart(2, '0')}`,
    dateEdition: jourDe(new Date()),
    exemplaire,
    duplicata: exemplaire > 1,
  };
}
