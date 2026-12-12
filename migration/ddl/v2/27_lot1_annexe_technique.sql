-- Lot 1 — annexe technique BEKO (alertes ALR, flux FLX, modes DET), 25 novembre 2026.
USE Beko;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- Modes de détention administrables (DET-010) ; code dépositaire à compléter (DET-011, QO-06).
CREATE TABLE referentiel.mode_detention (
  code NVARCHAR(32) NOT NULL,
  libelle NVARCHAR(255) NOT NULL,
  conserve_par_societe BIT NOT NULL,
  registre_tenu_par NVARCHAR(255) NULL,
  droits_de_garde BIT NOT NULL CONSTRAINT DF_mode_detention_droits DEFAULT 0,
  code_depositaire NVARCHAR(32) NULL,
  actif BIT NOT NULL CONSTRAINT DF_mode_detention_actif DEFAULT 1,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_mode_detention_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_mode_detention PRIMARY KEY CLUSTERED (code)
);
GO

-- Catalogue des déclencheurs d'alerte (EXD-051, ALR-001 à ALR-144).
CREATE TABLE referentiel.alerte_regle (
  id BIGINT IDENTITY(1,1) NOT NULL,
  code NVARCHAR(16) NOT NULL,
  libelle NVARCHAR(255) NOT NULL,
  famille NVARCHAR(64) NOT NULL,
  nature NVARCHAR(32) NOT NULL,
  condition_texte NVARCHAR(MAX) NULL,
  criticite NVARCHAR(32) NOT NULL,
  effet NVARCHAR(128) NULL,
  bloquant BIT NOT NULL CONSTRAINT DF_alerte_regle_bloquant DEFAULT 0,
  version INT NOT NULL CONSTRAINT DF_alerte_regle_version DEFAULT 1,
  date_debut DATE NOT NULL,
  date_fin DATE NULL,
  actif BIT NOT NULL CONSTRAINT DF_alerte_regle_actif DEFAULT 1,
  parametres NVARCHAR(MAX) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_alerte_regle_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_alerte_regle PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_alerte_regle UNIQUE (code, version),
  CONSTRAINT CK_alerte_regle_nature CHECK (nature IN (
    N'CONTROLE_BLOQUANT', N'CONTROLE_DEROGEABLE', N'SURVEILLANCE', N'ECHEANCE')),
  CONSTRAINT CK_alerte_regle_criticite CHECK (criticite IN (
    N'BLOQUANTE', N'CRITIQUE', N'MAJEURE', N'INFORMATION')),
  CONSTRAINT CK_alerte_regle_dates CHECK (date_fin IS NULL OR date_fin >= date_debut),
  CONSTRAINT CK_alerte_regle_parametres CHECK (parametres IS NULL OR ISJSON(parametres) = 1)
);
GO
CREATE INDEX IX_alerte_regle_famille ON referentiel.alerte_regle (famille, actif, date_debut);
GO

CREATE TABLE referentiel.alerte_regle_destinataire (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_alerte_regle BIGINT NOT NULL,
  code_profil NVARCHAR(32) NOT NULL,
  escalade BIT NOT NULL CONSTRAINT DF_alerte_regle_dest_escalade DEFAULT 0,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_alerte_regle_dest_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  CONSTRAINT PK_alerte_regle_destinataire PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_alerte_regle_destinataire UNIQUE (id_alerte_regle, code_profil),
  CONSTRAINT FK_alerte_regle_dest_regle FOREIGN KEY (id_alerte_regle) REFERENCES referentiel.alerte_regle (id),
  CONSTRAINT FK_alerte_regle_dest_profil FOREIGN KEY (code_profil) REFERENCES securite.profil (code)
);
GO

-- Référentiel des flux (EXI-050) ; le gabarit détaillé reste dans format_fichier.
CREATE TABLE echange.flux_referentiel (
  id BIGINT IDENTITY(1,1) NOT NULL,
  code NVARCHAR(16) NOT NULL,
  libelle NVARCHAR(255) NOT NULL,
  interlocuteur NVARCHAR(128) NULL,
  sens NVARCHAR(8) NOT NULL,
  frequence NVARCHAR(64) NULL,
  priorite NVARCHAR(4) NULL,
  ref_cahier NVARCHAR(32) NULL,
  id_format_fichier BIGINT NULL,
  obligatoire BIT NOT NULL CONSTRAINT DF_flux_referentiel_obligatoire DEFAULT 0,
  actif BIT NOT NULL CONSTRAINT DF_flux_referentiel_actif DEFAULT 1,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_flux_referentiel_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_flux_referentiel PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_flux_referentiel_code UNIQUE (code),
  CONSTRAINT FK_flux_referentiel_format FOREIGN KEY (id_format_fichier) REFERENCES echange.format_fichier (id),
  CONSTRAINT CK_flux_referentiel_sens CHECK (sens IN (N'IMPORT', N'EXPORT')),
  CONSTRAINT CK_flux_referentiel_priorite CHECK (priorite IS NULL OR priorite IN (N'P1', N'P2', N'P3'))
);
GO

-- Niveau de ségrégation par compte (DET-006) ; distinct du mode de détention sur la position.
IF COL_LENGTH('tenue.compte_titre', 'niveau_segregation') IS NULL
  ALTER TABLE tenue.compte_titre ADD niveau_segregation NVARCHAR(16) NULL;
GO

-- Rattachement facultatif des champs mode_detention au référentiel (ARB-04 tranché par l'annexe).
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_compte_titre_mode_detention')
  ALTER TABLE tenue.compte_titre WITH NOCHECK
    ADD CONSTRAINT FK_compte_titre_mode_detention FOREIGN KEY (mode_detention) REFERENCES referentiel.mode_detention (code);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_mouvement_titre_mode_detention')
  ALTER TABLE tenue.mouvement_titre WITH NOCHECK
    ADD CONSTRAINT FK_mouvement_titre_mode_detention FOREIGN KEY (mode_detention) REFERENCES referentiel.mode_detention (code);
GO