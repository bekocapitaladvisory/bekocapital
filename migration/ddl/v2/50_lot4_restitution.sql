-- Lot 4 — restitution : résumé de séance, bibliothèque d'états, éditions archivées, envois par courriel
-- (MODELE_DONNEES_V2.md §5.5 et §5.14).
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
-- Résumé de séance (EXF-102, RGM-013) : pièce justificative de la journée, un par séance.
-- Générer crée ou recrée les lignes ; valider fige le résumé ; annuler la validation le rouvre.
-- id_document : fichier du résumé édité, conservé pour être réédité à l'identique.
CREATE TABLE tenue.seance_resume (
  id          BIGINT         IDENTITY (1, 1) NOT NULL,
  id_seance   BIGINT         NOT NULL,
  statut      NVARCHAR (32)  CONSTRAINT DF_seance_resume_statut DEFAULT N'GENERE' NOT NULL,
  genere_le   DATETIME2 (3)  CONSTRAINT DF_seance_resume_genere_le DEFAULT SYSUTCDATETIME() NOT NULL,
  genere_par  BIGINT         NULL,
  valide_par  BIGINT         NULL,
  valide_le   DATETIME2 (3)  NULL,
  id_document BIGINT         NULL,
  cree_le     DATETIME2 (3)  CONSTRAINT DF_seance_resume_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par    NVARCHAR (128) NULL,
  modifie_le  DATETIME2 (3)  NULL,
  modifie_par NVARCHAR (128) NULL,
  CONSTRAINT PK_seance_resume PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_seance_resume_seance UNIQUE (id_seance),
  CONSTRAINT FK_seance_resume_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_seance_resume_genere_par FOREIGN KEY (genere_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_seance_resume_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_seance_resume_document FOREIGN KEY (id_document) REFERENCES referentiel.document (id),
  CONSTRAINT CK_seance_resume_statut CHECK (statut IN (N'GENERE', N'VALIDE')),
  CONSTRAINT CK_seance_resume_validation CHECK ((statut = N'VALIDE'
                                                 AND valide_le IS NOT NULL)
                                                OR (statut = N'GENERE'
                                                    AND valide_le IS NULL
                                                    AND valide_par IS NULL))
);


GO
-- Lignes du résumé, par rubrique (courtage, ordres, mouvements, comptes…). Le libellé est copié sur la
-- ligne : le résumé reste lisible tel qu'il a été produit, même si la liste RESUME_SEANCE_LIGNE change.
--   nombre : nombre d'objets ; montant : leur montant ; nombre_clients : clients concernés.
CREATE TABLE tenue.seance_resume_ligne (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_seance_resume   BIGINT          NOT NULL,
  rubrique           NVARCHAR (64)   NOT NULL,
  code_ligne         NVARCHAR (64)   NOT NULL, -- liste RESUME_SEANCE_LIGNE
  libelle            NVARCHAR (255)  NOT NULL,
  ordre              INT             NULL,
  nombre             BIGINT          NULL,
  montant            DECIMAL (18, 4) NULL,
  nombre_clients     INT             NULL,
  legacy_id_atlantis BIGINT          NULL, -- JourneeResume.IdJourneeResume
  cree_le            DATETIME2 (3)   CONSTRAINT DF_seance_resume_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_seance_resume_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_seance_resume_ligne UNIQUE (id_seance_resume, code_ligne),
  CONSTRAINT FK_seance_resume_ligne_resume FOREIGN KEY (id_seance_resume) REFERENCES tenue.seance_resume (id),
  CONSTRAINT CK_seance_resume_ligne_nombres CHECK (nombre >= 0
                                                   AND nombre_clients >= 0)
);


GO
-- Un résumé validé est figé (RGM-013) : ses lignes ne s'ajoutent, ne se modifient ni ne se suppriment.
CREATE TRIGGER tenue.TR_seance_resume_ligne_fige
  ON tenue.seance_resume_ligne
  AFTER INSERT, UPDATE, DELETE
  AS BEGIN
       SET NOCOUNT ON;
       IF EXISTS (SELECT 1
                  FROM   tenue.seance_resume AS r
                  WHERE  r.statut = N'VALIDE'
                         AND (r.id IN (SELECT i.id_seance_resume
                                       FROM   inserted AS i)
                              OR r.id IN (SELECT d.id_seance_resume
                                          FROM   deleted AS d)))
         THROW 51000, N'tenue.seance_resume_ligne : le résumé de séance est validé, ses lignes sont figées (RGM-013).', 1;
     END


GO
-- Bibliothèque d'états (EXF-260 à EXF-263, EXF-360). domaine : panneau de la bibliothèque (clients, mouvements,
-- ordres, transactions, portefeuille, états réglementaires…). modele : nom du gabarit d'édition.
-- envoyable : l'état peut être joint à un courriel (RGM-076). reglementaire : régénérable à l'identique (CNF-004).
CREATE TABLE reporting.etat (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (64)   NOT NULL,
  nom                NVARCHAR (255)  NOT NULL,
  domaine            NVARCHAR (64)   NULL, -- liste DOMAINE_ETAT
  description        NVARCHAR (1000) NULL,
  modele             NVARCHAR (255)  NULL,
  envoyable          BIT             CONSTRAINT DF_etat_envoyable DEFAULT 0 NOT NULL,
  reglementaire      BIT             CONSTRAINT DF_etat_reglementaire DEFAULT 0 NOT NULL,
  ordre              INT             NULL,
  actif              BIT             CONSTRAINT DF_etat_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT          NULL, -- MailRapport.IdMailRapport
  cree_le            DATETIME2 (3)   CONSTRAINT DF_etat_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_etat PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_etat_code UNIQUE (code)
);


GO
-- Paramètres demandés à l'édition d'un état (date de séance, période, numéro de compte…).
CREATE TABLE reporting.etat_parametre (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  id_etat            BIGINT         NOT NULL,
  nom                NVARCHAR (64)  NOT NULL,
  libelle            NVARCHAR (255) NULL,
  type_valeur        NVARCHAR (32)  NOT NULL,
  ordre              INT            NULL,
  legacy_id_atlantis BIGINT         NULL, -- MailRapportParametre.IdMailRapportParametre
  cree_le            DATETIME2 (3)  CONSTRAINT DF_etat_parametre_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_etat_parametre PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_etat_parametre UNIQUE (id_etat, nom),
  CONSTRAINT FK_etat_parametre_etat FOREIGN KEY (id_etat) REFERENCES reporting.etat (id),
  CONSTRAINT CK_etat_parametre_type CHECK (type_valeur IN (N'DATE', N'NOMBRE', N'TEXTE'))
);


GO
-- Édition : un état généré et archivé (CNF-004, EXD-036, EXF-265). En ajout seul : une édition ne se
-- modifie ni ne se supprime. Le fichier est déposé comme document avant l'écriture de l'édition ;
-- parametres garde les critères retenus (JSON) et empreinte l'empreinte du fichier, pour prouver
-- qu'une réédition est identique.
CREATE TABLE reporting.edition (
  id          BIGINT         IDENTITY (1, 1) NOT NULL,
  id_etat     BIGINT         NOT NULL,
  id_seance   BIGINT         NULL,
  date_arrete DATE           NULL,
  parametres  NVARCHAR (MAX) NULL,
  empreinte   NVARCHAR (128) NOT NULL,
  id_document BIGINT         NOT NULL,
  genere_par  BIGINT         NOT NULL,
  genere_le   DATETIME2 (3)  CONSTRAINT DF_edition_genere_le DEFAULT SYSUTCDATETIME() NOT NULL,
  CONSTRAINT PK_edition PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_edition_document UNIQUE (id_document),
  CONSTRAINT FK_edition_etat FOREIGN KEY (id_etat) REFERENCES reporting.etat (id),
  CONSTRAINT FK_edition_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_edition_document FOREIGN KEY (id_document) REFERENCES referentiel.document (id),
  CONSTRAINT FK_edition_genere_par FOREIGN KEY (genere_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_edition_parametres CHECK (parametres IS NULL
                                          OR ISJSON(parametres) = 1)
);


GO
CREATE INDEX IX_edition_etat
  ON reporting.edition(id_etat, date_arrete);


GO
CREATE TRIGGER reporting.TR_edition_ajout_seul
  ON reporting.edition
  AFTER UPDATE, DELETE
  AS BEGIN
       SET NOCOUNT ON;
       IF NOT EXISTS (SELECT 1
                      FROM   deleted)
         RETURN;
       THROW 51000, N'reporting.edition est en ajout seul : un état archivé ne se modifie pas (EXD-036).', 1;
     END


GO
-- Modèle d'objet et de message (EXF-270, RGM-076). Un modèle est celui d'un état envoyable (id_etat renseigné,
-- un seul modèle par état) ou un message sans état joint (accès à l'extranet, anniversaire…).
CREATE TABLE reporting.mail_modele (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  code               NVARCHAR (64)  NOT NULL,
  libelle            NVARCHAR (255) NOT NULL,
  id_etat            BIGINT         NULL,
  objet              NVARCHAR (255) NULL,
  message            NVARCHAR (MAX) NULL,
  actif              BIT            CONSTRAINT DF_mail_modele_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT         NULL, -- MailRapport.IdMailRapport
  cree_le            DATETIME2 (3)  CONSTRAINT DF_mail_modele_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_mail_modele PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_mail_modele_code UNIQUE (code),
  CONSTRAINT FK_mail_modele_etat FOREIGN KEY (id_etat) REFERENCES reporting.etat (id),
  CONSTRAINT CK_mail_modele_contenu CHECK (objet IS NOT NULL
                                           OR message IS NOT NULL)
);


GO
CREATE UNIQUE INDEX UX_mail_modele_etat
  ON reporting.mail_modele(id_etat) WHERE id_etat IS NOT NULL;


GO
-- Envoi par courriel (EXF-270, EXD-017). type_envoi : message public, message privé ou diffusion d'un fichier.
-- id_etat : état joint, généré pour chaque destinataire ; parametres : valeurs de ses paramètres (JSON).
-- expediteur : utilisateur qui a programmé l'envoi. Statuts = panneaux de la messagerie : boîte d'envoi
-- (EN_ATTENTE, EN_COURS), mails envoyés, non envoyés, annulés.
CREATE TABLE reporting.mail (
  id                 BIGINT         IDENTITY (1, 1) NOT NULL,
  numero             NVARCHAR (64)  NOT NULL,
  id_seance          BIGINT         NOT NULL,
  id_etat            BIGINT         NULL,
  objet              NVARCHAR (255) NOT NULL,
  message            NVARCHAR (MAX) NULL,
  parametres         NVARCHAR (MAX) NULL,
  type_envoi         NVARCHAR (32)  NOT NULL,
  date_envoi         DATE           NULL,
  heure_envoi        TIME (0)       NULL,
  statut             NVARCHAR (32)  CONSTRAINT DF_mail_statut DEFAULT N'EN_ATTENTE' NOT NULL,
  expediteur         BIGINT         NULL,
  legacy_id_atlantis BIGINT         NULL, -- MailToSend.IdMailToSend
  cree_le            DATETIME2 (3)  CONSTRAINT DF_mail_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128) NULL,
  modifie_le         DATETIME2 (3)  NULL,
  modifie_par        NVARCHAR (128) NULL,
  CONSTRAINT PK_mail PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_mail_numero UNIQUE (numero),
  CONSTRAINT FK_mail_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_mail_etat FOREIGN KEY (id_etat) REFERENCES reporting.etat (id),
  CONSTRAINT FK_mail_expediteur FOREIGN KEY (expediteur) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_mail_type_envoi CHECK (type_envoi IN (N'PUBLIC', N'PRIVE', N'DIFFUSION')),
  CONSTRAINT CK_mail_statut CHECK (statut IN (N'EN_ATTENTE', N'EN_COURS', N'ENVOYE', N'NON_ENVOYE', N'ANNULE')),
  CONSTRAINT CK_mail_parametres CHECK (parametres IS NULL
                                       OR ISJSON(parametres) = 1)
);


GO
-- Destinataire d'un envoi et résultat (EXD-017, RGM-077). id_edition : état joint, archivé.
-- Un compte n'est destinataire qu'une fois d'un même envoi ; tentatives et erreur tracent les relances.
CREATE TABLE reporting.mail_destinataire (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_mail            BIGINT          NOT NULL,
  id_compte_titre    BIGINT          NULL,
  email              NVARCHAR (600)  NOT NULL,
  email_copie        NVARCHAR (600)  NULL,
  statut             NVARCHAR (32)   CONSTRAINT DF_mail_destinataire_statut DEFAULT N'EN_ATTENTE' NOT NULL,
  tentatives         INT             CONSTRAINT DF_mail_destinataire_tentatives DEFAULT 0 NOT NULL,
  envoye_le          DATETIME2 (3)   NULL,
  id_edition         BIGINT          NULL,
  erreur             NVARCHAR (1000) NULL,
  legacy_id_atlantis BIGINT          NULL, -- MailBox.IdMailBox
  cree_le            DATETIME2 (3)   CONSTRAINT DF_mail_destinataire_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_mail_destinataire PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_mail_destinataire_mail FOREIGN KEY (id_mail) REFERENCES reporting.mail (id),
  CONSTRAINT FK_mail_destinataire_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_mail_destinataire_edition FOREIGN KEY (id_edition) REFERENCES reporting.edition (id),
  CONSTRAINT CK_mail_destinataire_statut CHECK (statut IN (N'EN_ATTENTE', N'ENVOYE', N'ECHEC', N'ANNULE')),
  CONSTRAINT CK_mail_destinataire_envoi CHECK ((statut = N'ENVOYE'
                                                AND envoye_le IS NOT NULL)
                                               OR (statut <> N'ENVOYE'
                                                   AND envoye_le IS NULL)),
  CONSTRAINT CK_mail_destinataire_tentatives CHECK (tentatives >= 0)
);


GO
CREATE UNIQUE INDEX UX_mail_destinataire_compte
  ON reporting.mail_destinataire(id_mail, id_compte_titre) WHERE id_compte_titre IS NOT NULL;

CREATE INDEX IX_mail_destinataire_statut
  ON reporting.mail_destinataire(statut, id_mail);