-- Lot 1 — referentiel : tiers, clients, intervenants, documents (MODELE_DONNEES_V2.md §5.2)
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
CREATE TABLE referentiel.tiers (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  code                  NVARCHAR (32)  NOT NULL,
  type_tiers            NVARCHAR (2)   NOT NULL,
  nom_ou_raison_sociale NVARCHAR (512) NOT NULL,
  legacy_id_atlantis    BIGINT         NULL, -- Personne.IdPersonne
  cree_le               DATETIME2 (3)  CONSTRAINT DF_tiers_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_tiers PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_tiers_code UNIQUE (code),
  CONSTRAINT CK_tiers_type CHECK (type_tiers IN (N'PP', N'PM'))
);


GO
CREATE TABLE referentiel.tiers_adresse (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_tiers           BIGINT         NOT NULL,
  type_adresse       NVARCHAR (32)  NOT NULL, -- postale, domicile, professionnelle, siège
  adresse            NVARCHAR (512) NULL,
  code_postal        NVARCHAR (32)  NULL,
  id_localite        BIGINT         NULL,
  id_pays            BIGINT         NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_tiers_adresse_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_tiers_adresse PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_tiers_adresse_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id),
  CONSTRAINT FK_tiers_adresse_localite FOREIGN KEY (id_localite) REFERENCES referentiel.localite (id),
  CONSTRAINT FK_tiers_adresse_pays FOREIGN KEY (id_pays) REFERENCES referentiel.pays (id)
);


GO
CREATE TABLE referentiel.tiers_contact (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_tiers           BIGINT         NOT NULL,
  type_contact       NVARCHAR (32)  NOT NULL, -- téléphone, e-mail, fax
  valeur             NVARCHAR (255) NOT NULL,
  rang               INT            NULL,
  principal          BIT            CONSTRAINT DF_tiers_contact_principal DEFAULT 0 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_tiers_contact_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_tiers_contact PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_tiers_contact_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id)
);


GO
-- Un tiers a au plus un rôle client.
CREATE TABLE referentiel.client (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_tiers           BIGINT         NOT NULL,
  numero_client      NVARCHAR (50)  NOT NULL,
  id_type_client     BIGINT         NULL,
  categorie_client   NVARCHAR (64)  NULL,
  id_groupe_client   BIGINT         NULL,
  zone               NVARCHAR (64)  NULL,
  resident           BIT            NULL,
  id_pays_residence  BIGINT         NULL,
  id_commercial      BIGINT         NULL,
  statut             NVARCHAR (32)  CONSTRAINT DF_client_statut DEFAULT N'ACTIF' NOT NULL,
  memo               NVARCHAR (MAX) NULL,
  legacy_id_atlantis BIGINT         NULL, -- Client.IdClient
  cree_le            DATETIME2 (3)  CONSTRAINT DF_client_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_client PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_client_tiers UNIQUE (id_tiers),
  CONSTRAINT UQ_client_numero UNIQUE (numero_client),
  CONSTRAINT FK_client_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id),
  CONSTRAINT FK_client_type_client FOREIGN KEY (id_type_client) REFERENCES referentiel.type_client (id),
  CONSTRAINT FK_client_groupe FOREIGN KEY (id_groupe_client) REFERENCES referentiel.groupe_client (id),
  CONSTRAINT FK_client_pays_residence FOREIGN KEY (id_pays_residence) REFERENCES referentiel.pays (id),
  CONSTRAINT FK_client_commercial FOREIGN KEY (id_commercial) REFERENCES securite.utilisateur (id)
);


GO
-- État civil. Rattaché au tiers, pas au client, pour servir aussi aux intervenants
-- (mandataire, cotitulaire, bénéficiaire effectif) qui ne sont pas clients.
CREATE TABLE referentiel.client_personne_physique (
  id_tiers               BIGINT         NOT NULL,
  civilite               NVARCHAR (64)  NULL,
  nom                    NVARCHAR (350) NOT NULL,
  prenom                 NVARCHAR (350) NULL,
  nom_jeune_fille        NVARCHAR (350) NULL,
  date_naissance         DATE           NULL,
  lieu_naissance         NVARCHAR (255) NULL,
  nationalite            NVARCHAR (64)  NULL,
  situation_matrimoniale NVARCHAR (64)  NULL,
  regime_matrimonial     NVARCHAR (64)  NULL,
  nombre_enfants         INT            NULL,
  nom_conjoint           NVARCHAR (350) NULL,
  niu                    NVARCHAR (64)  NULL,
  langue                 NVARCHAR (64)  NULL,
  cree_le                DATETIME2 (3)  CONSTRAINT DF_client_pp_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par               NVARCHAR (128) NULL,
  modifie_le             DATETIME2 (3)  NULL,
  modifie_par            NVARCHAR (128) NULL,
  CONSTRAINT PK_client_personne_physique PRIMARY KEY CLUSTERED (id_tiers),
  CONSTRAINT FK_client_pp_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id)
);


GO
CREATE TABLE referentiel.client_personne_morale (
  id_tiers            BIGINT         NOT NULL,
  raison_sociale      NVARCHAR (512) NOT NULL,
  forme_juridique     NVARCHAR (64)  NULL,
  rccm                NVARCHAR (64)  NULL,
  numero_contribuable NVARCHAR (64)  NULL,
  niu                 NVARCHAR (64)  NULL,
  date_creation       DATE           NULL,
  nationalite         NVARCHAR (64)  NULL,
  cree_le             DATETIME2 (3)  CONSTRAINT DF_client_pm_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par            NVARCHAR (128) NULL,
  modifie_le          DATETIME2 (3)  NULL,
  modifie_par         NVARCHAR (128) NULL,
  CONSTRAINT PK_client_personne_morale PRIMARY KEY CLUSTERED (id_tiers),
  CONSTRAINT FK_client_pm_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id)
);


GO
CREATE TABLE referentiel.piece_identite (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_tiers           BIGINT         NOT NULL,
  type_piece         NVARCHAR (64)  NULL,
  numero             NVARCHAR (64)  NULL,
  date_delivrance    DATE           NULL,
  date_expiration    DATE           NULL,
  etablie_par        NVARCHAR (255) NULL,
  lieu_etablissement NVARCHAR (255) NULL,
  statut             NVARCHAR (32)  NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_piece_identite_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_piece_identite PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_piece_identite_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id)
);


GO
CREATE TABLE referentiel.client_profession (
  id                      BIGINT         IDENTITY (1, 1) NOT NULL,
  id_client               BIGINT         NOT NULL,
  type_profession         NVARCHAR (64)  NULL,
  profession              NVARCHAR (255) NULL,
  secteur_activite        NVARCHAR (64)  NULL,
  fonction                NVARCHAR (255) NULL,
  employeur               NVARCHAR (255) NULL,
  adresse_employeur       NVARCHAR (512) NULL,
  type_acteur_marche      NVARCHAR (64)  NULL,
  dirigeant_societe_cotee BIT            NULL,
  controle_societe        NVARCHAR (255) NULL,
  legacy_id_atlantis      BIGINT         NULL,
  cree_le                 DATETIME2 (3)  CONSTRAINT DF_client_profession_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                NVARCHAR (128) NULL,
  modifie_le              DATETIME2 (3)  NULL,
  modifie_par             NVARCHAR (128) NULL,
  CONSTRAINT PK_client_profession PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_client_profession_client UNIQUE (id_client),
  CONSTRAINT FK_client_profession_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id)
);


GO
CREATE TABLE referentiel.client_situation_financiere (
  id                       BIGINT          IDENTITY (1, 1) NOT NULL,
  id_client                BIGINT          NOT NULL,
  revenu_annuel            DECIMAL (18, 4) NULL,
  tranche_revenu           NVARCHAR (64)   NULL,
  tranche_chiffre_affaires NVARCHAR (64)   NULL,
  peut_epargner            BIT             NULL,
  mode_epargne             NVARCHAR (64)   NULL,
  montant_epargne          DECIMAL (18, 4) NULL,
  possede_compte_titre     BIT             NULL,
  est_mandate              BIT             NULL,
  est_fiducie              BIT             NULL,
  origine_fonds            NVARCHAR (64)   NULL,
  origine_fonds_autre      NVARCHAR (255)  NULL,
  legacy_id_atlantis       BIGINT          NULL,
  cree_le                  DATETIME2 (3)   CONSTRAINT DF_client_sit_fin_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                 NVARCHAR (128)  NULL,
  modifie_le               DATETIME2 (3)   NULL,
  modifie_par              NVARCHAR (128)  NULL,
  CONSTRAINT PK_client_situation_financiere PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_client_situation_financiere_client UNIQUE (id_client),
  CONSTRAINT FK_client_sit_fin_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id)
);


GO
CREATE TABLE referentiel.client_kyc (
  id                        BIGINT         IDENTITY (1, 1) NOT NULL,
  id_client                 BIGINT         NOT NULL,
  ppe                       BIT            CONSTRAINT DF_client_kyc_ppe DEFAULT 0 NOT NULL,
  fonction_ppe              NVARCHAR (255) NULL,
  date_debut_ppe            DATE           NULL,
  date_fin_ppe              DATE           NULL,
  proche_ppe                BIT            CONSTRAINT DF_client_kyc_proche_ppe DEFAULT 0 NOT NULL,
  nom_proche                NVARCHAR (350) NULL,
  lien_proche               NVARCHAR (64)  NULL,
  fonction_proche           NVARCHAR (255) NULL,
  deja_sanctionne           BIT            CONSTRAINT DF_client_kyc_sanctionne DEFAULT 0 NOT NULL,
  categorie_fatca           NVARCHAR (64)  NULL,
  id_pays_correspondance    BIGINT         NULL,
  id_pays_provenance_fonds  BIGINT         NULL,
  id_pays_destination_fonds BIGINT         NULL,
  mode_entree_relation      NVARCHAR (64)  NULL,
  modalite_entree_relation  NVARCHAR (255) NULL,
  date_entree_relation      DATE           NULL,
  date_maj_kyc              DATE           NULL,
  autre_information         NVARCHAR (MAX) NULL,
  legacy_id_atlantis        BIGINT         NULL,
  cree_le                   DATETIME2 (3)  CONSTRAINT DF_client_kyc_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                  NVARCHAR (128) NULL,
  modifie_le                DATETIME2 (3)  NULL,
  modifie_par               NVARCHAR (128) NULL,
  CONSTRAINT PK_client_kyc PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_client_kyc_client UNIQUE (id_client),
  CONSTRAINT FK_client_kyc_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_client_kyc_pays_correspondance FOREIGN KEY (id_pays_correspondance) REFERENCES referentiel.pays (id),
  CONSTRAINT FK_client_kyc_pays_provenance FOREIGN KEY (id_pays_provenance_fonds) REFERENCES referentiel.pays (id),
  CONSTRAINT FK_client_kyc_pays_destination FOREIGN KEY (id_pays_destination_fonds) REFERENCES referentiel.pays (id)
);


GO
-- Personne liée à un client ou à un compte. id_compte_titre : clé étrangère ajoutée dans
-- 23_lot1_tenue_comptes.sql.
CREATE TABLE referentiel.intervenant (
  id                    BIGINT          IDENTITY (1, 1) NOT NULL,
  id_tiers              BIGINT          NOT NULL,
  id_client             BIGINT          NULL,
  id_compte_titre       BIGINT          NULL,
  role                  NVARCHAR (32)   NOT NULL, -- cotitulaire, mandataire, représentant légal, signataire, bénéficiaire effectif, ayant droit
  pourcentage_detention DECIMAL (9, 4)  NULL,
  plafond_signature     DECIMAL (18, 4) NULL,
  pouvoir               NVARCHAR (255)  NULL,
  date_debut            DATE            NULL,
  date_fin              DATE            NULL,
  legacy_table_atlantis NVARCHAR (64)   NULL, -- CompteCotitulaire ou CompteMandataire
  legacy_id_atlantis    BIGINT          NULL,
  cree_le               DATETIME2 (3)   CONSTRAINT DF_intervenant_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128)  NULL,
  modifie_le            DATETIME2 (3)   NULL,
  modifie_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_intervenant PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_intervenant_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id),
  CONSTRAINT FK_intervenant_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT CK_intervenant_rattachement CHECK (id_client IS NOT NULL
                                                OR id_compte_titre IS NOT NULL),
  CONSTRAINT CK_intervenant_pourcentage CHECK (pourcentage_detention BETWEEN 0 AND 100)
);


GO
CREATE TABLE referentiel.apporteur_affaires (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  nom                NVARCHAR (255) NOT NULL,
  prenom             NVARCHAR (255) NULL,
  id_societe         BIGINT         NULL,
  id_groupe_client   BIGINT         NULL,
  adresse            NVARCHAR (512) NULL,
  telephones         NVARCHAR (128) NULL,
  email              NVARCHAR (255) NULL,
  actif              BIT            CONSTRAINT DF_apporteur_affaires_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_apporteur_affaires_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_apporteur_affaires PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_apporteur_affaires_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_apporteur_affaires_groupe FOREIGN KEY (id_groupe_client) REFERENCES referentiel.groupe_client (id)
);


GO
CREATE TABLE referentiel.emetteur (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_societe         BIGINT         NOT NULL,
  type_emetteur      NVARCHAR (64)  NULL,
  secteur_activite   NVARCHAR (64)  NULL,
  id_pays            BIGINT         NULL,
  legacy_id_atlantis BIGINT         NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_emetteur_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_emetteur PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_emetteur_societe UNIQUE (id_societe),
  CONSTRAINT FK_emetteur_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_emetteur_pays FOREIGN KEY (id_pays) REFERENCES referentiel.pays (id)
);


GO
CREATE TABLE referentiel.type_document_exigence (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  id_type_document      BIGINT         NOT NULL,
  type_personne         NVARCHAR (2)   NULL,
  type_compte           NVARCHAR (64)  NULL,
  obligatoire           BIT            CONSTRAINT DF_type_document_exigence_obligatoire DEFAULT 1 NOT NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- TypePersonneDocument
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_type_document_exigence_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_type_document_exigence PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_type_document_exigence UNIQUE (id_type_document, type_personne, type_compte),
  CONSTRAINT FK_type_document_exigence_type FOREIGN KEY (id_type_document) REFERENCES referentiel.type_document (id),
  CONSTRAINT CK_type_document_exigence_type_personne CHECK (type_personne IN (N'PP', N'PM'))
);


GO
-- Table documentaire générique (EXD-016) : type_entite + id_entite désignent la ligne à laquelle le
-- document est rattaché (tiers, client, compte titres, opération, facture…).
CREATE TABLE referentiel.document (
  id                    BIGINT          IDENTITY (1, 1) NOT NULL,
  type_entite           NVARCHAR (64)   NOT NULL,
  id_entite             BIGINT          NOT NULL,
  id_type_document      BIGINT          NULL,
  nom_fichier           NVARCHAR (255)  NULL,
  chemin_fichier        NVARCHAR (1000) NULL,
  taille                BIGINT          NULL,
  empreinte             NVARCHAR (128)  NULL,
  date_document         DATE            NULL,
  date_fin_validite     DATE            NULL,
  reference_piece       NVARCHAR (128)  NULL,
  date_reception        DATE            NULL,
  depose_par            BIGINT          NULL,
  observations          NVARCHAR (MAX)  NULL,
  legacy_table_atlantis NVARCHAR (64)   NULL, -- PersonnePhoto
  legacy_id_atlantis    BIGINT          NULL,
  cree_le               DATETIME2 (3)   CONSTRAINT DF_document_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128)  NULL,
  modifie_le            DATETIME2 (3)   NULL,
  modifie_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_document PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_document_type FOREIGN KEY (id_type_document) REFERENCES referentiel.type_document (id),
  CONSTRAINT FK_document_depose_par FOREIGN KEY (depose_par) REFERENCES securite.utilisateur (id)
);


GO
CREATE TABLE referentiel.profil_investissement_allocation (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  profil_investissement NVARCHAR (64)  NOT NULL,
  type_titre            NVARCHAR (64)  NOT NULL,
  valeur                DECIMAL (9, 4) NOT NULL, -- pourcentage cible
  legacy_table_atlantis NVARCHAR (64)  NULL,
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_profil_inv_allocation_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_profil_investissement_allocation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_profil_investissement_allocation UNIQUE (profil_investissement, type_titre)
);


GO
CREATE INDEX IX_tiers_legacy
  ON referentiel.tiers(legacy_id_atlantis) WHERE legacy_id_atlantis IS NOT NULL;

CREATE INDEX IX_client_legacy
  ON referentiel.client(legacy_id_atlantis) WHERE legacy_id_atlantis IS NOT NULL;

CREATE INDEX IX_tiers_adresse_tiers
  ON referentiel.tiers_adresse(id_tiers);

CREATE INDEX IX_tiers_contact_tiers
  ON referentiel.tiers_contact(id_tiers);

CREATE INDEX IX_piece_identite_tiers
  ON referentiel.piece_identite(id_tiers);

CREATE INDEX IX_intervenant_tiers
  ON referentiel.intervenant(id_tiers);

CREATE INDEX IX_intervenant_client
  ON referentiel.intervenant(id_client);

CREATE INDEX IX_intervenant_compte
  ON referentiel.intervenant(id_compte_titre);

CREATE INDEX IX_document_entite
  ON referentiel.document(type_entite, id_entite);