import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { recalculerPosition, recalculerSoldeEspeces } from './caches.js';
import {
  annoncerEtape, annoncerIssue, controlerValideur, etapesAffichees, lireEtapes, poserEtapes, rolesDuCircuit,
} from './circuit.js';

/**
 * Blocages manuels (RGM-051, EXF-131) : opposition, saisie, garantie hors nantissement, décision interne. Chaque pose
 * ou mainlevée est une demande motivée (opération de la famille BLOCAGE) qui suit le circuit de validation ; à la
 * dernière validation, la ligne de blocage est posée (type_origine BLOCAGE, id_origine = la demande de pose) ou
 * désactivée, et le disponible du compte est recalculé. Les réservations posées par une opération (retrait, virement)
 * ne se lèvent pas ici : elles suivent leur opération.
 */

export const NATURES = ['ESPECES', 'TITRES', 'MAINLEVEE'] as const;
export type Nature = (typeof NATURES)[number];
const TYPES: Record<Nature, string> = { ESPECES: 'BLQ_ESPECES', TITRES: 'BLQ_TITRES', MAINLEVEE: 'BLQ_MAINLEVEE' };
const natureDuType = (type: string) => NATURES.find((n) => TYPES[n] === type)!;

export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const FAMILLE = 'BLOCAGE';
const ORIGINE = 'BLOCAGE';
const PREFIXE_NUMERO = 'BLQ';
const EN_COURS = `N'EN_ATTENTE', N'REJETEE'`;
const ETATS_AUTORISES = ['OPERATIONNEL', 'SUSPENDU'];

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

const fcfa = (m: number) => `${m.toLocaleString('fr-FR')} FCFA`;

async function seanceOuverte(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const s = r.recordset[0] as { id: number; dateSeance: string } | undefined;
  if (!s) {
    throw refusAlerte('ALR-007', new ErreurMetier(409, 'SEANCE_FERMEE',
      'Aucune séance n’est ouverte : aucun blocage ne peut être demandé ni validé (RGM-015).'));
  }
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Situation d'un compte : espèces, positions, blocages actifs

interface CompteBlocage { id: number; numero: string; intitule: string | null; statut: string; client: string | null }

async function lireCompte(ex: Executant, l: Lecteur, id: number, verrou = false): Promise<CompteBlocage> {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(ct.id AS INT) AS id, ct.numero, ct.intitule, ct.statut, t.nom_ou_raison_sociale AS client
    FROM tenue.compte_titre ct ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE ct.id = @id AND ${compteVisible('ct')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'COMPTE_INCONNU', 'Compte introuvable.');
  return r.recordset[0] as CompteBlocage;
}

/** Compte espèces en XAF du compte titres, avec son solde : celui que bloque un blocage d'espèces. */
async function lireEspeces(ex: Executant, idCompteTitre: number) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT TOP (1) CAST(ce.id AS INT) AS id, ce.numero, ISNULL(se.solde, 0) AS solde,
           ISNULL(se.montant_disponible, 0) AS disponible, ISNULL(se.montant_bloque, 0) AS bloque
    FROM tenue.compte_especes ce
    LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
    WHERE ce.id_compte_titre = @ct AND ce.code_devise = N'XAF'
    ORDER BY ce.id`);
  const x = r.recordset[0];
  return x
    ? { id: Number(x.id), numero: x.numero as string, solde: Number(x.solde), disponible: Number(x.disponible), bloque: Number(x.bloque) }
    : null;
}

async function lirePositions(ex: Executant, idCompteTitre: number) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT CAST(ti.id AS INT) AS idTitre, ti.code, ti.libelle, p.quantite, p.quantite_disponible AS disponible
    FROM tenue.position p JOIN referentiel.titre ti ON ti.id = p.id_titre
    WHERE p.id_compte_titre = @ct AND p.quantite > 0
    ORDER BY ti.libelle`);
  return r.recordset.map((x) => ({ ...x, quantite: Number(x.quantite), disponible: Number(x.disponible) })) as {
    idTitre: number; code: string; libelle: string; quantite: number; disponible: number;
  }[];
}

/**
 * Blocages actifs du compte. Un blocage manuel porte la demande qui l'a posé ; seul celui-là se lève ici, et une seule
 * mainlevée à la fois.
 */
async function lireBlocagesActifs(ex: Executant, idCompteTitre: number) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).input('origine', sql.NVarChar(64), ORIGINE).query(`
    SELECT x.*, o.numero AS demande,
           (SELECT TOP (1) m.numero FROM tenue.operation m
            JOIN referentiel.type_operation mt ON mt.id = m.id_type_operation AND mt.code = N'${TYPES.MAINLEVEE}'
            WHERE m.id_operation_contrepassee = x.idPose AND m.statut IN (${EN_COURS})) AS mainleveeEnCours
    FROM (
      SELECT N'ESPECES' AS nature, CAST(b.id AS INT) AS id, b.montant_bloque AS montant, CAST(NULL AS DECIMAL(18, 6)) AS quantite,
             CAST(NULL AS INT) AS idTitre, CAST(NULL AS NVARCHAR(64)) AS titre, b.motif, b.type_origine AS origine,
             CASE WHEN b.type_origine = @origine THEN CAST(b.id_origine AS INT) END AS idPose,
             CONVERT(CHAR(19), b.cree_le, 126) AS poseLe
      FROM tenue.blocage_especes b JOIN tenue.compte_especes ce ON ce.id = b.id_compte_especes
      WHERE ce.id_compte_titre = @ct AND b.actif = 1
      UNION ALL
      SELECT N'TITRES', CAST(b.id AS INT), NULL, b.quantite_bloquee, CAST(b.id_titre AS INT), ti.code, b.motif, b.type_origine,
             CASE WHEN b.type_origine = @origine THEN CAST(b.id_origine AS INT) END, CONVERT(CHAR(19), b.cree_le, 126)
      FROM tenue.blocage_quantite b JOIN referentiel.titre ti ON ti.id = b.id_titre
      WHERE b.id_compte_titre = @ct AND b.actif = 1
    ) x
    LEFT JOIN tenue.operation o ON o.id = x.idPose
    ORDER BY x.poseLe DESC`);
  return r.recordset.map((x) => ({
    ...x,
    montant: x.montant == null ? null : Number(x.montant),
    quantite: x.quantite == null ? null : Number(x.quantite),
    manuel: x.idPose != null,
  })) as {
    nature: 'ESPECES' | 'TITRES'; id: number; montant: number | null; quantite: number | null; idTitre: number | null;
    titre: string | null; motif: string | null; origine: string | null; idPose: number | null; poseLe: string;
    demande: string | null; mainleveeEnCours: string | null; manuel: boolean;
  }[];
}

export async function situationBlocages(ex: Executant, l: Lecteur, idCompteTitre: number) {
  const compte = await lireCompte(ex, l, idCompteTitre);
  return {
    compte,
    especes: await lireEspeces(ex, idCompteTitre),
    positions: await lirePositions(ex, idCompteTitre),
    blocages: await lireBlocagesActifs(ex, idCompteTitre),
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
  SELECT CAST(o.id AS INT) AS id, o.numero, o.statut, ty.code AS type, ${jour('o.date_operation', 'dateOperation')},
         o.libelle AS motif, o.cree_par AS saisiPar, CONVERT(CHAR(19), o.cree_le, 126) AS saisiLe,
         o.montant_brut AS montant, o.quantite, CAST(o.id_titre AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle,
         CAST(o.id_operation_contrepassee AS INT) AS idPose, pose.numero AS pose,
         CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, ct.intitule, ct.statut AS statutCompte,
         t.nom_ou_raison_sociale AS client,
         (SELECT TOP 1 e.role_validateur FROM tenue.etape_validation e
          WHERE e.id_operation = o.id AND e.statut = N'EN_ATTENTE' ORDER BY e.niveau) AS roleAttendu
  FROM tenue.operation o
  JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.famille = N'${FAMILLE}'
  JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
  LEFT JOIN referentiel.titre ti ON ti.id = o.id_titre
  LEFT JOIN tenue.operation pose ON pose.id = o.id_operation_contrepassee
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers`;

const versDemande = (x: Record<string, unknown>) => ({
  ...x,
  nature: natureDuType(x.type as string),
  montant: x.montant == null ? null : Number(x.montant),
  quantite: x.quantite == null ? null : Number(x.quantite),
});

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

/** Blocages actifs de tous les comptes visibles : manuels et réservations des opérations en cours. */
export async function listerActifs(ex: Executant, l: Lecteur, f: { recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('origine', sql.NVarChar(64), ORIGINE)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT x.*, ct.numero AS compte, ct.intitule, t.nom_ou_raison_sociale AS client, o.numero AS demande
      FROM (
        SELECT N'ESPECES' AS nature, CAST(b.id AS INT) AS id, CAST(ce.id_compte_titre AS INT) AS idCompteTitre,
               b.montant_bloque AS montant, CAST(NULL AS DECIMAL(18, 6)) AS quantite, CAST(NULL AS NVARCHAR(64)) AS titre,
               b.motif, b.type_origine AS origine, b.id_origine AS idOrigine, b.cree_le
        FROM tenue.blocage_especes b JOIN tenue.compte_especes ce ON ce.id = b.id_compte_especes
        WHERE b.actif = 1
        UNION ALL
        SELECT N'TITRES', CAST(b.id AS INT), CAST(b.id_compte_titre AS INT), NULL, b.quantite_bloquee, ti.code,
               b.motif, b.type_origine, b.id_origine, b.cree_le
        FROM tenue.blocage_quantite b JOIN referentiel.titre ti ON ti.id = b.id_titre
        WHERE b.actif = 1
      ) x
      JOIN tenue.compte_titre ct ON ct.id = x.idCompteTitre
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN tenue.operation o ON o.id = x.idOrigine AND x.origine IN (@origine, N'OPERATION')
      WHERE ${compteVisible('ct')}
        AND (@motif IS NULL OR ct.numero LIKE @motif ESCAPE N'\\' OR ct.intitule LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR x.titre LIKE @motif ESCAPE N'\\' OR o.numero LIKE @motif ESCAPE N'\\')
      ORDER BY x.cree_le DESC, x.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({
    nature: x.nature as 'ESPECES' | 'TITRES',
    id: x.id as number,
    idCompteTitre: x.idCompteTitre as number,
    compte: x.compte as string,
    intitule: (x.intitule as string | null) ?? null,
    client: (x.client as string | null) ?? null,
    montant: x.montant == null ? null : Number(x.montant),
    quantite: x.quantite == null ? null : Number(x.quantite),
    titre: (x.titre as string | null) ?? null,
    motif: (x.motif as string | null) ?? null,
    manuel: x.origine === ORIGINE,
    idPose: x.origine === ORIGINE ? Number(x.idOrigine) : null,
    demande: (x.demande as string | null) ?? null,
    poseLe: (x.cree_le as Date).toISOString().slice(0, 19),
  })));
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
    SELECT N'ACTIFS', COUNT(*) FROM tenue.blocage_especes b
    JOIN tenue.compte_especes ce ON ce.id = b.id_compte_especes
    JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
    WHERE b.actif = 1 AND ${compteVisible('ct')}
    UNION ALL
    SELECT N'ACTIFS', COUNT(*) FROM tenue.blocage_quantite b
    JOIN tenue.compte_titre ct ON ct.id = b.id_compte_titre
    WHERE b.actif = 1 AND ${compteVisible('ct')}`);
  const n = (cle: string) => r.recordset.filter((x) => x.cle === cle).reduce((s, x) => s + Number(x.n), 0);
  return { ...Object.fromEntries(ONGLETS.map((o) => [o, n(o)])), ACTIFS: n('ACTIFS') } as Record<Onglet | 'ACTIFS', number>;
}

// ---------------------------------------------------------------------------------------------------------------
// Demande : saisie, fiche, validation, rejet, annulation, nouvelle soumission

export type Saisie =
  | { nature: 'ESPECES'; idCompteTitre: number; montant: number; motif: string }
  | { nature: 'TITRES'; idCompteTitre: number; idTitre: number; quantite: number; motif: string }
  | { nature: 'MAINLEVEE'; idPose: number; motif: string };

interface Demande {
  id: number; numero: string; statut: string; nature: Nature; motif: string; saisiPar: string; idCompteTitre: number;
  montant: number | null; quantite: number | null; idTitre: number | null; idPose: number | null;
}

async function lireDemande(ex: Executant, l: Lecteur, id: number, verrou = false): Promise<Demande> {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, o.statut, ty.code AS type, o.libelle AS motif, o.cree_par AS saisiPar,
           CAST(o.id_compte_titre AS INT) AS idCompteTitre, o.montant_brut AS montant, o.quantite,
           CAST(o.id_titre AS INT) AS idTitre, CAST(o.id_operation_contrepassee AS INT) AS idPose
    FROM tenue.operation o ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.famille = N'${FAMILLE}'
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    WHERE o.id = @id AND ${compteVisible('ct')}`);
  const d = r.recordset[0];
  if (!d) throw new ErreurMetier(404, 'DEMANDE_INCONNUE', 'Demande introuvable.');
  return versDemande(d) as unknown as Demande;
}

/** Blocage actif posé par une demande de pose validée, pour sa mainlevée. */
async function blocageDePose(ex: Executant, idPose: number) {
  const r = await requete(ex).input('pose', sql.BigInt, idPose).input('origine', sql.NVarChar(64), ORIGINE).query(`
    SELECT N'ESPECES' AS nature, CAST(b.id AS INT) AS id, CAST(b.id_compte_especes AS INT) AS idCompteEspeces,
           CAST(NULL AS INT) AS idTitre, b.montant_bloque AS montant, CAST(NULL AS DECIMAL(18, 6)) AS quantite
    FROM tenue.blocage_especes b WITH (UPDLOCK, HOLDLOCK)
    WHERE b.type_origine = @origine AND b.id_origine = @pose AND b.actif = 1
    UNION ALL
    SELECT N'TITRES', CAST(b.id AS INT), NULL, CAST(b.id_titre AS INT), NULL, b.quantite_bloquee
    FROM tenue.blocage_quantite b WITH (UPDLOCK, HOLDLOCK)
    WHERE b.type_origine = @origine AND b.id_origine = @pose AND b.actif = 1`);
  const b = r.recordset[0];
  return b
    ? {
      nature: b.nature as 'ESPECES' | 'TITRES', id: Number(b.id), idCompteEspeces: b.idCompteEspeces as number | null,
      idTitre: b.idTitre as number | null, montant: b.montant == null ? null : Number(b.montant),
      quantite: b.quantite == null ? null : Number(b.quantite),
    }
    : null;
}

async function mainleveeEnCours(ex: Executant, idPose: number, exclure: number | null) {
  const r = await requete(ex).input('pose', sql.BigInt, idPose).input('exclure', sql.BigInt, exclure).query(`
    SELECT TOP (1) o.numero FROM tenue.operation o
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.code = N'${TYPES.MAINLEVEE}'
    WHERE o.id_operation_contrepassee = @pose AND o.statut IN (${EN_COURS}) AND (@exclure IS NULL OR o.id <> @exclure)`);
  return (r.recordset[0]?.numero as string | undefined) ?? null;
}

/**
 * Contrôles d'une pose, à la saisie comme à la validation : compte opérationnel ou suspendu, et blocage au plus égal
 * au disponible. Un blocage ne crée pas de découvert : ce qui est déjà réservé par une opération reste à elle.
 */
async function controlerPose(ex: Executant, compte: CompteBlocage, d: { nature: 'ESPECES' | 'TITRES'; montant: number | null; quantite: number | null; idTitre: number | null }) {
  if (!ETATS_AUTORISES.includes(compte.statut)) {
    throw new ErreurMetier(409, 'COMPTE_INDISPONIBLE', `Le compte ${compte.numero} est ${compte.statut.toLowerCase()} : aucun blocage ne peut y être posé.`);
  }
  if (d.nature === 'ESPECES') {
    const especes = await lireEspeces(ex, compte.id);
    if (!especes) throw new ErreurMetier(409, 'COMPTE_ESPECES_INCONNU', `Le compte ${compte.numero} n’a pas de compte espèces en XAF.`);
    if (d.montant! > especes.disponible) {
      throw new ErreurMetier(422, 'BLOCAGE_SUPERIEUR_DISPONIBLE',
        `Le blocage de ${fcfa(d.montant!)} dépasse le disponible du compte ${compte.numero} (${fcfa(especes.disponible)}).`);
    }
    return { idCompteEspeces: especes.id };
  }
  const position = (await lirePositions(ex, compte.id)).find((p) => p.idTitre === d.idTitre);
  if (!position) throw new ErreurMetier(422, 'POSITION_INCONNUE', `Le compte ${compte.numero} ne détient pas ce titre.`);
  if (d.quantite! > position.disponible) {
    throw new ErreurMetier(422, 'BLOCAGE_SUPERIEUR_DISPONIBLE',
      `Le blocage de ${d.quantite!.toLocaleString('fr-FR')} ${position.code} dépasse la quantité disponible (${position.disponible.toLocaleString('fr-FR')}).`);
  }
  return { idCompteEspeces: null };
}

export async function demander(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: Saisie) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);

  let idCompteTitre: number;
  let montant: number | null = null;
  let quantite: number | null = null;
  let idTitre: number | null = null;
  let idPose: number | null = null;
  let idCompteEspeces: number | null = null;

  if (s.nature === 'MAINLEVEE') {
    const pose = await lireDemande(tx, l, s.idPose, true);
    if (pose.nature === 'MAINLEVEE' || pose.statut !== 'VALIDEE') {
      throw new ErreurMetier(409, 'BLOCAGE_INCONNU', 'Seul un blocage manuel posé par une demande validée se lève ici.');
    }
    const bloc = await blocageDePose(tx, s.idPose);
    if (!bloc) throw new ErreurMetier(409, 'BLOCAGE_INACTIF', `Le blocage posé par ${pose.numero} est déjà levé.`);
    const enCours = await mainleveeEnCours(tx, s.idPose, null);
    if (enCours) throw new ErreurMetier(409, 'DEMANDE_EN_COURS', `La mainlevée ${enCours} de ce blocage est déjà en cours.`);
    await lireCompte(tx, l, pose.idCompteTitre, true);
    ({ idCompteTitre } = pose);
    ({ montant, quantite } = bloc);
    idTitre = bloc.idTitre;
    idCompteEspeces = bloc.idCompteEspeces;
    idPose = s.idPose;
  } else {
    const compte = await lireCompte(tx, l, s.idCompteTitre, true);
    idCompteTitre = compte.id;
    if (s.nature === 'ESPECES') montant = s.montant;
    else {
      quantite = s.quantite;
      idTitre = s.idTitre;
    }
    ({ idCompteEspeces } = await controlerPose(tx, compte, { nature: s.nature, montant, quantite, idTitre }));
  }

  const type = TYPES[s.nature];
  const numero = await prochainNumero(tx, PREFIXE_NUMERO, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(32), type)
    .input('seance', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance)
    .input('motif', sql.NVarChar(255), s.motif)
    .input('ct', sql.BigInt, idCompteTitre)
    .input('ce', sql.BigInt, idCompteEspeces)
    .input('titre', sql.BigInt, idTitre)
    .input('q', sql.Decimal(18, 6), quantite)
    .input('m', sql.Decimal(18, 4), montant)
    .input('pose', sql.BigInt, idPose)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_effet, statut, libelle,
                                   id_compte_titre, id_compte_especes, id_titre, quantite, montant_brut,
                                   id_operation_contrepassee, canal, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @d, @d, N'EN_ATTENTE', @motif, @ct, @ce, @titre, @q, @m, @pose, N'GUICHET', @auteur
      FROM referentiel.type_operation t WHERE t.code = @type;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  const roles = await rolesDuCircuit(tx, type, montant ?? 0, seance.dateSeance);
  await poserEtapes(tx, auteur, id, roles);
  await annoncerEtape(tx, auteur, 'BLOCAGE', id, id);
  await auditer(tx, {
    idUtilisateur, action: 'BLOCAGE_DEMANDE', entite: 'tenue.operation', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { numero, nature: s.nature, montant, quantite, idTitre, pose: idPose, motif: s.motif },
  });
  return { id, numero, statut: 'EN_ATTENTE' as const, niveaux: roles.length };
}

export async function ficheDemande(ex: Executant, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`${LISTE} WHERE o.id = @id AND ${compteVisible('ct')}`);
  const x = r.recordset[0];
  if (!x) throw new ErreurMetier(404, 'DEMANDE_INCONNUE', 'Demande introuvable.');
  const demande = versDemande(x) as ReturnType<typeof versDemande> & { statut: string; saisiPar: string; idCompteTitre: number };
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
  const leve = demande.nature !== 'MAINLEVEE' && demande.statut === 'VALIDEE' && !(await blocageDePose(ex, id));
  return {
    demande: { ...demande, leve },
    especes: await lireEspeces(ex, demande.idCompteTitre),
    positions: await lirePositions(ex, demande.idCompteTitre),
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
    if (d.nature === 'MAINLEVEE') {
      const bloc = await blocageDePose(tx, d.idPose!);
      if (!bloc) throw new ErreurMetier(409, 'BLOCAGE_INACTIF', 'Ce blocage est déjà levé.');
      const table = bloc.nature === 'ESPECES' ? 'tenue.blocage_especes' : 'tenue.blocage_quantite';
      await requete(tx).input('b', sql.BigInt, bloc.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE ${table} SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @b`);
      if (bloc.nature === 'ESPECES') await recalculerSoldeEspeces(tx, bloc.idCompteEspeces!);
      else await recalculerPosition(tx, d.idCompteTitre, bloc.idTitre!);
      await auditer(tx, {
        idUtilisateur, action: 'BLOCAGE_LEVE', entite: table, idEntite: bloc.id, idSeance: seance.id, idConnexion: auteur.idConnexion,
        detail: { compte: compte.numero, demande: d.numero, montant: bloc.montant, quantite: bloc.quantite, motif: d.motif },
      });
    } else {
      const { idCompteEspeces } = await controlerPose(tx, compte, d as Demande & { nature: 'ESPECES' | 'TITRES' });
      const especes = d.nature === 'ESPECES';
      const ins = await requete(tx)
        .input('ce', sql.BigInt, idCompteEspeces)
        .input('ct', sql.BigInt, d.idCompteTitre)
        .input('titre', sql.BigInt, d.idTitre)
        .input('m', sql.Decimal(18, 4), d.montant)
        .input('q', sql.Decimal(18, 6), d.quantite)
        .input('motif', sql.NVarChar(255), d.motif)
        .input('origine', sql.NVarChar(64), ORIGINE)
        .input('op', sql.BigInt, id)
        .input('auteur', sql.NVarChar(128), auteur.login).query(especes
          ? `INSERT INTO tenue.blocage_especes (id_compte_especes, montant_bloque, motif, type_origine, id_origine, cree_par)
             OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@ce, @m, @motif, @origine, @op, @auteur)`
          : `INSERT INTO tenue.blocage_quantite (id_compte_titre, id_titre, quantite_bloquee, motif, type_origine, id_origine, cree_par)
             OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@ct, @titre, @q, @motif, @origine, @op, @auteur)`);
      if (especes) await recalculerSoldeEspeces(tx, idCompteEspeces!);
      else await recalculerPosition(tx, d.idCompteTitre, d.idTitre!);
      await auditer(tx, {
        idUtilisateur, action: 'BLOCAGE_POSE', entite: especes ? 'tenue.blocage_especes' : 'tenue.blocage_quantite',
        idEntite: Number(ins.recordset[0]!.id), idSeance: seance.id, idConnexion: auteur.idConnexion,
        detail: { compte: compte.numero, demande: d.numero, montant: d.montant, quantite: d.quantite, idTitre: d.idTitre, motif: d.motif },
      });
    }
  }

  await requete(tx).input('op', sql.BigInt, id).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('dernier', sql.Bit, dernier).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      IF @dernier = 1
        UPDATE tenue.operation SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  if (dernier) await annoncerIssue(tx, auteur, 'BLOCAGE', id, id, 'VALIDEE');
  else await annoncerEtape(tx, auteur, 'BLOCAGE', id, id);
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'BLOCAGE_VALIDE' : 'BLOCAGE_NIVEAU_VALIDE', entite: 'tenue.operation', idEntite: id,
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
  await annoncerIssue(tx, auteur, 'BLOCAGE', id, id, 'REJETEE', { motif });
  await auditer(tx, {
    idUtilisateur, action: 'BLOCAGE_REJETE', entite: 'tenue.operation', idEntite: id, idConnexion: auteur.idConnexion,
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
  if (d.nature === 'MAINLEVEE') {
    if (!(await blocageDePose(tx, d.idPose!))) throw new ErreurMetier(409, 'BLOCAGE_INACTIF', 'Ce blocage est déjà levé.');
  } else {
    await controlerPose(tx, await lireCompte(tx, l, d.idCompteTitre, true), d as Demande & { nature: 'ESPECES' | 'TITRES' });
  }
  await requete(tx).input('op', sql.BigInt, id).input('motif', sql.NVarChar(255), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.operation SET statut = N'EN_ATTENTE', libelle = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op`);
  const roles = await rolesDuCircuit(tx, TYPES[d.nature], d.montant ?? 0, seance.dateSeance);
  await poserEtapes(tx, auteur, id, roles);
  await annoncerEtape(tx, auteur, 'BLOCAGE', id, id);
  await auditer(tx, {
    idUtilisateur, action: 'BLOCAGE_SOUMIS', entite: 'tenue.operation', idEntite: id, idConnexion: auteur.idConnexion,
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
  await clore(tx, 'BLOCAGE', id);
  await auditer(tx, {
    idUtilisateur, action: 'BLOCAGE_ANNULE', entite: 'tenue.operation', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: d.numero },
  });
  return { id, numero: d.numero, statut: 'ANNULEE' as const };
}
