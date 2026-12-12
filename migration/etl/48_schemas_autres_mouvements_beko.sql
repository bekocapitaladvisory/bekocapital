-- Autres mouvements sur compte espèces : schémas comptables des types repris parmi les 12 de Q-14, règles de validation.
-- Ne lit pas Atlantis. Suppose 45_plan_comptable_beko et 47_schemas_especes_beko passés.
--
-- Projet rédigé par l'équipe projet le 30 novembre 2026, à corriger par la comptabilité (Q-14, Q-45) :
--   - Commission de conservation prélevée (PCC) : débit 47310000 au tiers du client, crédit du produit « droits de
--     garde, marché financier » 70610030 (client résident de la CEMAC) ou 70620030 (hors CEMAC). Montant hors taxe :
--     la TVA n'est pas portée par ce projet (Q-45) ;
--   - Revenus versés au client (PIN intérêts, REC remboursement d'échéance, PDV dividende, REB remboursement de bon) :
--     débit trésorerie (caisse, ou le compte général de la banque choisie), crédit 47310000 au tiers du client. Le
--     montant est le net versé ; l'IRCM et les commissions sur revenus attendent le module des opérations sur titres.
-- Les autres types saisissables reçoivent leur schéma à leur première utilisation : d'ici là, leur validation est
-- refusée (RGM-075).
--
-- Validation : un niveau, par le middle office, pour tous les autres mouvements saisissables (réponse de BEKO à Q-19).
USE Beko;
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @auteur NVARCHAR(128) = N'schemas_autres_mouvements_beko_20261130';

BEGIN TRANSACTION;

INSERT INTO compta.schema_comptable (code, libelle, id_type_operation, id_journal, date_debut, cree_par)
SELECT v.code, v.libelle, ty.id, j.id, '2026-01-01', @auteur
FROM (VALUES
  (N'SC_PCC', N'Commission de conservation prélevée (projet, à valider par la comptabilité)', N'PCC', N'OD'),
  (N'SC_PIN', N'Paiement d''intérêts au client (projet, à valider par la comptabilité)', N'PIN', N'CAI'),
  (N'SC_REC', N'Remboursement d''échéance au client (projet, à valider par la comptabilité)', N'REC', N'CAI'),
  (N'SC_PDV', N'Paiement de dividende au client (projet, à valider par la comptabilité)', N'PDV', N'CAI'),
  (N'SC_REB', N'Remboursement de bon au client (projet, à valider par la comptabilité)', N'REB', N'CAI')
) v (code, libelle, type_operation, journal)
JOIN referentiel.type_operation ty ON ty.code = v.type_operation
JOIN compta.journal j ON j.code = v.journal
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable s WHERE s.code = v.code);

INSERT INTO compta.schema_comptable_ligne (id_schema, ordre, id_compte_general, id_compte_general_non_resident, sens, composante,
                                           libelle, cree_par)
SELECT s.id, v.ordre, cg.id, nr.id, v.sens, v.composante, v.libelle, @auteur
FROM (VALUES
  (N'SC_PCC', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Droits de garde prélevés au client'),
  (N'SC_PCC', 2, N'70610030', N'70620030', N'CREDIT', N'COMMISSION', N'Droits de garde, marché financier'),
  (N'SC_PIN', 1, N'57110000', NULL, N'DEBIT', N'TRESORERIE', N'Intérêts reçus pour le client'),
  (N'SC_PIN', 2, N'47310000', NULL, N'CREDIT', N'PRINCIPAL', N'Intérêts versés au client'),
  (N'SC_REC', 1, N'57110000', NULL, N'DEBIT', N'TRESORERIE', N'Échéance reçue pour le client'),
  (N'SC_REC', 2, N'47310000', NULL, N'CREDIT', N'PRINCIPAL', N'Échéance versée au client'),
  (N'SC_PDV', 1, N'57110000', NULL, N'DEBIT', N'TRESORERIE', N'Dividende reçu pour le client'),
  (N'SC_PDV', 2, N'47310000', NULL, N'CREDIT', N'PRINCIPAL', N'Dividende versé au client'),
  (N'SC_REB', 1, N'57110000', NULL, N'DEBIT', N'TRESORERIE', N'Bon remboursé pour le client'),
  (N'SC_REB', 2, N'47310000', NULL, N'CREDIT', N'PRINCIPAL', N'Remboursement versé au client')
) v (schema_code, ordre, compte, compte_non_resident, sens, composante, libelle)
JOIN compta.schema_comptable s ON s.code = v.schema_code
JOIN compta.compte_general cg ON cg.numero = v.compte
LEFT JOIN compta.compte_general nr ON nr.numero = v.compte_non_resident
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable_ligne l WHERE l.id_schema = s.id AND l.ordre = v.ordre)
  AND (v.compte_non_resident IS NULL OR nr.id IS NOT NULL);

IF (SELECT COUNT(*) FROM compta.schema_comptable_ligne l JOIN compta.schema_comptable s ON s.id = l.id_schema
    WHERE s.code IN (N'SC_PCC', N'SC_PIN', N'SC_REC', N'SC_PDV', N'SC_REB')) <> 10
  THROW 51000, N'48_schemas_autres_mouvements_beko : un compte du projet de schéma manque au plan de comptes.', 1;

INSERT INTO securite.politique_validation (id_type_operation, montant_seuil, nombre_niveaux, id_profil_requis, date_debut, cree_par)
SELECT ty.id, 0, 1, p.id, '2026-01-01', @auteur
FROM referentiel.type_operation ty
JOIN securite.profil p ON p.code = N'MIDDLE_OFFICE'
WHERE ty.famille IN (N'FRAIS', N'REVENUS') AND ty.saisissable = 1 AND ty.code NOT LIKE N'%[_]EXT'
  AND NOT EXISTS (SELECT 1 FROM securite.politique_validation pv WHERE pv.id_type_operation = ty.id);

COMMIT;

SELECT N'Schémas comptables' AS objet, COUNT(*) AS nombre FROM compta.schema_comptable
UNION ALL SELECT N'Règles de validation des autres mouvements', COUNT(*)
FROM securite.politique_validation pv JOIN referentiel.type_operation ty ON ty.id = pv.id_type_operation
WHERE ty.famille IN (N'FRAIS', N'REVENUS');
