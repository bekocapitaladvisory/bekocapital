-- Opérations sur titres hors bourse : schémas comptables. Ne lit pas Atlantis.
-- Suppose 45_plan_comptable_beko passé. Les achats et ventes hors bourse (transaction sur dossier, gré à gré, titres
-- privés, marché monétaire) reprennent SC_ACH et SC_VTT (53) ; la succession ne déplace que des titres, sans pièce.
--
-- Projet rédigé par l'équipe projet le 3 décembre 2026, à corriger par la comptabilité (Q-59) :
--   - Souscription (SOUS) : le client (47310000, à son tiers) est débité du net payé ; le compte de règlement du marché
--     financier (52111000) est crédité de ce qui est dû à l'émetteur (net marché + intérêts courus) ; la commission va
--     au produit de courtage du marché financier (70610020), la TVA au 44320000 ; la marge de la société sur la décote
--     (souscription − net marché) va au même produit en attendant le compte que la comptabilité choisira.
--   - Frais d'un transfert (TRT), d'un nantissement (FNT) ou d'une mainlevée (FDT) : le client est débité du total ;
--     les frais de la société vont au 70610020 avec leur TVA au 44320000 ; les frais du dépositaire central, que la
--     société lui reverse, sont crédités au compte de règlement 52111000.
USE Beko;
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @auteur NVARCHAR(128) = N'schemas_hors_bourse_beko_20261203';

BEGIN TRANSACTION;

INSERT INTO compta.schema_comptable (code, libelle, id_type_operation, id_journal, date_debut, cree_par)
SELECT v.code, v.libelle, ty.id, j.id, '2026-01-01', @auteur
FROM (VALUES
  (N'SC_SOUS', N'Souscription au marché primaire (projet, à valider par la comptabilité)', N'SOUS', N'OD'),
  (N'SC_TRT', N'Frais de transfert de titres (projet, à valider par la comptabilité)', N'TRT', N'OD'),
  (N'SC_FNT', N'Frais de nantissement de titres (projet, à valider par la comptabilité)', N'FNT', N'OD'),
  (N'SC_FDT', N'Frais de mainlevée de nantissement (projet, à valider par la comptabilité)', N'FDT', N'OD')
) v (code, libelle, type_operation, journal)
JOIN referentiel.type_operation ty ON ty.code = v.type_operation
JOIN compta.journal j ON j.code = v.journal
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable s WHERE s.code = v.code);

INSERT INTO compta.schema_comptable_ligne (id_schema, ordre, id_compte_general, sens, composante, libelle, cree_par)
SELECT s.id, v.ordre, cg.id, v.sens, v.composante, v.libelle, @auteur
FROM (VALUES
  (N'SC_SOUS', 1, N'47310000', N'DEBIT', N'PRINCIPAL', N'Souscription : net payé par le client'),
  (N'SC_SOUS', 2, N'52111000', N'CREDIT', N'TRESORERIE', N'Souscription : montant dû à l''émetteur'),
  (N'SC_SOUS', 3, N'70610020', N'CREDIT', N'COMMISSION', N'Commission de souscription'),
  (N'SC_SOUS', 4, N'44320000', N'CREDIT', N'TVA', N'TVA sur commissions'),
  (N'SC_SOUS', 5, N'70610020', N'CREDIT', N'MARGE', N'Marge de la société sur la décote'),
  (N'SC_TRT', 1, N'47310000', N'DEBIT', N'PRINCIPAL', N'Transfert de titres : frais payés par le client'),
  (N'SC_TRT', 2, N'70610020', N'CREDIT', N'COMMISSION', N'Frais de transfert de la société'),
  (N'SC_TRT', 3, N'52111000', N'CREDIT', N'COMMISSION_MARCHE', N'Frais du dépositaire central à reverser'),
  (N'SC_TRT', 4, N'44320000', N'CREDIT', N'TVA', N'TVA sur commissions'),
  (N'SC_FNT', 1, N'47310000', N'DEBIT', N'PRINCIPAL', N'Nantissement : frais payés par le client'),
  (N'SC_FNT', 2, N'70610020', N'CREDIT', N'COMMISSION', N'Commission de nantissement de la société'),
  (N'SC_FNT', 3, N'52111000', N'CREDIT', N'COMMISSION_MARCHE', N'Frais du dépositaire central à reverser'),
  (N'SC_FNT', 4, N'44320000', N'CREDIT', N'TVA', N'TVA sur commissions'),
  (N'SC_FDT', 1, N'47310000', N'DEBIT', N'PRINCIPAL', N'Mainlevée : frais payés par le client'),
  (N'SC_FDT', 2, N'70610020', N'CREDIT', N'COMMISSION', N'Frais de mainlevée de la société'),
  (N'SC_FDT', 3, N'52111000', N'CREDIT', N'COMMISSION_MARCHE', N'Frais du dépositaire central à reverser'),
  (N'SC_FDT', 4, N'44320000', N'CREDIT', N'TVA', N'TVA sur commissions')
) v (schema_code, ordre, compte, sens, composante, libelle)
JOIN compta.schema_comptable s ON s.code = v.schema_code
JOIN compta.compte_general cg ON cg.numero = v.compte
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable_ligne l WHERE l.id_schema = s.id AND l.ordre = v.ordre);

IF (SELECT COUNT(*) FROM compta.schema_comptable_ligne l JOIN compta.schema_comptable s ON s.id = l.id_schema
    WHERE s.code IN (N'SC_SOUS', N'SC_TRT', N'SC_FNT', N'SC_FDT')) <> 17
  THROW 51000, N'54_schemas_hors_bourse_beko : un compte du projet de schéma manque au plan de comptes.', 1;

COMMIT;

SELECT s.code AS schema_comptable, COUNT(*) AS lignes
FROM compta.schema_comptable s JOIN compta.schema_comptable_ligne l ON l.id_schema = s.id
WHERE s.code IN (N'SC_SOUS', N'SC_TRT', N'SC_FNT', N'SC_FDT')
GROUP BY s.code;
