-- Pièces du dossier d'une alerte LAB-FT et déclarations de soupçon à l'ANIF (vague F, EXF-240, EXF-242 ; Q-90, Q-94).
-- Une pièce versée au dossier d'une alerte (type_entite ALERTE_LABFT) ou à une déclaration de soupçon
-- (type_entite DECLARATION_SOUPCON) ne se lit que par la conformité : ces types ne sont pas servis par les routes
-- génériques des documents, pour que personne d'autre n'apprenne qu'un client est suspect.
-- Rejouable (contrainte remplacée seulement si elle ignore DECLARATION_SOUPCON).
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
IF EXISTS (SELECT 1
           FROM   sys.check_constraints
           WHERE  name = N'CK_document_type_entite'
                  AND definition NOT LIKE N'%N''DECLARATION_SOUPCON''%')
  ALTER TABLE referentiel.document DROP CONSTRAINT CK_document_type_entite;


GO
IF NOT EXISTS (SELECT 1
               FROM   sys.check_constraints
               WHERE  name = N'CK_document_type_entite')
  ALTER TABLE referentiel.document
    ADD CONSTRAINT CK_document_type_entite CHECK (type_entite IN (N'TIERS', N'CLIENT', N'COMPTE_TITRE', N'DEMANDE_OUVERTURE',
                                                                  N'OPERATION', N'VIREMENT_INTERNE', N'SUCCESSION', N'ETAT',
                                                                  N'EXPORT_COMPTABLE', N'ALERTE_LABFT', N'DECLARATION_SOUPCON'));


GO
-- Au plus une déclaration en cours (brouillon ou transmise) par alerte.
IF NOT EXISTS (SELECT 1
               FROM   sys.indexes
               WHERE  name = N'UX_declaration_soupcon_alerte'
                      AND object_id = OBJECT_ID(N'conformite.declaration_soupcon'))
  CREATE UNIQUE INDEX UX_declaration_soupcon_alerte
    ON conformite.declaration_soupcon (id_alerte)
    WHERE id_alerte IS NOT NULL AND statut <> N'ANNULEE';


GO
IF NOT EXISTS (SELECT 1
               FROM   sys.indexes
               WHERE  name = N'IX_declaration_soupcon_client'
                      AND object_id = OBJECT_ID(N'conformite.declaration_soupcon'))
  CREATE INDEX IX_declaration_soupcon_client
    ON conformite.declaration_soupcon (id_client, statut);


GO
