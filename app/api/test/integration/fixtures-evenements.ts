import { requete, sql } from '../../src/db.js';
import { appliquerPrixRevient, recalculerPosition, recalculerSoldeEspeces } from '../../src/tenue/caches.js';

/** Séance ouverte de la base d'essai. */
export async function seance(tx: sql.Transaction) {
  const r = await requete(tx).query(`SELECT CAST(id AS INT) AS id, CONVERT(CHAR(10), date_seance, 23) AS d FROM tenue.seance WHERE statut = N'OUVERTE'`);
  return r.recordset[0] as { id: number; d: string };
}

let suivant = 0;

/** Opération de reprise validée qui porte les mouvements d'un jeu d'essai. */
async function operationEssai(tx: sql.Transaction, idCompteTitre: number) {
  const s = await seance(tx);
  suivant += 1;
  const r = await requete(tx).input('n', sql.NVarChar(64), `ESSAI-EVT-${Date.now()}-${suivant}`).input('s', sql.BigInt, s.id)
    .input('d', sql.Date, s.d).input('ct', sql.BigInt, idCompteTitre).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, statut, libelle, id_compte_titre, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @n, t.id, @s, @d, N'VALIDEE', N'Jeu d''essai', @ct, N'essai' FROM referentiel.type_operation t WHERE t.code = N'REGUL_REPRISE';
      SELECT CAST(id AS INT) AS id FROM @ins`);
  return { id: Number(r.recordset[0]!.id), seance: s.id };
}

/** Entrée de titres au prix donné, en date de valeur. */
export async function entreeTitres(tx: sql.Transaction, idCompteTitre: number, idTitre: number, quantite: number, prix: number, date: string) {
  const op = await operationEssai(tx, idCompteTitre);
  await requete(tx).input('op', sql.BigInt, op.id).input('s', sql.BigInt, op.seance).input('ct', sql.BigInt, idCompteTitre)
    .input('t', sql.BigInt, idTitre).input('q', sql.Decimal(18, 6), quantite).input('p', sql.Decimal(18, 6), prix).input('d', sql.Date, date).query(`
      INSERT INTO tenue.mouvement_titre (id_operation, id_seance, id_compte_titre, id_titre, sens, quantite, prix_unitaire, date_valeur, cree_par)
      VALUES (@op, @s, @ct, @t, N'CREDIT', @q, @p, @d, N'essai')`);
  await recalculerPosition(tx, idCompteTitre, idTitre);
  await appliquerPrixRevient(tx, idCompteTitre, idTitre, { sens: 'CREDIT', quantite, prix });
}

/** Mouvement espèces en date de valeur. */
export async function mouvementEspeces(tx: sql.Transaction, idCompteTitre: number, idCompteEspeces: number, sens: 'CREDIT' | 'DEBIT', montant: number, date: string) {
  const op = await operationEssai(tx, idCompteTitre);
  await requete(tx).input('op', sql.BigInt, op.id).input('s', sql.BigInt, op.seance).input('ce', sql.BigInt, idCompteEspeces)
    .input('sens', sql.NVarChar(8), sens).input('m', sql.Decimal(18, 4), montant).input('d', sql.Date, date).query(`
      INSERT INTO tenue.mouvement_especes (id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, composante, cree_par)
      VALUES (@op, @s, @ce, @sens, @m, @d, N'PRINCIPAL', N'essai')`);
  await recalculerSoldeEspeces(tx, idCompteEspeces);
}

/** Comptes opérationnels avec un compte espèces en XAF et un client. */
export async function comptesOperationnels(tx: sql.Transaction, n: number) {
  const r = await requete(tx).input('n', sql.Int, n).query(`
    SELECT TOP (@n) CAST(ct.id AS INT) AS idCompteTitre, CAST(ce.id AS INT) AS idCompteEspeces, ct.numero
    FROM tenue.compte_titre ct
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF' AND ce.statut = N'OPERATIONNEL'
    JOIN referentiel.client c ON c.id = ct.id_client
    WHERE ct.statut = N'OPERATIONNEL' AND c.id_tiers IS NOT NULL
    ORDER BY ct.id`);
  return r.recordset as { idCompteTitre: number; idCompteEspeces: number; numero: string }[];
}

/**
 * Obligation sans porteur, avec un tableau validé neuf d'une échéance. titresAmortis = nombre : dernière échéance
 * in fine ; 0 : coupon seul.
 */
export async function obligationAvecEcheance(tx: sql.Transaction, e: {
  date: string; nombre: number; titresAmortis: number; valeurNominale: number; interets: number;
}) {
  const t = await requete(tx).query(`
    SELECT TOP (1) CAST(ti.id AS INT) AS id, ti.code FROM referentiel.titre ti
    WHERE ti.type_titre = N'OBL' AND NOT EXISTS (SELECT 1 FROM tenue.mouvement_titre m WHERE m.id_titre = ti.id)
      AND NOT EXISTS (SELECT 1 FROM tenue.evenement_valeur v WHERE v.id_titre = ti.id)
    ORDER BY ti.id`);
  const titre = t.recordset[0] as { id: number; code: string };
  const capital = e.titresAmortis * e.valeurNominale;
  const r = await requete(tx).input('t', sql.BigInt, titre.id).input('d', sql.Date, e.date).input('n', sql.Decimal(18, 6), e.nombre)
    .input('a', sql.Decimal(18, 6), e.titresAmortis).input('vn', sql.Decimal(18, 6), e.valeurNominale)
    .input('i', sql.Decimal(20, 4), e.interets).input('c', sql.Decimal(20, 4), capital).query(`
      UPDATE referentiel.titre_tableau_amortissement SET statut = N'REMPLACE' WHERE id_titre = @t AND statut = N'VALIDE';
      DECLARE @tab TABLE (id BIGINT);
      INSERT INTO referentiel.titre_tableau_amortissement (id_titre, version, statut, fige, cree_par)
      OUTPUT INSERTED.id INTO @tab
      SELECT @t, ISNULL(MAX(version), 0) + 1, N'VALIDE', 1, N'essai' FROM referentiel.titre_tableau_amortissement WHERE id_titre = @t;
      DECLARE @ec TABLE (id BIGINT);
      INSERT INTO referentiel.titre_echeancier (id_tableau_amortissement, numero, date_echeance, nombre_titres, titres_amortis,
                                                valeur_nominale, capital_debut, interets, capital_rembourse, annuite, capital_restant, cree_par)
      OUTPUT INSERTED.id INTO @ec
      SELECT id, 1, @d, @n, @a, @vn, @n * @vn, @i, @c, @i + @c, @n * @vn - @c, N'essai' FROM @tab;
      SELECT CAST(id AS INT) AS id FROM @ec`);
  return { idTitre: titre.id, code: titre.code, idEcheance: Number(r.recordset[0]!.id) };
}

/** Taux d'IRCM d'essai pour un type d'opération. */
export async function tauxIrcmEssai(tx: sql.Transaction, typeOperation: string, taux: number) {
  await requete(tx).input('type', sql.NVarChar(64), typeOperation).input('taux', sql.Decimal(12, 6), taux).query(`
    INSERT INTO referentiel.taux_fiscal (code_taxe, id_type_operation, taux, date_debut, cree_par)
    SELECT N'IRCM', t.id, @taux, '2026-01-01', N'essai' FROM referentiel.type_operation t WHERE t.code = @type`);
}

/** Lignes de la pièce comptable d'une opération : compte, débit, crédit. */
export async function pieceDe(tx: sql.Transaction, idOperation: number) {
  const r = await requete(tx).input('op', sql.BigInt, idOperation).query(`
    SELECT cg.numero AS compte, l.debit, l.credit FROM compta.ecriture_entete e
    JOIN compta.ecriture_ligne l ON l.id_ecriture_entete = e.id
    JOIN compta.compte_general cg ON cg.id = l.id_compte_general
    WHERE e.id_operation = @op ORDER BY l.id`);
  return r.recordset.map((x) => ({ compte: x.compte as string, debit: Number(x.debit), credit: Number(x.credit) }));
}

export async function soldeEspeces(tx: sql.Transaction, idCompteEspeces: number) {
  const r = await requete(tx).input('ce', sql.BigInt, idCompteEspeces).query(`
    SELECT ISNULL((SELECT solde FROM tenue.solde_especes WHERE id_compte_especes = @ce), 0) AS s`);
  return Number(r.recordset[0]!.s);
}
