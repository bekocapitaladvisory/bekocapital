-- Autres mouvements sur compte espèces : schémas comptables des quinze types proposés au formulaire qui n'en avaient pas.
-- Ne lit pas Atlantis. Suppose 45_plan_comptable_beko et 48_schemas_autres_mouvements_beko passés.
--
-- Projet rédigé par l'équipe projet le 10 décembre 2026, à corriger par la comptabilité (Q-89). Le formulaire fournit un
-- seul montant : chaque schéma a deux lignes, le compte 47310000 au tiers du client et une contrepartie.
--   - Frais prélevés au client (sens débit) : débit 47310000, crédit du produit ; compte hors CEMAC pour un non-résident.
--     Frais de compte, de consultation et de gestion sous mandat : 70610010 / 70620010 (conseil) ; courtage SGI :
--     70610020 / 70620020 ; timbre : 44780000, taxe collectée pour l'État. Montant hors taxe : pas de TVA (Q-45).
--   - Sommes versées au client (sens crédit) : rétrocession de commission 63221000, commission SGI 63220000 (charges) ;
--     règlement d'AIB 44929000 (retenue à la source rendue) ; rompus d'attribution gratuite : trésorerie (caisse, ou le
--     compte général de la banque choisie), comme les revenus de 48.
-- Les types que la nouvelle application ne produit pas encore (titres, fonds, compte propre, règlements de séance)
-- recevront leur schéma avec leur module.
USE Beko;
GO

SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @auteur NVARCHAR(128) = N'schemas_frais_revenus_beko_20261210';

BEGIN TRANSACTION;

DECLARE @schemas TABLE (code NVARCHAR(64), libelle NVARCHAR(255), type_operation NVARCHAR(64), journal NVARCHAR(16));
INSERT INTO @schemas VALUES
  (N'SC_CLO', N'Frais de clôture de compte (projet, à valider par la comptabilité)', N'CLO', N'OD'),
  (N'SC_FTC', N'Frais de tenue de compte (projet, à valider par la comptabilité)', N'FTC', N'OD'),
  (N'SC_OVC', N'Frais d''ouverture de compte (projet, à valider par la comptabilité)', N'OVC', N'OD'),
  (N'SC_REL', N'Frais d''édition de relevé (projet, à valider par la comptabilité)', N'REL', N'OD'),
  (N'SC_SUS', N'Frais de suspension de compte (projet, à valider par la comptabilité)', N'SUS', N'OD'),
  (N'SC_MOB', N'Frais de consultation mobile (projet, à valider par la comptabilité)', N'MOB', N'OD'),
  (N'SC_WEB', N'Frais de consultation web (projet, à valider par la comptabilité)', N'WEB', N'OD'),
  (N'SC_FGM', N'Frais de gestion sous mandat (projet, à valider par la comptabilité)', N'FGM', N'OD'),
  (N'SC_COM_COURTAGE_SGI', N'Commission de courtage SGI (projet, à valider par la comptabilité)', N'COM_COURTAGE_SGI', N'OD'),
  (N'SC_TIM', N'Frais de timbre (projet, à valider par la comptabilité)', N'TIM', N'OD'),
  (N'SC_COM_RETRO', N'Rétrocession de commission au client (projet, à valider par la comptabilité)', N'COM_RETRO', N'OD'),
  (N'SC_CSG', N'Commission SGI versée au client (projet, à valider par la comptabilité)', N'CSG', N'OD'),
  (N'SC_AIB_01', N'Règlement d''AIB 1 % au client (projet, à valider par la comptabilité)', N'AIB_01', N'OD'),
  (N'SC_AIB_03', N'Règlement d''AIB 3 % au client (projet, à valider par la comptabilité)', N'AIB_03', N'OD'),
  (N'SC_AGT', N'Rompus d''attribution gratuite versés au client (projet, à valider par la comptabilité)', N'AGT', N'CAI');

DECLARE @lignes TABLE (schema_code NVARCHAR(64), ordre INT, compte NVARCHAR(32), compte_non_resident NVARCHAR(32),
                       sens NVARCHAR(8), composante NVARCHAR(32), libelle NVARCHAR(255));
INSERT INTO @lignes VALUES
  (N'SC_CLO', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Frais de clôture prélevés au client'),
  (N'SC_CLO', 2, N'70610010', N'70620010', N'CREDIT', N'COMMISSION', N'Frais de clôture de compte'),
  (N'SC_FTC', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Frais de tenue de compte prélevés au client'),
  (N'SC_FTC', 2, N'70610010', N'70620010', N'CREDIT', N'COMMISSION', N'Frais de tenue de compte'),
  (N'SC_OVC', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Frais d''ouverture prélevés au client'),
  (N'SC_OVC', 2, N'70610010', N'70620010', N'CREDIT', N'COMMISSION', N'Frais d''ouverture de compte'),
  (N'SC_REL', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Frais de relevé prélevés au client'),
  (N'SC_REL', 2, N'70610010', N'70620010', N'CREDIT', N'COMMISSION', N'Frais d''édition de relevé'),
  (N'SC_SUS', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Frais de suspension prélevés au client'),
  (N'SC_SUS', 2, N'70610010', N'70620010', N'CREDIT', N'COMMISSION', N'Frais de suspension de compte'),
  (N'SC_MOB', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Frais de consultation mobile prélevés au client'),
  (N'SC_MOB', 2, N'70610010', N'70620010', N'CREDIT', N'COMMISSION', N'Frais de consultation mobile'),
  (N'SC_WEB', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Frais de consultation web prélevés au client'),
  (N'SC_WEB', 2, N'70610010', N'70620010', N'CREDIT', N'COMMISSION', N'Frais de consultation web'),
  (N'SC_FGM', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Frais de gestion prélevés au client'),
  (N'SC_FGM', 2, N'70610010', N'70620010', N'CREDIT', N'COMMISSION', N'Frais de gestion sous mandat'),
  (N'SC_COM_COURTAGE_SGI', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Courtage prélevé au client'),
  (N'SC_COM_COURTAGE_SGI', 2, N'70610020', N'70620020', N'CREDIT', N'COMMISSION', N'Commission de courtage SGI'),
  (N'SC_TIM', 1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Timbre prélevé au client'),
  (N'SC_TIM', 2, N'44780000', NULL, N'CREDIT', N'COMMISSION', N'Droit de timbre à reverser'),
  (N'SC_COM_RETRO', 1, N'63221000', NULL, N'DEBIT', N'COMMISSION', N'Commission rétrocédée'),
  (N'SC_COM_RETRO', 2, N'47310000', NULL, N'CREDIT', N'PRINCIPAL', N'Rétrocession versée au client'),
  (N'SC_CSG', 1, N'63220000', NULL, N'DEBIT', N'COMMISSION', N'Commission SGI'),
  (N'SC_CSG', 2, N'47310000', NULL, N'CREDIT', N'PRINCIPAL', N'Commission SGI versée au client'),
  (N'SC_AIB_01', 1, N'44929000', NULL, N'DEBIT', N'COMMISSION', N'AIB 1 % rendu'),
  (N'SC_AIB_01', 2, N'47310000', NULL, N'CREDIT', N'PRINCIPAL', N'AIB 1 % versé au client'),
  (N'SC_AIB_03', 1, N'44929000', NULL, N'DEBIT', N'COMMISSION', N'AIB 3 % rendu'),
  (N'SC_AIB_03', 2, N'47310000', NULL, N'CREDIT', N'PRINCIPAL', N'AIB 3 % versé au client'),
  (N'SC_AGT', 1, N'57110000', NULL, N'DEBIT', N'TRESORERIE', N'Rompus reçus pour le client'),
  (N'SC_AGT', 2, N'47310000', NULL, N'CREDIT', N'PRINCIPAL', N'Rompus versés au client');

INSERT INTO compta.schema_comptable (code, libelle, id_type_operation, id_journal, date_debut, cree_par)
SELECT v.code, v.libelle, ty.id, j.id, '2026-01-01', @auteur
FROM @schemas v
JOIN referentiel.type_operation ty ON ty.code = v.type_operation
JOIN compta.journal j ON j.code = v.journal
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable s WHERE s.code = v.code)
  AND NOT EXISTS (SELECT 1 FROM compta.schema_comptable s WHERE s.id_type_operation = ty.id);

INSERT INTO compta.schema_comptable_ligne (id_schema, ordre, id_compte_general, id_compte_general_non_resident, sens, composante,
                                           libelle, cree_par)
SELECT s.id, v.ordre, cg.id, nr.id, v.sens, v.composante, v.libelle, @auteur
FROM @lignes v
JOIN compta.schema_comptable s ON s.code = v.schema_code
JOIN compta.compte_general cg ON cg.numero = v.compte AND cg.type_compte = N'DETAIL'
LEFT JOIN compta.compte_general nr ON nr.numero = v.compte_non_resident AND nr.type_compte = N'DETAIL'
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable_ligne l WHERE l.id_schema = s.id AND l.ordre = v.ordre)
  AND (v.compte_non_resident IS NULL OR nr.id IS NOT NULL);

IF (SELECT COUNT(*) FROM compta.schema_comptable_ligne l JOIN compta.schema_comptable s ON s.id = l.id_schema
    WHERE s.code IN (SELECT code FROM @schemas)) <> (SELECT COUNT(*) FROM @lignes)
  THROW 51000, N'74_schemas_frais_revenus_beko : un compte du projet de schéma manque au plan de comptes.', 1;

COMMIT;

SELECT N'Types proposés à la saisie sans schéma' AS objet, COUNT(*) AS nombre
FROM compta.v_type_operation_sans_schema v JOIN referentiel.type_operation ty ON ty.id = v.id_type_operation
WHERE ty.famille IN (N'FRAIS', N'REVENUS') AND ty.saisissable = 1 AND ty.code NOT LIKE N'%[_]EXT';
