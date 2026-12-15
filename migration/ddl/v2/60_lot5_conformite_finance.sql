-- Lot 5 — conformité (LAB-FT), comptabilité, pricing (MODELE_DONNEES_V2.md §5.10, §5.11, §5.12).
-- Sept tables comptables existent depuis le lot 1 (26_lot1_compta.sql) ; ce fichier les complète.
USE Beko;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

-- =====================================================================================================
-- Comptabilité
-- =====================================================================================================

-- Compte général affecté par axe (EXF-251, CNF-002) : le schéma comptable désigne un compte par défaut,
-- l'affectation le remplace selon le type de personne du client, le type ou la catégorie comptable du
-- titre, ou la société. resident : NULL = résidents et non-résidents.
CREATE TABLE compta.affectation_comptable (
  id BIGINT IDENTITY(1,1) NOT NULL,
  axe NVARCHAR(32) NOT NULL,
  -- PP ou PM, code de TYPE_TITRE ou de CATEGORIE_COMPTABLE_TITRE, code de société ;
  -- BANQUE : code de la société banque, et son compte de trésorerie (classe 5) pour un règlement par chèque ou virement.
  valeur_axe NVARCHAR(64) NOT NULL,
  resident BIT NULL,
  id_compte_general BIGINT NOT NULL,
  date_debut DATE NOT NULL,
  date_fin DATE NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_affectation_comptable_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  -- Composante du schéma dont le compte est remplacé (Q-96) ; NULL pour BANQUE (trésorerie). Ajoutée par
  -- migration/etl/80_affectations_comptables_beko.sql.
  composante NVARCHAR(32) NULL,
  CONSTRAINT PK_affectation_comptable PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_affectation_comptable UNIQUE (axe, valeur_axe, resident, composante, date_debut),
  CONSTRAINT FK_affectation_comptable_compte FOREIGN KEY (id_compte_general) REFERENCES compta.compte_general (id),
  CONSTRAINT CK_affectation_comptable_axe CHECK (axe IN (N'TYPE_PERSONNE', N'TYPE_TITRE', N'CATEGORIE_TITRE', N'SOCIETE', N'BANQUE')),
  CONSTRAINT CK_affectation_comptable_composante CHECK ((axe = N'BANQUE' AND composante IS NULL)
    OR (axe <> N'BANQUE' AND composante IN (N'PRINCIPAL', N'COMMISSION', N'COMMISSION_MARCHE', N'TVA', N'IRCM', N'CHARGE', N'MARGE', N'REVENU'))),
  CONSTRAINT CK_affectation_comptable_dates CHECK (date_fin IS NULL OR date_fin >= date_debut)
);
GO

-- Lot d'écritures exporté vers le logiciel comptable (EXF-250, QO-05). id_type_operation : NULL = tous les types.
-- id_document : fichier remis au logiciel comptable.
CREATE TABLE compta.export_ecriture (
  id BIGINT IDENTITY(1,1) NOT NULL,
  numero NVARCHAR(64) NOT NULL,
  libelle NVARCHAR(255) NULL,
  date_debut DATE NOT NULL,
  date_fin DATE NOT NULL,
  id_type_operation BIGINT NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_export_ecriture_statut DEFAULT N'EN_ATTENTE',
  valide_par BIGINT NULL,
  valide_le DATETIME2(3) NULL,
  annule_par BIGINT NULL,
  annule_le DATETIME2(3) NULL,
  id_document BIGINT NULL,
  legacy_id_atlantis BIGINT NULL, -- ComptaEcritureExportee.IdEcritureExportee
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_export_ecriture_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_export_ecriture PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_export_ecriture_numero UNIQUE (numero),
  CONSTRAINT FK_export_ecriture_type_operation FOREIGN KEY (id_type_operation) REFERENCES referentiel.type_operation (id),
  CONSTRAINT FK_export_ecriture_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_export_ecriture_annule_par FOREIGN KEY (annule_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_export_ecriture_document FOREIGN KEY (id_document) REFERENCES referentiel.document (id),
  CONSTRAINT CK_export_ecriture_dates CHECK (date_fin >= date_debut),
  CONSTRAINT CK_export_ecriture_statut CHECK (statut IN (N'EN_ATTENTE', N'VALIDE', N'ANNULE')),
  CONSTRAINT CK_export_ecriture_validation CHECK (statut <> N'VALIDE' OR (valide_par IS NOT NULL AND valide_le IS NOT NULL)),
  CONSTRAINT CK_export_ecriture_annulation CHECK (statut <> N'ANNULE' OR annule_le IS NOT NULL)
);
GO

-- Compléments aux tables comptables du lot 1.
-- Une pièce est validée, puis exportée quand un lot d'export la reprend ; une période est ouverte ou clôturée.
-- Pièce née d'une opération : elle naît validée. Pièce manuelle (Q-15) : elle naît en brouillon, saisie par un
-- utilisateur, puis est validée par un autre (quatre yeux, RGM-001). Seule une pièce manuelle peut être en brouillon.
ALTER TABLE compta.ecriture_entete
  ADD CONSTRAINT FK_ecriture_entete_export FOREIGN KEY (id_export_ecriture) REFERENCES compta.export_ecriture (id),
      CONSTRAINT CK_ecriture_entete_statut CHECK (
        (statut = N'BROUILLON' AND origine = N'MANUELLE' AND id_export_ecriture IS NULL)
        OR (statut = N'VALIDEE' AND id_export_ecriture IS NULL)
        OR (statut = N'EXPORTEE' AND id_export_ecriture IS NOT NULL)),
      CONSTRAINT CK_ecriture_entete_validation_manuelle CHECK (
        origine <> N'MANUELLE'
        OR (statut = N'BROUILLON' AND valide_par IS NULL AND valide_le IS NULL)
        OR (statut <> N'BROUILLON' AND valide_par IS NOT NULL AND valide_le IS NOT NULL AND valide_par <> saisi_par));
ALTER TABLE compta.periode_comptable
  ADD CONSTRAINT CK_periode_comptable_statut CHECK (statut IN (N'OUVERTE', N'CLOTUREE'));
CREATE INDEX IX_ecriture_entete_export ON compta.ecriture_entete (id_export_ecriture) WHERE id_export_ecriture IS NOT NULL;
GO

-- Une pièce s'écrit dans une période ouverte, à une date de cette période. La pièce déjà écrite n'est pas
-- touchée par la clôture : seuls l'ajout et le changement de date ou de période sont contrôlés.
CREATE TRIGGER compta.TR_ecriture_entete_periode ON compta.ecriture_entete
AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT (UPDATE(id_periode_comptable) OR UPDATE(date_ecriture)) RETURN;
  IF EXISTS (SELECT 1 FROM inserted i JOIN compta.periode_comptable p ON p.id = i.id_periode_comptable
             WHERE p.statut <> N'OUVERTE' OR i.date_ecriture < p.date_debut OR i.date_ecriture > p.date_fin)
    THROW 51000, N'compta.ecriture_entete : la pièce doit être datée dans sa période comptable, et la période doit être ouverte.', 1;
END;
GO

-- Les lignes d'une pièce exportée sont figées : le logiciel comptable en a reçu la copie.
-- Celles d'une pièce manuelle le sont dès sa validation : le valideur a approuvé ces lignes-là.
CREATE TRIGGER compta.TR_ecriture_ligne_exportee ON compta.ecriture_ligne
AFTER INSERT, UPDATE, DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM compta.ecriture_entete e
             WHERE e.statut = N'EXPORTEE'
               AND (e.id IN (SELECT i.id_ecriture_entete FROM inserted i) OR e.id IN (SELECT d.id_ecriture_entete FROM deleted d)))
    THROW 51000, N'compta.ecriture_ligne : la pièce est exportée, ses lignes sont figées.', 1;
  IF EXISTS (SELECT 1 FROM compta.ecriture_entete e
             WHERE e.origine = N'MANUELLE' AND e.statut = N'VALIDEE'
               AND (e.id IN (SELECT i.id_ecriture_entete FROM inserted i) OR e.id IN (SELECT d.id_ecriture_entete FROM deleted d)))
    THROW 51000, N'compta.ecriture_ligne : la pièce manuelle est validée, ses lignes sont figées. Elle se corrige par une pièce de contre-passation.', 1;
END;
GO

-- Pièce manuelle : elle n'est validée qu'équilibrée, avec au moins deux lignes, et ne revient pas en brouillon.
-- Elle naît donc en brouillon : ses lignes sont saisies, puis un second utilisateur la valide.
CREATE TRIGGER compta.TR_ecriture_entete_manuelle ON compta.ecriture_entete
AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.id = i.id WHERE i.statut = N'BROUILLON' AND d.statut <> N'BROUILLON')
    THROW 51000, N'compta.ecriture_entete : une pièce validée ne revient pas en brouillon.', 1;
  IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.id = i.id WHERE d.origine <> i.origine)
    THROW 51000, N'compta.ecriture_entete : l''origine d''une pièce ne change pas.', 1;
  IF EXISTS (SELECT 1 FROM inserted i
             WHERE i.origine = N'MANUELLE' AND i.statut <> N'BROUILLON'
               AND NOT EXISTS (SELECT 1 FROM compta.ecriture_ligne l WHERE l.id_ecriture_entete = i.id
                               HAVING COUNT(*) >= 2 AND SUM(l.debit) = SUM(l.credit) AND SUM(l.debit) > 0))
    THROW 51000, N'compta.ecriture_entete : une pièce manuelle n''est validée qu''avec au moins deux lignes et un total débit égal au total crédit.', 1;
END;
GO

-- Contrôle d'équilibre : une ligne par pièce, écart = débit − crédit. Une pièce équilibrée a un écart nul.
CREATE VIEW compta.v_ecriture_equilibre AS
SELECT e.id AS id_ecriture_entete, e.numero, e.origine, e.id_operation, e.statut,
       COUNT(l.id) AS lignes, ISNULL(SUM(l.debit), 0) AS total_debit, ISNULL(SUM(l.credit), 0) AS total_credit,
       ISNULL(SUM(l.debit), 0) - ISNULL(SUM(l.credit), 0) AS ecart
FROM compta.ecriture_entete e
LEFT JOIN compta.ecriture_ligne l ON l.id_ecriture_entete = e.id
GROUP BY e.id, e.numero, e.origine, e.id_operation, e.statut;
GO

-- Contrôle RGM-075 : opérations validées dans BEKO dont le type produit une écriture, et qui n'en ont pas.
-- Les opérations reprises d'Atlantis en sont exclues : Atlantis ne produisait pas d'écritures.
CREATE VIEW compta.v_operation_sans_ecriture AS
SELECT o.id AS id_operation, o.numero, ty.code AS type_operation, o.id_seance, o.date_operation
FROM tenue.operation o
JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
WHERE o.statut = N'VALIDEE' AND ty.genere_ecriture = 1 AND o.legacy_id_atlantis IS NULL
  AND NOT EXISTS (SELECT 1 FROM compta.ecriture_entete e WHERE e.id_operation = o.id);
GO

-- Types d'opération qui doivent produire une écriture et n'ont pas de schéma comptable en vigueur à la date
-- du jour, ou dont le schéma n'a pas au moins une ligne au débit et une ligne au crédit.
CREATE VIEW compta.v_type_operation_sans_schema AS
SELECT ty.id AS id_type_operation, ty.code, ty.libelle
FROM referentiel.type_operation ty
WHERE ty.genere_ecriture = 1 AND ty.actif = 1
  AND NOT EXISTS (SELECT 1 FROM compta.schema_comptable s
                  WHERE s.id_type_operation = ty.id
                    AND s.date_debut <= CAST(SYSUTCDATETIME() AS DATE) AND (s.date_fin IS NULL OR s.date_fin >= CAST(SYSUTCDATETIME() AS DATE))
                    AND EXISTS (SELECT 1 FROM compta.schema_comptable_ligne l WHERE l.id_schema = s.id AND l.sens = N'DEBIT')
                    AND EXISTS (SELECT 1 FROM compta.schema_comptable_ligne l WHERE l.id_schema = s.id AND l.sens = N'CREDIT'));
GO

-- =====================================================================================================
-- Conformité — LAB-FT (EXF-240 à EXF-242, DEC-14)
-- =====================================================================================================

-- Liste de sanctions ou de personnes politiquement exposées : une ligne par liste et par version reçue.
CREATE TABLE conformite.liste_sanction (
  id BIGINT IDENTITY(1,1) NOT NULL,
  code NVARCHAR(32) NOT NULL,
  libelle NVARCHAR(255) NOT NULL,
  type_liste NVARCHAR(32) NOT NULL,
  source NVARCHAR(255) NULL,
  date_version DATE NOT NULL,
  actif BIT NOT NULL CONSTRAINT DF_liste_sanction_actif DEFAULT 1,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_liste_sanction_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_liste_sanction PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_liste_sanction UNIQUE (code, date_version),
  CONSTRAINT CK_liste_sanction_type CHECK (type_liste IN (N'SANCTION', N'PPE', N'INTERNE'))
);
GO

-- Personne physique ou morale inscrite sur une liste. details : le reste de la fiche du fournisseur (JSON).
CREATE TABLE conformite.liste_sanction_entree (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_liste_sanction BIGINT NOT NULL,
  type_personne NVARCHAR(2) NOT NULL,
  nom_ou_raison_sociale NVARCHAR(512) NOT NULL,
  autres_noms NVARCHAR(MAX) NULL,
  dates_naissance NVARCHAR(255) NULL, -- une liste publie souvent plusieurs dates pour une même personne
  lieu_naissance NVARCHAR(255) NULL,
  type_piece NVARCHAR(64) NULL, -- liste TYPE_PIECE_IDENTITE
  numero_piece NVARCHAR(128) NULL,
  id_pays BIGINT NULL,
  profession NVARCHAR(255) NULL,
  reference_externe NVARCHAR(128) NULL,
  date_inscription DATE NULL,
  date_radiation DATE NULL,
  commentaire NVARCHAR(MAX) NULL,
  details NVARCHAR(MAX) NULL,
  legacy_id_atlantis BIGINT NULL, -- LabFtParametreEntite.IdLabFtParametreEntite
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_liste_sanction_entree_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_liste_sanction_entree PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_liste_sanction_entree_liste FOREIGN KEY (id_liste_sanction) REFERENCES conformite.liste_sanction (id),
  CONSTRAINT FK_liste_sanction_entree_pays FOREIGN KEY (id_pays) REFERENCES referentiel.pays (id),
  CONSTRAINT CK_liste_sanction_entree_type CHECK (type_personne IN (N'PP', N'PM')),
  CONSTRAINT CK_liste_sanction_entree_dates CHECK (date_radiation IS NULL OR date_inscription IS NULL OR date_radiation >= date_inscription),
  CONSTRAINT CK_liste_sanction_entree_details CHECK (details IS NULL OR ISJSON(details) = 1)
);
GO
CREATE INDEX IX_liste_sanction_entree_liste ON conformite.liste_sanction_entree (id_liste_sanction);
CREATE INDEX IX_liste_sanction_entree_reference ON conformite.liste_sanction_entree (reference_externe) WHERE reference_externe IS NOT NULL;
GO

-- Pays, fonctions et secteurs d'activité à risque, avec leur cause, datés. Un pays est désigné par sa
-- fiche ; une fonction ou un secteur par son code de liste (PROFESSION, SECTEUR_ACTIVITE).
CREATE TABLE conformite.element_risque (
  id BIGINT IDENTITY(1,1) NOT NULL,
  type_element NVARCHAR(32) NOT NULL,
  id_pays BIGINT NULL,
  valeur NVARCHAR(64) NULL,
  cause NVARCHAR(1000) NULL,
  date_debut DATE NOT NULL,
  date_fin DATE NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_element_risque_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_element_risque PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_element_risque_pays FOREIGN KEY (id_pays) REFERENCES referentiel.pays (id),
  CONSTRAINT CK_element_risque_type CHECK (type_element IN (N'PAYS', N'FONCTION', N'SECTEUR_ACTIVITE')),
  CONSTRAINT CK_element_risque_cible CHECK ((type_element = N'PAYS' AND id_pays IS NOT NULL AND valeur IS NULL)
                                         OR (type_element <> N'PAYS' AND id_pays IS NULL AND valeur IS NOT NULL)),
  CONSTRAINT CK_element_risque_dates CHECK (date_fin IS NULL OR date_fin >= date_debut)
);
GO
CREATE UNIQUE INDEX UX_element_risque_pays ON conformite.element_risque (id_pays, date_debut) WHERE id_pays IS NOT NULL;
CREATE UNIQUE INDEX UX_element_risque_valeur ON conformite.element_risque (type_element, valeur, date_debut) WHERE valeur IS NOT NULL;
GO

-- Scénario d'alerte paramétrable : montant inhabituel, fractionnement, compte inactif réactivé, opération
-- sensible. id_type_operation : NULL = tous les types. id_compte_titre : seuil propre à un compte.
-- periode_jours et nombre_operations : fenêtre du fractionnement ou de l'inactivité.
CREATE TABLE conformite.scenario_alerte (
  id BIGINT IDENTITY(1,1) NOT NULL,
  code NVARCHAR(32) NOT NULL,
  libelle NVARCHAR(255) NOT NULL,
  type_scenario NVARCHAR(64) NOT NULL, -- liste TYPE_SCENARIO_ALERTE
  id_type_operation BIGINT NULL,
  montant_seuil DECIMAL(18, 4) NULL,
  id_compte_titre BIGINT NULL,
  periode_jours INT NULL,
  nombre_operations INT NULL,
  parametres NVARCHAR(MAX) NULL,
  date_debut DATE NOT NULL,
  date_fin DATE NULL,
  actif BIT NOT NULL CONSTRAINT DF_scenario_alerte_actif DEFAULT 1,
  legacy_id_atlantis BIGINT NULL, -- LabFtParametreOperations.IdLabFtParametreOperations
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_scenario_alerte_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_scenario_alerte PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_scenario_alerte UNIQUE (code, date_debut),
  CONSTRAINT FK_scenario_alerte_type_operation FOREIGN KEY (id_type_operation) REFERENCES referentiel.type_operation (id),
  CONSTRAINT FK_scenario_alerte_compte FOREIGN KEY (id_compte_titre) REFERENCES tenue.compte_titre (id),
  CONSTRAINT CK_scenario_alerte_seuils CHECK (
    (montant_seuil IS NULL OR montant_seuil >= 0)
    AND (periode_jours IS NULL OR periode_jours > 0)
    AND (nombre_operations IS NULL OR nombre_operations > 0)),
  CONSTRAINT CK_scenario_alerte_dates CHECK (date_fin IS NULL OR date_fin >= date_debut),
  CONSTRAINT CK_scenario_alerte_parametres CHECK (parametres IS NULL OR ISJSON(parametres) = 1)
);
GO

-- Passage de filtrage d'un tiers (client, mandataire, bénéficiaire effectif) contre les listes.
CREATE TABLE conformite.filtrage (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_tiers BIGINT NOT NULL,
  date_filtrage DATETIME2(3) NOT NULL CONSTRAINT DF_filtrage_date DEFAULT SYSUTCDATETIME(),
  declencheur NVARCHAR(32) NOT NULL,
  resultat NVARCHAR(32) NOT NULL,
  fournisseur NVARCHAR(128) NULL,
  reference_externe NVARCHAR(128) NULL,
  effectue_par BIGINT NULL, -- NULL : filtrage automatique
  legacy_id_atlantis BIGINT NULL, -- LabFtLexisNexisEntitySearch
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_filtrage_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  CONSTRAINT PK_filtrage PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_filtrage_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id),
  CONSTRAINT FK_filtrage_effectue_par FOREIGN KEY (effectue_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_filtrage_declencheur CHECK (declencheur IN (N'ENTREE_RELATION', N'PERIODIQUE', N'MISE_A_JOUR_LISTE', N'MANUEL')),
  CONSTRAINT CK_filtrage_resultat CHECK (resultat IN (N'AUCUNE_CORRESPONDANCE', N'CORRESPONDANCE'))
);
GO
CREATE INDEX IX_filtrage_tiers ON conformite.filtrage (id_tiers, date_filtrage);
GO

-- Correspondance trouvée par un filtrage, et décision prise : confirmée (le tiers est la personne inscrite)
-- ou écartée (homonyme).
CREATE TABLE conformite.filtrage_resultat (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_filtrage BIGINT NOT NULL,
  id_liste_sanction_entree BIGINT NOT NULL,
  score DECIMAL(5, 2) NULL,
  decision NVARCHAR(32) NOT NULL CONSTRAINT DF_filtrage_resultat_decision DEFAULT N'EN_ATTENTE',
  decide_par BIGINT NULL,
  decide_le DATETIME2(3) NULL,
  commentaire NVARCHAR(MAX) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_filtrage_resultat_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_filtrage_resultat PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_filtrage_resultat UNIQUE (id_filtrage, id_liste_sanction_entree),
  CONSTRAINT FK_filtrage_resultat_filtrage FOREIGN KEY (id_filtrage) REFERENCES conformite.filtrage (id),
  CONSTRAINT FK_filtrage_resultat_entree FOREIGN KEY (id_liste_sanction_entree) REFERENCES conformite.liste_sanction_entree (id),
  CONSTRAINT FK_filtrage_resultat_decide_par FOREIGN KEY (decide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_filtrage_resultat_score CHECK (score BETWEEN 0 AND 100),
  CONSTRAINT CK_filtrage_resultat_decision CHECK (decision IN (N'EN_ATTENTE', N'CONFIRMEE', N'ECARTEE')),
  CONSTRAINT CK_filtrage_resultat_auteur CHECK ((decision = N'EN_ATTENTE' AND decide_par IS NULL AND decide_le IS NULL)
                                             OR (decision <> N'EN_ATTENTE' AND decide_par IS NOT NULL AND decide_le IS NOT NULL))
);
GO

-- Classification du risque d'un client, datée : chaque évaluation s'ajoute, la plus récente fait foi.
-- criteres : critères retenus et leur valeur (JSON ; liste CRITERE_RISQUE_LABFT).
CREATE TABLE conformite.evaluation_risque (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_client BIGINT NOT NULL,
  date_evaluation DATE NOT NULL,
  niveau_risque NVARCHAR(32) NOT NULL,
  score DECIMAL(9, 2) NULL,
  criteres NVARCHAR(MAX) NULL,
  evalue_par BIGINT NULL, -- NULL : évaluation automatique
  commentaire NVARCHAR(MAX) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_evaluation_risque_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_evaluation_risque PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_evaluation_risque UNIQUE (id_client, date_evaluation),
  CONSTRAINT FK_evaluation_risque_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_evaluation_risque_evalue_par FOREIGN KEY (evalue_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_evaluation_risque_niveau CHECK (niveau_risque IN (N'FAIBLE', N'MOYEN', N'ELEVE')),
  CONSTRAINT CK_evaluation_risque_criteres CHECK (criteres IS NULL OR ISJSON(criteres) = 1)
);
GO

-- Alerte LAB-FT (EXF-242) : corbeille avec affectation, analyse et décision.
-- type_entite, id_entite : objet qui a déclenché l'alerte (CLIENT, OPERATION, SOUSCRIPTION_LIGNE, TRANSFERT_TITRE,
-- ORDRE…) ; id_entite est vide quand l'objet n'existe pas dans la base (objet annulé non repris d'Atlantis).
-- Statuts : NOUVELLE → AFFECTEE → EN_ANALYSE → CLASSEE (sans suite) ou DECLAREE (déclaration de soupçon).
CREATE TABLE conformite.alerte (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_client BIGINT NULL,
  id_scenario_alerte BIGINT NULL,
  type_alerte NVARCHAR(64) NOT NULL, -- liste TYPE_ALERTE_LABFT
  libelle NVARCHAR(300) NULL,
  type_entite NVARCHAR(32) NULL,
  id_entite BIGINT NULL,
  id_seance BIGINT NULL,
  date_alerte DATETIME2(3) NOT NULL CONSTRAINT DF_alerte_date DEFAULT SYSUTCDATETIME(),
  description NVARCHAR(MAX) NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_alerte_statut DEFAULT N'NOUVELLE',
  affecte_a BIGINT NULL,
  affecte_le DATETIME2(3) NULL,
  cloturee_le DATETIME2(3) NULL,
  legacy_id_atlantis BIGINT NULL, -- LabFtAlerteEntite.IdLabFtAlerteEntite
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_alerte_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_alerte PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_alerte_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_alerte_scenario FOREIGN KEY (id_scenario_alerte) REFERENCES conformite.scenario_alerte (id),
  CONSTRAINT FK_alerte_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_alerte_affecte_a FOREIGN KEY (affecte_a) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_alerte_statut CHECK (statut IN (N'NOUVELLE', N'AFFECTEE', N'EN_ANALYSE', N'CLASSEE', N'DECLAREE')),
  CONSTRAINT CK_alerte_entite CHECK (id_entite IS NULL OR type_entite IS NOT NULL),
  CONSTRAINT CK_alerte_affectation CHECK (statut = N'NOUVELLE' OR affecte_a IS NOT NULL),
  CONSTRAINT CK_alerte_cloture CHECK ((statut IN (N'CLASSEE', N'DECLAREE') AND cloturee_le IS NOT NULL)
                                   OR (statut NOT IN (N'CLASSEE', N'DECLAREE') AND cloturee_le IS NULL))
);
GO
CREATE INDEX IX_alerte_statut ON conformite.alerte (statut, affecte_a);
CREATE INDEX IX_alerte_client ON conformite.alerte (id_client, date_alerte);
CREATE INDEX IX_alerte_entite ON conformite.alerte (type_entite, id_entite) WHERE id_entite IS NOT NULL;
GO

-- Dossier d'analyse d'une alerte : affectations, analyses, pièces et décision, dans l'ordre où ils ont
-- été faits. En ajout seul : le dossier ne se réécrit pas.
CREATE TABLE conformite.alerte_traitement (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_alerte BIGINT NOT NULL,
  action NVARCHAR(32) NOT NULL,
  commentaire NVARCHAR(MAX) NULL,
  decision NVARCHAR(32) NULL,
  id_document BIGINT NULL,
  utilisateur BIGINT NOT NULL,
  date_traitement DATETIME2(3) NOT NULL CONSTRAINT DF_alerte_traitement_date DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_alerte_traitement PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_alerte_traitement_alerte FOREIGN KEY (id_alerte) REFERENCES conformite.alerte (id),
  CONSTRAINT FK_alerte_traitement_document FOREIGN KEY (id_document) REFERENCES referentiel.document (id),
  CONSTRAINT FK_alerte_traitement_utilisateur FOREIGN KEY (utilisateur) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_alerte_traitement_action CHECK (action IN (N'AFFECTATION', N'ANALYSE', N'PIECE', N'DECISION', N'REOUVERTURE')),
  CONSTRAINT CK_alerte_traitement_decision CHECK ((action = N'DECISION' AND decision IS NOT NULL AND decision IN (N'CLASSEMENT', N'DECLARATION'))
                                               OR (action <> N'DECISION' AND decision IS NULL)),
  CONSTRAINT CK_alerte_traitement_piece CHECK (action <> N'PIECE' OR id_document IS NOT NULL)
);
GO
CREATE INDEX IX_alerte_traitement_alerte ON conformite.alerte_traitement (id_alerte, date_traitement);
GO
CREATE TRIGGER conformite.TR_alerte_traitement_ajout_seul ON conformite.alerte_traitement
AFTER UPDATE, DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  THROW 51000, N'conformite.alerte_traitement est en ajout seul : le dossier d''analyse d''une alerte ne se modifie pas (EXF-242).', 1;
END;
GO

-- Déclaration de soupçon (ANIF en CEMAC, CENTIF en UEMOA). id_alerte : alerte à l'origine, si elle existe.
CREATE TABLE conformite.declaration_soupcon (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_alerte BIGINT NULL,
  id_client BIGINT NOT NULL,
  reference NVARCHAR(64) NOT NULL,
  date_declaration DATE NULL,
  autorite NVARCHAR(32) NOT NULL,
  motif NVARCHAR(MAX) NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_declaration_soupcon_statut DEFAULT N'BROUILLON',
  declare_par BIGINT NULL,
  id_document BIGINT NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_declaration_soupcon_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_declaration_soupcon PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_declaration_soupcon_reference UNIQUE (reference),
  CONSTRAINT FK_declaration_soupcon_alerte FOREIGN KEY (id_alerte) REFERENCES conformite.alerte (id),
  CONSTRAINT FK_declaration_soupcon_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_declaration_soupcon_declare_par FOREIGN KEY (declare_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_declaration_soupcon_document FOREIGN KEY (id_document) REFERENCES referentiel.document (id),
  CONSTRAINT CK_declaration_soupcon_statut CHECK (statut IN (N'BROUILLON', N'TRANSMISE', N'ANNULEE')),
  CONSTRAINT CK_declaration_soupcon_transmission CHECK (statut <> N'TRANSMISE' OR (date_declaration IS NOT NULL AND declare_par IS NOT NULL))
);
GO

-- Client placé sous surveillance : une seule surveillance en cours par client.
CREATE TABLE conformite.client_surveillance (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_client BIGINT NOT NULL,
  date_debut DATE NOT NULL,
  date_fin DATE NULL,
  motif NVARCHAR(MAX) NULL,
  decide_par BIGINT NULL,
  legacy_id_atlantis BIGINT NULL, -- LabFtClientSousSurveillance
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_client_surveillance_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_client_surveillance PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_client_surveillance_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_client_surveillance_decide_par FOREIGN KEY (decide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_client_surveillance_dates CHECK (date_fin IS NULL OR date_fin >= date_debut)
);
GO
CREATE UNIQUE INDEX UX_client_surveillance_en_cours ON conformite.client_surveillance (id_client) WHERE date_fin IS NULL;
GO

-- Interdiction d'opérer : une ligne par client et par type d'opération interdit. id_type_operation NULL :
-- toutes les opérations sont interdites.
CREATE TABLE conformite.interdiction_operation (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_client BIGINT NOT NULL,
  id_type_operation BIGINT NULL,
  date_debut DATE NOT NULL,
  date_fin DATE NULL,
  motif NVARCHAR(MAX) NULL,
  decide_par BIGINT NULL,
  legacy_id_atlantis BIGINT NULL, -- LabFtInterdictionOperationLigne
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_interdiction_operation_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_interdiction_operation PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_interdiction_operation UNIQUE (id_client, id_type_operation, date_debut),
  CONSTRAINT FK_interdiction_operation_client FOREIGN KEY (id_client) REFERENCES referentiel.client (id),
  CONSTRAINT FK_interdiction_operation_type FOREIGN KEY (id_type_operation) REFERENCES referentiel.type_operation (id),
  CONSTRAINT FK_interdiction_operation_decide_par FOREIGN KEY (decide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_interdiction_operation_dates CHECK (date_fin IS NULL OR date_fin >= date_debut)
);
GO

-- Registre des initiés : personne qui détient une information privilégiée sur un titre, sur une période.
CREATE TABLE conformite.initie (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_tiers BIGINT NOT NULL,
  id_titre BIGINT NOT NULL,
  fonction NVARCHAR(255) NULL,
  date_debut DATE NOT NULL,
  date_fin DATE NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_initie_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_initie PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_initie UNIQUE (id_tiers, id_titre, date_debut),
  CONSTRAINT FK_initie_tiers FOREIGN KEY (id_tiers) REFERENCES referentiel.tiers (id),
  CONSTRAINT FK_initie_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT CK_initie_dates CHECK (date_fin IS NULL OR date_fin >= date_debut)
);
GO
CREATE INDEX IX_initie_titre ON conformite.initie (id_titre, date_debut);
GO

-- =====================================================================================================
-- Pricing (EXF-213, RGM-073, RGM-123 à RGM-128)
-- =====================================================================================================
-- Les paramètres et les rendements sont stockés à dix décimales : RGM-124 demande une précision de 10⁻⁸.

-- Courbe des taux à une date : paramètres de Nelson-Siegel, et de Svensson en option (beta3, tau2).
-- Chaque estimation s'ajoute ; une seule courbe validée par date et par type.
CREATE TABLE valorisation.courbe (
  id BIGINT IDENTITY(1,1) NOT NULL,
  date_courbe DATE NOT NULL,
  type_courbe NVARCHAR(64) NOT NULL, -- liste TYPE_COURBE (souverain CEMAC, souverain UEMOA…)
  methode NVARCHAR(32) NOT NULL,
  beta0 DECIMAL(18, 10) NOT NULL,
  beta1 DECIMAL(18, 10) NOT NULL,
  beta2 DECIMAL(18, 10) NOT NULL,
  tau DECIMAL(18, 10) NOT NULL,
  beta3 DECIMAL(18, 10) NULL,
  tau2 DECIMAL(18, 10) NULL,
  ecart_type_residus DECIMAL(18, 10) NULL,
  converge BIT NULL,
  source NVARCHAR(64) NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_courbe_statut DEFAULT N'CALCULEE',
  calcule_par BIGINT NULL, -- NULL : calcul automatique
  valide_par BIGINT NULL,
  valide_le DATETIME2(3) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_courbe_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_courbe PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_courbe_calcule_par FOREIGN KEY (calcule_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_courbe_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_courbe_methode CHECK (methode IN (N'NELSON_SIEGEL', N'SVENSSON')),
  CONSTRAINT CK_courbe_svensson CHECK ((methode = N'SVENSSON' AND beta3 IS NOT NULL AND tau2 IS NOT NULL)
                                    OR (methode = N'NELSON_SIEGEL' AND beta3 IS NULL AND tau2 IS NULL)),
  CONSTRAINT CK_courbe_echelle CHECK (tau > 0 AND tau2 > 0),
  CONSTRAINT CK_courbe_statut CHECK (statut IN (N'CALCULEE', N'VALIDEE', N'REJETEE')),
  CONSTRAINT CK_courbe_validation CHECK (statut <> N'VALIDEE' OR (valide_par IS NOT NULL AND valide_le IS NOT NULL))
);
GO
CREATE UNIQUE INDEX UX_courbe_validee ON valorisation.courbe (date_courbe, type_courbe) WHERE statut = N'VALIDEE';
CREATE INDEX IX_courbe_date ON valorisation.courbe (type_courbe, date_courbe);
GO

-- Points de la courbe : rendements observés (id_titre renseigné) qui ont servi à l'estimation, avec leur
-- poids, et points calculés par le modèle (id_titre vide). maturite : en années.
CREATE TABLE valorisation.courbe_point (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_courbe BIGINT NOT NULL,
  maturite DECIMAL(9, 4) NOT NULL,
  taux DECIMAL(18, 10) NOT NULL,
  id_titre BIGINT NULL,
  poids DECIMAL(12, 6) NULL,
  taux_modele DECIMAL(18, 10) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_courbe_point_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  CONSTRAINT PK_courbe_point PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_courbe_point_courbe FOREIGN KEY (id_courbe) REFERENCES valorisation.courbe (id),
  CONSTRAINT FK_courbe_point_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT CK_courbe_point_maturite CHECK (maturite > 0),
  CONSTRAINT CK_courbe_point_poids CHECK (poids >= 0)
);
GO
CREATE UNIQUE INDEX UX_courbe_point_modele ON valorisation.courbe_point (id_courbe, maturite) WHERE id_titre IS NULL;
CREATE UNIQUE INDEX UX_courbe_point_titre ON valorisation.courbe_point (id_courbe, id_titre) WHERE id_titre IS NOT NULL;
GO

-- Écart de taux d'un émetteur par rapport à la courbe, daté.
CREATE TABLE valorisation.spread_emetteur (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_emetteur BIGINT NOT NULL,
  date_debut DATE NOT NULL,
  date_fin DATE NULL,
  spread DECIMAL(12, 6) NOT NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_spread_emetteur_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_spread_emetteur PRIMARY KEY CLUSTERED (id),
  CONSTRAINT UQ_spread_emetteur UNIQUE (id_emetteur, date_debut),
  CONSTRAINT FK_spread_emetteur_emetteur FOREIGN KEY (id_emetteur) REFERENCES referentiel.emetteur (id),
  CONSTRAINT CK_spread_emetteur_dates CHECK (date_fin IS NULL OR date_fin >= date_debut)
);
GO

-- Prix théorique d'un titre à une séance et indicateurs de risque (RGM-123 à RGM-126). prix = prix plein
-- = prix pied de coupon + coupon couru. prix_marche et ecart_marche : comparaison avec le cours de la
-- séance (seuil d'écart d'EXF-213). source_prix : COTATION, ADJUDICATION, MANUEL (soumis à validation) ou MODELE.
-- Chaque calcul s'ajoute ; un seul prix validé par titre et par séance : c'est lui que la valorisation
-- prend quand le cours de clôture manque (RGM-073).
CREATE TABLE valorisation.prix_theorique (
  id BIGINT IDENTITY(1,1) NOT NULL,
  id_titre BIGINT NOT NULL,
  id_seance BIGINT NOT NULL,
  id_courbe BIGINT NULL,
  source_prix NVARCHAR(32) NOT NULL,
  prix DECIMAL(18, 6) NOT NULL,
  prix_pied_coupon DECIMAL(18, 6) NULL,
  coupon_couru DECIMAL(18, 6) NULL,
  taux_actuariel DECIMAL(18, 10) NULL,
  duration DECIMAL(18, 6) NULL,
  sensibilite DECIMAL(18, 6) NULL,
  convexite DECIMAL(18, 6) NULL,
  spread DECIMAL(12, 6) NULL,
  prix_marche DECIMAL(18, 6) NULL,
  ecart_marche DECIMAL(18, 6) NULL,
  statut NVARCHAR(32) NOT NULL CONSTRAINT DF_prix_theorique_statut DEFAULT N'CALCULE',
  saisi_par BIGINT NULL, -- NULL : calcul automatique
  valide_par BIGINT NULL,
  valide_le DATETIME2(3) NULL,
  cree_le DATETIME2(3) NOT NULL CONSTRAINT DF_prix_theorique_cree_le DEFAULT SYSUTCDATETIME(),
  cree_par NVARCHAR(128) NULL,
  modifie_le DATETIME2(3) NULL,
  modifie_par NVARCHAR(128) NULL,
  CONSTRAINT PK_prix_theorique PRIMARY KEY CLUSTERED (id),
  CONSTRAINT FK_prix_theorique_titre FOREIGN KEY (id_titre) REFERENCES referentiel.titre (id),
  CONSTRAINT FK_prix_theorique_seance FOREIGN KEY (id_seance) REFERENCES tenue.seance (id),
  CONSTRAINT FK_prix_theorique_courbe FOREIGN KEY (id_courbe) REFERENCES valorisation.courbe (id),
  CONSTRAINT FK_prix_theorique_saisi_par FOREIGN KEY (saisi_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT FK_prix_theorique_valide_par FOREIGN KEY (valide_par) REFERENCES securite.utilisateur (id),
  CONSTRAINT CK_prix_theorique_source CHECK (source_prix IN (N'COTATION', N'ADJUDICATION', N'MANUEL', N'MODELE')),
  CONSTRAINT CK_prix_theorique_modele CHECK (source_prix <> N'MODELE' OR id_courbe IS NOT NULL),
  CONSTRAINT CK_prix_theorique_manuel CHECK (source_prix <> N'MANUEL' OR saisi_par IS NOT NULL),
  CONSTRAINT CK_prix_theorique_prix CHECK (prix > 0 AND (prix_pied_coupon IS NULL OR coupon_couru IS NULL OR prix = prix_pied_coupon + coupon_couru)),
  CONSTRAINT CK_prix_theorique_statut CHECK (statut IN (N'CALCULE', N'VALIDE', N'REJETE')),
  CONSTRAINT CK_prix_theorique_validation CHECK (statut <> N'VALIDE' OR (valide_par IS NOT NULL AND valide_le IS NOT NULL))
);
GO
CREATE UNIQUE INDEX UX_prix_theorique_valide ON valorisation.prix_theorique (id_titre, id_seance) WHERE statut = N'VALIDE';
CREATE INDEX IX_prix_theorique_seance ON valorisation.prix_theorique (id_seance, id_titre);
GO
