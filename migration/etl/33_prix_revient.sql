-- Reprise Atlantis → Beko, passe 3 (suite) : prix de revient des positions (cmp, cout_acquisition).
-- Lecture seule sur AtlantisBeko.
--
-- Règle (coût moyen pondéré) :
--   entrée de titres   cmp = (quantité détenue × cmp + quantité entrée × prix d'entrée) / quantité totale
--   sortie de titres   cmp inchangé ; quand la position revient à zéro, le cmp repart de zéro
--   coût d'acquisition = quantité × cmp
-- Le prix d'entrée est le prix unitaire du mouvement (le cours d'Atlantis), hors frais.
--
-- Où est le prix de revient dans Atlantis : uniquement sur les lignes de report annuel (CoursMoyenPondere,
-- CoutAcquisition). Entre deux reports, Atlantis le recalcule. Ce script fait deux calculs :
--
--   1. Vérification de la règle. Le détail (sans les régularisations de reprise) est rejoué depuis l'origine
--      et le cmp obtenu est comparé à celui de chaque report annuel d'Atlantis. Résultat affiché par année.
--   2. Prix de revient repris. Même calcul sur tous les mouvements Beko, mais à la date du dernier report
--      le cmp est remplacé par celui du report : Beko ouvre sur le chiffre d'Atlantis, comme pour les soldes
--      et les quantités. Les entrées postérieures sont ensuite moyennées.
--
-- Une régularisation de reprise qui fait entrer des titres n'a pas de prix : le cmp devient inconnu (vide)
-- jusqu'au report suivant ou jusqu'au retour de la position à zéro.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @type_regul AS BIGINT = (SELECT id
                                 FROM   referentiel.type_operation
                                 WHERE  code = N'REGUL_REPRISE');

DECLARE @an AS DATE = DATEFROMPARTS(YEAR((SELECT MAX(DateJournee)
                                          FROM   AtlantisBeko.dbo.Journee)), 1, 1);

-- variante 0 : vérification (détail brut, points de contrôle à chaque report) ; variante 1 : reprise (ancre au dernier report).
-- nature : E entrée, S sortie, A ancre (le cmp devient celui du report), C point de contrôle (ne change rien).
CREATE TABLE #ev (
  variante          TINYINT          NOT NULL,
  id_compte_titre   BIGINT           NOT NULL,
  id_titre          BIGINT           NOT NULL,
  jour              DATE             NOT NULL,
  ordre             TINYINT          NOT NULL,
  id_source         BIGINT           NOT NULL,
  nature            CHAR (1)         NOT NULL,
  quantite          DECIMAL (28, 10) NOT NULL,
  prix              DECIMAL (28, 10) NULL,
  rn                INT              NULL,
  quantite_calculee DECIMAL (28, 10) NULL,
  cmp_calcule       DECIMAL (28, 10) NULL
);

INSERT #ev (
  variante,
  id_compte_titre,
  id_titre,
  jour,
  ordre,
  id_source,
  nature,
  quantite,
  prix
)
SELECT v.variante,
       m.id_compte_titre,
       m.id_titre,
       o.date_operation,
       IIF (o.id_type_operation = @type_regul, 0, 2),
       m.id,
       IIF (m.sens = N'CREDIT', 'E', 'S'),
       m.quantite,
       IIF (o.id_type_operation = @type_regul, NULL, NULLIF (m.prix_unitaire, 0))
FROM   tenue.mouvement_titre AS m
       INNER JOIN
       tenue.operation AS o
       ON o.id = m.id_operation
       CROSS JOIN (VALUES (0), (1)) AS v(variante)
WHERE  v.variante = 1
       OR o.id_type_operation <> @type_regul;

INSERT #ev (
  variante,
  id_compte_titre,
  id_titre,
  jour,
  ordre,
  id_source,
  nature,
  quantite,
  prix
)
SELECT v.variante,
       ct.id,
       t.id,
       r.DateOperation,
       1,
       r.IdTransaction,
       IIF (v.variante = 0, 'C', 'A'),
       ISNULL(r.QuantiteCreditee, 0) - ISNULL(r.QuantiteDebitee, 0),
       NULLIF (r.CoursMoyenPondere, 0)
FROM   AtlantisBeko.dbo.[Transaction] AS r
       INNER JOIN
       tenue.compte_titre AS ct
       ON ct.legacy_id_atlantis = r.IdCompte
       INNER JOIN
       referentiel.titre AS t
       ON t.legacy_id_atlantis = r.IdTitre
       CROSS JOIN (VALUES (0), (1)) AS v(variante)
WHERE  r.IsDeleted = 0
       AND r.Report = 1
       AND (v.variante = 0
            OR (r.DateOperation = @an
                AND r.CoursMoyenPondere <> 0));

WITH n
AS   (SELECT rn,
             ROW_NUMBER() OVER (PARTITION BY variante, id_compte_titre, id_titre ORDER BY jour, ordre, id_source) AS x
      FROM   #ev)
UPDATE n
SET    rn = x;

CREATE TABLE #etat (
  variante        TINYINT          NOT NULL,
  id_compte_titre BIGINT           NOT NULL,
  id_titre        BIGINT           NOT NULL,
  quantite        DECIMAL (28, 10) NOT NULL,
  cmp             DECIMAL (28, 10) NULL,
  PRIMARY KEY (variante, id_compte_titre, id_titre)
);

INSERT #etat (
  variante,
  id_compte_titre,
  id_titre,
  quantite,
  cmp
)
SELECT DISTINCT variante,
                id_compte_titre,
                id_titre,
                0,
                NULL
FROM   #ev;

DECLARE @n AS INT = 1, @max AS INT = (SELECT MAX(rn)
                                      FROM   #ev);

WHILE @n <= @max
  BEGIN
    -- Point de contrôle : on note l'état avant le report.
    UPDATE e
    SET    e.quantite_calculee = s.quantite,
           e.cmp_calcule       = s.cmp
    FROM   #ev AS e
           INNER JOIN
           #etat AS s
           ON s.variante = e.variante
              AND s.id_compte_titre = e.id_compte_titre
              AND s.id_titre = e.id_titre
    WHERE  e.rn = @n
           AND e.nature = 'C';
    UPDATE s
    SET    s.quantite = CASE e.nature WHEN 'E' THEN s.quantite + e.quantite WHEN 'S' THEN s.quantite - e.quantite ELSE s.quantite END,
           s.cmp      = CASE WHEN e.nature = 'A' THEN e.prix WHEN e.nature = 'E'
                                                                  AND s.quantite <= 0 THEN e.prix WHEN e.nature = 'E' -- première entrée, ou nouvelle entrée après retour à zéro
                                                                                                       AND (s.cmp IS NULL
                                                                                                            OR e.prix IS NULL) THEN NULL WHEN e.nature = 'E' THEN (s.quantite * s.cmp + e.quantite * e.prix) / (s.quantite + e.quantite) WHEN e.nature = 'S' -- prix inconnu : cmp inconnu
                                                                                                                                                                                                                                              AND s.quantite - e.quantite <= 0 THEN NULL ELSE s.cmp END
    FROM   #etat AS s
           INNER JOIN
           #ev AS e
           ON e.variante = s.variante
              AND e.id_compte_titre = s.id_compte_titre
              AND e.id_titre = s.id_titre
    WHERE  e.rn = @n
           AND e.nature <> 'C';
    SET @n += 1;
  END

BEGIN TRANSACTION;

UPDATE p
SET    p.cmp              = ROUND(s.cmp, 6),
       p.cout_acquisition = ROUND(p.quantite * s.cmp, 4),
       p.modifie_le       = SYSUTCDATETIME()
FROM   tenue.position AS p
       INNER JOIN
       #etat AS s
       ON s.variante = 1
          AND s.id_compte_titre = p.id_compte_titre
          AND s.id_titre = p.id_titre
WHERE  p.quantite > 0
       AND s.cmp IS NOT NULL;

COMMIT TRANSACTION;

PRINT N'## Vérification de la règle : cmp rejoué depuis le détail contre le cmp des reports annuels d''Atlantis';

SELECT   YEAR(e.jour) AS annee_du_report,
         COUNT(*) AS reports,
         SUM(CASE WHEN e.prix IS NULL THEN 1 ELSE 0 END) AS report_sans_cmp,
         SUM(CASE WHEN e.prix IS NOT NULL
                       AND ABS(e.prix - e.cmp_calcule) <= 0.01 THEN 1 ELSE 0 END) AS cmp_egal,
         SUM(CASE WHEN e.prix IS NOT NULL
                       AND (e.cmp_calcule IS NULL
                            OR ABS(e.prix - e.cmp_calcule) > 0.01) THEN 1 ELSE 0 END) AS cmp_different,
         SUM(CASE WHEN e.quantite <> e.quantite_calculee THEN 1 ELSE 0 END) AS quantite_differente
FROM     #ev AS e
WHERE    e.variante = 0
         AND e.nature = 'C'
GROUP BY YEAR(e.jour)
ORDER BY 1;

PRINT N'## Prix de revient repris';

SELECT (SELECT COUNT(*)
        FROM   tenue.position
        WHERE  quantite > 0) AS positions_non_nulles,
       (SELECT COUNT(*)
        FROM   tenue.position
        WHERE  quantite > 0
               AND cmp IS NOT NULL) AS avec_prix_de_revient,
       (SELECT COUNT(*)
        FROM   tenue.position
        WHERE  quantite > 0
               AND cmp IS NULL) AS sans_prix_de_revient,
       (SELECT COUNT(*)
        FROM   tenue.position AS p
               INNER JOIN
               #ev AS a
               ON a.variante = 1
                  AND a.nature = 'A'
                  AND a.id_compte_titre = p.id_compte_titre
                  AND a.id_titre = p.id_titre
        WHERE  p.quantite > 0) AS ouvertes_sur_le_report_atlantis,
       (SELECT COUNT(*)
        FROM   tenue.position AS p
               INNER JOIN
               #etat AS s0
               ON s0.variante = 0
                  AND s0.id_compte_titre = p.id_compte_titre
                  AND s0.id_titre = p.id_titre
        WHERE  p.quantite > 0
               AND p.cmp IS NOT NULL
               AND (s0.cmp IS NULL
                    OR ABS(s0.cmp - p.cmp) > 0.01)) AS differentes_du_calcul_sans_report,
       (SELECT CAST (SUM(cout_acquisition) AS DECIMAL (20, 2))
        FROM   tenue.position
        WHERE  quantite > 0) AS cout_acquisition_total;