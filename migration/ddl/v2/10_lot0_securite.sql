-- Lot 0 — securite : utilisateurs, profils, habilitations (MODELE_DONNEES_V2.md §5.15)
-- Le journal d'audit et les politiques de validation sont dans 13_lot0_seance_audit.sql.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
CREATE TABLE securite.utilisateur (
  id                               BIGINT         IDENTITY (1, 1) NOT NULL,
  login                            NVARCHAR (128) NOT NULL,
  nom                              NVARCHAR (128) NOT NULL,
  prenom                           NVARCHAR (128) NULL,
  email                            NVARCHAR (255) NULL,
  telephone                        NVARCHAR (32)  NULL,
  adresse                          NVARCHAR (512) NULL,
  fonction                         NVARCHAR (128) NULL,
  empreinte_mot_de_passe           NVARCHAR (255) NULL,
  empreinte_mot_de_passe_operation NVARCHAR (255) NULL,
  doit_changer_mot_de_passe        BIT            CONSTRAINT DF_utilisateur_doit_changer DEFAULT 1 NOT NULL,
  double_authentification          BIT            CONSTRAINT DF_utilisateur_double_auth DEFAULT 0 NOT NULL,
  duree_verrouillage               INT            NULL, -- minutes
  compte_permanent                 BIT            CONSTRAINT DF_utilisateur_permanent DEFAULT 1 NOT NULL,
  date_debut_validite              DATE           NULL,
  date_fin_validite                DATE           NULL,
  page_accueil                     NVARCHAR (255) NULL,
  voir_comptes_sensibles           BIT            CONSTRAINT DF_utilisateur_sensibles DEFAULT 0 NOT NULL,
  est_gestionnaire                 BIT            CONSTRAINT DF_utilisateur_gestionnaire DEFAULT 0 NOT NULL,
  est_commercial                   BIT            CONSTRAINT DF_utilisateur_commercial DEFAULT 0 NOT NULL,
  actif                            BIT            CONSTRAINT DF_utilisateur_actif DEFAULT 1 NOT NULL,
  legacy_table_atlantis            NVARCHAR (64)  NULL, -- Utilisateur ou Gestionnaire
  legacy_id_atlantis               BIGINT         NULL,
  cree_le                          DATETIME2 (3)  CONSTRAINT DF_utilisateur_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                         NVARCHAR (128) NULL,
  modifie_le                       DATETIME2 (3)  NULL,
  modifie_par                      NVARCHAR (128) NULL,
  CONSTRAINT PK_utilisateur PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_utilisateur_login UNIQUE (login)
);


GO
CREATE TABLE securite.profil (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (32)   NOT NULL,
  intitule           NVARCHAR (255)  NOT NULL,
  description        NVARCHAR (1000) NULL,
  extranet           BIT             CONSTRAINT DF_profil_extranet DEFAULT 0 NOT NULL,
  legacy_id_atlantis BIGINT          NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_profil_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_profil PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_profil_code UNIQUE (code)
);


GO
CREATE TABLE securite.utilisateur_profil (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_utilisateur     BIGINT         NOT NULL,
  id_profil          BIGINT         NOT NULL,
  date_debut         DATE           NOT NULL,
  date_fin           DATE           NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_utilisateur_profil_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_utilisateur_profil PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_utilisateur_profil UNIQUE (id_utilisateur, id_profil, date_debut),
  CONSTRAINT FK_utilisateur_profil_utilisateur FOREIGN KEY (id_utilisateur) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_utilisateur_profil_profil FOREIGN KEY (id_profil) REFERENCES securite.profil (id),
  CONSTRAINT CK_utilisateur_profil_dates CHECK (date_fin IS NULL
                                                OR date_fin >= date_debut)
);


GO
CREATE TABLE securite.fonctionnalite (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (128) NOT NULL,
  code_parent        NVARCHAR (128) NULL,
  libelle            NVARCHAR (255) NOT NULL,
  module             NVARCHAR (64)  NULL,
  ordre              INT            NULL,
  extranet           BIT            CONSTRAINT DF_fonctionnalite_extranet DEFAULT 0 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_fonctionnalite_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_fonctionnalite PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_fonctionnalite_code UNIQUE (code),
  CONSTRAINT FK_fonctionnalite_parent FOREIGN KEY (code_parent) REFERENCES securite.fonctionnalite (code)
);


GO
CREATE TABLE securite.profil_fonctionnalite (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_profil          BIGINT         NOT NULL,
  id_fonctionnalite  BIGINT         NOT NULL,
  autorise           BIT            CONSTRAINT DF_profil_fonctionnalite_autorise DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_profil_fonctionnalite_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_profil_fonctionnalite PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_profil_fonctionnalite UNIQUE (id_profil, id_fonctionnalite),
  CONSTRAINT FK_profil_fonctionnalite_profil FOREIGN KEY (id_profil) REFERENCES securite.profil (id),
  CONSTRAINT FK_profil_fonctionnalite_fonctionnalite FOREIGN KEY (id_fonctionnalite) REFERENCES securite.fonctionnalite (id)
);


GO
-- Périmètre de données : id_perimetre désigne une agence, un segment ou un groupe selon type_perimetre.
CREATE TABLE securite.utilisateur_perimetre (
  id             BIGINT         IDENTITY (1, 1) NOT NULL,
  id_utilisateur BIGINT         NOT NULL,
  type_perimetre NVARCHAR (16)  NOT NULL,
  id_perimetre   BIGINT         NOT NULL,
  cree_le        DATETIME2 (3)  CONSTRAINT DF_utilisateur_perimetre_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par       NVARCHAR (128) NULL,
  modifie_le     DATETIME2 (3)  NULL,
  modifie_par    NVARCHAR (128) NULL,
  CONSTRAINT PK_utilisateur_perimetre PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_utilisateur_perimetre UNIQUE (id_utilisateur, type_perimetre, id_perimetre),
  CONSTRAINT FK_utilisateur_perimetre_utilisateur FOREIGN KEY (id_utilisateur) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_utilisateur_perimetre_type CHECK (type_perimetre IN (N'AGENCE', N'SEGMENT', N'GROUPE'))
);


GO
CREATE TABLE securite.politique_mot_de_passe (
  id                            BIGINT         IDENTITY (1, 1) NOT NULL,
  libelle                       NVARCHAR (255) NOT NULL,
  longueur_min                  INT            NOT NULL,
  complexite                    NVARCHAR (64)  NULL,
  duree_vie                     INT            NULL, -- jours
  tentatives_avant_verrouillage INT            NULL,
  historique                    INT            NULL, -- nombre d'anciens mots de passe refusés
  actif                         BIT            CONSTRAINT DF_politique_mdp_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis            BIGINT         NULL,
  cree_le                       DATETIME2 (3)  CONSTRAINT DF_politique_mdp_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                      NVARCHAR (128) NULL,
  modifie_le                    DATETIME2 (3)  NULL,
  modifie_par                   NVARCHAR (128) NULL,
  CONSTRAINT PK_politique_mot_de_passe PRIMARY KEY CLUSTERED (id)
);

-- Une seule stratégie s'applique à la fois (EXF-300).
CREATE UNIQUE INDEX UX_politique_mdp_active
  ON securite.politique_mot_de_passe(actif) WHERE actif = 1;


GO
-- Empreintes des mots de passe successifs d'un utilisateur : sert à refuser les n derniers
-- (politique_mot_de_passe.historique) et à dater le dernier changement (durée de vie).
CREATE TABLE securite.historique_mot_de_passe (
  id             BIGINT         IDENTITY (1, 1) NOT NULL,
  id_utilisateur BIGINT         NOT NULL,
  empreinte      NVARCHAR (255) NOT NULL,
  cree_le        DATETIME2 (3)  CONSTRAINT DF_historique_mdp_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  CONSTRAINT PK_historique_mot_de_passe PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_historique_mdp_utilisateur FOREIGN KEY (id_utilisateur) REFERENCES securite.utilisateur (id)
);


GO
CREATE TABLE securite.plage_adresse_autorisee (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  adresse_debut      NVARCHAR (45)  NOT NULL,
  adresse_fin        NVARCHAR (45)  NOT NULL,
  actif              BIT            CONSTRAINT DF_plage_adresse_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_plage_adresse_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_plage_adresse_autorisee PRIMARY KEY CLUSTERED (id)
);


GO
-- id_utilisateur est vide quand la tentative porte sur un login inconnu.
CREATE TABLE securite.connexion (
  id               BIGINT        IDENTITY (1, 1) NOT NULL,
  id_utilisateur   BIGINT        NULL,
  date_connexion   DATETIME2 (3) CONSTRAINT DF_connexion_date DEFAULT SYSUTCDATETIME() NOT NULL,
  adresse_ip       NVARCHAR (45) NULL,
  resultat         NVARCHAR (32) NOT NULL,
  date_deconnexion DATETIME2 (3) NULL,
  CONSTRAINT PK_connexion PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_connexion_utilisateur FOREIGN KEY (id_utilisateur) REFERENCES securite.utilisateur (id)
);


GO
CREATE TABLE securite.notification (
  id             BIGINT         IDENTITY (1, 1) NOT NULL,
  id_utilisateur BIGINT         NOT NULL,
  titre          NVARCHAR (255) NOT NULL,
  message        NVARCHAR (MAX) NULL,
  type_entite    NVARCHAR (64)  NULL,
  id_entite      BIGINT         NULL,
  lue            BIT            CONSTRAINT DF_notification_lue DEFAULT 0 NOT NULL,
  cree_le        DATETIME2 (3)  CONSTRAINT DF_notification_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par       NVARCHAR (128) NULL,
  modifie_le     DATETIME2 (3)  NULL,
  modifie_par    NVARCHAR (128) NULL,
  CONSTRAINT PK_notification PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_notification_utilisateur FOREIGN KEY (id_utilisateur) REFERENCES securite.utilisateur (id)
);


GO
CREATE INDEX IX_connexion_utilisateur
  ON securite.connexion(id_utilisateur, date_connexion);

CREATE INDEX IX_historique_mdp_utilisateur
  ON securite.historique_mot_de_passe(id_utilisateur, cree_le);

CREATE INDEX IX_notification_utilisateur
  ON securite.notification(id_utilisateur, lue);