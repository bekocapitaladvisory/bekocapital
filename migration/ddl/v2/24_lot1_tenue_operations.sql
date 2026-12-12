-- Lot 1 — tenue : opérations, validation, mouvements, positions, virements, suspens
-- (MODELE_DONNEES_V2.md §5.7 et §5.8)
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
-- Enveloppe commune de toute opération. Une opération validée ne se modifie pas : elle se contre-passe
-- par une nouvelle opération qui la désigne dans id_operation_contrepassee (RGM-033).
-- legacy_* : Transaction.IdTransaction quand l'opération a une jambe titres, sinon Mouvement.IdMouvement.
CREATE TABLE tenue.operation (
  id                        BIGINT          IDENTITY (1, 1) NOT NULL,
  numero                    NVARCHAR (64)   NOT NULL,
  id_type_operation         BIGINT          NOT NULL,
  id_seance                 BIGINT          NOT NULL,
  date_operation            DATE            NOT NULL,
  date_valeur               DATE            NULL,
  date_effet                DATE            NULL,
  statut                    NVARCHAR (32)   NOT NULL,
  libelle                   NVARCHAR (255)  NULL,
  numero_piece              NVARCHAR (64)   NULL,
  reference                 NVARCHAR (64)   NULL,
  id_compte_titre           BIGINT          NULL,
  id_compte_especes         BIGINT          NULL,
  id_titre                  BIGINT          NULL,
  quantite                  DECIMAL (18, 6) NULL,
  prix                      DECIMAL (18, 6) NULL,
  montant_brut              DECIMAL (18, 4) NULL,
  interets_courus           DECIMAL (18, 4) NULL,
  total_frais               DECIMAL (18, 4) NULL,
  montant_net               DECIMAL (18, 4) NULL,
  code_devise               NVARCHAR (3)    CONSTRAINT DF_operation_devise DEFAULT N'XAF' NOT NULL,
  canal                     NVARCHAR (32)   NULL,
  force                     BIT             CONSTRAINT DF_operation_force DEFAULT 0 NOT NULL,
  force_par                 BIGINT          NULL,
  motif_forcage             NVARCHAR (500)  NULL,
  motif_annulation          NVARCHAR (500)  NULL,
  id_operation_contrepassee BIGINT          NULL,
  id_lot_import             BIGINT          NULL,
  cle_idempotence           NVARCHAR (128)  NULL,
  legacy_table_atlantis     NVARCHAR (64)   NULL,
  legacy_id_atlantis        BIGINT          NULL,
  cree_le                   DATETIME2 (3)   CONSTRAINT DF_operation_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                  NVARCHAR (128)  NULL,
  modifie_le                DATETIME2 (3)   NULL,
  modifie_par               NVARCHAR (128)  NULL,
  CONSTRAINT PK_operation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_operation_numero UNIQUE (numero),
  CONSTRAINT FK_operation_type FOREIGN KEY (id_type_operation) REFERENCES referentiel.type_operation (id),
  CONSTRAINT FK_operation_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_operation_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_operation_compte_especes FOREIGN KEY (id_compte_especes) REFERENCES tenue.compte_especes (id),
  CONSTRAINT FK_operation_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_operation_devise FOREIGN KEY (code_devise) REFERENCES referentiel.devise (code_iso),
  CONSTRAINT FK_operation_force_par FOREIGN KEY (force_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_operation_contrepassee FOREIGN KEY (id_operation_contrepassee) REFERENCES tenue.operation (id),
  CONSTRAINT FK_operation_lot_import FOREIGN KEY (id_lot_import) REFERENCES echange.lot_import (id),
  CONSTRAINT CK_operation_contrepassee CHECK (id_operation_contrepassee <> id),
  CONSTRAINT CK_operation_forcage CHECK (force = 0
                                         OR force_par IS NOT NULL)
);


GO
-- Une opération n'est contre-passée qu'une fois. Une clé d'idempotence ne sert qu'une fois : rejouer un
-- fichier ou un envoi ne crée pas de doublon (EXI-012).
CREATE UNIQUE INDEX UX_operation_contrepassee
  ON tenue.operation(id_operation_contrepassee) WHERE id_operation_contrepassee IS NOT NULL;

CREATE UNIQUE INDEX UX_operation_cle_idempotence
  ON tenue.operation(cle_idempotence) WHERE cle_idempotence IS NOT NULL;


GO
-- Une ligne par nature de frais : courtage, TVA, CSS, commission de marché, commission du dépositaire,
-- IRCM, frais de traitement d'ordre… (RGM-115 à RGM-119).
CREATE TABLE tenue.operation_frais (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_operation       BIGINT          NOT NULL,
  nature_frais       NVARCHAR (32)   NOT NULL,
  id_type_commission BIGINT          NULL,
  base               DECIMAL (18, 4) NULL,
  taux               DECIMAL (12, 6) NULL,
  montant            DECIMAL (18, 4) NOT NULL,
  derogation         BIT             CONSTRAINT DF_operation_frais_derogation DEFAULT 0 NOT NULL,
  motif_derogation   NVARCHAR (500)  NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_operation_frais_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_operation_frais PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_operation_frais UNIQUE (id_operation, nature_frais),
  CONSTRAINT FK_operation_frais_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_operation_frais_type_commission FOREIGN KEY (id_type_commission) REFERENCES referentiel.type_commission (id)
);


GO
CREATE TABLE tenue.operation_reglement (
  id                        BIGINT         IDENTITY (1, 1) NOT NULL,
  id_operation              BIGINT         NOT NULL,
  mode_reglement            NVARCHAR (64)  NOT NULL, -- espèces, chèque, virement, prélèvement (DEC-12)…
  id_societe                BIGINT         NULL, -- la banque
  numero_cheque             NVARCHAR (64)  NULL,
  id_compte_bancaire_client BIGINT         NULL,
  -- Compte de la société par lequel passent les fonds ; son compte général porte la trésorerie de l'écriture.
  id_compte_bancaire_etablissement BIGINT  NULL,
  origine_fonds             NVARCHAR (64)  NULL,
  cree_le                   DATETIME2 (3)  CONSTRAINT DF_operation_reglement_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                  NVARCHAR (128) NULL,
  modifie_le                DATETIME2 (3)  NULL,
  modifie_par               NVARCHAR (128) NULL,
  CONSTRAINT PK_operation_reglement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_operation_reglement_operation UNIQUE (id_operation),
  CONSTRAINT FK_operation_reglement_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_operation_reglement_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_operation_reglement_compte_bancaire FOREIGN KEY (id_compte_bancaire_client) REFERENCES tenue.compte_bancaire_client (id),
  CONSTRAINT FK_operation_reglement_compte_etablissement FOREIGN KEY (id_compte_bancaire_etablissement)
    REFERENCES referentiel.compte_bancaire_etablissement (id)
);


GO
-- Quatre yeux (RGM-001 à RGM-004) : une ligne par niveau de validation.
CREATE TABLE tenue.etape_validation (
  id              BIGINT         IDENTITY (1, 1) NOT NULL,
  id_operation    BIGINT         NOT NULL,
  niveau          TINYINT        NOT NULL,
  role_validateur NVARCHAR (64)  NULL,
  statut          NVARCHAR (32)  NOT NULL,
  valide_par      BIGINT         NULL,
  valide_le       DATETIME2 (3)  NULL,
  motif           NVARCHAR (500) NULL,
  cree_le         DATETIME2 (3)  CONSTRAINT DF_etape_validation_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par        NVARCHAR (128) NULL,
  modifie_le      DATETIME2 (3)  NULL,
  modifie_par     NVARCHAR (128) NULL,
  CONSTRAINT PK_etape_validation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_etape_validation UNIQUE (id_operation, niveau),
  CONSTRAINT FK_etape_validation_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_etape_validation_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_etape_validation_niveau CHECK (niveau >= 1)
);


GO
-- Régularisation manuelle (décision de BEKO du 25 novembre 2026) : la correction d'un solde ou d'une position par
-- le personnel, sans mouvement réel. Elle n'est validée qu'avec un motif (libelle) et une étape de validation
-- signée par un autre utilisateur que celui qui l'a saisie (cree_par).
CREATE TRIGGER tenue.TR_operation_regularisation_manuelle
  ON tenue.operation
  AFTER INSERT, UPDATE
  AS BEGIN
       SET NOCOUNT ON;
       IF EXISTS (SELECT 1
                  FROM   inserted AS i
                         INNER JOIN
                         referentiel.type_operation AS t
                         ON t.id = i.id_type_operation
                            AND t.code = N'REGUL_MANUELLE'
                  WHERE  i.statut = N'VALIDEE'
                         AND (NULLIF (LTRIM(RTRIM(i.libelle)), N'') IS NULL
                              OR NOT EXISTS (SELECT 1
                                             FROM   tenue.etape_validation AS e
                                                    INNER JOIN
                                                    securite.utilisateur AS u
                                                    ON u.id = e.valide_par
                                             WHERE  e.id_operation = i.id
                                                    AND e.statut = N'VALIDEE'
                                                    AND e.valide_le IS NOT NULL
                                                    AND u.login <> i.cree_par)))
         THROW 51000, N'tenue.operation : une régularisation manuelle n''est validée qu''avec un motif et la validation d''un autre utilisateur que son auteur.', 1;
     END


GO
-- Journal du cycle de vie d'une opération (inchangé depuis la version 1).
CREATE TABLE tenue.evenement_operation (
  id             BIGINT         IDENTITY (1, 1) NOT NULL,
  id_operation   BIGINT         NOT NULL,
  type_evenement NVARCHAR (64)  NOT NULL,
  detail         NVARCHAR (MAX) NULL,
  survenu_le     DATETIME2 (3)  CONSTRAINT DF_evenement_operation_survenu_le DEFAULT SYSUTCDATETIME() NOT NULL,
  CONSTRAINT PK_evenement_operation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_evenement_operation_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id)
);


GO
-- Mouvements : ajout seul. La position d'un compte est la somme de ses mouvements (RGM-105).
CREATE TABLE tenue.mouvement_titre (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_operation       BIGINT          NOT NULL,
  id_seance          BIGINT          NOT NULL,
  id_compte_titre    BIGINT          NOT NULL,
  id_titre           BIGINT          NOT NULL,
  sens               NVARCHAR (8)    NOT NULL,
  quantite           DECIMAL (18, 6) NOT NULL,
  prix_unitaire      DECIMAL (18, 6) NULL,
  date_valeur        DATE            NOT NULL,
  mode_detention     NVARCHAR (32)   NULL,
  legacy_id_atlantis BIGINT          NULL, -- Transaction.IdTransaction
  cree_le            DATETIME2 (3)   CONSTRAINT DF_mouvement_titre_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_mouvement_titre PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_mouvement_titre_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_mouvement_titre_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_mouvement_titre_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_mouvement_titre_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT CK_mouvement_titre_sens CHECK (sens IN (N'DEBIT', N'CREDIT')),
  CONSTRAINT CK_mouvement_titre_quantite CHECK (quantite > 0)
);


GO
-- composante : principal, intérêts, ou la nature de frais portée par ce mouvement.
CREATE TABLE tenue.mouvement_especes (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_operation       BIGINT          NOT NULL,
  id_seance          BIGINT          NOT NULL,
  id_compte_especes  BIGINT          NOT NULL,
  sens               NVARCHAR (8)    NOT NULL,
  montant            DECIMAL (18, 4) NOT NULL,
  date_valeur        DATE            NOT NULL,
  composante         NVARCHAR (32)   NULL,
  legacy_id_atlantis BIGINT          NULL, -- Mouvement.IdMouvement
  cree_le            DATETIME2 (3)   CONSTRAINT DF_mouvement_especes_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_mouvement_especes PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_mouvement_especes_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_mouvement_especes_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_mouvement_especes_compte FOREIGN KEY (id_compte_especes) REFERENCES tenue.compte_especes (id),
  CONSTRAINT CK_mouvement_especes_sens CHECK (sens IN (N'DEBIT', N'CREDIT')),
  CONSTRAINT CK_mouvement_especes_montant CHECK (montant >= 0)
);


GO
CREATE TRIGGER tenue.TR_mouvement_titre_ajout_seul
  ON tenue.mouvement_titre
  AFTER UPDATE, DELETE
  AS BEGIN
       SET NOCOUNT ON;
       IF NOT EXISTS (SELECT 1
                      FROM   deleted)
         RETURN;
       THROW 51000, N'tenue.mouvement_titre est en ajout seul : contre-passer l''opération (RGM-033).', 1;
     END


GO
CREATE TRIGGER tenue.TR_mouvement_especes_ajout_seul
  ON tenue.mouvement_especes
  AFTER UPDATE, DELETE
  AS BEGIN
       SET NOCOUNT ON;
       IF NOT EXISTS (SELECT 1
                      FROM   deleted)
         RETURN;
       THROW 51000, N'tenue.mouvement_especes est en ajout seul : contre-passer l''opération (RGM-033).', 1;
     END


GO
-- type_origine + id_origine : l'objet qui a posé le blocage (ordre, nantissement, succession, transfert).
CREATE TABLE tenue.blocage_quantite (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_compte_titre    BIGINT          NOT NULL,
  id_titre           BIGINT          NOT NULL,
  quantite_bloquee   DECIMAL (18, 6) NOT NULL,
  motif              NVARCHAR (255)  NULL,
  type_origine       NVARCHAR (64)   NULL,
  id_origine         BIGINT          NULL,
  actif              BIT             CONSTRAINT DF_blocage_quantite_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT          NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_blocage_quantite_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_blocage_quantite PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_blocage_quantite_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_blocage_quantite_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT CK_blocage_quantite_quantite CHECK (quantite_bloquee > 0)
);


GO
-- Reprise : les deux souscriptions Atlantis encore en attente y sont reprises
-- (docs/RAPPROCHEMENT_ATLANTIS.md §6, règle 4) ; legacy_id_atlantis = Mouvement.IdMouvement du blocage.
CREATE TABLE tenue.blocage_especes (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_compte_especes  BIGINT          NOT NULL,
  montant_bloque     DECIMAL (18, 4) NOT NULL,
  motif              NVARCHAR (255)  NULL,
  type_origine       NVARCHAR (64)   NULL,
  id_origine         BIGINT          NULL,
  actif              BIT             CONSTRAINT DF_blocage_especes_actif DEFAULT 1 NOT NULL,
  legacy_id_atlantis BIGINT          NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_blocage_especes_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_blocage_especes PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_blocage_especes_compte FOREIGN KEY (id_compte_especes) REFERENCES tenue.compte_especes (id),
  CONSTRAINT CK_blocage_especes_montant CHECK (montant_bloque > 0)
);


GO
-- Caches recalculables à partir des mouvements (RGM-105) : jamais une source de vérité.
CREATE TABLE tenue.position (
  id                  BIGINT          IDENTITY (1, 1) NOT NULL,
  id_compte_titre     BIGINT          NOT NULL,
  id_titre            BIGINT          NOT NULL,
  quantite            DECIMAL (18, 6) CONSTRAINT DF_position_quantite DEFAULT 0 NOT NULL,
  quantite_disponible DECIMAL (18, 6) CONSTRAINT DF_position_disponible DEFAULT 0 NOT NULL,
  quantite_nantie     DECIMAL (18, 6) CONSTRAINT DF_position_nantie DEFAULT 0 NOT NULL,
  cmp                 DECIMAL (18, 6) NULL,
  cout_acquisition    DECIMAL (18, 4) NULL,
  cree_le             DATETIME2 (3)   CONSTRAINT DF_position_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  modifie_le          DATETIME2 (3)   NULL,
  CONSTRAINT PK_position PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_position UNIQUE (id_compte_titre, id_titre),
  CONSTRAINT FK_position_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_position_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id)
);


GO
CREATE TABLE tenue.solde_especes (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_compte_especes  BIGINT          NOT NULL,
  solde              DECIMAL (18, 4) CONSTRAINT DF_solde_especes_solde DEFAULT 0 NOT NULL,
  montant_disponible DECIMAL (18, 4) CONSTRAINT DF_solde_especes_disponible DEFAULT 0 NOT NULL,
  montant_bloque     DECIMAL (18, 4) CONSTRAINT DF_solde_especes_bloque DEFAULT 0 NOT NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_solde_especes_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  modifie_le         DATETIME2 (3)   NULL,
  CONSTRAINT PK_solde_especes PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_solde_especes_compte UNIQUE (id_compte_especes),
  CONSTRAINT FK_solde_especes_compte FOREIGN KEY (id_compte_especes) REFERENCES tenue.compte_especes (id)
);


GO
-- Photographies figées à la clôture de séance (CNF-004).
CREATE TABLE tenue.snapshot_position (
  id                  BIGINT          IDENTITY (1, 1) NOT NULL,
  id_seance           BIGINT          NOT NULL,
  id_compte_titre     BIGINT          NOT NULL,
  id_titre            BIGINT          NOT NULL,
  quantite            DECIMAL (18, 6) NOT NULL,
  quantite_disponible DECIMAL (18, 6) NULL,
  quantite_nantie     DECIMAL (18, 6) NULL,
  cmp                 DECIMAL (18, 6) NULL,
  cout_acquisition    DECIMAL (18, 4) NULL,
  cours               DECIMAL (18, 6) NULL,
  valorisation        DECIMAL (20, 4) NULL,
  interets_courus     DECIMAL (18, 4) NULL,
  legacy_id_atlantis  BIGINT          NULL, -- Portefeuille.IdPortefeuille
  cree_le             DATETIME2 (3)   CONSTRAINT DF_snapshot_position_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  CONSTRAINT PK_snapshot_position PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_snapshot_position UNIQUE (id_seance, id_compte_titre, id_titre),
  CONSTRAINT FK_snapshot_position_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_snapshot_position_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_snapshot_position_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id)
);


GO
CREATE TABLE tenue.snapshot_especes (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_seance          BIGINT          NOT NULL,
  id_compte_especes  BIGINT          NOT NULL,
  solde              DECIMAL (18, 4) NOT NULL,
  montant_disponible DECIMAL (18, 4) NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_snapshot_especes_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  CONSTRAINT PK_snapshot_especes PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_snapshot_especes UNIQUE (id_seance, id_compte_especes),
  CONSTRAINT FK_snapshot_especes_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_snapshot_especes_compte FOREIGN KEY (id_compte_especes) REFERENCES tenue.compte_especes (id)
);


GO
-- numero : numéro propre au virement. valide_par, valide_le : validation du virement lui-même, à côté de celle de
-- l'opération. id_societe : la banque de l'émetteur ; celle du bénéficiaire est sur la ligne (Q-32).
CREATE TABLE tenue.virement_interne (
  id                         BIGINT          IDENTITY (1, 1) NOT NULL,
  id_operation               BIGINT          NOT NULL,
  numero                     NVARCHAR (64)   NULL,
  id_compte_especes_emetteur BIGINT          NOT NULL,
  id_societe                 BIGINT          NULL, -- la banque de l'émetteur
  montant_total              DECIMAL (18, 4) NOT NULL,
  statut                     NVARCHAR (32)   NOT NULL,
  valide_par                 BIGINT          NULL,
  valide_le                  DATETIME2 (3)   NULL,
  legacy_id_atlantis         BIGINT          NULL,
  cree_le                    DATETIME2 (3)   CONSTRAINT DF_virement_interne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                   NVARCHAR (128)  NULL,
  modifie_le                 DATETIME2 (3)   NULL,
  modifie_par                NVARCHAR (128)  NULL,
  CONSTRAINT PK_virement_interne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_virement_interne_operation UNIQUE (id_operation),
  CONSTRAINT FK_virement_interne_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_virement_interne_emetteur FOREIGN KEY (id_compte_especes_emetteur) REFERENCES tenue.compte_especes (id),
  CONSTRAINT FK_virement_interne_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_virement_interne_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_virement_interne_validation CHECK ((valide_par IS NULL
                                                    AND valide_le IS NULL)
                                                   OR (valide_par IS NOT NULL
                                                       AND valide_le IS NOT NULL))
);


GO
CREATE TABLE tenue.virement_interne_ligne (
  id                             BIGINT          IDENTITY (1, 1) NOT NULL,
  id_virement_interne            BIGINT          NOT NULL,
  id_compte_especes_beneficiaire BIGINT          NOT NULL,
  id_societe                     BIGINT          NULL, -- la banque du bénéficiaire
  montant                        DECIMAL (18, 4) NOT NULL,
  frais                          DECIMAL (18, 4) NULL,
  legacy_id_atlantis             BIGINT          NULL,
  cree_le                        DATETIME2 (3)   CONSTRAINT DF_virement_interne_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                       NVARCHAR (128)  NULL,
  modifie_le                     DATETIME2 (3)   NULL,
  modifie_par                    NVARCHAR (128)  NULL,
  CONSTRAINT PK_virement_interne_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_virement_interne_ligne_virement FOREIGN KEY (id_virement_interne) REFERENCES tenue.virement_interne (id),
  CONSTRAINT FK_virement_interne_ligne_beneficiaire FOREIGN KEY (id_compte_especes_beneficiaire) REFERENCES tenue.compte_especes (id),
  CONSTRAINT FK_virement_interne_ligne_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id),
  CONSTRAINT CK_virement_interne_ligne_montant CHECK (montant > 0)
);


GO
CREATE TABLE tenue.ordre_virement_bancaire (
  id                               BIGINT          IDENTITY (1, 1) NOT NULL,
  numero                           NVARCHAR (64)   NOT NULL,
  date_operation                   DATE            NOT NULL,
  id_compte_bancaire_etablissement BIGINT          NOT NULL,
  periode_debut                    DATE            NULL,
  periode_fin                      DATE            NULL,
  montant_total                    DECIMAL (18, 4) NOT NULL,
  statut                           NVARCHAR (32)   NOT NULL,
  valide_par                       BIGINT          NULL,
  valide_le                        DATETIME2 (3)   NULL,
  legacy_id_atlantis               BIGINT          NULL,
  cree_le                          DATETIME2 (3)   CONSTRAINT DF_ordre_virement_bancaire_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                         NVARCHAR (128)  NULL,
  modifie_le                       DATETIME2 (3)   NULL,
  modifie_par                      NVARCHAR (128)  NULL,
  CONSTRAINT PK_ordre_virement_bancaire PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_ordre_virement_bancaire_numero UNIQUE (numero),
  CONSTRAINT FK_ordre_virement_bancaire_compte FOREIGN KEY (id_compte_bancaire_etablissement) REFERENCES referentiel.compte_bancaire_etablissement (id),
  CONSTRAINT FK_ordre_virement_bancaire_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id)
);


GO
-- Rattache l'ordre de virement à l'opération espèces qu'il règle (RGM-034).
-- Choix de conception : une opération n'est réglée que par un seul ordre de virement.
CREATE TABLE tenue.ordre_virement_bancaire_ligne (
  id                         BIGINT          IDENTITY (1, 1) NOT NULL,
  id_ordre_virement_bancaire BIGINT          NOT NULL,
  id_operation               BIGINT          NOT NULL,
  id_compte_bancaire_client  BIGINT          NULL,
  montant                    DECIMAL (18, 4) NOT NULL,
  cree_le                    DATETIME2 (3)   CONSTRAINT DF_ordre_virement_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                   NVARCHAR (128)  NULL,
  CONSTRAINT PK_ordre_virement_bancaire_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_ordre_virement_ligne_operation UNIQUE (id_operation),
  CONSTRAINT FK_ordre_virement_ligne_ordre FOREIGN KEY (id_ordre_virement_bancaire) REFERENCES tenue.ordre_virement_bancaire (id),
  CONSTRAINT FK_ordre_virement_ligne_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_ordre_virement_ligne_compte_bancaire FOREIGN KEY (id_compte_bancaire_client) REFERENCES tenue.compte_bancaire_client (id)
);


GO
-- Écarts ouverts et leur résolution.
--   origine = REPRISE_ATLANTIS : un écart entre le détail Atlantis et le chiffre affiché par Atlantis, porté
--     par l'opération de régularisation id_operation_regularisation (docs/RAPPROCHEMENT_ATLANTIS.md §6).
--   origine = RELEVE_EXTERNE : un écart avec un relevé du dépositaire ou d'une banque (lot 6). Le suspens
--     désigne le relevé, et la ligne en écart quand elle existe ; les clés étrangères de id_releve_externe et
--     de id_releve_externe_ligne sont ajoutées avec ces tables (70_lot6_ouverture.sql).
CREATE TABLE tenue.rapprochement_suspens (
  id                          BIGINT          IDENTITY (1, 1) NOT NULL,
  origine                     NVARCHAR (32)   NOT NULL,
  id_releve_externe           BIGINT          NULL,
  id_releve_externe_ligne     BIGINT          NULL,
  id_compte_titre             BIGINT          NULL,
  id_compte_especes           BIGINT          NULL,
  id_titre                    BIGINT          NULL,
  ecart_quantite              DECIMAL (18, 6) NULL,
  ecart_montant               DECIMAL (18, 4) NULL,
  id_operation_regularisation BIGINT          NULL,
  reference_source            NVARCHAR (500)  NULL, -- identifiants des lignes d'origine en cause
  statut                      NVARCHAR (16)   CONSTRAINT DF_rapprochement_suspens_statut DEFAULT N'OUVERT' NOT NULL,
  resolu_par                  BIGINT          NULL,
  resolu_le                   DATETIME2 (3)   NULL,
  commentaire                 NVARCHAR (MAX)  NULL,
  cree_le                     DATETIME2 (3)   CONSTRAINT DF_rapprochement_suspens_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                    NVARCHAR (128)  NULL,
  modifie_le                  DATETIME2 (3)   NULL,
  modifie_par                 NVARCHAR (128)  NULL,
  CONSTRAINT PK_rapprochement_suspens PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_rapprochement_suspens_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_rapprochement_suspens_compte_especes FOREIGN KEY (id_compte_especes) REFERENCES tenue.compte_especes (id),
  CONSTRAINT FK_rapprochement_suspens_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_rapprochement_suspens_operation FOREIGN KEY (id_operation_regularisation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_rapprochement_suspens_resolu_par FOREIGN KEY (resolu_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_rapprochement_suspens_origine CHECK (origine IN (N'REPRISE_ATLANTIS', N'RELEVE_EXTERNE')),
  CONSTRAINT CK_rapprochement_suspens_statut CHECK (statut IN (N'OUVERT', N'CLOS')),
  CONSTRAINT CK_rapprochement_suspens_compte CHECK (id_compte_titre IS NOT NULL
                                                    OR id_compte_especes IS NOT NULL),
  CONSTRAINT CK_rapprochement_suspens_ecart CHECK (ecart_quantite IS NOT NULL
                                                   OR ecart_montant IS NOT NULL)
);


GO
-- Clé étrangère vers tenue.operation d'une table créée avant elle.
ALTER TABLE tenue.compte_changement_statut
  ADD CONSTRAINT FK_compte_chg_statut_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id);


GO
CREATE INDEX IX_operation_seance
  ON tenue.operation(id_seance);

CREATE INDEX IX_operation_compte_titre
  ON tenue.operation(id_compte_titre, date_operation);

CREATE INDEX IX_operation_compte_especes
  ON tenue.operation(id_compte_especes, date_operation);

CREATE INDEX IX_operation_titre
  ON tenue.operation(id_titre);

CREATE INDEX IX_operation_statut
  ON tenue.operation(statut);

CREATE INDEX IX_operation_lot_import
  ON tenue.operation(id_lot_import) WHERE id_lot_import IS NOT NULL;

CREATE INDEX IX_operation_legacy
  ON tenue.operation(legacy_table_atlantis, legacy_id_atlantis) WHERE legacy_id_atlantis IS NOT NULL;

CREATE INDEX IX_evenement_operation_operation
  ON tenue.evenement_operation(id_operation);

CREATE INDEX IX_mouvement_titre_operation
  ON tenue.mouvement_titre(id_operation);

CREATE INDEX IX_mouvement_titre_position
  ON tenue.mouvement_titre(id_compte_titre, id_titre, date_valeur)
  INCLUDE(sens, quantite);

CREATE INDEX IX_mouvement_titre_seance
  ON tenue.mouvement_titre(id_seance);

CREATE INDEX IX_mouvement_titre_legacy
  ON tenue.mouvement_titre(legacy_id_atlantis) WHERE legacy_id_atlantis IS NOT NULL;

CREATE INDEX IX_mouvement_especes_operation
  ON tenue.mouvement_especes(id_operation);

CREATE INDEX IX_mouvement_especes_solde
  ON tenue.mouvement_especes(id_compte_especes, date_valeur)
  INCLUDE(sens, montant);

CREATE INDEX IX_mouvement_especes_seance
  ON tenue.mouvement_especes(id_seance);

CREATE INDEX IX_mouvement_especes_legacy
  ON tenue.mouvement_especes(legacy_id_atlantis) WHERE legacy_id_atlantis IS NOT NULL;

CREATE INDEX IX_blocage_quantite_compte
  ON tenue.blocage_quantite(id_compte_titre, id_titre) WHERE actif = 1;

CREATE INDEX IX_blocage_especes_compte
  ON tenue.blocage_especes(id_compte_especes) WHERE actif = 1;

CREATE INDEX IX_virement_interne_ligne_virement
  ON tenue.virement_interne_ligne(id_virement_interne);

CREATE INDEX IX_ordre_virement_ligne_ordre
  ON tenue.ordre_virement_bancaire_ligne(id_ordre_virement_bancaire);

CREATE INDEX IX_rapprochement_suspens_statut
  ON tenue.rapprochement_suspens(statut, origine);