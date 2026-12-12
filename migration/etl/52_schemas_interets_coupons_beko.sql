-- Intérêts créditeurs : schéma comptable. Ne lit pas Atlantis.
-- Suppose 45_plan_comptable_beko et 48_schemas_autres_mouvements_beko passés.
--
-- Projet rédigé par l'équipe projet le 1er décembre 2026, à corriger par la comptabilité (Q-55) :
--   - Intérêts créditeurs versés au client (INT_CRED) : débit de la charge 67410000, crédit 47310000 au tiers du client.
-- L'IRCM ne frappe que les dividendes (décision BEKO du 1er décembre 2026) : ni les intérêts créditeurs ni les coupons
-- et remboursements (SC_PIN, SC_REC de 48) ne portent de ligne de retenue. Les lignes IRCM d'une première version de ce
-- script sont retirées.
USE Beko;
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @auteur NVARCHAR(128) = N'schemas_interets_coupons_beko_20261201';

BEGIN TRANSACTION;

DELETE l FROM compta.schema_comptable_ligne l
JOIN compta.schema_comptable s ON s.id = l.id_schema
WHERE s.code IN (N'SC_INT_CRED', N'SC_PIN', N'SC_REC') AND l.composante = N'IRCM' AND l.cree_par = @auteur;

INSERT INTO compta.schema_comptable (code, libelle, id_type_operation, id_journal, date_debut, cree_par)
SELECT v.code, v.libelle, ty.id, j.id, '2026-01-01', @auteur
FROM (VALUES
  (N'SC_INT_CRED', N'Intérêts créditeurs versés au client (projet, à valider par la comptabilité)', N'INT_CRED', N'OD')
) v (code, libelle, type_operation, journal)
JOIN referentiel.type_operation ty ON ty.code = v.type_operation
JOIN compta.journal j ON j.code = v.journal
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable s WHERE s.code = v.code);

INSERT INTO compta.schema_comptable_ligne (id_schema, ordre, id_compte_general, sens, composante, libelle, cree_par)
SELECT s.id, v.ordre, cg.id, v.sens, v.composante, v.libelle, @auteur
FROM (VALUES
  (N'SC_INT_CRED', 1, N'67410000', N'DEBIT', N'CHARGE', N'Intérêts créditeurs dus aux clients'),
  (N'SC_INT_CRED', 2, N'47310000', N'CREDIT', N'PRINCIPAL', N'Intérêts créditeurs versés au client')
) v (schema_code, ordre, compte, sens, composante, libelle)
JOIN compta.schema_comptable s ON s.code = v.schema_code
JOIN compta.compte_general cg ON cg.numero = v.compte
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable_ligne l WHERE l.id_schema = s.id AND l.ordre = v.ordre);

IF (SELECT COUNT(*) FROM compta.schema_comptable_ligne l JOIN compta.schema_comptable s ON s.id = l.id_schema
    WHERE s.code = N'SC_INT_CRED') <> 2
  THROW 51000, N'52_schemas_interets_coupons_beko : un compte du projet de schéma manque au plan de comptes.', 1;

COMMIT;

SELECT s.code AS schema_comptable, COUNT(*) AS lignes
FROM compta.schema_comptable s JOIN compta.schema_comptable_ligne l ON l.id_schema = s.id
WHERE s.code IN (N'SC_INT_CRED', N'SC_PIN', N'SC_REC')
GROUP BY s.code;
