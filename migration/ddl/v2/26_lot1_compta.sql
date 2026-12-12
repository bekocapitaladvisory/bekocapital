-- Tables comptables créées avec le lot 1 (MODELE_DONNEES_V2.md §5.10 et §9, D4).
-- Le modèle les range au lot 5 ; elles sont créées ici parce que RGM-075 demande qu'une opération validée
-- produise son écriture dans la même transaction. Le reste de la comptabilité (exports, rapprochement
-- avec le logiciel comptable) reste au lot 5.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
CREATE TABLE compta.compte_general (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  numero                NVARCHAR (32)  NOT NULL,
  abrege                NVARCHAR (64)  NULL,
  libelle               NVARCHAR (255) NOT NULL,
  id_compte_rattache    BIGINT         NULL,
  nature_compte         NVARCHAR (64)  NULL,
  type_compte           NVARCHAR (8)   CONSTRAINT DF_compte_general_type DEFAULT N'DETAIL' NOT NULL,
  classe                NVARCHAR (8)   NULL,
  actif                 BIT            CONSTRAINT DF_compte_general_actif DEFAULT 1 NOT NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- ComptaPlanComptable ou ComptaCompteGeneral
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_compte_general_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_compte_general PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_compte_general_numero UNIQUE (numero),
  CONSTRAINT FK_compte_general_rattache FOREIGN KEY (id_compte_rattache) REFERENCES compta.compte_general (id),
  CONSTRAINT CK_compte_general_type CHECK (type_compte IN (N'TOTAL', N'DETAIL'))
);


GO
CREATE TABLE compta.journal (
  id                             BIGINT         IDENTITY (1, 1) NOT NULL,
  code                           NVARCHAR (32)  NOT NULL,
  libelle                        NVARCHAR (255) NOT NULL,
  type_journal                   NVARCHAR (64)  NULL,
  id_compte_general_contrepartie BIGINT         NULL,
  legacy_id_atlantis             BIGINT         NULL,
  cree_le                        DATETIME2 (3)  CONSTRAINT DF_journal_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                       NVARCHAR (128) NULL,
  modifie_le                     DATETIME2 (3)  NULL,
  modifie_par                    NVARCHAR (128) NULL,
  CONSTRAINT PK_journal PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_journal_code UNIQUE (code),
  CONSTRAINT FK_journal_contrepartie FOREIGN KEY (id_compte_general_contrepartie) REFERENCES compta.compte_general (id)
);


GO
CREATE TABLE compta.periode_comptable (
  id          BIGINT         IDENTITY (1, 1) NOT NULL,
  exercice    SMALLINT       NOT NULL,
  periode     TINYINT        NOT NULL,
  date_debut  DATE           NOT NULL,
  date_fin    DATE           NOT NULL,
  statut      NVARCHAR (32)  NOT NULL,
  cree_le     DATETIME2 (3)  CONSTRAINT DF_periode_comptable_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par    NVARCHAR (128) NULL,
  modifie_le  DATETIME2 (3)  NULL,
  modifie_par NVARCHAR (128) NULL,
  CONSTRAINT PK_periode_comptable PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_periode_comptable UNIQUE (exercice, periode),
  CONSTRAINT CK_periode_comptable_dates CHECK (date_fin >= date_debut)
);


GO
CREATE TABLE compta.schema_comptable (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (32)  NOT NULL,
  libelle            NVARCHAR (255) NOT NULL,
  id_type_operation  BIGINT         NOT NULL,
  id_journal         BIGINT         NOT NULL,
  date_debut         DATE           NOT NULL,
  date_fin           DATE           NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_schema_comptable_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_schema_comptable PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_schema_comptable UNIQUE (code, date_debut),
  CONSTRAINT FK_schema_comptable_type_operation FOREIGN KEY (id_type_operation) REFERENCES referentiel.type_operation (id),
  CONSTRAINT FK_schema_comptable_journal FOREIGN KEY (id_journal) REFERENCES compta.journal (id),
  CONSTRAINT CK_schema_comptable_dates CHECK (date_fin IS NULL
                                              OR date_fin >= date_debut)
);


GO
-- composante : la part de l'opération portée par la ligne (principal, intérêts, une nature de frais).
-- id_compte_general_non_resident : compte utilisé à la place quand le client est non résident.
CREATE TABLE compta.schema_comptable_ligne (
  id                             BIGINT         IDENTITY (1, 1) NOT NULL,
  id_schema                      BIGINT         NOT NULL,
  ordre                          SMALLINT       NOT NULL,
  id_compte_general              BIGINT         NOT NULL,
  id_compte_general_non_resident BIGINT         NULL,
  sens                           NVARCHAR (8)   NOT NULL,
  composante                     NVARCHAR (32)  NOT NULL,
  libelle                        NVARCHAR (255) NULL,
  legacy_id_atlantis             BIGINT         NULL,
  cree_le                        DATETIME2 (3)  CONSTRAINT DF_schema_comptable_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                       NVARCHAR (128) NULL,
  modifie_le                     DATETIME2 (3)  NULL,
  modifie_par                    NVARCHAR (128) NULL,
  CONSTRAINT PK_schema_comptable_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_schema_comptable_ligne UNIQUE (id_schema, ordre),
  CONSTRAINT FK_schema_ligne_schema FOREIGN KEY (id_schema) REFERENCES compta.schema_comptable (id),
  CONSTRAINT FK_schema_ligne_compte FOREIGN KEY (id_compte_general) REFERENCES compta.compte_general (id),
  CONSTRAINT FK_schema_ligne_compte_non_resident FOREIGN KEY (id_compte_general_non_resident) REFERENCES compta.compte_general (id),
  CONSTRAINT CK_schema_comptable_ligne_sens CHECK (sens IN (N'DEBIT', N'CREDIT'))
);


GO
-- id_export_ecriture : clé étrangère ajoutée avec compta.export_ecriture (lot 5).
-- origine : OPERATION (pièce produite par une opération validée, RGM-075) ou MANUELLE (pièce saisie par la
--   comptabilité, sans opération : réponse de BEKO à Q-15). Les règles de la pièce manuelle (brouillon, validation
--   par un second utilisateur, équilibre) sont posées avec le lot 5 (60_lot5_conformite_finance.sql).
-- id_ecriture_contrepassee : pièce que celle-ci contre-passe ; une pièce validée ne se corrige pas autrement.
CREATE TABLE compta.ecriture_entete (
  id                       BIGINT         IDENTITY (1, 1) NOT NULL,
  numero                   NVARCHAR (64)  NOT NULL,
  origine                  NVARCHAR (16)  CONSTRAINT DF_ecriture_entete_origine DEFAULT N'OPERATION' NOT NULL,
  id_operation             BIGINT         NULL,
  id_journal               BIGINT         NOT NULL,
  id_periode_comptable     BIGINT         NOT NULL,
  date_ecriture            DATE           NOT NULL,
  numero_piece             NVARCHAR (64)  NULL,
  reference                NVARCHAR (64)  NULL,
  libelle                  NVARCHAR (255) NULL,
  statut                   NVARCHAR (32)  NOT NULL,
  saisi_par                BIGINT         NULL,
  valide_par               BIGINT         NULL,
  valide_le                DATETIME2 (3)  NULL,
  id_ecriture_contrepassee BIGINT         NULL,
  id_export_ecriture       BIGINT         NULL,
  legacy_id_atlantis       BIGINT         NULL,
  cree_le                  DATETIME2 (3)  CONSTRAINT DF_ecriture_entete_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                 NVARCHAR (128) NULL,
  modifie_le               DATETIME2 (3)  NULL,
  modifie_par              NVARCHAR (128) NULL,
  CONSTRAINT PK_ecriture_entete PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_ecriture_entete_numero UNIQUE (numero),
  CONSTRAINT FK_ecriture_entete_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_ecriture_entete_journal FOREIGN KEY (id_journal) REFERENCES compta.journal (id),
  CONSTRAINT FK_ecriture_entete_periode FOREIGN KEY (id_periode_comptable) REFERENCES compta.periode_comptable (id),
  CONSTRAINT FK_ecriture_entete_saisi_par FOREIGN KEY (saisi_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_ecriture_entete_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_ecriture_entete_contrepassee FOREIGN KEY (id_ecriture_contrepassee) REFERENCES compta.ecriture_entete (id),
  CONSTRAINT CK_ecriture_entete_origine CHECK ((origine = N'OPERATION'
                                                AND id_operation IS NOT NULL)
                                               OR (origine = N'MANUELLE'
                                                   AND id_operation IS NULL
                                                   AND saisi_par IS NOT NULL
                                                   AND libelle IS NOT NULL)),
  CONSTRAINT CK_ecriture_entete_contrepassee CHECK (id_ecriture_contrepassee IS NULL
                                                    OR id_ecriture_contrepassee <> id)
);


GO
CREATE TABLE compta.ecriture_ligne (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_ecriture_entete BIGINT          NOT NULL,
  id_compte_general  BIGINT          NOT NULL,
  id_tiers           BIGINT          NULL,
  debit              DECIMAL (18, 4) CONSTRAINT DF_ecriture_ligne_debit DEFAULT 0 NOT NULL,
  credit             DECIMAL (18, 4) CONSTRAINT DF_ecriture_ligne_credit DEFAULT 0 NOT NULL,
  libelle            NVARCHAR (255)  NULL,
  legacy_id_atlantis BIGINT          NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_ecriture_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_ecriture_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_ecriture_ligne_entete FOREIGN KEY (id_ecriture_entete) REFERENCES compta.ecriture_entete (id),
  CONSTRAINT FK_ecriture_ligne_compte FOREIGN KEY (id_compte_general) REFERENCES compta.compte_general (id),
  CONSTRAINT FK_ecriture_ligne_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id),
  CONSTRAINT CK_ecriture_ligne_montants CHECK (debit >= 0
                                               AND credit >= 0
                                               AND (debit = 0
                                                    OR credit = 0))
);


GO
-- Clé étrangère vers compta.compte_general d'une table créée avant lui.
ALTER TABLE referentiel.compte_bancaire_etablissement
  ADD CONSTRAINT FK_compte_bancaire_etab_compte_general FOREIGN KEY (id_compte_general) REFERENCES compta.compte_general (id);


GO
CREATE INDEX IX_schema_comptable_type_operation
  ON compta.schema_comptable(id_type_operation, date_debut);

CREATE INDEX IX_ecriture_entete_operation
  ON compta.ecriture_entete(id_operation);

CREATE INDEX IX_ecriture_entete_periode
  ON compta.ecriture_entete(id_periode_comptable, id_journal);

CREATE INDEX IX_ecriture_ligne_entete
  ON compta.ecriture_ligne(id_ecriture_entete);

CREATE INDEX IX_ecriture_ligne_compte
  ON compta.ecriture_ligne(id_compte_general);