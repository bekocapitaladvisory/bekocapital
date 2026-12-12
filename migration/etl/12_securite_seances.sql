-- Reprise Atlantis → Beko, passe 1 : utilisateurs, profils, séances.
-- Lecture seule sur AtlantisBeko.
--
-- Mots de passe : les empreintes Atlantis ne sont PAS reprises. Chaque utilisateur définit un nouveau mot de
-- passe à sa première connexion (doit_changer_mot_de_passe = 1).
-- Heures : Atlantis enregistre l'heure locale (Afrique centrale, UTC+1). Beko enregistre l'heure UTC.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

-- Utilisateurs --------------------------------------------------------------------------------------
-- Tous les utilisateurs sont repris, y compris ceux supprimés dans Atlantis (inactifs) : ils restent les
-- auteurs d'opérations et de séances de l'historique.
INSERT securite.utilisateur (
  login,
  nom,
  prenom,
  email,
  telephone,
  adresse,
  fonction,
  doit_changer_mot_de_passe,
  compte_permanent,
  date_debut_validite,
  date_fin_validite,
  page_accueil,
  voir_comptes_sensibles,
  est_gestionnaire,
  est_commercial,
  actif,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT LTRIM(RTRIM(u.Login)),
       LEFT(LTRIM(RTRIM(u.Nom)), 128),
       NULLIF (LTRIM(RTRIM(u.Prenom)), ''),
       NULLIF (LTRIM(RTRIM(u.Email)), ''),
       LEFT(NULLIF (LTRIM(RTRIM(u.Telephone)), ''), 32),
       NULLIF (LTRIM(RTRIM(u.Adresse)), ''),
       LEFT(NULLIF (LTRIM(RTRIM(u.Fonction)), ''), 128),
       1,
       IIF (u.ComptePermanent = 'Oui', 1, 0),
       u.DateDebutValidite,
       u.DateFinValidite,
       NULLIF (LTRIM(RTRIM(u.CodePageAcceuil)), ''),
       ISNULL(u.VoirCompteSensible, 0),
       -- Atlantis ne renseigne pas EstGestionnaire : est gestionnaire l'utilisateur à qui un compte est confié.
       IIF (ISNULL(u.EstGestionnaire, 0) = 1
            OR EXISTS (SELECT 1
                       FROM   AtlantisBeko.dbo.Compte AS c
                       WHERE  c.IdGestionnaire = u.IdUtilisateur
                              AND u.IdUtilisateur <> 0), 1, 0),
       ISNULL(u.EstCommercial, 0),
       IIF (u.Actif = 'Oui'
            AND u.IsDeleted = 0, 1, 0),
       N'Utilisateur',
       u.IdUtilisateur,
       CAST (u.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Utilisateur AS u;

-- Profils : ceux supprimés dans Atlantis ne sont pas repris.
INSERT securite.profil (
  code,
  intitule,
  description,
  extranet,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(p.CodeProfil)),
       LTRIM(RTRIM(p.Intitule)),
       NULLIF (LTRIM(RTRIM(p.Description)), ''),
       ISNULL(p.IsExtranet, 0),
       p.IdProfil,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Profil AS p
WHERE  ISNULL(p.IsDeleted, 0) = 0;

-- Attributions de profil.
--   Fin indéterminée dans Atlantis                → pas de date de fin.
--   Date de fin antérieure à la date de début     → pas de date de fin. Atlantis porte ces dates incohérentes
--     sur des attributions qu'il applique : des utilisateurs dans ce cas saisissent encore des opérations en 2026.
--     Ces attributions sont listées par 90_controles.sql pour revue par BEKO.
--   Date de fin cohérente, même passée            → reprise telle quelle.
--   Doublon (même utilisateur, profil, date)      → une seule ligne.
-- Les droits attachés aux profils sont repris par 13_habilitations_parametres.sql.
WITH lien
AS   (SELECT up.IdUtilisateurProfil,
             up.IdUtilisateur,
             up.IdProfil,
             up.DateValiditeDebut,
             CASE WHEN ISNULL(up.DateFinIndeterminer, 0) = 1 THEN NULL WHEN up.DateValiditeFin < up.DateValiditeDebut THEN NULL ELSE up.DateValiditeFin END AS date_fin,
             ROW_NUMBER() OVER (PARTITION BY up.IdUtilisateur, up.IdProfil, up.DateValiditeDebut ORDER BY up.IdUtilisateurProfil) AS rn
      FROM   AtlantisBeko.dbo.UtilisateurProfil AS up
      WHERE  up.IsDeleted = 0
             AND ISNULL(up.Autorise, 1) = 1
             AND up.DateValiditeDebut IS NOT NULL)
INSERT securite.utilisateur_profil (
  id_utilisateur,
  id_profil,
  date_debut,
  date_fin,
  legacy_id_atlantis,
  cree_par
)
SELECT u.id,
       p.id,
       l.DateValiditeDebut,
       l.date_fin,
       l.IdUtilisateurProfil,
       N'reprise_atlantis'
FROM   lien AS l
       INNER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = l.IdUtilisateur
       INNER JOIN
       securite.profil AS p
       ON p.legacy_id_atlantis = l.IdProfil
WHERE  l.rn = 1;

-- Séances -------------------------------------------------------------------------------------------
INSERT tenue.seance (
  date_seance,
  statut,
  ouverte_le,
  ouverte_par,
  cloturee_le,
  cloturee_par,
  cours_saisis,
  droits_garde_calcules,
  mails_envoyes,
  est_seance_reprise,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT j.DateJournee,
       CASE j.EtatJournee WHEN 'Cloture' THEN N'CLOTUREE' WHEN 'Ouvert' THEN N'OUVERTE' END,
       CAST ((CAST (j.DateJournee AS DATETIME) + CAST (j.HeureOuverture AS DATETIME)) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       uo.id,
       CASE WHEN j.EtatJournee = 'Cloture'
                 AND j.DateFermeture IS NOT NULL THEN CAST ((CAST (j.DateFermeture AS DATETIME) + CAST (ISNULL(j.HeureFermeture, '00:00') AS DATETIME)) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)) END,
       CASE WHEN j.EtatJournee = 'Cloture' THEN uc.id END,
       ISNULL(j.CoursDuJourSaisi, 0),
       ISNULL(j.DroitDeGardeCalcule, 0),
       IIF (NULLIF (j.EtatEnvoiMails, '') IS NULL, 0, 1),
       0,
       j.IdJournee,
       CAST (j.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Journee AS j
       LEFT OUTER JOIN
       securite.utilisateur AS uo
       ON uo.legacy_table_atlantis = N'Utilisateur'
          AND uo.legacy_id_atlantis = j.CreatedBy
       LEFT OUTER JOIN
       securite.utilisateur AS uc
       ON uc.legacy_table_atlantis = N'Utilisateur'
          AND uc.legacy_id_atlantis = j.ClotureePar
WHERE  j.IsDeleted = 0;

-- Séance de reprise : reçoit les opérations Atlantis datées d'un jour sans séance et les régularisations.
-- Elle est datée de la veille de la première séance Atlantis : elle ne peut donc coïncider avec aucune séance
-- réelle. Les opérations qui lui sont rattachées gardent leur propre date d'opération.
INSERT tenue.seance (
  date_seance,
  statut,
  cloturee_le,
  est_seance_reprise,
  cree_par
)
SELECT DATEADD(DAY, -1, MIN(j.DateJournee)),
       N'CLOTUREE',
       SYSUTCDATETIME(),
       1,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Journee AS j
WHERE  j.IsDeleted = 0;

COMMIT TRANSACTION;

SELECT t.nom AS table_beko,
       t.lignes
FROM   (VALUES (N'securite.utilisateur', (SELECT COUNT(*)
                                          FROM   securite.utilisateur)), (N'securite.utilisateur (actifs)', (SELECT COUNT(*)
                                                                                                             FROM   securite.utilisateur
                                                                                                             WHERE  actif = 1)), (N'securite.profil', (SELECT COUNT(*)
                                                                                                                                                       FROM   securite.profil)), (N'securite.utilisateur_profil', (SELECT COUNT(*)
                                                                                                                                                                                                                   FROM   securite.utilisateur_profil)), (N'securite.utilisateur_profil (en cours)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                      FROM   securite.utilisateur_profil
                                                                                                                                                                                                                                                                                                      WHERE  date_fin IS NULL
                                                                                                                                                                                                                                                                                                             OR date_fin >= CAST (SYSUTCDATETIME() AS DATE))), (N'tenue.seance', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                  FROM   tenue.seance)), (N'tenue.seance (ouverte)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                      FROM   tenue.seance
                                                                                                                                                                                                                                                                                                                                                                                                                                      WHERE  statut = N'OUVERTE')), (N'tenue.seance (reprise)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 FROM   tenue.seance
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 WHERE  est_seance_reprise = 1))) AS t(nom, lignes);