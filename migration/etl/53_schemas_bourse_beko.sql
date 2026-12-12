-- Achats et ventes de titres en bourse : schémas comptables. Ne lit pas Atlantis.
-- Suppose 45_plan_comptable_beko passé.
--
-- Projet rédigé par l'équipe projet le 2 décembre 2026, à corriger par la comptabilité (Q-57) :
--   - Achat (ACH) : le client (47310000, à son tiers) est débité du net payé ; le compte de règlement du marché
--     financier (52111000) est crédité du montant de marché (cours × quantité, plus le coupon couru d'une obligation) ;
--     les commissions vont au produit de courtage du marché financier (70610020) et la TVA au 44320000.
--   - Vente (VTT) : le compte de règlement est débité du montant de marché ; le client est crédité du net reçu ; mêmes
--     produits et même TVA.
-- COMMISSION : courtage de la société ; COMMISSION_MARCHE : courtage « BVMAC » de 0,30 % sur les obligations, qui
-- s'ajoute au courtage de la société (décision BEKO du 2 décembre 2026, Q-11). Les deux sont portées au même produit en
-- attendant que la comptabilité dise si la part BVMAC est reversée à la bourse.
USE Beko;
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @auteur NVARCHAR(128) = N'schemas_bourse_beko_20261202';

BEGIN TRANSACTION;

INSERT INTO compta.schema_comptable (code, libelle, id_type_operation, id_journal, date_debut, cree_par)
SELECT v.code, v.libelle, ty.id, j.id, '2026-01-01', @auteur
FROM (VALUES
  (N'SC_ACH', N'Achat de titres en bourse (projet, à valider par la comptabilité)', N'ACH', N'OD'),
  (N'SC_VTT', N'Vente de titres en bourse (projet, à valider par la comptabilité)', N'VTT', N'OD')
) v (code, libelle, type_operation, journal)
JOIN referentiel.type_operation ty ON ty.code = v.type_operation
JOIN compta.journal j ON j.code = v.journal
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable s WHERE s.code = v.code);

INSERT INTO compta.schema_comptable_ligne (id_schema, ordre, id_compte_general, sens, composante, libelle, cree_par)
SELECT s.id, v.ordre, cg.id, v.sens, v.composante, v.libelle, @auteur
FROM (VALUES
  (N'SC_ACH', 1, N'47310000', N'DEBIT', N'PRINCIPAL', N'Achat de titres : net payé par le client'),
  (N'SC_ACH', 2, N'52111000', N'CREDIT', N'TRESORERIE', N'Achat de titres : montant de marché à régler'),
  (N'SC_ACH', 3, N'70610020', N'CREDIT', N'COMMISSION', N'Courtage de la société'),
  (N'SC_ACH', 4, N'70610020', N'CREDIT', N'COMMISSION_MARCHE', N'Courtage BVMAC'),
  (N'SC_ACH', 5, N'44320000', N'CREDIT', N'TVA', N'TVA sur commissions'),
  (N'SC_VTT', 1, N'52111000', N'DEBIT', N'TRESORERIE', N'Vente de titres : montant de marché à recevoir'),
  (N'SC_VTT', 2, N'47310000', N'CREDIT', N'PRINCIPAL', N'Vente de titres : net reçu par le client'),
  (N'SC_VTT', 3, N'70610020', N'CREDIT', N'COMMISSION', N'Courtage de la société'),
  (N'SC_VTT', 4, N'70610020', N'CREDIT', N'COMMISSION_MARCHE', N'Courtage BVMAC'),
  (N'SC_VTT', 5, N'44320000', N'CREDIT', N'TVA', N'TVA sur commissions')
) v (schema_code, ordre, compte, sens, composante, libelle)
JOIN compta.schema_comptable s ON s.code = v.schema_code
JOIN compta.compte_general cg ON cg.numero = v.compte
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable_ligne l WHERE l.id_schema = s.id AND l.ordre = v.ordre);

IF (SELECT COUNT(*) FROM compta.schema_comptable_ligne l JOIN compta.schema_comptable s ON s.id = l.id_schema
    WHERE s.code IN (N'SC_ACH', N'SC_VTT')) <> 10
  THROW 51000, N'53_schemas_bourse_beko : un compte du projet de schéma manque au plan de comptes.', 1;

COMMIT;

SELECT s.code AS schema_comptable, COUNT(*) AS lignes
FROM compta.schema_comptable s JOIN compta.schema_comptable_ligne l ON l.id_schema = s.id
WHERE s.code IN (N'SC_ACH', N'SC_VTT')
GROUP BY s.code;
