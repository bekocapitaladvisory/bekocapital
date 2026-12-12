-- Reprise Atlantis → Beko, passe 3 : régularisations de reprise et suspens.
-- Lecture seule sur AtlantisBeko. Règle : docs/RAPPROCHEMENT_ATLANTIS.md §6 (décision du 13 novembre 2026 :
-- Beko ouvre sur les chiffres qu'Atlantis affiche).
--
-- Atlantis affiche : dernier report annuel + détail de l'année en cours.
-- Beko calcule     : somme de tout le détail.
-- Les deux ne diffèrent que si le dernier report ne vaut pas la somme du détail qui le précède. Pour chaque
-- écart, une écriture de régularisation datée du dernier report :
--     régularisation = dernier report (0 s'il est absent) − détail antérieur au report
-- Elle est de type REGUL_REPRISE, rattachée à la séance de reprise, et ouvre un suspens
-- (tenue.rapprochement_suspens, origine REPRISE_ATLANTIS) que BEKO clôt après analyse de l'écart.
-- Une régularisation titres n'a pas de contrepartie espèces.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @reprise AS BIGINT = (SELECT id
                              FROM   tenue.seance
                              WHERE  est_seance_reprise = 1);

DECLARE @type AS BIGINT = (SELECT id
                           FROM   referentiel.type_operation
                           WHERE  code = N'REGUL_REPRISE');

DECLARE @an AS DATE = DATEFROMPARTS(YEAR((SELECT MAX(DateJournee)
                                          FROM   AtlantisBeko.dbo.Journee)), 1, 1);

DECLARE @libelle AS NVARCHAR (255) = N'Régularisation de reprise Atlantis au ' + CONVERT (NVARCHAR (10), @an, 103);

IF @reprise IS NULL
   OR @type IS NULL
  BEGIN
    RAISERROR (N'Séance de reprise ou type REGUL_REPRISE absent.', 16, 1);
    RETURN;
  END

-- Espèces : report de l'année et détail antérieur, par compte ------------------------------------------
SELECT c.IdCompte,
       (SELECT SUM(ISNULL(r.Credit, 0) - ISNULL(r.Debit, 0))
        FROM   AtlantisBeko.dbo.Mouvement AS r
        WHERE  r.IsDeleted = 0
               AND r.Origine = 'REPORT'
               AND r.IdCompte = c.IdCompte
               AND r.DateOperation = @an) AS report_annee,
       (SELECT STRING_AGG(CAST (r.IdMouvement AS VARCHAR (20)), ', ')
        FROM   AtlantisBeko.dbo.Mouvement AS r
        WHERE  r.IsDeleted = 0
               AND r.Origine = 'REPORT'
               AND r.IdCompte = c.IdCompte
               AND r.DateOperation = @an) AS lignes_report,
       ISNULL((SELECT SUM(ISNULL(m.Credit, 0) - ISNULL(m.Debit, 0))
               FROM   AtlantisBeko.dbo.Mouvement AS m
               WHERE  m.IsDeleted = 0
                      AND ISNULL(m.Origine, '') NOT IN ('REPORT', 'SOUSCRIPTION')
                      AND m.IdCompte = c.IdCompte
                      AND m.DateOperation < @an), 0) AS detail_avant
INTO   #especes
FROM   AtlantisBeko.dbo.Compte AS c;

-- Titres : report de l'année et détail antérieur, par compte et par titre -------------------------------
SELECT ISNULL(d.IdCompte, r.IdCompte) AS IdCompte,
       ISNULL(d.IdTitre, r.IdTitre) AS IdTitre,
       r.quantite AS report_annee,
       r.lignes_report,
       ISNULL(d.detail_avant, 0) AS detail_avant
INTO   #titres
FROM   (SELECT   t.IdCompte,
                 t.IdTitre,
                 SUM(CASE WHEN t.DateOperation < @an THEN ISNULL(t.QuantiteCreditee, 0) - ISNULL(t.QuantiteDebitee, 0) ELSE 0 END) AS detail_avant
        FROM     AtlantisBeko.dbo.[Transaction] AS t
        WHERE    t.IsDeleted = 0
                 AND t.Report = 0
        GROUP BY t.IdCompte, t.IdTitre) AS d
       FULL OUTER JOIN
       (SELECT   t.IdCompte,
                 t.IdTitre,
                 SUM(ISNULL(t.QuantiteCreditee, 0) - ISNULL(t.QuantiteDebitee, 0)) AS quantite,
                 STRING_AGG(CAST (t.IdTransaction AS VARCHAR (20)), ', ') AS lignes_report
        FROM     AtlantisBeko.dbo.[Transaction] AS t
        WHERE    t.IsDeleted = 0
                 AND t.Report = 1
                 AND t.DateOperation = @an
        GROUP BY t.IdCompte, t.IdTitre) AS r
       ON r.IdCompte = d.IdCompte
          AND r.IdTitre = d.IdTitre;

-- Écarts à régulariser ----------------------------------------------------------------------------------
SELECT N'ESPECES' AS nature,
       e.IdCompte,
       CAST (NULL AS BIGINT) AS IdTitre,
       CAST (ISNULL(e.report_annee, 0) - e.detail_avant AS DECIMAL (20, 4)) AS ecart,
       e.report_annee AS report_annee,
       e.detail_avant,
       e.lignes_report
INTO   #regul
FROM   #especes AS e
WHERE  ABS(ISNULL(e.report_annee, 0) - e.detail_avant) >= 0.005
UNION ALL
SELECT N'TITRES',
       t.IdCompte,
       t.IdTitre,
       CAST (ISNULL(t.report_annee, 0) - t.detail_avant AS DECIMAL (20, 4)),
       t.report_annee,
       t.detail_avant,
       t.lignes_report
FROM   #titres AS t
WHERE  ISNULL(t.report_annee, 0) <> t.detail_avant;

IF EXISTS (SELECT 1
           FROM   #regul AS r
           WHERE  NOT EXISTS (SELECT 1
                              FROM   tenue.compte_titre AS ct
                              WHERE  ct.legacy_id_atlantis = r.IdCompte))
   OR EXISTS (SELECT 1
              FROM   #regul AS r
              WHERE  r.nature = N'TITRES'
                     AND NOT EXISTS (SELECT 1
                                     FROM   referentiel.titre AS ti
                                     WHERE  ti.legacy_id_atlantis = r.IdTitre))
  BEGIN
    RAISERROR (N'Une régularisation porte sur un compte ou un titre non repris.', 16, 1);
    RETURN;
  END

BEGIN TRANSACTION;

INSERT tenue.operation (
  numero,
  id_type_operation,
  id_seance,
  date_operation,
  date_valeur,
  date_effet,
  statut,
  libelle,
  id_compte_titre,
  id_compte_especes,
  id_titre,
  quantite,
  montant_net,
  code_devise,
  cree_par
)
SELECT   CASE r.nature WHEN N'ESPECES' THEN N'ATL-R-E-' + CAST (r.IdCompte AS NVARCHAR (20)) ELSE N'ATL-R-T-' + CAST (r.IdCompte AS NVARCHAR (20)) + N'-' + CAST (r.IdTitre AS NVARCHAR (20)) END,
         @type,
         @reprise,
         @an,
         @an,
         @an,
         N'VALIDEE',
         @libelle,
         ct.id,
         CASE WHEN r.nature = N'ESPECES' THEN ce.id END,
         ti.id,
         CASE WHEN r.nature = N'TITRES' THEN ABS(r.ecart) END,
         CASE WHEN r.nature = N'ESPECES' THEN ABS(r.ecart) END,
         N'XAF',
         N'reprise_atlantis'
FROM     #regul AS r
         INNER JOIN
         tenue.compte_titre AS ct
         ON ct.legacy_id_atlantis = r.IdCompte
         INNER JOIN
         tenue.compte_especes AS ce
         ON ce.legacy_id_atlantis = r.IdCompte
         LEFT OUTER JOIN
         referentiel.titre AS ti
         ON ti.legacy_id_atlantis = r.IdTitre
ORDER BY r.nature, r.IdCompte, r.IdTitre;

INSERT tenue.mouvement_especes (
  id_operation,
  id_seance,
  id_compte_especes,
  sens,
  montant,
  date_valeur,
  composante,
  cree_par
)
SELECT o.id,
       o.id_seance,
       o.id_compte_especes,
       CASE WHEN r.ecart > 0 THEN N'CREDIT' ELSE N'DEBIT' END,
       ABS(r.ecart),
       @an,
       N'REGULARISATION',
       N'reprise_atlantis'
FROM   #regul AS r
       INNER JOIN
       tenue.operation AS o
       ON o.numero = N'ATL-R-E-' + CAST (r.IdCompte AS NVARCHAR (20))
WHERE  r.nature = N'ESPECES';

INSERT tenue.mouvement_titre (
  id_operation,
  id_seance,
  id_compte_titre,
  id_titre,
  sens,
  quantite,
  date_valeur,
  cree_par
)
SELECT o.id,
       o.id_seance,
       o.id_compte_titre,
       o.id_titre,
       CASE WHEN r.ecart > 0 THEN N'CREDIT' ELSE N'DEBIT' END,
       ABS(r.ecart),
       @an,
       N'reprise_atlantis'
FROM   #regul AS r
       INNER JOIN
       tenue.operation AS o
       ON o.numero = N'ATL-R-T-' + CAST (r.IdCompte AS NVARCHAR (20)) + N'-' + CAST (r.IdTitre AS NVARCHAR (20))
WHERE  r.nature = N'TITRES';

-- Suspens : un par régularisation, ouvert, avec les lignes Atlantis qui l'expliquent.
INSERT tenue.rapprochement_suspens (
  origine,
  id_compte_titre,
  id_compte_especes,
  id_titre,
  ecart_quantite,
  ecart_montant,
  id_operation_regularisation,
  reference_source,
  statut,
  commentaire,
  cree_par
)
SELECT N'REPRISE_ATLANTIS',
       o.id_compte_titre,
       o.id_compte_especes,
       o.id_titre,
       CASE WHEN r.nature = N'TITRES' THEN r.ecart END,
       CASE WHEN r.nature = N'ESPECES' THEN r.ecart END,
       o.id,
       CASE WHEN r.lignes_report IS NULL THEN N'Atlantis : aucun report au ' + CONVERT (NVARCHAR (10), @an, 103) WHEN r.nature = N'ESPECES' THEN N'Atlantis Mouvement (report) : ' + r.lignes_report ELSE N'Atlantis Transaction (report) : ' + r.lignes_report END,
       N'OUVERT',
       CASE WHEN r.report_annee IS NULL THEN N'Report absent au ' + CONVERT (NVARCHAR (10), @an, 103) + N'. ' ELSE N'Report différent du détail antérieur. ' END + N'Report : ' + ISNULL(FORMAT(r.report_annee, 'N2', 'fr-FR'), N'aucun') + N' ; détail antérieur : ' + FORMAT(r.detail_avant, 'N2', 'fr-FR') + N' ; régularisation : ' + FORMAT(r.ecart, 'N2', 'fr-FR') + N'.',
       N'reprise_atlantis'
FROM   #regul AS r
       INNER JOIN
       tenue.operation AS o
       ON o.numero = CASE r.nature WHEN N'ESPECES' THEN N'ATL-R-E-' + CAST (r.IdCompte AS NVARCHAR (20)) ELSE N'ATL-R-T-' + CAST (r.IdCompte AS NVARCHAR (20)) + N'-' + CAST (r.IdTitre AS NVARCHAR (20)) END;

COMMIT TRANSACTION;

SELECT CONVERT (VARCHAR (10), @an, 120) AS date_regularisation,
       (SELECT COUNT(DISTINCT IdCompte)
        FROM   #regul) AS comptes_concernes,
       SUM(CASE WHEN nature = N'ESPECES' THEN 1 ELSE 0 END) AS ecritures_especes,
       SUM(CASE WHEN nature = N'TITRES' THEN 1 ELSE 0 END) AS ecritures_titres,
       CAST (SUM(CASE WHEN nature = N'ESPECES' THEN ecart ELSE 0 END) AS DECIMAL (20, 2)) AS total_especes,
       CAST (SUM(CASE WHEN nature = N'ESPECES' THEN ABS(ecart) ELSE 0 END) AS DECIMAL (20, 2)) AS total_especes_valeur_absolue,
       (SELECT COUNT(*)
        FROM   tenue.rapprochement_suspens
        WHERE  statut = N'OUVERT') AS suspens_ouverts
FROM   #regul;