-- Lot 0 — séance, journal d'audit, politiques de validation, traitements, zone de chargement
-- (MODELE_DONNEES_V2.md §5.5, §5.15, §5.18)
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
-- La séance de reprise (est_seance_reprise = 1) reçoit les opérations Atlantis datées d'un jour sans séance
-- et les régularisations de reprise (docs/RAPPROCHEMENT_ATLANTIS.md §6).
CREATE TABLE tenue.seance (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  date_seance           DATE           NOT NULL,
  statut                NVARCHAR (16)  CONSTRAINT DF_seance_statut DEFAULT N'OUVERTE' NOT NULL,
  ouverte_le            DATETIME2 (3)  NULL,
  ouverte_par           BIGINT         NULL,
  cloturee_le           DATETIME2 (3)  NULL,
  cloturee_par          BIGINT         NULL,
  cours_saisis          BIT            CONSTRAINT DF_seance_cours_saisis DEFAULT 0 NOT NULL,
  cours_valides         BIT            CONSTRAINT DF_seance_cours_valides DEFAULT 0 NOT NULL,
  droits_garde_calcules BIT            CONSTRAINT DF_seance_droits_garde DEFAULT 0 NOT NULL,
  mails_envoyes         BIT            CONSTRAINT DF_seance_mails DEFAULT 0 NOT NULL,
  est_seance_reprise    BIT            CONSTRAINT DF_seance_reprise DEFAULT 0 NOT NULL,
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_seance_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_seance PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_seance_date UNIQUE (date_seance),
  CONSTRAINT FK_seance_ouverte_par FOREIGN KEY (ouverte_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_seance_cloturee_par FOREIGN KEY (cloturee_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_seance_statut CHECK (statut IN (N'OUVERTE', N'CLOTUREE'))
);


GO
-- Une seule séance ouverte à la fois (RGM-010)
CREATE UNIQUE INDEX UX_seance_ouverte
  ON tenue.seance(statut) WHERE statut = N'OUVERTE';


GO
CREATE TABLE securite.evenement_audit (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  survenu_le         DATETIME2 (3)  CONSTRAINT DF_evenement_audit_survenu_le DEFAULT SYSUTCDATETIME() NOT NULL,
  id_utilisateur     BIGINT         NULL,
  action             NVARCHAR (64)  NOT NULL,
  entite             NVARCHAR (128) NULL,
  id_entite          BIGINT         NULL,
  id_seance          BIGINT         NULL,
  detail             NVARCHAR (MAX) NULL,
  legacy_id_atlantis BIGINT         NULL,
  CONSTRAINT PK_evenement_audit PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_evenement_audit_utilisateur FOREIGN KEY (id_utilisateur) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_evenement_audit_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id)
);


GO
CREATE TABLE securite.historique_modification (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_evenement_audit BIGINT         NOT NULL,
  table_cible        NVARCHAR (128) NOT NULL,
  id_ligne           BIGINT         NOT NULL,
  colonne            NVARCHAR (128) NOT NULL,
  valeur_avant       NVARCHAR (MAX) NULL,
  valeur_apres       NVARCHAR (MAX) NULL,
  CONSTRAINT PK_historique_modification PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_historique_modification_audit FOREIGN KEY (id_evenement_audit) REFERENCES securite.evenement_audit (id)
);


GO
-- Journal inaltérable (EXD-034) : ni modification ni suppression.
CREATE TRIGGER securite.TR_evenement_audit_ajout_seul
  ON securite.evenement_audit
  AFTER UPDATE, DELETE
  AS BEGIN
       SET NOCOUNT ON;
       IF NOT EXISTS (SELECT 1
                      FROM   deleted)
         RETURN;
       THROW 51000, N'securite.evenement_audit est en ajout seul (EXD-034).', 1;
     END


GO
CREATE TRIGGER securite.TR_historique_modification_ajout_seul
  ON securite.historique_modification
  AFTER UPDATE, DELETE
  AS BEGIN
       SET NOCOUNT ON;
       IF NOT EXISTS (SELECT 1
                      FROM   deleted)
         RETURN;
       THROW 51000, N'securite.historique_modification est en ajout seul (EXD-034).', 1;
     END


GO
-- Nombre de niveaux de validation requis à partir d'un montant, par type d'opération (ARB-08).
CREATE TABLE securite.politique_validation (
  id                BIGINT          IDENTITY (1, 1) NOT NULL,
  id_type_operation BIGINT          NOT NULL,
  montant_seuil     DECIMAL (18, 4) CONSTRAINT DF_politique_validation_seuil DEFAULT 0 NOT NULL,
  nombre_niveaux    TINYINT         NOT NULL,
  id_profil_requis  BIGINT          NULL,
  date_debut        DATE            NOT NULL,
  date_fin          DATE            NULL,
  cree_le           DATETIME2 (3)   CONSTRAINT DF_politique_validation_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par          NVARCHAR (128)  NULL,
  modifie_le        DATETIME2 (3)   NULL,
  modifie_par       NVARCHAR (128)  NULL,
  CONSTRAINT PK_politique_validation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_politique_validation UNIQUE (id_type_operation, montant_seuil, date_debut),
  CONSTRAINT FK_politique_validation_type_operation FOREIGN KEY (id_type_operation) REFERENCES referentiel.type_operation (id),
  CONSTRAINT FK_politique_validation_profil FOREIGN KEY (id_profil_requis) REFERENCES securite.profil (id),
  CONSTRAINT CK_politique_validation_niveaux CHECK (nombre_niveaux >= 1),
  CONSTRAINT CK_politique_validation_dates CHECK (date_fin IS NULL
                                                  OR date_fin >= date_debut)
);


GO
CREATE TABLE securite.execution_traitement (
  id              BIGINT         IDENTITY (1, 1) NOT NULL,
  code_traitement NVARCHAR (64)  NOT NULL,
  id_seance       BIGINT         NULL,
  debut           DATETIME2 (3)  CONSTRAINT DF_execution_traitement_debut DEFAULT SYSUTCDATETIME() NOT NULL,
  fin             DATETIME2 (3)  NULL,
  statut          NVARCHAR (32)  NOT NULL,
  lignes_traitees INT            NULL,
  compte_rendu    NVARCHAR (MAX) NULL,
  cree_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_execution_traitement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_execution_traitement_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id)
);


GO
CREATE INDEX IX_evenement_audit_entite
  ON securite.evenement_audit(entite, id_entite);

CREATE INDEX IX_evenement_audit_date
  ON securite.evenement_audit(survenu_le);

CREATE INDEX IX_historique_modification_ligne
  ON securite.historique_modification(table_cible, id_ligne);

CREATE INDEX IX_execution_traitement_seance
  ON securite.execution_traitement(id_seance, code_traitement);


GO
-- ---------------------------------------------------------------------------
-- staging : copies brutes d'Atlantis (inchangé depuis la version 1 ; complété par table source
-- au moment d'écrire les scripts de reprise)
-- ---------------------------------------------------------------------------
CREATE TABLE staging.meta_chargement (
  id           BIGINT         IDENTITY (1, 1) NOT NULL,
  table_source NVARCHAR (128) NOT NULL,
  charge_le    DATETIME2 (3)  CONSTRAINT DF_meta_chargement_charge_le DEFAULT SYSUTCDATETIME() NOT NULL,
  nb_lignes    BIGINT         NULL,
  CONSTRAINT PK_meta_chargement PRIMARY KEY CLUSTERED (id)
);


GO
CREATE TABLE staging.client (
  id_atlantis BIGINT         NOT NULL,
  payload     NVARCHAR (MAX) NULL,
  CONSTRAINT PK_staging_client PRIMARY KEY CLUSTERED (id_atlantis)
);


GO
CREATE TABLE staging.compte (
  id_atlantis BIGINT         NOT NULL,
  payload     NVARCHAR (MAX) NULL,
  CONSTRAINT PK_staging_compte PRIMARY KEY CLUSTERED (id_atlantis)
);


GO
CREATE TABLE staging.titre (
  id_atlantis BIGINT         NOT NULL,
  payload     NVARCHAR (MAX) NULL,
  CONSTRAINT PK_staging_titre PRIMARY KEY CLUSTERED (id_atlantis)
);


GO
CREATE TABLE staging.mouvement (
  id_atlantis BIGINT         NOT NULL,
  payload     NVARCHAR (MAX) NULL,
  CONSTRAINT PK_staging_mouvement PRIMARY KEY CLUSTERED (id_atlantis)
);