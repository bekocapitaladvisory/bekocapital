import { surveillerOperation } from '../conformite/scenarios.js';
import { controlerInterdiction, controlerInterdictionOperation } from '../conformite/surveillance.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { appliquerPrixRevient, recalculerPosition, recalculerSoldeEspeces } from '../tenue/caches.js';
import { controlerValideur, lireEtapes, poserEtapes, rolesDuCircuit } from '../tenue/circuit.js';
import type { LigneFrais } from './frais.js';

/**
 * Socle des opérations sur titres hors bourse (souscriptions, transferts, transactions sur dossier ou de gré à gré,
 * nantissements, successions) : l'opération naît en attente avec ses frais et son circuit ; seule la validation du
 * dernier niveau passe les mouvements, toujours en ajout (RGM-033, RGM-105), puis la pièce.
 */

export interface Seance { id: number; dateSeance: string }

export const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

export const fcfa = (m: number) => `${Math.round(m).toLocaleString('fr-FR')} FCFA`;
export const quantiteLisible = (q: number) => q.toLocaleString('fr-FR');

export interface NouvelleOperation {
  type: string;
  prefixe: string;
  seance: Seance;
  dateValeur: string | null;
  dateEffet?: string | null;
  libelle: string;
  numeroPiece?: string | null;
  reference?: string | null;
  idCompteTitre: number;
  idCompteEspeces: number | null;
  idTitre: number | null;
  quantite: number | null;
  prix: number | null;
  brut: number | null;
  interets?: number | null;
  frais?: LigneFrais[];
  net: number | null;
  canal?: string;
  idLot?: number | null;
  cle?: string | null;
}

/** Opération en attente, ses lignes de frais et son circuit (RGM-001). */
export async function creerOperation(tx: sql.Transaction, auteur: Auteur, o: NouvelleOperation) {
  await controlerInterdiction(tx, o.idCompteTitre, o.type, o.seance.dateSeance);
  const numero = await prochainNumero(tx, o.prefixe, Number(o.seance.dateSeance.slice(0, 4)), auteur.login);
  const totalFrais = (o.frais ?? []).reduce((s, f) => s + f.montant, 0);
  const r = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(64), o.type)
    .input('seance', sql.BigInt, o.seance.id)
    .input('d', sql.Date, o.seance.dateSeance)
    .input('dv', sql.Date, o.dateValeur)
    .input('de', sql.Date, o.dateEffet ?? null)
    .input('libelle', sql.NVarChar(255), o.libelle.slice(0, 255))
    .input('piece', sql.NVarChar(64), o.numeroPiece ?? null)
    .input('reference', sql.NVarChar(64), o.reference ?? null)
    .input('ct', sql.BigInt, o.idCompteTitre)
    .input('ce', sql.BigInt, o.idCompteEspeces)
    .input('titre', sql.BigInt, o.idTitre)
    .input('q', sql.Decimal(18, 6), o.quantite)
    .input('prix', sql.Decimal(18, 6), o.prix)
    .input('brut', sql.Decimal(18, 4), o.brut)
    .input('interets', sql.Decimal(18, 4), o.interets || null)
    .input('frais', sql.Decimal(18, 4), totalFrais)
    .input('net', sql.Decimal(18, 4), o.net)
    .input('canal', sql.NVarChar(32), o.canal ?? 'GUICHET')
    .input('lot', sql.BigInt, o.idLot ?? null)
    .input('cle', sql.NVarChar(128), o.cle ?? null)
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
  if (!r.recordset.length) throw new ErreurMetier(500, 'TYPE_OPERATION_ABSENT', `Le type d’opération ${o.type} est absent du référentiel.`);
  const id = Number(r.recordset[0]!.id);
  await ecrireFrais(tx, auteur, id, o.frais ?? []);
  await poserEtapes(tx, auteur, id, await rolesDuCircuit(tx, o.type, o.net ?? o.brut ?? 0, o.seance.dateSeance));
  return { id, numero };
}

/** Remplace les lignes de frais d'une opération en attente. */
export async function ecrireFrais(tx: sql.Transaction, auteur: Auteur, idOperation: number, frais: LigneFrais[]) {
  await requete(tx).input('op', sql.BigInt, idOperation).query(`DELETE FROM tenue.operation_frais WHERE id_operation = @op`);
  for (const f of frais) {
    await requete(tx).input('op', sql.BigInt, idOperation).input('nature', sql.NVarChar(32), f.nature)
      .input('tc', sql.BigInt, f.idTypeCommission).input('base', sql.Decimal(18, 4), f.base).input('taux', sql.Decimal(12, 6), f.taux)
      .input('m', sql.Decimal(18, 4), f.montant).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.operation_frais (id_operation, nature_frais, id_type_commission, base, taux, montant, cree_par)
        VALUES (@op, @nature, @tc, @base, @taux, @m, @auteur)`);
  }
}

/** Libellés des frais repris d'Atlantis, qui n'ont pas de type de commission. */
const LIBELLES_FRAIS: Record<string, string> = {
  COURTAGE: 'Courtage', COURTAGE_BVMAC: 'Commission BVMAC', BVMAC: 'Commission BVMAC', DCU: 'Commission du dépositaire central',
  TVA: 'TVA sur commissions', COMMISSION: 'Commission',
};

export async function lireFrais(ex: Executant, idOperation: number) {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).query(`
    SELECT f.nature_frais AS nature, tc.libelle, f.base, f.taux, f.montant
    FROM tenue.operation_frais f LEFT JOIN referentiel.type_commission tc ON tc.id = f.id_type_commission
    WHERE f.id_operation = @op ORDER BY CASE f.nature_frais WHEN N'COURTAGE' THEN 0 WHEN N'COURTAGE_BVMAC' THEN 1 WHEN N'TVA' THEN 9 ELSE 2 END`);
  return r.recordset.map((x) => ({
    nature: x.nature as string, libelle: (x.libelle as string | null) ?? LIBELLES_FRAIS[x.nature as string] ?? x.nature as string,
    base: x.base == null ? null : Number(x.base), taux: x.taux == null ? null : Number(x.taux), montant: Number(x.montant),
  }));
}

export const sommeFrais = (frais: { nature: string; montant: number }[], ...natures: string[]) =>
  frais.filter((f) => natures.includes(f.nature)).reduce((s, f) => s + f.montant, 0);

/** Met à jour une opération en attente après recalcul (correction, réduction d'une allocation). */
export async function majOperation(
  tx: sql.Transaction, auteur: Auteur, id: number,
  m: { quantite: number; prix: number; brut: number; interets: number; frais: LigneFrais[]; net: number },
) {
  await requete(tx).input('id', sql.BigInt, id).input('q', sql.Decimal(18, 6), m.quantite).input('prix', sql.Decimal(18, 6), m.prix)
    .input('brut', sql.Decimal(18, 4), m.brut).input('interets', sql.Decimal(18, 4), m.interets || null)
    .input('frais', sql.Decimal(18, 4), m.frais.reduce((s, f) => s + f.montant, 0)).input('net', sql.Decimal(18, 4), m.net)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.operation SET quantite = @q, prix = @prix, montant_brut = @brut, interets_courus = @interets, total_frais = @frais,
             montant_net = @net, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id AND statut = N'EN_ATTENTE'`);
  await ecrireFrais(tx, auteur, id, m.frais);
}

// ---------------------------------------------------------------------------------------------------------------
// Circuit

export interface EtatOperation { id: number; numero: string; statut: string; saisiPar: string }

export async function lireEtatOperation(ex: Executant, id: number, verrou = false): Promise<EtatOperation> {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CAST(id AS INT) AS id, numero, statut, cree_par AS saisiPar
    FROM tenue.operation ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'OPERATION_INCONNUE', 'Opération introuvable.');
  return r.recordset[0] as EtatOperation;
}

/** Ce que l'utilisateur peut faire de l'opération en attente : le niveau qu'il valide, ou pourquoi il ne le peut pas. */
export async function possibiliteValidation(ex: Executant, idUtilisateur: number, op: EtatOperation | null, objet: string) {
  let possible: { niveau: number; role: string } | null = null;
  let refus: string | null = null;
  if (op?.statut === 'EN_ATTENTE') {
    try {
      possible = await controlerValideur(ex, idUtilisateur, op.saisiPar, await lireEtapes(ex, op.id), objet);
    } catch (err) {
      if (!(err instanceof ErreurMetier)) throw err;
      refus = err.message;
    }
  }
  return { possible, refus };
}

/**
 * Valide le niveau en attente des opérations d'un même objet (une souscription, un transfert et ses deux jambes…) :
 * le même valideur signe le même niveau de chacune. Rend vrai quand ce niveau était le dernier.
 */
export async function validerNiveau(tx: sql.Transaction, auteur: Auteur, ids: number[], objet: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  let dernier = true;
  let niveauSigne = 0;
  for (const id of ids) {
    const op = await lireEtatOperation(tx, id, true);
    if (op.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', `L’opération ${op.numero} n’est pas en attente de validation.`);
    const etapes = await lireEtapes(tx, id);
    const { niveau } = await controlerValideur(tx, idUtilisateur, op.saisiPar, etapes, objet);
    niveauSigne = niveau;
    if (etapes.some((x) => x.statut === 'EN_ATTENTE' && x.niveau > niveau)) dernier = false;
    await requete(tx).input('op', sql.BigInt, id).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.etape_validation
        SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id_operation = @op AND niveau = @niveau`);
  }
  if (dernier) {
    for (const id of ids) await controlerInterdictionOperation(tx, id);
    for (const id of ids) await surveillerOperation(tx, auteur, id);
  }
  return { dernier, niveau: niveauSigne };
}

export async function marquerValidees(tx: sql.Transaction, auteur: Auteur, ids: number[]) {
  for (const id of ids) {
    await requete(tx).input('op', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.operation SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op`);
  }
}

export async function rejeterNiveau(tx: sql.Transaction, auteur: Auteur, ids: number[], motif: string, objet: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  for (const id of ids) {
    const op = await lireEtatOperation(tx, id, true);
    if (op.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', `L’opération ${op.numero} n’est pas en attente de validation.`);
    const { niveau } = await controlerValideur(tx, idUtilisateur, op.saisiPar, await lireEtapes(tx, id), objet);
    await requete(tx).input('op', sql.BigInt, id).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
      .input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.etape_validation
        SET statut = N'REJETEE', valide_par = @u, valide_le = SYSUTCDATETIME(), motif = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id_operation = @op AND niveau = @niveau;
        UPDATE tenue.operation SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  }
}

/** Une opération s'annule tant qu'elle n'a rien écrit : rejetée, ou en attente sans aucun niveau validé. */
export async function annulable(ex: Executant, id: number) {
  const op = await lireEtatOperation(ex, id);
  return op.statut === 'REJETEE' || (op.statut === 'EN_ATTENTE' && !(await lireEtapes(ex, id)).some((x) => x.statut === 'VALIDEE'));
}

export async function annulerOperations(tx: sql.Transaction, auteur: Auteur, ids: number[], motif: string) {
  for (const id of ids) {
    if (!(await annulable(tx, id))) {
      throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seule une opération rejetée, ou en attente sans aucune validation, s’annule.');
    }
    await requete(tx).input('op', sql.BigInt, id).input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.operation SET statut = N'ANNULEE', motif_annulation = @motif, cle_idempotence = NULL,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;
      UPDATE tenue.etape_validation SET statut = N'SANS_OBJET', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND statut = N'EN_ATTENTE';`);
  }
}

/** Repart du premier niveau après une correction de l'auteur. */
export async function relancerCircuit(tx: sql.Transaction, auteur: Auteur, id: number, type: string, montant: number, date: string) {
  await requete(tx).input('op', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.operation SET statut = N'EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op`);
  await poserEtapes(tx, auteur, id, await rolesDuCircuit(tx, type, montant, date));
}

// ---------------------------------------------------------------------------------------------------------------
// Mouvements (ajout seul) et réservations

export async function mouvementTitres(
  tx: sql.Transaction, auteur: Auteur,
  m: { idOperation: number; seance: Seance; idCompteTitre: number; idTitre: number; sens: 'DEBIT' | 'CREDIT'; quantite: number; prix?: number | null; dateValeur: string },
) {
  await requete(tx).input('op', sql.BigInt, m.idOperation).input('seance', sql.BigInt, m.seance.id).input('ct', sql.BigInt, m.idCompteTitre)
    .input('titre', sql.BigInt, m.idTitre).input('sens', sql.NVarChar(8), m.sens).input('q', sql.Decimal(18, 6), m.quantite)
    .input('prix', sql.Decimal(18, 6), m.prix ?? null).input('dv', sql.Date, m.dateValeur).input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO tenue.mouvement_titre (id_operation, id_seance, id_compte_titre, id_titre, sens, quantite, prix_unitaire, date_valeur, cree_par)
      VALUES (@op, @seance, @ct, @titre, @sens, @q, @prix, @dv, @auteur)`);
  await recalculerPosition(tx, m.idCompteTitre, m.idTitre);
  await appliquerPrixRevient(tx, m.idCompteTitre, m.idTitre, m.prix === undefined
    ? { sens: m.sens, quantite: m.quantite }
    : { sens: m.sens, quantite: m.quantite, prix: m.prix });
}

export async function mouvementEspeces(
  tx: sql.Transaction, auteur: Auteur,
  m: { idOperation: number; seance: Seance; idCompteEspeces: number; sens: 'DEBIT' | 'CREDIT'; montant: number; dateValeur: string; composante?: string },
) {
  if (m.montant <= 0) return;
  await requete(tx).input('op', sql.BigInt, m.idOperation).input('seance', sql.BigInt, m.seance.id).input('ce', sql.BigInt, m.idCompteEspeces)
    .input('sens', sql.NVarChar(8), m.sens).input('m', sql.Decimal(18, 4), m.montant).input('dv', sql.Date, m.dateValeur)
    .input('composante', sql.NVarChar(32), m.composante ?? 'NET').input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO tenue.mouvement_especes (id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, composante, cree_par)
      VALUES (@op, @seance, @ce, @sens, @m, @dv, @composante, @auteur)`);
  await recalculerSoldeEspeces(tx, m.idCompteEspeces);
}

export async function reserverEspeces(
  tx: sql.Transaction, auteur: Auteur, r: { idCompteEspeces: number; montant: number; motif: string; origine: string; idOrigine: number },
) {
  if (r.montant > 0) {
    await requete(tx).input('ce', sql.BigInt, r.idCompteEspeces).input('m', sql.Decimal(18, 4), r.montant).input('motif', sql.NVarChar(255), r.motif.slice(0, 255))
      .input('origine', sql.NVarChar(64), r.origine).input('id', sql.BigInt, r.idOrigine).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.blocage_especes (id_compte_especes, montant_bloque, motif, type_origine, id_origine, cree_par)
        VALUES (@ce, @m, @motif, @origine, @id, @auteur)`);
  }
  await recalculerSoldeEspeces(tx, r.idCompteEspeces);
}

export async function reserverTitres(
  tx: sql.Transaction, auteur: Auteur,
  r: { idCompteTitre: number; idTitre: number; quantite: number; motif: string; origine: string; idOrigine: number },
) {
  if (r.quantite > 0) {
    await requete(tx).input('ct', sql.BigInt, r.idCompteTitre).input('t', sql.BigInt, r.idTitre).input('q', sql.Decimal(18, 6), r.quantite)
      .input('motif', sql.NVarChar(255), r.motif.slice(0, 255)).input('origine', sql.NVarChar(64), r.origine).input('id', sql.BigInt, r.idOrigine)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.blocage_quantite (id_compte_titre, id_titre, quantite_bloquee, motif, type_origine, id_origine, cree_par)
        VALUES (@ct, @t, @q, @motif, @origine, @id, @auteur)`);
  }
  await recalculerPosition(tx, r.idCompteTitre, r.idTitre);
}

/** Lève les réservations posées par un objet et recalcule les soldes et positions touchés. */
export async function leverReservations(tx: sql.Transaction, auteur: Auteur, origine: string, idOrigine: number) {
  const r = await requete(tx).input('origine', sql.NVarChar(64), origine).input('id', sql.BigInt, idOrigine)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @e TABLE (ce BIGINT);
      DECLARE @t TABLE (ct BIGINT, titre BIGINT);
      UPDATE tenue.blocage_especes SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      OUTPUT inserted.id_compte_especes INTO @e
      WHERE type_origine = @origine AND id_origine = @id AND actif = 1;
      UPDATE tenue.blocage_quantite SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      OUTPUT inserted.id_compte_titre, inserted.id_titre INTO @t
      WHERE type_origine = @origine AND id_origine = @id AND actif = 1;
      SELECT DISTINCT CAST(ce AS INT) AS ce, NULL AS ct, NULL AS titre FROM @e
      UNION ALL SELECT DISTINCT NULL, CAST(ct AS INT), CAST(titre AS INT) FROM @t;`);
  for (const x of r.recordset) {
    if (x.ce != null) await recalculerSoldeEspeces(tx, Number(x.ce));
    else await recalculerPosition(tx, Number(x.ct), Number(x.titre));
  }
}

/** Contrôle de provision avant un débit (ALR-021 ; ALR-022 pour une souscription). */
export function exigerProvision(montant: number, provision: number, quoi: string, alerte = 'ALR-021') {
  if (montant > provision) {
    throw refusAlerte(alerte, new ErreurMetier(422, 'PROVISION_INSUFFISANTE',
      `Provision insuffisante pour ${quoi} : ${fcfa(montant)} à payer, ${fcfa(provision)} de disponible.`));
  }
}

/**
 * Quantité disponible d'une position, verrouillée. Une sortie qu'elle ne couvre pas est refusée : ALR-033 quand des
 * titres nantis la couvriraient (ACC-005), ALR-032 sinon.
 */
export async function exigerPosition(tx: sql.Transaction, idCompteTitre: number, idTitre: number, quantite: number, quoi: string, code: string) {
  const p = await requete(tx).input('ct', sql.BigInt, idCompteTitre).input('t', sql.BigInt, idTitre).query(`
    SELECT ISNULL(quantite_disponible, 0) AS disponible, ISNULL(quantite_nantie, 0) AS nantie FROM tenue.position WITH (UPDLOCK, HOLDLOCK)
    WHERE id_compte_titre = @ct AND id_titre = @t`);
  const disponible = Number(p.recordset[0]?.disponible ?? 0);
  const nantie = Number(p.recordset[0]?.nantie ?? 0);
  if (quantite > disponible) throw refusPosition(quantite, disponible, nantie, quoi, code);
  return disponible;
}

export function refusPosition(quantite: number, disponible: number, nantie: number, quoi: string, code: string) {
  if (nantie > 0 && quantite <= disponible + nantie) {
    return refusAlerte('ALR-033', new ErreurMetier(422, 'TITRES_NANTIS',
      `${quoi[0]!.toUpperCase()}${quoi.slice(1)} porte sur des titres nantis : ${quantiteLisible(quantite)} ${code} demandés, ` +
      `${quantiteLisible(disponible)} libres, ${quantiteLisible(nantie)} nantis jusqu’à la mainlevée (RGM-057).`));
  }
  return refusAlerte('ALR-032', new ErreurMetier(422, 'POSITION_INSUFFISANTE',
    `Position insuffisante pour ${quoi} : ${quantiteLisible(quantite)} ${code} demandés, ${quantiteLisible(disponible)} disponibles.`));
}

/** Pièce comptable de l'opération, s'il y en a une. */
export async function pieceDe(ex: Executant, idOperation: number) {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).query(`
    SELECT TOP (1) e.numero_piece AS numero, j.code AS journal FROM compta.ecriture_entete e
    LEFT JOIN compta.journal j ON j.id = e.id_journal WHERE e.id_operation = @op ORDER BY e.id`);
  return (r.recordset[0] as { numero: string; journal: string } | undefined) ?? null;
}

/** Compte titre opérationnel et son compte espèces en francs CFA (RGM-026). */
export async function compteOperationnel(ex: Executant, idCompteTitre: number) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT CAST(ct.id AS INT) AS id, ct.numero, ct.statut, CAST(ce.id AS INT) AS idCompteEspeces, ce.statut AS statutEspeces,
           CAST(t.id AS INT) AS idTiers, t.nom_ou_raison_sociale AS client, c.resident
    FROM tenue.compte_titre ct
    LEFT JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE ct.id = @ct`);
  const c = r.recordset[0] as {
    id: number; numero: string; statut: string; idCompteEspeces: number | null; statutEspeces: string | null;
    idTiers: number | null; client: string | null; resident: boolean | null;
  } | undefined;
  if (!c) throw new ErreurMetier(404, 'COMPTE_INCONNU', 'Compte introuvable.');
  if (c.statut !== 'OPERATIONNEL') {
    throw new ErreurMetier(409, 'COMPTE_INDISPONIBLE', `Le compte ${c.numero} n’est pas opérationnel : aucune opération n’y est acceptée (RGM-026).`);
  }
  return c;
}
