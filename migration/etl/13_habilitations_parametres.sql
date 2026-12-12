-- Reprise Atlantis → Beko, passe 1 (suite) : habilitations, politique de sécurité, paramètres, personnel,
-- jours fériés, alertes, types de document, allocation des profils d'investissement.
-- Lecture seule sur AtlantisBeko.
--
-- Non repris ici, volontairement :
--   MailParametre             réglages du serveur Atlantis (SMTP, chemins, comptes de service et leurs mots de
--                             passe). La messagerie de Beko se configure au déploiement ; aucun secret n'est repris.
--   ParametreCommission*, ParametreFrais, taux d'AdminStructure : barème, en attente de la documentation des
--                             frais (décision D8).
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @debut AS DATE = (SELECT MIN(date_seance)
                          FROM   tenue.seance
                          WHERE  est_seance_reprise = 0);

BEGIN TRANSACTION;

-- Fonctionnalités -----------------------------------------------------------------------------------
-- Ce sont les écrans et actions d'Atlantis. Elles sont reprises comme référence de « qui peut faire quoi
-- aujourd'hui » ; les fonctionnalités de l'application BEKO seront à rapprocher de cette liste.
-- Non reprises : les fonctionnalités désactivées dans Atlantis et le module Titrisation (décision D6).
-- Module : deuxième segment du code (SGI-CompteClient-… → CompteClient). Une racine est son propre parent
-- dans Atlantis : elle n'a pas de parent dans Beko.
INSERT securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  extranet,
  cree_par
)
SELECT f.Code,
       IIF (f.CodeParent = f.Code, NULL, NULLIF (f.CodeParent, '')),
       LEFT(LTRIM(RTRIM(f.Libelle)), 255),
       IIF (a.p1 = 0, f.Code, SUBSTRING(f.Code, a.p1 + 1, b.p2 - a.p1 - 1)),
       f.Ordre,
       IIF (ISNULL(f.IsExtranet, 0) = 1
            OR f.Code LIKE 'Extranet-%', 1, 0),
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Fonctionnalite AS f
       CROSS APPLY (SELECT CHARINDEX('-', f.Code) AS p1) AS a
       CROSS APPLY (SELECT CHARINDEX('-', f.Code + '-', a.p1 + 1) AS p2) AS b
WHERE  f.Activer = 'Oui'
       AND f.Code NOT LIKE 'SGI-Titrisation%';

-- Droits par profil : Atlantis porte des doublons (même profil, même fonctionnalité) et des droits sur des
-- fonctionnalités qui n'existent plus. Une ligne par couple ; les droits sans fonctionnalité sont écartés.
INSERT securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  legacy_id_atlantis,
  cree_par
)
SELECT   p.id,
         f.id,
         MAX(CAST (pf.Autorise AS INT)),
         MIN(pf.IdProfilFonctionnalite),
         N'reprise_atlantis'
FROM     AtlantisBeko.dbo.ProfilFonctionnalite AS pf
         INNER JOIN
         securite.profil AS p
         ON p.legacy_id_atlantis = pf.IdProfil
         INNER JOIN
         securite.fonctionnalite AS f
         ON f.code = pf.CodeFonctionnalite COLLATE DATABASE_DEFAULT
GROUP BY p.id, f.id;

-- Politique de mot de passe --------------------------------------------------------------------------
-- Les cinq stratégies d'Atlantis ; une seule est active. Atlantis dit seulement si un ancien mot de passe
-- peut être réutilisé : « Non » devient historique = 5 (les cinq derniers sont refusés), « Oui » reste vide.
-- Cinq : proposition retenue par BEKO le 23 novembre 2026 (Q-21) ; l'administrateur peut changer ce nombre.
-- La stratégie active d'Atlantis dit « Oui » : la proposition retenue s'applique à elle aussi, la nouvelle
-- application refuse les cinq derniers mots de passe dès l'ouverture.
INSERT securite.politique_mot_de_passe (
  libelle,
  longueur_min,
  complexite,
  duree_vie,
  tentatives_avant_verrouillage,
  historique,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(s.Libelle)),
       ISNULL(s.LongeurMinimum, 0),
       NULLIF (LTRIM(RTRIM(c.Code)), ''),
       s.DureeDeVie,
       s.NombreTentativeAvantVerrouillage,
       IIF (s.UtiliserAncienMotDePasse = 'Non'
            OR (s.Actif = 1
                AND s.IsDeleted = 0), 5, NULL),
       IIF (s.Actif = 1
            AND s.IsDeleted = 0, 1, 0),
       s.IdSysStrategieMotDePasse,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.SysStrategieMotDePasse AS s
       LEFT OUTER JOIN
       AtlantisBeko.dbo.SysComplexiteMotDePasse AS c
       ON c.IdSysComplexiteMotDePasse = s.IdSysComplexiteMotDePasse;

-- Plages d'adresses autorisées : reprises telles quelles (les plages supprimées ne le sont pas). Ce sont des
-- adresses du réseau local actuel : à confirmer avant mise en service.
INSERT securite.plage_adresse_autorisee (
  adresse_debut,
  adresse_fin,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(s.AdresseDebut)),
       LTRIM(RTRIM(s.AdresseFin)),
       ISNULL(s.Actif, 1),
       s.IdSysPlageAdresseAutorisee,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.SysPlageAdresseAutorisee AS s
WHERE  ISNULL(s.IsDeleted, 0) = 0
       AND NULLIF (LTRIM(RTRIM(s.AdresseDebut)), '') IS NOT NULL
       AND NULLIF (LTRIM(RTRIM(s.AdresseFin)), '') IS NOT NULL;

-- Personnel de la société ----------------------------------------------------------------------------
INSERT referentiel.personnel (
  nom,
  prenom,
  fonction,
  id_utilisateur,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT LEFT(LTRIM(RTRIM(s.Nom)), 128),
       LEFT(NULLIF (LTRIM(RTRIM(s.Prenom)), ''), 128),
       LEFT(NULLIF (LTRIM(RTRIM(s.Fonction)), ''), 128),
       u.id,
       s.IdAdminStructurePersonnel,
       CAST (s.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.AdminStructurePersonnel AS s
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = NULLIF (s.IdUtilisateur, 0)
WHERE  s.IsDeleted = 0;

-- Paramètres -----------------------------------------------------------------------------------------
-- Les paramètres d'Atlantis sont repris sous leur code, à titre de référence des règles en vigueur
-- (contrôle du solde avant achat, délai de compte dormant, validation à quatre yeux…). Les paramètres de
-- l'application BEKO seront définis à partir de cette liste. Le type de valeur est déduit de la valeur.
INSERT referentiel.parametre (
  code,
  libelle,
  valeur,
  type_valeur,
  date_debut,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(p.Code)),
       NULLIF (LTRIM(RTRIM(p.Libelle)), ''),
       LTRIM(RTRIM(p.Valeur)),
       CASE WHEN UPPER(LTRIM(RTRIM(p.Valeur))) IN ('OUI', 'NON') THEN N'BOOLEEN' WHEN TRY_CAST (REPLACE(LTRIM(RTRIM(p.Valeur)), ',', '.') AS DECIMAL (18, 6)) IS NOT NULL THEN N'NOMBRE' ELSE N'TEXTE' END,
       COALESCE (CAST (p.DateCreation AS DATE), @debut),
       N'Parametre',
       p.IdParametre,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Parametre AS p
WHERE  ISNULL(p.IsDeleted, 0) = 0
       AND NULLIF (LTRIM(RTRIM(p.Code)), '') IS NOT NULL;

-- Contrôles de dossier incomplet : quatre réglages oui / non.
INSERT referentiel.parametre (
  code,
  libelle,
  valeur,
  type_valeur,
  date_debut,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT N'DOSSIER_INCOMPLET_' + LTRIM(RTRIM(d.Code)),
       N'Dossier incomplet : contrôle « ' + LTRIM(RTRIM(d.Libelle)) + N' »',
       UPPER(LTRIM(RTRIM(d.Actif))),
       N'BOOLEEN',
       COALESCE (CAST (d.DateCreation AS DATE), @debut),
       N'ParametreDossierIncomplet',
       d.IdParametreDossierIncomplet,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.ParametreDossierIncomplet AS d
WHERE  ISNULL(d.IsDeleted, 0) = 0;

-- Réglages portés par la fiche de la société (une ligne par colonne). Les taux de cette fiche relèvent du barème.
INSERT referentiel.parametre (
  code,
  libelle,
  valeur,
  type_valeur,
  date_debut,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT v.code,
       v.libelle,
       v.valeur,
       v.type_valeur,
       @debut,
       N'AdminStructure',
       s.IdStructure,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.AdminStructure AS s
       CROSS APPLY (VALUES (N'STRUCTURE_T', N'Fiche société Atlantis : T (nombre de jours)', CAST (s.T AS NVARCHAR (50)), N'NOMBRE'), (N'STRUCTURE_PERIODE_MAX', N'Fiche société Atlantis : période maximale (jours)', CAST (s.PeriodeMax AS NVARCHAR (50)), N'NOMBRE'), (N'STRUCTURE_HEURE_DE_CLOTURE', N'Fiche société Atlantis : heure de clôture de la séance', CAST (s.HeureDeCloture AS NVARCHAR (50)), N'TEXTE'), (N'STRUCTURE_CLOTURE_AUTOMATIQUE', N'Fiche société Atlantis : clôture automatique de la séance', IIF (s.ClotureAutomatique = 1, N'OUI', N'NON'), N'BOOLEEN'), (N'STRUCTURE_OUVERTURE_AUTOMATIQUE', N'Fiche société Atlantis : ouverture automatique de la séance', IIF (s.OuvertureAutomatique = 1, N'OUI', N'NON'), N'BOOLEEN')) AS v(code, libelle, valeur, type_valeur)
WHERE  v.valeur IS NOT NULL;

-- Alertes --------------------------------------------------------------------------------------------
-- Le libellé du type est dans la liste TYPE_ALERTE (10_listes.sql). Atlantis ne porte aucun seuil.
INSERT referentiel.configuration_alerte (
  type_alerte,
  type_valeur,
  alerte_client,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT v.code,
       NULLIF (LTRIM(RTRIM(a.TypeValeur)), ''),
       IIF (a.AlerteClient = 'Oui', 1, 0),
       IIF (a.Actif = 'Oui', 1, 0),
       a.IdTypeAlerte,
       N'reprise_atlantis'
FROM   AtlantisBeko.par.TypeAlerte AS a
       INNER JOIN
       referentiel.liste_valeur AS v
       ON v.legacy_table_atlantis = N'par.TypeAlerte'
          AND v.legacy_id_atlantis = a.IdTypeAlerte;

-- Jours fériés ---------------------------------------------------------------------------------------
-- Atlantis a une seule liste, celle de la société : elle devient le calendrier « SOCIETE ».
INSERT referentiel.calendrier (
  code,
  libelle,
  id_pays,
  cree_par
)
SELECT N'SOCIETE',
       N'Jours fériés de la société de bourse (repris d''Atlantis)',
       p.id,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.AdminStructure AS s
       LEFT OUTER JOIN
       referentiel.pays AS p
       ON p.legacy_table_atlantis = N'par.Pays'
          AND p.legacy_id_atlantis = s.IdPays;

INSERT referentiel.jour_ferie (
  id_calendrier,
  date_ferie,
  libelle,
  legacy_id_atlantis,
  cree_par
)
SELECT   c.id,
         j.Date,
         MAX(NULLIF (LTRIM(RTRIM(j.Libelle)), '')),
         MIN(j.IdJourFerie),
         N'reprise_atlantis'
FROM     AtlantisBeko.dbo.JourFerie AS j
         CROSS JOIN referentiel.calendrier AS c
WHERE    c.code = N'SOCIETE'
         AND ISNULL(j.IsDeleted, 0) = 0
         AND ISNULL(j.Actif, 1) = 1
         AND j.Date IS NOT NULL
GROUP BY c.id, j.Date;

-- Types de document ----------------------------------------------------------------------------------
-- Deux listes Atlantis : les pièces du dossier (TypeDocument → DOC_<id>) et les justificatifs de la fiche
-- KYC (par.KycDocument → KYC_<id>, dont le code Atlantis « R1 (NOSC) » est porté par deux lignes : il est
-- gardé en tête du libellé). « PER » dans Atlantis vaut pour les deux types de personne : type vide dans Beko.
INSERT referentiel.type_document (
  code,
  libelle,
  type_personne,
  procuration,
  actif,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT N'DOC_' + CAST (d.IdTypeDocument AS NVARCHAR (20)),
       LTRIM(RTRIM(d.Libelle)),
       CASE d.TypeDePersonne WHEN 'PP' THEN N'PP' WHEN 'PM' THEN N'PM' END,
       0,
       IIF (ISNULL(d.Actif, 1) = 1
            AND ISNULL(d.IsDeleted, 0) = 0, 1, 0),
       N'TypeDocument',
       d.IdTypeDocument,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.TypeDocument AS d;

INSERT referentiel.type_document (
  code,
  libelle,
  type_personne,
  procuration,
  actif,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT N'KYC_' + CAST (k.IdKycDocument AS NVARCHAR (20)),
       LEFT(IIF (NULLIF (LTRIM(RTRIM(k.Code)), '') IS NULL, N'', LTRIM(RTRIM(k.Code)) + N' — ') + LTRIM(RTRIM(k.Libelle)), 255),
       CASE k.TypePersonne WHEN 'PP' THEN N'PP' WHEN 'PM' THEN N'PM' END,
       IIF (k.Procuration = 'Oui', 1, 0),
       IIF (k.IsDeleted = 0, 1, 0),
       N'par.KycDocument',
       k.IdKycDocument,
       N'reprise_atlantis'
FROM   AtlantisBeko.par.KycDocument AS k;

INSERT referentiel.type_document_exigence (
  id_type_document,
  type_personne,
  obligatoire,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT t.id,
       CASE e.TypePersonne WHEN 'PP' THEN N'PP' WHEN 'PM' THEN N'PM' END,
       IIF (e.Obligatoire = 'Oui', 1, 0),
       N'TypePersonneDocument',
       e.IdTypePersonneDocument,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.TypePersonneDocument AS e
       INNER JOIN
       referentiel.type_document AS t
       ON t.legacy_table_atlantis = N'TypeDocument'
          AND t.legacy_id_atlantis = e.IdTypeDocument
WHERE  ISNULL(e.IsDeleted, 0) = 0
       AND ISNULL(e.Actif, 1) = 1;

-- Allocation cible par profil d'investissement -------------------------------------------------------
-- Seules les lignes dont le profil et le type de titre existent sont reprises (le contrôle 90 compte les autres).
INSERT referentiel.profil_investissement_allocation (
  profil_investissement,
  type_titre,
  valeur,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT pr.code,
       tt.code,
       ISNULL(a.Valeur, 0),
       N'par.ProfilDinvestissementParametre',
       a.IdProfilDinvestissementParametre,
       N'reprise_atlantis'
FROM   AtlantisBeko.par.ProfilDinvestissementParametre AS a
       INNER JOIN
       referentiel.liste_valeur AS pr
       ON pr.legacy_table_atlantis = N'par.ProfilDinvestissement'
          AND pr.legacy_id_atlantis = a.IdProfilDinvestissement
       INNER JOIN
       referentiel.liste_valeur AS tt
       ON tt.legacy_table_atlantis = N'dbo.TypeTitre'
          AND tt.legacy_id_atlantis = a.IdTypeTitre
WHERE  a.IsDeleted = 0;

COMMIT TRANSACTION;

SELECT t.nom AS table_beko,
       t.lignes
FROM   (VALUES (N'securite.fonctionnalite', (SELECT COUNT(*)
                                             FROM   securite.fonctionnalite)), (N'securite.profil_fonctionnalite', (SELECT COUNT(*)
                                                                                                                    FROM   securite.profil_fonctionnalite)), (N'securite.profil (avec au moins un droit)', (SELECT COUNT(DISTINCT id_profil)
                                                                                                                                                                                                            FROM   securite.profil_fonctionnalite)), (N'securite.politique_mot_de_passe', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                           FROM   securite.politique_mot_de_passe)), (N'securite.politique_mot_de_passe (active)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                    FROM   securite.politique_mot_de_passe
                                                                                                                                                                                                                                                                                                                                                                                    WHERE  actif = 1)), (N'securite.plage_adresse_autorisee', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                               FROM   securite.plage_adresse_autorisee)), (N'referentiel.personnel', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      FROM   referentiel.personnel)), (N'referentiel.parametre', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  FROM   referentiel.parametre)), (N'referentiel.configuration_alerte', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   referentiel.configuration_alerte)), (N'referentiel.calendrier', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 FROM   referentiel.calendrier)), (N'referentiel.jour_ferie', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               FROM   referentiel.jour_ferie)), (N'referentiel.type_document', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                FROM   referentiel.type_document)), (N'referentiel.type_document_exigence', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   referentiel.type_document_exigence)), (N'referentiel.profil_investissement_allocation', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   referentiel.profil_investissement_allocation))) AS t(nom, lignes);