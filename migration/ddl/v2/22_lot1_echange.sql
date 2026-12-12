-- Lot 1 — echange : formats de fichiers et imports (MODELE_DONNEES_V2.md §5.16)
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
CREATE TABLE echange.format_fichier (
  id          BIGINT          IDENTITY (1, 1) NOT NULL,
  code        NVARCHAR (64)   NOT NULL,
  type_flux   NVARCHAR (64)   NOT NULL, -- cours, mouvements bancaires, exécutions, remboursements…
  sens        NVARCHAR (8)    NOT NULL,
  description NVARCHAR (1000) NULL,
  version     NVARCHAR (32)   NULL,
  modele      NVARCHAR (MAX)  NULL, -- description des colonnes du fichier
  cree_le     DATETIME2 (3)   CONSTRAINT DF_format_fichier_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par    NVARCHAR (128)  NULL,
  modifie_le  DATETIME2 (3)   NULL,
  modifie_par NVARCHAR (128)  NULL,
  CONSTRAINT PK_format_fichier PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_format_fichier_code UNIQUE (code),
  CONSTRAINT CK_format_fichier_sens CHECK (sens IN (N'IMPORT', N'EXPORT'))
);


GO
-- empreinte : condensat du fichier, pour détecter un fichier déjà importé (EXI-012).
CREATE TABLE echange.lot_import (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  reference             NVARCHAR (64)  NOT NULL,
  id_format_fichier     BIGINT         NOT NULL,
  id_seance             BIGINT         NOT NULL,
  nom_fichier           NVARCHAR (255) NULL,
  empreinte             NVARCHAR (128) NULL,
  lignes_acceptees      INT            CONSTRAINT DF_lot_import_acceptees DEFAULT 0 NOT NULL,
  lignes_rejetees       INT            CONSTRAINT DF_lot_import_rejetees DEFAULT 0 NOT NULL,
  statut                NVARCHAR (32)  NOT NULL,
  importe_par           BIGINT         NULL,
  valide_par            BIGINT         NULL,
  valide_le             DATETIME2 (3)  NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- MouvementImporte, CourImporte
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_lot_import_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_lot_import PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_lot_import_reference UNIQUE (reference),
  CONSTRAINT FK_lot_import_format FOREIGN KEY (id_format_fichier) REFERENCES echange.format_fichier (id),
  CONSTRAINT FK_lot_import_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_lot_import_importe_par FOREIGN KEY (importe_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_lot_import_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id)
);


GO
-- type_entite + id_entite : l'objet créé à partir de la ligne (opération, cours, exécution…).
CREATE TABLE echange.lot_import_ligne (
  id                    BIGINT          IDENTITY (1, 1) NOT NULL,
  id_lot_import         BIGINT          NOT NULL,
  numero_ligne          INT             NOT NULL,
  contenu               NVARCHAR (MAX)  NULL,
  statut                NVARCHAR (32)   NOT NULL,
  motif_rejet           NVARCHAR (1000) NULL,
  type_entite           NVARCHAR (64)   NULL,
  id_entite             BIGINT          NULL,
  legacy_table_atlantis NVARCHAR (64)   NULL,
  legacy_id_atlantis    BIGINT          NULL,
  cree_le               DATETIME2 (3)   CONSTRAINT DF_lot_import_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  modifie_le            DATETIME2 (3)   NULL,
  CONSTRAINT PK_lot_import_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_lot_import_ligne UNIQUE (id_lot_import, numero_ligne),
  CONSTRAINT FK_lot_import_ligne_lot FOREIGN KEY (id_lot_import) REFERENCES echange.lot_import (id)
);


GO
CREATE INDEX IX_lot_import_empreinte
  ON echange.lot_import(id_format_fichier, empreinte);

CREATE INDEX IX_lot_import_seance
  ON echange.lot_import(id_seance);