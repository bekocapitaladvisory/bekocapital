-- Lot 0 — referentiel : types d'opération, commissions, barèmes, fiscalité, formules (MODELE_DONNEES_V2.md §5.4)
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
-- sens_especes et impact_titres : vide = aucun effet ; VARIABLE = le sens dépend de l'opération
-- (contre-passation, régularisation de reprise).
CREATE TABLE referentiel.type_operation (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  code                  NVARCHAR (32)  NOT NULL,
  libelle               NVARCHAR (255) NOT NULL,
  famille               NVARCHAR (64)  NULL,
  sens_especes          NVARCHAR (8)   NULL,
  impact_titres         NVARCHAR (8)   NULL,
  genere_ecriture       BIT            CONSTRAINT DF_type_operation_ecriture DEFAULT 1 NOT NULL,
  virement_bancaire     BIT            CONSTRAINT DF_type_operation_virement DEFAULT 0 NOT NULL,
  code_import           NVARCHAR (32)  NULL,
  saisissable           BIT            CONSTRAINT DF_type_operation_saisissable DEFAULT 1 NOT NULL,
  actif                 BIT            CONSTRAINT DF_type_operation_actif DEFAULT 1 NOT NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- TypeMouvement
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_type_operation_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_type_operation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_type_operation_code UNIQUE (code),
  CONSTRAINT CK_type_operation_sens_especes CHECK (sens_especes IN (N'DEBIT', N'CREDIT', N'VARIABLE')),
  CONSTRAINT CK_type_operation_impact_titres CHECK (impact_titres IN (N'DEBIT', N'CREDIT', N'VARIABLE'))
);


GO
CREATE TABLE referentiel.type_commission (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (64)  NOT NULL, -- 64 : certains codes Atlantis dépassent 32 caractères
  libelle            NVARCHAR (255) NOT NULL,
  mode_calcul        NVARCHAR (16)  NOT NULL,
  type_facturation   NVARCHAR (64)  NULL,
  nature_frais       NVARCHAR (32)  NULL,
  actif              BIT            CONSTRAINT DF_type_commission_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_type_commission_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_type_commission PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_type_commission_code UNIQUE (code),
  CONSTRAINT CK_type_commission_mode_calcul CHECK (mode_calcul IN (N'TAUX', N'FRAIS', N'TAUX_OU_FRAIS'))
);


GO
-- Barème à trois niveaux (RGM-080) : le niveau COMPTE prime sur GROUPE, qui prime sur STANDARD.
-- Une ligne de groupe ou de compte à zéro exonère ce groupe ou ce compte du frais.
-- taux : en pourcentage (0,10 = 0,10 %). frais : montant forfaitaire.
-- Tranche : montant_min inclus, montant_max exclu ; les deux vides = toute assiette ; montant_max vide = pas de plafond.
-- periodicite : A_L_EXECUTION (prélevé avec l'opération) ou fréquence de prélèvement d'un frais assis sur le portefeuille.
-- id_compte_titre : clé étrangère ajoutée dans 23_lot1_tenue_comptes.sql.
CREATE TABLE referentiel.bareme_frais (
  id                    BIGINT          IDENTITY (1, 1) NOT NULL,
  niveau                NVARCHAR (16)   NOT NULL,
  id_groupe_client      BIGINT          NULL,
  id_compte_titre       BIGINT          NULL,
  id_type_commission    BIGINT          NOT NULL,
  montant_min           DECIMAL (18, 4) NULL,
  montant_max           DECIMAL (18, 4) NULL,
  taux                  DECIMAL (12, 6) NULL,
  frais                 DECIMAL (18, 4) NULL,
  frais_min             DECIMAL (18, 4) NULL,
  frais_max             DECIMAL (18, 4) NULL,
  periodicite           NVARCHAR (32)   NULL,
  date_debut            DATE            NOT NULL,
  date_fin              DATE            NULL,
  statut                NVARCHAR (32)   CONSTRAINT DF_bareme_frais_statut DEFAULT N'ACTIF' NOT NULL,
  legacy_table_atlantis NVARCHAR (64)   NULL, -- ParametreCommission, ParametreCommissionGroupe, ParametreFrais, BaremeTarifaire
  legacy_id_atlantis    BIGINT          NULL,
  cree_le               DATETIME2 (3)   CONSTRAINT DF_bareme_frais_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128)  NULL,
  modifie_le            DATETIME2 (3)   NULL,
  modifie_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_bareme_frais PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_bareme_frais_groupe FOREIGN KEY (id_groupe_client) REFERENCES referentiel.groupe_client (id),
  CONSTRAINT FK_bareme_frais_type_commission FOREIGN KEY (id_type_commission) REFERENCES referentiel.type_commission (id),
  CONSTRAINT CK_bareme_frais_niveau CHECK ((niveau = N'STANDARD'
                                            AND id_groupe_client IS NULL
                                            AND id_compte_titre IS NULL)
                                           OR (niveau = N'GROUPE'
                                               AND id_groupe_client IS NOT NULL
                                               AND id_compte_titre IS NULL)
                                           OR (niveau = N'COMPTE'
                                               AND id_compte_titre IS NOT NULL)),
  CONSTRAINT CK_bareme_frais_dates CHECK (date_fin IS NULL
                                          OR date_fin >= date_debut),
  CONSTRAINT CK_bareme_frais_tranche CHECK (montant_min IS NULL
                                            OR montant_max IS NULL
                                            OR montant_max > montant_min),
  CONSTRAINT CK_bareme_frais_periodicite CHECK (periodicite IS NULL
                                                OR periodicite IN (N'A_L_EXECUTION', N'MENSUELLE', N'TRIMESTRIELLE', N'SEMESTRIELLE', N'ANNUELLE'))
);


GO
-- Taux datés, en pourcentage. Les colonnes vides (type d'opération, type de titre, résidence) signifient « tous ».
-- TVA : elle se calcule sur la commission de toute opération qui en porte une (décision de BEKO du 23/11/2026).
CREATE TABLE referentiel.taux_fiscal (
  id                BIGINT          IDENTITY (1, 1) NOT NULL,
  code_taxe         NVARCHAR (32)   NOT NULL, -- TVA, IRCM, CSS…
  id_type_operation BIGINT          NULL,
  type_titre        NVARCHAR (64)   NULL,
  resident          BIT             NULL,
  taux              DECIMAL (12, 6) NOT NULL,
  date_debut        DATE            NOT NULL,
  date_fin          DATE            NULL,
  motif_derogation  NVARCHAR (500)  NULL,
  cree_le           DATETIME2 (3)   CONSTRAINT DF_taux_fiscal_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par          NVARCHAR (128)  NULL,
  modifie_le        DATETIME2 (3)   NULL,
  modifie_par       NVARCHAR (128)  NULL,
  CONSTRAINT PK_taux_fiscal PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_taux_fiscal_type_operation FOREIGN KEY (id_type_operation) REFERENCES referentiel.type_operation (id),
  CONSTRAINT CK_taux_fiscal_dates CHECK (date_fin IS NULL
                                         OR date_fin >= date_debut)
);


GO
CREATE TABLE referentiel.formule (
  id          BIGINT         IDENTITY (1, 1) NOT NULL,
  code        NVARCHAR (64)  NOT NULL,
  libelle     NVARCHAR (255) NOT NULL,
  domaine     NVARCHAR (64)  NULL,
  cree_le     DATETIME2 (3)  CONSTRAINT DF_formule_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par    NVARCHAR (128) NULL,
  modifie_le  DATETIME2 (3)  NULL,
  modifie_par NVARCHAR (128) NULL,
  CONSTRAINT PK_formule PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_formule_code UNIQUE (code)
);


GO
CREATE TABLE referentiel.formule_version (
  id            BIGINT         IDENTITY (1, 1) NOT NULL,
  id_formule    BIGINT         NOT NULL,
  version       INT            NOT NULL,
  expression    NVARCHAR (MAX) NOT NULL,
  regle_arrondi NVARCHAR (64)  NULL,
  date_debut    DATE           NOT NULL,
  date_fin      DATE           NULL,
  valide_par    BIGINT         NULL,
  cree_le       DATETIME2 (3)  CONSTRAINT DF_formule_version_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par      NVARCHAR (128) NULL,
  modifie_le    DATETIME2 (3)  NULL,
  modifie_par   NVARCHAR (128) NULL,
  CONSTRAINT PK_formule_version PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_formule_version UNIQUE (id_formule, version),
  CONSTRAINT FK_formule_version_formule FOREIGN KEY (id_formule) REFERENCES referentiel.formule (id),
  CONSTRAINT FK_formule_version_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_formule_version_dates CHECK (date_fin IS NULL
                                             OR date_fin >= date_debut)
);


GO
CREATE INDEX IX_bareme_frais_recherche
  ON referentiel.bareme_frais(id_type_commission, niveau, date_debut);

CREATE INDEX IX_taux_fiscal_recherche
  ON referentiel.taux_fiscal(code_taxe, date_debut);