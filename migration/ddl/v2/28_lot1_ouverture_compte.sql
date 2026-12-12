-- Lot 1 — ouverture de compte (EXF-120 à EXF-124, RGM-020 à RGM-023) : la demande porte le compte proposé.
-- Le compte titres n'existe qu'à la validation (RGM-021, RGM-022) : jusque-là, ses caractéristiques, son profil
-- d'investissement, ses comptes bancaires et ses taux propres sont ceux de la demande. Les demandes reprises
-- d'Atlantis n'en portent aucun (etl/21_comptes.sql) : elles se complètent avant d'être envoyées.
-- Rejouable : chaque ajout est conditionné.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
IF COL_LENGTH('tenue.demande_ouverture_compte', 'mode_creation') IS NULL
  ALTER TABLE tenue.demande_ouverture_compte ADD
    mode_creation         NVARCHAR (16)  NULL, -- PP, PM ou EXISTANT (EXF-120) ; vide pour une demande reprise
    intitule              NVARCHAR (512) NULL,
    type_compte           NVARCHAR (64)  NULL,
    id_categorie_compte   BIGINT         NULL CONSTRAINT FK_demande_ouverture_categorie REFERENCES referentiel.categorie_compte (id),
    id_agence             BIGINT         NULL CONSTRAINT FK_demande_ouverture_agence REFERENCES referentiel.agence (id),
    id_groupe_client      BIGINT         NULL CONSTRAINT FK_demande_ouverture_groupe REFERENCES referentiel.groupe_client (id),
    mode_gestion          NVARCHAR (64)  NULL,
    id_gestionnaire       BIGINT         NULL CONSTRAINT FK_demande_ouverture_gestionnaire REFERENCES securite.utilisateur (id),
    id_apporteur_affaires BIGINT         NULL CONSTRAINT FK_demande_ouverture_apporteur REFERENCES referentiel.apporteur_affaires (id),
    compte_personnel      BIT            CONSTRAINT DF_demande_ouverture_personnel DEFAULT 0 NOT NULL,
    compte_sensible       BIT            CONSTRAINT DF_demande_ouverture_sensible DEFAULT 0 NOT NULL,
    numero_convention     NVARCHAR (50)  NULL,
    mode_envoi_avis       NVARCHAR (64)  NULL,
    langue_correspondance NVARCHAR (64)  NULL,
    -- Taux propres au compte, en pourcentage ; vides : barème du groupe, sinon standard (RGM-082).
    taux_courtage         DECIMAL (9, 6) NULL,
    taux_droit_garde      DECIMAL (9, 6) NULL,
    taux_gestion          DECIMAL (9, 6) NULL,
    -- Questionnaire du profil d'investissement et comptes bancaires du client, versés à la validation dans
    -- tenue.compte_profil_investissement et tenue.compte_bancaire_client.
    profil_investissement NVARCHAR (MAX) NULL,
    comptes_bancaires     NVARCHAR (MAX) NULL,
    envoye_le             DATETIME2 (3)  NULL,
    envoye_par            BIGINT         NULL CONSTRAINT FK_demande_ouverture_envoye_par REFERENCES securite.utilisateur (id),
    valide_le             DATETIME2 (3)  NULL,
    valide_par            BIGINT         NULL CONSTRAINT FK_demande_ouverture_valide_par REFERENCES securite.utilisateur (id);
GO
-- Origine des fonds du compte (liste ORIGINE_FONDS), versée dans tenue.compte_origine_fonds ; vide : celle du client.
IF COL_LENGTH('tenue.demande_ouverture_compte', 'origine_fonds') IS NULL
  ALTER TABLE tenue.demande_ouverture_compte ADD origine_fonds NVARCHAR (64) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_demande_ouverture_mode')
  ALTER TABLE tenue.demande_ouverture_compte
    ADD CONSTRAINT CK_demande_ouverture_mode CHECK (mode_creation IS NULL OR mode_creation IN (N'PP', N'PM', N'EXISTANT'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_demande_ouverture_json')
  ALTER TABLE tenue.demande_ouverture_compte
    ADD CONSTRAINT CK_demande_ouverture_json CHECK ((profil_investissement IS NULL OR ISJSON(profil_investissement) = 1)
                                                    AND (comptes_bancaires IS NULL OR ISJSON(comptes_bancaires) = 1));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_demande_ouverture_taux')
  ALTER TABLE tenue.demande_ouverture_compte
    ADD CONSTRAINT CK_demande_ouverture_taux CHECK ((taux_courtage IS NULL OR taux_courtage BETWEEN 0 AND 100)
                                                    AND (taux_droit_garde IS NULL OR taux_droit_garde BETWEEN 0 AND 100)
                                                    AND (taux_gestion IS NULL OR taux_gestion BETWEEN 0 AND 100));
GO
-- Avis de l'étude (EXF-124) : favorable, défavorable (rejet) ou ajournement.
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_demande_avis_avis')
  ALTER TABLE tenue.demande_ouverture_avis
    ADD CONSTRAINT CK_demande_avis_avis CHECK (avis IN (N'FAVORABLE', N'DEFAVORABLE', N'AJOURNE'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_demande_ouverture_statut')
  CREATE INDEX IX_demande_ouverture_statut ON tenue.demande_ouverture_compte(statut);
GO
