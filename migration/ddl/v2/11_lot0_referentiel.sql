-- Lot 0 — referentiel : société, géographie, listes, contreparties, types (MODELE_DONNEES_V2.md §5.1 et §5.2)
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
-- ---------------------------------------------------------------------------
-- Devises, géographie, calendriers, marchés
-- ---------------------------------------------------------------------------
CREATE TABLE referentiel.devise (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code_iso           NVARCHAR (3)   NOT NULL,
  libelle            NVARCHAR (128) NOT NULL,
  symbole            NVARCHAR (8)   NULL,
  nb_decimales       TINYINT        CONSTRAINT DF_devise_nb_decimales DEFAULT 0 NOT NULL,
  devise_systeme     BIT            CONSTRAINT DF_devise_systeme DEFAULT 0 NOT NULL,
  actif              BIT            CONSTRAINT DF_devise_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_devise_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_devise PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_devise_code_iso UNIQUE (code_iso)
);


GO
-- Une seule devise système (DEC-11)
CREATE UNIQUE INDEX UX_devise_systeme
  ON referentiel.devise(devise_systeme) WHERE devise_systeme = 1;


GO
CREATE TABLE referentiel.pays (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  code_alpha2           NVARCHAR (2)   NOT NULL,
  code_alpha3           NVARCHAR (3)   NULL,
  libelle               NVARCHAR (128) NOT NULL,
  nationalite           NVARCHAR (128) NULL,
  indicatif             NVARCHAR (8)   NULL,
  zone                  NVARCHAR (64)  NULL,
  code_regulateur       NVARCHAR (32)  NULL,
  pays_gafi             BIT            CONSTRAINT DF_pays_gafi DEFAULT 0 NOT NULL,
  pays_cemac            BIT            CONSTRAINT DF_pays_cemac DEFAULT 0 NOT NULL,
  pays_uemoa            BIT            CONSTRAINT DF_pays_uemoa DEFAULT 0 NOT NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- par.Pays
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_pays_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_pays PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_pays_code_alpha2 UNIQUE (code_alpha2)
);


GO
CREATE TABLE referentiel.localite (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  type_localite         NVARCHAR (16)  NOT NULL,
  libelle               NVARCHAR (255) NOT NULL,
  id_parent             BIGINT         NULL,
  id_pays               BIGINT         NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- par.Ville, par.Commune, par.Quartier
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_localite_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_localite PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_localite_parent FOREIGN KEY (id_parent) REFERENCES referentiel.localite (id),
  CONSTRAINT FK_localite_pays FOREIGN KEY (id_pays) REFERENCES referentiel.pays (id),
  CONSTRAINT CK_localite_type CHECK (type_localite IN (N'VILLE', N'COMMUNE', N'QUARTIER'))
);


GO
-- calendrier.id_marche : clé étrangère ajoutée après la création de referentiel.marche (référence croisée).
CREATE TABLE referentiel.calendrier (
  id          BIGINT         IDENTITY (1, 1) NOT NULL,
  code        NVARCHAR (32)  NOT NULL,
  libelle     NVARCHAR (255) NOT NULL,
  id_pays     BIGINT         NULL,
  id_marche   BIGINT         NULL,
  cree_le     DATETIME2 (3)  CONSTRAINT DF_calendrier_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par    NVARCHAR (128) NULL,
  modifie_le  DATETIME2 (3)  NULL,
  modifie_par NVARCHAR (128) NULL,
  CONSTRAINT PK_calendrier PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_calendrier_code UNIQUE (code),
  CONSTRAINT FK_calendrier_pays FOREIGN KEY (id_pays) REFERENCES referentiel.pays (id)
);


GO
CREATE TABLE referentiel.jour_ferie (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_calendrier      BIGINT         NOT NULL,
  date_ferie         DATE           NOT NULL,
  libelle            NVARCHAR (255) NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_jour_ferie_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_jour_ferie PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_jour_ferie UNIQUE (id_calendrier, date_ferie),
  CONSTRAINT FK_jour_ferie_calendrier FOREIGN KEY (id_calendrier) REFERENCES referentiel.calendrier (id)
);


GO
CREATE TABLE referentiel.marche (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (32)  NOT NULL,
  libelle            NVARCHAR (255) NOT NULL,
  zone               NVARCHAR (64)  NULL,
  code_devise        NVARCHAR (3)   CONSTRAINT DF_marche_devise DEFAULT N'XAF' NOT NULL,
  id_calendrier      BIGINT         NULL,
  actif              BIT            CONSTRAINT DF_marche_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_marche_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_marche PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_marche_code UNIQUE (code),
  CONSTRAINT FK_marche_devise FOREIGN KEY (code_devise) REFERENCES referentiel.devise (code_iso),
  CONSTRAINT FK_marche_calendrier FOREIGN KEY (id_calendrier) REFERENCES referentiel.calendrier (id)
);


GO
ALTER TABLE referentiel.calendrier
  ADD CONSTRAINT FK_calendrier_marche FOREIGN KEY (id_marche) REFERENCES referentiel.marche (id);


GO
-- ---------------------------------------------------------------------------
-- Listes
-- ---------------------------------------------------------------------------
CREATE TABLE referentiel.liste_domaine (
  code_domaine          NVARCHAR (64)  NOT NULL,
  libelle               NVARCHAR (255) NOT NULL,
  hash_path             NVARCHAR (255) NULL,
  source_ecran          NVARCHAR (255) NULL,
  legacy_table_atlantis NVARCHAR (128) NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_liste_domaine_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  CONSTRAINT PK_liste_domaine PRIMARY KEY CLUSTERED (code_domaine)
);


GO
-- Les colonnes des autres tables qui portent un code de liste (civilite, forme_juridique, mode_reglement…)
-- stockent liste_valeur.code ; le domaine est fixé par la colonne. date_debut / date_fin bornent la période
-- pendant laquelle la valeur est proposée à la saisie.
CREATE TABLE referentiel.liste_valeur (
  id                    BIGINT          IDENTITY (1, 1) NOT NULL,
  code_domaine          NVARCHAR (64)   NOT NULL,
  code                  NVARCHAR (64)   NOT NULL,
  libelle               NVARCHAR (255)  NOT NULL,
  ordre                 INT             NULL,
  actif                 BIT             CONSTRAINT DF_liste_valeur_actif DEFAULT 1 NOT NULL,
  type_personne         NVARCHAR (2)    NULL,
  valeur_numerique      DECIMAL (18, 6) NULL,
  code_regulateur       NVARCHAR (32)   NULL,
  date_debut            DATE            NULL,
  date_fin              DATE            NULL,
  legacy_table_atlantis NVARCHAR (128)  NULL,
  legacy_id_atlantis    BIGINT          NULL,
  cree_le               DATETIME2 (3)   CONSTRAINT DF_liste_valeur_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128)  NULL,
  modifie_le            DATETIME2 (3)   NULL,
  modifie_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_liste_valeur PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_liste_valeur UNIQUE (code_domaine, code),
  CONSTRAINT FK_liste_valeur_domaine FOREIGN KEY (code_domaine) REFERENCES referentiel.liste_domaine (code_domaine),
  CONSTRAINT CK_liste_valeur_type_personne CHECK (type_personne IN (N'PP', N'PM'))
);


GO
-- Outil de migration : catalogue des écrans Atlantis capturés (inchangé depuis la version 1).
CREATE TABLE referentiel.meta_ecran (
  id           BIGINT         IDENTITY (1, 1) NOT NULL,
  source_file  NVARCHAR (255) NOT NULL,
  hash_path    NVARCHAR (255) NULL,
  path_label   NVARCHAR (512) NULL,
  form_title   NVARCHAR (255) NULL,
  form_tab     NVARCHAR (128) NULL,
  code_domaine NVARCHAR (64)  NULL,
  kind         NVARCHAR (32)  NOT NULL,
  field_count  INT            NOT NULL,
  captured_at  DATETIME2 (3)  NULL,
  CONSTRAINT PK_meta_ecran PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_meta_ecran_file UNIQUE (source_file)
);


GO
-- ---------------------------------------------------------------------------
-- Société de bourse, agences, paramètres
-- ---------------------------------------------------------------------------
CREATE TABLE referentiel.etablissement (
  id                  BIGINT          IDENTITY (1, 1) NOT NULL,
  raison_sociale      NVARCHAR (255)  NOT NULL,
  forme_juridique     NVARCHAR (64)   NULL,
  numero_agrement     NVARCHAR (64)   NULL,
  date_agrement       DATE            NULL,
  code_depositaire    NVARCHAR (32)   NULL,
  code_societe        NVARCHAR (32)   NULL,
  rccm                NVARCHAR (64)   NULL,
  capital_social      DECIMAL (18, 4) NULL,
  adresse             NVARCHAR (512)  NULL,
  adresse_postale     NVARCHAR (255)  NULL,
  ville               NVARCHAR (128)  NULL,
  telephones          NVARCHAR (128)  NULL,
  email               NVARCHAR (255)  NULL,
  site_web            NVARCHAR (255)  NULL,
  id_marche           BIGINT          NULL,
  code_devise_systeme NVARCHAR (3)    CONSTRAINT DF_etablissement_devise DEFAULT N'XAF' NOT NULL,
  logo                VARBINARY (MAX) NULL,
  legacy_id_atlantis  BIGINT          NULL,
  cree_le             DATETIME2 (3)   CONSTRAINT DF_etablissement_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par            NVARCHAR (128)  NULL,
  modifie_le          DATETIME2 (3)   NULL,
  modifie_par         NVARCHAR (128)  NULL,
  CONSTRAINT PK_etablissement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_etablissement_marche FOREIGN KEY (id_marche) REFERENCES referentiel.marche (id),
  CONSTRAINT FK_etablissement_devise FOREIGN KEY (code_devise_systeme) REFERENCES referentiel.devise (code_iso)
);


GO
CREATE TABLE referentiel.agence (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (32)  NOT NULL,
  libelle            NVARCHAR (255) NOT NULL,
  prefixe            NVARCHAR (16)  NULL,
  suffixe            NVARCHAR (16)  NULL,
  longueur           INT            NULL,
  adresse            NVARCHAR (512) NULL,
  actif              BIT            CONSTRAINT DF_agence_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_agence_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_agence PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_agence_code UNIQUE (code)
);


GO
CREATE TABLE referentiel.personnel (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  nom                NVARCHAR (128) NOT NULL,
  prenom             NVARCHAR (128) NULL,
  fonction           NVARCHAR (128) NULL,
  id_utilisateur     BIGINT         NULL,
  actif              BIT            CONSTRAINT DF_personnel_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_personnel_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_personnel PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_personnel_utilisateur FOREIGN KEY (id_utilisateur) REFERENCES securite.utilisateur (id)
);


GO
CREATE TABLE referentiel.parametre (
  id                    BIGINT          IDENTITY (1, 1) NOT NULL,
  code                  NVARCHAR (128)  NOT NULL, -- 128 : un code de paramètre Atlantis fait 68 caractères
  libelle               NVARCHAR (255)  NULL,
  valeur                NVARCHAR (2000) NULL,
  type_valeur           NVARCHAR (32)   NULL,
  date_debut            DATE            NOT NULL,
  date_fin              DATE            NULL,
  legacy_table_atlantis NVARCHAR (64)   NULL, -- Parametre, ParametreDossierIncomplet ou AdminStructure
  legacy_id_atlantis    BIGINT          NULL,
  cree_le               DATETIME2 (3)   CONSTRAINT DF_parametre_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128)  NULL,
  modifie_le            DATETIME2 (3)   NULL,
  modifie_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_parametre PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_parametre UNIQUE (code, date_debut),
  CONSTRAINT CK_parametre_dates CHECK (date_fin IS NULL
                                       OR date_fin >= date_debut)
);


GO
CREATE TABLE referentiel.regle_gestion (
  id          BIGINT         IDENTITY (1, 1) NOT NULL,
  code_regle  NVARCHAR (64)  NOT NULL,
  entite      NVARCHAR (64)  NULL,
  critere     NVARCHAR (255) NULL,
  date_debut  DATE           NOT NULL,
  date_fin    DATE           NULL,
  cree_le     DATETIME2 (3)  CONSTRAINT DF_regle_gestion_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par    NVARCHAR (128) NULL,
  modifie_le  DATETIME2 (3)  NULL,
  modifie_par NVARCHAR (128) NULL,
  CONSTRAINT PK_regle_gestion PRIMARY KEY CLUSTERED (id),
  CONSTRAINT CK_regle_gestion_dates CHECK (date_fin IS NULL
                                           OR date_fin >= date_debut)
);


GO
CREATE TABLE referentiel.configuration_alerte (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  type_alerte        NVARCHAR (64)   NOT NULL,
  valeur             DECIMAL (18, 4) NULL,
  type_valeur        NVARCHAR (32)   NULL,
  alerte_client      BIT             CONSTRAINT DF_configuration_alerte_client DEFAULT 0 NOT NULL,
  actif              BIT             CONSTRAINT DF_configuration_alerte_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT          NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_configuration_alerte_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_configuration_alerte PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_configuration_alerte_type UNIQUE (type_alerte)
);


GO
-- Séquences de numéros. annee et mois sont vides pour une séquence continue.
CREATE TABLE referentiel.sequence_numerotation (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  code                  NVARCHAR (64)  NOT NULL,
  prefixe               NVARCHAR (16)  NULL,
  suffixe               NVARCHAR (16)  NULL,
  longueur              INT            NULL,
  valeur_min            BIGINT         NULL,
  valeur_max            BIGINT         NULL,
  derniere_valeur       BIGINT         CONSTRAINT DF_sequence_derniere_valeur DEFAULT 0 NOT NULL,
  type_personne         NVARCHAR (2)   NULL,
  annee                 INT            NULL,
  mois                  INT            NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- par.CompteSequence, ElementGenere, Compteur
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_sequence_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_sequence_numerotation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_sequence_numerotation UNIQUE (code, type_personne, annee, mois),
  CONSTRAINT CK_sequence_type_personne CHECK (type_personne IN (N'PP', N'PM')),
  CONSTRAINT CK_sequence_mois CHECK (mois BETWEEN 1 AND 12)
);


GO
-- ---------------------------------------------------------------------------
-- Sociétés et contreparties
-- ---------------------------------------------------------------------------
CREATE TABLE referentiel.societe (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  code                  NVARCHAR (32)  NOT NULL,
  code_banque           NVARCHAR (32)  NULL,
  raison_sociale        NVARCHAR (255) NOT NULL,
  sigle                 NVARCHAR (64)  NULL,
  forme_juridique       NVARCHAR (64)  NULL,
  secteur_activite      NVARCHAR (64)  NULL,
  representant          NVARCHAR (255) NULL,
  fonction_representant NVARCHAR (128) NULL,
  adresse               NVARCHAR (512) NULL,
  telephones            NVARCHAR (128) NULL,
  email                 NVARCHAR (255) NULL,
  site_web              NVARCHAR (255) NULL,
  id_pays               BIGINT         NULL,
  numero_agrement       NVARCHAR (64)  NULL,
  date_agrement         DATE           NULL,
  actif                 BIT            CONSTRAINT DF_societe_actif DEFAULT 1 NOT NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- Societe ou Depositaire
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_societe_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_societe PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_societe_code UNIQUE (code),
  CONSTRAINT FK_societe_pays FOREIGN KEY (id_pays) REFERENCES referentiel.pays (id)
);


GO
CREATE TABLE referentiel.societe_role (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_societe         BIGINT         NOT NULL,
  role               NVARCHAR (32)  NOT NULL, -- société de bourse, banque, teneur de compte, dépositaire, émetteur
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_societe_role_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_societe_role PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_societe_role UNIQUE (id_societe, role),
  CONSTRAINT FK_societe_role_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id)
);


GO
-- id_compte_general : clé étrangère ajoutée dans 26_lot1_compta.sql.
CREATE TABLE referentiel.compte_bancaire_etablissement (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  id_societe            BIGINT         NOT NULL, -- la banque
  numero_compte         NVARCHAR (64)  NOT NULL,
  iban                  NVARCHAR (34)  NULL,
  code_devise           NVARCHAR (3)   CONSTRAINT DF_cpt_bancaire_etab_devise DEFAULT N'XAF' NOT NULL,
  id_compte_general     BIGINT         NULL,
  actif                 BIT            CONSTRAINT DF_cpt_bancaire_etab_actif DEFAULT 1 NOT NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- ComptaBanque ou ComptaRib
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_cpt_bancaire_etab_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_compte_bancaire_etablissement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_compte_bancaire_etablissement UNIQUE (id_societe, numero_compte),
  CONSTRAINT FK_cpt_bancaire_etab_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_cpt_bancaire_etab_devise FOREIGN KEY (code_devise) REFERENCES referentiel.devise (code_iso)
);


GO
-- ---------------------------------------------------------------------------
-- Types et regroupements de clients, de comptes et de documents
-- ---------------------------------------------------------------------------
CREATE TABLE referentiel.type_client (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (32)  NOT NULL,
  libelle            NVARCHAR (255) NOT NULL,
  type_personne      NVARCHAR (2)   NULL,
  prefixe            NVARCHAR (16)  NULL,
  suffixe            NVARCHAR (16)  NULL,
  longueur           INT            NULL,
  zone               NVARCHAR (64)  NULL,
  resident           BIT            NULL,
  id_pays_residence  BIGINT         NULL,
  code_regulateur    NVARCHAR (32)  NULL,
  code_compta        NVARCHAR (32)  NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_type_client_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_type_client PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_type_client_code UNIQUE (code),
  CONSTRAINT FK_type_client_pays FOREIGN KEY (id_pays_residence) REFERENCES referentiel.pays (id),
  CONSTRAINT CK_type_client_type_personne CHECK (type_personne IN (N'PP', N'PM'))
);


GO
CREATE TABLE referentiel.categorie_compte (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (32)  NOT NULL,
  libelle            NVARCHAR (255) NOT NULL,
  type_personne      NVARCHAR (2)   NULL,
  prefixe            NVARCHAR (16)  NULL,
  suffixe            NVARCHAR (16)  NULL,
  longueur           INT            NULL,
  code_regulateur    NVARCHAR (32)  NULL,
  code_compta        NVARCHAR (32)  NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_categorie_compte_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_categorie_compte PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_categorie_compte_code UNIQUE (code),
  CONSTRAINT CK_categorie_compte_type_personne CHECK (type_personne IN (N'PP', N'PM'))
);


GO
CREATE TABLE referentiel.segment_client (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (32)  NOT NULL,
  libelle            NVARCHAR (255) NOT NULL,
  prefixe            NVARCHAR (16)  NULL,
  suffixe            NVARCHAR (16)  NULL,
  longueur           INT            NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_segment_client_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_segment_client PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_segment_client_code UNIQUE (code)
);


GO
CREATE TABLE referentiel.groupe_client (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (32)  NOT NULL,
  libelle            NVARCHAR (255) NOT NULL,
  mode_gestion       NVARCHAR (64)  NULL,
  type_personne      NVARCHAR (2)   NULL,
  actif              BIT            CONSTRAINT DF_groupe_client_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_groupe_client_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_groupe_client PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_groupe_client_code UNIQUE (code),
  CONSTRAINT CK_groupe_client_type_personne CHECK (type_personne IN (N'PP', N'PM'))
);


GO
CREATE TABLE referentiel.type_document (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  code                  NVARCHAR (32)  NOT NULL,
  libelle               NVARCHAR (255) NOT NULL,
  type_personne         NVARCHAR (2)   NULL,
  procuration           BIT            CONSTRAINT DF_type_document_procuration DEFAULT 0 NOT NULL,
  actif                 BIT            CONSTRAINT DF_type_document_actif DEFAULT 1 NOT NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- TypeDocument ou par.KycDocument
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_type_document_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_type_document PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_type_document_code UNIQUE (code),
  CONSTRAINT CK_type_document_type_personne CHECK (type_personne IN (N'PP', N'PM'))
);


GO
CREATE INDEX IX_liste_valeur_domaine
  ON referentiel.liste_valeur(code_domaine, actif);

CREATE INDEX IX_localite_parent
  ON referentiel.localite(id_parent);