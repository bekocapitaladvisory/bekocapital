-- Reprise Atlantis → Beko, lot 4 : résumés de séance, bibliothèque d'états et modèles de courriel.
-- Lecture seule sur AtlantisBeko.
--
--   Atlantis                 Beko
--   JourneeResume            tenue.seance_resume (un par journée) et tenue.seance_resume_ligne (une par ligne du résumé)
--   JourneeResumeParametre   liste RESUME_SEANCE_LIGNE (10_listes.sql) ; la rubrique devient la liste RESUME_SEANCE_RUBRIQUE
--   MailRapport              reporting.etat (états envoyables) et reporting.mail_modele (objet et message)
--   MailRapportParametre     reporting.etat_parametre
--
-- Résumé de séance : JourneeResume porte une ligne par journée et par paramètre ; l'état, le valideur et la date
-- de validation sont répétés sur les lignes d'une même journée. Validé → VALIDE, En Attente → GENERE.
--   nombre = Valeur01 ; montant = Valeur02 ; nombre_clients = Valeur03 (texte numérique dans Atlantis).
-- Un résumé d'Atlantis sans journée (essai antérieur à la première journée) n'est pas repris : il n'a pas de séance.
--
-- États : MailRapport mêle des états envoyables et des messages sans état joint (accès à l'extranet, anniversaire,
-- diffusion libre). Les premiers deviennent des états ; les seconds des modèles de courriel sans état ; la
-- diffusion libre, qui n'a ni objet ni message, est un type d'envoi (reporting.mail.type_envoi) et non un modèle.
-- Le domaine d'un état (EXF-260) n'existe pas dans Atlantis : il est proposé ici. BEKO a retenu ce classement le
-- 23 novembre 2026 (Q-26) ; l'avis de souscription, qu'aucun des douze panneaux ne couvre, est rangé avec les avis d'opéré.
-- Codes : le nom Atlantis (PortefeuilleTitreReleve) découpé aux majuscules (PORTEFEUILLE_TITRE_RELEVE) ;
-- le nom d'origine reste dans reporting.etat.modele, qui désigne le gabarit d'édition.
--
-- Non repris : Rapport (trois avis déjà présents dans MailRapport) ; MailToSend et MailBox (essai d'envoi de
-- mai 2024, aucun courriel parti : les reprendre laisserait des envois en attente dans la boîte d'envoi) ;
-- MailParametre (mots de passe de comptes de service).
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @n AS INT, @attendu AS INT, @i AS INT;

-- Lignes Atlantis --------------------------------------------------------------------------------------
-- Une journée de résumé : état, valideur et date de validation communs à ses lignes.
SELECT   r.DateJournee,
         se.id AS id_seance,
         COUNT(*) AS lignes,
         MIN(r.Etat) AS etat,
         MIN(r.DateCreation) AS date_creation,
         MIN(r.CreatedBy) AS cree_par,
         MIN(r.ValiderPar) AS valider_par,
         MIN(r.DateValidation) AS date_validation
INTO     #resume
FROM     AtlantisBeko.dbo.JourneeResume AS r
         LEFT OUTER JOIN
         tenue.seance AS se
         ON se.date_seance = r.DateJournee
            AND se.est_seance_reprise = 0
GROUP BY r.DateJournee, se.id;

-- Rubriques du résumé : code découpé aux majuscules, libellé écrit ici (Atlantis n'en a pas).
SELECT   p.TypeParametre,
         CAST (p.TypeParametre AS NVARCHAR (64)) AS code,
         MIN(p.IdJourneeResumeParametre) AS premier
INTO     #rubrique
FROM     AtlantisBeko.dbo.JourneeResumeParametre AS p
GROUP BY p.TypeParametre;

-- États et modèles : code découpé aux majuscules.
SELECT r.IdMailRapport,
       CAST (r.CodeRapport AS NVARCHAR (100)) AS code,
       CAST (CASE WHEN r.CodeRapport IN ('MailDiffusion', 'MailExtranetInfos', 'MailExtranetCodeAcces', 'AnniversaireClient') THEN 0 ELSE 1 END AS BIT) AS est_etat
INTO   #rapport
FROM   AtlantisBeko.dbo.MailRapport AS r;

SET @i = 100;

WHILE @i > 1
  BEGIN
    UPDATE #rubrique
    SET    code = STUFF(code, @i, 0, N'_')
    WHERE  @i <= LEN(code)
           AND SUBSTRING(code, @i, 1) COLLATE Latin1_General_BIN2 LIKE N'[A-Z]'
           AND SUBSTRING(code, @i - 1, 1) COLLATE Latin1_General_BIN2 LIKE N'[a-z]';
    UPDATE #rapport
    SET    code = STUFF(code, @i, 0, N'_')
    WHERE  @i <= LEN(code)
           AND SUBSTRING(code, @i, 1) COLLATE Latin1_General_BIN2 LIKE N'[A-Z]'
           AND SUBSTRING(code, @i - 1, 1) COLLATE Latin1_General_BIN2 LIKE N'[a-z]';
    SET @i -= 1;
  END

UPDATE #rubrique
SET    code = UPPER(code);

UPDATE #rapport
SET    code = UPPER(code);

-- Domaine proposé pour chaque état (bibliothèque par domaine, EXF-260). Un état absent de cette table reste sans domaine.
CREATE TABLE #domaine (
  code_rapport VARCHAR (100) COLLATE DATABASE_DEFAULT NOT NULL PRIMARY KEY,
  domaine      NVARCHAR (64) NOT NULL
);

INSERT  #domaine (
  code_rapport,
  domaine
)
VALUES           ('AvisOuvertureCompte', N'CLIENTS'),
                 ('AvisDebitCredit', N'MOUVEMENTS'),
                 ('AvisMouvement', N'MOUVEMENTS'),
                 ('ReleveCompteEspeces', N'MOUVEMENTS'),
                 ('ReleveCompteEspecesSolde', N'MOUVEMENTS'),
                 ('AvisOperer', N'TRANSACTIONS'),
                 ('FcpAvisOperer', N'TRANSACTIONS'),
                 ('SouscriptionClient', N'TRANSACTIONS'),
                 ('AvisNantissement', N'NANTISSEMENTS'),
                 ('AvisTransfertTitre', N'TRANSFERTS'),
                 ('DividendeClient', N'EVENEMENTS_VALEURS'),
                 ('RemboursementEcheanceAvis', N'EVENEMENTS_VALEURS'),
                 ('DroitDeGardeFactureClient', N'FACTURATION'),
                 ('FraisDeGestionMandatFactureClient', N'FACTURATION'),
                 ('FraisTenueCompteFactureClient', N'FACTURATION'),
                 ('PortefeuilleTitreReleve', N'PORTEFEUILLE'),
                 ('PortefeuilleTitreReleveSansCMP', N'PORTEFEUILLE'),
                 ('PortefeuilleTitreSituation', N'PORTEFEUILLE'),
                 ('PortefeuilleTitreSituationSansCMP', N'PORTEFEUILLE');

-- Contrôles de départ ----------------------------------------------------------------------------------
IF EXISTS (SELECT   1
           FROM     AtlantisBeko.dbo.JourneeResume AS r
           GROUP BY r.DateJournee
           HAVING   COUNT(DISTINCT r.Etat) <> 1
                    OR COUNT(DISTINCT r.ValiderPar) > 1
                    OR COUNT(DISTINCT r.DateValidation) > 1
                    OR COUNT(DISTINCT r.CreatedBy) <> 1)
  THROW 51000, N'Un résumé de séance porte plusieurs états, plusieurs valideurs ou plusieurs auteurs.', 1;

IF EXISTS (SELECT 1
           FROM   #resume AS r
           WHERE  r.etat NOT IN (N'Validé', N'En Attente'))
  THROW 51000, N'Un résumé de séance porte un état que ce script ne sait pas traduire.', 1;

IF EXISTS (SELECT 1
           FROM   #resume AS r
           WHERE  (r.etat = N'Validé'
                   AND (r.date_validation IS NULL
                        OR r.valider_par IS NULL))
                  OR (r.etat = N'En Attente'
                      AND (r.date_validation IS NOT NULL
                           OR r.valider_par IS NOT NULL)))
  THROW 51000, N'Un résumé de séance validé n''a pas de validation, ou un résumé en attente en a une.', 1;

-- Atlantis ne garde aucune annulation de validation : un résumé dont la validation est annulée redevient « En Attente ».
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.JourneeResume AS r
           WHERE  r.AnnulerPar IS NOT NULL
                  OR r.DateAnnulation IS NOT NULL)
  THROW 51000, N'Un résumé de séance porte une annulation : ce script ne la reprend pas encore.', 1;

IF EXISTS (SELECT   1
           FROM     AtlantisBeko.dbo.JourneeResume AS r
           GROUP BY r.DateJournee, r.IdJourneeResumeParametre
           HAVING   COUNT(*) > 1)
  THROW 51000, N'Un résumé de séance porte deux fois la même ligne.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.JourneeResume AS r
           WHERE  r.Valeur01 < 0
                  OR (r.Valeur03 IS NOT NULL
                      AND (TRY_CAST (r.Valeur03 AS INT) IS NULL
                           OR TRY_CAST (r.Valeur03 AS INT) < 0)))
  THROW 51000, N'Une ligne de résumé de séance porte un nombre négatif ou un nombre de clients illisible.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.JourneeResume AS r
           WHERE  NOT EXISTS (SELECT 1
                              FROM   referentiel.liste_valeur AS lv
                              WHERE  lv.code_domaine = N'RESUME_SEANCE_LIGNE'
                                     AND lv.legacy_id_atlantis = r.IdJourneeResumeParametre))
  THROW 51000, N'Une ligne de résumé de séance désigne un paramètre absent de la liste RESUME_SEANCE_LIGNE.', 1;

IF EXISTS (SELECT 1
           FROM   #resume AS r
           WHERE  r.id_seance IS NOT NULL
                  AND (NOT EXISTS (SELECT 1
                                   FROM   securite.utilisateur AS u
                                   WHERE  u.legacy_table_atlantis = N'Utilisateur'
                                          AND u.legacy_id_atlantis = r.cree_par)
                       OR (r.valider_par IS NOT NULL
                           AND NOT EXISTS (SELECT 1
                                           FROM   securite.utilisateur AS u
                                           WHERE  u.legacy_table_atlantis = N'Utilisateur'
                                                  AND u.legacy_id_atlantis = r.valider_par))))
  THROW 51000, N'Un résumé de séance a été généré ou validé par un utilisateur absent de Beko.', 1;

IF EXISTS (SELECT   1
           FROM     #rapport AS r
           GROUP BY r.code
           HAVING   COUNT(*) > 1)
  THROW 51000, N'Deux états d''Atlantis reçoivent le même code.', 1;

IF EXISTS (SELECT 1
           FROM   #domaine AS d
           WHERE  NOT EXISTS (SELECT 1
                              FROM   AtlantisBeko.dbo.MailRapport AS r
                              WHERE  r.CodeRapport COLLATE DATABASE_DEFAULT = d.code_rapport))
  THROW 51000, N'Le classement des états par domaine cite un état absent d''Atlantis.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.MailRapportParametre AS p
           WHERE  ISNULL(p.TypeValeur, '') NOT IN ('date', 'number', 'text'))
  THROW 51000, N'Un paramètre d''état porte un type de valeur que ce script ne sait pas traduire.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.MailRapportParametre AS p
           WHERE  NOT EXISTS (SELECT 1
                              FROM   AtlantisBeko.dbo.MailRapport AS x
                              WHERE  x.IdMailRapport = p.IdMailRapport
                                     AND x.CodeRapport = p.CodeRapport))
  THROW 51000, N'Un paramètre d''état désigne un état absent, ou un état d''un autre code.', 1;

BEGIN TRANSACTION;

-- 1. Listes propres à la restitution ----------------------------------------------------------------------
-- Rubriques du résumé de séance, dans l'ordre du panneau d'Atlantis.
INSERT  referentiel.liste_domaine (
  code_domaine,
  libelle,
  legacy_table_atlantis
)
VALUES                            (N'RESUME_SEANCE_RUBRIQUE', N'Rubrique du résumé de séance', N'dbo.JourneeResumeParametre'),
                                  (N'DOMAINE_ETAT', N'Domaine de la bibliothèque d''états', NULL);

INSERT referentiel.liste_valeur (
  code_domaine,
  code,
  libelle,
  ordre,
  actif,
  cree_par
)
SELECT N'RESUME_SEANCE_RUBRIQUE',
       r.code,
       CASE r.TypeParametre WHEN 'Courtage' THEN N'Courtage' WHEN 'Ordre' THEN N'Ordres' WHEN 'Mouvement' THEN N'Mouvements' WHEN 'TransfertTitre' THEN N'Transferts de titres' WHEN 'Souscription' THEN N'Souscriptions' WHEN 'Dividende' THEN N'Dividendes' WHEN 'Remboursement' THEN N'Remboursements' WHEN 'Fractionnement' THEN N'Fractionnements' WHEN 'Attribution' THEN N'Attributions gratuites' WHEN 'Compte' THEN N'Comptes' WHEN 'Nantissement' THEN N'Nantissements' ELSE r.TypeParametre END,
       ROW_NUMBER() OVER (ORDER BY r.premier),
       1,
       N'reprise_atlantis'
FROM   #rubrique AS r;

-- Domaines de la bibliothèque d'états : les douze panneaux du cahier des charges (EXF-260).
INSERT  referentiel.liste_valeur (
  code_domaine,
  code,
  libelle,
  ordre,
  actif,
  cree_par
)
VALUES                           (N'DOMAINE_ETAT', N'CLIENTS', N'Clients', 1, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'MOUVEMENTS', N'Mouvements', 2, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'ORDRES', N'Ordres', 3, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'TRANSACTIONS', N'Transactions', 4, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'NANTISSEMENTS', N'Nantissements', 5, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'TRANSFERTS', N'Transferts', 6, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'EVENEMENTS_VALEURS', N'Événements sur valeurs', 7, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'FACTURATION', N'Facturation', 8, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'PORTEFEUILLE', N'Portefeuille', 9, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'ORDRE_VIREMENT', N'Ordre de virement', 10, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'ETATS_REGLEMENTAIRES', N'États réglementaires', 11, 1, N'reprise_atlantis'),
                                 (N'DOMAINE_ETAT', N'INSTRUMENTS_FINANCIERS', N'Instruments financiers', 12, 1, N'reprise_atlantis');

-- 2. Résumés de séance ------------------------------------------------------------------------------------
-- Créés générés : les lignes d'un résumé validé sont figées, la validation est posée après elles.
INSERT tenue.seance_resume (
  id_seance,
  statut,
  genere_le,
  genere_par,
  cree_le,
  cree_par
)
SELECT r.id_seance,
       N'GENERE',
       CAST (r.date_creation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       u.id,
       CAST (r.date_creation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       u.login
FROM   #resume AS r
       INNER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = r.cree_par
WHERE  r.id_seance IS NOT NULL;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   #resume
                WHERE  id_seance IS NOT NULL);

IF @n <> @attendu
  THROW 51000, N'Des résumés de séance n''ont pas été repris.', 1;

INSERT tenue.seance_resume_ligne (
  id_seance_resume,
  rubrique,
  code_ligne,
  libelle,
  ordre,
  nombre,
  montant,
  nombre_clients,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT sr.id,
       rb.code,
       lv.code,
       lv.libelle,
       lv.ordre,
       x.Valeur01,
       x.Valeur02,
       TRY_CAST (x.Valeur03 AS INT),
       x.IdJourneeResume,
       CAST (x.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       ISNULL(u.login, N'atlantis:' + CAST (x.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.JourneeResume AS x
       INNER JOIN
       #resume AS r
       ON r.DateJournee = x.DateJournee
          AND r.id_seance IS NOT NULL
       INNER JOIN
       tenue.seance_resume AS sr
       ON sr.id_seance = r.id_seance
       INNER JOIN
       AtlantisBeko.dbo.JourneeResumeParametre AS p
       ON p.IdJourneeResumeParametre = x.IdJourneeResumeParametre
       INNER JOIN
       #rubrique AS rb
       ON rb.TypeParametre = p.TypeParametre
       INNER JOIN
       referentiel.liste_valeur AS lv
       ON lv.code_domaine = N'RESUME_SEANCE_LIGNE'
          AND lv.legacy_id_atlantis = x.IdJourneeResumeParametre
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = x.CreatedBy;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT SUM(lignes)
                FROM   #resume
                WHERE  id_seance IS NOT NULL);

IF @n <> @attendu
  THROW 51000, N'Des lignes de résumé de séance n''ont pas été reprises.', 1;

-- Validation : Atlantis n'en garde que la date, posée ici à minuit, heure de Douala.
UPDATE sr
SET    statut     = N'VALIDE',
       valide_par = u.id,
       valide_le  = CAST (CAST (r.date_validation AS DATETIME) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3))
FROM   tenue.seance_resume AS sr
       INNER JOIN
       #resume AS r
       ON r.id_seance = sr.id_seance
       INNER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = r.valider_par
WHERE  r.etat = N'Validé';

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   #resume
                WHERE  id_seance IS NOT NULL
                       AND etat = N'Validé');

IF @n <> @attendu
  THROW 51000, N'Des résumés de séance validés n''ont pas reçu leur validation.', 1;

-- 3. Bibliothèque d'états ---------------------------------------------------------------------------------
INSERT reporting.etat (
  code,
  nom,
  domaine,
  modele,
  envoyable,
  reglementaire,
  ordre,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT r.code,
       ISNULL(NULLIF (LTRIM(RTRIM(x.Libelle)), ''), x.NomRapport),
       d.domaine,
       x.NomRapport,
       1,
       0,
       x.Ordre,
       ISNULL(x.Actif, 1),
       x.IdMailRapport,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.MailRapport AS x
       INNER JOIN
       #rapport AS r
       ON r.IdMailRapport = x.IdMailRapport
          AND r.est_etat = 1
       LEFT OUTER JOIN
       #domaine AS d
       ON d.code_rapport = x.CodeRapport COLLATE DATABASE_DEFAULT;

-- Paramètres : un paramètre saisi deux fois sur un même état n'est repris qu'une fois.
INSERT reporting.etat_parametre (
  id_etat,
  nom,
  libelle,
  type_valeur,
  ordre,
  legacy_id_atlantis,
  cree_par
)
SELECT e.id,
       p.NomParametre,
       NULLIF (LTRIM(RTRIM(p.LibelleParametre)), ''),
       CASE p.TypeValeur WHEN 'date' THEN N'DATE' WHEN 'number' THEN N'NOMBRE' ELSE N'TEXTE' END,
       p.Ordre,
       p.IdMailRapportParametre,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.MailRapportParametre AS p
       INNER JOIN
       reporting.etat AS e
       ON e.legacy_id_atlantis = p.IdMailRapport
WHERE  p.IdMailRapportParametre = (SELECT MIN(q.IdMailRapportParametre)
                                   FROM   AtlantisBeko.dbo.MailRapportParametre AS q
                                   WHERE  q.IdMailRapport = p.IdMailRapport
                                          AND q.NomParametre = p.NomParametre);

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   (SELECT DISTINCT p.IdMailRapport,
                                        p.NomParametre
                        FROM   AtlantisBeko.dbo.MailRapportParametre AS p
                               INNER JOIN
                               #rapport AS r
                               ON r.IdMailRapport = p.IdMailRapport
                                  AND r.est_etat = 1) AS x);

IF @n <> @attendu
  THROW 51000, N'Des paramètres d''état n''ont pas été repris.', 1;

-- 4. Modèles de courriel ----------------------------------------------------------------------------------
-- Un modèle sans objet ni message n'est pas repris : il n'y a rien à conserver.
INSERT reporting.mail_modele (
  code,
  libelle,
  id_etat,
  objet,
  message,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT r.code,
       ISNULL(NULLIF (LTRIM(RTRIM(x.Libelle)), ''), x.NomRapport),
       e.id,
       NULLIF (LTRIM(RTRIM(x.Objet)), ''),
       NULLIF (LTRIM(RTRIM(CAST (x.Message AS NVARCHAR (MAX)))), N''),
       ISNULL(x.Actif, 1),
       x.IdMailRapport,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.MailRapport AS x
       INNER JOIN
       #rapport AS r
       ON r.IdMailRapport = x.IdMailRapport
       LEFT OUTER JOIN
       reporting.etat AS e
       ON e.legacy_id_atlantis = x.IdMailRapport
WHERE  NULLIF (LTRIM(RTRIM(x.Objet)), '') IS NOT NULL
       OR NULLIF (LTRIM(RTRIM(CAST (x.Message AS NVARCHAR (MAX)))), N'') IS NOT NULL;

COMMIT TRANSACTION;

-- Comptes rendus -----------------------------------------------------------------------------------------
SELECT v.objet,
       v.atlantis,
       v.beko,
       CASE WHEN v.atlantis = v.beko THEN N'OK' ELSE N'ÉCART' END AS verdict
FROM   (VALUES (N'résumés de séance (journées ayant une séance)', (SELECT COUNT(*)
                                                                   FROM   #resume
                                                                   WHERE  id_seance IS NOT NULL), (SELECT COUNT(*)
                                                                                                   FROM   tenue.seance_resume)), (N'résumés validés', (SELECT COUNT(*)
                                                                                                                                                       FROM   #resume
                                                                                                                                                       WHERE  id_seance IS NOT NULL
                                                                                                                                                              AND etat = N'Validé'), (SELECT COUNT(*)
                                                                                                                                                                                      FROM   tenue.seance_resume
                                                                                                                                                                                      WHERE  statut = N'VALIDE')), (N'lignes de résumé', (SELECT SUM(lignes)
                                                                                                                                                                                                                                          FROM   #resume
                                                                                                                                                                                                                                          WHERE  id_seance IS NOT NULL), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                          FROM   tenue.seance_resume_ligne)), (N'états envoyables', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                     FROM   #rapport
                                                                                                                                                                                                                                                                                                                                     WHERE  est_etat = 1), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                            FROM   reporting.etat)), (N'modèles de courriel (objet ou message renseigné)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                            FROM   AtlantisBeko.dbo.MailRapport AS x
                                                                                                                                                                                                                                                                                                                                                                                                                                            WHERE  NULLIF (LTRIM(RTRIM(x.Objet)), '') IS NOT NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                   OR NULLIF (LTRIM(RTRIM(CAST (x.Message AS NVARCHAR (MAX)))), N'') IS NOT NULL), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    FROM   reporting.mail_modele))) AS v(objet, atlantis, beko);

SELECT N'résumés d''Atlantis sans journée, non repris' AS objet,
       COUNT(*) AS resumes,
       ISNULL(SUM(r.lignes), 0) AS lignes
FROM   #resume AS r
WHERE  r.id_seance IS NULL;

SELECT   sr.statut,
         COUNT(*) AS resumes,
         MIN(se.date_seance) AS premiere_seance,
         MAX(se.date_seance) AS derniere_seance
FROM     tenue.seance_resume AS sr
         INNER JOIN
         tenue.seance AS se
         ON se.id = sr.id_seance
GROUP BY sr.statut;

SELECT   N'séances sans résumé' AS objet,
         se.statut,
         COUNT(*) AS seances
FROM     tenue.seance AS se
WHERE    se.est_seance_reprise = 0
         AND NOT EXISTS (SELECT 1
                         FROM   tenue.seance_resume AS sr
                         WHERE  sr.id_seance = se.id)
GROUP BY se.statut;

SELECT   ISNULL(e.domaine, N'(sans domaine)') AS domaine,
         COUNT(*) AS etats,
         SUM(CAST (e.actif AS INT)) AS actifs,
         (SELECT COUNT(*)
          FROM   reporting.etat_parametre AS p
                 INNER JOIN
                 reporting.etat AS e2
                 ON e2.id = p.id_etat
          WHERE  ISNULL(e2.domaine, N'') = ISNULL(e.domaine, N'')) AS parametres
FROM     reporting.etat AS e
GROUP BY e.domaine
ORDER BY domaine;

SELECT N'modèles de courriel' AS objet,
       SUM(CASE WHEN m.id_etat IS NOT NULL THEN 1 ELSE 0 END) AS avec_etat,
       SUM(CASE WHEN m.id_etat IS NULL THEN 1 ELSE 0 END) AS sans_etat,
       SUM(CASE WHEN m.message IS NOT NULL THEN 1 ELSE 0 END) AS avec_message
FROM   reporting.mail_modele AS m;

SELECT   t.name AS table_beko,
         SUM(p.rows) AS lignes
FROM     sys.tables AS t
         INNER JOIN
         sys.partitions AS p
         ON p.object_id = t.object_id
            AND p.index_id IN (0, 1)
WHERE    SCHEMA_NAME(t.schema_id) = N'reporting'
         OR t.name LIKE N'seance_resume%'
GROUP BY t.name
ORDER BY t.name;