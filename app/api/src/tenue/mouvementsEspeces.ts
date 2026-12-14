import { TAILLE_PAGE } from '../administration/journal.js';
import { listerBanques } from '../compta/banques.js';
import { genererContrePassation, genererPieceOperation } from '../compta/ecritures.js';
import { surveillerMouvement } from '../conformite/scenarios.js';
import { controlerInterdiction, controlerInterdictionOperation, jourDeReference } from '../conformite/surveillance.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { recalculerSoldeEspeces } from './caches.js';
import { annoncerEtape, annoncerIssue } from './circuit.js';
import { idSeanceOuverte } from './seance.js';

/**
 * Mouvements sur compte espèces (EXF-140 à EXF-142) : apports et retraits de liquidités, et autres mouvements —
 * frais et revenus saisis à la main, seuls ou par lot.
 * Circuit (EXF-021, RGM-001 à RGM-004, RGM-032) : saisie en attente, validation niveau par niveau — back office au
 * premier, middle office ensuite, profil de la règle de validation au dernier ; un circuit d'un seul niveau va
 * directement au profil de la règle —, chaque niveau par un utilisateur
 * différent de l'auteur et des autres valideurs. Au dernier niveau : mouvement sur le compte espèces, soldes
 * recalculés, pièce comptable (RGM-075). Un rejet renvoie l'opération à son auteur, qui la corrige ou l'annule.
 * Un débit en attente réserve son montant (blocage) : le disponible affiché tient compte des débits à valider.
 */

/** Filtre de la liste : apports, retraits, autres mouvements ; chacun avec ses extournes. */
export const CATEGORIES = ['APL', 'RTL', 'AUTRES'] as const;
export type Categorie = (typeof CATEGORIES)[number];
export type Sens = 'DEBIT' | 'CREDIT';
/** Extourne d'un mouvement validé (RGM-033) : types d'Atlantis « annulation mouvement crédit / au débit ». */
const EXTOURNE_DU_SENS = { CREDIT: 'ANC', DEBIT: 'AND' } as const;
export const estExtourne = (code: string) => code === 'ANC' || code === 'AND';
/** Autres mouvements : frais et revenus saisissables, hors extournes propres à Atlantis (`*_EXT`, remplacées par l'extourne). */
export const AUTRE = (t: string) => `(${t}.famille IN (N'FRAIS', N'REVENUS') AND ${t}.saisissable = 1 AND ${t}.code NOT LIKE N'%[_]EXT')`;
export const DU_PERIMETRE = (t: string) => `(${t}.code IN (N'APL', N'RTL', N'ANC', N'AND') OR ${AUTRE(t)})`;
/**
 * Filtre par catégorie (paramètre @categorie, NULL pour tout) sur le type `ty` de l'opération et le type `tyc` de
 * l'opération qu'elle extourne : une extourne est rangée avec le mouvement qu'elle contre-passe.
 */
export const DE_LA_CATEGORIE = `(@categorie IS NULL
  OR (@categorie IN (N'APL', N'RTL') AND @categorie IN (ty.code, tyc.code))
  OR (@categorie = N'AUTRES' AND (${AUTRE('ty')} OR ${AUTRE('tyc')})))`;
/** Des frais se prélèvent sur le compte : ni caisse ni banque. */
const MODE_PRELEVEMENT = 'PRE';
export const STATUTS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type StatutMouvement = (typeof STATUTS)[number];
/** Onglets d'EXF-140 : les extournes validées ont le leur, les mouvements validés le leur. */
export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'EXTOURNE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const PREFIXE_NUMERO = 'MVT';
/** Sans règle de validation pour le type et le montant : double validation (RGM-002, DEC-02). */
const NIVEAUX_PAR_DEFAUT = 2;
const PROFIL_PREMIER_NIVEAU = 'BACK_OFFICE';
const PROFIL_NIVEAUX_SUIVANTS = 'MIDDLE_OFFICE';
const ORIGINE_BLOCAGE = 'OPERATION';
const SCENARIO_SEUIL_ORIGINE = 'LABFT_SEUIL_DECLARATIF';
/** Mode des mouvements chargés par fichier (vague D) : jamais saisi à la main. */
const MODE_IMPORT = 'IMP';

export interface SaisieMouvement {
  type: string;
  idCompteTitre: number;
  montant: number;
  modeReglement: string;
  numeroCheque: string | null;
  /** Banque du règlement, choisie dans la liste des sociétés (Q-41) ; aucune pour une espèce ou un prélèvement. */
  idBanque: number | null;
  origineFonds: string | null;
  numeroPiece: string | null;
  libelle: string;
  dateValeur: string;
}

export interface FiltreMouvements {
  onglet: Onglet;
  categorie?: Categorie;
  recherche?: string;
  page: number;
}

export interface TypeSaisi {
  code: string; libelle: string; famille: string; sens: Sens;
  /** Le type produit une pièce comptable : il lui faut alors un schéma en vigueur pour être validé (RGM-075). */
  genereEcriture: boolean;
  schema: boolean;
}

// ---------------------------------------------------------------------------------------------------------------
// Lecture

/** Types, listes du formulaire, comptes bancaires de la société, seuil de l'origine des fonds et séance ouverte. */
export async function optionsSaisie(ex: Executant) {
  const r = await requete(ex).input('scenario', sql.NVarChar(64), SCENARIO_SEUIL_ORIGINE).input('import', sql.NVarChar(64), MODE_IMPORT).query(`
    DECLARE @date DATE = COALESCE((SELECT TOP 1 date_seance FROM tenue.seance WHERE statut = N'OUVERTE'), CAST(GETDATE() AS DATE));
    SELECT ty.code, ty.libelle, ty.famille, ty.sens_especes AS sens, ty.genere_ecriture AS genereEcriture,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM compta.schema_comptable s WHERE s.id_type_operation = ty.id
                                    AND s.date_debut <= @date AND (s.date_fin IS NULL OR s.date_fin >= @date))
                     THEN 1 ELSE 0 END AS BIT) AS [schema]
    FROM referentiel.type_operation ty
    WHERE ty.actif = 1 AND (ty.code IN (N'APL', N'RTL') OR ${AUTRE('ty')})
    ORDER BY CASE ty.code WHEN N'APL' THEN 0 WHEN N'RTL' THEN 1 ELSE 2 END, ty.famille, ty.libelle;
    SELECT code_domaine AS domaine, code, libelle FROM referentiel.liste_valeur
    WHERE code_domaine IN (N'MODE_REGLEMENT', N'ORIGINE_FONDS') AND actif = 1
      AND NOT (code_domaine = N'MODE_REGLEMENT' AND code = @import)
    ORDER BY code_domaine, COALESCE(ordre, 2147483647), libelle;
    SELECT montant_seuil AS seuil FROM conformite.scenario_alerte
    WHERE code = @scenario AND actif = 1 AND montant_seuil IS NOT NULL;
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE';`);
  const [types, listes, seuil, seance] = r.recordsets as unknown as Record<string, unknown>[][];
  const de = (d: string) => listes!.filter((v) => v.domaine === d).map((v) => ({ code: v.code as string, libelle: v.libelle as string }));
  const dateSeance = seance!.length ? (seance![0]!.dateSeance as string) : undefined;
  return {
    types: types as unknown as TypeSaisi[],
    modesReglement: de('MODE_REGLEMENT'),
    originesFonds: de('ORIGINE_FONDS'),
    banques: (await listerBanques(ex, dateSeance)).filter((b) => b.actif).map((b) => ({
      id: b.id, libelle: b.libelle, sigle: b.sigle, compteGeneral: b.compteGeneral, libelleCompte: b.libelleCompte,
    })),
    seuilOrigineFonds: seuil!.length ? Number(seuil![0]!.seuil) : null,
    seance: dateSeance ? { id: seance![0]!.id as number, dateSeance } : null,
  };
}

const SITUATION = `
  CAST(ct.id AS INT) AS idCompteTitre, ct.numero, ct.intitule, ct.statut AS statutCompte,
  CAST(ce.id AS INT) AS idCompteEspeces, ce.numero AS numeroEspeces, ce.code_devise AS devise, ce.statut AS statutEspeces,
  ce.decouvert_autorise AS decouvertAutorise, ISNULL(ce.montant_decouvert, 0) AS montantDecouvert,
  ISNULL(se.solde, 0) AS solde, ISNULL(se.montant_bloque, 0) AS bloque, ISNULL(se.montant_disponible, 0) AS disponible,
  t.nom_ou_raison_sociale AS client, CAST(t.id AS INT) AS idTiers, c.resident`;
const JOINTURES_SITUATION = `
  JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
  LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers`;

interface Situation {
  idCompteTitre: number; numero: string; intitule: string; statutCompte: string;
  idCompteEspeces: number; numeroEspeces: string; devise: string; statutEspeces: string;
  decouvertAutorise: boolean; montantDecouvert: number; solde: number; bloque: number; disponible: number;
  client: string | null; idTiers: number | null; resident: boolean | null;
}

const versSituation = (l: Record<string, unknown>): Situation => ({
  ...(l as unknown as Situation),
  montantDecouvert: Number(l.montantDecouvert), solde: Number(l.solde), bloque: Number(l.bloque), disponible: Number(l.disponible),
});

/** Ce qu'un retrait peut prélever : le disponible, plus le découvert autorisé. */
const provision = (s: Situation) => s.disponible + (s.decouvertAutorise ? s.montantDecouvert : 0);

/** Comptes ouverts du lecteur sur lesquels saisir, avec solde, bloqué et disponible (EXF-141). */
export async function comptesSaisissables(ex: Executant, l: Lecteur, recherche?: string) {
  const r = await avecLecteur(requete(ex), l).input('motif', sql.NVarChar(200), contient(recherche)).query(`
    SELECT TOP 20 ${SITUATION}
    FROM tenue.compte_titre ct ${JOINTURES_SITUATION}
    WHERE ${compteVisible('ct')} AND ct.statut = N'OPERATIONNEL' AND ce.statut = N'OPERATIONNEL'
      AND (@motif IS NULL OR ct.numero LIKE @motif ESCAPE N'\\' OR ct.ancien_numero LIKE @motif ESCAPE N'\\'
           OR ct.intitule LIKE @motif ESCAPE N'\\' OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\')
    ORDER BY ct.numero`);
  return r.recordset.map((x) => {
    const s = versSituation(x);
    return { ...s, provision: provision(s) };
  });
}

/** Solde et provision d’un compte titre opérationnel, pour saisie ou virement interne. */
export async function situationCompteTitre(ex: Executant, l: Lecteur, idCompteTitre: number) {
  const s = await situation(ex, l, idCompteTitre, false);
  return { ...s, provision: provision(s) };
}

async function situation(ex: Executant, l: Lecteur, idCompteTitre: number, verrou: boolean): Promise<Situation> {
  const r = await avecLecteur(requete(ex), l).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT ${SITUATION}
    FROM tenue.compte_titre ct ${JOINTURES_SITUATION.replace('LEFT JOIN tenue.solde_especes se', `LEFT JOIN tenue.solde_especes se${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)}
    WHERE ct.id = @ct AND ${compteVisible('ct')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'COMPTE_INCONNU', 'Compte introuvable, ou sans compte espèces en francs CFA.');
  return versSituation(r.recordset[0]!);
}

const LISTE = `
  SELECT CAST(o.id AS INT) AS id, o.numero, ty.code AS type, ty.libelle AS typeLibelle, ty.sens_especes AS sens,
         ty.famille, tyc.libelle AS typeOrigineLibelle, o.statut,
         ${jour('o.date_operation', 'dateOperation')}, ${jour('o.date_valeur', 'dateValeur')},
         ct.numero AS compte, t.nom_ou_raison_sociale AS client, o.libelle, o.numero_piece AS numeroPiece,
         o.montant_net AS montant, rg.mode_reglement AS modeReglement, mr.libelle AS modeReglementLibelle,
         COALESCE(so.sigle, so.raison_sociale) AS banque,
         rg.origine_fonds AS origineFonds, ofd.libelle AS origineFondsLibelle, o.force, o.cree_par AS saisiPar,
         o.legacy_id_atlantis AS legacy,
         (SELECT COUNT(*) FROM tenue.etape_validation e WHERE e.id_operation = o.id AND e.statut <> N'SANS_OBJET') AS niveaux,
         (SELECT COUNT(*) FROM tenue.etape_validation e WHERE e.id_operation = o.id AND e.statut = N'VALIDEE') AS niveauxValides,
         (SELECT TOP 1 e.role_validateur FROM tenue.etape_validation e
          WHERE e.id_operation = o.id AND e.statut = N'EN_ATTENTE' ORDER BY e.niveau) AS roleAttendu,
         CAST(oc.id AS INT) AS idExtourneDe, oc.numero AS extourneDe,
         CAST(ox.id AS INT) AS idExtournePar, ox.numero AS extournePar, ox.statut AS extourneStatut
  FROM tenue.operation o
  JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
  JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
  LEFT JOIN tenue.operation oc ON oc.id = o.id_operation_contrepassee
  LEFT JOIN referentiel.type_operation tyc ON tyc.id = oc.id_type_operation
  OUTER APPLY (SELECT TOP 1 x.id, x.numero, x.statut FROM tenue.operation x WHERE x.id_operation_contrepassee = o.id) ox
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
  LEFT JOIN tenue.operation_reglement rg ON rg.id_operation = o.id
  LEFT JOIN referentiel.liste_valeur mr ON mr.code_domaine = N'MODE_REGLEMENT' AND mr.code = rg.mode_reglement
  LEFT JOIN referentiel.liste_valeur ofd ON ofd.code_domaine = N'ORIGINE_FONDS' AND ofd.code = rg.origine_fonds
  LEFT JOIN referentiel.societe so ON so.id = rg.id_societe`;

const versLigne = (l: Record<string, unknown>) => ({
  ...l,
  montant: Number(l.montant),
  extourne: estExtourne(l.type as string),
  repris: l.legacy != null,
  legacy: undefined,
});

/**
 * Onglets d'EXF-140 : en attente, rejetés (à corriger), validés (dont la reprise d'Atlantis), extournes validées,
 * annulés. Une extourne en attente, rejetée ou annulée est dans l'onglet de son statut. Le filtre par catégorie
 * range une extourne avec le mouvement qu'elle contre-passe.
 */
export async function listerMouvements(ex: Executant, l: Lecteur, f: FiltreMouvements) {
  const r = await avecLecteur(requete(ex), l)
    .input('onglet', sql.NVarChar(32), f.onglet)
    .input('categorie', sql.NVarChar(16), f.categorie ?? null)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
      WHERE ${DU_PERIMETRE('ty')}
        AND ((@onglet = N'VALIDEE' AND o.statut = N'VALIDEE' AND ty.code NOT IN (N'ANC', N'AND'))
             OR (@onglet = N'EXTOURNE' AND o.statut = N'VALIDEE' AND ty.code IN (N'ANC', N'AND'))
             OR (@onglet NOT IN (N'VALIDEE', N'EXTOURNE') AND o.statut = @onglet))
        AND ${DE_LA_CATEGORIE}
        AND ${compteVisible('ct')}
        AND (@motif IS NULL OR o.numero LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR o.libelle LIKE @motif ESCAPE N'\\'
             OR o.numero_piece LIKE @motif ESCAPE N'\\')
      ORDER BY o.date_operation DESC, o.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versLigne));
}

export async function compteursMouvements(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT x.onglet, COUNT(*) AS n
    FROM tenue.operation o
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    CROSS APPLY (SELECT CASE WHEN o.statut = N'VALIDEE' AND ty.code IN (N'ANC', N'AND') THEN N'EXTOURNE' ELSE o.statut END AS onglet) x
    WHERE ${DU_PERIMETRE('ty')} AND ${compteVisible('ct')}
    GROUP BY x.onglet`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.onglet as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((s) => [s, n[s] ?? 0])) as Record<Onglet, number>;
}

interface Operation {
  id: number; numero: string; type: string; sens: Sens; famille: string; statut: StatutMouvement; idSeance: number;
  idOrigine: number | null; typeOrigine: string | null;
  /** Celui du type, ou pour une extourne celui du mouvement extourné. */
  genereEcriture: boolean;
  dateOperation: string; dateValeur: string; libelle: string; numeroPiece: string | null; montant: number;
  idCompteTitre: number; idCompteEspeces: number; force: boolean; motifForcage: string | null;
  saisiPar: string; legacy: number | null;
  modeReglement: string | null; numeroCheque: string | null;
  idSociete: number | null; origineFonds: string | null;
  /** Compte de trésorerie de la banque à la date de l'opération ; sans banque ou sans correspondance, celui du schéma. */
  idCompteGeneralBanque: number | null;
}

async function lireOperation(ex: Executant, l: Lecteur, id: number, verrou = false): Promise<Operation> {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, ty.code AS type, ty.sens_especes AS sens, ty.famille, o.statut,
           CAST(o.id_seance AS INT) AS idSeance,
           CASE WHEN tyo.id IS NULL THEN ty.genere_ecriture ELSE tyo.genere_ecriture END AS genereEcriture,
           ${jour('o.date_operation', 'dateOperation')}, ${jour('o.date_valeur', 'dateValeur')}, o.libelle,
           o.numero_piece AS numeroPiece, o.montant_net AS montant, CAST(o.id_compte_titre AS INT) AS idCompteTitre,
           CAST(o.id_compte_especes AS INT) AS idCompteEspeces, o.force, o.motif_forcage AS motifForcage,
           o.cree_par AS saisiPar, o.legacy_id_atlantis AS legacy,
           rg.mode_reglement AS modeReglement, rg.numero_cheque AS numeroCheque,
           CAST(rg.id_societe AS INT) AS idSociete, rg.origine_fonds AS origineFonds,
           CAST(aff.id_compte_general AS INT) AS idCompteGeneralBanque,
           CAST(o.id_operation_contrepassee AS INT) AS idOrigine, tyo.code AS typeOrigine
    FROM tenue.operation o ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    LEFT JOIN tenue.operation_reglement rg ON rg.id_operation = o.id
    LEFT JOIN referentiel.societe sb ON sb.id = rg.id_societe
    OUTER APPLY (SELECT TOP (1) a.id_compte_general FROM compta.affectation_comptable a
                 WHERE a.axe = N'BANQUE' AND a.valeur_axe = sb.code AND a.date_debut <= o.date_operation
                   AND (a.date_fin IS NULL OR a.date_fin >= o.date_operation)
                 ORDER BY a.date_debut DESC) aff
    LEFT JOIN tenue.operation oo ON oo.id = o.id_operation_contrepassee
    LEFT JOIN referentiel.type_operation tyo ON tyo.id = oo.id_type_operation
    WHERE o.id = @id AND ${DU_PERIMETRE('ty')} AND ${compteVisible('ct')}`);
  const op = r.recordset[0];
  if (!op) throw new ErreurMetier(404, 'OPERATION_INCONNUE', 'Mouvement introuvable.');
  return { ...op, montant: Number(op.montant) } as Operation;
}

/** Ordre de virement bancaire qui règle le retrait (RGM-034), s'il y en a un. */
async function ordreDuRetrait(ex: Executant, idOperation: number) {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero FROM tenue.ordre_virement_bancaire_ligne l
    JOIN tenue.ordre_virement_bancaire o ON o.id = l.id_ordre_virement_bancaire
    WHERE l.id_operation = @op`);
  return (r.recordset[0] as { id: number; numero: string } | undefined) ?? null;
}

/** Un retrait réglé par un ordre de virement (EXF-146) se valide, se rejette, se corrige ou s'annule avec son ordre. */
async function refuserSiOrdre(ex: Executant, idOperation: number) {
  const ordre = await ordreDuRetrait(ex, idOperation);
  if (ordre) {
    throw new ErreurMetier(409, 'RETRAIT_D_UN_ORDRE',
      `Ce retrait est réglé par l’ordre de virement ${ordre.numero} : il se traite depuis l’ordre (Opérations › Ordres de virement bancaire).`);
  }
}

interface Etape { niveau: number; role: string; statut: string; validePar: number | null; motif: string | null }

async function lireEtapes(ex: Executant, idOperation: number): Promise<Etape[]> {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).query(`
    SELECT CAST(niveau AS INT) AS niveau, role_validateur AS role, statut, CAST(valide_par AS INT) AS validePar, motif
    FROM tenue.etape_validation WHERE id_operation = @op ORDER BY niveau`);
  return r.recordset as Etape[];
}

/** Fiche d'un mouvement : opération, règlement, étapes de validation, pièce comptable et action possible pour le lecteur. */
export async function ficheMouvement(ex: Executant, l: Lecteur, id: number) {
  const op = await lireOperation(ex, l, id);
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    ${LISTE} WHERE o.id = @id;
    SELECT CAST(e.niveau AS INT) AS niveau, e.role_validateur AS role, p.intitule AS roleLibelle, e.statut, e.motif,
           CONVERT(CHAR(19), e.valide_le, 126) AS le, u.login, CONCAT(u.prenom, N' ', u.nom) AS nom
    FROM tenue.etape_validation e
    LEFT JOIN securite.profil p ON p.code = e.role_validateur
    LEFT JOIN securite.utilisateur u ON u.id = e.valide_par
    WHERE e.id_operation = @id ORDER BY e.niveau;
    SELECT e.numero, j.code AS journal, ${jour('e.date_ecriture', 'dateEcriture')}, e.statut,
           cg.numero AS compte, cg.libelle AS compteLibelle, ti.nom_ou_raison_sociale AS tiers, l.debit, l.credit, l.libelle
    FROM compta.ecriture_entete e
    JOIN compta.journal j ON j.id = e.id_journal
    JOIN compta.ecriture_ligne l ON l.id_ecriture_entete = e.id
    JOIN compta.compte_general cg ON cg.id = l.id_compte_general
    LEFT JOIN referentiel.tiers ti ON ti.id = l.id_tiers
    WHERE e.id_operation = @id ORDER BY e.id, l.id;
    SELECT CONVERT(CHAR(19), j.survenu_le, 126) AS le, j.action, u.login, j.detail
    FROM securite.evenement_audit j LEFT JOIN securite.utilisateur u ON u.id = j.id_utilisateur
    WHERE j.entite = N'tenue.operation' AND j.id_entite = @id ORDER BY j.id;`);
  const [ligne, etapes, piece, historique] = r.recordsets as unknown as Record<string, unknown>[][];
  const situationCompte = await situation(ex, l, op.idCompteTitre, false);
  const ordreVirement = await ordreDuRetrait(ex, op.id);
  let action: { niveau: number; role: string } | null = null;
  let refus: string | null = null;
  if (op.statut === 'EN_ATTENTE' && ordreVirement) {
    refus = `Réglé par l’ordre de virement ${ordreVirement.numero} : il se valide depuis l’ordre.`;
  } else if (op.statut === 'EN_ATTENTE') {
    try {
      action = await controlerValideur(ex, l.idUtilisateur, op, await lireEtapes(ex, op.id));
    } catch (e) {
      if (!(e instanceof ErreurMetier)) throw e;
      refus = e.message;
    }
  }
  return {
    mouvement: versLigne(ligne![0]!),
    reglement: {
      modeReglement: op.modeReglement, numeroCheque: op.numeroCheque,
      idBanque: op.idSociete, origineFonds: op.origineFonds,
    },
    forcage: op.force ? { motif: op.motifForcage } : null,
    compte: { ...situationCompte, provision: provision(situationCompte) },
    etapes: etapes!,
    piece: piece!.length
      ? {
          numero: piece![0]!.numero, journal: piece![0]!.journal, dateEcriture: piece![0]!.dateEcriture, statut: piece![0]!.statut,
          lignes: piece!.map((x) => ({
            compte: x.compte, compteLibelle: x.compteLibelle, tiers: x.tiers, libelle: x.libelle,
            debit: Number(x.debit), credit: Number(x.credit),
          })),
        }
      : null,
    historique: historique!.map((h) => ({ ...h, detail: h.detail ? JSON.parse(h.detail as string) : null })),
    validation: { possible: action, refus },
    ordreVirement,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Contrôles de saisie

interface Controle {
  situation: Situation;
  idSociete: number | null;
  type: TypeSaisi;
}

async function controlerSaisie(tx: sql.Transaction, l: Lecteur, s: SaisieMouvement, idOperation: number | null): Promise<Controle> {
  const options = await optionsSaisie(tx);
  const type = options.types.find((t) => t.code === s.type);
  if (!type) throw new ErreurMetier(400, 'TYPE_INCONNU', 'Type de mouvement inconnu, désactivé ou non saisissable.');
  if (type.genereEcriture && !type.schema) {
    throw new ErreurMetier(409, 'SCHEMA_COMPTABLE_ABSENT',
      `« ${type.libelle} » n’a pas encore de schéma comptable : il ne pourrait pas être validé (RGM-075). La comptabilité le définit d’abord.`);
  }
  if (!options.modesReglement.some((m) => m.code === s.modeReglement)) {
    throw new ErreurMetier(400, 'MODE_REGLEMENT_INCONNU', 'Mode de règlement inconnu ou désactivé.');
  }
  const frais = type.famille === 'FRAIS';
  if (frais !== (s.modeReglement === MODE_PRELEVEMENT)) {
    throw new ErreurMetier(400, 'MODE_REGLEMENT_INVALIDE', frais
      ? 'Des frais se prélèvent sur le compte du client : mode de règlement « Prélèvement ».'
      : 'Le prélèvement est réservé aux frais : choisissez espèce, chèque ou virement.');
  }
  if ((frais || s.modeReglement === 'ESP') && s.idBanque != null) {
    throw new ErreurMetier(400, 'BANQUE_SANS_OBJET', frais
      ? 'Des frais prélevés sur le compte ne passent par aucune banque.'
      : 'Un règlement en espèces passe par la caisse, pas par une banque.');
  }
  if (s.modeReglement === 'CHQ' && !s.numeroCheque) {
    throw new ErreurMetier(400, 'NUMERO_CHEQUE_MANQUANT', 'Le numéro du chèque est obligatoire pour un règlement par chèque.');
  }
  if (s.idBanque != null) {
    const banque = options.banques.find((b) => b.id === s.idBanque);
    if (!banque) throw new ErreurMetier(400, 'BANQUE_INCONNUE', 'Banque inconnue ou désactivée dans la liste des sociétés.');
    if (banque.compteGeneral == null) {
      throw new ErreurMetier(409, 'BANQUE_SANS_COMPTE_GENERAL',
        `La comptabilité n’a pas encore relié ${banque.sigle ?? banque.libelle} à un compte de trésorerie : ` +
        'l’écriture ne pourrait pas être passée (Paramètres SDB, onglet Banques).');
    }
  } else if (s.modeReglement !== 'ESP' && !frais) {
    throw new ErreurMetier(400, 'BANQUE_MANQUANTE', 'Choisissez la banque : seul un règlement en espèces passe par la caisse.');
  }
  const idSociete = s.idBanque;
  if (s.origineFonds != null && !options.originesFonds.some((o) => o.code === s.origineFonds)) {
    throw new ErreurMetier(400, 'ORIGINE_FONDS_INCONNUE', 'Origine des fonds inconnue ou désactivée.');
  }
  if (s.type === 'APL' && s.origineFonds == null && options.seuilOrigineFonds != null && s.montant >= options.seuilOrigineFonds) {
    throw refusAlerte('ALR-030', new ErreurMetier(400, 'ORIGINE_FONDS_OBLIGATOIRE',
      `L’origine des fonds est obligatoire à partir de ${options.seuilOrigineFonds.toLocaleString('fr-FR')} FCFA (RGM-031).`));
  }

  const sit = await situation(tx, l, s.idCompteTitre, true);
  if (sit.statutCompte !== 'OPERATIONNEL' || sit.statutEspeces !== 'OPERATIONNEL') {
    throw new ErreurMetier(409, 'COMPTE_INDISPONIBLE', 'Le compte n’est pas opérationnel : aucune opération n’y est acceptée (RGM-026).');
  }
  await controlerInterdiction(tx, s.idCompteTitre, s.type, await jourDeReference(tx));
  if (idOperation != null) {
    // À la correction, le blocage de ce retrait ne compte pas contre lui-même.
    const b = await requete(tx).input('op', sql.BigInt, idOperation).input('origine', sql.NVarChar(64), ORIGINE_BLOCAGE).query(`
      SELECT ISNULL(SUM(montant_bloque), 0) AS m FROM tenue.blocage_especes
      WHERE type_origine = @origine AND id_origine = @op AND actif = 1`);
    sit.disponible += Number(b.recordset[0]!.m);
  }
  return { situation: sit, idSociete, type };
}

function controlerProvision(sit: Situation, montant: number, force: boolean) {
  if (force || montant <= provision(sit)) return;
  throw refusAlerte('ALR-024', new ErreurMetier(422, 'PROVISION_INSUFFISANTE',
    `Provision insuffisante : le débit de ${montant.toLocaleString('fr-FR')} FCFA dépasse le disponible du compte ` +
    `(${provision(sit).toLocaleString('fr-FR')} FCFA, ACC-002).`));
}

/**
 * Niveaux et rôles de validation : règle en vigueur au plus haut seuil atteint, sinon double validation.
 * Un seul niveau revient au profil de la règle (Q-19 : à l'ouverture, le back office saisit, le middle office valide).
 */
async function circuitValidation(tx: sql.Transaction, type: string, montant: number, date: string) {
  const r = await requete(tx)
    .input('type', sql.NVarChar(64), type)
    .input('montant', sql.Decimal(18, 4), montant)
    .input('date', sql.Date, date).query(`
      SELECT TOP 1 pv.nombre_niveaux AS niveaux, p.code AS profil
      FROM securite.politique_validation pv
      JOIN referentiel.type_operation t ON t.id = pv.id_type_operation
      LEFT JOIN securite.profil p ON p.id = pv.id_profil_requis
      WHERE t.code = @type AND pv.montant_seuil <= @montant
        AND pv.date_debut <= @date AND (pv.date_fin IS NULL OR pv.date_fin >= @date)
      ORDER BY pv.montant_seuil DESC`);
  const regle = r.recordset[0] as { niveaux: number; profil: string | null } | undefined;
  const niveaux = Math.max(1, regle?.niveaux ?? NIVEAUX_PAR_DEFAUT);
  return Array.from({ length: niveaux }, (_, i) =>
    i === niveaux - 1 ? (regle?.profil ?? PROFIL_NIVEAUX_SUIVANTS) : i === 0 ? PROFIL_PREMIER_NIVEAU : PROFIL_NIVEAUX_SUIVANTS);
}

async function poserEtapes(tx: sql.Transaction, auteur: Auteur, idOperation: number, roles: string[]) {
  await requete(tx).input('op', sql.BigInt, idOperation).input('n', sql.TinyInt, roles.length).input('auteur', sql.NVarChar(128), auteur.login)
    .query(`
      UPDATE tenue.etape_validation
      SET statut = CASE WHEN niveau > @n THEN N'SANS_OBJET' ELSE N'EN_ATTENTE' END, valide_par = NULL, valide_le = NULL,
          motif = NULL, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op`);
  for (const [i, role] of roles.entries()) {
    await requete(tx).input('op', sql.BigInt, idOperation).input('niveau', sql.TinyInt, i + 1)
      .input('role', sql.NVarChar(64), role).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.etape_validation SET role_validateur = @role WHERE id_operation = @op AND niveau = @niveau;
        IF @@ROWCOUNT = 0
          INSERT INTO tenue.etape_validation (id_operation, niveau, role_validateur, statut, cree_par)
          VALUES (@op, @niveau, @role, N'EN_ATTENTE', @auteur);`);
  }
}

async function reserver(tx: sql.Transaction, auteur: Auteur, op: { id: number; numero: string }, idCompteEspeces: number, montant: number | null) {
  await requete(tx).input('op', sql.BigInt, op.id).input('origine', sql.NVarChar(64), ORIGINE_BLOCAGE)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.blocage_especes SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE type_origine = @origine AND id_origine = @op AND actif = 1`);
  if (montant != null) {
    await requete(tx).input('ce', sql.BigInt, idCompteEspeces).input('m', sql.Decimal(18, 4), montant)
      .input('motif', sql.NVarChar(255), `Débit ${op.numero} en attente de validation`)
      .input('origine', sql.NVarChar(64), ORIGINE_BLOCAGE).input('op', sql.BigInt, op.id)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.blocage_especes (id_compte_especes, montant_bloque, motif, type_origine, id_origine, cree_par)
        VALUES (@ce, @m, @motif, @origine, @op, @auteur)`);
  }
  await recalculerSoldeEspeces(tx, idCompteEspeces);
}

async function ecrireReglement(tx: sql.Transaction, auteur: Auteur, idOperation: number, s: SaisieMouvement, idSociete: number | null) {
  await requete(tx)
    .input('op', sql.BigInt, idOperation)
    .input('mode', sql.NVarChar(64), s.modeReglement)
    .input('societe', sql.BigInt, idSociete)
    .input('cheque', sql.NVarChar(64), s.modeReglement === 'CHQ' ? s.numeroCheque : null)
    .input('origine', sql.NVarChar(64), s.origineFonds)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.operation_reglement
      SET mode_reglement = @mode, id_societe = @societe, numero_cheque = @cheque, id_compte_bancaire_etablissement = NULL,
          origine_fonds = @origine, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op;
      IF @@ROWCOUNT = 0
        INSERT INTO tenue.operation_reglement (id_operation, mode_reglement, id_societe, numero_cheque, origine_fonds, cree_par)
        VALUES (@op, @mode, @societe, @cheque, @origine, @auteur);`);
}

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

// ---------------------------------------------------------------------------------------------------------------
// Saisie, correction, annulation

/**
 * Saisie d'un mouvement (EXF-141). forcage : seulement pour un utilisateur qui a le droit de forcer ; il n'est
 * retenu que pour un débit qui dépasse la provision.
 */
/** origine : le lot d'un fichier importé (EXF-144) ; le mouvement suit alors le même circuit, canal IMPORT. */
export async function saisirMouvement(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieMouvement, forcage: string | null, origine?: { idLot: number },
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const idSeance = await idSeanceOuverte(tx);
  const seance = await requete(tx).input('s', sql.BigInt, idSeance).query(`SELECT ${jour('date_seance', 'd')} FROM tenue.seance WHERE id = @s`);
  const dateOperation = seance.recordset[0]!.d as string;
  const { situation: sit, idSociete, type } = await controlerSaisie(tx, l, s, null);
  const debit = type.sens === 'DEBIT';
  if (forcage != null && !(debit && s.montant > provision(sit))) forcage = null;
  if (debit) controlerProvision(sit, s.montant, forcage != null);

  const numero = await prochainNumero(tx, PREFIXE_NUMERO, Number(dateOperation.slice(0, 4)), auteur.login);
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(64), s.type)
    .input('seance', sql.BigInt, idSeance)
    .input('dop', sql.Date, dateOperation)
    .input('dv', sql.Date, s.dateValeur)
    .input('libelle', sql.NVarChar(255), s.libelle)
    .input('piece', sql.NVarChar(64), s.numeroPiece)
    .input('ct', sql.BigInt, sit.idCompteTitre)
    .input('ce', sql.BigInt, sit.idCompteEspeces)
    .input('m', sql.Decimal(18, 4), s.montant)
    .input('force', sql.Bit, forcage != null)
    .input('forcePar', sql.BigInt, forcage != null ? idUtilisateur : null)
    .input('motifForcage', sql.NVarChar(500), forcage)
    .input('canal', sql.NVarChar(32), origine ? 'IMPORT' : 'GUICHET')
    .input('lot', sql.BigInt, origine?.idLot ?? null)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle,
                                   numero_piece, id_compte_titre, id_compte_especes, montant_brut, total_frais, montant_net,
                                   code_devise, canal, id_lot_import, force, force_par, motif_forcage, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @dop, @dv, N'EN_ATTENTE', @libelle, @piece, @ct, @ce, @m, 0, @m, N'XAF', @canal, @lot,
             @force, @forcePar, @motifForcage, @auteur
      FROM referentiel.type_operation t WHERE t.code = @type;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  await ecrireReglement(tx, auteur, id, s, idSociete);
  const roles = await circuitValidation(tx, s.type, s.montant, dateOperation);
  await poserEtapes(tx, auteur, id, roles);
  if (debit) await reserver(tx, auteur, { id, numero }, sit.idCompteEspeces, s.montant);
  await annoncerEtape(tx, auteur, 'MOUVEMENT_ESPECES', id, id);

  await auditer(tx, {
    idUtilisateur, action: 'MOUVEMENT_ESPECES_SAISI', entite: 'tenue.operation', idEntite: id, idSeance,
    idConnexion: auteur.idConnexion,
    detail: { numero, type: s.type, montant: s.montant, niveaux: roles.length, ...(forcage ? { forcage } : {}) },
  });
  return { id, numero, statut: 'EN_ATTENTE' as const, niveaux: roles.length, force: forcage != null };
}

/**
 * Saisie par lot des autres mouvements (onglet Autres mouvements d'EXF-140) : chaque ligne devient un mouvement qui
 * suit son propre circuit. Tout ou rien : une ligne refusée refuse le lot, en la désignant. Les lignes d'un même
 * compte se suivent : chaque débit réserve son montant avant le contrôle de la ligne suivante.
 */
export async function saisirLot(tx: sql.Transaction, auteur: Auteur, l: Lecteur, lignes: SaisieMouvement[], forcage: string | null) {
  const mouvements = [];
  for (const [i, s] of lignes.entries()) {
    try {
      mouvements.push(await saisirMouvement(tx, auteur, l, s, forcage));
    } catch (e) {
      if (e instanceof ErreurMetier) throw new ErreurMetier(e.statut, e.code, `Ligne ${i + 1} : ${e.message}`, e.details);
      throw e;
    }
  }
  return { mouvements };
}

/** Correction par son auteur d'un mouvement rejeté, ou en attente sans validation : le circuit repart du premier niveau. */
export async function corrigerMouvement(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, s: SaisieMouvement) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const op = await lireOperation(tx, l, id, true);
  await refuserSiOrdre(tx, id);
  if (op.saisiPar !== auteur.login) throw new ErreurMetier(403, 'CORRECTION_INTERDITE', 'Seul l’auteur de la saisie la corrige.');
  if (op.idOrigine != null) {
    throw new ErreurMetier(409, 'CORRECTION_INTERDITE', 'Une extourne ne se corrige pas : annulez-la, puis extournez à nouveau le mouvement.');
  }
  const etapes = await lireEtapes(tx, id);
  const entame = etapes.some((e) => e.statut === 'VALIDEE');
  if (op.statut !== 'REJETEE' && !(op.statut === 'EN_ATTENTE' && !entame)) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seul un mouvement rejeté, ou en attente sans aucune validation, se corrige.');
  }
  if (s.type !== op.type || s.idCompteTitre !== op.idCompteTitre) {
    throw new ErreurMetier(400, 'CORRECTION_INTERDITE', 'Le type et le compte ne se corrigent pas : annulez et saisissez à nouveau.');
  }
  const { situation: sit, idSociete } = await controlerSaisie(tx, l, s, id);
  if (op.sens === 'DEBIT') controlerProvision(sit, s.montant, op.force);

  await requete(tx)
    .input('id', sql.BigInt, id)
    .input('dv', sql.Date, s.dateValeur)
    .input('libelle', sql.NVarChar(255), s.libelle)
    .input('piece', sql.NVarChar(64), s.numeroPiece)
    .input('m', sql.Decimal(18, 4), s.montant)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.operation
      SET statut = N'EN_ATTENTE', date_valeur = @dv, libelle = @libelle, numero_piece = @piece, montant_brut = @m,
          montant_net = @m, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  await ecrireReglement(tx, auteur, id, s, idSociete);
  const roles = await circuitValidation(tx, s.type, s.montant, op.dateOperation);
  await poserEtapes(tx, auteur, id, roles);
  if (op.sens === 'DEBIT') await reserver(tx, auteur, op, op.idCompteEspeces, s.montant);
  await annoncerEtape(tx, auteur, 'MOUVEMENT_ESPECES', id, id);

  await auditer(tx, {
    idUtilisateur, action: 'MOUVEMENT_ESPECES_CORRIGE', entite: 'tenue.operation', idEntite: id, idSeance: op.idSeance,
    idConnexion: auteur.idConnexion,
    detail: { numero: op.numero, avant: { montant: op.montant, libelle: op.libelle }, apres: { montant: s.montant, libelle: s.libelle } },
  });
  return { id, numero: op.numero, statut: 'EN_ATTENTE' as const, niveaux: roles.length };
}

/** Annulation d'un mouvement non validé, motivée (RGM-032). Un mouvement validé se contre-passe (RGM-033). */
export async function annulerMouvement(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string, depuisOrdre = false,
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const op = await lireOperation(tx, l, id, true);
  if (!depuisOrdre) await refuserSiOrdre(tx, id);
  if (op.statut === 'VALIDEE') {
    throw new ErreurMetier(409, 'OPERATION_VALIDEE', 'Un mouvement validé ne s’annule pas : il s’extourne (RGM-033).');
  }
  if (op.statut === 'ANNULEE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Le mouvement est déjà annulé.');
  // Une extourne annulée libère son mouvement d'origine (une seule contre-passation par opération) ;
  // elle garde son numéro en référence.
  await requete(tx).input('id', sql.BigInt, id).input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login)
    .query(`
      UPDATE tenue.operation SET statut = N'ANNULEE', motif_annulation = @motif, id_operation_contrepassee = NULL,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id;
      UPDATE tenue.etape_validation SET statut = N'SANS_OBJET', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @id AND statut = N'EN_ATTENTE';`);
  if (op.sens === 'DEBIT') await reserver(tx, auteur, op, op.idCompteEspeces, null);
  await clore(tx, 'MOUVEMENT_ESPECES', id);
  await auditer(tx, {
    idUtilisateur, action: 'MOUVEMENT_ESPECES_ANNULE', entite: 'tenue.operation', idEntite: id, idSeance: op.idSeance,
    idConnexion: auteur.idConnexion, detail: { numero: op.numero, motif },
  });
  return { id, numero: op.numero, statut: 'ANNULEE' as const };
}

/** Forçage d'un mouvement en attente (RGM-004) : lève le contrôle de provision, ne remplace aucun valideur. */
export async function forcerMouvement(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const op = await lireOperation(tx, l, id, true);
  if (op.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seul un mouvement en attente se force.');
  if (op.sens !== 'DEBIT') throw new ErreurMetier(409, 'FORCAGE_SANS_OBJET', 'Un crédit au compte ne demande aucun forçage.');
  if (op.force) throw new ErreurMetier(409, 'DEJA_FORCE', 'Le mouvement est déjà forcé.');
  if (op.saisiPar === auteur.login) {
    throw refusAlerte('ALR-011', new ErreurMetier(403, 'FORCAGE_INTERDIT', 'L’auteur de la saisie ne force pas son propre mouvement.'));
  }
  await requete(tx).input('id', sql.BigInt, id).input('u', sql.BigInt, idUtilisateur).input('motif', sql.NVarChar(500), motif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.operation SET force = 1, force_par = @u, motif_forcage = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur, action: 'MOUVEMENT_ESPECES_FORCE', entite: 'tenue.operation', idEntite: id, idSeance: op.idSeance,
    idConnexion: auteur.idConnexion, detail: { numero: op.numero, motif },
  });
  return { id, numero: op.numero, statut: op.statut, force: true };
}

/**
 * Extourne d'un mouvement validé (RGM-033, onglet Extournes d'EXF-140) : une opération nouvelle, de sens contraire,
 * pour le montant entier, rattachée au mouvement. Elle suit le circuit de validation du mouvement extourné ; à sa
 * dernière validation, le compte est mouvementé en sens inverse et la pièce d'origine est contre-passée.
 * Une extourne qui débite le compte (extourne d'apport) est contrôlée et réservée comme un retrait.
 */
export async function extournerMouvement(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string, forcage: string | null,
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const idSeance = await idSeanceOuverte(tx);
  const origine = await lireOperation(tx, l, id, true);
  if (estExtourne(origine.type)) {
    throw new ErreurMetier(409, 'EXTOURNE_INTERDITE', 'Une extourne ne s’extourne pas : saisissez un nouveau mouvement.');
  }
  if (origine.statut !== 'VALIDEE') {
    throw new ErreurMetier(409, 'OPERATION_NON_VALIDEE', 'Seul un mouvement validé s’extourne ; un mouvement en attente s’annule.');
  }
  const evenement = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT e.numero FROM tenue.evenement_valeur_detail d JOIN tenue.evenement_valeur e ON e.id = d.id_evenement_valeur
    WHERE d.id_operation = @id`);
  if (evenement.recordset.length) {
    throw new ErreurMetier(409, 'EXTOURNE_INTERDITE',
      `Ce versement vient de l’événement ${evenement.recordset[0]!.numero as string} : il ne s’extourne pas seul, avec sa jambe titres.`);
  }
  const deja = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT numero, statut FROM tenue.operation WHERE id_operation_contrepassee = @id`);
  if (deja.recordset.length) {
    const x = deja.recordset[0] as { numero: string; statut: string };
    throw new ErreurMetier(409, 'EXTOURNE_EXISTANTE',
      x.statut === 'VALIDEE' ? `Le mouvement est déjà extourné (${x.numero}).` : `Une extourne est déjà en cours (${x.numero}).`);
  }
  const seance = await requete(tx).input('s', sql.BigInt, idSeance).query(`SELECT ${jour('date_seance', 'd')} FROM tenue.seance WHERE id = @s`);
  const dateOperation = seance.recordset[0]!.d as string;
  const type = EXTOURNE_DU_SENS[origine.sens];
  const debit = origine.sens === 'CREDIT';

  const sit = await situation(tx, l, origine.idCompteTitre, true);
  if (sit.statutCompte !== 'OPERATIONNEL' || sit.statutEspeces !== 'OPERATIONNEL') {
    throw new ErreurMetier(409, 'COMPTE_INDISPONIBLE', 'Le compte n’est pas opérationnel : aucune opération n’y est acceptée (RGM-026).');
  }
  if (forcage != null && !(debit && origine.montant > provision(sit))) forcage = null;
  if (debit) controlerProvision(sit, origine.montant, forcage != null);

  const numero = await prochainNumero(tx, PREFIXE_NUMERO, Number(dateOperation.slice(0, 4)), auteur.login);
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(64), type)
    .input('seance', sql.BigInt, idSeance)
    .input('dop', sql.Date, dateOperation)
    .input('dv', sql.Date, origine.dateValeur)
    .input('libelle', sql.NVarChar(255), `Extourne de ${origine.numero} : ${motif}`.slice(0, 255))
    .input('piece', sql.NVarChar(64), origine.numeroPiece)
    .input('reference', sql.NVarChar(64), origine.numero)
    .input('ct', sql.BigInt, origine.idCompteTitre)
    .input('ce', sql.BigInt, origine.idCompteEspeces)
    .input('m', sql.Decimal(18, 4), origine.montant)
    .input('force', sql.Bit, forcage != null)
    .input('forcePar', sql.BigInt, forcage != null ? idUtilisateur : null)
    .input('motifForcage', sql.NVarChar(500), forcage)
    .input('origine', sql.BigInt, origine.id)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle,
                                   numero_piece, reference, id_compte_titre, id_compte_especes, montant_brut, total_frais,
                                   montant_net, code_devise, canal, force, force_par, motif_forcage, id_operation_contrepassee,
                                   cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @dop, @dv, N'EN_ATTENTE', @libelle, @piece, @reference, @ct, @ce, @m, 0, @m, N'XAF',
             N'GUICHET', @force, @forcePar, @motifForcage, @origine, @auteur
      FROM referentiel.type_operation t WHERE t.code = @type;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idExtourne = Number(ins.recordset[0]!.id);
  await requete(tx).input('op', sql.BigInt, idExtourne).input('origine', sql.BigInt, origine.id)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO tenue.operation_reglement (id_operation, mode_reglement, id_societe, numero_cheque,
                                             id_compte_bancaire_etablissement, origine_fonds, cree_par)
      SELECT @op, mode_reglement, id_societe, numero_cheque, id_compte_bancaire_etablissement, origine_fonds, @auteur
      FROM tenue.operation_reglement WHERE id_operation = @origine`);
  const roles = await circuitValidation(tx, origine.type, origine.montant, dateOperation);
  await poserEtapes(tx, auteur, idExtourne, roles);
  if (debit) await reserver(tx, auteur, { id: idExtourne, numero }, origine.idCompteEspeces, origine.montant);
  await annoncerEtape(tx, auteur, 'MOUVEMENT_ESPECES', idExtourne, idExtourne);

  await auditer(tx, {
    idUtilisateur, action: 'MOUVEMENT_ESPECES_EXTOURNE_SAISIE', entite: 'tenue.operation', idEntite: idExtourne, idSeance,
    idConnexion: auteur.idConnexion,
    detail: { numero, extourne: origine.numero, montant: origine.montant, motif, ...(forcage ? { forcage } : {}) },
  });
  return { id: idExtourne, numero, statut: 'EN_ATTENTE' as const, niveaux: roles.length, extourne: origine.numero };
}

// ---------------------------------------------------------------------------------------------------------------
// Validation

/**
 * Le valideur du niveau en attente : il porte aujourd'hui le rôle du niveau, n'est pas l'auteur de la saisie
 * (seul à la corriger), et n'a validé aucun autre niveau de l'opération (RGM-001, RGM-002).
 */
async function controlerValideur(ex: Executant, idUtilisateur: number, op: Operation, etapes: Etape[]) {
  const etape = etapes.find((e) => e.statut === 'EN_ATTENTE');
  if (!etape) throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Aucun niveau de validation n’est en attente.');
  const u = await requete(ex).input('u', sql.BigInt, idUtilisateur).input('role', sql.NVarChar(32), etape.role).query(`
    SELECT u.login,
           CASE WHEN EXISTS (SELECT 1 FROM securite.utilisateur_profil up JOIN securite.profil p ON p.id = up.id_profil
                             WHERE up.id_utilisateur = u.id AND p.code = @role
                               AND up.date_debut <= CAST(GETDATE() AS DATE)
                               AND (up.date_fin IS NULL OR up.date_fin >= CAST(GETDATE() AS DATE))) THEN 1 ELSE 0 END AS porteRole,
           (SELECT intitule FROM securite.profil WHERE code = @role) AS roleLibelle
    FROM securite.utilisateur u WHERE u.id = @u`);
  const v = u.recordset[0] as { login: string; porteRole: number; roleLibelle: string | null } | undefined;
  if (!v) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  if (op.saisiPar === v.login) {
    throw refusAlerte('ALR-011', new ErreurMetier(403, 'VALIDATION_INTERDITE', 'L’auteur de la saisie ne valide pas son propre mouvement (RGM-001).'));
  }
  if (etapes.some((e) => e.statut === 'VALIDEE' && e.validePar === idUtilisateur)) {
    throw new ErreurMetier(403, 'VALIDATION_INTERDITE', 'Vous avez déjà validé un niveau de ce mouvement : un autre valideur est requis.');
  }
  if (!v.porteRole) {
    throw new ErreurMetier(403, 'ROLE_VALIDATEUR_REQUIS',
      `Le niveau ${etape.niveau} se valide avec le rôle ${v.roleLibelle ?? etape.role}.`);
  }
  return { niveau: etape.niveau, role: etape.role };
}

/** Niveau que le lecteur peut valider sur un mouvement en attente, ou la raison du refus. */
export async function validationPossible(ex: Executant, l: Lecteur, id: number) {
  const op = await lireOperation(ex, l, id);
  if (op.statut !== 'EN_ATTENTE') return { possible: null, refus: null };
  try {
    return { possible: await controlerValideur(ex, l.idUtilisateur, op, await lireEtapes(ex, id)), refus: null };
  } catch (e) {
    if (!(e instanceof ErreurMetier)) throw e;
    return { possible: null, refus: e.message };
  }
}

export async function validerMouvement(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, depuisOrdre = false) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const op = await lireOperation(tx, l, id, true);
  if (!depuisOrdre) await refuserSiOrdre(tx, id);
  if (op.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Le mouvement n’est pas en attente de validation.');
  const etapes = await lireEtapes(tx, id);
  const { niveau } = await controlerValideur(tx, idUtilisateur, op, etapes);
  const dernier = !etapes.some((e) => e.statut === 'EN_ATTENTE' && e.niveau > niveau);

  let piece: { id: number; numero: string } | null = null;
  if (dernier) {
    const sit = await situation(tx, l, op.idCompteTitre, true);
    if (sit.statutCompte !== 'OPERATIONNEL' || sit.statutEspeces !== 'OPERATIONNEL') {
      throw new ErreurMetier(409, 'COMPTE_INDISPONIBLE', 'Le compte n’est plus opérationnel : le mouvement doit être annulé (RGM-026).');
    }
    await controlerInterdictionOperation(tx, id);
    const debit = op.sens === 'DEBIT';
    if (debit) {
      const b = await requete(tx).input('op', sql.BigInt, id).input('origine', sql.NVarChar(64), ORIGINE_BLOCAGE).query(`
        SELECT ISNULL(SUM(montant_bloque), 0) AS m FROM tenue.blocage_especes WHERE type_origine = @origine AND id_origine = @op AND actif = 1`);
      sit.disponible += Number(b.recordset[0]!.m);
      controlerProvision(sit, op.montant, op.force);
    }
    await requete(tx)
      .input('op', sql.BigInt, id)
      .input('seance', sql.BigInt, op.idSeance)
      .input('ce', sql.BigInt, op.idCompteEspeces)
      .input('sens', sql.NVarChar(8), op.sens)
      .input('m', sql.Decimal(18, 4), op.montant)
      .input('dv', sql.Date, op.dateValeur)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.mouvement_especes (id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, composante, cree_par)
        VALUES (@op, @seance, @ce, @sens, @m, @dv, N'PRINCIPAL', @auteur)`);
    if (debit) await reserver(tx, auteur, op, op.idCompteEspeces, null);
    else await recalculerSoldeEspeces(tx, op.idCompteEspeces);
    if (op.genereEcriture) {
      const imputation = {
        montants: { PRINCIPAL: op.montant, TRESORERIE: op.montant, COMMISSION: op.montant, IRCM: 0 },
        idTiers: sit.idTiers,
        nonResident: sit.resident === false,
        idCompteTresorerie: op.idCompteGeneralBanque,
      };
      const commun = { idOperation: id, dateEcriture: op.dateOperation, libelle: `${op.numero} ${op.libelle}`, numeroPiece: op.numeroPiece, reference: op.numero };
      piece = op.idOrigine != null
        ? await genererContrePassation(tx, auteur, {
            ...commun, idOperationOrigine: op.idOrigine, aDefaut: { ...imputation, codeTypeOperation: op.typeOrigine! },
          })
        : await genererPieceOperation(tx, auteur, { ...commun, ...imputation, codeTypeOperation: op.type });
    }
  }

  await requete(tx).input('op', sql.BigInt, id).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('dernier', sql.Bit, dernier).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      IF @dernier = 1
        UPDATE tenue.operation SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  if (dernier) await surveillerMouvement(tx, auteur, id);
  if (dernier) await annoncerIssue(tx, auteur, 'MOUVEMENT_ESPECES', id, id, 'VALIDEE');
  else await annoncerEtape(tx, auteur, 'MOUVEMENT_ESPECES', id, id);

  await auditer(tx, {
    idUtilisateur, action: dernier ? 'MOUVEMENT_ESPECES_VALIDE' : 'MOUVEMENT_ESPECES_NIVEAU_VALIDE', entite: 'tenue.operation',
    idEntite: id, idSeance: op.idSeance, idConnexion: auteur.idConnexion,
    detail: { numero: op.numero, niveau, ...(piece ? { piece: piece.numero } : {}) },
  });
  return { id, numero: op.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau, piece: piece?.numero ?? null };
}

/** Rejet motivé par le valideur du niveau en attente : le mouvement revient à son auteur (EXF-021). */
export async function rejeterMouvement(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string, depuisOrdre = false,
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const op = await lireOperation(tx, l, id, true);
  if (!depuisOrdre) await refuserSiOrdre(tx, id);
  if (op.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Le mouvement n’est pas en attente de validation.');
  const { niveau } = await controlerValideur(tx, idUtilisateur, op, await lireEtapes(tx, id));
  await requete(tx).input('op', sql.BigInt, id).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'REJETEE', valide_par = @u, valide_le = SYSUTCDATETIME(), motif = @motif,
          modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      UPDATE tenue.operation SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  if (op.sens === 'DEBIT') await reserver(tx, auteur, op, op.idCompteEspeces, null);
  await annoncerIssue(tx, auteur, 'MOUVEMENT_ESPECES', id, id, 'REJETEE', { motif });
  await auditer(tx, {
    idUtilisateur, action: 'MOUVEMENT_ESPECES_REJETE', entite: 'tenue.operation', idEntite: id, idSeance: op.idSeance,
    idConnexion: auteur.idConnexion, detail: { numero: op.numero, niveau, motif },
  });
  return { id, numero: op.numero, statut: 'REJETEE' as const, niveau };
}
