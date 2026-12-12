-- Virement espèce interne (EXF-145) : règle de validation un niveau MO ; pas de schéma automatisé (pièce construite à la validation).
-- Proposition comptable documentée en Q-47 : débit / crédit 47310000 au nom des tiers, frais en 70610010.
USE Beko;
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @auteur NVARCHAR(128) = N'schemas_virement_interne_20261130';

BEGIN TRANSACTION;

INSERT INTO securite.politique_validation (id_type_operation, montant_seuil, nombre_niveaux, id_profil_requis, date_debut, cree_par)
SELECT ty.id, 0, 1, p.id, '2026-01-01', @auteur
FROM referentiel.type_operation ty
JOIN securite.profil p ON p.code = N'MIDDLE_OFFICE'
WHERE ty.code = N'VCC'
  AND NOT EXISTS (SELECT 1 FROM securite.politique_validation pv WHERE pv.id_type_operation = ty.id);

COMMIT;

SELECT N'Règles de validation VCC' AS objet, COUNT(*) AS nombre
FROM securite.politique_validation pv JOIN referentiel.type_operation ty ON ty.id = pv.id_type_operation
WHERE ty.code = N'VCC';