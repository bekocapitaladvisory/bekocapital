import { TAILLE_PAGE } from '../administration/journal.js';
import { genererPieceOperation } from '../compta/ecritures.js';
import { requete, sql, type Executant } from '../db.js';
import { enNombre, importer, RejetLigne, type Fichier } from '../echange/fichiers.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { echeancesObligations } from '../portefeuille/sdb.js';
import { couponCouru, type Obligation } from '../portefeuille/valorisation.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { annoncerEtape, annoncerIssue, etapesAffichees } from '../tenue/circuit.js';
import { arrondiFcfa } from '../tenue/fiscalite.js';
import { situationCompteTitre } from '../tenue/mouvementsEspeces.js';
import { fraisSouscription, type Frais } from './frais.js';
import { seanceOuverte } from './negociation.js';
import {
  annulable, annulerOperations, compteOperationnel, creerOperation, exigerProvision, exigerUtilisateur, leverReservations,
  lireEtatOperation, lireFrais, majOperation, marquerValidees, mouvementEspeces, mouvementTitres, pieceDe, possibiliteValidation,
  quantiteLisible, rejeterNiveau, relancerCircuit, reserverEspeces, sommeFrais, validerNiveau, type Seance,
} from './operations.js';

/**
 * Marché primaire (EXF-150 à EXF-154, RGM-040, RGM-109 à RGM-114). Une souscription s'ouvre sur un titre (RGM-040 :
 * pas de souscription sans ouverture) ; chaque souscription d'un compte en est une ligne, qui crée une opération SOUS
 * en attente et réserve le net à payer. La validation du dernier niveau crédite les titres, débite le net et passe la
 * pièce (etl/54). Une introduction en bourse se sert par allocation au prorata ; une adjudication sert ses soumissions
 * en lignes de souscription (adjudications.ts).
 *
 * Calcul (RGM-109 à RGM-113) : brut = prix × quantité ; décote, surcote = brut × taux ; intérêts précomptés (bon) =
 * brut × taux × jours / 360 ; montant de la souscription = brut − décote + surcote − précomptés ; frais = commission
 * du barème sur le montant de la souscription (grille BEKO, Q-59) + TVA ; net = souscription + intérêts courus + frais.
 * Côté marché : net marché = brut − décote marché − précomptés ; marge de la société = souscription − net marché.
 */

const OBJET = 'SOUSCRIPTION';
const PREFIXE = 'SOU';
const PREFIXE_LIGNE = 'SOL';
const ORIGINE = 'SOUSCRIPTION_LIGNE';
const FORMAT_IMPORT = 'FLX-018';
/** Toute la base, sans périmètre : allocation et fichier portent sur tous les comptes de la souscription. */
const TOUS: Lecteur = { idUtilisateur: 0, voitSensibles: true };
export const TYPES_SOUSCRIPTIBLES = ['ACT', 'OBL', 'BON'];

export const ONGLETS = ['OUVERTE', 'CLOTUREE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];
const STATUT_ONGLET: Record<Onglet, string> = { OUVERTE: 'EN_ATTENTE', CLOTUREE: 'VALIDEE', ANNULEE: 'ANNULEE' };
export const ONGLETS_LIGNE = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletLigne = (typeof ONGLETS_LIGNE)[number];

const nombre = (v: unknown) => (v == null ? null : Number(v));
const taux = (v: number | null | undefined) => v ?? 0;
const joursEntre = (de: string, a: string) => Math.max(0, Math.round((Date.parse(a) - Date.parse(de)) / 86_400_000));

// ---------------------------------------------------------------------------------------------------------------
// Titres souscriptibles et en-têtes

export async function titresSouscriptibles(ex: Executant, recherche?: string) {
  const r = await requete(ex).input('motif', sql.NVarChar(200), contient(recherche)).query(`
    DECLARE @d DATE = COALESCE((SELECT TOP 1 date_seance FROM tenue.seance WHERE statut = N'OUVERTE'), CAST(GETDATE() AS DATE));
    SELECT TOP 30 CAST(ti.id AS INT) AS id, ti.code, ti.libelle, ti.type_titre AS typeTitre, ti.valeur_nominale AS valeurNominale,
           ti.cours_souscription AS coursSouscription, ${jour('COALESCE(ob.date_echeance, b.date_fin, ti.date_fin)', 'echeance')},
           b.taux_interet AS tauxBon, ob.taux_net AS tauxNet,
           (SELECT TOP 1 s.numero FROM marche.souscription s WHERE s.id_titre = ti.id AND s.statut = N'EN_ATTENTE') AS ouverte
    FROM referentiel.titre ti
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    LEFT JOIN referentiel.titre_bon b ON b.id_titre = ti.id
    WHERE ti.statut = N'ACTIF' AND ti.type_titre IN (N'ACT', N'OBL', N'BON')
      AND (COALESCE(ob.date_echeance, b.date_fin, ti.date_fin) IS NULL OR COALESCE(ob.date_echeance, b.date_fin, ti.date_fin) >= @d)
      AND (@motif IS NULL OR ti.code LIKE @motif ESCAPE N'\\' OR ti.libelle LIKE @motif ESCAPE N'\\' OR ti.code_isin LIKE @motif ESCAPE N'\\')
    ORDER BY ti.code`);
  return r.recordset.map((x) => ({
    ...x, valeurNominale: nombre(x.valeurNominale), coursSouscription: nombre(x.coursSouscription),
    tauxBon: nombre(x.tauxBon), tauxNet: nombre(x.tauxNet),
  }));
}

const ENTETE = `
  SELECT CAST(s.id AS INT) AS id, s.numero, s.statut, ${jour('s.date_operation', 'dateOperation')}, ${jour('s.date_valeur', 'dateValeur')},
         s.prix_unitaire AS prixUnitaire, s.libelle, s.cree_par AS creePar, s.legacy_id_atlantis AS legacy,
         CAST(ti.id AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle, ti.type_titre AS typeTitre,
         ti.valeur_nominale AS valeurNominale,
         (SELECT COUNT(*) FROM marche.souscription_ligne l WHERE l.id_souscription = s.id AND l.statut <> N'ANNULEE') AS lignes,
         (SELECT COUNT(*) FROM marche.souscription_ligne l WHERE l.id_souscription = s.id AND l.statut IN (N'EN_ATTENTE', N'REJETEE')) AS enCours,
         (SELECT ISNULL(SUM(l.quantite), 0) FROM marche.souscription_ligne l WHERE l.id_souscription = s.id AND l.statut <> N'ANNULEE') AS quantite,
         (SELECT ISNULL(SUM(l.montant_net), 0) FROM marche.souscription_ligne l WHERE l.id_souscription = s.id AND l.statut <> N'ANNULEE') AS net
  FROM marche.souscription s
  JOIN referentiel.titre ti ON ti.id = s.id_titre`;

const versEntete = (x: Record<string, unknown>) => ({
  ...x, prixUnitaire: nombre(x.prixUnitaire), valeurNominale: nombre(x.valeurNominale), lignes: Number(x.lignes), enCours: Number(x.enCours),
  quantite: Number(x.quantite), net: Number(x.net), repris: x.legacy != null, legacy: undefined,
}) as unknown as Entete;

interface Entete {
  id: number; numero: string; statut: string; dateOperation: string; dateValeur: string | null; prixUnitaire: number | null;
  libelle: string | null; creePar: string; idTitre: number; titre: string; titreLibelle: string; typeTitre: string;
  valeurNominale: number | null; lignes: number; enCours: number; quantite: number; net: number; repris: boolean;
}

export async function lister(ex: Executant, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await requete(ex).input('statut', sql.NVarChar(32), STATUT_ONGLET[f.onglet]).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${ENTETE}
      WHERE s.statut = @statut
        AND (@motif IS NULL OR s.numero LIKE @motif ESCAPE N'\\' OR ti.code LIKE @motif ESCAPE N'\\' OR s.libelle LIKE @motif ESCAPE N'\\')
      ORDER BY s.date_operation DESC, s.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versEntete));
}

export async function compteurs(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT statut, COUNT(*) AS n FROM marche.souscription GROUP BY statut;
    SELECT l.statut, COUNT(*) AS n FROM marche.souscription_ligne l JOIN tenue.compte_titre ct ON ct.id = l.id_compte_titre
    WHERE ${compteVisible('ct')} GROUP BY l.statut;`);
  const [e, li] = r.recordsets as unknown as Record<string, unknown>[][];
  const n = Object.fromEntries(e!.map((x) => [x.statut as string, Number(x.n)]));
  const m = Object.fromEntries(li!.map((x) => [x.statut as string, Number(x.n)]));
  return {
    souscriptions: Object.fromEntries(ONGLETS.map((o) => [o, n[STATUT_ONGLET[o]] ?? 0])) as Record<Onglet, number>,
    lignes: Object.fromEntries(ONGLETS_LIGNE.map((o) => [o, m[o] ?? 0])) as Record<OngletLigne, number>,
  };
}

async function lireEntete(ex: Executant, id: number, verrou = false) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(
    `${ENTETE.replace('FROM marche.souscription s', `FROM marche.souscription s${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)} WHERE s.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'SOUSCRIPTION_INCONNUE', 'Souscription introuvable.');
  return versEntete(r.recordset[0]!);
}

export async function fiche(ex: Executant, l: Lecteur, id: number) {
  const s = await lireEntete(ex, id);
  const lignes = await requete(ex).input('s', sql.BigInt, id).query(`${LIGNE} WHERE l.id_souscription = @s ORDER BY l.id DESC`);
  const visibles = await avecLecteur(requete(ex), l).input('s', sql.BigInt, id).query(`
    SELECT CAST(l.id AS INT) AS id FROM marche.souscription_ligne l JOIN tenue.compte_titre ct ON ct.id = l.id_compte_titre
    WHERE l.id_souscription = @s AND ${compteVisible('ct')}`);
  const vus = new Set(visibles.recordset.map((x) => Number(x.id)));
  return {
    souscription: s,
    lignes: lignes.recordset.filter((x) => vus.has(Number(x.id))).map(versLigne),
    actions: {
      saisir: s.statut === 'EN_ATTENTE',
      cloturer: s.statut === 'EN_ATTENTE' && s.enCours === 0,
      annuler: s.statut === 'EN_ATTENTE' && s.lignes === 0,
      allouer: s.statut === 'EN_ATTENTE' && s.enCours > 0,
    },
  };
}

async function controlerTitre(ex: Executant, idTitre: number, date: string) {
  const r = await requete(ex).input('t', sql.BigInt, idTitre).input('d', sql.Date, date).query(`
    SELECT ti.code, ti.type_titre AS typeTitre, ti.statut,
           CASE WHEN COALESCE(ob.date_echeance, b.date_fin, ti.date_fin) < @d OR ob.echue = 1 THEN 1 ELSE 0 END AS echu
    FROM referentiel.titre ti
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    LEFT JOIN referentiel.titre_bon b ON b.id_titre = ti.id
    WHERE ti.id = @t`);
  const t = r.recordset[0];
  if (!t) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  if (!TYPES_SOUSCRIPTIBLES.includes(t.typeTitre as string)) {
    throw new ErreurMetier(400, 'TITRE_NON_SOUSCRIPTIBLE', `${t.code as string} n’est ni une action, ni une obligation, ni un bon : il ne se souscrit pas.`);
  }
  if (t.statut !== 'ACTIF' || t.echu) {
    throw refusAlerte('ALR-038', new ErreurMetier(409, 'TITRE_INDISPONIBLE', `${t.code as string} est échu ou n’est plus actif : il ne se souscrit plus.`));
  }
  return t as { code: string; typeTitre: string };
}

export interface Ouverture { idTitre: number; prixUnitaire: number; dateValeur: string; libelle: string | null }

/** Ouverture (EXF-150, RGM-040) : une seule souscription ouverte à la fois par titre. */
export async function ouvrir(tx: sql.Transaction, auteur: Auteur, o: Ouverture) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const t = await controlerTitre(tx, o.idTitre, seance.dateSeance);
  if (o.dateValeur < seance.dateSeance) throw new ErreurMetier(400, 'DATE_VALEUR_PASSEE', 'La date de valeur ne précède pas la séance.');
  const deja = await requete(tx).input('t', sql.BigInt, o.idTitre).query(`
    SELECT numero FROM marche.souscription WITH (UPDLOCK, HOLDLOCK) WHERE id_titre = @t AND statut = N'EN_ATTENTE'`);
  if (deja.recordset.length) {
    throw new ErreurMetier(409, 'SOUSCRIPTION_DEJA_OUVERTE', `Une souscription est déjà ouverte sur ${t.code} (${deja.recordset[0]!.numero as string}).`);
  }
  const numero = await prochainNumero(tx, PREFIXE, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const r = await requete(tx).input('numero', sql.NVarChar(64), numero).input('t', sql.BigInt, o.idTitre).input('s', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance).input('dv', sql.Date, o.dateValeur).input('prix', sql.Decimal(18, 6), o.prixUnitaire)
    .input('libelle', sql.NVarChar(255), o.libelle ?? `Souscription ${t.code}`).input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.souscription (numero, id_titre, id_seance, date_operation, date_valeur, prix_unitaire, libelle, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@numero, @t, @s, @d, @dv, @prix, @libelle, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur, action: 'SOUSCRIPTION_OUVERTE', entite: 'marche.souscription', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { numero, titre: t.code, prix: o.prixUnitaire, dateValeur: o.dateValeur },
  });
  return { id, numero };
}

/** Clôture (EXF-151, « Valider ») : plus aucune ligne ne s'y ajoute ; aucune ligne ne doit rester en cours. */
export async function cloturer(tx: sql.Transaction, auteur: Auteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const s = await lireEntete(tx, id, true);
  if (s.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'SOUSCRIPTION_NON_OUVERTE', 'La souscription n’est pas ouverte.');
  if (s.enCours > 0) {
    throw new ErreurMetier(409, 'LIGNES_EN_COURS', `${s.enCours} souscription(s) de compte restent à valider ou à annuler avant la clôture.`);
  }
  await requete(tx).input('id', sql.BigInt, id).input('u', sql.BigInt, idUtilisateur).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.souscription SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur, action: 'SOUSCRIPTION_CLOTUREE', entite: 'marche.souscription', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: s.numero, lignes: s.lignes, quantite: s.quantite, net: s.net },
  });
  return { id, numero: s.numero, statut: 'VALIDEE' as const };
}

/** Annulation (EXF-151) d'une souscription ouverte sans aucune ligne vivante. */
export async function annuler(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const s = await lireEntete(tx, id, true);
  if (s.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'SOUSCRIPTION_NON_OUVERTE', 'La souscription n’est pas ouverte.');
  if (s.lignes > 0) throw new ErreurMetier(409, 'LIGNES_EXISTANTES', 'Annulez d’abord les souscriptions de compte : la souscription en porte encore.');
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.souscription SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur, action: 'SOUSCRIPTION_ANNULEE', entite: 'marche.souscription', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: s.numero, motif },
  });
  return { id, numero: s.numero, statut: 'ANNULEE' as const };
}

// ---------------------------------------------------------------------------------------------------------------
// Calcul d'une souscription de compte

export interface SaisieLigne {
  idCompteTitre: number;
  quantite: number;
  /** À défaut, le prix de la souscription. */
  prix: number | null;
  tauxDecote: number | null;
  tauxSurcote: number | null;
  /** À défaut, le taux du bon (intérêts précomptés) ; zéro pour une action ou une obligation. */
  tauxPrecompte: number | null;
  tauxDecoteMarche: number | null;
  /** À défaut, le coupon couru d'une obligation à la date de valeur. */
  interetsCourus: number | null;
  sansFluxFinancier: boolean;
}

interface TitreSouscrit {
  typeTitre: string; code: string; echeance: string | null; tauxBon: number | null; obligation: Obligation | null;
}

async function lireTitreSouscrit(ex: Executant, idTitre: number): Promise<TitreSouscrit> {
  const r = await requete(ex).input('t', sql.BigInt, idTitre).query(`
    SELECT ti.code, ti.type_titre AS typeTitre, ti.valeur_nominale AS valeurNominale,
           ${jour('COALESCE(ob.date_echeance, b.date_fin, ti.date_fin)', 'echeance')}, b.taux_interet AS tauxBon,
           ob.mode_amortissement AS modeAmortissement, ob.type_marche AS typeMarche, ob.periodicite, ob.taux_net AS tauxNet,
           ob.taux_ircm AS tauxIrcm, ${jour('ob.date_jouissance', 'dateJouissance')}, CASE WHEN ob.id_titre IS NULL THEN 0 ELSE 1 END AS obligataire
    FROM referentiel.titre ti
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    LEFT JOIN referentiel.titre_bon b ON b.id_titre = ti.id
    WHERE ti.id = @t`);
  const t = r.recordset[0]!;
  return {
    typeTitre: t.typeTitre, code: t.code, echeance: t.echeance ?? null, tauxBon: nombre(t.tauxBon),
    obligation: t.obligataire && t.typeTitre === 'OBL'
      ? {
        valeurNominale: Number(t.valeurNominale ?? 0), modeAmortissement: t.modeAmortissement, typeMarche: t.typeMarche,
        periodicite: t.periodicite, tauxNet: nombre(t.tauxNet), tauxIrcm: nombre(t.tauxIrcm), dateJouissance: t.dateJouissance,
        echeances: (await echeancesObligations(ex, [idTitre])).get(idTitre) ?? [],
      }
      : null,
  };
}

export interface Calcul {
  prix: number; brut: number; tauxDecote: number; decote: number; tauxSurcote: number; surcote: number; tauxPrecompte: number;
  jours: number; precompte: number; interets: number; montantSouscription: number; frais: Frais; net: number;
  tauxDecoteMarche: number; decoteMarche: number; netMarche: number; marge: number; tauxMarge: number; dateValeur: string;
}

async function calculer(ex: Executant, s: Entete, t: TitreSouscrit, l: SaisieLigne, date: string): Promise<Calcul> {
  if (!Number.isInteger(l.quantite) || l.quantite <= 0) throw new ErreurMetier(400, 'QUANTITE_INVALIDE', 'La quantité est un nombre entier de titres, supérieur à zéro.');
  const prix = l.prix ?? s.prixUnitaire;
  if (!prix || prix <= 0) throw new ErreurMetier(400, 'PRIX_INVALIDE', 'Le prix de souscription doit être positif.');
  const dateValeur = s.dateValeur ?? date;
  const brut = arrondiFcfa(prix * l.quantite);
  const tauxDecote = taux(l.tauxDecote);
  const tauxSurcote = taux(l.tauxSurcote);
  const decote = arrondiFcfa((brut * tauxDecote) / 100);
  const surcote = arrondiFcfa((brut * tauxSurcote) / 100);
  const tauxPrecompte = l.tauxPrecompte ?? (t.typeTitre === 'BON' ? taux(t.tauxBon) : 0);
  const jours = t.echeance ? joursEntre(dateValeur, t.echeance) : 0;
  const precompte = arrondiFcfa((brut * tauxPrecompte * jours) / 36_000);
  const interets = l.interetsCourus ?? (t.obligation ? arrondiFcfa(couponCouru(t.obligation, dateValeur, dateValeur) * l.quantite) : 0);
  const montantSouscription = brut - decote + surcote - precompte;
  if (montantSouscription <= 0) throw new ErreurMetier(400, 'MONTANT_INVALIDE', 'Décote et intérêts précomptés absorbent tout le montant brut.');
  const tauxDecoteMarche = l.tauxDecoteMarche ?? tauxDecote - tauxSurcote;
  const decoteMarche = arrondiFcfa((brut * tauxDecoteMarche) / 100);
  const netMarche = brut - decoteMarche - precompte;
  const marge = montantSouscription - netMarche;
  if (marge < 0) {
    throw new ErreurMetier(400, 'MARGE_NEGATIVE',
      `La décote faite au client (${tauxDecote} %) dépasse celle obtenue du marché (${tauxDecoteMarche} %) : la société paierait la différence.`);
  }
  const frais: Frais = l.sansFluxFinancier
    ? { lignes: [], commission: 0, commissionMarche: 0, tva: 0, total: 0 }
    : await fraisSouscription(ex, { idCompteTitre: l.idCompteTitre, typeTitre: t.typeTitre, base: montantSouscription, date });
  return {
    prix, brut, tauxDecote, decote, tauxSurcote, surcote, tauxPrecompte, jours, precompte, interets, montantSouscription, frais,
    net: montantSouscription + interets + frais.total, tauxDecoteMarche, decoteMarche, netMarche, marge,
    tauxMarge: tauxDecoteMarche - tauxDecote + tauxSurcote, dateValeur,
  };
}

/** Aperçu du calcul avant saisie. */
export async function estimer(ex: Executant, l: Lecteur, id: number, saisie: SaisieLigne) {
  const s = await lireEntete(ex, id);
  const compte = await situationCompteTitre(ex, l, saisie.idCompteTitre);
  const seance = await seanceOuverte(ex);
  const c = await calculer(ex, s, await lireTitreSouscrit(ex, s.idTitre), saisie, seance.dateSeance);
  return { ...c, provision: compte.provision, provisionSuffisante: saisie.sansFluxFinancier || c.net <= compte.provision };
}

// ---------------------------------------------------------------------------------------------------------------
// Souscriptions de compte

const LIGNE = `
  SELECT CAST(l.id AS INT) AS id, l.numero, l.statut, CAST(l.id_souscription AS INT) AS idSouscription, s.numero AS souscription,
         ${jour('l.date_operation', 'dateOperation')}, ${jour('COALESCE(l.date_valeur, s.date_valeur)', 'dateValeur')},
         l.quantite, l.prix, l.montant_brut AS brut, l.taux_decote AS tauxDecote, l.decote, l.taux_surcote AS tauxSurcote, l.surcote,
         l.taux_precompte AS tauxPrecompte, l.interets_precomptes AS precompte, ISNULL(l.interets_courus, 0) AS interets,
         l.taux_decote_marche AS tauxDecoteMarche, l.decote_marche AS decoteMarche, l.montant_net_marche AS netMarche,
         l.taux_marge AS tauxMarge, l.marge, l.total_frais AS frais, l.montant_net AS net, l.sans_flux_financier AS sansFluxFinancier,
         l.cree_par AS saisiPar, l.legacy_id_atlantis AS legacy, ${jour('l.valide_le', 'valideLe')},
         CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, t.nom_ou_raison_sociale AS client, CAST(t.id AS INT) AS idTiers, c.resident,
         CAST(ti.id AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle, ti.type_titre AS typeTitre,
         CAST(op.id AS INT) AS idOperation, op.numero AS operation, op.statut AS statutOperation, op.motif_annulation AS motifAnnulation,
         CAST(op.id_compte_especes AS INT) AS idCompteEspeces,
         (SELECT COUNT(*) FROM tenue.etape_validation v WHERE v.id_operation = op.id AND v.statut <> N'SANS_OBJET') AS niveaux,
         (SELECT COUNT(*) FROM tenue.etape_validation v WHERE v.id_operation = op.id AND v.statut = N'VALIDEE') AS niveauxValides,
         (SELECT TOP 1 v.role_validateur FROM tenue.etape_validation v WHERE v.id_operation = op.id AND v.statut = N'EN_ATTENTE' ORDER BY v.niveau) AS roleAttendu
  FROM marche.souscription_ligne l
  JOIN marche.souscription s ON s.id = l.id_souscription
  JOIN referentiel.titre ti ON ti.id = s.id_titre
  JOIN tenue.compte_titre ct ON ct.id = l.id_compte_titre
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
  LEFT JOIN tenue.operation op ON op.id = l.id_operation`;

interface Ligne {
  id: number; numero: string | null; statut: string; idSouscription: number; souscription: string; dateOperation: string | null;
  dateValeur: string | null; quantite: number; prix: number | null; brut: number | null; tauxDecote: number | null; decote: number | null;
  tauxSurcote: number | null; surcote: number | null; tauxPrecompte: number | null; precompte: number | null; interets: number;
  tauxDecoteMarche: number | null; decoteMarche: number | null; netMarche: number | null; tauxMarge: number | null; marge: number | null;
  frais: number | null; net: number | null; sansFluxFinancier: boolean; saisiPar: string; repris: boolean; valideLe: string | null;
  idCompteTitre: number; compte: string; client: string | null; idTiers: number | null; resident: boolean | null;
  idTitre: number; titre: string; titreLibelle: string; typeTitre: string; idOperation: number | null; operation: string | null;
  statutOperation: string | null; motifAnnulation: string | null; idCompteEspeces: number | null;
  niveaux: number; niveauxValides: number; roleAttendu: string | null;
}

const MONTANTS = ['quantite', 'prix', 'brut', 'tauxDecote', 'decote', 'tauxSurcote', 'surcote', 'tauxPrecompte', 'precompte', 'interets',
  'tauxDecoteMarche', 'decoteMarche', 'netMarche', 'tauxMarge', 'marge', 'frais', 'net'] as const;

const versLigne = (x: Record<string, unknown>) => ({
  ...x,
  ...Object.fromEntries(MONTANTS.map((k) => [k, nombre(x[k])])),
  interets: Number(x.interets ?? 0), quantite: Number(x.quantite), sansFluxFinancier: Boolean(x.sansFluxFinancier),
  niveaux: Number(x.niveaux), niveauxValides: Number(x.niveauxValides), repris: x.legacy != null, legacy: undefined,
}) as unknown as Ligne;

export async function listerLignes(ex: Executant, l: Lecteur, f: { onglet: OngletLigne; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l).input('statut', sql.NVarChar(32), f.onglet).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LIGNE}
      WHERE l.statut = @statut AND ${compteVisible('ct')}
        AND (@motif IS NULL OR l.numero LIKE @motif ESCAPE N'\\' OR s.numero LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR ti.code LIKE @motif ESCAPE N'\\' OR op.numero LIKE @motif ESCAPE N'\\')
      ORDER BY l.cree_le DESC, l.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versLigne));
}

async function lireLigne(ex: Executant, l: Lecteur, id: number, verrou = false) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(
    `${LIGNE.replace('FROM marche.souscription_ligne l', `FROM marche.souscription_ligne l${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)}
     WHERE l.id = @id AND ${compteVisible('ct')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'LIGNE_INCONNUE', 'Souscription de compte introuvable.');
  return versLigne(r.recordset[0]!);
}

export async function ficheLigne(ex: Executant, l: Lecteur, id: number, login: string) {
  const x = await lireLigne(ex, l, id);
  const op = x.idOperation ? await lireEtatOperation(ex, x.idOperation) : null;
  return {
    ligne: x,
    frais: x.idOperation ? await lireFrais(ex, x.idOperation) : [],
    etapes: x.idOperation ? await etapesAffichees(ex, x.idOperation) : [],
    validation: await possibiliteValidation(ex, l.idUtilisateur, op, 'souscription'),
    piece: x.idOperation ? await pieceDe(ex, x.idOperation) : null,
    actions: {
      corriger: x.statut === 'REJETEE' && x.saisiPar === login,
      annuler: x.idOperation != null && ['EN_ATTENTE', 'REJETEE'].includes(x.statut) && (await annulable(ex, x.idOperation)),
      avis: x.statut === 'VALIDEE',
    },
  };
}

const designation = (x: { numero: string | null; titre: string; compte: string }) => `souscription ${x.numero ?? ''} (${x.titre}, compte ${x.compte})`;

async function ecrireLigne(tx: sql.Transaction, auteur: Auteur, idLigne: number | null, s: Entete, saisie: SaisieLigne, c: Calcul, extra: {
  numero?: string; idOperation?: number; date: string;
}) {
  const r = requete(tx).input('s', sql.BigInt, s.id).input('ct', sql.BigInt, saisie.idCompteTitre).input('d', sql.Date, extra.date)
    .input('dv', sql.Date, c.dateValeur).input('q', sql.Decimal(18, 6), saisie.quantite).input('prix', sql.Decimal(18, 6), c.prix)
    .input('brut', sql.Decimal(18, 4), c.brut).input('tp', sql.Decimal(12, 6), c.tauxPrecompte || null).input('p', sql.Decimal(18, 4), c.precompte || null)
    .input('ic', sql.Decimal(18, 4), c.interets || null).input('td', sql.Decimal(12, 6), c.tauxDecote || null).input('dec', sql.Decimal(18, 4), c.decote || null)
    .input('ts', sql.Decimal(12, 6), c.tauxSurcote || null).input('sur', sql.Decimal(18, 4), c.surcote || null)
    .input('tm', sql.Decimal(12, 6), c.tauxMarge).input('m', sql.Decimal(18, 4), c.marge)
    .input('tdm', sql.Decimal(12, 6), c.tauxDecoteMarche || null).input('dm', sql.Decimal(18, 4), c.decoteMarche || null)
    .input('frais', sql.Decimal(18, 4), c.frais.total).input('net', sql.Decimal(18, 4), c.net).input('netm', sql.Decimal(18, 4), c.netMarche)
    .input('sf', sql.Bit, saisie.sansFluxFinancier).input('auteur', sql.NVarChar(128), auteur.login);
  if (idLigne == null) {
    const ins = await r.input('numero', sql.NVarChar(64), extra.numero!).input('op', sql.BigInt, extra.idOperation!).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.souscription_ligne (id_souscription, numero, id_compte_titre, id_operation, date_operation, date_valeur, quantite, prix,
        montant_brut, taux_precompte, interets_precomptes, interets_courus, taux_decote, decote, taux_surcote, surcote, taux_marge, marge,
        taux_decote_marche, decote_marche, total_frais, montant_net, montant_net_marche, sans_flux_financier, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@s, @numero, @ct, @op, @d, @dv, @q, @prix, @brut, @tp, @p, @ic, @td, @dec, @ts, @sur, @tm, @m, @tdm, @dm, @frais, @net, @netm, @sf,
              N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
    return Number(ins.recordset[0]!.id);
  }
  await r.input('id', sql.BigInt, idLigne).query(`
    UPDATE marche.souscription_ligne SET quantite = @q, prix = @prix, montant_brut = @brut, taux_precompte = @tp, interets_precomptes = @p,
      interets_courus = @ic, taux_decote = @td, decote = @dec, taux_surcote = @ts, surcote = @sur, taux_marge = @tm, marge = @m,
      taux_decote_marche = @tdm, decote_marche = @dm, total_frais = @frais, montant_net = @net, montant_net_marche = @netm,
      sans_flux_financier = @sf, statut = N'EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @id`);
  return idLigne;
}

async function reserver(tx: sql.Transaction, auteur: Auteur, l: Lecteur, idLigne: number, numero: string, saisie: SaisieLigne, net: number, idCompteEspeces: number) {
  await leverReservations(tx, auteur, ORIGINE, idLigne);
  if (saisie.sansFluxFinancier) return;
  const compte = await situationCompteTitre(tx, l, saisie.idCompteTitre);
  exigerProvision(net, compte.provision, 'cette souscription', 'ALR-022');
  await reserverEspeces(tx, auteur, { idCompteEspeces, montant: net, motif: `Souscription ${numero}`, origine: ORIGINE, idOrigine: idLigne });
}

/** Saisie d'une souscription de compte (EXF-152) : opération SOUS en attente, net réservé (ALR-021 si la provision manque). */
export async function saisirLigne(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, idSouscription: number, saisie: SaisieLigne, origine?: { idLot: number },
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const s = await lireEntete(tx, idSouscription, true);
  if (s.statut !== 'EN_ATTENTE') {
    throw refusAlerte('ALR-054', new ErreurMetier(409, 'SOUSCRIPTION_NON_OUVERTE', `La souscription ${s.numero} n’est pas ouverte : elle ne reçoit plus de souscription (RGM-040).`));
  }
  const compte = await compteOperationnel(tx, saisie.idCompteTitre);
  await situationCompteTitre(tx, l, saisie.idCompteTitre);
  if (!compte.idCompteEspeces) throw new ErreurMetier(409, 'COMPTE_ESPECES_ABSENT', `Le compte ${compte.numero} n’a pas de compte espèces en francs CFA.`);
  const t = await lireTitreSouscrit(tx, s.idTitre);
  const c = await calculer(tx, s, t, saisie, seance.dateSeance);
  const op = await creerOperation(tx, auteur, {
    type: 'SOUS', prefixe: PREFIXE_LIGNE, seance, dateValeur: c.dateValeur,
    libelle: `Souscription ${quantiteLisible(saisie.quantite)} ${t.code} à ${c.prix.toLocaleString('fr-FR')} \\ ${s.numero}`,
    reference: s.numero, idCompteTitre: saisie.idCompteTitre, idCompteEspeces: compte.idCompteEspeces, idTitre: s.idTitre,
    quantite: saisie.quantite, prix: c.prix, brut: c.brut, interets: c.interets, frais: c.frais.lignes, net: c.net,
    canal: origine ? 'IMPORT' : 'GUICHET', idLot: origine?.idLot ?? null,
  });
  const idLigne = await ecrireLigne(tx, auteur, null, s, saisie, c, { numero: op.numero, idOperation: op.id, date: seance.dateSeance });
  await reserver(tx, auteur, l, idLigne, op.numero, saisie, c.net, compte.idCompteEspeces);
  await annoncerEtape(tx, auteur, OBJET, idLigne, op.id, designation({ numero: op.numero, titre: t.code, compte: compte.numero }));
  await auditer(tx, {
    idUtilisateur, action: 'SOUSCRIPTION_LIGNE_SAISIE', entite: 'marche.souscription_ligne', idEntite: idLigne, idSeance: seance.id,
    idConnexion: auteur.idConnexion,
    detail: { numero: op.numero, souscription: s.numero, compte: compte.numero, quantite: saisie.quantite, net: c.net, importee: Boolean(origine) },
  });
  return { id: idLigne, numero: op.numero, idOperation: op.id, net: c.net };
}

/** Correction par son auteur d'une souscription rejetée : recalcul, réservation reposée, circuit repris au premier niveau. */
export async function corrigerLigne(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, saisie: SaisieLigne) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const x = await lireLigne(tx, l, id, true);
  if (x.statut !== 'REJETEE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seule une souscription rejetée se corrige.');
  if (x.saisiPar !== auteur.login) throw new ErreurMetier(403, 'CORRECTION_INTERDITE', 'Seul l’auteur de la souscription la corrige.');
  if (saisie.idCompteTitre !== x.idCompteTitre) throw new ErreurMetier(400, 'COMPTE_FIGE', 'Le compte d’une souscription ne change pas : annulez-la et ressaisissez.');
  const s = await lireEntete(tx, x.idSouscription);
  if (s.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'SOUSCRIPTION_NON_OUVERTE', `La souscription ${s.numero} n’est plus ouverte.`);
  const c = await calculer(tx, s, await lireTitreSouscrit(tx, s.idTitre), saisie, seance.dateSeance);
  await relancerCircuit(tx, auteur, x.idOperation!, 'SOUS', c.net, seance.dateSeance);
  await majOperation(tx, auteur, x.idOperation!, { quantite: saisie.quantite, prix: c.prix, brut: c.brut, interets: c.interets, frais: c.frais.lignes, net: c.net });
  await ecrireLigne(tx, auteur, id, s, saisie, c, { date: seance.dateSeance });
  await reserver(tx, auteur, l, id, x.numero ?? '', saisie, c.net, x.idCompteEspeces!);
  await annoncerEtape(tx, auteur, OBJET, id, x.idOperation!, designation(x));
  await auditer(tx, {
    idUtilisateur, action: 'SOUSCRIPTION_LIGNE_CORRIGEE', entite: 'marche.souscription_ligne', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: x.numero, quantite: saisie.quantite, net: c.net },
  });
  return { id, numero: x.numero, statut: 'EN_ATTENTE' as const, net: c.net };
}

/**
 * Dénouement : la réservation est levée et la provision revérifiée ; titres crédités au prix de souscription net
 * (montant de la souscription / quantité, pour le CMP), net débité à la date de valeur, pièce SC_SOUS. Une souscription
 * sans flux financier ne passe que les titres : le règlement s'est fait hors de la société (Q-59).
 */
async function denouer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, seance: Seance, x: Ligne) {
  await leverReservations(tx, auteur, ORIGINE, x.id);
  const dateValeur = x.dateValeur ?? seance.dateSeance;
  const montantSouscription = (x.brut ?? 0) - (x.decote ?? 0) + (x.surcote ?? 0) - (x.precompte ?? 0);
  if (!x.sansFluxFinancier) {
    const compte = await situationCompteTitre(tx, l, x.idCompteTitre);
    exigerProvision(x.net ?? 0, compte.provision, 'dénouer la souscription', 'ALR-022');
  }
  await marquerValidees(tx, auteur, [x.idOperation!]);
  await mouvementTitres(tx, auteur, {
    idOperation: x.idOperation!, seance, idCompteTitre: x.idCompteTitre, idTitre: x.idTitre, sens: 'CREDIT', quantite: x.quantite,
    prix: montantSouscription / x.quantite, dateValeur,
  });
  if (x.sansFluxFinancier) return;
  await mouvementEspeces(tx, auteur, { idOperation: x.idOperation!, seance, idCompteEspeces: x.idCompteEspeces!, sens: 'DEBIT', montant: x.net ?? 0, dateValeur });
  const frais = await lireFrais(tx, x.idOperation!);
  await genererPieceOperation(tx, auteur, {
    idOperation: x.idOperation!, codeTypeOperation: 'SOUS', dateEcriture: seance.dateSeance,
    montants: {
      PRINCIPAL: x.net ?? 0, TRESORERIE: (x.netMarche ?? montantSouscription) + x.interets,
      COMMISSION: sommeFrais(frais, 'COURTAGE'), TVA: sommeFrais(frais, 'TVA'), MARGE: x.marge ?? 0,
    },
    idTiers: x.idTiers, nonResident: x.resident === false, idCompteTresorerie: null,
    libelle: `${x.numero} Souscription ${quantiteLisible(x.quantite)} ${x.titre}`, numeroPiece: x.souscription, reference: x.numero,
  });
}

export async function validerLigne(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const x = await lireLigne(tx, l, id, true);
  if (x.statut !== 'EN_ATTENTE' || !x.idOperation) throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'La souscription n’est pas en attente de validation.');
  const { dernier, niveau } = await validerNiveau(tx, auteur, [x.idOperation], 'souscription');
  if (dernier) {
    await denouer(tx, auteur, l, seance, x);
    await requete(tx).input('id', sql.BigInt, id).input('u', sql.BigInt, idUtilisateur).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.souscription_ligne SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
    await annoncerIssue(tx, auteur, OBJET, id, x.idOperation, 'VALIDEE', { designation: designation(x) });
  } else {
    await annoncerEtape(tx, auteur, OBJET, id, x.idOperation, designation(x));
  }
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'SOUSCRIPTION_LIGNE_VALIDEE' : 'SOUSCRIPTION_LIGNE_NIVEAU_VALIDE', entite: 'marche.souscription_ligne',
    idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: x.numero, niveau, net: x.net },
  });
  return { id, numero: x.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau };
}

/** Rejet motivé : la réservation tient, l'auteur corrige ou annule. */
export async function rejeterLigne(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const x = await lireLigne(tx, l, id, true);
  if (x.statut !== 'EN_ATTENTE' || !x.idOperation) throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'La souscription n’est pas en attente de validation.');
  await rejeterNiveau(tx, auteur, [x.idOperation], motif, 'souscription');
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.souscription_ligne SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await annoncerIssue(tx, auteur, OBJET, id, x.idOperation, 'REJETEE', { motif, designation: designation(x) });
  await auditer(tx, {
    idUtilisateur, action: 'SOUSCRIPTION_LIGNE_REJETEE', entite: 'marche.souscription_ligne', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: x.numero, motif },
  });
  return { id, numero: x.numero, statut: 'REJETEE' as const };
}

/** Annulation d'une souscription de compte qui n'a rien écrit : l'opération est annulée, la réservation levée. */
export async function annulerLigne(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const x = await lireLigne(tx, l, id, true);
  if (!['EN_ATTENTE', 'REJETEE'].includes(x.statut) || !x.idOperation) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seule une souscription en attente ou rejetée s’annule.');
  }
  await annulerOperations(tx, auteur, [x.idOperation], motif);
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.souscription_ligne SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await leverReservations(tx, auteur, ORIGINE, id);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'SOUSCRIPTION_LIGNE_ANNULEE', entite: 'marche.souscription_ligne', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: x.numero, motif },
  });
  return { id, numero: x.numero, statut: 'ANNULEE' as const };
}

// ---------------------------------------------------------------------------------------------------------------
// Introduction en bourse : allocation au prorata (EXF-154)

/**
 * Réduction des demandes quand elles dépassent l'offre : chaque souscription encore sans validation est servie au
 * prorata, arrondie au titre inférieur ; les titres restants vont aux plus forts reliquats. Une demande servie à zéro
 * est annulée ; les autres sont recalculées, leur réservation ajustée et leur circuit repris.
 */
export async function allouer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, quantiteOfferte: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const s = await lireEntete(tx, id, true);
  if (s.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'SOUSCRIPTION_NON_OUVERTE', 'La souscription n’est pas ouverte.');
  const r = await requete(tx).input('s', sql.BigInt, id).query(`
    SELECT CAST(l.id AS INT) AS id FROM marche.souscription_ligne l WITH (UPDLOCK, HOLDLOCK)
    WHERE l.id_souscription = @s AND l.statut IN (N'EN_ATTENTE', N'REJETEE')`);
  const lignes: Ligne[] = [];
  for (const x of r.recordset) {
    const ligne = await lireLigne(tx, TOUS, Number(x.id)).catch(() => null);
    if (!ligne) continue;
    if (ligne.idOperation && !(await annulable(tx, ligne.idOperation))) {
      throw new ErreurMetier(409, 'ALLOCATION_IMPOSSIBLE', `La souscription ${ligne.numero} a déjà un niveau validé : terminez ou rejetez sa validation avant l’allocation.`);
    }
    lignes.push(ligne);
  }
  const demande = lignes.reduce((t, x) => t + x.quantite, 0);
  if (demande <= quantiteOfferte) return { demande, offerte: quantiteOfferte, taux: 100, servies: lignes.length, annulees: 0 };

  const ratio = quantiteOfferte / demande;
  const parts = lignes.map((x) => ({ x, servie: Math.floor(x.quantite * ratio), reste: x.quantite * ratio - Math.floor(x.quantite * ratio) }));
  let restants = quantiteOfferte - parts.reduce((t, p) => t + p.servie, 0);
  for (const p of [...parts].sort((a, b) => b.reste - a.reste || b.x.quantite - a.x.quantite)) {
    if (restants <= 0) break;
    p.servie++;
    restants--;
  }
  const t = await lireTitreSouscrit(tx, s.idTitre);
  let annulees = 0;
  for (const p of parts) {
    if (p.servie === p.x.quantite) continue;
    if (p.servie === 0) {
      await annulerLigne(tx, auteur, TOUS, p.x.id, `Non servie à l’allocation de ${s.numero} (${(ratio * 100).toFixed(2)} %).`);
      annulees++;
      continue;
    }
    const saisie: SaisieLigne = {
      idCompteTitre: p.x.idCompteTitre, quantite: p.servie, prix: p.x.prix, tauxDecote: p.x.tauxDecote, tauxSurcote: p.x.tauxSurcote,
      tauxPrecompte: p.x.tauxPrecompte, tauxDecoteMarche: p.x.tauxDecoteMarche, interetsCourus: null, sansFluxFinancier: p.x.sansFluxFinancier,
    };
    const c = await calculer(tx, s, t, saisie, seance.dateSeance);
    await majOperation(tx, auteur, p.x.idOperation!, { quantite: p.servie, prix: c.prix, brut: c.brut, interets: c.interets, frais: c.frais.lignes, net: c.net });
    await relancerCircuit(tx, auteur, p.x.idOperation!, 'SOUS', c.net, seance.dateSeance);
    await ecrireLigne(tx, auteur, p.x.id, s, saisie, c, { date: seance.dateSeance });
    await leverReservations(tx, auteur, ORIGINE, p.x.id);
    if (!saisie.sansFluxFinancier) {
      await reserverEspeces(tx, auteur, { idCompteEspeces: p.x.idCompteEspeces!, montant: c.net, motif: `Souscription ${p.x.numero}`, origine: ORIGINE, idOrigine: p.x.id });
    }
    await annoncerEtape(tx, auteur, OBJET, p.x.id, p.x.idOperation!, designation(p.x));
  }
  await auditer(tx, {
    idUtilisateur, action: 'SOUSCRIPTION_ALLOUEE', entite: 'marche.souscription', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero: s.numero, demande, offerte: quantiteOfferte, taux: ratio * 100, annulees },
  });
  return { demande, offerte: quantiteOfferte, taux: ratio * 100, servies: lignes.length - annulees, annulees };
}

// ---------------------------------------------------------------------------------------------------------------
// Avis de souscription (EXF-151)

export async function avis(ex: Executant, l: Lecteur, id: number) {
  const x = await lireLigne(ex, l, id);
  if (x.statut !== 'VALIDEE') throw new ErreurMetier(409, 'AVIS_INDISPONIBLE', 'L’avis s’édite une fois la souscription validée.');
  const r = await requete(ex).input('ct', sql.BigInt, x.idCompteTitre).query(`
    SELECT ct.intitule, a.libelle AS agence
    FROM tenue.compte_titre ct LEFT JOIN referentiel.agence a ON a.id = ct.id_agence
    WHERE ct.id = @ct`);
  return {
    ligne: x,
    compte: r.recordset[0] ?? null,
    frais: x.idOperation ? await lireFrais(ex, x.idOperation) : [],
    piece: x.idOperation ? await pieceDe(ex, x.idOperation) : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Import d'un fichier de souscriptions (EXI-109, format provisoire FLX-018)

export const formatImport = FORMAT_IMPORT;

export async function importerLignes(tx: sql.Transaction, auteur: Auteur, f: Fichier) {
  const seance = await seanceOuverte(tx);
  return importer(tx, auteur, {
    code: FORMAT_IMPORT, idSeance: seance.id, dateSeance: seance.dateSeance, fichier: f, action: 'SOUSCRIPTIONS_IMPORTEES',
    traiter: async (x, m, lot) => {
      const v = x.valeurs;
      const s = await requete(tx).input('n', sql.NVarChar(64), v.souscription ?? '').query(`
        SELECT CAST(id AS INT) AS id FROM marche.souscription WHERE numero = @n`);
      if (!s.recordset.length) throw new RejetLigne('REJETEE', `Aucune souscription ne porte le numéro ${v.souscription || '(vide)'}.`);
      const ct = await requete(tx).input('n', sql.NVarChar(64), v.compte ?? '').query(`
        SELECT CAST(id AS INT) AS id FROM tenue.compte_titre WHERE numero = @n OR ancien_numero = @n`);
      if (!ct.recordset.length) throw new RejetLigne('REJETEE', `Compte ${v.compte || '(vide)'} inconnu.`);
      const n = (k: string) => (v[k] ? enNombre(v[k]!, m.separateurDecimal) : null);
      const quantite = n('quantite');
      if (quantite == null || Number.isNaN(quantite)) throw new RejetLigne('REJETEE', 'Quantité illisible.');
      for (const k of ['prix', 'tauxDecote', 'tauxSurcote', 'tauxDecoteMarche']) {
        if (Number.isNaN(n(k))) throw new RejetLigne('REJETEE', `Valeur ${m.colonnes[k]} illisible.`);
      }
      const doublon = await requete(tx).input('s', sql.BigInt, s.recordset[0]!.id).input('ct', sql.BigInt, ct.recordset[0]!.id)
        .input('q', sql.Decimal(18, 6), quantite).query(`
          SELECT 1 FROM marche.souscription_ligne WHERE id_souscription = @s AND id_compte_titre = @ct AND quantite = @q AND statut <> N'ANNULEE'`);
      if (doublon.recordset.length) throw new RejetLigne('DOUBLON', `Le compte ${v.compte} a déjà souscrit ${quantite} titres à ${v.souscription}.`);
      const r = await saisirLigne(tx, auteur, TOUS, Number(s.recordset[0]!.id), {
        idCompteTitre: Number(ct.recordset[0]!.id), quantite, prix: n('prix'), tauxDecote: n('tauxDecote'), tauxSurcote: n('tauxSurcote'),
        tauxPrecompte: null, tauxDecoteMarche: n('tauxDecoteMarche'), interetsCourus: null,
        sansFluxFinancier: /^(1|o|oui|y|yes|true)$/i.test(v.sansFlux ?? ''),
      }, { idLot: lot.idLot });
      return { type: 'marche.souscription_ligne', id: r.id };
    },
  });
}

