-- Reprise Atlantis → Beko, lot 6 : modes de gestion et mandats.
-- Lecture seule sur AtlantisBeko.
--
-- Mandats : Atlantis n'a pas d'objet « mandat ». Il a deux modes de gestion du compte en service, « Gestion
-- Libre » (01) et « Gestion Privée » (02), repris sur tenue.compte_titre.mode_gestion (21_comptes.sql).
-- Jusqu'au 19 novembre 2026, ce script lisait « Gestion Privée » comme la « Gestion sous mandat » du CDC
-- (RGM-023) et créait un mandat actif par compte en gestion privée. BEKO a répondu que ce sont deux modes
-- distincts (question Q-27 de docs/QUESTIONS_OUVERTES_BEKO.md) et qu'elle en veut trois :
--   gestion privée        clients sensibles à gros portefeuille, suivis par une personne désignée ; portefeuille
--                         non visible de tous ;
--   gestion libre         clients standards ;
--   gestion sous mandat   clients qui laissent BEKO prendre les décisions de gestion.
-- En conséquence :
--   - aucun mandat n'est créé : Atlantis ne dit pas quels comptes sont sous mandat. gestion.mandat reste vide
--     jusqu'à ce que BEKO désigne ces comptes et remette leurs conventions ;
--   - les comptes en gestion privée gardent leur mode, leur gestionnaire et leur marque « compte sensible » ;
--   - la valeur GESTION_SOUS_MANDAT est ajoutée à la liste des modes de gestion. Elle ne vient pas d'Atlantis :
--     aucun compte repris ne la porte.
-- Le taux de gestion sous mandat saisi sur certains comptes n'est pas repris : il relève du barème (décision D8).
-- Il est compté en fin de script, comme indice des comptes que BEKO devra classer.
--
-- Rien d'autre n'est à reprendre pour le lot 6 : le portail client, les ordres en ligne, les souscriptions et
-- rachats de parts, les valeurs liquidatives, les placements en dépôt à terme et le rapprochement avec le
-- dépositaire n'ont aucune ligne dans Atlantis. Le script s'arrête si une sauvegarde plus récente en contient.
-- Les cinq fonds d'Atlantis sont des fiches d'instrument (referentiel.titre_opcvm, 22_titres.sql) sans ordre,
-- sans cours et sans valeur liquidative : aucun n'est inscrit comme fonds géré (gestion.opcvm).
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

-- Contrôles de départ ------------------------------------------------------------------------------------
IF EXISTS (SELECT 1
           FROM   gestion.mandat)
  THROW 51000, N'gestion.mandat contient déjà des lignes : la reprise se rejoue sur une base neuve (./etl/run.sh --rebuild).', 1;

-- Les deux modes de gestion en service sont ceux que BEKO a décrits.
IF NOT EXISTS (SELECT 1
               FROM   AtlantisBeko.dbo.ModeGestionCompte AS mg
               WHERE  mg.Code = '02'
                      AND mg.Libelle = 'Gestion Privée'
                      AND mg.IsDeleted = 0)
   OR NOT EXISTS (SELECT 1
                  FROM   AtlantisBeko.dbo.ModeGestionCompte AS mg
                  WHERE  mg.Code = '01'
                         AND mg.Libelle = 'Gestion Libre'
                         AND mg.IsDeleted = 0)
  THROW 51000, N'Les modes de gestion d''Atlantis ne sont plus « 01 Gestion Libre » et « 02 Gestion Privée » : la reprise des modes de gestion est à revoir.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.Compte AS c
           WHERE  c.IsDeleted = 0
                  AND ISNULL(c.ModeGestion, '') NOT IN ('01', '02'))
  THROW 51000, N'Un compte porte un mode de gestion autre que 01 ou 02 : la reprise des modes de gestion est à revoir (un troisième mode est peut-être en service).', 1;

-- Un compte repris porte dans Beko le mode de gestion qu'il a dans Atlantis.
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.Compte AS c
                  INNER JOIN
                  tenue.compte_titre AS ct
                  ON ct.legacy_id_atlantis = c.IdCompte
           WHERE  c.IsDeleted = 0
                  AND ISNULL(ct.mode_gestion, N'') <> IIF (c.ModeGestion = '02', N'GESTION_PRIVEE', N'GESTION_LIBRE'))
  THROW 51000, N'Un compte repris n''a pas dans Beko le mode de gestion qu''il porte dans Atlantis.', 1;

IF EXISTS (SELECT 1
           FROM   referentiel.liste_valeur AS v
           WHERE  v.code_domaine = N'MODE_GESTION'
                  AND v.code = N'GESTION_SOUS_MANDAT')
  THROW 51000, N'La liste des modes de gestion contient déjà GESTION_SOUS_MANDAT : Atlantis a peut-être reçu ce mode, la reprise des mandats est à revoir.', 1;

-- Modules sans donnée dans Atlantis : si une sauvegarde plus récente en contient, ils sont à reprendre.
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.OrdreExtranet AS x)
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.CompteAlerteParametre AS x)
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.FoireAuxQuestion AS x)
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.Lexique AS x)
  THROW 51000, N'Atlantis contient des données du portail client (ordres en ligne, alertes, foire aux questions, lexique) : ce script ne les reprend pas encore.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.FcpOrdre AS x)
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.FcpTransaction AS x)
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.FcpValeurLiquidative AS x)
  THROW 51000, N'Atlantis contient des ordres de souscription ou de rachat de parts, ou des valeurs liquidatives : ce script ne les reprend pas encore.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.DatSouscription AS x)
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.DatRemboursement AS x)
  THROW 51000, N'Atlantis contient des placements en dépôt à terme : ce script ne les reprend pas encore.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.RaproPortefeuilleDcbr AS x)
  THROW 51000, N'Atlantis contient des rapprochements avec le dépositaire : ce script ne les reprend pas encore.', 1;

BEGIN TRANSACTION;

-- Troisième mode de gestion demandé par BEKO (réponse à Q-27). Aucun compte repris ne le porte.
INSERT referentiel.liste_valeur (
  code_domaine,
  code,
  libelle,
  ordre,
  actif,
  cree_par
)
SELECT N'MODE_GESTION',
       N'GESTION_SOUS_MANDAT',
       N'Gestion sous mandat',
       ISNULL(MAX(v.ordre), 0) + 1,
       1,
       N'reponse_beko_q27'
FROM   referentiel.liste_valeur AS v
WHERE  v.code_domaine = N'MODE_GESTION';

COMMIT TRANSACTION;

-- Comptes rendus -----------------------------------------------------------------------------------------
SELECT   v.code AS mode_gestion,
         v.libelle,
         v.actif,
         (SELECT COUNT(*)
          FROM   tenue.compte_titre AS ct
          WHERE  ct.mode_gestion = v.code) AS comptes,
         (SELECT COUNT(*)
          FROM   tenue.compte_titre AS ct
          WHERE  ct.mode_gestion = v.code
                 AND ct.id_gestionnaire IS NOT NULL) AS avec_gestionnaire,
         (SELECT COUNT(*)
          FROM   tenue.compte_titre AS ct
          WHERE  ct.mode_gestion = v.code
                 AND ct.compte_sensible = 1) AS comptes_sensibles,
         (SELECT COUNT(*)
          FROM   AtlantisBeko.dbo.Compte AS c
                 INNER JOIN
                 tenue.compte_titre AS ct
                 ON ct.legacy_id_atlantis = c.IdCompte
          WHERE  ct.mode_gestion = v.code
                 AND ISNULL(c.TauxGestionSousMandat, 0) <> 0) AS avec_taux_gestion_sous_mandat
FROM     referentiel.liste_valeur AS v
WHERE    v.code_domaine = N'MODE_GESTION'
ORDER BY v.ordre;

SELECT N'gestion.mandat (aucun mandat repris d''Atlantis)' AS objet,
       COUNT(*) AS lignes
FROM   gestion.mandat;

SELECT   SCHEMA_NAME(t.schema_id) + N'.' + t.name AS table_beko,
         SUM(p.rows) AS lignes
FROM     sys.tables AS t
         INNER JOIN
         sys.partitions AS p
         ON p.object_id = t.object_id
            AND p.index_id IN (0, 1)
WHERE    SCHEMA_NAME(t.schema_id) IN (N'gestion', N'extranet')
         OR (SCHEMA_NAME(t.schema_id) = N'tenue'
             AND t.name LIKE N'releve_externe%')
         OR (SCHEMA_NAME(t.schema_id) = N'marche'
             AND t.name LIKE N'placement_dat%')
         OR (SCHEMA_NAME(t.schema_id) = N'echange'
             AND t.name = N'message_sortant')
GROUP BY t.schema_id, t.name
ORDER BY 1;