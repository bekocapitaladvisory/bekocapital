-- Reprise Atlantis → Beko : grille de frais de BEKO. Ne lit pas Atlantis.
--
-- Sources : la grille remise par BEKO les 19 et 20 novembre 2026 (docs/ELEMENTS DE REPONSES AUX QUESTIONS
-- URGENTES BLOQUANTE-1.docx) et ses décisions du 23 novembre 2026 (Q-11 à Q-13 de docs/QUESTIONS_OUVERTES_BEKO.md) :
--   - la grille prend effet le jour d'ouverture de la nouvelle application ;
--   - la TVA s'applique à toute opération qui porte une commission, sur le montant de cette commission.
--
-- Jour d'ouverture : le lendemain de la dernière journée d'Atlantis reprise. Il suit donc la sauvegarde :
-- rejouer la reprise sur une sauvegarde plus récente le déplace d'autant. Les opérations passées gardent les
-- frais qu'Atlantis a comptabilisés ; aucune n'est recalculée.
--
-- Le barème d'Atlantis (ParametreCommission, ParametreCommissionGroupe, ParametreFrais) n'est pas repris :
-- ses trois sources se contredisent, et la grille de BEKO le remplace (décision D8).
--
-- Lecture du barème (RGM-080) : la ligne du compte prime sur celle du groupe, qui prime sur la ligne standard.
--   Standard                  : la grille.
--   Clients non dépositaires  : courtage et TVA seulement → les autres frais sont à zéro pour ce groupe.
--   Personnel de la SDB       : aucun frais, hors IRCM → tous les frais sont à zéro pour ce groupe.
-- Taux en pourcentage (0,10 = 0,10 %), comme dans Atlantis. Tranche : montant_min inclus, montant_max exclu ;
-- montant_max vide = pas de plafond.
--
-- Ce que la grille ne dit pas, et qui n'est donc pas chargé :
--   - les minimums et forfaits d'Atlantis (minimum de courtage et de droits de garde, tenue de compte,
--     transfert de titres, forfaits de nantissement) : la grille ne les cite pas, ils ne s'appliquent pas ;
--   - la conservation de titres dématérialisés (0,5 % du capital social) : elle se facture à un émetteur,
--     non à un compte titres (Q-35) ;
--   - l'IRCM sur les intérêts : la grille ne l'assoit que sur les dividendes ;
--   - les taux propres à certains comptes (Q-12) : un compte suit le barème de son groupe.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @auteur AS NVARCHAR (128) = N'grille_beko_20261120';

DECLARE @ouverture AS DATE = (SELECT DATEADD(DAY, 1, MAX(date_seance))
                              FROM   tenue.seance
                              WHERE  est_seance_reprise = 0);

IF @ouverture IS NULL
  THROW 51000, N'43_bareme_beko : aucune séance reprise, le jour d''ouverture ne peut pas être fixé.', 1;

IF EXISTS (SELECT 1
           FROM   referentiel.bareme_frais)
   OR EXISTS (SELECT 1
              FROM   referentiel.taux_fiscal)
  THROW 51000, N'43_bareme_beko : le barème ou les taux fiscaux sont déjà chargés. Repartir d''une base neuve.', 1;

-- La grille. groupe vide = ligne standard. Les lignes de groupe ne portent que les exceptions à la grille.
CREATE TABLE #grille (
  groupe          NVARCHAR (16)   NOT NULL,
  type_commission NVARCHAR (64)   NOT NULL,
  montant_min     DECIMAL (18, 4) NULL,
  montant_max     DECIMAL (18, 4) NULL,
  taux            DECIMAL (12, 6) NULL,
  frais           DECIMAL (18, 4) NULL,
  periodicite     NVARCHAR (32)   NOT NULL
);

INSERT  #grille (
  groupe,
  type_commission,
  montant_min,
  montant_max,
  taux,
  frais,
  periodicite
)
VALUES          -- Courtage, sur le montant de la souscription ou de la transaction.
                (N'', N'COM_COURTAGE_OAT', NULL, NULL, 0.10, NULL, N'A_L_EXECUTION'),
                (N'', N'COM_COURTAGE_BTA', NULL, NULL, 0.10, NULL, N'A_L_EXECUTION'),
                (N'', N'COM_COURTAGE_ACTION', NULL, NULL, 0.50, NULL, N'A_L_EXECUTION'),
                (N'', N'COM_COURTAGE_OBLIGATION', NULL, NULL, 0.50, NULL, N'A_L_EXECUTION'),
                (N'', N'COM_BRVM_OBLIGATION', NULL, NULL, 0.30, NULL, N'A_L_EXECUTION'),
                -- Commissions assises sur le portefeuille, une fois par an.
                (N'', N'COM_CONSERVATION', NULL, NULL, 0.10, NULL, N'ANNUELLE'), -- droits de garde (SDB), valeur du portefeuille géré
                (N'', N'COM_VALORISATION', NULL, NULL, 0.10, NULL, N'ANNUELLE'), -- conservation due au dépositaire central (DCU), capitalisation
                (N'', N'COM_GSM', NULL, NULL, 0.20, NULL, N'ANNUELLE'), -- gestion sous mandat, valeur du portefeuille
                -- Nantissement, par palier de valeur du portefeuille, part du dépositaire central incluse.
                (N'', N'COM_NANTISSEMENT_SGI', 0, 1000000000, 0.20, NULL, N'A_L_EXECUTION'),
                (N'', N'COM_NANTISSEMENT_SGI', 1000000000, 10000000000, 0.15, NULL, N'A_L_EXECUTION'),
                (N'', N'COM_NANTISSEMENT_SGI', 10000000000, 20000000000, 0.10, NULL, N'A_L_EXECUTION'),
                (N'', N'COM_NANTISSEMENT_SGI', 20000000000, NULL, 0.05, NULL, N'A_L_EXECUTION'),
                -- Clôture de compte : forfait.
                (N'', N'COM_CLOTURE_COMPTE', NULL, NULL, NULL, 10000, N'A_L_EXECUTION'),
                -- Clients non dépositaires : courtage et TVA seulement.
                (N'CND', N'COM_CONSERVATION', NULL, NULL, 0, NULL, N'ANNUELLE'),
                (N'CND', N'COM_VALORISATION', NULL, NULL, 0, NULL, N'ANNUELLE'),
                (N'CND', N'COM_GSM', NULL, NULL, 0, NULL, N'ANNUELLE'),
                (N'CND', N'COM_NANTISSEMENT_SGI', NULL, NULL, 0, NULL, N'A_L_EXECUTION'),
                (N'CND', N'COM_CLOTURE_COMPTE', NULL, NULL, NULL, 0, N'A_L_EXECUTION'),
                -- Personnel de la SDB : aucun frais.
                (N'PS', N'COM_COURTAGE_OAT', NULL, NULL, 0, NULL, N'A_L_EXECUTION'),
                (N'PS', N'COM_COURTAGE_BTA', NULL, NULL, 0, NULL, N'A_L_EXECUTION'),
                (N'PS', N'COM_COURTAGE_ACTION', NULL, NULL, 0, NULL, N'A_L_EXECUTION'),
                (N'PS', N'COM_COURTAGE_OBLIGATION', NULL, NULL, 0, NULL, N'A_L_EXECUTION'),
                (N'PS', N'COM_BRVM_OBLIGATION', NULL, NULL, 0, NULL, N'A_L_EXECUTION'),
                (N'PS', N'COM_CONSERVATION', NULL, NULL, 0, NULL, N'ANNUELLE'),
                (N'PS', N'COM_VALORISATION', NULL, NULL, 0, NULL, N'ANNUELLE'),
                (N'PS', N'COM_GSM', NULL, NULL, 0, NULL, N'ANNUELLE'),
                (N'PS', N'COM_NANTISSEMENT_SGI', NULL, NULL, 0, NULL, N'A_L_EXECUTION'),
                (N'PS', N'COM_CLOTURE_COMPTE', NULL, NULL, NULL, 0, N'A_L_EXECUTION');

DECLARE @inconnu AS NVARCHAR (400) = (SELECT STRING_AGG(x.code, N', ')
                                      FROM   (SELECT DISTINCT g.type_commission AS code
                                              FROM   #grille AS g
                                              WHERE  NOT EXISTS (SELECT 1
                                                                 FROM   referentiel.type_commission AS tc
                                                                 WHERE  tc.code = g.type_commission
                                                                        AND tc.actif = 1)
                                              UNION
                                              SELECT DISTINCT N'groupe ' + g.groupe
                                              FROM   #grille AS g
                                              WHERE  g.groupe <> N''
                                                     AND NOT EXISTS (SELECT 1
                                                                     FROM   referentiel.groupe_client AS gc
                                                                     WHERE  gc.code = g.groupe)
                                              UNION
                                              SELECT N'type d''opération PDV'
                                              WHERE  NOT EXISTS (SELECT 1
                                                                 FROM   referentiel.type_operation
                                                                 WHERE  code = N'PDV')) AS x);

IF @inconnu IS NOT NULL
  BEGIN
    DECLARE @message AS NVARCHAR (600) = N'43_bareme_beko : référence absente de la base : ' + @inconnu + N'.';
    THROW 51000, @message, 1;
  END

BEGIN TRANSACTION;

INSERT referentiel.bareme_frais (
  niveau,
  id_groupe_client,
  id_type_commission,
  montant_min,
  montant_max,
  taux,
  frais,
  periodicite,
  date_debut,
  statut,
  cree_par
)
SELECT IIF (g.groupe = N'', N'STANDARD', N'GROUPE'),
       gc.id,
       tc.id,
       g.montant_min,
       g.montant_max,
       g.taux,
       g.frais,
       g.periodicite,
       @ouverture,
       N'ACTIF',
       @auteur
FROM   #grille AS g
       INNER JOIN
       referentiel.type_commission AS tc
       ON tc.code = g.type_commission
       LEFT OUTER JOIN
       referentiel.groupe_client AS gc
       ON gc.code = g.groupe;

-- TVA : sur la commission de toute opération qui en porte une (aucun type d'opération = tous).
-- IRCM : sur les dividendes, retenu par la SDB et reversé au fisc.
INSERT referentiel.taux_fiscal (
  code_taxe,
  id_type_operation,
  taux,
  date_debut,
  cree_par
)
SELECT N'TVA',
       NULL,
       19.25,
       @ouverture,
       @auteur
UNION ALL
SELECT N'IRCM',
       ty.id,
       10,
       @ouverture,
       @auteur
FROM   referentiel.type_operation AS ty
WHERE  ty.code = N'PDV';

COMMIT TRANSACTION;

PRINT N'## Grille de frais de BEKO';

SELECT @ouverture AS date_d_effet,
       (SELECT COUNT(*)
        FROM   referentiel.bareme_frais
        WHERE  niveau = N'STANDARD') AS lignes_standard,
       (SELECT COUNT(*)
        FROM   referentiel.bareme_frais
        WHERE  niveau = N'GROUPE') AS lignes_de_groupe,
       (SELECT COUNT(*)
        FROM   referentiel.taux_fiscal) AS taux_fiscaux;

SELECT   ISNULL(gc.libelle, N'Standard (tous les groupes)') AS groupe,
         tc.code AS type_commission,
         b.montant_min,
         b.montant_max,
         b.taux,
         b.frais,
         b.periodicite
FROM     referentiel.bareme_frais AS b
         INNER JOIN
         referentiel.type_commission AS tc
         ON tc.id = b.id_type_commission
         LEFT OUTER JOIN
         referentiel.groupe_client AS gc
         ON gc.id = b.id_groupe_client
ORDER BY b.id_groupe_client, tc.id, b.montant_min;

SELECT f.code_taxe,
       COALESCE (ty.code, N'toute opération portant une commission') AS s_applique_a,
       f.taux,
       f.date_debut
FROM   referentiel.taux_fiscal AS f
       LEFT OUTER JOIN
       referentiel.type_operation AS ty
       ON ty.id = f.id_type_operation;