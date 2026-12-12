import { TAILLE_PAGE } from '../administration/journal.js';
import { genererPieceOperation } from '../compta/ecritures.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { annoncerEtape, annoncerIssue, etapesAffichees } from '../tenue/circuit.js';
import { arrondiFcfa } from '../tenue/fiscalite.js';
import { situationCompteTitre } from '../tenue/mouvementsEspeces.js';
import { codeCommissionHorsBourse, fraisCommission, tauxTva, type LigneFrais } from './frais.js';
import { seanceOuverte } from './negociation.js';
import {
  annulable, annulerOperations, compteOperationnel, creerOperation, exigerPosition, exigerProvision, exigerUtilisateur, leverReservations,
  lireEtatOperation, lireFrais, marquerValidees, mouvementEspeces, mouvementTitres, pieceDe, possibiliteValidation, quantiteLisible,
  rejeterNiveau, reserverEspeces, reserverTitres, sommeFrais, validerNiveau, type Seance,
} from './operations.js';

/**
 * Transactions sur dossier (EXF-171, EXF-172, EXD-013, RGM-117) : cession de titres hors marché entre deux clients de
 * la société, autorisée par la BVMAC. Le prix négocié (prix × quantité) passe de l'acquéreur au cédant ; chaque partie
 * paie, sur le montant brut au cours du jour (cours × quantité), le courtage de la société et sa TVA, la commission
 * BVMAC et celle du dépositaire central — comme Atlantis (ATL-TSD-00000001 : 1 760 000 négociés, 16 133 de frais par
 * partie). Une opération VTT pour le cédant, une ACH pour l'acquéreur, validées ensemble.
 */

const OBJET = 'DOSSIER';
const PREFIXE = 'TSD';
const PREFIXE_OPERATION = 'TRS';
const ORIGINE = 'TRANSACTION_DOSSIER';
const TOUS: Lecteur = { idUtilisateur: 0, voitSensibles: true };

/** Taux par défaut relevés dans les dossiers d'Atlantis, en pourcentage (Q-62). */
export const TAUX_BVMAC_DOSSIER = 0.2;
export const TAUX_DCU_DOSSIER = 0.1;

export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const ENTETE = `
  SELECT CAST(d.id AS INT) AS id, d.numero, d.statut, ${jour('d.date_operation', 'dateOperation')}, ${jour('d.date_autorisation', 'dateAutorisation')},
         d.cree_par AS saisiPar, d.legacy_id_atlantis AS legacy, CONVERT(CHAR(19), d.valide_le, 126) AS valideLe,
         CAST(cc.id AS INT) AS idCompteCedant, cc.numero AS compteCedant, tc.nom_ou_raison_sociale AS cedant,
         CAST(ca.id AS INT) AS idCompteAcquereur, ca.numero AS compteAcquereur, ta.nom_ou_raison_sociale AS acquereur,
         (SELECT COUNT(*) FROM marche.transaction_dossier_ligne l WHERE l.id_transaction_dossier = d.id) AS lignes,
         (SELECT ISNULL(SUM(l.montant_negocie), 0) FROM marche.transaction_dossier_ligne l WHERE l.id_transaction_dossier = d.id) AS negocie,
         (SELECT ISNULL(SUM(l.montant_total_cedant), 0) FROM marche.transaction_dossier_ligne l WHERE l.id_transaction_dossier = d.id) AS totalCedant,
         (SELECT ISNULL(SUM(l.montant_total_acquereur), 0) FROM marche.transaction_dossier_ligne l WHERE l.id_transaction_dossier = d.id) AS totalAcquereur
  FROM marche.transaction_dossier d
  JOIN tenue.compte_titre cc ON cc.id = d.id_compte_cedant
  LEFT JOIN referentiel.client ccc ON ccc.id = cc.id_client
  LEFT JOIN referentiel.tiers tc ON tc.id = ccc.id_tiers
  JOIN tenue.compte_titre ca ON ca.id = d.id_compte_acquereur
  LEFT JOIN referentiel.client cca ON cca.id = ca.id_client
  LEFT JOIN referentiel.tiers ta ON ta.id = cca.id_tiers`;

const VISIBLE = `(${compteVisible('cc')} OR ${compteVisible('ca')})`;

interface Entete {
  id: number; numero: string; statut: Onglet; dateOperation: string; dateAutorisation: string | null; saisiPar: string; valideLe: string | null;
  idCompteCedant: number; compteCedant: string; cedant: string | null; idCompteAcquereur: number; compteAcquereur: string; acquereur: string | null;
  lignes: number; negocie: number; totalCedant: number; totalAcquereur: number; repris: boolean;
}

const versEntete = (x: Record<string, unknown>) => ({
  ...x, lignes: Number(x.lignes), negocie: Number(x.negocie), totalCedant: Number(x.totalCedant), totalAcquereur: Number(x.totalAcquereur),
  repris: x.legacy != null, legacy: undefined,
}) as unknown as Entete;

export async function lister(ex: Executant, l: Lecteur, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l).input('statut', sql.NVarChar(32), f.onglet).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${ENTETE}
      WHERE d.statut = @statut AND ${VISIBLE}
        AND (@motif IS NULL OR d.numero LIKE @motif ESCAPE N'\\' OR cc.numero LIKE @motif ESCAPE N'\\' OR ca.numero LIKE @motif ESCAPE N'\\'
             OR tc.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR ta.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
             OR EXISTS (SELECT 1 FROM marche.transaction_dossier_ligne x JOIN referentiel.titre ti ON ti.id = x.id_titre
                        WHERE x.id_transaction_dossier = d.id AND ti.code LIKE @motif ESCAPE N'\\'))
      ORDER BY d.date_operation DESC, d.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versEntete));
}

export async function compteurs(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT d.statut, COUNT(*) AS n FROM marche.transaction_dossier d
    JOIN tenue.compte_titre cc ON cc.id = d.id_compte_cedant
    JOIN tenue.compte_titre ca ON ca.id = d.id_compte_acquereur
    WHERE ${VISIBLE} GROUP BY d.statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((o) => [o, n[o] ?? 0])) as Record<Onglet, number>;
}

async function lireEntete(ex: Executant, l: Lecteur, id: number, verrou = false) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(
    `${ENTETE.replace('FROM marche.transaction_dossier d', `FROM marche.transaction_dossier d${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)}
     WHERE d.id = @id AND ${VISIBLE}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'DOSSIER_INCONNU', 'Transaction sur dossier introuvable.');
  return versEntete(r.recordset[0]!);
}

interface LigneLue {
  id: number; idTitre: number; titre: string; titreLibelle: string; quantite: number; prixUnitaire: number; cours: number; negocie: number;
  brut: number; totalCedant: number; totalAcquereur: number; idOperationCedant: number | null; operationCedant: string | null;
  idOperationAcquereur: number | null; operationAcquereur: string | null;
}

async function lireLignes(ex: Executant, id: number) {
  const r = await requete(ex).input('d', sql.BigInt, id).query(`
    SELECT CAST(l.id AS INT) AS id, CAST(ti.id AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle, l.quantite,
           ISNULL(l.prix_unitaire, 0) AS prixUnitaire, ISNULL(l.cours, 0) AS cours, ISNULL(l.montant_negocie, 0) AS negocie,
           ISNULL(l.montant_brut, 0) AS brut, ISNULL(l.montant_total_cedant, 0) AS totalCedant, ISNULL(l.montant_total_acquereur, 0) AS totalAcquereur,
           CAST(l.id_operation_cedant AS INT) AS idOperationCedant, oc.numero AS operationCedant,
           CAST(l.id_operation_acquereur AS INT) AS idOperationAcquereur, oa.numero AS operationAcquereur
    FROM marche.transaction_dossier_ligne l
    JOIN referentiel.titre ti ON ti.id = l.id_titre
    LEFT JOIN tenue.operation oc ON oc.id = l.id_operation_cedant
    LEFT JOIN tenue.operation oa ON oa.id = l.id_operation_acquereur
    WHERE l.id_transaction_dossier = @d ORDER BY l.id`);
  return r.recordset.map((x) => ({
    ...x, quantite: Number(x.quantite), prixUnitaire: Number(x.prixUnitaire), cours: Number(x.cours), negocie: Number(x.negocie),
    brut: Number(x.brut), totalCedant: Number(x.totalCedant), totalAcquereur: Number(x.totalAcquereur),
  })) as LigneLue[];
}

const operationsDe = (lignes: LigneLue[]) =>
  lignes.flatMap((x) => [x.idOperationCedant, x.idOperationAcquereur]).filter((x): x is number => x != null);

export async function fiche(ex: Executant, l: Lecteur, id: number, login: string) {
  const d = await lireEntete(ex, l, id);
  const lignes = await lireLignes(ex, id);
  const ops = operationsDe(lignes);
  const premiere = ops.length ? await lireEtatOperation(ex, ops[0]!) : null;
  const frais = [];
  const pieces = [];
  for (const x of lignes) {
    if (x.idOperationCedant) frais.push(...(await lireFrais(ex, x.idOperationCedant)).map((f) => ({ ...f, partie: 'CEDANT', titre: x.titre })));
    if (x.idOperationAcquereur) frais.push(...(await lireFrais(ex, x.idOperationAcquereur)).map((f) => ({ ...f, partie: 'ACQUEREUR', titre: x.titre })));
  }
  for (const op of ops) {
    const p = await pieceDe(ex, op);
    if (p) pieces.push(p);
  }
  return {
    dossier: d,
    lignes,
    frais,
    etapes: premiere ? await etapesAffichees(ex, premiere.id) : [],
    validation: await possibiliteValidation(ex, l.idUtilisateur, d.statut === 'EN_ATTENTE' ? premiere : null, 'transaction sur dossier'),
    pieces,
    actions: {
      annuler: ['EN_ATTENTE', 'REJETEE'].includes(d.statut) && ops.length > 0 && (await annulable(ex, ops[0]!)) && d.saisiPar === login,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Saisie

export interface LigneDossier {
  idTitre: number;
  quantite: number;
  /** Prix négocié entre les parties. */
  prixUnitaire: number;
  /** Cours du jour : assiette des frais (RGM-117). */
  cours: number;
}

export interface SaisieDossier {
  idCompteCedant: number;
  idCompteAcquereur: number;
  /** Date de l'autorisation de la BVMAC (EXF-172). */
  dateAutorisation: string | null;
  /** Courtage de la société, en % ; à défaut, le barème de chaque partie. */
  tauxSdb: number | null;
  tauxBvmac: number;
  tauxDcu: number;
  lignes: LigneDossier[];
}

async function lireTitre(ex: Executant, idTitre: number) {
  const r = await requete(ex).input('t', sql.BigInt, idTitre).query(`
    SELECT ti.code, ti.statut, ti.type_titre AS typeTitre FROM referentiel.titre ti WHERE ti.id = @t`);
  const t = r.recordset[0] as { code: string; statut: string; typeTitre: string } | undefined;
  if (!t) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  if (t.statut !== 'ACTIF') {
    throw refusAlerte('ALR-038', new ErreurMetier(409, 'TITRE_INDISPONIBLE', `${t.code} est échu ou n’est plus actif : il ne se cède plus.`));
  }
  return t;
}

/** Frais d'une partie sur le montant brut : courtage de la société et sa TVA, BVMAC, dépositaire central (sans TVA). */
export async function fraisPartie(
  ex: Executant, p: { idCompteTitre: number; typeTitre: string; brut: number; date: string; tauxSdb: number | null; tauxBvmac: number; tauxDcu: number },
): Promise<LigneFrais[]> {
  const lignes: LigneFrais[] = [];
  if (p.tauxSdb != null) {
    const courtage = arrondiFcfa((p.brut * p.tauxSdb) / 100);
    if (courtage > 0) {
      lignes.push({ nature: 'COURTAGE', idTypeCommission: null, libelle: 'Courtage de la société', base: p.brut, taux: p.tauxSdb, montant: courtage });
      const taux = await tauxTva(ex, p.date);
      const tva = arrondiFcfa((courtage * taux) / 100);
      if (tva > 0) lignes.push({ nature: 'TVA', idTypeCommission: null, libelle: 'TVA sur commissions', base: courtage, taux, montant: tva });
    }
  } else {
    const code = codeCommissionHorsBourse(p.typeTitre);
    if (code) lignes.push(...(await fraisCommission(ex, { code, idCompteTitre: p.idCompteTitre, base: p.brut, date: p.date, quoi: 'cette transaction sur dossier' })).lignes);
  }
  const bvmac = arrondiFcfa((p.brut * p.tauxBvmac) / 100);
  if (bvmac > 0) lignes.push({ nature: 'COURTAGE_BVMAC', idTypeCommission: null, libelle: 'Commission BVMAC', base: p.brut, taux: p.tauxBvmac, montant: bvmac });
  const dcu = arrondiFcfa((p.brut * p.tauxDcu) / 100);
  if (dcu > 0) lignes.push({ nature: 'DCU', idTypeCommission: null, libelle: 'Commission du dépositaire central', base: p.brut, taux: p.tauxDcu, montant: dcu });
  return lignes;
}

function controler(s: SaisieDossier) {
  if (s.idCompteCedant === s.idCompteAcquereur) throw new ErreurMetier(400, 'COMPTES_IDENTIQUES', 'Le cédant et l’acquéreur sont deux comptes différents.');
  if (!s.lignes.length) throw new ErreurMetier(400, 'LIGNES_ABSENTES', 'Une transaction sur dossier porte au moins une ligne de titres.');
  for (const t of [s.tauxSdb ?? 0, s.tauxBvmac, s.tauxDcu]) {
    if (t < 0 || t > 10) throw new ErreurMetier(400, 'TAUX_INVALIDE', 'Les taux de frais sont compris entre 0 et 10 %.');
  }
  const titres = new Set<number>();
  for (const x of s.lignes) {
    if (!Number.isInteger(x.quantite) || x.quantite <= 0) throw new ErreurMetier(400, 'QUANTITE_INVALIDE', 'Chaque ligne cède un nombre entier de titres.');
    if (x.prixUnitaire <= 0 || x.cours <= 0) throw new ErreurMetier(400, 'PRIX_INVALIDE', 'Le prix négocié et le cours du jour sont positifs.');
    if (titres.has(x.idTitre)) throw new ErreurMetier(400, 'TITRE_EN_DOUBLE', 'Un titre ne figure qu’une fois par transaction.');
    titres.add(x.idTitre);
  }
}

/**
 * Saisie : par ligne, une vente en attente pour le cédant (net = négocié − frais) et un achat pour l'acquéreur
 * (net = négocié + frais) ; titres du cédant réservés (ALR-032, ALR-033), total de l'acquéreur réservé (ALR-021).
 */
export async function saisir(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieDossier) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  controler(s);
  const cedant = await compteOperationnel(tx, s.idCompteCedant);
  const acquereur = await compteOperationnel(tx, s.idCompteAcquereur);
  await situationCompteTitre(tx, l, cedant.id);
  const sitAcquereur = await situationCompteTitre(tx, l, acquereur.id);
  for (const c of [cedant, acquereur]) {
    if (!c.idCompteEspeces) throw new ErreurMetier(409, 'COMPTE_ESPECES_ABSENT', `Le compte ${c.numero} n’a pas de compte espèces en francs CFA.`);
  }

  // Tout se contrôle avant la première écriture : positions, frais, provision de l'acquéreur.
  const taux = { tauxSdb: s.tauxSdb, tauxBvmac: s.tauxBvmac, tauxDcu: s.tauxDcu };
  const calculs = [];
  for (const x of s.lignes) {
    const titre = await lireTitre(tx, x.idTitre);
    await exigerPosition(tx, cedant.id, x.idTitre, x.quantite, 'cette cession', titre.code);
    const brut = arrondiFcfa(x.cours * x.quantite);
    const negocie = arrondiFcfa(x.prixUnitaire * x.quantite);
    const fraisC = await fraisPartie(tx, { idCompteTitre: cedant.id, typeTitre: titre.typeTitre, brut, date: seance.dateSeance, ...taux });
    const fraisA = await fraisPartie(tx, { idCompteTitre: acquereur.id, typeTitre: titre.typeTitre, brut, date: seance.dateSeance, ...taux });
    const netC = negocie - fraisC.reduce((t, f) => t + f.montant, 0);
    const netA = negocie + fraisA.reduce((t, f) => t + f.montant, 0);
    if (netC < 0) throw new ErreurMetier(400, 'NET_NEGATIF', `Les frais de ${titre.code} dépassent le prix négocié : le cédant ne recevrait rien.`);
    calculs.push({ x, titre, brut, negocie, fraisC, fraisA, netC, netA });
  }
  const totalCedant = calculs.reduce((t, c) => t + c.netC, 0);
  const totalAcquereur = calculs.reduce((t, c) => t + c.netA, 0);
  exigerProvision(totalAcquereur, sitAcquereur.provision, 'cette acquisition sur dossier');

  const numero = await prochainNumero(tx, PREFIXE, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx).input('numero', sql.NVarChar(64), numero).input('s', sql.BigInt, seance.id).input('d', sql.Date, seance.dateSeance)
    .input('da', sql.Date, s.dateAutorisation).input('cc', sql.BigInt, cedant.id).input('ca', sql.BigInt, acquereur.id)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.transaction_dossier (numero, id_seance, date_operation, date_autorisation, id_compte_cedant, id_compte_acquereur, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@numero, @s, @d, @da, @cc, @ca, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);

  for (const { x, titre, brut, negocie, fraisC, fraisA, netC, netA } of calculs) {
    const commun = {
      prefixe: PREFIXE_OPERATION, seance, dateValeur: seance.dateSeance, reference: numero, numeroPiece: numero,
      idTitre: x.idTitre, quantite: x.quantite, prix: x.prixUnitaire, brut: negocie, cle: null,
    };
    const opC = await creerOperation(tx, auteur, {
      ...commun, type: 'VTT', libelle: `Cession sur dossier ${quantiteLisible(x.quantite)} ${titre.code} à ${acquereur.numero}`,
      idCompteTitre: cedant.id, idCompteEspeces: cedant.idCompteEspeces, frais: fraisC, net: netC,
    });
    const opA = await creerOperation(tx, auteur, {
      ...commun, type: 'ACH', libelle: `Acquisition sur dossier ${quantiteLisible(x.quantite)} ${titre.code} de ${cedant.numero}`,
      idCompteTitre: acquereur.id, idCompteEspeces: acquereur.idCompteEspeces, frais: fraisA, net: netA,
    });
    await requete(tx).input('d', sql.BigInt, id).input('t', sql.BigInt, x.idTitre).input('q', sql.Decimal(18, 6), x.quantite)
      .input('pu', sql.Decimal(18, 6), x.prixUnitaire).input('cours', sql.Decimal(18, 6), x.cours).input('neg', sql.Decimal(18, 4), negocie)
      .input('brut', sql.Decimal(18, 4), brut).input('tc', sql.Decimal(18, 4), netC).input('ta', sql.Decimal(18, 4), netA)
      .input('oc', sql.BigInt, opC.id).input('oa', sql.BigInt, opA.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO marche.transaction_dossier_ligne (id_transaction_dossier, id_titre, quantite, prix_unitaire, cours, montant_negocie, montant_brut,
                                                      montant_total_cedant, montant_total_acquereur, id_operation_cedant, id_operation_acquereur, cree_par)
        VALUES (@d, @t, @q, @pu, @cours, @neg, @brut, @tc, @ta, @oc, @oa, @auteur)`);
    await reserverTitres(tx, auteur, { idCompteTitre: cedant.id, idTitre: x.idTitre, quantite: x.quantite, motif: `Cession sur dossier ${numero}`, origine: ORIGINE, idOrigine: id });
  }
  await reserverEspeces(tx, auteur, { idCompteEspeces: acquereur.idCompteEspeces!, montant: totalAcquereur, motif: `Acquisition sur dossier ${numero}`, origine: ORIGINE, idOrigine: id });

  const premiere = (await lireLignes(tx, id))[0]!.idOperationCedant!;
  await annoncerEtape(tx, auteur, OBJET, id, premiere, `transaction sur dossier ${numero}`);
  await auditer(tx, {
    idUtilisateur, action: 'DOSSIER_SAISI', entite: 'marche.transaction_dossier', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero, cedant: cedant.numero, acquereur: acquereur.numero, lignes: s.lignes.length, totalCedant, totalAcquereur },
  });
  return { id, numero, totalCedant, totalAcquereur };
}

// ---------------------------------------------------------------------------------------------------------------
// Validation, rejet, annulation

/** Pièce SC_VTT ou SC_ACH : le négocié passe par la trésorerie, le net par le compte du client. */
async function piece(tx: sql.Transaction, auteur: Auteur, seance: Seance, d: Entete, idOperation: number, type: 'ACH' | 'VTT', negocie: number, net: number,
  compte: { idTiers: number | null; resident: boolean | null }, libelle: string, reference: string | null) {
  const frais = await lireFrais(tx, idOperation);
  await genererPieceOperation(tx, auteur, {
    idOperation, codeTypeOperation: type, dateEcriture: seance.dateSeance,
    montants: {
      PRINCIPAL: net, TRESORERIE: negocie, COMMISSION: sommeFrais(frais, 'COURTAGE'),
      COMMISSION_MARCHE: sommeFrais(frais, 'COURTAGE_BVMAC', 'DCU'), TVA: sommeFrais(frais, 'TVA'),
    },
    idTiers: compte.idTiers, nonResident: compte.resident === false, idCompteTresorerie: null,
    libelle: `${d.numero} ${libelle}`, numeroPiece: d.numero, reference,
  });
}

async function denouer(tx: sql.Transaction, auteur: Auteur, seance: Seance, d: Entete, lignes: LigneLue[]) {
  await leverReservations(tx, auteur, ORIGINE, d.id);
  const cedant = await compteOperationnel(tx, d.idCompteCedant);
  const acquereur = await compteOperationnel(tx, d.idCompteAcquereur);
  const sit = await situationCompteTitre(tx, TOUS, acquereur.id);
  exigerProvision(lignes.reduce((t, x) => t + x.totalAcquereur, 0), sit.provision, 'dénouer l’acquisition sur dossier');
  await marquerValidees(tx, auteur, operationsDe(lignes));
  for (const x of lignes) {
    await exigerPosition(tx, cedant.id, x.idTitre, x.quantite, 'dénouer la cession', x.titre);
    const dv = seance.dateSeance;
    await mouvementTitres(tx, auteur, { idOperation: x.idOperationCedant!, seance, idCompteTitre: cedant.id, idTitre: x.idTitre, sens: 'DEBIT', quantite: x.quantite, dateValeur: dv });
    await mouvementTitres(tx, auteur, {
      idOperation: x.idOperationAcquereur!, seance, idCompteTitre: acquereur.id, idTitre: x.idTitre, sens: 'CREDIT', quantite: x.quantite, prix: x.prixUnitaire, dateValeur: dv,
    });
    await mouvementEspeces(tx, auteur, { idOperation: x.idOperationAcquereur!, seance, idCompteEspeces: acquereur.idCompteEspeces!, sens: 'DEBIT', montant: x.totalAcquereur, dateValeur: dv });
    await mouvementEspeces(tx, auteur, { idOperation: x.idOperationCedant!, seance, idCompteEspeces: cedant.idCompteEspeces!, sens: 'CREDIT', montant: x.totalCedant, dateValeur: dv });
    const quoi = `${quantiteLisible(x.quantite)} ${x.titre}`;
    await piece(tx, auteur, seance, d, x.idOperationCedant!, 'VTT', x.negocie, x.totalCedant, cedant, `Cession sur dossier ${quoi}`, x.operationCedant);
    await piece(tx, auteur, seance, d, x.idOperationAcquereur!, 'ACH', x.negocie, x.totalAcquereur, acquereur, `Acquisition sur dossier ${quoi}`, x.operationAcquereur);
  }
}

const nonModifiable = () => new ErreurMetier(409, 'DOSSIER_NON_MODIFIABLE', 'La transaction sur dossier n’est pas en attente de validation.');

export async function valider(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const d = await lireEntete(tx, l, id, true);
  if (d.statut !== 'EN_ATTENTE') throw nonModifiable();
  const lignes = await lireLignes(tx, id);
  const ops = operationsDe(lignes);
  const { dernier, niveau } = await validerNiveau(tx, auteur, ops, 'transaction sur dossier');
  if (dernier) {
    await denouer(tx, auteur, seance, d, lignes);
    await requete(tx).input('id', sql.BigInt, id).input('u', sql.BigInt, idUtilisateur).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.transaction_dossier SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(),
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    await annoncerIssue(tx, auteur, OBJET, id, ops[0]!, 'VALIDEE', { designation: `transaction sur dossier ${d.numero}` });
  } else {
    await annoncerEtape(tx, auteur, OBJET, id, ops[0]!, `transaction sur dossier ${d.numero}`);
  }
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'DOSSIER_VALIDE' : 'DOSSIER_NIVEAU_VALIDE', entite: 'marche.transaction_dossier', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: d.numero, niveau },
  });
  return { id, numero: d.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau };
}

export async function rejeter(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const d = await lireEntete(tx, l, id, true);
  if (d.statut !== 'EN_ATTENTE') throw nonModifiable();
  const ops = operationsDe(await lireLignes(tx, id));
  await rejeterNiveau(tx, auteur, ops, motif, 'transaction sur dossier');
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.transaction_dossier SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await annoncerIssue(tx, auteur, OBJET, id, ops[0]!, 'REJETEE', { motif, designation: `transaction sur dossier ${d.numero}` });
  await auditer(tx, {
    idUtilisateur, action: 'DOSSIER_REJETE', entite: 'marche.transaction_dossier', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: d.numero, motif },
  });
  return { id, numero: d.numero, statut: 'REJETEE' as const };
}

export async function annuler(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const d = await lireEntete(tx, l, id, true);
  if (!['EN_ATTENTE', 'REJETEE'].includes(d.statut)) {
    throw new ErreurMetier(409, 'DOSSIER_NON_MODIFIABLE', 'Seule une transaction sur dossier en attente ou rejetée s’annule.');
  }
  await annulerOperations(tx, auteur, operationsDe(await lireLignes(tx, id)), motif);
  await leverReservations(tx, auteur, ORIGINE, id);
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.transaction_dossier SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'DOSSIER_ANNULE', entite: 'marche.transaction_dossier', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: d.numero, motif },
  });
  return { id, numero: d.numero, statut: 'ANNULEE' as const };
}
