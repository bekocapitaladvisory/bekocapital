-- Lot 1 — referentiel : instruments, tableaux d'amortissement, cours (MODELE_DONNEES_V2.md §5.1 et §5.3)
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
CREATE TABLE referentiel.titre (
  id                     BIGINT          IDENTITY (1, 1) NOT NULL,
  code                   NVARCHAR (50)   NOT NULL, -- symbole
  code_isin              NVARCHAR (50)   NULL,
  code_interne           NVARCHAR (50)   NULL,
  libelle                NVARCHAR (255)  NOT NULL,
  type_titre             NVARCHAR (64)   NOT NULL,
  categorie_titre        NVARCHAR (64)   NULL,
  id_emetteur            BIGINT          NULL,
  id_marche              BIGINT          NULL,
  id_societe_depositaire BIGINT          NULL,
  code_devise            NVARCHAR (3)    CONSTRAINT DF_titre_devise DEFAULT N'XAF' NOT NULL,
  valeur_nominale        DECIMAL (18, 6) NULL,
  cours_souscription     DECIMAL (18, 6) NULL,
  est_cote               BIT             CONSTRAINT DF_titre_est_cote DEFAULT 0 NOT NULL,
  est_facture            BIT             CONSTRAINT DF_titre_est_facture DEFAULT 1 NOT NULL,
  conserve_depositaire   BIT             CONSTRAINT DF_titre_conserve_depositaire DEFAULT 1 NOT NULL,
  titre_prive            BIT             CONSTRAINT DF_titre_prive DEFAULT 0 NOT NULL,
  mode_cotation          NVARCHAR (64)   NULL,
  date_emission          DATE            NULL,
  date_insertion         DATE            NULL,
  date_cotation          DATE            NULL,
  date_fin               DATE            NULL,
  id_titre_sous_jacent   BIGINT          NULL,
  statut                 NVARCHAR (32)   CONSTRAINT DF_titre_statut DEFAULT N'ACTIF' NOT NULL,
  radie_le               DATE            NULL,
  legacy_id_atlantis     BIGINT          NULL, -- Titre.IdTitre
  cree_le                DATETIME2 (3)   CONSTRAINT DF_titre_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par               NVARCHAR (128)  NULL,
  modifie_le             DATETIME2 (3)   NULL,
  modifie_par            NVARCHAR (128)  NULL,
  CONSTRAINT PK_titre PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_titre_code UNIQUE (code),
  CONSTRAINT FK_titre_emetteur FOREIGN KEY (id_emetteur) REFERENCES referentiel.emetteur (id),
  CONSTRAINT FK_titre_marche FOREIGN KEY (id_marche) REFERENCES referentiel.marche (id),
  CONSTRAINT FK_titre_depositaire FOREIGN KEY (id_societe_depositaire) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_titre_devise FOREIGN KEY (code_devise) REFERENCES referentiel.devise (code_iso),
  CONSTRAINT FK_titre_sous_jacent FOREIGN KEY (id_titre_sous_jacent) REFERENCES referentiel.titre (id)
);


GO
CREATE TABLE referentiel.titre_obligataire (
  id_titre                 BIGINT          NOT NULL,
  type_marche              NVARCHAR (64)   NULL,
  mode_amortissement       NVARCHAR (64)   NULL,
  type_coupon              NVARCHAR (64)   NULL,
  taux_brut                DECIMAL (12, 6) NULL,
  taux_net                 DECIMAL (12, 6) NULL,
  taux_ircm                DECIMAL (12, 6) NULL,
  base_calcul_interets     NVARCHAR (32)   NULL, -- DEC-10 : propre à chaque titre
  periodicite              NVARCHAR (32)   NULL,
  nombre_periodes          INT             NULL,
  nombre_differes          INT             NULL,
  type_differe             NVARCHAR (32)   NULL, -- PARTIEL (intérêts payés) ou TOTAL (intérêts capitalisés), RGM-136/137
  repartition_amortissement NVARCHAR (16)  NULL, -- annuités constantes : NOMINAL ou QUANTITE (RGM-139)
  montant_emis             DECIMAL (20, 4) NULL,
  date_jouissance          DATE            NULL,
  date_echeance            DATE            NULL,
  date_debut_souscription  DATE            NULL,
  date_limite_souscription DATE            NULL,
  base_generation_tableau  NVARCHAR (32)   NULL,
  decote                   DECIMAL (18, 6) NULL,
  volume_min               DECIMAL (18, 6) NULL,
  volume_max               DECIMAL (18, 6) NULL,
  valeur_nominale_amortie  DECIMAL (18, 6) NULL,
  echue                    BIT             CONSTRAINT DF_titre_obligataire_echue DEFAULT 0 NOT NULL,
  legacy_id_atlantis       BIGINT          NULL, -- Obligation.IdObligation
  cree_le                  DATETIME2 (3)   CONSTRAINT DF_titre_obligataire_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                 NVARCHAR (128)  NULL,
  modifie_le               DATETIME2 (3)   NULL,
  modifie_par              NVARCHAR (128)  NULL,
  CONSTRAINT PK_titre_obligataire PRIMARY KEY CLUSTERED (id_titre),
  CONSTRAINT FK_titre_obligataire_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT CK_titre_obligataire_type_differe CHECK (type_differe IN (N'PARTIEL', N'TOTAL')),
  CONSTRAINT CK_titre_obligataire_repartition CHECK (repartition_amortissement IN (N'NOMINAL', N'QUANTITE'))
);


GO
CREATE TABLE referentiel.titre_bon (
  id_titre             BIGINT          NOT NULL,
  montant_emis         DECIMAL (20, 4) NULL,
  duree_jours          INT             NULL,
  taux_interet         DECIMAL (12, 6) NULL,
  convention_taux      NVARCHAR (16)   NULL,
  date_debut           DATE            NULL,
  date_fin             DATE            NULL,
  base_calcul_interets NVARCHAR (32)   NULL,
  legacy_id_atlantis   BIGINT          NULL, -- Bon.IdBon
  cree_le              DATETIME2 (3)   CONSTRAINT DF_titre_bon_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par             NVARCHAR (128)  NULL,
  modifie_le           DATETIME2 (3)   NULL,
  modifie_par          NVARCHAR (128)  NULL,
  CONSTRAINT PK_titre_bon PRIMARY KEY CLUSTERED (id_titre),
  CONSTRAINT FK_titre_bon_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT CK_titre_bon_convention CHECK (convention_taux IN (N'PRECOMPTE', N'IN_FINE'))
);


GO
-- id_opcvm : fonds géré par la société ; clé étrangère vers gestion.opcvm ajoutée au lot 6.
CREATE TABLE referentiel.titre_opcvm (
  id_titre               BIGINT          NOT NULL,
  type_fonds             NVARCHAR (64)   NULL,
  taux_droit_entree      DECIMAL (12, 6) NULL,
  taux_droit_sortie      DECIMAL (12, 6) NULL,
  taux_commission_entree DECIMAL (12, 6) NULL,
  taux_commission_sortie DECIMAL (12, 6) NULL,
  vl_depart              DECIMAL (18, 6) NULL,
  id_opcvm               BIGINT          NULL,
  legacy_id_atlantis     BIGINT          NULL, -- Fcp.IdFcp
  cree_le                DATETIME2 (3)   CONSTRAINT DF_titre_opcvm_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par               NVARCHAR (128)  NULL,
  modifie_le             DATETIME2 (3)   NULL,
  modifie_par            NVARCHAR (128)  NULL,
  CONSTRAINT PK_titre_opcvm PRIMARY KEY CLUSTERED (id_titre),
  CONSTRAINT FK_titre_opcvm_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id)
);


GO
CREATE TABLE referentiel.titre_dat (
  id_titre           BIGINT          NOT NULL,
  montant            DECIMAL (18, 4) NULL,
  duree              INT             NULL,
  date_jouissance    DATE            NULL,
  legacy_id_atlantis BIGINT          NULL, -- Dat.IdDat
  cree_le            DATETIME2 (3)   CONSTRAINT DF_titre_dat_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_titre_dat PRIMARY KEY CLUSTERED (id_titre),
  CONSTRAINT FK_titre_dat_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id)
);


GO
CREATE TABLE referentiel.titre_emission (
  id             BIGINT          IDENTITY (1, 1) NOT NULL,
  id_titre       BIGINT          NOT NULL,
  date_operation DATE            NOT NULL,
  quantite       DECIMAL (18, 6) NOT NULL,
  prix_emission  DECIMAL (18, 6) NULL,
  cree_le        DATETIME2 (3)   CONSTRAINT DF_titre_emission_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par       NVARCHAR (128)  NULL,
  modifie_le     DATETIME2 (3)   NULL,
  modifie_par    NVARCHAR (128)  NULL,
  CONSTRAINT PK_titre_emission PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_titre_emission_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id)
);


GO
-- Tableau d'amortissement versionné : un seul tableau validé par titre ; un tableau figé ne se modifie
-- plus, il se remplace par une nouvelle version (RGM-131 à RGM-145).
CREATE TABLE referentiel.titre_tableau_amortissement (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_titre           BIGINT         NOT NULL,
  version            INT            NOT NULL,
  statut             NVARCHAR (16)  CONSTRAINT DF_tableau_amortissement_statut DEFAULT N'BROUILLON' NOT NULL,
  mode_amortissement NVARCHAR (64)  NULL,
  base_generation    NVARCHAR (32)  NULL,
  motif              NVARCHAR (500) NULL,
  genere_par         BIGINT         NULL,
  valide_par         BIGINT         NULL,
  valide_le          DATETIME2 (3)  NULL,
  fige               BIT            CONSTRAINT DF_tableau_amortissement_fige DEFAULT 0 NOT NULL,
  cree_le            DATETIME2 (3)  CONSTRAINT DF_tableau_amortissement_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_titre_tableau_amortissement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_titre_tableau_amortissement UNIQUE (id_titre, version),
  CONSTRAINT FK_tableau_amortissement_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_tableau_amortissement_genere_par FOREIGN KEY (genere_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_tableau_amortissement_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_tableau_amortissement_statut CHECK (statut IN (N'BROUILLON', N'VALIDE', N'REMPLACE'))
);


GO
CREATE UNIQUE INDEX UX_tableau_amortissement_valide
  ON referentiel.titre_tableau_amortissement(id_titre) WHERE statut = N'VALIDE';


GO
CREATE TABLE referentiel.titre_echeancier (
  id                       BIGINT          IDENTITY (1, 1) NOT NULL,
  id_tableau_amortissement BIGINT          NOT NULL,
  numero                   INT             NOT NULL,
  date_echeance            DATE            NOT NULL,
  type_periode             NVARCHAR (32)   NULL,
  nombre_titres            DECIMAL (18, 6) NULL,
  titres_amortis           DECIMAL (18, 6) NULL,
  valeur_nominale          DECIMAL (18, 6) NULL,
  capital_debut            DECIMAL (20, 4) NULL,
  interets                 DECIMAL (20, 4) NULL,
  interets_capitalises     DECIMAL (20, 4) NULL,
  capital_rembourse        DECIMAL (20, 4) NULL,
  annuite                  DECIMAL (20, 4) NULL,
  capital_restant          DECIMAL (20, 4) NULL,
  rembourse                BIT             CONSTRAINT DF_titre_echeancier_rembourse DEFAULT 0 NOT NULL,
  legacy_table_atlantis    NVARCHAR (64)   NULL, -- Echeance ou sgi.TableauAmortissement
  legacy_id_atlantis       BIGINT          NULL,
  cree_le                  DATETIME2 (3)   CONSTRAINT DF_titre_echeancier_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                 NVARCHAR (128)  NULL,
  modifie_le               DATETIME2 (3)   NULL,
  modifie_par              NVARCHAR (128)  NULL,
  CONSTRAINT PK_titre_echeancier PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_titre_echeancier UNIQUE (id_tableau_amortissement, numero),
  CONSTRAINT FK_titre_echeancier_tableau FOREIGN KEY (id_tableau_amortissement) REFERENCES referentiel.titre_tableau_amortissement (id)
);


GO
CREATE TABLE referentiel.cours_titre (
  id                        BIGINT          IDENTITY (1, 1) NOT NULL,
  id_titre                  BIGINT          NOT NULL,
  id_seance                 BIGINT          NOT NULL,
  cours_ouverture           DECIMAL (18, 6) NULL,
  cours_cloture             DECIMAL (18, 6) NULL,
  cours_cloture_pourcentage DECIMAL (12, 6) NULL, -- obligations : cours en pourcentage du nominal, tel que saisi
  cours_haut                DECIMAL (18, 6) NULL,
  cours_bas                 DECIMAL (18, 6) NULL,
  variation                 DECIMAL (12, 6) NULL,
  volume                    DECIMAL (18, 6) NULL,
  capitalisation            DECIMAL (22, 4) NULL,
  source                    NVARCHAR (32)   NULL,
  valide                    BIT             CONSTRAINT DF_cours_titre_valide DEFAULT 0 NOT NULL,
  valide_par                BIGINT          NULL,
  valide_le                 DATETIME2 (3)   NULL,
  legacy_id_atlantis        BIGINT          NULL, -- Cour.IdCour
  cree_le                   DATETIME2 (3)   CONSTRAINT DF_cours_titre_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                  NVARCHAR (128)  NULL,
  modifie_le                DATETIME2 (3)   NULL,
  modifie_par               NVARCHAR (128)  NULL,
  CONSTRAINT PK_cours_titre PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_cours_titre UNIQUE (id_titre, id_seance),
  CONSTRAINT FK_cours_titre_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_cours_titre_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_cours_titre_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id)
);


GO
CREATE TABLE referentiel.valeur_liquidative (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_titre           BIGINT          NOT NULL,
  id_seance          BIGINT          NOT NULL,
  valeur_liquidative DECIMAL (18, 6) NOT NULL,
  source             NVARCHAR (32)   NULL,
  valide             BIT             CONSTRAINT DF_valeur_liquidative_valide DEFAULT 0 NOT NULL,
  legacy_id_atlantis BIGINT          NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_valeur_liquidative_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_valeur_liquidative PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_valeur_liquidative UNIQUE (id_titre, id_seance),
  CONSTRAINT FK_valeur_liquidative_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_valeur_liquidative_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id)
);


GO
CREATE TABLE referentiel.cours_change (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  code_devise_source NVARCHAR (3)    NOT NULL,
  code_devise_cible  NVARCHAR (3)    NOT NULL,
  id_seance          BIGINT          NOT NULL,
  taux               DECIMAL (18, 8) NOT NULL,
  source             NVARCHAR (32)   NULL,
  legacy_id_atlantis BIGINT          NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_cours_change_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_cours_change PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_cours_change UNIQUE (code_devise_source, code_devise_cible, id_seance),
  CONSTRAINT FK_cours_change_source FOREIGN KEY (code_devise_source) REFERENCES referentiel.devise (code_iso),
  CONSTRAINT FK_cours_change_cible FOREIGN KEY (code_devise_cible) REFERENCES referentiel.devise (code_iso),
  CONSTRAINT FK_cours_change_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT CK_cours_change_taux CHECK (taux > 0)
);


GO
CREATE INDEX IX_titre_legacy
  ON referentiel.titre(legacy_id_atlantis) WHERE legacy_id_atlantis IS NOT NULL;

CREATE INDEX IX_titre_isin
  ON referentiel.titre(code_isin) WHERE code_isin IS NOT NULL;

CREATE INDEX IX_titre_emission_titre
  ON referentiel.titre_emission(id_titre, date_operation);

CREATE INDEX IX_cours_titre_seance
  ON referentiel.cours_titre(id_seance);