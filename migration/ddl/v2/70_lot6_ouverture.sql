-- Lot 6 — ouverture : relevés externes et rapprochement, dépôts à terme, OPCVM et mandats, messages sortants,
-- extranet (MODELE_DONNEES_V2.md §5.7, §5.9, §5.13, §5.16, §5.17).
-- Ce fichier pose aussi les clés étrangères que les lots précédents attendaient : referentiel.titre_opcvm.id_opcvm,
-- tenue.rapprochement_suspens.id_releve_externe et id_releve_externe_ligne, marche.ordre.id_demande_client.
USE Beko;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- =====================================================================================================
-- Relevés externes et rapprochement (EXF-222, EXF-223, EXF-331)
-- =====================================================================================================

-- Relevé reçu du dépositaire central (positions) ou d'une banque (soldes), saisi ou importé.
-- Un relevé rapproché est la pièce du rapprochement du jour : ses lignes sont figées.
CREATE TABLE tenue.releve_externe (
  id BIGINT IDENTITY(1,1) NOT NULL,
  reference NVARCHAR(64) NOT NULL,
  source NVARCHAR(32) NOT NULL,
  id_societe BIGINT NOT NULL, -- le dépositaire ou la banque
  date_releve DATE NOT NULL,
  id_seance BIGINT NOT NULL, -- séance du rapprochement
  id_lot_import BIGINT NULL,
  libelle NVARCHAR(255) NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_releve_externe_statut DEFAULT N'RECU',
  rapproche_par BIGINT NULL,
  rapproche_le DATETIME2(3) NULL,
  legacy_id_atlantis BIGINT NULL, -- RaproPortefeuilleDcbr.IdRaproPortefeuilleDcbr
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_releve_externe_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_releve_externe PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_releve_externe UNIQUE (id_societe, date_releve, reference),
  CONSTRAINT FK_releve_externe_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_releve_externe_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_releve_externe_lot_import FOREIGN KEY (id_lot_import) REFERENCES echange.lot_import (id),
  CONSTRAINT FK_releve_externe_rapproche_par FOREIGN KEY (rapproche_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_releve_externe_source CHECK (source IN (N'DEPOSITAIRE', N'BANQUE')),
  CONSTRAINT CK_releve_externe_statut CHECK (statut IN (N'RECU', N'RAPPROCHE', N'ANNULE')),
  CONSTRAINT CK_releve_externe_rapprochement CHECK (statut <> N'RAPPROCHE' OR (rapproche_par IS NOT NULL AND rapproche_le IS NOT NULL))
);
GO
-- Un fichier importé ne donne qu'un relevé (EXI-012).
CREATE UNIQUE INDEX UX_releve_externe_lot_import ON tenue.releve_externe (id_lot_import) WHERE id_lot_import IS NOT NULL;
CREATE INDEX IX_releve_externe_seance ON tenue.releve_externe (id_seance);
GO

-- Ligne d'un relevé : une position (quantité) ou un solde (montant) tel que le dépositaire ou la banque l'annonce.
-- reference_compte, code_isin, symbole, titulaire : valeurs du relevé, gardées telles quelles.
-- id_compte_*, id_titre : compte et titre BEKO reconnus au rapprochement.
-- quantite_interne, montant_interne : chiffre de BEKO à la date du relevé ; l'écart en découle.
CREATE TABLE tenue.releve_externe_ligne (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_releve_externe BIGINT NOT NULL,
  numero_ligne INT NOT NULL,
  reference_compte NVARCHAR(64) NULL,
  titulaire NVARCHAR(255) NULL,
  code_isin NVARCHAR(32) NULL,
  symbole NVARCHAR(32) NULL,
  libelle_titre NVARCHAR(255) NULL,
  quantite DECIMAL(18, 6) NULL,
  quantite_disponible DECIMAL(18, 6) NULL,
  achats_en_attente DECIMAL(18, 6) NULL,
  ventes_en_attente DECIMAL(18, 6) NULL,
  montant DECIMAL(18, 4) NULL,
  code_devise NVARCHAR(3) NULL,
  id_compte_depositaire BIGINT NULL,
  id_compte_titre BIGINT NULL,
  id_compte_especes BIGINT NULL,
  id_titre BIGINT NULL,
  quantite_interne DECIMAL(18, 6) NULL,
  montant_interne DECIMAL(18, 4) NULL,
  ecart_quantite AS (quantite - quantite_interne),
  ecart_montant AS (montant - montant_interne),
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_releve_externe_ligne_statut DEFAULT N'A_RAPPROCHER',
  observation NVARCHAR(1000) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_releve_externe_ligne_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_releve_externe_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_releve_externe_ligne UNIQUE (id_releve_externe, numero_ligne),
  CONSTRAINT UQ_releve_externe_ligne_releve UNIQUE (id_releve_externe, id), -- cible de la clé du suspens
  CONSTRAINT FK_releve_externe_ligne_releve FOREIGN KEY (id_releve_externe) REFERENCES tenue.releve_externe (id),
  CONSTRAINT FK_releve_externe_ligne_devise FOREIGN KEY (code_devise) REFERENCES referentiel.devise (code_iso),
  CONSTRAINT FK_releve_externe_ligne_compte_depositaire FOREIGN KEY (id_compte_depositaire) REFERENCES tenue.compte_depositaire (id),
  CONSTRAINT FK_releve_externe_ligne_compte_titre FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_releve_externe_ligne_compte_especes FOREIGN KEY (id_compte_especes) REFERENCES tenue.compte_especes (id),
  CONSTRAINT FK_releve_externe_ligne_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT CK_releve_externe_ligne_contenu CHECK (quantite IS NOT NULL OR montant IS NOT NULL),
  CONSTRAINT CK_releve_externe_ligne_statut CHECK (statut IN (N'A_RAPPROCHER', N'CONCORDANT', N'ECART', N'NON_IDENTIFIE')),
  -- Une ligne concordante n'a pas d'écart ; une ligne en écart en a un.
  CONSTRAINT CK_releve_externe_ligne_concordance CHECK (
    (statut <> N'CONCORDANT' OR (ISNULL(quantite, 0) = ISNULL(quantite_interne, 0) AND ISNULL(montant, 0) = ISNULL(montant_interne, 0)))
    AND (statut <> N'ECART' OR ISNULL(quantite, 0) <> ISNULL(quantite_interne, 0) OR ISNULL(montant, 0) <> ISNULL(montant_interne, 0)))
);
GO
CREATE INDEX IX_releve_externe_ligne_statut ON tenue.releve_externe_ligne (id_releve_externe, statut);
GO

-- Les lignes d'un relevé rapproché ou annulé ne s'ajoutent, ne se modifient ni ne se suppriment.
CREATE TRIGGER tenue.TR_releve_externe_ligne_fige ON tenue.releve_externe_ligne
AFTER INSERT, UPDATE, DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM tenue.releve_externe r
             WHERE r.statut <> N'RECU'
               AND (r.id IN (SELECT i.id_releve_externe FROM inserted i) OR r.id IN (SELECT d.id_releve_externe FROM deleted d)))
    THROW 51000, N'tenue.releve_externe_ligne : le relevé est rapproché ou annulé, ses lignes sont figées.', 1;
END;
GO

-- Suspens nés d'un relevé : ils désignent le relevé, et la ligne en écart quand elle existe. Une position
-- que BEKO tient et que le relevé n'annonce pas donne un suspens sans ligne. La ligne désignée est une
-- ligne de ce relevé.
ALTER TABLE tenue.rapprochement_suspens
  ADD CONSTRAINT FK_rapprochement_suspens_releve FOREIGN KEY (id_releve_externe) REFERENCES tenue.releve_externe (id),
      CONSTRAINT FK_rapprochement_suspens_releve_ligne FOREIGN KEY (id_releve_externe, id_releve_externe_ligne) REFERENCES tenue.releve_externe_ligne (id_releve_externe, id),
      CONSTRAINT CK_rapprochement_suspens_releve CHECK (
        (origine = N'RELEVE_EXTERNE' AND id_releve_externe IS NOT NULL)
        OR (origine = N'REPRISE_ATLANTIS' AND id_releve_externe IS NULL AND id_releve_externe_ligne IS NULL));
GO
CREATE INDEX IX_rapprochement_suspens_releve ON tenue.rapprochement_suspens (id_releve_externe) WHERE id_releve_externe IS NOT NULL;
GO

-- Ancienneté des suspens (EXF-222) : en jours, depuis la date du relevé ou, pour un suspens de reprise,
-- depuis sa création ; jusqu'à sa résolution, ou jusqu'à aujourd'hui s'il est ouvert.
CREATE VIEW tenue.v_rapprochement_suspens_anciennete AS
SELECT s.id AS id_rapprochement_suspens, s.origine, s.statut, s.id_compte_titre, s.id_compte_especes, s.id_titre,
       s.ecart_quantite, s.ecart_montant, s.id_releve_externe, r.source, r.id_societe,
       ISNULL(r.date_releve, CAST(s.cree_le AS DATE)) AS date_origine,
       DATEDIFF(DAY, ISNULL(r.date_releve, CAST(s.cree_le AS DATE)), ISNULL(CAST(s.resolu_le AS DATE), CAST(SYSUTCDATETIME() AS DATE))) AS anciennete_jours
FROM tenue.rapprochement_suspens s
LEFT JOIN tenue.releve_externe r ON r.id = s.id_releve_externe;
GO

-- =====================================================================================================
-- Dépôts à terme (EXF-292, EXF-175)
-- =====================================================================================================

-- Placement d'un client en dépôt à terme auprès d'une banque. id_titre désigne la fiche du DAT.
-- id_operation : l'opération qui débite le compte du client à la souscription.
-- id_placement_reconduit : le placement que celui-ci prolonge, par reconduction tacite.
CREATE TABLE marche.placement_dat (
  id BIGINT IDENTITY(1,1) NOT NULL,
  numero NVARCHAR(64) NOT NULL,
  id_seance BIGINT NOT NULL,
  date_operation DATE NOT NULL,
  date_valeur DATE NULL,
  id_compte_titre BIGINT NOT NULL,
  id_titre BIGINT NOT NULL,
  id_societe BIGINT NOT NULL, -- la banque
  valeur_nominale DECIMAL(18, 4) NULL,
  montant DECIMAL(18, 4) NOT NULL,
  taux_client DECIMAL(12, 6) NOT NULL,
  taux_banque DECIMAL(12, 6) NULL,
  taux_ircm DECIMAL(12, 6) NULL,
  duree INT NULL, -- en périodes
  periodicite NVARCHAR(64) NULL, -- liste PERIODICITE
  date_debut DATE NOT NULL,
  date_fin DATE NOT NULL,
  reconduction_tacite BIT NOT NULL CONSTRAINT DF_placement_dat_reconduction DEFAULT 0,
  id_placement_reconduit BIGINT NULL,
  libelle NVARCHAR(255) NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_placement_dat_statut DEFAULT N'EN_ATTENTE',
  valide_par BIGINT NULL,
  valide_le DATETIME2(3) NULL,
  annule_par BIGINT NULL,
  annule_le DATETIME2(3) NULL,
  motif_annulation NVARCHAR(500) NULL,
  id_operation BIGINT NULL,
  legacy_id_atlantis BIGINT NULL, -- DatSouscription.IdDatSouscription
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_placement_dat_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_placement_dat PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_placement_dat_numero UNIQUE (numero),
  CONSTRAINT FK_placement_dat_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_placement_dat_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_placement_dat_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre_dat (id_titre),
  CONSTRAINT FK_placement_dat_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_placement_dat_reconduit FOREIGN KEY (id_placement_reconduit) REFERENCES marche.placement_dat (id),
  CONSTRAINT FK_placement_dat_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_placement_dat_annule_par FOREIGN KEY (annule_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_placement_dat_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT CK_placement_dat_montants CHECK (montant > 0 AND taux_client >= 0 AND (taux_banque IS NULL OR taux_banque >= 0) AND (taux_ircm IS NULL OR taux_ircm >= 0) AND (duree IS NULL OR duree > 0)),
  CONSTRAINT CK_placement_dat_dates CHECK (date_fin >= date_debut),
  CONSTRAINT CK_placement_dat_statut CHECK (statut IN (N'EN_ATTENTE', N'VALIDE', N'REMBOURSE', N'ANNULE')),
  -- Un placement validé ou remboursé a son opération et son valideur ; un placement en attente n'a pas d'opération.
  CONSTRAINT CK_placement_dat_validation CHECK (
    (statut NOT IN (N'VALIDE', N'REMBOURSE') OR (id_operation IS NOT NULL AND valide_par IS NOT NULL AND valide_le IS NOT NULL))
    AND (statut <> N'EN_ATTENTE' OR id_operation IS NULL)),
  CONSTRAINT CK_placement_dat_annulation CHECK (statut <> N'ANNULE' OR annule_le IS NOT NULL),
  CONSTRAINT CK_placement_dat_reconduit CHECK (id_placement_reconduit IS NULL OR id_placement_reconduit <> id)
);
GO
CREATE UNIQUE INDEX UX_placement_dat_operation ON marche.placement_dat (id_operation) WHERE id_operation IS NOT NULL;
CREATE UNIQUE INDEX UX_placement_dat_reconduit ON marche.placement_dat (id_placement_reconduit) WHERE id_placement_reconduit IS NOT NULL;
CREATE INDEX IX_placement_dat_compte ON marche.placement_dat (id_compte_titre, statut);
GO

-- Remboursement d'un placement : capital et intérêts versés au client, à l'échéance ou à chaque période.
-- La retenue IRCM est aussi une ligne de frais de l'opération (tenue.operation_frais).
CREATE TABLE marche.placement_dat_remboursement (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_placement_dat BIGINT NOT NULL,
  numero NVARCHAR(64) NOT NULL,
  id_seance BIGINT NOT NULL,
  date_operation DATE NOT NULL,
  date_valeur DATE NULL,
  date_echeance DATE NULL,
  capital_attendu DECIMAL(18, 4) NULL,
  interets_attendus DECIMAL(18, 4) NULL,
  capital_rembourse DECIMAL(18, 4) NOT NULL CONSTRAINT DF_placement_dat_remb_capital DEFAULT 0,
  interets_payes DECIMAL(18, 4) NOT NULL CONSTRAINT DF_placement_dat_remb_interets DEFAULT 0,
  taux_ircm DECIMAL(12, 6) NULL,
  montant_ircm DECIMAL(18, 4) NULL,
  libelle NVARCHAR(255) NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_placement_dat_remb_statut DEFAULT N'EN_ATTENTE',
  valide_par BIGINT NULL,
  valide_le DATETIME2(3) NULL,
  annule_par BIGINT NULL,
  annule_le DATETIME2(3) NULL,
  id_operation BIGINT NULL,
  legacy_id_atlantis BIGINT NULL, -- DatRemboursement.IdDatRemboursement
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_placement_dat_remb_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_placement_dat_remboursement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_placement_dat_remboursement_numero UNIQUE (numero),
  CONSTRAINT FK_placement_dat_remb_placement FOREIGN KEY (id_placement_dat) REFERENCES marche.placement_dat (id),
  CONSTRAINT FK_placement_dat_remb_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_placement_dat_remb_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_placement_dat_remb_annule_par FOREIGN KEY (annule_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_placement_dat_remb_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT CK_placement_dat_remb_montants CHECK (capital_rembourse >= 0 AND interets_payes >= 0 AND capital_rembourse + interets_payes > 0
                                                   AND (montant_ircm IS NULL OR montant_ircm >= 0) AND (taux_ircm IS NULL OR taux_ircm >= 0)),
  CONSTRAINT CK_placement_dat_remb_statut CHECK (statut IN (N'EN_ATTENTE', N'VALIDE', N'ANNULE')),
  CONSTRAINT CK_placement_dat_remb_validation CHECK (
    (statut <> N'VALIDE' OR (id_operation IS NOT NULL AND valide_par IS NOT NULL AND valide_le IS NOT NULL))
    AND (statut <> N'EN_ATTENTE' OR id_operation IS NULL)),
  CONSTRAINT CK_placement_dat_remb_annulation CHECK (statut <> N'ANNULE' OR annule_le IS NOT NULL)
);
GO
CREATE UNIQUE INDEX UX_placement_dat_remb_operation ON marche.placement_dat_remboursement (id_operation) WHERE id_operation IS NOT NULL;
CREATE INDEX IX_placement_dat_remb_placement ON marche.placement_dat_remboursement (id_placement_dat);
GO

-- Un placement ne se rembourse que s'il est validé, et le capital remboursé ne dépasse pas le montant placé.
CREATE TRIGGER marche.TR_placement_dat_remboursement_capital ON marche.placement_dat_remboursement
AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM inserted i JOIN marche.placement_dat p ON p.id = i.id_placement_dat
             WHERE i.statut <> N'ANNULE' AND p.statut NOT IN (N'VALIDE', N'REMBOURSE'))
    THROW 51000, N'marche.placement_dat_remboursement : le placement n''est pas validé.', 1;
  IF EXISTS (SELECT 1 FROM marche.placement_dat p
             JOIN marche.placement_dat_remboursement r ON r.id_placement_dat = p.id AND r.statut <> N'ANNULE'
             WHERE p.id IN (SELECT i.id_placement_dat FROM inserted i)
             GROUP BY p.id, p.montant HAVING SUM(r.capital_rembourse) > p.montant)
    THROW 51000, N'marche.placement_dat_remboursement : le capital remboursé dépasse le montant du placement.', 1;
END;
GO

-- Encours d'un placement : capital restant dû après les remboursements validés.
CREATE VIEW marche.v_placement_dat_encours AS
SELECT p.id AS id_placement_dat, p.numero, p.id_compte_titre, p.id_titre, p.id_societe, p.statut, p.montant, p.date_fin,
       ISNULL(SUM(r.capital_rembourse), 0) AS capital_rembourse,
       ISNULL(SUM(r.interets_payes), 0) AS interets_payes,
       p.montant - ISNULL(SUM(r.capital_rembourse), 0) AS capital_restant
FROM marche.placement_dat p
LEFT JOIN marche.placement_dat_remboursement r ON r.id_placement_dat = p.id AND r.statut = N'VALIDE'
GROUP BY p.id, p.numero, p.id_compte_titre, p.id_titre, p.id_societe, p.statut, p.montant, p.date_fin;
GO

-- =====================================================================================================
-- Messages sortants (EXI-011, EXT-036)
-- =====================================================================================================

-- File des messages et fichiers à émettre : instructions au dépositaire, virements aux banques, export
-- comptable, réplication vers l'extranet, SMS. Un message rejoué porte la même clé d'idempotence et n'est
-- émis qu'une fois. type_entite, id_entite : l'objet BEKO à l'origine du message.
CREATE TABLE echange.message_sortant (
  id BIGINT IDENTITY(1,1) NOT NULL,
  reference NVARCHAR(64) NOT NULL,
  type_flux NVARCHAR(64) NOT NULL,
  canal NVARCHAR(32) NOT NULL,
  id_format_fichier BIGINT NULL,
  destinataire NVARCHAR(255) NOT NULL,
  id_societe BIGINT NULL,
  id_seance BIGINT NULL,
  contenu NVARCHAR(MAX) NULL,
  id_document BIGINT NULL,
  empreinte NVARCHAR(128) NULL,
  cle_idempotence NVARCHAR(128) NULL,
  type_entite NVARCHAR(64) NULL,
  id_entite BIGINT NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_message_sortant_statut DEFAULT N'A_EMETTRE',
  tentatives INT NOT NULL CONSTRAINT DF_message_sortant_tentatives DEFAULT 0,
  prochaine_tentative_le DATETIME2(3) NULL,
  emis_le DATETIME2(3) NULL,
  acquitte_le DATETIME2(3) NULL,
  reference_externe NVARCHAR(128) NULL,
  erreur NVARCHAR(1000) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_message_sortant_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_message_sortant PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_message_sortant_reference UNIQUE (reference),
  CONSTRAINT FK_message_sortant_format FOREIGN KEY (id_format_fichier) REFERENCES echange.format_fichier (id),
  CONSTRAINT FK_message_sortant_societe FOREIGN KEY (id_societe) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_message_sortant_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_message_sortant_document FOREIGN KEY (id_document) REFERENCES referentiel.document (id),
  CONSTRAINT CK_message_sortant_canal CHECK (canal IN (N'FICHIER', N'API', N'FILE_MESSAGES', N'COURRIEL', N'SMS')),
  CONSTRAINT CK_message_sortant_contenu CHECK (contenu IS NOT NULL OR id_document IS NOT NULL),
  CONSTRAINT CK_message_sortant_statut CHECK (statut IN (N'A_EMETTRE', N'EMIS', N'ACQUITTE', N'REJETE', N'ECHEC', N'ANNULE')),
  CONSTRAINT CK_message_sortant_emission CHECK ((statut NOT IN (N'EMIS', N'ACQUITTE', N'REJETE') OR emis_le IS NOT NULL) AND (statut <> N'A_EMETTRE' OR emis_le IS NULL)),
  CONSTRAINT CK_message_sortant_acquittement CHECK (statut <> N'ACQUITTE' OR acquitte_le IS NOT NULL),
  CONSTRAINT CK_message_sortant_tentatives CHECK (tentatives >= 0),
  CONSTRAINT CK_message_sortant_entite CHECK (id_entite IS NULL OR type_entite IS NOT NULL)
);
GO
CREATE UNIQUE INDEX UX_message_sortant_idempotence ON echange.message_sortant (cle_idempotence) WHERE cle_idempotence IS NOT NULL;
CREATE INDEX IX_message_sortant_statut ON echange.message_sortant (statut, prochaine_tentative_le);
CREATE INDEX IX_message_sortant_entite ON echange.message_sortant (type_entite, id_entite) WHERE id_entite IS NOT NULL;
GO

-- =====================================================================================================
-- Extranet — portail client (EXF-280 à EXF-283, RGM-078, EXN-020)
-- =====================================================================================================

-- Accès d'un client au portail, ouvert depuis le back office (EXF-283). id_tiers : la personne qui utilise
-- l'accès quand elle n'est pas le client lui-même (représentant d'une personne morale, mandataire).
-- Un accès actif a la double authentification (EXN-020) et le moyen de la recevoir.
CREATE TABLE extranet.compte_acces (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_client BIGINT NOT NULL,
  id_tiers BIGINT NULL,
  login NVARCHAR(128) NOT NULL,
  email NVARCHAR(255) NULL,
  telephone NVARCHAR(32) NULL,
  empreinte_mot_de_passe NVARCHAR(255) NULL,
  doit_changer_mot_de_passe BIT NOT NULL CONSTRAINT DF_compte_acces_changer DEFAULT 1,
  double_authentification BIT NOT NULL CONSTRAINT DF_compte_acces_double_auth DEFAULT 1,
  mode_double_authentification NVARCHAR(16) NULL,
  echecs_consecutifs INT NOT NULL CONSTRAINT DF_compte_acces_echecs DEFAULT 0,
  verrouille_jusqu_a DATETIME2(3) NULL,
  langue NVARCHAR(2) NOT NULL CONSTRAINT DF_compte_acces_langue DEFAULT N'FR',
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_compte_acces_statut DEFAULT N'EN_ATTENTE',
  ouvert_par BIGINT NULL,
  ouvert_le DATETIME2(3) NULL,
  ferme_le DATETIME2(3) NULL,
  motif_fermeture NVARCHAR(500) NULL,
  derniere_connexion DATETIME2(3) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_compte_acces_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_compte_acces PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_compte_acces_login UNIQUE (login),
  CONSTRAINT FK_compte_acces_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_compte_acces_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id),
  CONSTRAINT FK_compte_acces_ouvert_par FOREIGN KEY (ouvert_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_compte_acces_mode CHECK (mode_double_authentification IS NULL OR mode_double_authentification IN (N'SMS', N'COURRIEL', N'APPLICATION')),
  CONSTRAINT CK_compte_acces_moyen CHECK ((mode_double_authentification <> N'SMS' OR telephone IS NOT NULL) AND (mode_double_authentification <> N'COURRIEL' OR email IS NOT NULL)),
  CONSTRAINT CK_compte_acces_langue CHECK (langue IN (N'FR', N'EN')),
  CONSTRAINT CK_compte_acces_statut CHECK (statut IN (N'EN_ATTENTE', N'ACTIF', N'SUSPENDU', N'FERME')),
  CONSTRAINT CK_compte_acces_actif CHECK (statut <> N'ACTIF' OR (double_authentification = 1 AND mode_double_authentification IS NOT NULL AND ouvert_par IS NOT NULL AND ouvert_le IS NOT NULL)),
  CONSTRAINT CK_compte_acces_fermeture CHECK (statut <> N'FERME' OR ferme_le IS NOT NULL),
  CONSTRAINT CK_compte_acces_echecs CHECK (echecs_consecutifs >= 0)
);
GO
CREATE INDEX IX_compte_acces_client ON extranet.compte_acces (id_client);
GO

-- Comptes titres visibles par un accès, et profil extranet qui dit ce que l'accès peut y faire.
-- Un droit se retire en le désactivant : les demandes déjà reçues y restent rattachées.
CREATE TABLE extranet.acces_compte (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_compte_acces BIGINT NOT NULL,
  id_compte_titre BIGINT NOT NULL,
  id_profil BIGINT NOT NULL,
  actif BIT NOT NULL CONSTRAINT DF_acces_compte_actif DEFAULT 1,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_acces_compte_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_acces_compte PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_acces_compte UNIQUE (id_compte_acces, id_compte_titre),
  CONSTRAINT FK_acces_compte_acces FOREIGN KEY (id_compte_acces) REFERENCES extranet.compte_acces (id),
  CONSTRAINT FK_acces_compte_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_acces_compte_profil FOREIGN KEY (id_profil) REFERENCES securite.profil (id)
);
GO

-- Un accès au portail ne reçoit qu'un profil extranet, jamais un profil du back office.
CREATE TRIGGER extranet.TR_acces_compte_profil ON extranet.acces_compte
AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM inserted i JOIN securite.profil p ON p.id = i.id_profil WHERE p.extranet = 0)
    THROW 51000, N'extranet.acces_compte : le profil désigné n''est pas un profil extranet.', 1;
END;
GO

-- Ordres et demandes saisis en ligne (EXF-163, EXF-281). Le portail dépose la demande ; le back office la
-- contrôle, puis l'intègre ou la rejette (RGM-078). contenu : la saisie du client, en JSON.
-- cle_idempotence : posée par le portail, elle empêche qu'une demande rejouée après une coupure soit reçue
-- deux fois (EXT-036). type_entite, id_entite : l'objet BEKO créé à l'intégration (ordre, souscription,
-- virement, transfert…), ou l'ordre annulé pour une demande d'annulation.
CREATE TABLE extranet.demande_client (
  id BIGINT IDENTITY(1,1) NOT NULL,
  numero NVARCHAR(64) NOT NULL,
  id_compte_acces BIGINT NOT NULL,
  id_compte_titre BIGINT NOT NULL,
  type_demande NVARCHAR(32) NOT NULL,
  contenu NVARCHAR(MAX) NOT NULL,
  note_client NVARCHAR(1000) NULL,
  cle_idempotence NVARCHAR(128) NOT NULL,
  id_demande_initiale BIGINT NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_demande_client_statut DEFAULT N'RECUE',
  saisie_le DATETIME2(3) NULL,
  recue_le DATETIME2(3) NOT NULL CONSTRAINT DF_demande_client_recue_le DEFAULT SYSUTCDATETIME(),
  traitee_par BIGINT NULL,
  traitee_le DATETIME2(3) NULL,
  motif_rejet NVARCHAR(1000) NULL,
  reponse NVARCHAR(1000) NULL,
  type_entite NVARCHAR(64) NULL,
  id_entite BIGINT NULL,
  legacy_id_atlantis BIGINT NULL, -- OrdreExtranet.IdOrdreExtranet
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_demande_client_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_demande_client PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_demande_client_numero UNIQUE (numero),
  CONSTRAINT UQ_demande_client_idempotence UNIQUE (cle_idempotence),
  -- Une demande ne porte que sur un compte que l'accès a le droit de voir.
  CONSTRAINT FK_demande_client_acces_compte FOREIGN KEY (id_compte_acces, id_compte_titre) REFERENCES extranet.acces_compte (id_compte_acces, id_compte_titre),
  CONSTRAINT FK_demande_client_initiale FOREIGN KEY (id_demande_initiale) REFERENCES extranet.demande_client (id),
  CONSTRAINT FK_demande_client_traitee_par FOREIGN KEY (traitee_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_demande_client_type CHECK (type_demande IN (N'ORDRE_BOURSE', N'SOUSCRIPTION', N'SOUSCRIPTION_OPCVM', N'RACHAT_OPCVM', N'VIREMENT', N'TRANSFERT_TITRES', N'ANNULATION_ORDRE')),
  CONSTRAINT CK_demande_client_contenu CHECK (ISJSON(contenu) = 1),
  CONSTRAINT CK_demande_client_statut CHECK (statut IN (N'RECUE', N'EN_CONTROLE', N'INTEGREE', N'REJETEE', N'ANNULEE')),
  -- RGM-078 : une demande n'est intégrée ou rejetée que par un utilisateur du back office.
  CONSTRAINT CK_demande_client_traitement CHECK (statut NOT IN (N'INTEGREE', N'REJETEE') OR (traitee_par IS NOT NULL AND traitee_le IS NOT NULL)),
  CONSTRAINT CK_demande_client_integration CHECK ((statut = N'INTEGREE' AND type_entite IS NOT NULL AND id_entite IS NOT NULL) OR (statut <> N'INTEGREE' AND id_entite IS NULL)),
  CONSTRAINT CK_demande_client_rejet CHECK (statut <> N'REJETEE' OR motif_rejet IS NOT NULL),
  CONSTRAINT CK_demande_client_annulation CHECK (type_demande <> N'ANNULATION_ORDRE' OR id_demande_initiale IS NOT NULL)
);
GO
CREATE INDEX IX_demande_client_statut ON extranet.demande_client (statut, recue_le);
CREATE INDEX IX_demande_client_entite ON extranet.demande_client (type_entite, id_entite) WHERE id_entite IS NOT NULL;
GO

-- Un ordre de bourse né d'une demande en ligne la désigne ; une demande ne donne qu'un ordre.
ALTER TABLE marche.ordre
  ADD CONSTRAINT FK_ordre_demande_client FOREIGN KEY (id_demande_client) REFERENCES extranet.demande_client (id);
GO
CREATE UNIQUE INDEX UX_ordre_demande_client ON marche.ordre (id_demande_client) WHERE id_demande_client IS NOT NULL;
GO

-- Contrôle RGM-078 : ordres de bourse nés d'une demande en ligne que le back office n'a pas intégrée, ou
-- dont la demande désigne un autre objet ou un autre compte. La vue est vide quand la règle est tenue.
CREATE VIEW extranet.v_ordre_sans_validation AS
SELECT o.id AS id_ordre, o.numero, o.id_compte_titre, o.id_demande_client, d.statut AS statut_demande, d.traitee_par, d.type_entite, d.id_entite,
       d.id_compte_titre AS id_compte_titre_demande
FROM marche.ordre o
JOIN extranet.demande_client d ON d.id = o.id_demande_client
WHERE d.statut <> N'INTEGREE' OR d.traitee_par IS NULL OR d.type_entite <> N'marche.ordre' OR d.id_entite <> o.id
   OR d.id_compte_titre <> o.id_compte_titre;
GO

-- Alertes choisies par le client sur un de ses comptes, avec leurs seuils (EXF-281). Le type est un type
-- d'alerte de referentiel.configuration_alerte ; id_titre précise le titre suivi pour une alerte de cours.
CREATE TABLE extranet.abonnement_alerte (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_compte_acces BIGINT NOT NULL,
  id_compte_titre BIGINT NOT NULL,
  type_alerte NVARCHAR(64) NOT NULL,
  id_titre BIGINT NULL,
  valeur_min DECIMAL(18, 4) NULL,
  valeur_max DECIMAL(18, 4) NULL,
  taux_min DECIMAL(12, 6) NULL,
  taux_max DECIMAL(12, 6) NULL,
  canal NVARCHAR(16) NULL,
  actif BIT NOT NULL CONSTRAINT DF_abonnement_alerte_actif DEFAULT 1,
  legacy_id_atlantis BIGINT NULL, -- CompteAlerteParametre.IdCompteAlerteParametre
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_abonnement_alerte_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_abonnement_alerte PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_abonnement_alerte UNIQUE (id_compte_acces, id_compte_titre, type_alerte, id_titre),
  CONSTRAINT FK_abonnement_alerte_acces_compte FOREIGN KEY (id_compte_acces, id_compte_titre) REFERENCES extranet.acces_compte (id_compte_acces, id_compte_titre),
  CONSTRAINT FK_abonnement_alerte_type FOREIGN KEY (type_alerte) REFERENCES referentiel.configuration_alerte (type_alerte),
  CONSTRAINT FK_abonnement_alerte_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT CK_abonnement_alerte_bornes CHECK ((valeur_min IS NULL OR valeur_max IS NULL OR valeur_min <= valeur_max) AND (taux_min IS NULL OR taux_max IS NULL OR taux_min <= taux_max)),
  CONSTRAINT CK_abonnement_alerte_canal CHECK (canal IS NULL OR canal IN (N'COURRIEL', N'SMS'))
);
GO

-- Foire aux questions du portail, administrée depuis le back office (EXF-283), en français et en anglais (EXF-282).
CREATE TABLE extranet.faq (
  id BIGINT IDENTITY(1,1) NOT NULL,
  question NVARCHAR(500) NOT NULL,
  reponse NVARCHAR(MAX) NOT NULL,
  langue NVARCHAR(2) NOT NULL CONSTRAINT DF_faq_langue DEFAULT N'FR',
  ordre INT NULL,
  actif BIT NOT NULL CONSTRAINT DF_faq_actif DEFAULT 1,
  legacy_id_atlantis BIGINT NULL, -- FoireAuxQuestion.IdFoireAuxQuestion
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_faq_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_faq PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_faq UNIQUE (question, langue),
  CONSTRAINT CK_faq_langue CHECK (langue IN (N'FR', N'EN'))
);
GO

-- Lexique du portail (EXF-283).
CREATE TABLE extranet.lexique (
  id BIGINT IDENTITY(1,1) NOT NULL,
  code NVARCHAR(64) NULL,
  expression NVARCHAR(255) NOT NULL,
  definition NVARCHAR(MAX) NOT NULL,
  langue NVARCHAR(2) NOT NULL CONSTRAINT DF_lexique_langue DEFAULT N'FR',
  actif BIT NOT NULL CONSTRAINT DF_lexique_actif DEFAULT 1,
  legacy_id_atlantis BIGINT NULL, -- Lexique.IdLexique
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_lexique_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_lexique PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_lexique UNIQUE (expression, langue),
  CONSTRAINT CK_lexique_langue CHECK (langue IN (N'FR', N'EN'))
);
GO

-- Messagerie sécurisée entre le client et le back office (EXF-281). Un message envoyé ne se modifie ni ne
-- se supprime ; seule sa date de lecture se pose ensuite. Un message du back office a son auteur.
CREATE TABLE extranet.message (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_compte_acces BIGINT NOT NULL,
  sens NVARCHAR(16) NOT NULL,
  objet NVARCHAR(255) NULL,
  contenu NVARCHAR(MAX) NOT NULL,
  id_message_parent BIGINT NULL,
  id_utilisateur BIGINT NULL,
  id_document BIGINT NULL,
  envoye_le DATETIME2(3) NOT NULL CONSTRAINT DF_message_envoye_le DEFAULT SYSUTCDATETIME(),
  lu_le DATETIME2(3) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_message_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  CONSTRAINT PK_message PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_message_acces FOREIGN KEY (id_compte_acces) REFERENCES extranet.compte_acces (id),
  CONSTRAINT FK_message_parent FOREIGN KEY (id_message_parent) REFERENCES extranet.message (id),
  CONSTRAINT FK_message_utilisateur FOREIGN KEY (id_utilisateur) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_message_document FOREIGN KEY (id_document) REFERENCES referentiel.document (id),
  CONSTRAINT CK_message_sens CHECK (sens IN (N'CLIENT', N'BACK_OFFICE')),
  CONSTRAINT CK_message_auteur CHECK ((sens = N'BACK_OFFICE' AND id_utilisateur IS NOT NULL) OR (sens = N'CLIENT' AND id_utilisateur IS NULL))
);
GO
CREATE INDEX IX_message_acces ON extranet.message (id_compte_acces, envoye_le);
GO

CREATE TRIGGER extranet.TR_message_fige ON extranet.message
AFTER UPDATE, DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  IF NOT EXISTS (SELECT 1 FROM inserted)
     OR UPDATE(id_compte_acces) OR UPDATE(sens) OR UPDATE(objet) OR UPDATE(contenu) OR UPDATE(id_message_parent)
     OR UPDATE(id_utilisateur) OR UPDATE(id_document) OR UPDATE(envoye_le)
    THROW 51000, N'extranet.message : un message envoyé ne se modifie ni ne se supprime ; seule sa date de lecture se pose.', 1;
END;
GO

-- =====================================================================================================
-- Gestion — OPCVM et mandats (EXF-200 à EXF-202, EXF-136, ARB-02)
-- =====================================================================================================

-- Fonds géré par la société : celui dont elle calcule la valeur liquidative. Un fonds simplement distribué
-- n'a que sa fiche d'instrument (referentiel.titre_opcvm). id_compte_titre : le compte du fonds dans les livres.
CREATE TABLE gestion.opcvm (
  id BIGINT IDENTITY(1,1) NOT NULL,
  code NVARCHAR(32) NOT NULL,
  libelle NVARCHAR(255) NOT NULL,
  type_fonds NVARCHAR(64) NULL, -- liste TYPE_FONDS
  numero_agrement NVARCHAR(64) NULL,
  date_agrement DATE NULL,
  date_creation DATE NULL,
  id_societe_depositaire BIGINT NULL,
  code_devise NVARCHAR(3) NOT NULL CONSTRAINT DF_opcvm_devise DEFAULT N'XAF',
  id_compte_titre BIGINT NULL,
  periodicite_vl NVARCHAR(64) NULL, -- liste PERIODICITE
  capital_depart DECIMAL(18, 4) NULL,
  taux_frais_gestion DECIMAL(12, 6) NULL,
  taux_commission_performance DECIMAL(12, 6) NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_opcvm_statut DEFAULT N'ACTIF',
  date_liquidation DATE NULL,
  legacy_id_atlantis BIGINT NULL, -- Fcp.IdFcp
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_opcvm_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_opcvm PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_opcvm_code UNIQUE (code),
  CONSTRAINT FK_opcvm_depositaire FOREIGN KEY (id_societe_depositaire) REFERENCES referentiel.societe (id),
  CONSTRAINT FK_opcvm_devise FOREIGN KEY (code_devise) REFERENCES referentiel.devise (code_iso),
  CONSTRAINT FK_opcvm_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT CK_opcvm_statut CHECK (statut IN (N'ACTIF', N'SUSPENDU', N'LIQUIDE')),
  CONSTRAINT CK_opcvm_liquidation CHECK (statut <> N'LIQUIDE' OR date_liquidation IS NOT NULL),
  CONSTRAINT CK_opcvm_taux CHECK ((taux_frais_gestion IS NULL OR taux_frais_gestion >= 0) AND (taux_commission_performance IS NULL OR taux_commission_performance >= 0))
);
GO

-- La fiche d'instrument d'un fonds géré désigne ce fonds.
ALTER TABLE referentiel.titre_opcvm
  ADD CONSTRAINT FK_titre_opcvm_opcvm FOREIGN KEY (id_opcvm) REFERENCES gestion.opcvm (id);
GO
CREATE INDEX IX_titre_opcvm_opcvm ON referentiel.titre_opcvm (id_opcvm) WHERE id_opcvm IS NOT NULL;
GO

-- Ordre de souscription ou de rachat de parts (EXF-200, EXD-015). id_titre désigne la fiche du fonds, géré
-- ou non par la société. Le client saisit un montant ou un nombre de parts ; l'autre valeur se calcule à la
-- valeur liquidative du fonds à la date de l'ordre (RGM-070). Un ordre validé a ses parts, sa valeur
-- liquidative et son opération. La commission de la société et la TVA sont des lignes de frais de l'opération.
CREATE TABLE gestion.ordre_souscription_rachat (
  id BIGINT IDENTITY(1,1) NOT NULL,
  numero NVARCHAR(64) NOT NULL,
  reference NVARCHAR(64) NULL,
  id_seance BIGINT NOT NULL,
  date_operation DATE NOT NULL,
  date_valeur DATE NULL,
  id_compte_titre BIGINT NOT NULL,
  id_titre BIGINT NOT NULL,
  sens NVARCHAR(16) NOT NULL,
  type_valeur_saisie NVARCHAR(16) NOT NULL,
  valeur_saisie DECIMAL(18, 6) NOT NULL,
  nombre_parts DECIMAL(18, 6) NULL,
  vl_appliquee DECIMAL(18, 6) NULL,
  date_vl DATE NULL,
  montant_brut DECIMAL(18, 4) NULL,
  taux_droits DECIMAL(12, 6) NULL,
  montant_droits DECIMAL(18, 4) NULL,
  total_frais DECIMAL(18, 4) NULL,
  montant_total DECIMAL(18, 4) NULL,
  apport_de_titres BIT NOT NULL CONSTRAINT DF_ordre_sr_apport DEFAULT 0,
  libelle NVARCHAR(255) NULL,
  observation NVARCHAR(1000) NULL,
  id_lot_import BIGINT NULL,
  force BIT NOT NULL CONSTRAINT DF_ordre_sr_force DEFAULT 0,
  force_par BIGINT NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_ordre_sr_statut DEFAULT N'EN_ATTENTE',
  valide_par BIGINT NULL,
  valide_le DATETIME2(3) NULL,
  annule_par BIGINT NULL,
  annule_le DATETIME2(3) NULL,
  motif_annulation NVARCHAR(500) NULL,
  id_operation BIGINT NULL,
  legacy_table_atlantis NVARCHAR(64) NULL, -- FcpOrdre, FcpTransaction
  legacy_id_atlantis BIGINT NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_ordre_sr_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_ordre_souscription_rachat PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_ordre_souscription_rachat_numero UNIQUE (numero),
  CONSTRAINT FK_ordre_sr_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_ordre_sr_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_ordre_sr_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre_opcvm (id_titre),
  CONSTRAINT FK_ordre_sr_lot_import FOREIGN KEY (id_lot_import) REFERENCES echange.lot_import (id),
  CONSTRAINT FK_ordre_sr_force_par FOREIGN KEY (force_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_ordre_sr_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_ordre_sr_annule_par FOREIGN KEY (annule_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_ordre_sr_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT CK_ordre_sr_sens CHECK (sens IN (N'SOUSCRIPTION', N'RACHAT')),
  CONSTRAINT CK_ordre_sr_saisie CHECK (type_valeur_saisie IN (N'MONTANT', N'PARTS') AND valeur_saisie > 0),
  CONSTRAINT CK_ordre_sr_valeurs CHECK ((nombre_parts IS NULL OR nombre_parts > 0) AND (vl_appliquee IS NULL OR vl_appliquee > 0)
                                        AND (montant_droits IS NULL OR montant_droits >= 0) AND (total_frais IS NULL OR total_frais >= 0)),
  CONSTRAINT CK_ordre_sr_statut CHECK (statut IN (N'EN_ATTENTE', N'EN_COURS', N'VALIDE', N'ANNULE')),
  CONSTRAINT CK_ordre_sr_validation CHECK (
    (statut <> N'VALIDE' OR (id_operation IS NOT NULL AND nombre_parts IS NOT NULL AND vl_appliquee IS NOT NULL AND date_vl IS NOT NULL
                             AND valide_par IS NOT NULL AND valide_le IS NOT NULL))
    AND (statut NOT IN (N'EN_ATTENTE', N'EN_COURS') OR id_operation IS NULL)),
  CONSTRAINT CK_ordre_sr_annulation CHECK (statut <> N'ANNULE' OR annule_le IS NOT NULL),
  CONSTRAINT CK_ordre_sr_forcage CHECK (force = 0 OR force_par IS NOT NULL)
);
GO
CREATE UNIQUE INDEX UX_ordre_sr_operation ON gestion.ordre_souscription_rachat (id_operation) WHERE id_operation IS NOT NULL;
CREATE INDEX IX_ordre_sr_compte ON gestion.ordre_souscription_rachat (id_compte_titre, statut);
CREATE INDEX IX_ordre_sr_titre ON gestion.ordre_souscription_rachat (id_titre, date_operation);
GO

-- Calcul de la valeur liquidative d'un fonds géré, à une séance (EXF-202). Plusieurs calculs peuvent être
-- faits ; un seul est validé. actif_net = actif_brut − frais_provisionnes.
CREATE TABLE gestion.calcul_vl (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_opcvm BIGINT NOT NULL,
  id_seance BIGINT NOT NULL,
  actif_brut DECIMAL(18, 4) NULL,
  frais_provisionnes DECIMAL(18, 4) NOT NULL CONSTRAINT DF_calcul_vl_frais DEFAULT 0,
  actif_net DECIMAL(18, 4) NOT NULL,
  nombre_parts DECIMAL(18, 6) NOT NULL,
  valeur_liquidative DECIMAL(18, 6) NOT NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_calcul_vl_statut DEFAULT N'CALCULE',
  calcule_par BIGINT NULL,
  valide_par BIGINT NULL,
  valide_le DATETIME2(3) NULL,
  commentaire NVARCHAR(1000) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_calcul_vl_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_calcul_vl PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_calcul_vl_opcvm FOREIGN KEY (id_opcvm) REFERENCES gestion.opcvm (id),
  CONSTRAINT FK_calcul_vl_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_calcul_vl_calcule_par FOREIGN KEY (calcule_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_calcul_vl_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_calcul_vl_valeurs CHECK (nombre_parts > 0 AND valeur_liquidative > 0 AND frais_provisionnes >= 0),
  CONSTRAINT CK_calcul_vl_actif CHECK (actif_brut IS NULL OR actif_net = actif_brut - frais_provisionnes),
  CONSTRAINT CK_calcul_vl_statut CHECK (statut IN (N'CALCULE', N'VALIDE', N'REJETE')),
  CONSTRAINT CK_calcul_vl_validation CHECK (statut <> N'VALIDE' OR (valide_par IS NOT NULL AND valide_le IS NOT NULL))
);
GO
CREATE UNIQUE INDEX UX_calcul_vl_valide ON gestion.calcul_vl (id_opcvm, id_seance) WHERE statut = N'VALIDE';
CREATE INDEX IX_calcul_vl_opcvm ON gestion.calcul_vl (id_opcvm, id_seance);
GO

-- Inventaire valorisé d'un calcul : les titres du fonds, ses liquidités et ses autres éléments d'actif.
CREATE TABLE gestion.calcul_vl_ligne (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_calcul_vl BIGINT NOT NULL,
  nature NVARCHAR(16) NOT NULL CONSTRAINT DF_calcul_vl_ligne_nature DEFAULT N'TITRE',
  id_titre BIGINT NULL,
  libelle NVARCHAR(255) NULL,
  quantite DECIMAL(18, 6) NULL,
  cours DECIMAL(18, 6) NULL,
  valorisation DECIMAL(18, 4) NOT NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_calcul_vl_ligne_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_calcul_vl_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_calcul_vl_ligne_calcul FOREIGN KEY (id_calcul_vl) REFERENCES gestion.calcul_vl (id),
  CONSTRAINT FK_calcul_vl_ligne_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT CK_calcul_vl_ligne_nature CHECK (nature IN (N'TITRE', N'LIQUIDITES', N'AUTRE')),
  CONSTRAINT CK_calcul_vl_ligne_titre CHECK ((nature = N'TITRE' AND id_titre IS NOT NULL AND quantite IS NOT NULL AND cours IS NOT NULL)
                                             OR (nature <> N'TITRE' AND id_titre IS NULL))
);
GO
CREATE UNIQUE INDEX UX_calcul_vl_ligne_titre ON gestion.calcul_vl_ligne (id_calcul_vl, id_titre) WHERE id_titre IS NOT NULL;
CREATE INDEX IX_calcul_vl_ligne_calcul ON gestion.calcul_vl_ligne (id_calcul_vl);
GO

-- L'inventaire d'un calcul validé ou rejeté est figé : c'est la pièce de la valeur liquidative publiée.
CREATE TRIGGER gestion.TR_calcul_vl_ligne_fige ON gestion.calcul_vl_ligne
AFTER INSERT, UPDATE, DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM gestion.calcul_vl c
             WHERE c.statut <> N'CALCULE'
               AND (c.id IN (SELECT i.id_calcul_vl FROM inserted i) OR c.id IN (SELECT d.id_calcul_vl FROM deleted d)))
    THROW 51000, N'gestion.calcul_vl_ligne : le calcul est validé ou rejeté, son inventaire est figé.', 1;
END;
GO

-- Contrôle d'un calcul : l'inventaire doit faire l'actif brut, et la valeur liquidative l'actif net par part.
CREATE VIEW gestion.v_calcul_vl_controle AS
SELECT c.id AS id_calcul_vl, c.id_opcvm, c.id_seance, c.statut, c.actif_brut, c.actif_net, c.nombre_parts, c.valeur_liquidative,
       COUNT(l.id) AS lignes, ISNULL(SUM(l.valorisation), 0) AS total_inventaire,
       ISNULL(SUM(l.valorisation), 0) - c.actif_brut AS ecart_inventaire,
       c.valeur_liquidative - c.actif_net / c.nombre_parts AS ecart_valeur_liquidative
FROM gestion.calcul_vl c
LEFT JOIN gestion.calcul_vl_ligne l ON l.id_calcul_vl = c.id
GROUP BY c.id, c.id_opcvm, c.id_seance, c.statut, c.actif_brut, c.actif_net, c.nombre_parts, c.valeur_liquidative;
GO

-- Mandat de gestion d'un compte (EXF-136, RGM-023) : la société décide des opérations dans le cadre d'une
-- convention. Un compte n'a qu'un mandat non résilié. Le taux de gestion sous mandat relève du barème.
CREATE TABLE gestion.mandat (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_compte_titre BIGINT NOT NULL,
  numero_convention NVARCHAR(64) NULL,
  profil_investissement NVARCHAR(64) NULL, -- liste PROFIL_INVESTISSEMENT
  date_debut DATE NOT NULL,
  date_fin DATE NULL,
  id_gestionnaire BIGINT NULL,
  id_document BIGINT NULL, -- la convention signée
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_mandat_statut DEFAULT N'ACTIF',
  motif_fin NVARCHAR(500) NULL,
  legacy_id_atlantis BIGINT NULL, -- Compte.IdCompte
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_mandat_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_mandat PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_mandat_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_mandat_gestionnaire FOREIGN KEY (id_gestionnaire) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_mandat_document FOREIGN KEY (id_document) REFERENCES referentiel.document (id),
  CONSTRAINT CK_mandat_dates CHECK (date_fin IS NULL OR date_fin >= date_debut),
  CONSTRAINT CK_mandat_statut CHECK (statut IN (N'ACTIF', N'SUSPENDU', N'RESILIE')),
  CONSTRAINT CK_mandat_resiliation CHECK (statut <> N'RESILIE' OR date_fin IS NOT NULL)
);
GO
CREATE UNIQUE INDEX UX_mandat_en_cours ON gestion.mandat (id_compte_titre) WHERE statut <> N'RESILIE';
CREATE INDEX IX_mandat_gestionnaire ON gestion.mandat (id_gestionnaire) WHERE id_gestionnaire IS NOT NULL;
GO
