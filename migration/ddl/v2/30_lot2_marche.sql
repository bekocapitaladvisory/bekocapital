-- Lot 2 — marche : ordres, exécutions, transactions, souscriptions, adjudications, transferts de titres,
-- transactions sur dossier, nantissements (MODELE_DONNEES_V2.md §5.9, sauf succession et dépôt à terme).
--
-- Règle commune (principe 2 du modèle) : une opération = une enveloppe (tenue.operation) + un objet métier.
-- L'objet métier de ce fichier porte ses champs propres et désigne l'opération qui l'a comptabilisé.
-- Tant qu'il n'est pas validé, il n'a pas d'opération : id_operation est vide. Une opération ne
-- comptabilise qu'un seul objet métier.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
-- Ordre groupé : un même ordre réparti sur les comptes d'un groupe, d'un mode de gestion ou d'un profil.
-- Chaque compte servi reçoit son ordre dans marche.ordre (id_ordre_groupe).
CREATE TABLE marche.ordre_groupe (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  numero                NVARCHAR (64)  NOT NULL,
  id_seance             BIGINT         NOT NULL,
  libelle               NVARCHAR (255) NULL,
  id_titre              BIGINT         NOT NULL,
  sens                  NVARCHAR (64)  NOT NULL, -- liste SENS_ORDRE
  id_groupe_client      BIGINT         NULL,
  mode_gestion          NVARCHAR (64)  NULL,
  profil_investissement NVARCHAR (64)  NULL,
  id_type_client        BIGINT         NULL,
  statut                NVARCHAR (32)  NOT NULL,
  legacy_id_atlantis    BIGINT         NULL, -- OrdreGroupe.IdOrdreGroupe
  cree_le               DATETIME2 (3)  CONSTRAINT DF_ordre_groupe_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_ordre_groupe PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_ordre_groupe_numero UNIQUE (numero),
  CONSTRAINT FK_ordre_groupe_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_ordre_groupe_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_ordre_groupe_groupe_client FOREIGN KEY (id_groupe_client) REFERENCES referentiel.groupe_client (id),
  CONSTRAINT FK_ordre_groupe_type_client FOREIGN KEY (id_type_client) REFERENCES referentiel.type_client (id)
);


GO
-- Ordre de bourse (EXD-011, EXD-012, RGM-050 à RGM-053).
-- quantite_restante est calculée : elle ne peut pas diverger de la quantité exécutée.
-- cours_reference : cours du titre à la saisie, base du montant estimé. cours_limite : limite donnée par le client.
-- reference : référence interne de l'ordre. reference_marche : référence portée par l'ordre sur le marché.
-- id_demande_client : demande déposée sur l'extranet (lot 6) ; la clé étrangère sera posée avec ce lot.
CREATE TABLE marche.ordre (
  id                       BIGINT          IDENTITY (1, 1) NOT NULL,
  numero                   NVARCHAR (64)   NOT NULL,
  reference                NVARCHAR (64)   NULL,
  id_seance                BIGINT          NOT NULL,
  id_compte_titre          BIGINT          NOT NULL,
  id_titre                 BIGINT          NOT NULL,
  sens                     NVARCHAR (64)   NOT NULL, -- liste SENS_ORDRE
  type_ordre               NVARCHAR (64)   NOT NULL, -- liste TYPE_ORDRE
  validite                 NVARCHAR (64)   NULL, -- liste VALIDITE_ORDRE
  date_validite            DATE            NULL,
  tout_ou_rien             BIT             CONSTRAINT DF_ordre_tout_ou_rien DEFAULT 0 NOT NULL,
  quantite                 DECIMAL (18, 6) NOT NULL,
  quantite_min             DECIMAL (18, 6) NULL,
  quantite_executee        DECIMAL (18, 6) CONSTRAINT DF_ordre_quantite_executee DEFAULT 0 NOT NULL,
  quantite_restante        AS              (quantite - quantite_executee) PERSISTED,
  cours_reference          DECIMAL (18, 6) NULL,
  cours_limite             DECIMAL (18, 6) NULL,
  taux_obligation          DECIMAL (12, 6) NULL,
  date_reception           DATE            NULL,
  heure_reception          TIME (0)        NULL,
  canal_reception          NVARCHAR (64)   NULL, -- liste MODE_RECEPTION
  statut                   NVARCHAR (32)   NOT NULL,
  statut_marche            NVARCHAR (32)   NULL,
  mode_transmission        NVARCHAR (32)   NULL,
  transmis_par             BIGINT          NULL,
  transmis_le              DATETIME2 (3)   NULL,
  reconduction_automatique BIT             CONSTRAINT DF_ordre_reconduction DEFAULT 0 NOT NULL,
  compte_non_conservateur  NVARCHAR (64)   NULL,
  taux_courtage            DECIMAL (12, 6) NULL,
  frais_traitement_ordre   DECIMAL (18, 4) NULL,
  montant_estime           DECIMAL (18, 4) NULL,
  id_ordre_groupe          BIGINT          NULL,
  id_demande_client        BIGINT          NULL,
  reference_marche         NVARCHAR (64)   NULL,
  force                    BIT             CONSTRAINT DF_ordre_force DEFAULT 0 NOT NULL,
  force_par                BIGINT          NULL,
  observation              NVARCHAR (4000) NULL,
  legacy_id_atlantis       BIGINT          NULL, -- Ordre.IdOrdre
  cree_le                  DATETIME2 (3)   CONSTRAINT DF_ordre_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                 NVARCHAR (128)  NULL,
  modifie_le               DATETIME2 (3)   NULL,
  modifie_par              NVARCHAR (128)  NULL,
  CONSTRAINT PK_ordre PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_ordre_numero UNIQUE (numero),
  CONSTRAINT FK_ordre_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_ordre_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_ordre_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_ordre_transmis_par FOREIGN KEY (transmis_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_ordre_ordre_groupe FOREIGN KEY (id_ordre_groupe) REFERENCES marche.ordre_groupe (id),
  CONSTRAINT FK_ordre_force_par FOREIGN KEY (force_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_ordre_quantite CHECK (quantite > 0),
  CONSTRAINT CK_ordre_quantite_executee CHECK (quantite_executee >= 0
                                               AND quantite_executee <= quantite),
  CONSTRAINT CK_ordre_quantite_min CHECK (quantite_min IS NULL
                                          OR (quantite_min >= 0
                                              AND quantite_min <= quantite)),
  CONSTRAINT CK_ordre_cours_limite CHECK (cours_limite IS NULL
                                          OR cours_limite > 0),
  CONSTRAINT CK_ordre_forcage CHECK (force = 0
                                     OR force_par IS NOT NULL)
);


GO
CREATE INDEX IX_ordre_compte_titre
  ON marche.ordre(id_compte_titre);

CREATE INDEX IX_ordre_titre_statut
  ON marche.ordre(id_titre, statut);

CREATE INDEX IX_ordre_seance
  ON marche.ordre(id_seance);


GO
-- Historique d'un ordre, en ajout seul : saisie, validation, transmission, exécution partielle, reconduction,
-- expiration, annulation (RGM-130, RGM-053).
CREATE TABLE marche.ordre_evenement (
  id             BIGINT         IDENTITY (1, 1) NOT NULL,
  id_ordre       BIGINT         NOT NULL,
  type_evenement NVARCHAR (64)  NOT NULL,
  statut_avant   NVARCHAR (32)  NULL,
  statut_apres   NVARCHAR (32)  NULL,
  detail         NVARCHAR (MAX) NULL,
  survenu_le     DATETIME2 (3)  CONSTRAINT DF_ordre_evenement_survenu_le DEFAULT SYSUTCDATETIME() NOT NULL,
  id_utilisateur BIGINT         NULL,
  CONSTRAINT PK_ordre_evenement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_ordre_evenement_ordre FOREIGN KEY (id_ordre) REFERENCES marche.ordre (id),
  CONSTRAINT FK_ordre_evenement_utilisateur FOREIGN KEY (id_utilisateur) REFERENCES securite.utilisateur (id)
);


GO
CREATE INDEX IX_ordre_evenement_ordre
  ON marche.ordre_evenement(id_ordre, survenu_le);


GO
CREATE TRIGGER marche.TR_ordre_evenement_ajout_seul
  ON marche.ordre_evenement
  AFTER UPDATE, DELETE
  AS BEGIN
       SET NOCOUNT ON;
       IF NOT EXISTS (SELECT 1
                      FROM   deleted)
         RETURN;
       THROW 51000, N'marche.ordre_evenement est en ajout seul : l''historique d''un ordre ne se modifie pas (RGM-130).', 1;
     END


GO
-- Exécution d'un ordre : un ordre, plusieurs exécutions (RGM-054). L'exécution vient d'un fichier du marché
-- (id_lot_import_ligne) ou d'une saisie. id_operation : l'opération qui l'a dénouée sur le compte.
-- Une exécution annoncée deux fois par le marché sous la même référence ne crée pas de doublon (EXI-012).
CREATE TABLE marche.execution (
  id                    BIGINT          IDENTITY (1, 1) NOT NULL,
  id_ordre              BIGINT          NOT NULL,
  date_execution        DATE            NOT NULL,
  heure_execution       TIME (0)        NULL,
  quantite              DECIMAL (18, 6) NOT NULL,
  cours                 DECIMAL (18, 6) NOT NULL,
  reference_marche      NVARCHAR (64)   NULL,
  contrepartie          NVARCHAR (128)  NULL,
  id_lot_import_ligne   BIGINT          NULL,
  id_operation          BIGINT          NULL,
  legacy_table_atlantis NVARCHAR (64)   NULL, -- Transaction (exécution saisie)
  legacy_id_atlantis    BIGINT          NULL,
  cree_le               DATETIME2 (3)   CONSTRAINT DF_execution_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128)  NULL,
  modifie_le            DATETIME2 (3)   NULL,
  modifie_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_execution PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_execution_ordre FOREIGN KEY (id_ordre) REFERENCES marche.ordre (id),
  CONSTRAINT FK_execution_lot_import_ligne FOREIGN KEY (id_lot_import_ligne) REFERENCES echange.lot_import_ligne (id),
  CONSTRAINT FK_execution_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT CK_execution_quantite CHECK (quantite > 0),
  CONSTRAINT CK_execution_cours CHECK (cours > 0)
);


GO
CREATE INDEX IX_execution_ordre
  ON marche.execution(id_ordre);

CREATE UNIQUE INDEX UX_execution_reference_marche
  ON marche.execution(id_ordre, reference_marche) WHERE reference_marche IS NOT NULL;

CREATE UNIQUE INDEX UX_execution_operation
  ON marche.execution(id_operation) WHERE id_operation IS NOT NULL;


GO
-- Achat ou vente dénoué sur le portefeuille : exécution d'un ordre (id_execution), transaction du marché
-- monétaire ou hors marché, souscription ou rachat de parts d'OPCVM.
-- Les souscriptions du marché primaire, les transferts et les transactions sur dossier ont leur propre objet.
-- cours_pourcentage : cours exprimé en pourcentage du nominal (obligations). coupon_couru : par titre.
-- taux_client, taux_sdb, prix_sdb, marge : conditions de la société de bourse face à celles du client.
-- id_transaction_liee : l'autre jambe d'un aller-retour (achat et vente appariés).
-- Le modèle version 2 nommait cette table marche.transaction : « transaction » est un mot réservé de SQL Server.
CREATE TABLE marche.transaction_titre (
  id                         BIGINT          IDENTITY (1, 1) NOT NULL,
  id_operation               BIGINT          NOT NULL,
  id_execution               BIGINT          NULL,
  type_transaction           NVARCHAR (32)   NOT NULL, -- BOURSE, MONETAIRE…
  sens                       NVARCHAR (8)    NOT NULL,
  id_titre                   BIGINT          NOT NULL,
  quantite                   DECIMAL (18, 6) NOT NULL,
  cours                      DECIMAL (18, 6) NULL,
  cours_pourcentage          DECIMAL (12, 6) NULL,
  montant_brut               DECIMAL (18, 4) NULL,
  interets_courus            DECIMAL (18, 4) NULL,
  coupon_couru               DECIMAL (18, 6) NULL,
  taux_actuariel             DECIMAL (12, 6) NULL,
  cmp                        DECIMAL (18, 6) NULL,
  cout_acquisition           DECIMAL (18, 4) NULL,
  date_jouissance            DATE            NULL,
  heure_transaction          TIME (0)        NULL,
  reference_depositaire      NVARCHAR (64)   NULL,
  date_execution_depositaire DATE            NULL,
  taux_client                DECIMAL (12, 6) NULL,
  taux_sdb                   DECIMAL (12, 6) NULL,
  prix_sdb                   DECIMAL (18, 6) NULL,
  marge                      DECIMAL (18, 4) NULL,
  id_societe_contrepartie    BIGINT          NULL,
  id_transaction_liee        BIGINT          NULL,
  legacy_id_atlantis         BIGINT          NULL, -- Transaction.IdTransaction
  cree_le                    DATETIME2 (3)   CONSTRAINT DF_transaction_titre_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                   NVARCHAR (128)  NULL,
  modifie_le                 DATETIME2 (3)   NULL,
  modifie_par                NVARCHAR (128)  NULL,
  CONSTRAINT PK_transaction_titre PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_transaction_titre_operation UNIQUE (id_operation),
  CONSTRAINT FK_transaction_titre_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_transaction_titre_execution FOREIGN KEY (id_execution) REFERENCES marche.execution (id),
  CONSTRAINT FK_transaction_titre_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_transaction_titre_societe_contrepartie FOREIGN KEY (id_societe_contrepartie) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_transaction_titre_liee FOREIGN KEY (id_transaction_liee) REFERENCES marche.transaction_titre (id),
  CONSTRAINT CK_transaction_titre_sens CHECK (sens IN (N'ACHAT', N'VENTE')),
  CONSTRAINT CK_transaction_titre_quantite CHECK (quantite > 0),
  CONSTRAINT CK_transaction_titre_liee CHECK (id_transaction_liee <> id)
);


GO
CREATE INDEX IX_transaction_titre_titre
  ON marche.transaction_titre(id_titre);

CREATE UNIQUE INDEX UX_transaction_titre_execution
  ON marche.transaction_titre(id_execution) WHERE id_execution IS NOT NULL;


GO
-- Souscription ouverte sur un titre du marché primaire (EXF-150, EXF-151, RGM-040) : l'en-tête.
CREATE TABLE marche.souscription (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  numero             NVARCHAR (64)   NOT NULL,
  id_titre           BIGINT          NOT NULL,
  id_seance          BIGINT          NOT NULL,
  date_operation     DATE            NOT NULL,
  date_valeur        DATE            NULL,
  prix_unitaire      DECIMAL (18, 6) NULL,
  libelle            NVARCHAR (255)  NULL,
  statut             NVARCHAR (32)   NOT NULL,
  commission_sdb     DECIMAL (18, 4) NULL,
  valide_par         BIGINT          NULL,
  valide_le          DATETIME2 (3)   NULL,
  legacy_id_atlantis BIGINT          NULL, -- Souscription.IdSouscription
  cree_le            DATETIME2 (3)   CONSTRAINT DF_souscription_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_souscription PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_souscription_numero UNIQUE (numero),
  CONSTRAINT FK_souscription_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_souscription_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_souscription_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id)
);


GO
CREATE INDEX IX_souscription_titre
  ON marche.souscription(id_titre);


GO
-- Souscription d'un compte (EXF-152, RGM-041, RGM-042, RGM-109 à RGM-114).
-- Décote : taux_decote et decote sont les conditions faites au client ; taux_decote_marche et decote_marche
-- celles obtenues par la société de bourse ; taux_marge et marge sont l'écart entre les deux.
-- montant_net : ce que le client paie (brut − décote + surcote + intérêts courus − intérêts précomptés + frais).
-- total_frais : frais estimés tant que la ligne n'est pas validée ; à la validation, le détail par nature est
-- dans tenue.operation_frais.
CREATE TABLE marche.souscription_ligne (
  id                  BIGINT          IDENTITY (1, 1) NOT NULL,
  id_souscription     BIGINT          NOT NULL,
  numero              NVARCHAR (64)   NULL,
  id_compte_titre     BIGINT          NOT NULL,
  id_operation        BIGINT          NULL,
  date_operation      DATE            NULL,
  date_valeur         DATE            NULL,
  quantite            DECIMAL (18, 6) NOT NULL,
  prix                DECIMAL (18, 6) NULL,
  montant_brut        DECIMAL (18, 4) NULL,
  taux_precompte      DECIMAL (12, 6) NULL,
  interets_precomptes DECIMAL (18, 4) NULL,
  interets_courus     DECIMAL (18, 4) NULL,
  taux_decote         DECIMAL (12, 6) NULL,
  decote              DECIMAL (18, 4) NULL,
  taux_surcote        DECIMAL (12, 6) NULL,
  surcote             DECIMAL (18, 4) NULL,
  taux_marge          DECIMAL (12, 6) NULL,
  marge               DECIMAL (18, 4) NULL,
  taux_decote_marche  DECIMAL (12, 6) NULL,
  decote_marche       DECIMAL (18, 4) NULL,
  total_frais         DECIMAL (18, 4) NULL,
  montant_net         DECIMAL (18, 4) NULL,
  montant_net_marche  DECIMAL (18, 4) NULL,
  sans_flux_financier BIT             CONSTRAINT DF_souscription_ligne_sans_flux DEFAULT 0 NOT NULL,
  statut              NVARCHAR (32)   NOT NULL,
  valide_par          BIGINT          NULL,
  valide_le           DATETIME2 (3)   NULL,
  legacy_id_atlantis  BIGINT          NULL, -- SouscriptionCompte.IdSouscriptionCompte
  cree_le             DATETIME2 (3)   CONSTRAINT DF_souscription_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par            NVARCHAR (128)  NULL,
  modifie_le          DATETIME2 (3)   NULL,
  modifie_par         NVARCHAR (128)  NULL,
  CONSTRAINT PK_souscription_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_souscription_ligne_souscription FOREIGN KEY (id_souscription) REFERENCES marche.souscription (id),
  CONSTRAINT FK_souscription_ligne_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_souscription_ligne_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_souscription_ligne_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_souscription_ligne_quantite CHECK (quantite > 0)
);


GO
CREATE INDEX IX_souscription_ligne_souscription
  ON marche.souscription_ligne(id_souscription);

CREATE INDEX IX_souscription_ligne_compte_titre
  ON marche.souscription_ligne(id_compte_titre);

CREATE UNIQUE INDEX UX_souscription_ligne_numero
  ON marche.souscription_ligne(numero) WHERE numero IS NOT NULL;

CREATE UNIQUE INDEX UX_souscription_ligne_operation
  ON marche.souscription_ligne(id_operation) WHERE id_operation IS NOT NULL;


GO
-- La simulation du lot 1 désigne la souscription qui en est issue : sa clé étrangère attendait cette table.
ALTER TABLE valorisation.simulation
  ADD CONSTRAINT FK_simulation_souscription_ligne FOREIGN KEY (id_souscription_ligne) REFERENCES marche.souscription_ligne (id);


GO
-- Adjudication de titres publics (EXF-153, DEC-04, CNF-013). Aucune source dans Atlantis.
CREATE TABLE marche.adjudication (
  id                BIGINT          IDENTITY (1, 1) NOT NULL,
  id_titre          BIGINT          NOT NULL,
  date_adjudication DATE            NOT NULL,
  type_titre        NVARCHAR (64)   NULL,
  montant_annonce   DECIMAL (18, 4) NULL,
  statut            NVARCHAR (32)   NOT NULL,
  id_lot_import     BIGINT          NULL, -- fichier de résultats
  cree_le           DATETIME2 (3)   CONSTRAINT DF_adjudication_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par          NVARCHAR (128)  NULL,
  modifie_le        DATETIME2 (3)   NULL,
  modifie_par       NVARCHAR (128)  NULL,
  CONSTRAINT PK_adjudication PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_adjudication UNIQUE (id_titre, date_adjudication),
  CONSTRAINT FK_adjudication_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_adjudication_lot_import FOREIGN KEY (id_lot_import) REFERENCES echange.lot_import (id)
);


GO
-- Soumission d'un compte et résultat servi. Une soumission servie donne une ligne de souscription.
CREATE TABLE marche.adjudication_soumission (
  id                    BIGINT          IDENTITY (1, 1) NOT NULL,
  id_adjudication       BIGINT          NOT NULL,
  id_compte_titre       BIGINT          NOT NULL,
  montant_soumis        DECIMAL (18, 4) NOT NULL,
  taux_ou_prix_soumis   DECIMAL (18, 6) NULL,
  quantite_servie       DECIMAL (18, 6) NULL,
  taux_ou_prix_servi    DECIMAL (18, 6) NULL,
  id_souscription_ligne BIGINT          NULL,
  cree_le               DATETIME2 (3)   CONSTRAINT DF_adjudication_soumission_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128)  NULL,
  modifie_le            DATETIME2 (3)   NULL,
  modifie_par           NVARCHAR (128)  NULL,
  CONSTRAINT PK_adjudication_soumission PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_adjudication_soumission_adjudication FOREIGN KEY (id_adjudication) REFERENCES marche.adjudication (id),
  CONSTRAINT FK_adjudication_soumission_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_adjudication_soumission_souscription_ligne FOREIGN KEY (id_souscription_ligne) REFERENCES marche.souscription_ligne (id),
  CONSTRAINT CK_adjudication_soumission_montant CHECK (montant_soumis > 0),
  CONSTRAINT CK_adjudication_soumission_servie CHECK (quantite_servie IS NULL
                                                      OR quantite_servie >= 0)
);


GO
CREATE INDEX IX_adjudication_soumission_adjudication
  ON marche.adjudication_soumission(id_adjudication);


GO
-- Transfert de titres (EXF-170).
--   ENTRANT : les titres arrivent d'un autre teneur de compte sur un compte de la société (destination) ;
--   SORTANT : ils quittent un compte de la société (source) vers un autre teneur de compte ;
--   INTERNE : ils passent d'un compte de la société à un autre.
CREATE TABLE marche.transfert_titre (
  id                     BIGINT         IDENTITY (1, 1) NOT NULL,
  numero                 NVARCHAR (64)  NOT NULL,
  id_seance              BIGINT         NOT NULL,
  date_operation         DATE           NOT NULL,
  type_transfert         NVARCHAR (16)  NOT NULL,
  id_compte_source       BIGINT         NULL,
  id_compte_destination  BIGINT         NULL,
  id_societe_source      BIGINT         NULL,
  id_societe_destination BIGINT         NULL,
  libelle                NVARCHAR (255) NULL,
  reference              NVARCHAR (64)  NULL,
  statut                 NVARCHAR (32)  NOT NULL,
  date_validation        DATE           NULL,
  legacy_id_atlantis     BIGINT         NULL, -- Transfert.IdTransfert
  cree_le                DATETIME2 (3)  CONSTRAINT DF_transfert_titre_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par               NVARCHAR (128) NULL,
  modifie_le             DATETIME2 (3)  NULL,
  modifie_par            NVARCHAR (128) NULL,
  CONSTRAINT PK_transfert_titre PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_transfert_titre_numero UNIQUE (numero),
  CONSTRAINT FK_transfert_titre_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_transfert_titre_compte_source FOREIGN KEY (id_compte_source) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_transfert_titre_compte_destination FOREIGN KEY (id_compte_destination) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_transfert_titre_societe_source FOREIGN KEY (id_societe_source) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_transfert_titre_societe_destination FOREIGN KEY (id_societe_destination) REFERENCES referentiel.societe (id),
  CONSTRAINT CK_transfert_titre_comptes CHECK ((type_transfert = N'ENTRANT'
                                                AND id_compte_destination IS NOT NULL)
                                               OR (type_transfert = N'SORTANT'
                                                   AND id_compte_source IS NOT NULL)
                                               OR (type_transfert = N'INTERNE'
                                                   AND id_compte_source IS NOT NULL
                                                   AND id_compte_destination IS NOT NULL
                                                   AND id_compte_source <> id_compte_destination))
);


GO
-- Lignes de titres transférés. id_operation : le mouvement sur le compte de la société (sortie pour un
-- transfert sortant ou interne, entrée pour un transfert entrant). id_operation_destination : l'entrée sur le
-- compte de destination d'un transfert interne.
CREATE TABLE marche.transfert_titre_ligne (
  id                       BIGINT          IDENTITY (1, 1) NOT NULL,
  id_transfert_titre       BIGINT          NOT NULL,
  id_titre                 BIGINT          NOT NULL,
  id_operation             BIGINT          NULL,
  id_operation_destination BIGINT          NULL,
  quantite                 DECIMAL (18, 6) NOT NULL,
  cours                    DECIMAL (18, 6) NULL,
  frais_sdb                DECIMAL (18, 4) NULL,
  frais_depositaire        DECIMAL (18, 4) NULL,
  reference_depositaire    NVARCHAR (64)   NULL,
  legacy_id_atlantis       BIGINT          NULL, -- TransfertTitre.IdTransfertTitre
  cree_le                  DATETIME2 (3)   CONSTRAINT DF_transfert_titre_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                 NVARCHAR (128)  NULL,
  modifie_le               DATETIME2 (3)   NULL,
  modifie_par              NVARCHAR (128)  NULL,
  CONSTRAINT PK_transfert_titre_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_transfert_titre_ligne UNIQUE (id_transfert_titre, id_titre),
  CONSTRAINT FK_transfert_titre_ligne_transfert FOREIGN KEY (id_transfert_titre) REFERENCES marche.transfert_titre (id),
  CONSTRAINT FK_transfert_titre_ligne_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_transfert_titre_ligne_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT FK_transfert_titre_ligne_operation_destination FOREIGN KEY (id_operation_destination) REFERENCES tenue.operation (id),
  CONSTRAINT CK_transfert_titre_ligne_quantite CHECK (quantite > 0),
  CONSTRAINT CK_transfert_titre_ligne_operations CHECK (id_operation_destination <> id_operation)
);


GO
CREATE UNIQUE INDEX UX_transfert_titre_ligne_operation
  ON marche.transfert_titre_ligne(id_operation) WHERE id_operation IS NOT NULL;

CREATE UNIQUE INDEX UX_transfert_titre_ligne_operation_destination
  ON marche.transfert_titre_ligne(id_operation_destination) WHERE id_operation_destination IS NOT NULL;


GO
-- Transaction sur dossier : cession de gré à gré entre deux comptes de la société (EXF-171, EXD-013, RGM-117).
CREATE TABLE marche.transaction_dossier (
  id                  BIGINT         IDENTITY (1, 1) NOT NULL,
  numero              NVARCHAR (64)  NOT NULL,
  id_seance           BIGINT         NOT NULL,
  date_operation      DATE           NOT NULL,
  date_autorisation   DATE           NULL,
  id_compte_cedant    BIGINT         NOT NULL,
  id_compte_acquereur BIGINT         NOT NULL,
  statut              NVARCHAR (32)  NOT NULL,
  valide_par          BIGINT         NULL,
  valide_le           DATETIME2 (3)  NULL,
  legacy_id_atlantis  BIGINT         NULL, -- TransactionDossier.IdTransactionDossier
  cree_le             DATETIME2 (3)  CONSTRAINT DF_transaction_dossier_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par            NVARCHAR (128) NULL,
  modifie_le          DATETIME2 (3)  NULL,
  modifie_par         NVARCHAR (128) NULL,
  CONSTRAINT PK_transaction_dossier PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_transaction_dossier_numero UNIQUE (numero),
  CONSTRAINT FK_transaction_dossier_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_transaction_dossier_cedant FOREIGN KEY (id_compte_cedant) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_transaction_dossier_acquereur FOREIGN KEY (id_compte_acquereur) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_transaction_dossier_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_transaction_dossier_comptes CHECK (id_compte_cedant <> id_compte_acquereur)
);


GO
-- Ligne de titres d'une transaction sur dossier : deux opérations, une par partie.
-- montant_negocie = quantité × prix convenu entre les parties ; montant_brut = quantité × cours du marché,
-- assiette des commissions (RGM-117). Le détail des frais de chaque partie est dans tenue.operation_frais.
CREATE TABLE marche.transaction_dossier_ligne (
  id                      BIGINT          IDENTITY (1, 1) NOT NULL,
  id_transaction_dossier  BIGINT          NOT NULL,
  id_titre                BIGINT          NOT NULL,
  quantite                DECIMAL (18, 6) NOT NULL,
  prix_unitaire           DECIMAL (18, 6) NULL,
  cours                   DECIMAL (18, 6) NULL,
  montant_negocie         DECIMAL (18, 4) NULL,
  montant_brut            DECIMAL (18, 4) NULL,
  montant_total_cedant    DECIMAL (18, 4) NULL,
  montant_total_acquereur DECIMAL (18, 4) NULL,
  id_operation_cedant     BIGINT          NULL,
  id_operation_acquereur  BIGINT          NULL,
  legacy_id_atlantis      BIGINT          NULL, -- TransactionDossierTitre.IdTransactionDossierTitre
  cree_le                 DATETIME2 (3)   CONSTRAINT DF_transaction_dossier_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                NVARCHAR (128)  NULL,
  modifie_le              DATETIME2 (3)   NULL,
  modifie_par             NVARCHAR (128)  NULL,
  CONSTRAINT PK_transaction_dossier_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_transaction_dossier_ligne UNIQUE (id_transaction_dossier, id_titre),
  CONSTRAINT FK_transaction_dossier_ligne_dossier FOREIGN KEY (id_transaction_dossier) REFERENCES marche.transaction_dossier (id),
  CONSTRAINT FK_transaction_dossier_ligne_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_transaction_dossier_ligne_operation_cedant FOREIGN KEY (id_operation_cedant) REFERENCES tenue.operation (id),
  CONSTRAINT FK_transaction_dossier_ligne_operation_acquereur FOREIGN KEY (id_operation_acquereur) REFERENCES tenue.operation (id),
  CONSTRAINT CK_transaction_dossier_ligne_quantite CHECK (quantite > 0),
  CONSTRAINT CK_transaction_dossier_ligne_operations CHECK (id_operation_cedant <> id_operation_acquereur)
);


GO
CREATE UNIQUE INDEX UX_transaction_dossier_ligne_operation_cedant
  ON marche.transaction_dossier_ligne(id_operation_cedant) WHERE id_operation_cedant IS NOT NULL;

CREATE UNIQUE INDEX UX_transaction_dossier_ligne_operation_acquereur
  ON marche.transaction_dossier_ligne(id_operation_acquereur) WHERE id_operation_acquereur IS NOT NULL;


GO
-- Nantissement de titres et sa mainlevée (EXF-176, RGM-057, RGM-024). Les titres nantis sont bloqués par
-- tenue.blocage_quantite (type_origine = NANTISSEMENT). La table Atlantis est vide : structure seule.
CREATE TABLE marche.nantissement (
  id                      BIGINT         IDENTITY (1, 1) NOT NULL,
  numero_instruction      NVARCHAR (64)  NOT NULL,
  id_seance               BIGINT         NOT NULL,
  date_operation          DATE           NOT NULL,
  id_compte_titre         BIGINT         NOT NULL,
  id_compte_nantissement  BIGINT         NULL,
  id_societe_beneficiaire BIGINT         NULL,
  date_fin                DATE           NULL,
  motif                   NVARCHAR (500) NULL,
  reference_depositaire   NVARCHAR (64)  NULL,
  statut                  NVARCHAR (32)  NOT NULL,
  date_mainlevee          DATE           NULL,
  legacy_id_atlantis      BIGINT         NULL, -- Nantissement.IdNantissement
  cree_le                 DATETIME2 (3)  CONSTRAINT DF_nantissement_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                NVARCHAR (128) NULL,
  modifie_le              DATETIME2 (3)  NULL,
  modifie_par             NVARCHAR (128) NULL,
  CONSTRAINT PK_nantissement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_nantissement_numero_instruction UNIQUE (numero_instruction),
  CONSTRAINT FK_nantissement_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_nantissement_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_nantissement_compte_nantissement FOREIGN KEY (id_compte_nantissement) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_nantissement_societe_beneficiaire FOREIGN KEY (id_societe_beneficiaire) REFERENCES referentiel.societe (id),
  CONSTRAINT CK_nantissement_comptes CHECK (id_compte_nantissement <> id_compte_titre),
  CONSTRAINT CK_nantissement_date_fin CHECK (date_fin IS NULL
                                             OR date_fin >= date_operation),
  CONSTRAINT CK_nantissement_mainlevee CHECK (date_mainlevee IS NULL
                                              OR date_mainlevee >= date_operation)
);


GO
CREATE TABLE marche.nantissement_ligne (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_nantissement    BIGINT          NOT NULL,
  id_titre           BIGINT          NOT NULL,
  quantite           DECIMAL (18, 6) NOT NULL,
  cours              DECIMAL (18, 6) NULL,
  valorisation       DECIMAL (18, 4) NULL,
  id_operation       BIGINT          NULL,
  legacy_id_atlantis BIGINT          NULL, -- TitreNantissement.IdTitreNantissement
  cree_le            DATETIME2 (3)   CONSTRAINT DF_nantissement_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_nantissement_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_nantissement_ligne UNIQUE (id_nantissement, id_titre),
  CONSTRAINT FK_nantissement_ligne_nantissement FOREIGN KEY (id_nantissement) REFERENCES marche.nantissement (id),
  CONSTRAINT FK_nantissement_ligne_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_nantissement_ligne_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT CK_nantissement_ligne_quantite CHECK (quantite > 0)
);