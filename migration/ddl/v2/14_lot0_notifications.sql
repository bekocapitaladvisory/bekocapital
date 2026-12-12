-- Lot 0 — notifications internes (EXF-310, Q-18) : la cloche de l'en-tête et ses fenêtres surgissantes.
-- Une notification « à traiter » (opération à valider, demande à étudier) se clôt pour tous ses destinataires dès que
-- quelqu'un traite l'objet ; une « alerte » porte le code de la règle ALR qui l'a levée (referentiel.alerte_regle).
-- Rejouable : chaque ajout est conditionné.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
IF COL_LENGTH('securite.notification', 'nature') IS NULL
  ALTER TABLE securite.notification ADD
    nature      NVARCHAR (32) CONSTRAINT DF_notification_nature DEFAULT N'INFORMATION' NOT NULL,
    criticite   NVARCHAR (32) NULL,
    code_alerte NVARCHAR (16) NULL,
    lue_le      DATETIME2 (3) NULL,
    traitee_le  DATETIME2 (3) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_notification_nature')
  ALTER TABLE securite.notification
    ADD CONSTRAINT CK_notification_nature CHECK (nature IN (N'A_TRAITER', N'INFORMATION', N'ALERTE'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_notification_criticite')
  ALTER TABLE securite.notification
    ADD CONSTRAINT CK_notification_criticite CHECK (criticite IS NULL OR criticite IN (N'BLOQUANTE', N'CRITIQUE', N'MAJEURE', N'INFORMATION'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_notification_alerte')
  ALTER TABLE securite.notification
    ADD CONSTRAINT CK_notification_alerte CHECK (nature <> N'ALERTE' OR code_alerte IS NOT NULL);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_notification_boite')
  CREATE INDEX IX_notification_boite ON securite.notification(id_utilisateur, cree_le DESC) INCLUDE (lue, traitee_le, nature);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_notification_entite')
  CREATE INDEX IX_notification_entite ON securite.notification(type_entite, id_entite) WHERE traitee_le IS NULL;
GO
