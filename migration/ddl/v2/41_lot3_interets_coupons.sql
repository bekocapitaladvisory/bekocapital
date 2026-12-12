-- Lot 3 — intérêts créditeurs des comptes espèces et paiement des échéances obligataires aux porteurs.
--
-- Intérêts créditeurs (décision BEKO du 1er décembre 2026, Q-55) : un taux de la société, daté, et un taux propre à un
-- compte qui le remplace ; intérêts sur le solde créditeur de fin de journée (date de valeur), jours exacts / 365,
-- calculés par mois pour tous les comptes, versés à la validation par le middle office.
-- Échéances obligataires (EXF-180 à EXF-183, RGM-060 à RGM-063) : l'événement porte son opération de circuit
-- (enveloppe sans compte) ; la ligne de chaque porteur reçoit son opération à la validation.
-- Rejouable : chaque ajout est conditionné.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
-- Taux annuel en pourcentage. id_compte_especes NULL : taux de la société ; sinon taux propre au compte, qui prime.
-- Un taux s'arrête la veille du suivant de même portée.
IF OBJECT_ID('tenue.taux_interet_crediteur') IS NULL
  CREATE TABLE tenue.taux_interet_crediteur (
    id                BIGINT          IDENTITY (1, 1) NOT NULL,
    id_compte_especes BIGINT          NULL,
    taux              DECIMAL (9, 6)  NOT NULL,
    date_debut        DATE            NOT NULL,
    date_fin          DATE            NULL,
    motif             NVARCHAR (500)  NULL,
    cree_le           DATETIME2 (3)   CONSTRAINT DF_taux_interet_crediteur_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
    cree_par          NVARCHAR (128)  NULL,
    modifie_le        DATETIME2 (3)   NULL,
    modifie_par       NVARCHAR (128)  NULL,
    CONSTRAINT PK_taux_interet_crediteur PRIMARY KEY CLUSTERED (id),
    CONSTRAINT FK_taux_interet_crediteur_compte FOREIGN KEY (id_compte_especes) REFERENCES tenue.compte_especes (id),
    CONSTRAINT CK_taux_interet_crediteur_taux CHECK (taux >= 0 AND taux < 100),
    CONSTRAINT CK_taux_interet_crediteur_dates CHECK (date_fin IS NULL OR date_fin >= date_debut)
  );
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_taux_interet_crediteur')
  CREATE UNIQUE INDEX UX_taux_interet_crediteur ON tenue.taux_interet_crediteur(id_compte_especes, date_debut);
GO

-- Calcul des intérêts d'un mois : une ligne par compte qui en reçoit. id_operation : l'opération du circuit
-- (type INT_CALCUL, sans compte). Un seul calcul non annulé par période.
IF OBJECT_ID('tenue.calcul_interets') IS NULL
  CREATE TABLE tenue.calcul_interets (
    id             BIGINT          IDENTITY (1, 1) NOT NULL,
    numero         NVARCHAR (64)   NOT NULL,
    id_operation   BIGINT          NOT NULL,
    date_debut     DATE            NOT NULL,
    date_fin       DATE            NOT NULL,
    base_jours     SMALLINT        CONSTRAINT DF_calcul_interets_base DEFAULT 365 NOT NULL,
    nombre_comptes INT             NOT NULL,
    total_brut     DECIMAL (18, 4) NOT NULL,
    total_ircm     DECIMAL (18, 4) NOT NULL,
    total_net      DECIMAL (18, 4) NOT NULL,
    statut         NVARCHAR (32)   NOT NULL, -- EN_ATTENTE, REJETEE, VALIDEE, ANNULEE (ceux de l'opération)
    cree_le        DATETIME2 (3)   CONSTRAINT DF_calcul_interets_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
    cree_par       NVARCHAR (128)  NULL,
    modifie_le     DATETIME2 (3)   NULL,
    modifie_par    NVARCHAR (128)  NULL,
    CONSTRAINT PK_calcul_interets PRIMARY KEY CLUSTERED (id),
    CONSTRAINT UQ_calcul_interets_numero UNIQUE (numero),
    CONSTRAINT UQ_calcul_interets_operation UNIQUE (id_operation),
    CONSTRAINT FK_calcul_interets_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
    CONSTRAINT CK_calcul_interets_dates CHECK (date_fin >= date_debut),
    CONSTRAINT CK_calcul_interets_statut CHECK (statut IN (N'EN_ATTENTE', N'REJETEE', N'VALIDEE', N'ANNULEE')),
    CONSTRAINT CK_calcul_interets_totaux CHECK (total_brut >= 0 AND total_ircm >= 0 AND total_net = total_brut - total_ircm)
  );
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_calcul_interets_periode')
  CREATE UNIQUE INDEX UX_calcul_interets_periode ON tenue.calcul_interets(date_debut) WHERE statut <> N'ANNULEE';
GO

-- nombres : somme des soldes créditeurs de fin de journée sur la période ; jours : jours de solde créditeur.
-- taux_min / taux_max : taux appliqués sur la période (égaux sauf changement de taux en cours de mois).
-- La ligne validée désigne l'opération qui a crédité le compte.
IF OBJECT_ID('tenue.calcul_interets_ligne') IS NULL
  CREATE TABLE tenue.calcul_interets_ligne (
    id                 BIGINT          IDENTITY (1, 1) NOT NULL,
    id_calcul_interets BIGINT          NOT NULL,
    id_compte_especes  BIGINT          NOT NULL,
    solde_debut        DECIMAL (18, 4) NOT NULL,
    solde_fin          DECIMAL (18, 4) NOT NULL,
    nombres            DECIMAL (28, 4) NOT NULL,
    jours              INT             NOT NULL,
    taux_min           DECIMAL (9, 6)  NOT NULL,
    taux_max           DECIMAL (9, 6)  NOT NULL,
    interet_brut       DECIMAL (18, 4) NOT NULL,
    taux_ircm          DECIMAL (9, 6)  NULL,
    ircm               DECIMAL (18, 4) NOT NULL,
    interet_net        DECIMAL (18, 4) NOT NULL,
    id_operation       BIGINT          NULL,
    cree_le            DATETIME2 (3)   CONSTRAINT DF_calcul_interets_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
    cree_par           NVARCHAR (128)  NULL,
    CONSTRAINT PK_calcul_interets_ligne PRIMARY KEY CLUSTERED (id),
    CONSTRAINT UQ_calcul_interets_ligne UNIQUE (id_calcul_interets, id_compte_especes),
    CONSTRAINT FK_calcul_interets_ligne_calcul FOREIGN KEY (id_calcul_interets) REFERENCES tenue.calcul_interets (id),
    CONSTRAINT FK_calcul_interets_ligne_compte FOREIGN KEY (id_compte_especes) REFERENCES tenue.compte_especes (id),
    CONSTRAINT FK_calcul_interets_ligne_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
    CONSTRAINT CK_calcul_interets_ligne_montants CHECK (interet_brut > 0 AND ircm >= 0 AND interet_net = interet_brut - ircm),
    CONSTRAINT CK_calcul_interets_ligne_jours CHECK (jours > 0)
  );
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_calcul_interets_ligne_operation')
  CREATE UNIQUE INDEX UX_calcul_interets_ligne_operation ON tenue.calcul_interets_ligne(id_operation) WHERE id_operation IS NOT NULL;
GO

-- Événement sur valeur saisi dans la nouvelle application : son opération de circuit (type EVT_ECHEANCE), et la banque
-- par laquelle l'émetteur a payé (son compte général porte la trésorerie des pièces). Vides pour la reprise.
IF COL_LENGTH('tenue.evenement_valeur', 'id_operation') IS NULL
  ALTER TABLE tenue.evenement_valeur ADD
    id_operation BIGINT NULL CONSTRAINT FK_evenement_valeur_operation REFERENCES tenue.operation (id),
    id_societe   BIGINT NULL CONSTRAINT FK_evenement_valeur_societe REFERENCES referentiel.societe (id);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_evenement_valeur_operation')
  CREATE UNIQUE INDEX UX_evenement_valeur_operation ON tenue.evenement_valeur(id_operation) WHERE id_operation IS NOT NULL;
GO
