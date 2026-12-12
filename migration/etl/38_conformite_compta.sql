-- Reprise Atlantis → Beko, lot 5 : plan comptable et alertes LAB-FT.
-- Lecture seule sur AtlantisBeko.
--
--   Atlantis                     Beko
--   ComptaPlanComptable          compta.compte_general
--   ComptaNatureCompte           liste NATURE_COMPTE_GENERAL (10_listes.sql)
--   ComptaCompteGeneralTitre     liste CATEGORIE_COMPTABLE_TITRE (10_listes.sql) : aucune catégorie n'a de compte affecté
--   par.LabFTCritere             liste CRITERE_RISQUE_LABFT (10_listes.sql)
--   LabFtAlerteEntite            conformite.alerte ; ses deux types deviennent la liste TYPE_ALERTE_LABFT
--
-- Plan comptable : cinq comptes. La classe est le premier chiffre du numéro (Atlantis ne la renseigne pas).
--
-- Alertes : Atlantis les enregistre sans statut ni traitement. Elles sont reprises « nouvelles », non affectées.
-- L'objet qui a déclenché l'alerte est retrouvé dans Beko :
--   Entite Atlantis    IdEntite                 Beko
--   CLIENT             IdClient                 CLIENT, fiche du client
--   Mouvement          IdMouvement              OPERATION, opération du mouvement
--   Souscription       IdSouscriptionCompte     SOUSCRIPTION_LIGNE
--   Transfert          IdTransfert              TRANSFERT_TITRE
-- Un mouvement, une ligne de souscription ou un transfert annulé n'est pas repris (décision D5) : l'alerte est
-- gardée, sans objet, et sa description dit lequel c'était.
-- Séance : celle du jour de l'alerte ; vide quand l'alerte est née un jour sans séance.
--
-- Non repris : l'essai de comptabilité du 4 juillet 2024 (ComptaSchemaComptable, ComptaEcriture,
-- ComptaEcritureExportee) ; TypePersonne (deux lignes PP et PM sans compte affecté). Voir README.md.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @n AS INT, @attendu AS INT;

-- Types d'alerte LAB-FT : Atlantis n'en garde que le libellé, sur chaque alerte.
CREATE TABLE #type_alerte (
  libelle VARCHAR (300) COLLATE DATABASE_DEFAULT NOT NULL PRIMARY KEY,
  code    NVARCHAR (64) NOT NULL,
  ordre   INT           NOT NULL
);

INSERT  #type_alerte (
  libelle,
  code,
  ordre
)
VALUES               ('Opération occasionnelle', N'OPERATION_OCCASIONNELLE', 1),
                     ('Opération effectuée par un client politiquement exposé', N'OPERATION_CLIENT_PPE', 2);

-- Contrôles de départ ----------------------------------------------------------------------------------
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.ComptaPlanComptable AS p
           WHERE  NULLIF (LTRIM(RTRIM(p.NumeroCompte)), '') IS NULL
                  OR NULLIF (LTRIM(RTRIM(p.LibelleCompte)), '') IS NULL)
  THROW 51000, N'Un compte du plan comptable n''a pas de numéro ou pas de libellé.', 1;

IF EXISTS (SELECT   1
           FROM     AtlantisBeko.dbo.ComptaPlanComptable AS p
           GROUP BY LTRIM(RTRIM(p.NumeroCompte))
           HAVING   COUNT(*) > 1)
  THROW 51000, N'Deux comptes du plan comptable portent le même numéro.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.ComptaPlanComptable AS p
           WHERE  ISNULL(p.TypeCompteGeneral, '') NOT IN ('Total', N'Détail'))
  THROW 51000, N'Un compte du plan comptable porte un type que ce script ne sait pas traduire.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.ComptaPlanComptable AS p
           WHERE  ISNULL(p.IdCompteRattache, 0) <> 0
                  AND NOT EXISTS (SELECT 1
                                  FROM   AtlantisBeko.dbo.ComptaPlanComptable AS r
                                  WHERE  r.IdCompteGeneral = p.IdCompteRattache))
  THROW 51000, N'Un compte du plan comptable est rattaché à un compte absent.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.ComptaPlanComptable AS p
           WHERE  ISNULL(p.IdNatureCompte, 0) <> 0
                  AND NOT EXISTS (SELECT 1
                                  FROM   referentiel.liste_valeur AS lv
                                  WHERE  lv.legacy_table_atlantis = N'dbo.ComptaNatureCompte'
                                         AND lv.legacy_id_atlantis = p.IdNatureCompte))
  THROW 51000, N'Un compte du plan comptable porte une nature absente de la liste NATURE_COMPTE_GENERAL.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.ComptaPlanComptable AS p
           WHERE  ISNULL(p.IdClasse, 0) <> 0)
  THROW 51000, N'Un compte du plan comptable porte une classe : ce script la déduit du numéro et ne la lit pas encore.', 1;

-- Aucune catégorie comptable de titre n'a de compte affecté : rien à écrire dans compta.affectation_comptable.
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.ComptaCompteGeneralTitre AS t
           WHERE  t.IdCompteGeneral IS NOT NULL)
  THROW 51000, N'Une catégorie comptable de titre a un compte affecté : ce script ne reprend pas encore les affectations.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.LabFtAlerteEntite AS a
           WHERE  NOT EXISTS (SELECT 1
                              FROM   #type_alerte AS t
                              WHERE  t.libelle = a.LibelleTypeAlerte COLLATE DATABASE_DEFAULT))
  THROW 51000, N'Une alerte LAB-FT porte un type que ce script ne connaît pas.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.LabFtAlerteEntite AS a
           WHERE  ISNULL(a.Entite, '') NOT IN ('CLIENT', 'Mouvement', 'Souscription', 'Transfert')
                  OR a.IdEntite IS NULL
                  OR a.DateAlerte IS NULL)
  THROW 51000, N'Une alerte LAB-FT désigne un objet que ce script ne sait pas retrouver, ou n''a pas de date.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.LabFtAlerteEntite AS a
           WHERE  ISNULL(a.IsDeleted, 0) = 0
                  AND NOT EXISTS (SELECT 1
                                  FROM   referentiel.client AS c
                                  WHERE  c.legacy_id_atlantis = a.IdClient))
  THROW 51000, N'Une alerte LAB-FT désigne un client absent de Beko.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.LabFtAlerteEntite AS a
           WHERE  a.Entite = 'CLIENT'
                  AND a.IdEntite <> a.IdClient)
  THROW 51000, N'Une alerte LAB-FT sur un client désigne un autre client que le sien.', 1;

-- L'objet d'une alerte appartient au client de l'alerte.
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.LabFtAlerteEntite AS a
                  LEFT OUTER JOIN
                  AtlantisBeko.dbo.Mouvement AS m
                  ON a.Entite = 'Mouvement'
                     AND m.IdMouvement = a.IdEntite
                  LEFT OUTER JOIN
                  AtlantisBeko.dbo.SouscriptionCompte AS sc
                  ON a.Entite = 'Souscription'
                     AND sc.IdSouscriptionCompte = a.IdEntite
                  LEFT OUTER JOIN
                  AtlantisBeko.dbo.Compte AS k
                  ON k.IdCompte = ISNULL(m.IdCompte, sc.IdCompte)
           WHERE  a.Entite IN ('Mouvement', 'Souscription')
                  AND (k.IdClient IS NULL
                       OR k.IdClient <> a.IdClient))
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.LabFtAlerteEntite AS a
              WHERE  a.Entite = 'Transfert'
                     AND NOT EXISTS (SELECT 1
                                     FROM   AtlantisBeko.dbo.Transfert AS t
                                     WHERE  t.IdTransfert = a.IdEntite))
  THROW 51000, N'Une alerte LAB-FT désigne un objet absent d''Atlantis, ou l''objet d''un autre client.', 1;

-- Colonnes vides aujourd'hui, que ce script ne place pas.
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.LabFtAlerteEntite AS a
           WHERE  a.CodeOperation IS NOT NULL
                  OR a.Description IS NOT NULL)
  THROW 51000, N'Une alerte LAB-FT porte un code d''opération ou une description : ce script ne les reprend pas encore.', 1;

BEGIN TRANSACTION;

-- 1. Listes propres à la conformité -----------------------------------------------------------------------
INSERT  referentiel.liste_domaine (
  code_domaine,
  libelle,
  legacy_table_atlantis
)
VALUES                            (N'TYPE_ALERTE_LABFT', N'Type d''alerte LAB-FT', N'dbo.LabFtAlerteEntite'),
                                  (N'TYPE_SCENARIO_ALERTE', N'Type de scénario d''alerte LAB-FT', NULL);

INSERT referentiel.liste_valeur (
  code_domaine,
  code,
  libelle,
  ordre,
  actif,
  cree_par
)
SELECT N'TYPE_ALERTE_LABFT',
       t.code,
       t.libelle,
       t.ordre,
       1,
       N'reprise_atlantis'
FROM   #type_alerte AS t;

-- Scénarios d'alerte du cahier des charges (EXF-240).
INSERT  referentiel.liste_valeur (
  code_domaine,
  code,
  libelle,
  ordre,
  actif,
  cree_par
)
VALUES                           (N'TYPE_SCENARIO_ALERTE', N'MONTANT_INHABITUEL', N'Montant inhabituel', 1, 1, N'reprise_atlantis'),
                                 (N'TYPE_SCENARIO_ALERTE', N'FRACTIONNEMENT', N'Fractionnement', 2, 1, N'reprise_atlantis'),
                                 (N'TYPE_SCENARIO_ALERTE', N'COMPTE_INACTIF_REACTIVE', N'Compte inactif réactivé', 3, 1, N'reprise_atlantis'),
                                 (N'TYPE_SCENARIO_ALERTE', N'OPERATION_SENSIBLE', N'Opération sensible', 4, 1, N'reprise_atlantis');

-- 2. Plan comptable -----------------------------------------------------------------------------------------
INSERT compta.compte_general (
  numero,
  abrege,
  libelle,
  nature_compte,
  type_compte,
  classe,
  actif,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT LTRIM(RTRIM(p.NumeroCompte)),
       NULLIF (LTRIM(RTRIM(p.Abrege)), ''),
       LTRIM(RTRIM(p.LibelleCompte)),
       lv.code,
       CASE p.TypeCompteGeneral WHEN 'Total' THEN N'TOTAL' ELSE N'DETAIL' END,
       LEFT(LTRIM(RTRIM(p.NumeroCompte)), 1),
       IIF (p.IsDeleted = 0, 1, 0),
       N'ComptaPlanComptable',
       p.IdCompteGeneral,
       CAST (p.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.ComptaPlanComptable AS p
       LEFT OUTER JOIN
       referentiel.liste_valeur AS lv
       ON lv.legacy_table_atlantis = N'dbo.ComptaNatureCompte'
          AND lv.legacy_id_atlantis = p.IdNatureCompte;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   AtlantisBeko.dbo.ComptaPlanComptable);

IF @n <> @attendu
  THROW 51000, N'Des comptes du plan comptable n''ont pas été repris.', 1;

UPDATE c
SET    id_compte_rattache = r.id
FROM   compta.compte_general AS c
       INNER JOIN
       AtlantisBeko.dbo.ComptaPlanComptable AS p
       ON p.IdCompteGeneral = c.legacy_id_atlantis
          AND c.legacy_table_atlantis = N'ComptaPlanComptable'
       INNER JOIN
       compta.compte_general AS r
       ON r.legacy_table_atlantis = N'ComptaPlanComptable'
          AND r.legacy_id_atlantis = p.IdCompteRattache
WHERE  ISNULL(p.IdCompteRattache, 0) <> 0;

-- 3. Alertes LAB-FT ---------------------------------------------------------------------------------------
INSERT conformite.alerte (
  id_client,
  type_alerte,
  libelle,
  type_entite,
  id_entite,
  id_seance,
  date_alerte,
  description,
  statut,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT c.id,
       t.code,
       NULLIF (LTRIM(RTRIM(a.LibelleAlerte)), ''),
       CASE a.Entite WHEN 'CLIENT' THEN N'CLIENT' WHEN 'Mouvement' THEN N'OPERATION' WHEN 'Souscription' THEN N'SOUSCRIPTION_LIGNE' ELSE N'TRANSFERT_TITRE' END,
       CASE a.Entite WHEN 'CLIENT' THEN c.id WHEN 'Mouvement' THEN o.id WHEN 'Souscription' THEN sl.id ELSE tt.id END,
       se.id,
       CAST (a.DateAlerte AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       CASE WHEN a.Entite <> 'CLIENT'
                 AND COALESCE (o.id, sl.id, tt.id) IS NULL THEN N'Objet annulé dans Atlantis, non repris : ' + CASE a.Entite WHEN 'Mouvement' THEN N'mouvement' WHEN 'Souscription' THEN N'ligne de souscription' ELSE N'transfert de titres' END + N' n° ' + CAST (a.IdEntite AS NVARCHAR (20)) + N'.' END,
       N'NOUVELLE',
       a.IdLabFtAlerteEntite,
       CAST (a.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       ISNULL(u.login, N'atlantis:' + CAST (a.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.LabFtAlerteEntite AS a
       INNER JOIN
       #type_alerte AS t
       ON t.libelle = a.LibelleTypeAlerte COLLATE DATABASE_DEFAULT
       INNER JOIN
       referentiel.client AS c
       ON c.legacy_id_atlantis = a.IdClient
       LEFT OUTER JOIN
       tenue.operation AS o
       ON a.Entite = 'Mouvement'
          AND o.legacy_table_atlantis = N'Mouvement'
          AND o.legacy_id_atlantis = a.IdEntite
       LEFT OUTER JOIN
       marche.souscription_ligne AS sl
       ON a.Entite = 'Souscription'
          AND sl.legacy_id_atlantis = a.IdEntite
       LEFT OUTER JOIN
       marche.transfert_titre AS tt
       ON a.Entite = 'Transfert'
          AND tt.legacy_id_atlantis = a.IdEntite
       LEFT OUTER JOIN
       tenue.seance AS se
       ON se.date_seance = ISNULL(a.DateSeance, CAST (a.DateAlerte AS DATE))
          AND se.est_seance_reprise = 0
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = a.CreatedBy
WHERE  ISNULL(a.IsDeleted, 0) = 0;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   AtlantisBeko.dbo.LabFtAlerteEntite AS a
                WHERE  ISNULL(a.IsDeleted, 0) = 0);

IF @n <> @attendu
  THROW 51000, N'Des alertes LAB-FT n''ont pas été reprises, ou l''ont été deux fois.', 1;

-- Une alerte sans objet dans Beko désigne bien un objet annulé d'Atlantis.
IF EXISTS (SELECT 1
           FROM   conformite.alerte AS b
                  INNER JOIN
                  AtlantisBeko.dbo.LabFtAlerteEntite AS a
                  ON a.IdLabFtAlerteEntite = b.legacy_id_atlantis
                  LEFT OUTER JOIN
                  AtlantisBeko.dbo.Mouvement AS m
                  ON a.Entite = 'Mouvement'
                     AND m.IdMouvement = a.IdEntite
                  LEFT OUTER JOIN
                  AtlantisBeko.dbo.SouscriptionCompte AS sc
                  ON a.Entite = 'Souscription'
                     AND sc.IdSouscriptionCompte = a.IdEntite
                  LEFT OUTER JOIN
                  AtlantisBeko.dbo.Transfert AS t
                  ON a.Entite = 'Transfert'
                     AND t.IdTransfert = a.IdEntite
           WHERE  b.id_entite IS NULL
                  AND CASE a.Entite WHEN 'Mouvement' THEN IIF (m.IsDeleted = 1, 1, 0) WHEN 'Souscription' THEN IIF (ISNULL(sc.IsDeleted, 0) = 1
                                                                                                                    OR sc.Etat = N'Annulé', 1, 0) WHEN 'Transfert' THEN IIF (t.IsDeleted = 1
                                                                                                                                                                             OR t.EtatTransfert = N'Annulé', 1, 0) ELSE 0 END = 0)
  THROW 51000, N'Une alerte LAB-FT a perdu son objet alors que cet objet n''est pas annulé dans Atlantis.', 1;

COMMIT TRANSACTION;

-- Comptes rendus -----------------------------------------------------------------------------------------
SELECT v.objet,
       v.atlantis,
       v.beko,
       CASE WHEN v.atlantis = v.beko THEN N'OK' ELSE N'ÉCART' END AS verdict
FROM   (VALUES (N'comptes du plan comptable', (SELECT COUNT(*)
                                               FROM   AtlantisBeko.dbo.ComptaPlanComptable), (SELECT COUNT(*)
                                                                                              FROM   compta.compte_general)), (N'alertes LAB-FT', (SELECT COUNT(*)
                                                                                                                                                   FROM   AtlantisBeko.dbo.LabFtAlerteEntite AS a
                                                                                                                                                   WHERE  ISNULL(a.IsDeleted, 0) = 0), (SELECT COUNT(*)
                                                                                                                                                                                        FROM   conformite.alerte))) AS v(objet, atlantis, beko);

SELECT   c.numero,
         c.libelle,
         c.type_compte,
         c.classe,
         c.nature_compte,
         r.numero AS rattache_a
FROM     compta.compte_general AS c
         LEFT OUTER JOIN
         compta.compte_general AS r
         ON r.id = c.id_compte_rattache
ORDER BY c.numero;

SELECT   a.type_alerte,
         a.type_entite,
         COUNT(*) AS alertes,
         COUNT(a.id_entite) AS avec_objet,
         COUNT(*) - COUNT(a.id_entite) AS objet_annule,
         COUNT(a.id_seance) AS avec_seance,
         COUNT(DISTINCT a.id_client) AS clients,
         MIN(CAST (a.date_alerte AS DATE)) AS premiere,
         MAX(CAST (a.date_alerte AS DATE)) AS derniere
FROM     conformite.alerte AS a
GROUP BY a.type_alerte, a.type_entite
ORDER BY a.type_alerte, alertes DESC;

SELECT N'types d''opération qui doivent produire une écriture et n''ont pas de schéma comptable' AS objet,
       COUNT(*) AS types
FROM   compta.v_type_operation_sans_schema;

SELECT   SCHEMA_NAME(t.schema_id) + N'.' + t.name AS table_beko,
         SUM(p.rows) AS lignes
FROM     sys.tables AS t
         INNER JOIN
         sys.partitions AS p
         ON p.object_id = t.object_id
            AND p.index_id IN (0, 1)
WHERE    SCHEMA_NAME(t.schema_id) IN (N'conformite', N'compta')
         OR (SCHEMA_NAME(t.schema_id) = N'valorisation'
             AND t.name <> N'simulation')
GROUP BY t.schema_id, t.name
ORDER BY 1;