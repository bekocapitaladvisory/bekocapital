import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { jourDe } from '../noyau/calendrier.js';

/**
 * Suspens de règlement-livraison (EXF-164) : transactions de bourse dénouées chez la société mais non confirmées par le
 * dépositaire central à la date de règlement théorique (J+3). La confirmation enregistre la référence et la date du
 * dépositaire sur la transaction.
 */

const LISTE = `
  SELECT CAST(op.id AS INT) AS idOperation, op.numero, ty.code AS type, tt.sens,
         ${jour('op.date_operation', 'dateOperation')}, ${jour('op.date_valeur', 'dateReglement')}, op.montant_net AS net,
         CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, t.nom_ou_raison_sociale AS client,
         CAST(ti.id AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle, tt.quantite,
         tt.reference_depositaire AS referenceDepositaire, ${jour('tt.date_execution_depositaire', 'dateDepositaire')},
         CAST(o.id AS INT) AS idOrdre, o.numero AS ordre,
         DATEDIFF(DAY, op.date_valeur, CAST(@aujourdhui AS DATE)) AS joursRetard
  FROM tenue.operation op
  JOIN referentiel.type_operation ty ON ty.id = op.id_type_operation
  JOIN marche.transaction_titre tt ON tt.id_operation = op.id AND tt.type_transaction = N'BOURSE'
  JOIN tenue.compte_titre ct ON ct.id = op.id_compte_titre
  JOIN referentiel.titre ti ON ti.id = op.id_titre
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
  LEFT JOIN marche.execution e ON e.id_operation = op.id
  LEFT JOIN marche.ordre o ON o.id = e.id_ordre
  WHERE op.statut = N'VALIDEE' AND tt.date_execution_depositaire IS NULL
    AND op.date_valeur < CAST(@aujourdhui AS DATE) AND ${compteVisible('ct')}`;

export async function lister(ex: Executant, l: Lecteur, f: { recherche?: string; page: number }, aujourdhui?: string) {
  const jour = aujourdhui ?? jourDe(new Date());
  const r = await avecLecteur(requete(ex), l).input('aujourdhui', sql.Date, jour).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
        AND (@motif IS NULL OR op.numero LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR ti.code LIKE @motif ESCAPE N'\\' OR o.numero LIKE @motif ESCAPE N'\\')
      ORDER BY op.date_valeur, op.id
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({
    ...x, net: Number(x.net), quantite: Number(x.quantite), joursRetard: Number(x.joursRetard),
  })));
}

export async function compteur(ex: Executant, l: Lecteur, aujourdhui?: string) {
  const jour = aujourdhui ?? jourDe(new Date());
  const r = await avecLecteur(requete(ex), l).input('aujourdhui', sql.Date, jour).query(`
    SELECT COUNT(*) AS n, MIN(op.date_valeur) AS plusAncien FROM tenue.operation op
    JOIN marche.transaction_titre tt ON tt.id_operation = op.id AND tt.type_transaction = N'BOURSE'
    JOIN tenue.compte_titre ct ON ct.id = op.id_compte_titre
    WHERE op.statut = N'VALIDEE' AND tt.date_execution_depositaire IS NULL AND op.date_valeur < @aujourdhui AND ${compteVisible('ct')}`);
  const x = r.recordset[0]!;
  return { total: Number(x.n), plusAncien: x.plusAncien as string | null };
}

export async function confirmerDepositaire(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, idOperation: number,
  detail: { dateExecution: string; referenceDepositaire: string | null },
) {
  const r = await avecLecteur(requete(tx), l).input('op', sql.BigInt, idOperation).input('aujourdhui', sql.Date, jourDe(new Date())).query(`
    ${LISTE} AND op.id = @op`);
  if (!r.recordset.length) {
    throw new ErreurMetier(404, 'SUSPENS_INCONNU', 'Transaction absente ou déjà confirmée par le dépositaire.');
  }
  await requete(tx).input('op', sql.BigInt, idOperation)
    .input('date', sql.Date, detail.dateExecution)
    .input('ref', sql.NVarChar(64), detail.referenceDepositaire)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.transaction_titre
    SET date_execution_depositaire = @date, reference_depositaire = COALESCE(@ref, reference_depositaire),
        modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id_operation = @op`);
  const x = r.recordset[0]!;
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'SUSPENS_REGLEMENT_CLOTURE', entite: 'marche.transaction_titre', idEntite: idOperation,
    idConnexion: auteur.idConnexion, detail: { operation: x.numero, date: detail.dateExecution, reference: detail.referenceDepositaire },
  });
  return { idOperation, dateExecution: detail.dateExecution, referenceDepositaire: detail.referenceDepositaire };
}