import { createHash } from 'node:crypto';
import { TAILLE_PAGE } from '../administration/journal.js';
import { genererPieceOperation } from '../compta/ecritures.js';
import { surveillerOperation } from '../conformite/scenarios.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import { declencher } from '../noyau/alertes.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore, notifier } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { appliquerPrixRevient, recalculerPosition, recalculerSoldeEspeces } from '../tenue/caches.js';
import {
  annoncerEtape, annoncerIssue, controlerValideur, etapesAffichees, lireEtapes, poserEtapes, rolesDuCircuit,
} from '../tenue/circuit.js';
import { arrondiFcfa } from '../tenue/fiscalite.js';
import { situationCompteTitre } from '../tenue/mouvementsEspeces.js';
import { fraisNegociation } from './frais.js';
import { couponParTitre, dateReglement, lireTitreNegociable, seanceOuverte } from './negociation.js';
import { lireOrdre, type Ordre } from './ordres.js';
import { ajusterReservation, inscrireEvenement } from './reservations.js';

/**
 * Exécutions des ordres et transactions (EXF-163, EXF-164, EXF-178, RGM-054) : une exécution, saisie ou importée du
 * fichier du marché, crée la transaction et son opération d'achat (ACH) ou de vente (VTT) en attente, frais calculés
 * au barème du compte. La validation, au dernier niveau du circuit, dénoue l'opération : mouvement de titres au cours
 * d'exécution (date de valeur au règlement, J+3 ouvrés), CMP, mouvement espèces du net, pièce comptable ; la
 * réservation de l'ordre est ajustée à chaque étape. Le fichier du marché suit un format provisoire (Q-57) décrit
 * dans echange.format_fichier : un fichier déjà intégré est refusé, une exécution annoncée deux fois n'est prise qu'une.
 */

const OBJET = 'TRANSACTION';
const PREFIXE_OPERATION = 'TRS';
const PREFIXE_LOT = 'IMP';
const FORMAT_EXECUTIONS = 'FLX-001';
const TYPE_PAR_SENS = { ACHAT: 'ACH', VENTE: 'VTT' } as const;

/**
 * Un fichier du marché porte sur tous les comptes : son rapprochement ne dépend pas du périmètre d'agences de la personne
 * qui l'importe (le droit ORDRE.EXECUTION.SAISIR suffit).
 */
const TOUS_LES_COMPTES: Lecteur = { idUtilisateur: 0, voitSensibles: true };

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

const fcfa = (m: number) => `${Math.round(m).toLocaleString('fr-FR')} FCFA`;
const nombre = (v: unknown) => (v == null ? null : Number(v));

// ---------------------------------------------------------------------------------------------------------------
// Saisie d'une exécution

export interface SaisieExecution {
  idOrdre: number;
  /** Jour de négociation ; à défaut, celui de la séance. */
  dateExecution: string | null;
  heure: string | null;
  quantite: number;
  cours: number;
  /** Référence de l'exécution chez le marché : une même référence ne s'enregistre qu'une fois par ordre. */
  referenceMarche: string;
  contrepartie: string | null;
}

interface Origine { idLot: number; idLigne: number }

/** Refus d'une exécution hors des conditions de l'ordre (ALR-047). */
const horsConditions = (message: string) => refusAlerte('ALR-047', new ErreurMetier(422, 'EXECUTION_HORS_CONDITIONS', message));

function controlerConditions(o: Ordre, s: SaisieExecution, dateExecution: string, dateSeance: string, dateReception: string | null) {
  if (!['TRANSMIS', 'PARTIEL'].includes(o.statut)) {
    throw horsConditions(`L’ordre ${o.numero} n’est pas au marché (statut ${o.statut}) : il ne reçoit pas d’exécution.`);
  }
  if (!Number.isInteger(s.quantite) || s.quantite <= 0) throw horsConditions('La quantité exécutée est un nombre entier de titres, supérieur à zéro.');
  if (s.cours <= 0) throw horsConditions('Le cours d’exécution doit être positif.');
  if (s.quantite > o.quantiteRestante) {
    throw horsConditions(`${s.quantite.toLocaleString('fr-FR')} titres exécutés pour ${o.quantiteRestante.toLocaleString('fr-FR')} restant à exécuter sur l’ordre ${o.numero}.`);
  }
  if (['TOUT_OU_RIEN', 'FILL_OR_KILL'].includes(o.typeOrdre) && s.quantite !== o.quantiteRestante) {
    throw horsConditions(`L’ordre ${o.numero} s’exécute en totalité ou pas du tout : ${o.quantiteRestante.toLocaleString('fr-FR')} titres attendus.`);
  }
  if (o.coursLimite != null && (o.sens === 'ACHAT' ? s.cours > o.coursLimite : s.cours < o.coursLimite)) {
    throw horsConditions(`Cours de ${s.cours.toLocaleString('fr-FR')} hors de la limite de l’ordre (${o.sens === 'ACHAT' ? 'au plus' : 'au moins'} ` +
      `${o.coursLimite.toLocaleString('fr-FR')}).`);
  }
  if (dateExecution > dateSeance || (dateReception != null && dateExecution < dateReception)) {
    throw horsConditions(`La date d’exécution (${dateExecution}) doit être comprise entre la réception de l’ordre et la séance (${dateSeance}).`);
  }
}

export async function saisirExecution(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieExecution, origine?: Origine) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const o = await lireOrdre(tx, l, s.idOrdre, true);
  const r0 = await requete(tx).input('id', sql.BigInt, o.id).query(`
    SELECT ${jour('date_reception', 'dateReception')} FROM marche.ordre WHERE id = @id`);
  const dateExecution = s.dateExecution ?? seance.dateSeance;
  controlerConditions(o, s, dateExecution, seance.dateSeance, (r0.recordset[0]?.dateReception as string | null) ?? null);
  const doublon = await requete(tx).input('o', sql.BigInt, o.id).input('ref', sql.NVarChar(64), s.referenceMarche).query(`
    SELECT 1 FROM marche.execution WHERE id_ordre = @o AND reference_marche = @ref`);
  if (doublon.recordset.length) {
    throw new ErreurMetier(409, 'EXECUTION_DEJA_ENREGISTREE', `L’exécution ${s.referenceMarche} de l’ordre ${o.numero} est déjà enregistrée.`);
  }

  const compte = await situationCompteTitre(tx, TOUS_LES_COMPTES, o.idCompteTitre);
  const titre = await lireTitreNegociable(tx, o.idTitre, dateExecution);
  const brut = arrondiFcfa(s.cours * s.quantite);
  const couponCouru = await couponParTitre(tx, titre, dateExecution);
  const interets = arrondiFcfa(couponCouru * s.quantite);
  const frais = await fraisNegociation(tx, { idCompteTitre: o.idCompteTitre, titre, base: brut, date: dateExecution });
  const net = o.sens === 'ACHAT' ? brut + interets + frais.total : brut + interets - frais.total;
  const dateValeur = await dateReglement(tx, dateExecution);
  const type = TYPE_PAR_SENS[o.sens];
  const numero = await prochainNumero(tx, PREFIXE_OPERATION, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const libelle = `${o.sens === 'ACHAT' ? 'Achat' : 'Vente'} ${s.quantite.toLocaleString('fr-FR')} ${titre.code} à ${s.cours.toLocaleString('fr-FR')} \\ ${o.numero}`;

  const op = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(64), type)
    .input('seance', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance)
    .input('dv', sql.Date, dateValeur)
    .input('de', sql.Date, dateExecution)
    .input('libelle', sql.NVarChar(255), libelle.slice(0, 255))
    .input('piece', sql.NVarChar(64), s.referenceMarche)
    .input('reference', sql.NVarChar(64), o.numero)
    .input('ct', sql.BigInt, o.idCompteTitre)
    .input('ce', sql.BigInt, compte.idCompteEspeces)
    .input('titre', sql.BigInt, o.idTitre)
    .input('q', sql.Decimal(18, 6), s.quantite)
    .input('prix', sql.Decimal(18, 6), s.cours)
    .input('brut', sql.Decimal(18, 4), brut)
    .input('interets', sql.Decimal(18, 4), interets || null)
    .input('frais', sql.Decimal(18, 4), frais.total)
    .input('net', sql.Decimal(18, 4), net)
    .input('canal', sql.NVarChar(32), origine ? 'IMPORT' : 'GUICHET')
    .input('lot', sql.BigInt, origine?.idLot ?? null)
    .input('cle', sql.NVarChar(128), `EXE-${o.id}-${s.referenceMarche}`)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, date_effet, statut, libelle,
                                   numero_piece, reference, id_compte_titre, id_compte_especes, id_titre, quantite, prix,
                                   montant_brut, interets_courus, total_frais, montant_net, canal, id_lot_import, cle_idempotence, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @d, @dv, @de, N'EN_ATTENTE', @libelle, @piece, @reference, @ct, @ce, @titre, @q, @prix,
             @brut, @interets, @frais, @net, @canal, @lot, @cle, @auteur
      FROM referentiel.type_operation t WHERE t.code = @type;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idOperation = Number(op.recordset[0]!.id);

  for (const f of frais.lignes) {
    await requete(tx).input('op', sql.BigInt, idOperation).input('nature', sql.NVarChar(32), f.nature)
      .input('tc', sql.BigInt, f.idTypeCommission).input('base', sql.Decimal(18, 4), f.base).input('taux', sql.Decimal(12, 6), f.taux)
      .input('m', sql.Decimal(18, 4), f.montant).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.operation_frais (id_operation, nature_frais, id_type_commission, base, taux, montant, cree_par)
        VALUES (@op, @nature, @tc, @base, @taux, @m, @auteur)`);
  }

  const exe = await requete(tx)
    .input('o', sql.BigInt, o.id).input('de', sql.Date, dateExecution).input('heure', sql.NVarChar(8), s.heure)
    .input('q', sql.Decimal(18, 6), s.quantite).input('cours', sql.Decimal(18, 6), s.cours)
    .input('ref', sql.NVarChar(64), s.referenceMarche).input('cp', sql.NVarChar(128), s.contrepartie)
    .input('ligne', sql.BigInt, origine?.idLigne ?? null).input('op', sql.BigInt, idOperation)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.execution (id_ordre, date_execution, heure_execution, quantite, cours, reference_marche, contrepartie,
                                    id_lot_import_ligne, id_operation, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@o, @de, CAST(@heure AS TIME(0)), @q, @cours, @ref, @cp, @ligne, @op, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idExecution = Number(exe.recordset[0]!.id);

  const nominal = titre.obligation?.valeurNominale ?? 0;
  await requete(tx)
    .input('op', sql.BigInt, idOperation).input('exe', sql.BigInt, idExecution).input('sens', sql.NVarChar(8), o.sens)
    .input('titre', sql.BigInt, o.idTitre).input('q', sql.Decimal(18, 6), s.quantite).input('cours', sql.Decimal(18, 6), s.cours)
    .input('pct', sql.Decimal(12, 6), nominal > 0 ? (s.cours / nominal) * 100 : null)
    .input('brut', sql.Decimal(18, 4), brut).input('interets', sql.Decimal(18, 4), interets)
    .input('coupon', sql.Decimal(18, 6), titre.obligation ? couponCouru : null)
    .input('heure', sql.NVarChar(8), s.heure).input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO marche.transaction_titre (id_operation, id_execution, type_transaction, sens, id_titre, quantite, cours,
                                            cours_pourcentage, montant_brut, interets_courus, coupon_couru, heure_transaction, cree_par)
      VALUES (@op, @exe, N'BOURSE', @sens, @titre, @q, @cours, @pct, @brut, @interets, @coupon, CAST(@heure AS TIME(0)), @auteur)`);

  const statut = s.quantite === o.quantiteRestante ? 'EXECUTE' : 'PARTIEL';
  await requete(tx).input('id', sql.BigInt, o.id).input('q', sql.Decimal(18, 6), s.quantite).input('statut', sql.NVarChar(32), statut)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.ordre SET quantite_executee = quantite_executee + @q, statut = @statut, statut_marche = @statut,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await inscrireEvenement(tx, o.id, {
    type: 'EXECUTION', avant: o.statut, apres: statut, idUtilisateur,
    detail: { reference: s.referenceMarche, quantite: s.quantite, cours: s.cours, operation: numero, net, ...(origine ? { lot: origine.idLot } : {}) },
  });

  const roles = await rolesDuCircuit(tx, type, net, seance.dateSeance);
  await poserEtapes(tx, auteur, idOperation, roles);
  await ajusterReservation(tx, auteur, o.id);
  await annoncerEtape(tx, auteur, OBJET, idOperation, idOperation, `${type === 'ACH' ? 'achat' : 'vente'} ${numero} (${titre.code}, ordre ${o.numero})`);
  await auditer(tx, {
    idUtilisateur, action: 'EXECUTION_SAISIE', entite: 'marche.execution', idEntite: idExecution, idSeance: seance.id,
    idConnexion: auteur.idConnexion,
    detail: { ordre: o.numero, operation: numero, reference: s.referenceMarche, quantite: s.quantite, cours: s.cours, net, importee: Boolean(origine) },
  });
  return { idExecution, idOperation, numero, ordre: o.numero, statutOrdre: statut, brut, interets, frais: frais.total, net };
}

// ---------------------------------------------------------------------------------------------------------------
// Transactions : liste, fiche

export const ONGLETS_TRANSACTION = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletTransaction = (typeof ONGLETS_TRANSACTION)[number];

const TRANSACTION = `
  SELECT CAST(op.id AS INT) AS id, op.numero, op.statut, ty.code AS type, ${jour('op.date_operation', 'dateOperation')},
         ${jour('op.date_valeur', 'dateValeur')}, ${jour('COALESCE(e.date_execution, op.date_effet)', 'dateExecution')}, op.libelle, op.quantite, op.prix AS cours,
         op.montant_brut AS brut, ISNULL(op.interets_courus, 0) AS interets, op.total_frais AS frais, op.montant_net AS net,
         op.cree_par AS saisiPar, op.motif_annulation AS motifAnnulation,
         CAST(op.id_compte_titre AS INT) AS idCompteTitre, CAST(op.id_compte_especes AS INT) AS idCompteEspeces,
         ct.numero AS compte, t.nom_ou_raison_sociale AS client, CAST(t.id AS INT) AS idTiers, c.resident,
         CAST(op.id_titre AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle,
         CAST(e.id AS INT) AS idExecution, e.reference_marche AS referenceMarche, e.contrepartie,
         CAST(o.id AS INT) AS idOrdre, o.numero AS ordre, tt.sens, li.reference AS lot,
         (SELECT COUNT(*) FROM tenue.etape_validation v WHERE v.id_operation = op.id AND v.statut <> N'SANS_OBJET') AS niveaux,
         (SELECT COUNT(*) FROM tenue.etape_validation v WHERE v.id_operation = op.id AND v.statut = N'VALIDEE') AS niveauxValides,
         (SELECT TOP 1 v.role_validateur FROM tenue.etape_validation v
          WHERE v.id_operation = op.id AND v.statut = N'EN_ATTENTE' ORDER BY v.niveau) AS roleAttendu
  FROM tenue.operation op
  JOIN referentiel.type_operation ty ON ty.id = op.id_type_operation
  JOIN marche.transaction_titre tt ON tt.id_operation = op.id
  LEFT JOIN marche.execution e ON e.id = tt.id_execution
  LEFT JOIN marche.ordre o ON o.id = e.id_ordre
  JOIN tenue.compte_titre ct ON ct.id = op.id_compte_titre
  JOIN referentiel.titre ti ON ti.id = op.id_titre
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
  LEFT JOIN echange.lot_import li ON li.id = op.id_lot_import
  WHERE tt.type_transaction = N'BOURSE' AND ${compteVisible('ct')}`;

interface Transaction {
  id: number; numero: string; statut: string; type: 'ACH' | 'VTT'; dateOperation: string; dateValeur: string; dateExecution: string;
  libelle: string; quantite: number; cours: number; brut: number; interets: number; frais: number; net: number; saisiPar: string;
  idCompteTitre: number; idCompteEspeces: number; compte: string; client: string | null; idTiers: number | null; resident: boolean | null;
  idTitre: number; titre: string; idExecution: number | null; referenceMarche: string | null; idOrdre: number | null; ordre: string | null;
  sens: 'ACHAT' | 'VENTE'; lot: string | null; niveaux: number; niveauxValides: number; roleAttendu: string | null;
}

const versTransaction = (x: Record<string, unknown>) => ({
  ...x,
  quantite: Number(x.quantite), cours: Number(x.cours), brut: Number(x.brut), interets: Number(x.interets),
  frais: Number(x.frais ?? 0), net: Number(x.net), niveaux: Number(x.niveaux), niveauxValides: Number(x.niveauxValides),
}) as unknown as Transaction;

export async function listerTransactions(
  ex: Executant, l: Lecteur, f: { onglet: OngletTransaction; recherche?: string; page: number; idCompte?: number },
) {
  const r = await avecLecteur(requete(ex), l)
    .input('onglet', sql.NVarChar(32), f.onglet)
    .input('compte', sql.BigInt, f.idCompte ?? null)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${TRANSACTION}
        AND op.statut = @onglet
        AND (@compte IS NULL OR op.id_compte_titre = @compte)
        AND (@motif IS NULL OR op.numero LIKE @motif ESCAPE N'\\' OR o.numero LIKE @motif ESCAPE N'\\'
             OR ct.numero LIKE @motif ESCAPE N'\\' OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
             OR ti.code LIKE @motif ESCAPE N'\\' OR e.reference_marche LIKE @motif ESCAPE N'\\')
      ORDER BY op.cree_le DESC, op.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versTransaction));
}

export async function compteursTransactions(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT op.statut, COUNT(*) AS n FROM tenue.operation op
    JOIN marche.transaction_titre tt ON tt.id_operation = op.id AND tt.type_transaction = N'BOURSE'
    JOIN tenue.compte_titre ct ON ct.id = op.id_compte_titre
    WHERE ${compteVisible('ct')} AND tt.id_execution IS NOT NULL
    GROUP BY op.statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS_TRANSACTION.map((o) => [o, n[o] ?? 0])) as Record<OngletTransaction, number>;
}

async function lireTransaction(ex: Executant, l: Lecteur, id: number, verrou = false) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(
    `${TRANSACTION.replace('FROM tenue.operation op', `FROM tenue.operation op${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)} AND op.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'TRANSACTION_INCONNUE', 'Transaction introuvable.');
  return versTransaction(r.recordset[0]!);
}

/** Libellés des frais repris d'Atlantis, qui n'ont pas de type de commission. */
const LIBELLES_FRAIS: Record<string, string> = {
  COURTAGE: 'Courtage', COURTAGE_BVMAC: 'Commission BVMAC', BVMAC: 'Commission BVMAC', DCU: 'Commission du dépositaire central',
  TVA: 'TVA sur commissions',
};

async function lireFrais(ex: Executant, idOperation: number) {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).query(`
    SELECT f.nature_frais AS nature, tc.libelle, f.base, f.taux, f.montant
    FROM tenue.operation_frais f LEFT JOIN referentiel.type_commission tc ON tc.id = f.id_type_commission
    WHERE f.id_operation = @op ORDER BY CASE f.nature_frais WHEN N'COURTAGE' THEN 0 WHEN N'COURTAGE_BVMAC' THEN 1 ELSE 2 END`);
  return r.recordset.map((x) => ({
    nature: x.nature as string, libelle: (x.libelle as string | null) ?? LIBELLES_FRAIS[x.nature as string] ?? x.nature as string,
    base: nombre(x.base), taux: nombre(x.taux), montant: Number(x.montant),
  }));
}

export async function ficheTransaction(ex: Executant, l: Lecteur, id: number) {
  const t = await lireTransaction(ex, l, id);
  let possible: { niveau: number; role: string } | null = null;
  let refus: string | null = null;
  if (t.statut === 'EN_ATTENTE') {
    try {
      possible = await controlerValideur(ex, l.idUtilisateur, t.saisiPar, await lireEtapes(ex, id), 'transaction');
    } catch (err) {
      if (!(err instanceof ErreurMetier)) throw err;
      refus = err.message;
    }
  }
  const piece = await requete(ex).input('op', sql.BigInt, id).query(`
    SELECT TOP (1) e.numero_piece AS numero, j.code AS journal FROM compta.ecriture_entete e
    LEFT JOIN compta.journal j ON j.id = e.id_journal WHERE e.id_operation = @op ORDER BY e.id`);
  return {
    transaction: t,
    frais: await lireFrais(ex, id),
    etapes: await etapesAffichees(ex, id),
    validation: { possible, refus },
    piece: piece.recordset[0] ?? null,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Validation, rejet, annulation

/**
 * Dénouement (RGM-054) : la réservation de l'exécution est levée, la provision ou la position revérifiée, puis les
 * mouvements, le CMP et la pièce sont passés. Achat : espèces débitées à la date d'exécution, titres crédités au
 * règlement ; vente : titres débités et espèces créditées au règlement — comme Atlantis.
 */
async function denouer(tx: sql.Transaction, auteur: Auteur, seance: { id: number; dateSeance: string }, t: Transaction) {
  await requete(tx).input('op', sql.BigInt, t.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.operation SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op`);
  if (t.idOrdre != null) await ajusterReservation(tx, auteur, t.idOrdre);

  const achat = t.sens === 'ACHAT';
  if (achat) {
    const compte = await situationCompteTitre(tx, TOUS_LES_COMPTES, t.idCompteTitre);
    if (t.net > compte.provision) {
      throw refusAlerte('ALR-021', new ErreurMetier(422, 'PROVISION_INSUFFISANTE',
        `Provision insuffisante pour dénouer l’achat : ${fcfa(t.net)} à payer, ${fcfa(compte.provision)} de disponible.`));
    }
  } else {
    const p = await requete(tx).input('ct', sql.BigInt, t.idCompteTitre).input('t', sql.BigInt, t.idTitre).query(`
      SELECT ISNULL(quantite_disponible, 0) AS disponible FROM tenue.position WITH (UPDLOCK, HOLDLOCK)
      WHERE id_compte_titre = @ct AND id_titre = @t`);
    const disponible = Number(p.recordset[0]?.disponible ?? 0);
    if (t.quantite > disponible) {
      throw refusAlerte('ALR-032', new ErreurMetier(422, 'POSITION_INSUFFISANTE',
        `Position insuffisante pour dénouer la vente : ${t.quantite.toLocaleString('fr-FR')} ${t.titre} à livrer, ${disponible.toLocaleString('fr-FR')} disponibles.`));
    }
  }

  const sensTitres = achat ? 'CREDIT' : 'DEBIT';
  await requete(tx).input('op', sql.BigInt, t.id).input('seance', sql.BigInt, seance.id).input('ct', sql.BigInt, t.idCompteTitre)
    .input('titre', sql.BigInt, t.idTitre).input('sens', sql.NVarChar(8), sensTitres).input('q', sql.Decimal(18, 6), t.quantite)
    .input('prix', sql.Decimal(18, 6), t.cours).input('dv', sql.Date, t.dateValeur).input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO tenue.mouvement_titre (id_operation, id_seance, id_compte_titre, id_titre, sens, quantite, prix_unitaire, date_valeur, cree_par)
      VALUES (@op, @seance, @ct, @titre, @sens, @q, @prix, @dv, @auteur)`);
  await recalculerPosition(tx, t.idCompteTitre, t.idTitre);
  await appliquerPrixRevient(tx, t.idCompteTitre, t.idTitre, { sens: sensTitres, quantite: t.quantite, prix: t.cours });

  await requete(tx).input('op', sql.BigInt, t.id).input('seance', sql.BigInt, seance.id).input('ce', sql.BigInt, t.idCompteEspeces)
    .input('sens', sql.NVarChar(8), achat ? 'DEBIT' : 'CREDIT').input('m', sql.Decimal(18, 4), t.net)
    .input('dv', sql.Date, achat ? t.dateExecution : t.dateValeur).input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO tenue.mouvement_especes (id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, composante, cree_par)
      VALUES (@op, @seance, @ce, @sens, @m, @dv, N'NET', @auteur)`);
  await recalculerSoldeEspeces(tx, t.idCompteEspeces);

  const frais = await lireFrais(tx, t.id);
  const de = (nature: string) => frais.filter((f) => f.nature === nature).reduce((s, f) => s + f.montant, 0);
  await genererPieceOperation(tx, auteur, {
    idOperation: t.id,
    codeTypeOperation: t.type,
    dateEcriture: seance.dateSeance,
    montants: {
      PRINCIPAL: t.net, TRESORERIE: t.brut + t.interets,
      COMMISSION: de('COURTAGE'), COMMISSION_MARCHE: de('COURTAGE_BVMAC'), TVA: de('TVA'),
    },
    idTiers: t.idTiers,
    nonResident: t.resident === false,
    idCompteTresorerie: null,
    libelle: `${t.numero} ${t.libelle}`,
    numeroPiece: t.ordre ?? t.numero,
    reference: t.numero,
  });

  await requete(tx).input('op', sql.BigInt, t.id).input('ct', sql.BigInt, t.idCompteTitre).input('titre', sql.BigInt, t.idTitre)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tt SET cmp = p.cmp, cout_acquisition = p.cout_acquisition, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      FROM marche.transaction_titre tt
      LEFT JOIN tenue.position p ON p.id_compte_titre = @ct AND p.id_titre = @titre
      WHERE tt.id_operation = @op`);
  if (t.idOrdre != null) {
    const o = await requete(tx).input('id', sql.BigInt, t.idOrdre).query(`SELECT statut FROM marche.ordre WHERE id = @id`);
    const statut = o.recordset[0]!.statut as string;
    await inscrireEvenement(tx, t.idOrdre, {
      type: 'TRANSACTION_VALIDEE', avant: statut, apres: statut, idUtilisateur: auteur.id,
      detail: { operation: t.numero, quantite: t.quantite, cours: t.cours, net: t.net },
    });
  }
}

export async function validerTransaction(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const t = await lireTransaction(tx, l, id, true);
  if (t.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'La transaction n’est pas en attente de validation.');
  const etapes = await lireEtapes(tx, id);
  const { niveau } = await controlerValideur(tx, idUtilisateur, t.saisiPar, etapes, 'transaction');
  const dernier = !etapes.some((x) => x.statut === 'EN_ATTENTE' && x.niveau > niveau);
  if (dernier) {
    await denouer(tx, auteur, seance, t);
    await surveillerOperation(tx, auteur, id);
  }
  await requete(tx).input('op', sql.BigInt, id).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau`);
  const designation = `${t.type === 'ACH' ? 'achat' : 'vente'} ${t.numero} (${t.titre})`;
  if (dernier) await annoncerIssue(tx, auteur, OBJET, id, id, 'VALIDEE', { designation });
  else await annoncerEtape(tx, auteur, OBJET, id, id, designation);
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'TRANSACTION_VALIDEE' : 'TRANSACTION_NIVEAU_VALIDE', entite: 'tenue.operation', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: t.numero, ordre: t.ordre, niveau, net: t.net },
  });
  return { id, numero: t.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau };
}

/** Rejet motivé : l'exécution est à reprendre par le back office, qui l'annule (et la ressaisit) ; la réservation tient. */
export async function rejeterTransaction(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const t = await lireTransaction(tx, l, id, true);
  if (t.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'La transaction n’est pas en attente de validation.');
  const { niveau } = await controlerValideur(tx, idUtilisateur, t.saisiPar, await lireEtapes(tx, id), 'transaction');
  await requete(tx).input('op', sql.BigInt, id).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'REJETEE', valide_par = @u, valide_le = SYSUTCDATETIME(), motif = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      UPDATE tenue.operation SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  await annoncerIssue(tx, auteur, OBJET, id, id, 'REJETEE', { motif, designation: `${t.type === 'ACH' ? 'achat' : 'vente'} ${t.numero}` });
  await auditer(tx, {
    idUtilisateur, action: 'TRANSACTION_REJETEE', entite: 'tenue.operation', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: t.numero, niveau, motif },
  });
  return { id, numero: t.numero, statut: 'REJETEE' as const };
}

/**
 * Annulation d'une exécution non dénouée (rejetée, ou en attente sans aucune validation) : l'opération est annulée et
 * sa clé d'idempotence libérée, l'exécution et sa transaction retirées, la quantité rendue à l'ordre, qui retrouve son
 * statut au marché ; la ligne du fichier qui l'avait créée est marquée annulée. Rien n'a été écrit sur le compte.
 */
export async function annulerExecution(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const t = await lireTransaction(tx, l, id, true);
  if (t.statut !== 'REJETEE' && !(t.statut === 'EN_ATTENTE' && !(await lireEtapes(tx, id)).some((x) => x.statut === 'VALIDEE'))) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seule une exécution rejetée, ou en attente sans aucune validation, s’annule.');
  }
  if (t.idExecution == null || t.idOrdre == null) throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Cette transaction ne vient pas d’une exécution.');
  const o = await requete(tx).input('id', sql.BigInt, t.idOrdre).query(`
    SELECT statut, quantite_executee AS executee, transmis_le AS transmisLe FROM marche.ordre WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  const ordre = o.recordset[0]!;
  const executee = Number(ordre.executee) - t.quantite;
  const statutOrdre = ['ANNULE', 'EXPIRE'].includes(ordre.statut as string) ? ordre.statut as string : executee > 0 ? 'PARTIEL' : 'TRANSMIS';

  await requete(tx).input('op', sql.BigInt, id).input('exe', sql.BigInt, t.idExecution).input('ordre', sql.BigInt, t.idOrdre)
    .input('q', sql.Decimal(18, 6), t.quantite).input('statut', sql.NVarChar(32), statutOrdre).input('motif', sql.NVarChar(500), motif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ligne BIGINT = (SELECT id_lot_import_ligne FROM marche.execution WHERE id = @exe);
      UPDATE tenue.operation SET statut = N'ANNULEE', motif_annulation = @motif, cle_idempotence = NULL,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;
      UPDATE tenue.etape_validation SET statut = N'SANS_OBJET', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND statut = N'EN_ATTENTE';
      DELETE FROM marche.transaction_titre WHERE id_operation = @op;
      DELETE FROM marche.execution WHERE id = @exe;
      IF @ligne IS NOT NULL
        UPDATE echange.lot_import_ligne SET statut = N'ANNULEE', motif_rejet = @motif, modifie_le = SYSUTCDATETIME() WHERE id = @ligne;
      UPDATE marche.ordre SET quantite_executee = quantite_executee - @q, statut = @statut, statut_marche = @statut,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @ordre;`);
  await inscrireEvenement(tx, t.idOrdre, {
    type: 'EXECUTION_ANNULEE', avant: ordre.statut as string, apres: statutOrdre, idUtilisateur,
    detail: { operation: t.numero, reference: t.referenceMarche, quantite: t.quantite, cours: t.cours, motif },
  });
  await ajusterReservation(tx, auteur, t.idOrdre);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'EXECUTION_ANNULEE', entite: 'tenue.operation', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: t.numero, ordre: t.ordre, reference: t.referenceMarche, motif },
  });
  return { id, numero: t.numero, statut: 'ANNULEE' as const, statutOrdre };
}

// ---------------------------------------------------------------------------------------------------------------
// Import du fichier des exécutions (format provisoire, Q-57)

interface Modele {
  separateur: string;
  entete: boolean;
  separateurDecimal: string;
  colonnes: Record<'referenceOrdre' | 'referenceExecution' | 'dateExecution' | 'heure' | 'sens' | 'codeTitre' | 'quantite' | 'cours' | 'contrepartie', string>;
}

async function lireFormat(ex: Executant) {
  const r = await requete(ex).input('code', sql.NVarChar(64), FORMAT_EXECUTIONS).query(`
    SELECT CAST(id AS INT) AS id, version, modele FROM echange.format_fichier WHERE code = @code`);
  const f = r.recordset[0] as { id: number; version: string | null; modele: string | null } | undefined;
  if (!f?.modele) {
    throw new ErreurMetier(409, 'FORMAT_ABSENT', `Le format du fichier des exécutions (${FORMAT_EXECUTIONS}) n’est pas décrit : l’import est impossible.`);
  }
  return { id: f.id, version: f.version, modele: JSON.parse(f.modele) as Modele };
}

export async function formatImport(ex: Executant) {
  const f = await lireFormat(ex);
  return { code: FORMAT_EXECUTIONS, version: f.version, separateur: f.modele.separateur, entete: f.modele.entete, colonnes: Object.values(f.modele.colonnes) };
}

/** Découpe une ligne CSV : guillemets doubles pour un champ qui contient le séparateur. */
function champs(ligne: string, sep: string) {
  const sortie: string[] = [];
  let courant = '';
  let guillemets = false;
  for (let i = 0; i < ligne.length; i++) {
    const c = ligne[i]!;
    if (c === '"') {
      if (guillemets && ligne[i + 1] === '"') { courant += '"'; i++; } else guillemets = !guillemets;
    } else if (c === sep && !guillemets) {
      sortie.push(courant.trim());
      courant = '';
    } else courant += c;
  }
  sortie.push(courant.trim());
  return sortie;
}

interface LigneFichier {
  numero: number;
  contenu: string;
  valeurs: Record<keyof Modele['colonnes'], string>;
}

function lireFichier(contenu: string, m: Modele): LigneFichier[] {
  const lignes = contenu.replace(/^\uFEFF/, '').split(/\r?\n/).map((x, i) => ({ numero: i + 1, contenu: x })).filter((x) => x.contenu.trim() !== '');
  if (!lignes.length) throw new ErreurMetier(400, 'FICHIER_VIDE', 'Le fichier ne contient aucune ligne.');
  const cles = Object.keys(m.colonnes) as (keyof Modele['colonnes'])[];
  let positions: Record<string, number>;
  let donnees = lignes;
  if (m.entete) {
    const entete = champs(lignes[0]!.contenu, m.separateur).map((x) => x.toLowerCase());
    positions = Object.fromEntries(cles.map((k) => [k, entete.indexOf(m.colonnes[k].toLowerCase())]));
    const manquantes = cles.filter((k) => k !== 'contrepartie' && k !== 'heure' && positions[k]! < 0).map((k) => m.colonnes[k]);
    if (manquantes.length) {
      throw new ErreurMetier(400, 'ENTETE_NON_CONFORME', `En-tête non conforme au format ${FORMAT_EXECUTIONS} : colonnes absentes (${manquantes.join(', ')}).`);
    }
    donnees = lignes.slice(1);
  } else {
    positions = Object.fromEntries(cles.map((k, i) => [k, i]));
  }
  return donnees.map((x) => {
    const v = champs(x.contenu, m.separateur);
    return { numero: x.numero, contenu: x.contenu, valeurs: Object.fromEntries(cles.map((k) => [k, positions[k]! >= 0 ? v[positions[k]!] ?? '' : ''])) as LigneFichier['valeurs'] };
  });
}

const enNombre = (v: string, sepDecimal: string) => {
  const n = Number(v.replace(/\s/g, '').replace(sepDecimal, '.'));
  return Number.isFinite(n) ? n : NaN;
};

class RejetLigne extends Error {
  constructor(readonly statut: 'REJETEE' | 'DOUBLON', message: string, readonly alerte: string | null = null) {
    super(message);
  }
}

/** Ordre de la ligne : par numéro BEKO ou référence du marché, même titre et même sens (ALR-046). */
async function rapprocher(tx: sql.Transaction, v: LigneFichier['valeurs']) {
  const r = await requete(tx).input('ref', sql.NVarChar(64), v.referenceOrdre).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, o.sens, ti.code AS titre FROM marche.ordre o JOIN referentiel.titre ti ON ti.id = o.id_titre
    WHERE o.numero = @ref OR o.reference_marche = @ref`);
  const o = r.recordset[0] as { id: number; numero: string; sens: string; titre: string } | undefined;
  if (!o) throw new RejetLigne('REJETEE', `Aucun ordre ne porte la référence ${v.referenceOrdre || '(vide)'}.`, 'ALR-046');
  if (v.codeTitre && v.codeTitre.toUpperCase() !== o.titre.toUpperCase()) {
    throw new RejetLigne('REJETEE', `Le titre ${v.codeTitre} ne correspond pas à l’ordre ${o.numero} (${o.titre}).`, 'ALR-047');
  }
  const sens = v.sens.toUpperCase().startsWith('A') ? 'ACHAT' : v.sens.toUpperCase().startsWith('V') ? 'VENTE' : null;
  if (sens && sens !== o.sens) throw new RejetLigne('REJETEE', `Le sens ${v.sens} ne correspond pas à l’ordre ${o.numero} (${o.sens}).`, 'ALR-047');
  return o;
}

export interface Fichier { nomFichier: string; contenu: string }

/**
 * Import du fichier des exécutions (EXF-178, EXI-012) : un lot par fichier, une ligne par exécution. Chaque ligne est
 * traitée à part : acceptée (exécution et transaction créées), rejetée avec son motif, ou doublon d'une exécution déjà
 * enregistrée. Un fichier déjà importé est refusé en entier (ALR-131).
 */
export async function importerExecutions(tx: sql.Transaction, auteur: Auteur, f: Fichier) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const format = await lireFormat(tx);
  const empreinte = createHash('sha256').update(f.contenu).digest('hex');
  const deja = await requete(tx).input('f', sql.BigInt, format.id).input('e', sql.NVarChar(128), empreinte).query(`
    SELECT TOP (1) reference FROM echange.lot_import WHERE id_format_fichier = @f AND empreinte = @e AND statut <> N'ANNULE'`);
  if (deja.recordset.length) {
    throw refusAlerte('ALR-131', new ErreurMetier(409, 'FICHIER_DEJA_IMPORTE',
      `Ce fichier a déjà été importé (lot ${deja.recordset[0]!.reference as string}) : il n’est pas repris.`));
  }
  const lignes = lireFichier(f.contenu, format.modele);
  const reference = await prochainNumero(tx, PREFIXE_LOT, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const lot = await requete(tx)
    .input('ref', sql.NVarChar(64), reference).input('f', sql.BigInt, format.id).input('s', sql.BigInt, seance.id)
    .input('nom', sql.NVarChar(255), f.nomFichier.slice(0, 255)).input('e', sql.NVarChar(128), empreinte)
    .input('u', sql.BigInt, idUtilisateur).input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO echange.lot_import (reference, id_format_fichier, id_seance, nom_fichier, empreinte, statut, importe_par, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@ref, @f, @s, @nom, @e, N'EN_COURS', @u, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idLot = Number(lot.recordset[0]!.id);

  const bilan = { acceptees: 0, rejetees: 0, doublons: 0 };
  const rejets: { ligne: number; statut: string; motif: string }[] = [];
  for (const x of lignes) {
    const ins = await requete(tx).input('lot', sql.BigInt, idLot).input('n', sql.Int, x.numero).input('c', sql.NVarChar(sql.MAX), x.contenu).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO echange.lot_import_ligne (id_lot_import, numero_ligne, contenu, statut) OUTPUT INSERTED.id INTO @ins
      VALUES (@lot, @n, @c, N'EN_COURS');
      SELECT CAST(id AS INT) AS id FROM @ins`);
    const idLigne = Number(ins.recordset[0]!.id);
    const point = `ligne_${x.numero}`;
    await new sql.Request(tx).query(`SAVE TRANSACTION ${point}`);
    try {
      const v = x.valeurs;
      if (!v.referenceExecution) throw new RejetLigne('REJETEE', 'Référence d’exécution absente.');
      const quantite = enNombre(v.quantite, format.modele.separateurDecimal);
      const cours = enNombre(v.cours, format.modele.separateurDecimal);
      if (Number.isNaN(quantite) || Number.isNaN(cours)) throw new RejetLigne('REJETEE', 'Quantité ou cours illisible.');
      if (v.dateExecution && !/^\d{4}-\d{2}-\d{2}$/.test(v.dateExecution)) throw new RejetLigne('REJETEE', `Date ${v.dateExecution} illisible (attendu AAAA-MM-JJ).`);
      if (v.heure && !/^\d{2}:\d{2}(:\d{2})?$/.test(v.heure)) throw new RejetLigne('REJETEE', `Heure ${v.heure} illisible (attendu HH:MM).`);
      const o = await rapprocher(tx, v);
      const double = await requete(tx).input('o', sql.BigInt, o.id).input('ref', sql.NVarChar(64), v.referenceExecution).query(`
        SELECT 1 FROM marche.execution WHERE id_ordre = @o AND reference_marche = @ref`);
      if (double.recordset.length) throw new RejetLigne('DOUBLON', `Exécution ${v.referenceExecution} déjà enregistrée sur l’ordre ${o.numero}.`);
      const r = await saisirExecution(tx, auteur, TOUS_LES_COMPTES, {
        idOrdre: o.id, dateExecution: v.dateExecution || null, heure: v.heure || null, quantite, cours,
        referenceMarche: v.referenceExecution.slice(0, 64), contrepartie: v.contrepartie ? v.contrepartie.slice(0, 128) : null,
      }, { idLot, idLigne });
      await requete(tx).input('l', sql.BigInt, idLigne).input('exe', sql.BigInt, r.idExecution).query(`
        UPDATE echange.lot_import_ligne SET statut = N'VALIDE', type_entite = N'marche.execution', id_entite = @exe, modifie_le = SYSUTCDATETIME()
        WHERE id = @l`);
      bilan.acceptees++;
    } catch (err) {
      const rejet = err instanceof RejetLigne ? err
        : err instanceof ErreurMetier ? new RejetLigne('REJETEE', err.message, err.alerte ?? null)
          : null;
      if (!rejet) throw err;
      await new sql.Request(tx).query(`ROLLBACK TRANSACTION ${point}`);
      await requete(tx).input('l', sql.BigInt, idLigne).input('statut', sql.NVarChar(32), rejet.statut)
        .input('motif', sql.NVarChar(1000), `${rejet.alerte ? `${rejet.alerte} · ` : ''}${rejet.message}`.slice(0, 1000)).query(`
          UPDATE echange.lot_import_ligne SET statut = @statut, motif_rejet = @motif, modifie_le = SYSUTCDATETIME() WHERE id = @l`);
      if (rejet.statut === 'DOUBLON') bilan.doublons++;
      else bilan.rejetees++;
      rejets.push({ ligne: x.numero, statut: rejet.statut, motif: rejet.message });
    }
  }

  const statut = bilan.rejetees === 0 ? 'TRAITE' : bilan.acceptees === 0 && bilan.doublons === 0 ? 'REJETE' : 'PARTIEL';
  await requete(tx).input('id', sql.BigInt, idLot).input('a', sql.Int, bilan.acceptees).input('r', sql.Int, bilan.rejetees + bilan.doublons)
    .input('statut', sql.NVarChar(32), statut).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE echange.lot_import SET lignes_acceptees = @a, lignes_rejetees = @r, statut = @statut, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  if (bilan.rejetees > 0) {
    await declencher(tx, 'ALR-129', {
      idUtilisateur, idConnexion: auteur.idConnexion, refus: 'IMPORT_PARTIEL',
      message: `Lot ${reference} : ${bilan.rejetees} ligne(s) rejetée(s) sur ${lignes.length}.`,
      contexte: { lot: reference, rejets: rejets.filter((x) => x.statut === 'REJETEE').slice(0, 20) },
    });
  }
  await auditer(tx, {
    idUtilisateur, action: 'EXECUTIONS_IMPORTEES', entite: 'echange.lot_import', idEntite: idLot, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { reference, fichier: f.nomFichier, lignes: lignes.length, ...bilan },
  });
  if (bilan.acceptees > 0) {
    await notifier(tx, { droit: 'ORDRE.EXECUTION.VALIDER' }, {
      objet: OBJET, id: null, nature: 'INFORMATION', titre: `Exécutions importées : lot ${reference}`,
      message: `${bilan.acceptees} transaction(s) à valider${bilan.rejetees ? `, ${bilan.rejetees} ligne(s) rejetée(s)` : ''}.`,
    }, { sauf: auteur.id }, auteur.login);
  }
  return { idLot, reference, statut, lignes: lignes.length, ...bilan, rejets };
}

/** Lots d'exécutions importés, les plus récents d'abord, avec leurs lignes rejetées. */
export async function listerLots(ex: Executant, page: number) {
  const r = await requete(ex).input('code', sql.NVarChar(64), FORMAT_EXECUTIONS)
    .input('saut', sql.Int, (page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(l.id AS INT) AS id, l.reference, l.nom_fichier AS nomFichier, l.statut, l.lignes_acceptees AS acceptees,
             l.lignes_rejetees AS rejetees, CONVERT(CHAR(19), l.cree_le, 126) AS le, l.cree_par AS par,
             (SELECT x.numero_ligne AS ligne, x.statut, x.motif_rejet AS motif FROM echange.lot_import_ligne x
              WHERE x.id_lot_import = l.id AND x.statut <> N'VALIDE' ORDER BY x.numero_ligne FOR JSON PATH) AS details
      FROM echange.lot_import l JOIN echange.format_fichier f ON f.id = l.id_format_fichier
      WHERE f.code = @code
      ORDER BY l.cree_le DESC, l.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({ ...x, details: x.details ? JSON.parse(x.details as string) as unknown[] : [] })));
}
