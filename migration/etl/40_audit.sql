-- Reprise Atlantis → Beko, passe 4 : journal d'audit.
-- Lecture seule sur AtlantisBeko.
--
-- Source : Trace (qui a fait quoi, quand). Tout le journal est repris, connexions comprises.
--   survenu_le    date et heure système d'Atlantis, converties en UTC
--   action        code d'opération Atlantis (LOGIN, AJOUTER, MODIFIER, VALIDER, ANNULER…)
--   entite        objet Atlantis concerné (MOUVEMENT, SEANCE, COURS, UTILISATEUR…)
--   id_entite     vide : l'identifiant d'Atlantis n'est pas un identifiant Beko ; il est gardé dans le détail
--   id_seance     séance du jour de travail Atlantis, quand elle existe
--   detail        libellé d'Atlantis (stocké en base64 dans Atlantis, décodé ici), suivi des références Atlantis
-- Les traces dont l'utilisateur est inconnu (identifiant 0 : tentatives de connexion, traitements) sont
-- reprises sans utilisateur.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

INSERT securite.evenement_audit (
  survenu_le,
  id_utilisateur,
  action,
  entite,
  id_seance,
  detail,
  legacy_id_atlantis
)
SELECT   CAST (t.DateSysteme AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         u.id,
         ISNULL(NULLIF (LTRIM(RTRIM(t.CodeOperation)), ''), N'NON_PRECISE'),
         NULLIF (LTRIM(RTRIM(t.Origine)), ''),
         s.id,
         ISNULL(CAST (d.texte AS NVARCHAR (MAX)), N'') + N' [Atlantis' + IIF (o.Code IS NULL, N'', N' ; type ' + o.Code) + IIF (ISNULL(t.IdOrigine, 0) = 0, N'', N' ; ' + ISNULL(NULLIF (LTRIM(RTRIM(t.Origine)), ''), N'objet') + N' n° ' + CAST (t.IdOrigine AS NVARCHAR (20))) + IIF (NULLIF (LTRIM(RTRIM(t.CodeFormulaire)), '') IS NULL, N'', N' ; écran ' + LTRIM(RTRIM(t.CodeFormulaire))) + IIF (u.id IS NULL
                                                                                                                                                                                                                                                                                                                                                                                                         AND t.IdUtilisateur <> 0, N' ; utilisateur n° ' + CAST (t.IdUtilisateur AS NVARCHAR (20)), N'') + N']',
         t.IdTrace
FROM     AtlantisBeko.dbo.Trace AS t
         CROSS APPLY (SELECT CAST (t.LibelleOperation AS VARCHAR (MAX)) AS b64) AS x
         CROSS APPLY (SELECT CAST (CAST (N'' AS XML).value('xs:base64Binary(sql:column("x.b64"))', 'VARBINARY(MAX)') AS VARCHAR (MAX)) AS texte) AS d
         LEFT OUTER JOIN
         AtlantisBeko.dbo.TypeOperation AS o
         ON o.IdTypeOperation = t.IdTypeOperation
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = NULLIF (t.IdUtilisateur, 0)
         LEFT OUTER JOIN
         tenue.seance AS s
         ON s.date_seance = t.DateOperation
            AND s.est_seance_reprise = 0
ORDER BY t.IdTrace;

COMMIT TRANSACTION;

SELECT t.nom AS table_beko,
       t.lignes
FROM   (VALUES (N'securite.evenement_audit', (SELECT COUNT(*)
                                              FROM   securite.evenement_audit)), (N'securite.evenement_audit (sans utilisateur)', (SELECT COUNT(*)
                                                                                                                                   FROM   securite.evenement_audit
                                                                                                                                   WHERE  id_utilisateur IS NULL)), (N'securite.evenement_audit (hors séance)', (SELECT COUNT(*)
                                                                                                                                                                                                                 FROM   securite.evenement_audit
                                                                                                                                                                                                                 WHERE  id_seance IS NULL)), (N'securite.evenement_audit (libellé non décodé)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                 FROM   securite.evenement_audit
                                                                                                                                                                                                                                                                                                 WHERE  detail LIKE N' [Atlantis%')), (N'Atlantis : Trace', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                             FROM   AtlantisBeko.dbo.Trace))) AS t(nom, lignes);

SELECT   TOP 12 action,
                entite,
                COUNT(*) AS lignes
FROM     securite.evenement_audit
GROUP BY action, entite
ORDER BY 3 DESC;