-- Lot 1 — tenue : comptes titres et espèces, demandes d'ouverture, profils (MODELE_DONNEES_V2.md §5.5 et §5.6)
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
-- Comptes de la société chez le dépositaire central (CNF-002 : avoirs clients et avoirs propres séparés).
CREATE TABLE tenue.compte_depositaire (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (32)   NOT NULL,
  reference_compte   NVARCHAR (64)   NULL,
  type_compte        NVARCHAR (64)   NULL,
  libelle            NVARCHAR (255)  NOT NULL,
  description        NVARCHAR (1000) NULL,
  legacy_id_atlantis BIGINT          NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_compte_depositaire_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_compte_depositaire PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_compte_depositaire_code UNIQUE (code)
);


GO
-- id_client est vide pour le compte propre de la société.
CREATE TABLE tenue.compte_titre (
  id                       BIGINT         IDENTITY (1, 1) NOT NULL,
  numero                   NVARCHAR (50)  NOT NULL,
  ancien_numero            NVARCHAR (50)  NULL, -- numéro porté avant une renumérotation (Compte.AncienCompteTitre)
  intitule                 NVARCHAR (512) NULL,
  id_client                BIGINT         NULL,
  type_compte              NVARCHAR (64)  NULL, -- individuel, joint, personne morale, mineur…
  id_categorie_compte      BIGINT         NOT NULL,
  id_agence                BIGINT         NULL,
  id_segment_client        BIGINT         NULL,
  id_sequence              BIGINT         NULL,
  id_groupe_client         BIGINT         NULL,
  mode_gestion             NVARCHAR (64)  NULL,
  id_gestionnaire          BIGINT         NULL,
  id_commercial            BIGINT         NULL,
  id_apporteur_affaires    BIGINT         NULL,
  id_compte_depositaire    BIGINT         NULL,
  id_societe_conservatrice BIGINT         NULL,
  compte_personnel         BIT            CONSTRAINT DF_compte_titre_personnel DEFAULT 0 NOT NULL,
  compte_sensible          BIT            CONSTRAINT DF_compte_titre_sensible DEFAULT 0 NOT NULL,
  numero_convention        NVARCHAR (50)  NULL,
  convention_lue           BIT            CONSTRAINT DF_compte_titre_convention_lue DEFAULT 0 NOT NULL,
  mode_envoi_avis          NVARCHAR (64)  NULL,
  langue_correspondance    NVARCHAR (64)  NULL,
  mode_detention           NVARCHAR (32)  NULL, -- valeurs selon l'arbitrage ARB-04
  code_devise              NVARCHAR (3)   CONSTRAINT DF_compte_titre_devise DEFAULT N'XAF' NOT NULL,
  consentement_prelevement BIT            CONSTRAINT DF_compte_titre_prelevement DEFAULT 0 NOT NULL,
  statut                   NVARCHAR (32)  NOT NULL,
  date_ouverture           DATE           NULL,
  date_suspension          DATE           NULL,
  date_cloture             DATE           NULL,
  date_dernier_droit_garde DATE           NULL,
  statut_lab_ft            NVARCHAR (32)  NULL,
  legacy_id_atlantis       BIGINT         NULL, -- Compte.IdCompte
  cree_le                  DATETIME2 (3)  CONSTRAINT DF_compte_titre_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                 NVARCHAR (128) NULL,
  modifie_le               DATETIME2 (3)  NULL,
  modifie_par              NVARCHAR (128) NULL,
  CONSTRAINT PK_compte_titre PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_compte_titre_numero UNIQUE (numero),
  CONSTRAINT FK_compte_titre_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_compte_titre_categorie FOREIGN KEY (id_categorie_compte) REFERENCES referentiel.categorie_compte (id),
  CONSTRAINT FK_compte_titre_agence FOREIGN KEY (id_agence) REFERENCES referentiel.agence (id),
  CONSTRAINT FK_compte_titre_segment FOREIGN KEY (id_segment_client) REFERENCES referentiel.segment_client (id),
  CONSTRAINT FK_compte_titre_sequence FOREIGN KEY (id_sequence) REFERENCES referentiel.sequence_numerotation (id),
  CONSTRAINT FK_compte_titre_groupe FOREIGN KEY (id_groupe_client) REFERENCES referentiel.groupe_client (id),
  CONSTRAINT FK_compte_titre_gestionnaire FOREIGN KEY (id_gestionnaire) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_compte_titre_commercial FOREIGN KEY (id_commercial) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_compte_titre_apporteur FOREIGN KEY (id_apporteur_affaires) REFERENCES referentiel.apporteur_affaires (id),
  CONSTRAINT FK_compte_titre_depositaire FOREIGN KEY (id_compte_depositaire) REFERENCES tenue.compte_depositaire (id),
  CONSTRAINT FK_compte_titre_conservatrice FOREIGN KEY (id_societe_conservatrice) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_compte_titre_devise FOREIGN KEY (code_devise) REFERENCES referentiel.devise (code_iso)
);


GO
CREATE TABLE tenue.compte_especes (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  numero             NVARCHAR (50)   NOT NULL,
  id_compte_titre    BIGINT          NOT NULL,
  code_devise        NVARCHAR (3)    CONSTRAINT DF_compte_especes_devise DEFAULT N'XAF' NOT NULL,
  decouvert_autorise BIT             CONSTRAINT DF_compte_especes_decouvert DEFAULT 0 NOT NULL,
  montant_decouvert  DECIMAL (18, 4) NULL,
  statut             NVARCHAR (32)   NOT NULL,
  legacy_id_atlantis BIGINT          NULL, -- Compte.IdCompte (le compte espèces Atlantis est une colonne du compte)
  cree_le            DATETIME2 (3)   CONSTRAINT DF_compte_especes_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_compte_especes PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_compte_especes_numero UNIQUE (numero),
  CONSTRAINT UQ_compte_especes_compte_devise UNIQUE (id_compte_titre, code_devise),
  CONSTRAINT FK_compte_especes_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_compte_especes_devise FOREIGN KEY (code_devise) REFERENCES referentiel.devise (code_iso)
);


GO
CREATE TABLE tenue.demande_ouverture_compte (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  numero_demande     NVARCHAR (50)   NOT NULL,
  date_demande       DATE            NOT NULL,
  id_client          BIGINT          NOT NULL,
  id_compte_titre    BIGINT          NULL, -- renseigné quand la demande aboutit
  statut             NVARCHAR (32)   NOT NULL,
  observation        NVARCHAR (MAX)  NULL,
  montant_ouverture  DECIMAL (18, 4) NULL,
  legacy_id_atlantis BIGINT          NULL, -- Compte.IdCompte
  cree_le            DATETIME2 (3)   CONSTRAINT DF_demande_ouverture_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_demande_ouverture_compte PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_demande_ouverture_numero UNIQUE (numero_demande),
  CONSTRAINT FK_demande_ouverture_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_demande_ouverture_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id)
);


GO
CREATE TABLE tenue.demande_ouverture_avis (
  id          BIGINT         IDENTITY (1, 1) NOT NULL,
  id_demande  BIGINT         NOT NULL,
  niveau      TINYINT        NOT NULL,
  avis        NVARCHAR (32)  NOT NULL,
  observation NVARCHAR (MAX) NULL,
  rendu_par   BIGINT         NOT NULL,
  rendu_le    DATETIME2 (3)  CONSTRAINT DF_demande_avis_rendu_le DEFAULT SYSUTCDATETIME() NOT NULL,
  CONSTRAINT PK_demande_ouverture_avis PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_demande_avis_demande FOREIGN KEY (id_demande) REFERENCES tenue.demande_ouverture_compte (id),
  CONSTRAINT FK_demande_avis_rendu_par FOREIGN KEY (rendu_par) REFERENCES securite.utilisateur (id)
);


GO
-- id_operation : clé étrangère ajoutée dans 24_lot1_tenue_operations.sql.
CREATE TABLE tenue.compte_changement_statut (
  id                    BIGINT          IDENTITY (1, 1) NOT NULL,
  id_compte_titre       BIGINT          NOT NULL,
  statut_avant          NVARCHAR (32)   NULL,
  statut_apres          NVARCHAR (32)   NOT NULL,
  date_effet            DATE            NOT NULL,
  motif                 NVARCHAR (1000) NULL,
  id_operation          BIGINT          NULL,
  legacy_table_atlantis NVARCHAR (64)   NULL, -- CompteHistoriqueEtat ou CompteCloture
  legacy_id_atlantis    BIGINT          NULL,
  cree_le               DATETIME2 (3)   CONSTRAINT DF_compte_chg_statut_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128)  NULL,
  CONSTRAINT PK_compte_changement_statut PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_compte_chg_statut_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id)
);


GO
CREATE TABLE tenue.compte_bancaire_client (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_compte_titre    BIGINT         NOT NULL,
  id_societe         BIGINT         NULL, -- la banque
  agence_bancaire    NVARCHAR (255) NULL,
  numero_compte      NVARCHAR (64)  NOT NULL,
  iban               NVARCHAR (34)  NULL,
  usage              NVARCHAR (64)  NULL,
  actif              BIT            CONSTRAINT DF_compte_bancaire_client_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_compte_bancaire_client_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_compte_bancaire_client PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_compte_bancaire_client_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_compte_bancaire_client_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id)
);


GO
-- Questionnaire daté : une nouvelle évaluation ajoute une ligne. Les réponses sont des codes de liste.
-- peut_epargner, activite_notions_financieres, tranche_chiffre_affaires, montant_epargne : réponses du questionnaire
-- d'Atlantis, reprises parce qu'elles justifient le profil attribué (Q-32, proposition retenue le 23 novembre 2026).
CREATE TABLE tenue.compte_profil_investissement (
  id                             BIGINT          IDENTITY (1, 1) NOT NULL,
  id_compte_titre                BIGINT          NOT NULL,
  date_evaluation                DATE            NOT NULL,
  niveau_connaissance            NVARCHAR (64)   NULL,
  situation_financiere           NVARCHAR (64)   NULL,
  tranche_revenu                 NVARCHAR (64)   NULL,
  tranche_epargne                NVARCHAR (64)   NULL,
  tranche_chiffre_affaires       NVARCHAR (64)   NULL,
  peut_epargner                  BIT             NULL,
  montant_epargne                DECIMAL (18, 4) NULL,
  activite_notions_financieres   BIT             NULL,
  horizon_placement              NVARCHAR (64)   NULL,
  periodicite_rendement          NVARCHAR (64)   NULL,
  aversion_risque                NVARCHAR (64)   NULL,
  baisse_acceptable              NVARCHAR (64)   NULL,
  valeur_portefeuille_acceptable NVARCHAR (64)   NULL,
  tranche_patrimoine             NVARCHAR (64)   NULL,
  contrainte_liquidite           NVARCHAR (64)   NULL,
  rendement_souhaite             NVARCHAR (64)   NULL,
  objectif_investissement        NVARCHAR (64)   NULL,
  revenu                         DECIMAL (18, 4) NULL,
  profil_resultat                NVARCHAR (64)   NULL,
  legacy_id_atlantis             BIGINT          NULL,
  cree_le                        DATETIME2 (3)   CONSTRAINT DF_compte_profil_inv_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                       NVARCHAR (128)  NULL,
  modifie_le                     DATETIME2 (3)   NULL,
  modifie_par                    NVARCHAR (128)  NULL,
  CONSTRAINT PK_compte_profil_investissement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_compte_profil_investissement UNIQUE (id_compte_titre, date_evaluation),
  CONSTRAINT FK_compte_profil_inv_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT CK_compte_profil_inv_montant_epargne CHECK (montant_epargne IS NULL
                                                         OR montant_epargne >= 0)
);


GO
CREATE TABLE tenue.compte_profil_placement (
  id                              BIGINT         IDENTITY (1, 1) NOT NULL,
  id_compte_profil_investissement BIGINT         NOT NULL,
  type_placement                  NVARCHAR (64)  NOT NULL,
  legacy_id_atlantis              BIGINT         NULL,
  cree_le                         DATETIME2 (3)  CONSTRAINT DF_compte_profil_placement_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                        NVARCHAR (128) NULL,
  CONSTRAINT PK_compte_profil_placement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_compte_profil_placement UNIQUE (id_compte_profil_investissement, type_placement),
  CONSTRAINT FK_compte_profil_placement_profil FOREIGN KEY (id_compte_profil_investissement) REFERENCES tenue.compte_profil_investissement (id)
);


GO
CREATE TABLE tenue.compte_origine_fonds (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_compte_titre    BIGINT         NOT NULL,
  origine_fonds      NVARCHAR (64)  NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_compte_origine_fonds_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_compte_origine_fonds PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_compte_origine_fonds UNIQUE (id_compte_titre, origine_fonds),
  CONSTRAINT FK_compte_origine_fonds_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id)
);


GO
-- Résultat de chaque condition de clôture, conservé pour preuve (RGM-011, RGM-012).
CREATE TABLE tenue.seance_controle (
  id            BIGINT         IDENTITY (1, 1) NOT NULL,
  id_seance     BIGINT         NOT NULL,
  code_controle NVARCHAR (64)  NOT NULL,
  resultat      NVARCHAR (32)  NOT NULL,
  detail        NVARCHAR (MAX) NULL,
  evalue_le     DATETIME2 (3)  CONSTRAINT DF_seance_controle_evalue_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par      NVARCHAR (128) NULL,
  CONSTRAINT PK_seance_controle PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_seance_controle_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id)
);


GO
-- Clés étrangères vers tenue.compte_titre des tables créées avant lui.
ALTER TABLE referentiel.intervenant
  ADD CONSTRAINT FK_intervenant_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id);

ALTER TABLE referentiel.bareme_frais
  ADD CONSTRAINT FK_bareme_frais_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id);


GO
CREATE INDEX IX_compte_titre_legacy
  ON tenue.compte_titre(legacy_id_atlantis) WHERE legacy_id_atlantis IS NOT NULL;

CREATE INDEX IX_compte_titre_client
  ON tenue.compte_titre(id_client);

CREATE INDEX IX_compte_titre_statut
  ON tenue.compte_titre(statut);

CREATE INDEX IX_demande_ouverture_client
  ON tenue.demande_ouverture_compte(id_client);

CREATE INDEX IX_demande_avis_demande
  ON tenue.demande_ouverture_avis(id_demande);

CREATE INDEX IX_compte_chg_statut_compte
  ON tenue.compte_changement_statut(id_compte_titre, date_effet);

CREATE INDEX IX_compte_bancaire_client_compte
  ON tenue.compte_bancaire_client(id_compte_titre);

CREATE INDEX IX_seance_controle_seance
  ON tenue.seance_controle(id_seance);