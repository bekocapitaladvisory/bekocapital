-- Lot 1 — conformite et valorisation : revues KYC, simulations (MODELE_DONNEES_V2.md §5.11 et §5.12)
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
CREATE TABLE conformite.revue_kyc (
  id              BIGINT         IDENTITY (1, 1) NOT NULL,
  id_client       BIGINT         NOT NULL,
  date_revue      DATE           NOT NULL,
  resultat        NVARCHAR (32)  NOT NULL,
  prochaine_revue DATE           NULL,
  revu_par        BIGINT         NULL,
  commentaire     NVARCHAR (MAX) NULL,
  cree_le         DATETIME2 (3)  CONSTRAINT DF_revue_kyc_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par        NVARCHAR (128) NULL,
  modifie_le      DATETIME2 (3)  NULL,
  modifie_par     NVARCHAR (128) NULL,
  CONSTRAINT PK_revue_kyc PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_revue_kyc_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_revue_kyc_revu_par FOREIGN KEY (revu_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_revue_kyc_prochaine CHECK (prochaine_revue IS NULL
                                           OR prochaine_revue >= date_revue)
);


GO
-- parametres et resultats : JSON. id_souscription_ligne : la souscription issue de la simulation ;
-- sa clé étrangère est ajoutée avec marche.souscription_ligne (lot 2).
CREATE TABLE valorisation.simulation (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  numero                NVARCHAR (64)  NOT NULL,
  type_simulation       NVARCHAR (64)  NOT NULL,
  id_titre              BIGINT         NULL,
  id_compte_titre       BIGINT         NULL,
  date_operation        DATE           NOT NULL,
  date_valeur           DATE           NULL,
  parametres            NVARCHAR (MAX) NULL,
  resultats             NVARCHAR (MAX) NULL,
  statut                NVARCHAR (32)  NOT NULL,
  id_souscription_ligne BIGINT         NULL,
  legacy_id_atlantis    BIGINT         NULL, -- SouscriptionSimulation
  cree_le               DATETIME2 (3)  CONSTRAINT DF_simulation_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_simulation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_simulation_numero UNIQUE (numero),
  CONSTRAINT FK_simulation_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_simulation_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT CK_simulation_parametres CHECK (parametres IS NULL
                                             OR ISJSON(parametres) = 1),
  CONSTRAINT CK_simulation_resultats CHECK (resultats IS NULL
                                            OR ISJSON(resultats) = 1)
);


GO
CREATE INDEX IX_revue_kyc_client
  ON conformite.revue_kyc(id_client, date_revue);

CREATE INDEX IX_simulation_compte_titre
  ON valorisation.simulation(id_compte_titre);