import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { comptesAffectes } from './affectations.js';

const PREFIXE_NUMERO = 'ECR';

/**
 * Montants d'une opération, par composante de schéma ; COMMISSION : le produit d'un frais prélevé ; COMMISSION_MARCHE :
 * le courtage BVMAC d'une négociation ; TVA : la taxe sur les commissions ; IRCM : la retenue sur un revenu versé ;
 * CHARGE : la charge de la société (intérêts créditeurs) ; MARGE : la marge de la société sur une souscription, écart
 * entre la décote du marché et celle faite au client.
 */
export const COMPOSANTES = [
  'PRINCIPAL', 'TRESORERIE', 'COMMISSION', 'COMMISSION_MARCHE', 'TVA', 'IRCM', 'CHARGE', 'MARGE', 'REVENU',
] as const;
export type Composantes = Partial<Record<(typeof COMPOSANTES)[number], number>>;

export interface PieceOperation {
  idOperation: number;
  codeTypeOperation: string;
  dateEcriture: string;
  montants: Composantes;
  /** Tiers du client : porté par la ligne PRINCIPAL. */
  idTiers: number | null;
  /** Client non résident : le compte non résident du schéma remplace le compte courant, s'il est renseigné. */
  nonResident: boolean;
  /** Compte général de trésorerie de l'opération ; à défaut, celui du schéma. */
  idCompteTresorerie: number | null;
  libelle: string;
  numeroPiece: string | null;
  reference: string | null;
  /** Débit et crédit du schéma inversés : contre-passation d'une opération qui n'a pas de pièce. */
  inverser?: boolean;
}

/**
 * Pièce comptable d'une opération validée (RGM-075) : une ligne par ligne du schéma en vigueur à la date,
 * dans une période ouverte, au compte affecté par axe s'il y en a un (`affectations.ts`). Elle naît validée ; sans schéma ou sans période ouverte, la validation est refusée.
 */
export async function genererPieceOperation(tx: sql.Transaction, auteur: Auteur, p: PieceOperation) {
  const schema = await requete(tx)
    .input('type', sql.NVarChar(64), p.codeTypeOperation)
    .input('date', sql.Date, p.dateEcriture).query(`
      SELECT TOP 1 CAST(s.id AS INT) AS id, s.code, CAST(s.id_journal AS INT) AS idJournal
      FROM compta.schema_comptable s
      JOIN referentiel.type_operation t ON t.id = s.id_type_operation
      WHERE t.code = @type AND s.date_debut <= @date AND (s.date_fin IS NULL OR s.date_fin >= @date)
      ORDER BY s.date_debut DESC`);
  const sc = schema.recordset[0] as { id: number; code: string; idJournal: number } | undefined;
  if (!sc) {
    throw new ErreurMetier(409, 'SCHEMA_COMPTABLE_ABSENT',
      `Aucun schéma comptable en vigueur pour ce type d’opération à cette date : la validation est impossible (RGM-075).`);
  }

  const lignesSchema = await requete(tx).input('s', sql.BigInt, sc.id).query(`
    SELECT ordre, CAST(id_compte_general AS INT) AS compte, CAST(id_compte_general_non_resident AS INT) AS compteNonResident,
           sens, composante, libelle
    FROM compta.schema_comptable_ligne WHERE id_schema = @s ORDER BY ordre`);
  const affectes = await comptesAffectes(tx, p.idOperation, p.idTiers, p.nonResident, p.dateEcriture);
  const lignes = (lignesSchema.recordset as {
    compte: number; compteNonResident: number | null; sens: 'DEBIT' | 'CREDIT'; composante: string; libelle: string | null;
  }[]).map((l) => {
    const montant = p.montants[l.composante as keyof Composantes];
    if (montant === undefined) {
      throw new ErreurMetier(409, 'SCHEMA_COMPTABLE_INCOMPLET',
        `Le schéma ${sc.code} porte une composante ${l.composante} que l’opération ne fournit pas.`);
    }
    const compte = l.composante === 'TRESORERIE' && p.idCompteTresorerie != null ? p.idCompteTresorerie
      : affectes.get(l.composante) ?? (p.nonResident && l.compteNonResident != null ? l.compteNonResident : l.compte);
    return {
      compte,
      tiers: l.composante === 'PRINCIPAL' ? p.idTiers : null,
      debit: l.sens === 'DEBIT' ? montant : 0,
      credit: l.sens === 'CREDIT' ? montant : 0,
      libelle: l.libelle ?? p.libelle,
    };
  }).filter((l) => l.debit > 0 || l.credit > 0);

  const sens = p.inverser ? lignes.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) : lignes;
  controlerEquilibre(sens, `Le schéma ${sc.code} ne produit pas une pièce équilibrée pour cette opération.`);

  // Le journal de banque dont la contrepartie est le compte de trésorerie prime sur celui du schéma.
  const tresorerie = sens.find((l) => l.compte === p.idCompteTresorerie);
  let idJournal = sc.idJournal;
  if (tresorerie) {
    const j = await requete(tx).input('c', sql.BigInt, tresorerie.compte).query(`
      SELECT TOP 1 CAST(id AS INT) AS id FROM compta.journal WHERE id_compte_general_contrepartie = @c ORDER BY code`);
    if (j.recordset.length) idJournal = j.recordset[0]!.id as number;
  }

  const piece = await inscrirePiece(tx, auteur, { ...p, idJournal, idEcritureContrepassee: null, lignes: sens });
  return { ...piece, schema: sc.code };
}

export interface ContrePassation {
  /** Opération de contre-passation (extourne), qui porte la nouvelle pièce. */
  idOperation: number;
  /** Opération contre-passée : sa pièce est reprise ligne à ligne, débit et crédit inversés. */
  idOperationOrigine: number;
  dateEcriture: string;
  libelle: string;
  numeroPiece: string | null;
  reference: string | null;
  /** Sans pièce d'origine (opération reprise d'Atlantis) : pièce du schéma du type d'origine, inversée. */
  aDefaut: Omit<PieceOperation, 'idOperation' | 'dateEcriture' | 'libelle' | 'numeroPiece' | 'reference' | 'inverser'>;
}

/**
 * Pièce d'une contre-passation (RGM-033) : l'exact miroir de la pièce de l'opération contre-passée, à la date de
 * la contre-passation, dans le même journal, rattachée à la pièce d'origine. Une opération reprise d'Atlantis n'a pas
 * de pièce dans la nouvelle base : la contre-passation suit alors le schéma de son type, inversé.
 */
export async function genererContrePassation(tx: sql.Transaction, auteur: Auteur, c: ContrePassation) {
  const origine = await requete(tx).input('op', sql.BigInt, c.idOperationOrigine).query(`
    SELECT TOP 1 CAST(e.id AS INT) AS id, CAST(e.id_journal AS INT) AS idJournal, e.numero
    FROM compta.ecriture_entete e
    WHERE e.id_operation = @op AND e.statut IN (N'VALIDEE', N'EXPORTEE') AND e.id_ecriture_contrepassee IS NULL
      AND NOT EXISTS (SELECT 1 FROM compta.ecriture_entete x WHERE x.id_ecriture_contrepassee = e.id)
    ORDER BY e.id`);
  const piece = origine.recordset[0] as { id: number; idJournal: number; numero: string } | undefined;
  const commun = { idOperation: c.idOperation, dateEcriture: c.dateEcriture, libelle: c.libelle, numeroPiece: c.numeroPiece, reference: c.reference };
  if (!piece) {
    const p = await genererPieceOperation(tx, auteur, { ...c.aDefaut, ...commun, inverser: true });
    return { ...p, contrepassee: null };
  }
  const l = await requete(tx).input('e', sql.BigInt, piece.id).query(`
    SELECT CAST(id_compte_general AS INT) AS compte, CAST(id_tiers AS INT) AS tiers, debit, credit, libelle
    FROM compta.ecriture_ligne WHERE id_ecriture_entete = @e ORDER BY id`);
  const lignes = (l.recordset as { compte: number; tiers: number | null; debit: number; credit: number; libelle: string | null }[])
    .map((x) => ({ compte: x.compte, tiers: x.tiers, debit: Number(x.credit), credit: Number(x.debit), libelle: x.libelle ?? c.libelle }));
  controlerEquilibre(lignes, `La pièce ${piece.numero} ne peut pas être contre-passée : elle n’est pas équilibrée.`);
  const p = await inscrirePiece(tx, auteur, { ...commun, idJournal: piece.idJournal, idEcritureContrepassee: piece.id, lignes });
  return { ...p, contrepassee: piece.numero };
}

interface LignePiece { compte: number; tiers: number | null; debit: number; credit: number; libelle: string }

function controlerEquilibre(lignes: LignePiece[], message: string) {
  const debit = lignes.reduce((s, l) => s + l.debit, 0);
  const credit = lignes.reduce((s, l) => s + l.credit, 0);
  if (lignes.length < 2 || Math.abs(debit - credit) > 0.00005) throw new ErreurMetier(409, 'PIECE_DESEQUILIBREE', message);
}

async function inscrirePiece(tx: sql.Transaction, auteur: Auteur, p: {
  idOperation: number; idJournal: number; dateEcriture: string; numeroPiece: string | null; reference: string | null;
  libelle: string; idEcritureContrepassee: number | null; lignes: LignePiece[];
}) {
  const periode = await requete(tx).input('date', sql.Date, p.dateEcriture).query(`
    SELECT CAST(id AS INT) AS id FROM compta.periode_comptable
    WHERE statut = N'OUVERTE' AND date_debut <= @date AND date_fin >= @date`);
  const idPeriode = periode.recordset[0]?.id as number | undefined;
  if (idPeriode === undefined) {
    throw new ErreurMetier(409, 'PERIODE_COMPTABLE_FERMEE',
      `Aucune période comptable ouverte au ${p.dateEcriture} : la validation est impossible (RGM-075).`);
  }

  const numero = await prochainNumero(tx, PREFIXE_NUMERO, Number(p.dateEcriture.slice(0, 4)), auteur.login);
  const entete = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('op', sql.BigInt, p.idOperation)
    .input('journal', sql.BigInt, p.idJournal)
    .input('periode', sql.BigInt, idPeriode)
    .input('date', sql.Date, p.dateEcriture)
    .input('piece', sql.NVarChar(64), p.numeroPiece)
    .input('reference', sql.NVarChar(64), p.reference)
    .input('libelle', sql.NVarChar(255), p.libelle.slice(0, 255))
    .input('contrepassee', sql.BigInt, p.idEcritureContrepassee)
    .input('u', sql.BigInt, auteur.id)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO compta.ecriture_entete (numero, origine, id_operation, id_journal, id_periode_comptable, date_ecriture,
                                          numero_piece, reference, libelle, statut, valide_par, valide_le,
                                          id_ecriture_contrepassee, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, N'OPERATION', @op, @journal, @periode, @date, @piece, @reference, @libelle, N'VALIDEE', @u,
              SYSUTCDATETIME(), @contrepassee, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idPiece = Number(entete.recordset[0]!.id);
  for (const l of p.lignes) {
    await requete(tx)
      .input('e', sql.BigInt, idPiece)
      .input('compte', sql.BigInt, l.compte)
      .input('tiers', sql.BigInt, l.tiers)
      .input('debit', sql.Decimal(18, 4), l.debit)
      .input('credit', sql.Decimal(18, 4), l.credit)
      .input('libelle', sql.NVarChar(255), l.libelle.slice(0, 255))
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO compta.ecriture_ligne (id_ecriture_entete, id_compte_general, id_tiers, debit, credit, libelle, cree_par)
        VALUES (@e, @compte, @tiers, @debit, @credit, @libelle, @auteur)`);
  }
  return { id: idPiece, numero };
}

/** Pièce d’un virement espèce interne (EXF-145, Q-47) : 47310000 débit émetteur, crédits bénéficiaires, commission 70610010. */
export interface PieceVirementInterne {
  idOperation: number;
  dateEcriture: string;
  libelle: string;
  numeroPiece: string | null;
  reference: string | null;
  idComptePrincipal: number;
  idJournal: number;
  debit: { idTiers: number; montant: number };
  credits: { idTiers: number; montant: number }[];
  frais?: number;
  idCompteCommission?: number;
}

export async function genererPieceVirementInterne(tx: sql.Transaction, auteur: Auteur, p: PieceVirementInterne) {
  const credits = p.credits.reduce((s, c) => s + c.montant, 0);
  const frais = p.frais ?? 0;
  if (Math.abs(p.debit.montant - credits - frais) > 0.00005) {
    throw new ErreurMetier(409, 'PIECE_DESEQUILIBREE', 'Le virement ne produit pas une pièce équilibrée.');
  }
  const lignes: LignePiece[] = [
    { compte: p.idComptePrincipal, tiers: p.debit.idTiers, debit: p.debit.montant, credit: 0, libelle: p.libelle },
    ...p.credits.map((c) => ({
      compte: p.idComptePrincipal, tiers: c.idTiers, debit: 0, credit: c.montant, libelle: p.libelle,
    })),
  ];
  if (frais > 0) {
    if (!p.idCompteCommission) {
      throw new ErreurMetier(409, 'SCHEMA_COMPTABLE_INCOMPLET', 'Compte 70610010 introuvable pour les frais du virement.');
    }
    lignes.push({ compte: p.idCompteCommission, tiers: null, debit: 0, credit: frais, libelle: 'Commission virement interne' });
  }
  controlerEquilibre(lignes, 'La pièce du virement interne n’est pas équilibrée.');
  return inscrirePiece(tx, auteur, {
    idOperation: p.idOperation,
    idJournal: p.idJournal,
    dateEcriture: p.dateEcriture,
    numeroPiece: p.numeroPiece,
    reference: p.reference,
    libelle: p.libelle,
    idEcritureContrepassee: null,
    lignes,
  });
}
