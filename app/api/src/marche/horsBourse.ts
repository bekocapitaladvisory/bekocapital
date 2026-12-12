import { TAILLE_PAGE } from '../administration/journal.js';
import { genererPieceOperation } from '../compta/ecritures.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore } from '../noyau/notifications.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { annoncerEtape, annoncerIssue, etapesAffichees } from '../tenue/circuit.js';
import { arrondiFcfa } from '../tenue/fiscalite.js';
import { situationCompteTitre } from '../tenue/mouvementsEspeces.js';
import { codeCommissionHorsBourse, fraisCommission, type LigneFrais } from './frais.js';
import { seanceOuverte } from './negociation.js';
import {
  annulable, annulerOperations, compteOperationnel, creerOperation, exigerPosition, exigerProvision, exigerUtilisateur, leverReservations,
  lireEtatOperation, lireFrais, marquerValidees, mouvementEspeces, mouvementTitres, pieceDe, possibiliteValidation, quantiteLisible,
  rejeterNiveau, reserverEspeces, reserverTitres, sommeFrais, validerNiveau,
} from './operations.js';

/**
 * Achats et ventes hors bourse d'un client (EXF-173 à EXF-175) : gré à gré avec une contrepartie (banque, autre
 * société), titres privés non cotés, marché monétaire (bons et obligations du Trésor). Une opération ACH ou VTT et sa
 * transaction ; courtage de la société au barème (BTA ou OTA au marché monétaire), sans commission BVMAC. Au marché
 * monétaire, la société achète au prix SDB et cède au client au prix client : la marge est l'écart, conservée sur la
 * transaction. Le dénouement suit celui d'une exécution de bourse (pièce SC_ACH ou SC_VTT).
 */

const OBJET = 'NEGOCIATION';
const PREFIXE_OPERATION = 'TRS';
const ORIGINE = 'NEGOCIATION';
const TOUS: Lecteur = { idUtilisateur: 0, voitSensibles: true };

export const TYPES = ['GRE_A_GRE', 'TITRE_PRIVE', 'MONETAIRE'] as const;
export type TypeHorsBourse = (typeof TYPES)[number];
export const SENS = ['ACHAT', 'VENTE'] as const;
export type Sens = (typeof SENS)[number];
export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];

/** Types de titres admis par marché. */
const TITRES_ADMIS: Record<TypeHorsBourse, string[]> = {
  GRE_A_GRE: ['ACT', 'OBL', 'BON', 'DRO', 'OPC'],
  TITRE_PRIVE: ['ACT', 'OBL', 'DRO'],
  MONETAIRE: ['BON', 'OBL'],
};

const nombre = (v: unknown) => (v == null ? null : Number(v));

const LISTE = `
  SELECT CAST(op.id AS INT) AS id, op.numero, op.statut, ty.code AS type, tt.type_transaction AS marche, tt.sens,
         ${jour('op.date_operation', 'dateOperation')}, ${jour('op.date_valeur', 'dateValeur')}, op.libelle, op.quantite, op.prix AS cours,
         op.montant_brut AS brut, ISNULL(op.interets_courus, 0) AS interets, ISNULL(op.total_frais, 0) AS frais, op.montant_net AS net,
         op.cree_par AS saisiPar, op.motif_annulation AS motifAnnulation, op.legacy_id_atlantis AS legacy,
         CAST(op.id_compte_titre AS INT) AS idCompteTitre, CAST(op.id_compte_especes AS INT) AS idCompteEspeces,
         ct.numero AS compte, t.nom_ou_raison_sociale AS client, CAST(t.id AS INT) AS idTiers, c.resident,
         CAST(op.id_titre AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle, ti.type_titre AS typeTitre,
         tt.taux_client AS tauxClient, tt.taux_sdb AS tauxSdb, tt.prix_sdb AS prixSdb, tt.marge, tt.reference_depositaire AS referenceDepositaire,
         CAST(so.id AS INT) AS idSocieteContrepartie, so.raison_sociale AS contrepartie, tt.cmp, tt.cout_acquisition AS coutAcquisition
  FROM tenue.operation op
  JOIN referentiel.type_operation ty ON ty.id = op.id_type_operation
  JOIN marche.transaction_titre tt ON tt.id_operation = op.id
  JOIN tenue.compte_titre ct ON ct.id = op.id_compte_titre
  JOIN referentiel.titre ti ON ti.id = op.id_titre
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
  LEFT JOIN referentiel.societe so ON so.id = tt.id_societe_contrepartie
  WHERE tt.type_transaction IN (N'GRE_A_GRE', N'TITRE_PRIVE', N'MONETAIRE') AND ${compteVisible('ct')}`;

interface Negociation {
  id: number; numero: string; statut: Onglet; type: 'ACH' | 'VTT'; marche: TypeHorsBourse; sens: Sens; dateOperation: string; dateValeur: string;
  libelle: string; quantite: number; cours: number; brut: number; interets: number; frais: number; net: number; saisiPar: string;
  motifAnnulation: string | null; idCompteTitre: number; idCompteEspeces: number; compte: string; client: string | null; idTiers: number | null;
  resident: boolean | null; idTitre: number; titre: string; titreLibelle: string; typeTitre: string; tauxClient: number | null;
  tauxSdb: number | null; prixSdb: number | null; marge: number | null; referenceDepositaire: string | null; idSocieteContrepartie: number | null;
  contrepartie: string | null; cmp: number | null; coutAcquisition: number | null; repris: boolean;
}

const versNegociation = (x: Record<string, unknown>) => ({
  ...x, quantite: Number(x.quantite), cours: Number(x.cours), brut: Number(x.brut), interets: Number(x.interets), frais: Number(x.frais),
  net: Number(x.net), tauxClient: nombre(x.tauxClient), tauxSdb: nombre(x.tauxSdb), prixSdb: nombre(x.prixSdb), marge: nombre(x.marge),
  cmp: nombre(x.cmp), coutAcquisition: nombre(x.coutAcquisition), repris: x.legacy != null, legacy: undefined,
}) as unknown as Negociation;

export async function lister(ex: Executant, l: Lecteur, f: { onglet: Onglet; marche?: TypeHorsBourse; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l).input('statut', sql.NVarChar(32), f.onglet).input('marche', sql.NVarChar(32), f.marche ?? null)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
        AND op.statut = @statut AND (@marche IS NULL OR tt.type_transaction = @marche)
        AND (@motif IS NULL OR op.numero LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR ti.code LIKE @motif ESCAPE N'\\' OR so.raison_sociale LIKE @motif ESCAPE N'\\')
      ORDER BY op.date_operation DESC, op.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versNegociation));
}

export async function compteurs(ex: Executant, l: Lecteur, marche?: TypeHorsBourse) {
  const r = await avecLecteur(requete(ex), l).input('marche', sql.NVarChar(32), marche ?? null).query(`
    SELECT op.statut, COUNT(*) AS n FROM tenue.operation op
    JOIN marche.transaction_titre tt ON tt.id_operation = op.id
    JOIN tenue.compte_titre ct ON ct.id = op.id_compte_titre
    WHERE tt.type_transaction IN (N'GRE_A_GRE', N'TITRE_PRIVE', N'MONETAIRE') AND (@marche IS NULL OR tt.type_transaction = @marche)
      AND ${compteVisible('ct')}
    GROUP BY op.statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((o) => [o, n[o] ?? 0])) as Record<Onglet, number>;
}

async function lire(ex: Executant, l: Lecteur, id: number, verrou = false) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(
    `${LISTE.replace('FROM tenue.operation op', `FROM tenue.operation op${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)} AND op.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'NEGOCIATION_INCONNUE', 'Transaction hors bourse introuvable.');
  return versNegociation(r.recordset[0]!);
}

export async function fiche(ex: Executant, l: Lecteur, id: number, login: string) {
  const n = await lire(ex, l, id);
  const op = await lireEtatOperation(ex, id);
  return {
    negociation: n,
    frais: await lireFrais(ex, id),
    etapes: await etapesAffichees(ex, id),
    validation: await possibiliteValidation(ex, l.idUtilisateur, op, 'transaction'),
    piece: await pieceDe(ex, id),
    actions: { annuler: ['EN_ATTENTE', 'REJETEE'].includes(n.statut) && (await annulable(ex, id)) && n.saisiPar === login },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Saisie

export interface SaisieHorsBourse {
  marche: TypeHorsBourse;
  sens: Sens;
  idCompteTitre: number;
  idTitre: number;
  quantite: number;
  /** Prix unitaire appliqué au client. */
  cours: number;
  interets: number;
  dateValeur: string | null;
  idSocieteContrepartie: number | null;
  referenceDepositaire: string | null;
  /** Marché monétaire : taux et prix de la société. */
  tauxClient: number | null;
  tauxSdb: number | null;
  prixSdb: number | null;
}

async function lireTitre(ex: Executant, idTitre: number, marche: TypeHorsBourse) {
  const r = await requete(ex).input('t', sql.BigInt, idTitre).query(`
    SELECT ti.code, ti.statut, ti.type_titre AS typeTitre, ti.est_cote AS cote FROM referentiel.titre ti WHERE ti.id = @t`);
  const t = r.recordset[0] as { code: string; statut: string; typeTitre: string; cote: boolean } | undefined;
  if (!t) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  if (t.statut !== 'ACTIF') {
    throw refusAlerte('ALR-038', new ErreurMetier(409, 'TITRE_INDISPONIBLE', `${t.code} est échu ou n’est plus actif : il ne se négocie plus.`));
  }
  if (!TITRES_ADMIS[marche].includes(t.typeTitre)) {
    throw new ErreurMetier(400, 'TITRE_HORS_MARCHE', marche === 'MONETAIRE'
      ? `${t.code} n’est ni un bon ni une obligation du Trésor : il ne se traite pas au marché monétaire.`
      : `${t.code} (${t.typeTitre}) ne se traite pas sur ce marché.`);
  }
  if (marche === 'TITRE_PRIVE' && t.cote) {
    throw new ErreurMetier(400, 'TITRE_COTE', `${t.code} est coté : il se négocie en bourse, pas comme titre privé.`);
  }
  return t;
}

function controler(s: SaisieHorsBourse) {
  if (!Number.isInteger(s.quantite) || s.quantite <= 0) throw new ErreurMetier(400, 'QUANTITE_INVALIDE', 'La quantité est un nombre entier positif.');
  if (s.cours <= 0) throw new ErreurMetier(400, 'PRIX_INVALIDE', 'Le prix est positif.');
  if (s.interets < 0) throw new ErreurMetier(400, 'INTERETS_INVALIDES', 'Les intérêts courus ne sont pas négatifs.');
  if (s.marche === 'GRE_A_GRE' && !s.idSocieteContrepartie) {
    throw new ErreurMetier(400, 'CONTREPARTIE_REQUISE', 'Indiquez la contrepartie de la transaction de gré à gré.');
  }
  if (s.marche !== 'MONETAIRE' && (s.tauxClient != null || s.tauxSdb != null || s.prixSdb != null)) {
    throw new ErreurMetier(400, 'TAUX_HORS_MONETAIRE', 'Les taux client et SDB ne concernent que le marché monétaire.');
  }
}

/** Marge de la société au marché monétaire : écart entre le prix client et le prix SDB ; une marge négative est refusée. */
function marge(s: SaisieHorsBourse) {
  if (s.marche !== 'MONETAIRE' || s.prixSdb == null) return null;
  const m = arrondiFcfa((s.sens === 'ACHAT' ? s.cours - s.prixSdb : s.prixSdb - s.cours) * s.quantite);
  if (m < 0) {
    throw new ErreurMetier(400, 'MARGE_NEGATIVE', s.sens === 'ACHAT'
      ? 'Le prix client est inférieur au prix SDB : la société vendrait à perte.'
      : 'Le prix client dépasse le prix SDB : la société achèterait à perte.');
  }
  return m;
}

async function frais(ex: Executant, s: SaisieHorsBourse, typeTitre: string, brut: number, date: string): Promise<LigneFrais[]> {
  const code = codeCommissionHorsBourse(typeTitre, s.marche === 'MONETAIRE');
  if (!code) return [];
  return (await fraisCommission(ex, { code, idCompteTitre: s.idCompteTitre, base: brut, date, quoi: 'cette transaction hors bourse' })).lignes;
}

/** Calcul sans écriture, pour l'écran de saisie. */
export async function estimer(ex: Executant, l: Lecteur, s: SaisieHorsBourse) {
  controler(s);
  const seance = await seanceOuverte(ex);
  const titre = await lireTitre(ex, s.idTitre, s.marche);
  await situationCompteTitre(ex, l, s.idCompteTitre);
  const brut = arrondiFcfa(s.cours * s.quantite);
  const lignes = await frais(ex, s, titre.typeTitre, brut, seance.dateSeance);
  const total = lignes.reduce((t, f) => t + f.montant, 0);
  const interets = arrondiFcfa(s.interets);
  const net = s.sens === 'ACHAT' ? brut + interets + total : brut + interets - total;
  return { brut, interets, frais: lignes, totalFrais: total, net, marge: marge(s) };
}

/** Saisie : opération en attente ; achat — provision réservée (ALR-021) ; vente — titres réservés (ALR-032, ALR-033). */
export async function saisir(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieHorsBourse) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  controler(s);
  const compte = await compteOperationnel(tx, s.idCompteTitre);
  if (!compte.idCompteEspeces) throw new ErreurMetier(409, 'COMPTE_ESPECES_ABSENT', `Le compte ${compte.numero} n’a pas de compte espèces en francs CFA.`);
  const sit = await situationCompteTitre(tx, l, compte.id);
  const titre = await lireTitre(tx, s.idTitre, s.marche);
  const m = marge(s);
  const brut = arrondiFcfa(s.cours * s.quantite);
  const interets = arrondiFcfa(s.interets);
  const lignes = await frais(tx, s, titre.typeTitre, brut, seance.dateSeance);
  const totalFrais = lignes.reduce((t, f) => t + f.montant, 0);
  const achat = s.sens === 'ACHAT';
  const net = achat ? brut + interets + totalFrais : brut + interets - totalFrais;
  if (net < 0) throw new ErreurMetier(400, 'NET_NEGATIF', 'Les frais dépassent le produit de la vente.');
  if (achat) exigerProvision(net, sit.provision, 'cet achat');
  else await exigerPosition(tx, compte.id, s.idTitre, s.quantite, 'cette vente', titre.code);

  const nature = { GRE_A_GRE: 'de gré à gré', TITRE_PRIVE: 'de titres privés', MONETAIRE: 'au marché monétaire' }[s.marche];
  const op = await creerOperation(tx, auteur, {
    type: achat ? 'ACH' : 'VTT', prefixe: PREFIXE_OPERATION, seance, dateValeur: s.dateValeur ?? seance.dateSeance,
    libelle: `${achat ? 'Achat' : 'Vente'} ${nature} ${quantiteLisible(s.quantite)} ${titre.code}`, reference: s.referenceDepositaire,
    idCompteTitre: compte.id, idCompteEspeces: compte.idCompteEspeces, idTitre: s.idTitre, quantite: s.quantite, prix: s.cours, brut,
    interets, frais: lignes, net,
  });
  await requete(tx).input('op', sql.BigInt, op.id).input('type', sql.NVarChar(32), s.marche).input('sens', sql.NVarChar(8), s.sens)
    .input('titre', sql.BigInt, s.idTitre).input('q', sql.Decimal(18, 6), s.quantite).input('cours', sql.Decimal(18, 6), s.cours)
    .input('brut', sql.Decimal(18, 4), brut).input('interets', sql.Decimal(18, 4), interets || null)
    .input('tc', sql.Decimal(12, 6), s.tauxClient).input('ts', sql.Decimal(12, 6), s.tauxSdb).input('ps', sql.Decimal(18, 6), s.prixSdb)
    .input('marge', sql.Decimal(18, 4), m).input('so', sql.BigInt, s.idSocieteContrepartie).input('ref', sql.NVarChar(64), s.referenceDepositaire)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO marche.transaction_titre (id_operation, type_transaction, sens, id_titre, quantite, cours, montant_brut, interets_courus,
                                            taux_client, taux_sdb, prix_sdb, marge, id_societe_contrepartie, reference_depositaire, cree_par)
      VALUES (@op, @type, @sens, @titre, @q, @cours, @brut, @interets, @tc, @ts, @ps, @marge, @so, @ref, @auteur)`);
  if (achat) {
    await reserverEspeces(tx, auteur, { idCompteEspeces: compte.idCompteEspeces, montant: net, motif: `Achat ${op.numero}`, origine: ORIGINE, idOrigine: op.id });
  } else {
    await reserverTitres(tx, auteur, { idCompteTitre: compte.id, idTitre: s.idTitre, quantite: s.quantite, motif: `Vente ${op.numero}`, origine: ORIGINE, idOrigine: op.id });
  }
  await annoncerEtape(tx, auteur, OBJET, op.id, op.id, `${achat ? 'achat' : 'vente'} ${nature} ${op.numero}`);
  await auditer(tx, {
    idUtilisateur, action: 'NEGOCIATION_SAISIE', entite: 'tenue.operation', idEntite: op.id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero: op.numero, marche: s.marche, sens: s.sens, titre: titre.code, quantite: s.quantite, cours: s.cours, net, marge: m },
  });
  return { id: op.id, numero: op.numero, brut, interets, frais: totalFrais, net, marge: m };
}

// ---------------------------------------------------------------------------------------------------------------
// Validation, rejet, annulation

async function denouer(tx: sql.Transaction, auteur: Auteur, seance: { id: number; dateSeance: string }, n: Negociation) {
  await leverReservations(tx, auteur, ORIGINE, n.id);
  const achat = n.sens === 'ACHAT';
  if (achat) exigerProvision(n.net, (await situationCompteTitre(tx, TOUS, n.idCompteTitre)).provision, 'dénouer l’achat');
  else await exigerPosition(tx, n.idCompteTitre, n.idTitre, n.quantite, 'dénouer la vente', n.titre);
  await marquerValidees(tx, auteur, [n.id]);
  await mouvementTitres(tx, auteur, {
    idOperation: n.id, seance, idCompteTitre: n.idCompteTitre, idTitre: n.idTitre, sens: achat ? 'CREDIT' : 'DEBIT', quantite: n.quantite,
    prix: n.cours, dateValeur: n.dateValeur,
  });
  await mouvementEspeces(tx, auteur, {
    idOperation: n.id, seance, idCompteEspeces: n.idCompteEspeces, sens: achat ? 'DEBIT' : 'CREDIT', montant: n.net, dateValeur: n.dateValeur,
  });
  const frais = await lireFrais(tx, n.id);
  await genererPieceOperation(tx, auteur, {
    idOperation: n.id, codeTypeOperation: n.type, dateEcriture: seance.dateSeance,
    montants: {
      PRINCIPAL: n.net, TRESORERIE: n.brut + n.interets, COMMISSION: sommeFrais(frais, 'COURTAGE'),
      COMMISSION_MARCHE: sommeFrais(frais, 'COURTAGE_BVMAC', 'DCU'), TVA: sommeFrais(frais, 'TVA'),
    },
    idTiers: n.idTiers, nonResident: n.resident === false, idCompteTresorerie: null,
    libelle: `${n.numero} ${n.libelle}`, numeroPiece: n.referenceDepositaire ?? n.numero, reference: n.numero,
  });
  await requete(tx).input('op', sql.BigInt, n.id).input('ct', sql.BigInt, n.idCompteTitre).input('titre', sql.BigInt, n.idTitre)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tt SET cmp = p.cmp, cout_acquisition = p.cout_acquisition, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      FROM marche.transaction_titre tt
      LEFT JOIN tenue.position p ON p.id_compte_titre = @ct AND p.id_titre = @titre
      WHERE tt.id_operation = @op`);
}

const designation = (n: Negociation) => `${n.sens === 'ACHAT' ? 'achat' : 'vente'} ${n.numero}`;

export async function valider(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const n = await lire(tx, l, id, true);
  if (n.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'La transaction n’est pas en attente de validation.');
  const { dernier, niveau } = await validerNiveau(tx, auteur, [id], 'transaction');
  if (dernier) {
    await denouer(tx, auteur, seance, n);
    await annoncerIssue(tx, auteur, OBJET, id, id, 'VALIDEE', { designation: designation(n) });
  } else {
    await annoncerEtape(tx, auteur, OBJET, id, id, designation(n));
  }
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'NEGOCIATION_VALIDEE' : 'NEGOCIATION_NIVEAU_VALIDE', entite: 'tenue.operation', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: n.numero, marche: n.marche, niveau },
  });
  return { id, numero: n.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau };
}

export async function rejeter(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const n = await lire(tx, l, id, true);
  await rejeterNiveau(tx, auteur, [id], motif, 'transaction');
  await annoncerIssue(tx, auteur, OBJET, id, id, 'REJETEE', { motif, designation: designation(n) });
  await auditer(tx, {
    idUtilisateur, action: 'NEGOCIATION_REJETEE', entite: 'tenue.operation', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: n.numero, motif },
  });
  return { id, numero: n.numero, statut: 'REJETEE' as const };
}

export async function annuler(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const n = await lire(tx, l, id, true);
  await annulerOperations(tx, auteur, [id], motif);
  await leverReservations(tx, auteur, ORIGINE, id);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'NEGOCIATION_ANNULEE', entite: 'tenue.operation', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: n.numero, motif },
  });
  return { id, numero: n.numero, statut: 'ANNULEE' as const };
}

/** Titres proposés à la saisie selon le marché. */
export async function titres(ex: Executant, f: { marche: TypeHorsBourse; recherche?: string }) {
  const r = await requete(ex).input('motif', sql.NVarChar(200), contient(f.recherche)).input('prive', sql.Bit, f.marche === 'TITRE_PRIVE' ? 1 : 0).query(`
    SELECT TOP 30 CAST(ti.id AS INT) AS id, ti.code, ti.libelle, ti.type_titre AS typeTitre, ti.est_cote AS cote, ti.valeur_nominale AS nominal,
           (SELECT TOP 1 c.cours_cloture FROM referentiel.cours_titre c WHERE c.id_titre = ti.id AND c.valide = 1 ORDER BY c.id_seance DESC) AS cours
    FROM referentiel.titre ti
    WHERE ti.statut = N'ACTIF' AND ti.type_titre IN (${TITRES_ADMIS[f.marche].map((t) => `N'${t}'`).join(', ')})
      AND (@prive = 0 OR ti.est_cote = 0)
      AND (@motif IS NULL OR ti.code LIKE @motif ESCAPE N'\\' OR ti.libelle LIKE @motif ESCAPE N'\\' OR ti.code_isin LIKE @motif ESCAPE N'\\')
    ORDER BY ti.code`);
  return r.recordset.map((x) => ({ ...x, nominal: nombre(x.nominal), cours: nombre(x.cours) })) as {
    id: number; code: string; libelle: string; typeTitre: string; cote: boolean; nominal: number | null; cours: number | null;
  }[];
}
