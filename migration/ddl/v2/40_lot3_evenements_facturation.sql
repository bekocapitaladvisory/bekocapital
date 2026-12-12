-- Lot 3 — traitements collectifs : événements sur valeurs, succession, facturation
-- (MODELE_DONNEES_V2.md §5.8, §5.9 et §5.11).
--
-- Règle commune (principe 2 du modèle) : une opération = une enveloppe (tenue.operation) + un objet métier.
-- Pour un événement sur valeur, l'objet métier est la ligne du porteur (tenue.evenement_valeur_detail) ;
-- pour une facture, c'est la facture elle-même, qui désigne l'opération qui la règle.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
-- Événement sur valeur : en-tête commun aux cinq natures (EXF-180).
--   REMBOURSEMENT_ECHEANCE  amortissement du capital et paiement des intérêts d'une échéance de l'échéancier
--   REMBOURSEMENT_BON       remboursement d'un bon à son échéance
--   DIVIDENDE               distribution d'un dividende
--   ATTRIBUTION_GRATUITE    quantite_attribuee titres attribués pour quantite_base titres détenus
--   FRACTIONNEMENT          division du nominal par coefficient
-- Montants de l'en-tête, saisis ou calculés avant la répartition entre porteurs :
--   capital_attendu / capital_recu, interet_attendu / interet_recu : remboursements d'échéance et de bon ;
--   montant_attendu / montant_recu : dividende.
-- quantite_base : titres détenus par l'ensemble des porteurs à la date de l'événement (attribution : « pour chaque »).
-- Une échéance n'est réglée qu'une fois : un seul événement non annulé par échéance.
CREATE TABLE tenue.evenement_valeur (
  id                          BIGINT          IDENTITY (1, 1) NOT NULL,
  numero                      NVARCHAR (64)   NOT NULL,
  type_evenement              NVARCHAR (32)   NOT NULL,
  id_titre                    BIGINT          NOT NULL,
  id_echeance                 BIGINT          NULL,
  id_seance                   BIGINT          NOT NULL,
  libelle                     NVARCHAR (255)  NULL,
  date_operation              DATE            NOT NULL,
  date_jouissance             DATE            NULL,
  date_detachement            DATE            NULL,
  date_paiement               DATE            NULL,
  date_valeur                 DATE            NULL,
  exercice                    NVARCHAR (32)   NULL,
  valeur_nominale             DECIMAL (18, 6) NULL,
  coupon_unitaire             DECIMAL (18, 6) NULL,
  dividende_unitaire          DECIMAL (18, 6) NULL,
  quantite_base               DECIMAL (18, 6) NULL,
  quantite_attribuee          DECIMAL (18, 6) NULL,
  coefficient                 DECIMAL (18, 6) NULL,
  prix_attribution            DECIMAL (18, 6) NULL,
  mode_attribution            NVARCHAR (64)   NULL,
  paiement_rompus_automatique BIT             NULL,
  capital_attendu             DECIMAL (18, 4) NULL,
  interet_attendu             DECIMAL (18, 4) NULL,
  capital_recu                DECIMAL (18, 4) NULL,
  interet_recu                DECIMAL (18, 4) NULL,
  montant_attendu             DECIMAL (18, 4) NULL,
  montant_recu                DECIMAL (18, 4) NULL,
  commission_sdb              DECIMAL (18, 4) NULL,
  statut                      NVARCHAR (32)   NOT NULL, -- EN_ATTENTE, VALIDE, ANNULE
  valide_par                  BIGINT          NULL,
  valide_le                   DATETIME2 (3)   NULL,
  motif_annulation            NVARCHAR (500)  NULL,
  id_lot_import               BIGINT          NULL,
  legacy_id_atlantis          BIGINT          NULL, -- Ost.IdOst
  cree_le                     DATETIME2 (3)   CONSTRAINT DF_evenement_valeur_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                    NVARCHAR (128)  NULL,
  modifie_le                  DATETIME2 (3)   NULL,
  modifie_par                 NVARCHAR (128)  NULL,
  CONSTRAINT PK_evenement_valeur PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_evenement_valeur_numero UNIQUE (numero),
  CONSTRAINT FK_evenement_valeur_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_evenement_valeur_echeance FOREIGN KEY (id_echeance) REFERENCES referentiel.titre_echeancier (id),
  CONSTRAINT FK_evenement_valeur_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_evenement_valeur_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_evenement_valeur_lot_import FOREIGN KEY (id_lot_import) REFERENCES echange.lot_import (id),
  CONSTRAINT CK_evenement_valeur_type CHECK (type_evenement IN (N'REMBOURSEMENT_ECHEANCE', N'REMBOURSEMENT_BON', N'DIVIDENDE', N'ATTRIBUTION_GRATUITE', N'FRACTIONNEMENT')),
  CONSTRAINT CK_evenement_valeur_echeance CHECK ((type_evenement = N'REMBOURSEMENT_ECHEANCE'
                                                  AND id_echeance IS NOT NULL)
                                                 OR (type_evenement <> N'REMBOURSEMENT_ECHEANCE'
                                                     AND id_echeance IS NULL)),
  CONSTRAINT CK_evenement_valeur_coefficient CHECK (coefficient > 0),
  CONSTRAINT CK_evenement_valeur_fractionnement CHECK (type_evenement <> N'FRACTIONNEMENT'
                                                       OR coefficient IS NOT NULL),
  CONSTRAINT CK_evenement_valeur_attribution CHECK (type_evenement <> N'ATTRIBUTION_GRATUITE'
                                                    OR (quantite_attribuee > 0
                                                        AND quantite_base > 0)),
  CONSTRAINT CK_evenement_valeur_montants CHECK (capital_recu >= 0
                                                 AND interet_recu >= 0
                                                 AND montant_recu >= 0)
);


GO
CREATE UNIQUE INDEX UX_evenement_valeur_echeance
  ON tenue.evenement_valeur(id_echeance) WHERE id_echeance IS NOT NULL
                                               AND statut <> N'ANNULE';

CREATE INDEX IX_evenement_valeur_titre
  ON tenue.evenement_valeur(id_titre, date_operation);

CREATE INDEX IX_evenement_valeur_seance
  ON tenue.evenement_valeur(id_seance);


GO
-- Détail par porteur (EXF-182, RGM-060, RGM-121). Une ligne par compte et par événement.
-- La ligne validée désigne l'opération qui l'a comptabilisée ; une opération ne comptabilise qu'une ligne.
--   quantite_a_amortir  calculée : quantité détenue × titres amortis de l'échéance / nombre de titres
--   quantite_amortie    retenue, corrigeable ligne à ligne avant validation
--   capital_attendu     quantité détenue × valeur nominale ; capital : capital remboursé au porteur
--   rompu               fraction de titre non attribuée ; montant_rompu : sa contre-valeur, rompu_paye : réglée
--   montant_brut        capital + intérêts, ou dividende ; total_frais : retenues et frais, détaillés par nature
--                       dans tenue.operation_frais (RGM-063) ; montant_net : crédité au compte espèces
CREATE TABLE tenue.evenement_valeur_detail (
  id                  BIGINT          IDENTITY (1, 1) NOT NULL,
  id_evenement_valeur BIGINT          NOT NULL,
  id_compte_titre     BIGINT          NOT NULL,
  id_operation        BIGINT          NULL,
  quantite_avant      DECIMAL (18, 6) NOT NULL,
  quantite_a_amortir  DECIMAL (18, 6) NULL,
  quantite_amortie    DECIMAL (18, 6) NULL,
  quantite_attribuee  DECIMAL (18, 6) NULL,
  quantite_apres      DECIMAL (18, 6) NULL,
  rompu               DECIMAL (18, 6) NULL,
  montant_rompu       DECIMAL (18, 4) NULL,
  rompu_paye          BIT             CONSTRAINT DF_evenement_valeur_detail_rompu_paye DEFAULT 0 NOT NULL,
  valeur_nominale     DECIMAL (18, 6) NULL,
  cmp_avant           DECIMAL (18, 6) NULL,
  cmp_apres           DECIMAL (18, 6) NULL,
  capital_attendu     DECIMAL (18, 4) NULL,
  capital             DECIMAL (18, 4) NULL,
  interet             DECIMAL (18, 4) NULL,
  montant_brut        DECIMAL (18, 4) NULL,
  total_frais         DECIMAL (18, 4) NULL,
  montant_net         DECIMAL (18, 4) NULL,
  sans_flux_financier BIT             CONSTRAINT DF_evenement_valeur_detail_sans_flux DEFAULT 0 NOT NULL,
  statut              NVARCHAR (32)   NOT NULL, -- EN_ATTENTE, VALIDE, ANNULE
  legacy_id_atlantis  BIGINT          NULL, -- CompteOst.IdCompteOst
  cree_le             DATETIME2 (3)   CONSTRAINT DF_evenement_valeur_detail_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par            NVARCHAR (128)  NULL,
  modifie_le          DATETIME2 (3)   NULL,
  modifie_par         NVARCHAR (128)  NULL,
  CONSTRAINT PK_evenement_valeur_detail PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_evenement_valeur_detail UNIQUE (id_evenement_valeur, id_compte_titre),
  CONSTRAINT FK_evenement_valeur_detail_evenement FOREIGN KEY (id_evenement_valeur) REFERENCES tenue.evenement_valeur (id),
  CONSTRAINT FK_evenement_valeur_detail_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_evenement_valeur_detail_operation FOREIGN KEY (id_operation) REFERENCES tenue.operation (id),
  CONSTRAINT CK_evenement_valeur_detail_quantites CHECK (quantite_avant >= 0
                                                         AND quantite_a_amortir >= 0
                                                         AND quantite_amortie >= 0
                                                         AND quantite_attribuee >= 0
                                                         AND quantite_apres >= 0),
  CONSTRAINT CK_evenement_valeur_detail_montants CHECK (capital >= 0
                                                        AND interet >= 0
                                                        AND montant_brut >= 0
                                                        AND total_frais >= 0),
  CONSTRAINT CK_evenement_valeur_detail_operation CHECK (id_operation IS NULL
                                                         OR statut = N'VALIDE')
);


GO
CREATE UNIQUE INDEX UX_evenement_valeur_detail_operation
  ON tenue.evenement_valeur_detail(id_operation) WHERE id_operation IS NOT NULL;

CREATE INDEX IX_evenement_valeur_detail_compte
  ON tenue.evenement_valeur_detail(id_compte_titre, id_evenement_valeur);


GO
-- Contrôle d'égalité entre l'en-tête et la somme des lignes non annulées (RGM-061, RGM-122, ACC-020).
-- La validation d'un événement est refusée par l'application tant qu'un écart n'est pas nul.
-- ecart_total compare tout ce que l'en-tête a reçu (capital + intérêts + dividende) au brut réparti.
CREATE VIEW tenue.v_evenement_valeur_egalite
AS
SELECT e.id AS id_evenement_valeur,
       e.numero,
       e.type_evenement,
       e.statut,
       x.lignes,
       x.quantite_avant,
       e.capital_recu,
       x.capital AS capital_lignes,
       ISNULL(e.capital_recu, 0) - x.capital AS ecart_capital,
       e.interet_recu,
       x.interet AS interet_lignes,
       ISNULL(e.interet_recu, 0) - x.interet AS ecart_interet,
       ISNULL(e.capital_recu, 0) + ISNULL(e.interet_recu, 0) + ISNULL(e.montant_recu, 0) AS total_recu,
       x.montant_brut AS total_lignes,
       ISNULL(e.capital_recu, 0) + ISNULL(e.interet_recu, 0) + ISNULL(e.montant_recu, 0) - x.montant_brut AS ecart_total
FROM   tenue.evenement_valeur AS e
       CROSS APPLY (SELECT COUNT(*) AS lignes,
                           ISNULL(SUM(d.quantite_avant), 0) AS quantite_avant,
                           ISNULL(SUM(d.capital), 0) AS capital,
                           ISNULL(SUM(d.interet), 0) AS interet,
                           ISNULL(SUM(d.montant_brut), 0) AS montant_brut
                    FROM   tenue.evenement_valeur_detail AS d
                    WHERE  d.id_evenement_valeur = e.id
                           AND d.statut <> N'ANNULE') AS x;


GO
-- Succession (EXF-177, RGM-058, RGM-059) : déclaration du décès d'un titulaire, puis partage des actifs.
-- Les pièces légales (jugement d'hérédité, procuration) sont des documents rattachés au dossier
-- (referentiel.document, type_entite = marche.succession). Le gel du compte est porté par son statut.
-- Un compte n'a qu'un dossier de succession non annulé.
CREATE TABLE marche.succession (
  id               BIGINT          IDENTITY (1, 1) NOT NULL,
  numero           NVARCHAR (64)   NOT NULL,
  id_compte_titre  BIGINT          NOT NULL,
  id_seance        BIGINT          NOT NULL,
  date_deces       DATE            NOT NULL,
  date_declaration DATE            NOT NULL,
  statut_partage   NVARCHAR (32)   NOT NULL, -- EN_ATTENTE, EN_COURS, PARTAGE, ANNULE
  date_partage     DATE            NULL,
  observation      NVARCHAR (1000) NULL,
  valide_par       BIGINT          NULL,
  valide_le        DATETIME2 (3)   NULL,
  cree_le          DATETIME2 (3)   CONSTRAINT DF_succession_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par         NVARCHAR (128)  NULL,
  modifie_le       DATETIME2 (3)   NULL,
  modifie_par      NVARCHAR (128)  NULL,
  CONSTRAINT PK_succession PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_succession_numero UNIQUE (numero),
  CONSTRAINT FK_succession_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_succession_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_succession_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_succession_dates CHECK (date_deces <= date_declaration
                                        AND date_partage >= date_declaration),
  CONSTRAINT CK_succession_partage CHECK (statut_partage <> N'PARTAGE'
                                          OR date_partage IS NOT NULL)
);


GO
CREATE UNIQUE INDEX UX_succession_compte
  ON marche.succession(id_compte_titre) WHERE statut_partage <> N'ANNULE';


GO
-- Ayants droit d'une succession et leur quote-part, en pourcentage. La somme des quotes-parts d'un dossier
-- ne dépasse pas 100. id_transfert_titre : transfert interne qui a servi l'ayant droit lors du partage.
CREATE TABLE marche.succession_ayant_droit (
  id                          BIGINT         IDENTITY (1, 1) NOT NULL,
  id_succession               BIGINT         NOT NULL,
  id_tiers                    BIGINT         NOT NULL,
  lien_parente                NVARCHAR (64)  NULL, -- liste LIEN_PARENTE
  quote_part                  DECIMAL (9, 6) NOT NULL,
  id_compte_titre_destination BIGINT         NULL,
  id_transfert_titre          BIGINT         NULL,
  cree_le                     DATETIME2 (3)  CONSTRAINT DF_succession_ayant_droit_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                    NVARCHAR (128) NULL,
  modifie_le                  DATETIME2 (3)  NULL,
  modifie_par                 NVARCHAR (128) NULL,
  CONSTRAINT PK_succession_ayant_droit PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_succession_ayant_droit UNIQUE (id_succession, id_tiers),
  CONSTRAINT FK_succession_ayant_droit_succession FOREIGN KEY (id_succession) REFERENCES marche.succession (id),
  CONSTRAINT FK_succession_ayant_droit_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id),
  CONSTRAINT FK_succession_ayant_droit_compte FOREIGN KEY (id_compte_titre_destination) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_succession_ayant_droit_transfert FOREIGN KEY (id_transfert_titre) REFERENCES marche.transfert_titre (id),
  CONSTRAINT CK_succession_ayant_droit_quote_part CHECK (quote_part > 0
                                                         AND quote_part <= 100)
);


GO
CREATE TRIGGER marche.TR_succession_ayant_droit_quote_part
  ON marche.succession_ayant_droit
  AFTER INSERT, UPDATE
  AS BEGIN
       SET NOCOUNT ON;
       IF EXISTS (SELECT   1
                  FROM     marche.succession_ayant_droit AS a
                  WHERE    a.id_succession IN (SELECT i.id_succession
                                               FROM   inserted AS i)
                  GROUP BY a.id_succession
                  HAVING   SUM(a.quote_part) > 100)
         THROW 51000, N'marche.succession_ayant_droit : la somme des quotes-parts d''une succession dépasse 100.', 1;
     END


GO
-- Campagne de facturation (EXF-190, EXD-014, RGM-064) : un traitement de masse sur une période.
--   DROIT_GARDE        droits de garde, ComVal et commission sur actifs, à partir du calcul quotidien
--   GESTION_MANDAT     frais de gestion sous mandat
--   COMMISSION_SUCCES  commissions de succès
--   AUTRES_FRAIS       un type de commission désigné par id_type_commission
-- mode_calcul : base retenue (encours moyen ou encours à date, arbitrage ARB-07).
-- Les totaux sont ceux des factures de la campagne ; le détail par rubrique est dans compta.facture_ligne.
CREATE TABLE compta.campagne_facturation (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  numero             NVARCHAR (64)   NOT NULL,
  type_facturation   NVARCHAR (32)   NOT NULL,
  id_type_commission BIGINT          NULL,
  mode_calcul        NVARCHAR (32)   NULL,
  libelle            NVARCHAR (255)  NULL,
  id_seance          BIGINT          NOT NULL,
  date_facturation   DATE            NOT NULL,
  periode_debut      DATE            NOT NULL,
  periode_fin        DATE            NOT NULL,
  total_ht           DECIMAL (18, 4) NULL,
  total_tva          DECIMAL (18, 4) NULL,
  total_ttc          DECIMAL (18, 4) NULL,
  statut             NVARCHAR (32)   NOT NULL, -- EN_ATTENTE, VALIDEE, ANNULEE
  valide_par         BIGINT          NULL,
  valide_le          DATETIME2 (3)   NULL,
  motif_annulation   NVARCHAR (500)  NULL,
  legacy_id_atlantis BIGINT          NULL, -- Facturation.IdFacturation
  cree_le            DATETIME2 (3)   CONSTRAINT DF_campagne_facturation_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_campagne_facturation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_campagne_facturation_numero UNIQUE (numero),
  CONSTRAINT FK_campagne_facturation_type_commission FOREIGN KEY (id_type_commission) REFERENCES referentiel.type_commission (id),
  CONSTRAINT FK_campagne_facturation_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_campagne_facturation_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_campagne_facturation_type CHECK (type_facturation IN (N'DROIT_GARDE', N'GESTION_MANDAT', N'COMMISSION_SUCCES', N'AUTRES_FRAIS')),
  CONSTRAINT CK_campagne_facturation_autres_frais CHECK (type_facturation <> N'AUTRES_FRAIS'
                                                         OR id_type_commission IS NOT NULL),
  CONSTRAINT CK_campagne_facturation_periode CHECK (periode_debut <= periode_fin),
  CONSTRAINT CK_campagne_facturation_totaux CHECK (total_ttc = total_ht + total_tva)
);


GO
-- Facture ou avoir d'un client, pour un compte (RGM-064, RGM-120). numero : numérotation continue, unique.
-- Un avoir désigne la facture qu'il corrige. exclue : compte écarté de la campagne après calcul.
-- mode_reglement : liste MODE_REGLEMENT, dont le prélèvement sur le compte espèces (EXF-370) ;
-- id_operation_reglement : opération qui a réglé la facture, lien entre la facture et son mouvement.
CREATE TABLE compta.facture (
  id                      BIGINT          IDENTITY (1, 1) NOT NULL,
  numero                  NVARCHAR (64)   NOT NULL,
  type_piece              NVARCHAR (32)   NOT NULL,
  id_campagne_facturation BIGINT          NULL,
  id_client               BIGINT          NOT NULL,
  id_compte_titre         BIGINT          NULL,
  date_facture            DATE            NOT NULL,
  periode_debut           DATE            NULL,
  periode_fin             DATE            NULL,
  valorisation            DECIMAL (18, 4) NULL,
  montant_ht              DECIMAL (18, 4) NOT NULL,
  montant_tva             DECIMAL (18, 4) CONSTRAINT DF_facture_montant_tva DEFAULT 0 NOT NULL,
  montant_ttc             DECIMAL (18, 4) NOT NULL,
  statut                  NVARCHAR (32)   NOT NULL, -- EN_ATTENTE, VALIDEE, REGLEE, ANNULEE
  exclue                  BIT             CONSTRAINT DF_facture_exclue DEFAULT 0 NOT NULL,
  id_facture_origine      BIGINT          NULL,
  mode_reglement          NVARCHAR (64)   NULL,
  id_operation_reglement  BIGINT          NULL,
  motif                   NVARCHAR (500)  NULL, -- raison d'un avoir (obligatoire pour un avoir)
  legacy_id_atlantis      BIGINT          NULL, -- FacturationCompte.IdFacturationCompte
  cree_le                 DATETIME2 (3)   CONSTRAINT DF_facture_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par                NVARCHAR (128)  NULL,
  modifie_le              DATETIME2 (3)   NULL,
  modifie_par             NVARCHAR (128)  NULL,
  CONSTRAINT PK_facture PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_facture_numero UNIQUE (numero),
  CONSTRAINT FK_facture_campagne FOREIGN KEY (id_campagne_facturation) REFERENCES compta.campagne_facturation (id),
  CONSTRAINT FK_facture_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_facture_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_facture_origine FOREIGN KEY (id_facture_origine) REFERENCES compta.facture (id),
  CONSTRAINT FK_facture_operation_reglement FOREIGN KEY (id_operation_reglement) REFERENCES tenue.operation (id),
  CONSTRAINT CK_facture_type_piece CHECK (type_piece IN (N'FACTURE', N'AVOIR')),
  CONSTRAINT CK_facture_avoir CHECK ((type_piece = N'AVOIR'
                                      AND id_facture_origine IS NOT NULL
                                      AND id_facture_origine <> id)
                                     OR (type_piece = N'FACTURE'
                                         AND id_facture_origine IS NULL)),
  CONSTRAINT CK_facture_avoir_motif CHECK (type_piece = N'FACTURE'
                                           OR motif IS NOT NULL),
  CONSTRAINT CK_facture_montants CHECK (montant_ht >= 0
                                        AND montant_tva >= 0
                                        AND montant_ttc = montant_ht + montant_tva),
  CONSTRAINT CK_facture_periode CHECK (periode_debut <= periode_fin)
);


GO
-- Une campagne ne facture un compte qu'une fois ; une opération ne règle qu'une facture.
CREATE UNIQUE INDEX UX_facture_campagne_compte
  ON compta.facture(id_campagne_facturation, id_compte_titre) WHERE id_campagne_facturation IS NOT NULL
                                                                    AND id_compte_titre IS NOT NULL
                                                                        AND type_piece = N'FACTURE';

CREATE UNIQUE INDEX UX_facture_operation_reglement
  ON compta.facture(id_operation_reglement) WHERE id_operation_reglement IS NOT NULL;

CREATE INDEX IX_facture_client
  ON compta.facture(id_client, date_facture);


GO
-- Rubriques d'une facture. La rubrique est un type de commission du barème (referentiel.type_commission) :
-- droits de garde, commission de valorisation (ComVal), commission sur actifs en conservation, gestion sous
-- mandat, commission de succès, tenue de compte. Une rubrique par facture.
--   montant_ht = max(base × taux × duree_jours / base annuelle ; minimum forfaitaire) pour les droits de garde (RGM-120)
CREATE TABLE compta.facture_ligne (
  id                 BIGINT          IDENTITY (1, 1) NOT NULL,
  id_facture         BIGINT          NOT NULL,
  id_type_commission BIGINT          NOT NULL,
  base               DECIMAL (18, 4) NULL,
  taux               DECIMAL (12, 6) NULL,
  duree_jours        INT             NULL,
  montant_ht         DECIMAL (18, 4) NOT NULL,
  taux_tva           DECIMAL (12, 6) NULL,
  montant_tva        DECIMAL (18, 4) CONSTRAINT DF_facture_ligne_montant_tva DEFAULT 0 NOT NULL,
  cree_le            DATETIME2 (3)   CONSTRAINT DF_facture_ligne_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par           NVARCHAR (128)  NULL,
  modifie_le         DATETIME2 (3)   NULL,
  modifie_par        NVARCHAR (128)  NULL,
  CONSTRAINT PK_facture_ligne PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_facture_ligne UNIQUE (id_facture, id_type_commission),
  CONSTRAINT FK_facture_ligne_facture FOREIGN KEY (id_facture) REFERENCES compta.facture (id),
  CONSTRAINT FK_facture_ligne_type_commission FOREIGN KEY (id_type_commission) REFERENCES referentiel.type_commission (id),
  CONSTRAINT CK_facture_ligne_montants CHECK (montant_ht >= 0
                                              AND montant_tva >= 0),
  CONSTRAINT CK_facture_ligne_duree CHECK (duree_jours > 0)
);


GO
-- Calcul quotidien des droits de garde et commissions de conservation (EXF-190, RGM-016, RGM-120) :
-- une ligne par séance, compte et titre, produite à la clôture de la séance.
-- Six décimales : un droit quotidien est une fraction de franc, cumulée ensuite sur la période facturée.
-- id_facture : facture qui a repris la ligne ; facture en découle et ne peut pas la contredire.
CREATE TABLE compta.droit_garde_journalier (
  id               BIGINT          IDENTITY (1, 1) NOT NULL,
  id_seance        BIGINT          NOT NULL,
  id_compte_titre  BIGINT          NOT NULL,
  id_titre         BIGINT          NOT NULL,
  quantite         DECIMAL (18, 6) NOT NULL,
  cours            DECIMAL (18, 6) NULL,
  valorisation     DECIMAL (18, 4) NOT NULL,
  taux_droit_garde DECIMAL (12, 6) NULL,
  droit_garde      DECIMAL (18, 6) CONSTRAINT DF_droit_garde_journalier_droit_garde DEFAULT 0 NOT NULL,
  taux_comval      DECIMAL (12, 6) NULL,
  comval           DECIMAL (18, 6) CONSTRAINT DF_droit_garde_journalier_comval DEFAULT 0 NOT NULL,
  taux_com_actif   DECIMAL (12, 6) NULL,
  com_actif        DECIMAL (18, 6) CONSTRAINT DF_droit_garde_journalier_com_actif DEFAULT 0 NOT NULL,
  taux_gestion     DECIMAL (12, 6) NULL,
  gestion          DECIMAL (18, 6) CONSTRAINT DF_droit_garde_journalier_gestion DEFAULT 0 NOT NULL,
  tva              DECIMAL (18, 6) CONSTRAINT DF_droit_garde_journalier_tva DEFAULT 0 NOT NULL,
  montant_total    DECIMAL (18, 6) CONSTRAINT DF_droit_garde_journalier_total DEFAULT 0 NOT NULL,
  id_facture       BIGINT          NULL,
  facture          AS              (CAST (CASE WHEN id_facture IS NULL THEN 0 ELSE 1 END AS BIT)) PERSISTED,
  cree_le          DATETIME2 (3)   CONSTRAINT DF_droit_garde_journalier_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par         NVARCHAR (128)  NULL,
  modifie_le       DATETIME2 (3)   NULL,
  modifie_par      NVARCHAR (128)  NULL,
  CONSTRAINT PK_droit_garde_journalier PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_droit_garde_journalier UNIQUE (id_seance, id_compte_titre, id_titre),
  CONSTRAINT FK_droit_garde_journalier_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_droit_garde_journalier_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_droit_garde_journalier_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_droit_garde_journalier_facture FOREIGN KEY (id_facture) REFERENCES compta.facture (id),
  CONSTRAINT CK_droit_garde_journalier_montants CHECK (quantite >= 0
                                                       AND valorisation >= 0
                                                       AND droit_garde >= 0
                                                       AND comval >= 0
                                                       AND com_actif >= 0
                                                       AND gestion >= 0
                                                       AND tva >= 0),
  CONSTRAINT CK_droit_garde_journalier_total CHECK (montant_total = droit_garde + comval + com_actif + gestion + tva)
);


GO
CREATE INDEX IX_droit_garde_journalier_compte
  ON compta.droit_garde_journalier(id_compte_titre, id_seance);

CREATE INDEX IX_droit_garde_journalier_facture
  ON compta.droit_garde_journalier(id_facture) WHERE id_facture IS NOT NULL;


GO
-- Exonérations de facturation décidées au cas par cas (RGM-065), en plus des deux exonérations portées par
-- les fiches : comptes du personnel (tenue.compte_titre.compte_personnel) et titres non facturables
-- (referentiel.titre.est_facture). La cible est un compte, un groupe de clients, un titre, ou un titre dans
-- un compte. id_type_commission vide : toutes les rubriques. date_fin vide : sans limite.
CREATE TABLE compta.exoneration_facturation (
  id                    BIGINT         IDENTITY (1, 1) NOT NULL,
  type_cible            NVARCHAR (32)  NOT NULL,
  id_compte_titre       BIGINT         NULL,
  id_groupe_client      BIGINT         NULL,
  id_titre              BIGINT         NULL,
  id_type_commission    BIGINT         NULL,
  date_debut            DATE           NOT NULL,
  date_fin              DATE           NULL,
  motif                 NVARCHAR (500) NULL,
  statut                NVARCHAR (32)  NOT NULL, -- EN_ATTENTE, VALIDEE, ANNULEE
  valide_par            BIGINT         NULL,
  valide_le             DATETIME2 (3)  NULL,
  legacy_table_atlantis NVARCHAR (64)  NULL, -- FacturationCompteExclus, CompteTitreExclusFacturation
  legacy_id_atlantis    BIGINT         NULL,
  cree_le               DATETIME2 (3)  CONSTRAINT DF_exoneration_facturation_cree_le DEFAULT SYSUTCDATETIME() NOT NULL,
  cree_par              NVARCHAR (128) NULL,
  modifie_le            DATETIME2 (3)  NULL,
  modifie_par           NVARCHAR (128) NULL,
  CONSTRAINT PK_exoneration_facturation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_exoneration_facturation_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT FK_exoneration_facturation_groupe FOREIGN KEY (id_groupe_client) REFERENCES referentiel.groupe_client (id),
  CONSTRAINT FK_exoneration_facturation_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_exoneration_facturation_type_commission FOREIGN KEY (id_type_commission) REFERENCES referentiel.type_commission (id),
  CONSTRAINT FK_exoneration_facturation_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_exoneration_facturation_cible CHECK ((type_cible = N'COMPTE'
                                                      AND id_compte_titre IS NOT NULL
                                                      AND id_groupe_client IS NULL
                                                      AND id_titre IS NULL)
                                                     OR (type_cible = N'GROUPE'
                                                         AND id_compte_titre IS NULL
                                                         AND id_groupe_client IS NOT NULL
                                                         AND id_titre IS NULL)
                                                     OR (type_cible = N'TITRE'
                                                         AND id_compte_titre IS NULL
                                                         AND id_groupe_client IS NULL
                                                         AND id_titre IS NOT NULL)
                                                     OR (type_cible = N'COMPTE_TITRE'
                                                         AND id_compte_titre IS NOT NULL
                                                         AND id_groupe_client IS NULL
                                                         AND id_titre IS NOT NULL)),
  CONSTRAINT CK_exoneration_facturation_periode CHECK (date_debut <= date_fin)
);


GO
CREATE INDEX IX_exoneration_facturation_compte
  ON compta.exoneration_facturation(id_compte_titre) WHERE id_compte_titre IS NOT NULL;

CREATE INDEX IX_exoneration_facturation_titre
  ON compta.exoneration_facturation(id_titre) WHERE id_titre IS NOT NULL;