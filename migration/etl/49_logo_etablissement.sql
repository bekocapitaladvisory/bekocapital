-- Logo de la société de bourse, repris sur les éditions (EXF-265, EXD-018).
-- Lecture seule sur AtlantisBeko : AdminStructure.Logo porte une image JPEG en « data URL » base64, décodée ici en
-- binaire. Ne remplace pas un logo déjà chargé dans Beko : BEKO peut l'avoir changé depuis.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @auteur AS NVARCHAR (128) = N'logo_etablissement_20261130';

DECLARE @base64 AS VARCHAR (MAX) = (SELECT SUBSTRING(s.Logo, CHARINDEX(',', s.Logo) + 1, LEN(s.Logo))
                                    FROM   AtlantisBeko.dbo.AdminStructure AS s
                                           INNER JOIN
                                           referentiel.etablissement AS e
                                           ON e.legacy_id_atlantis = s.IdStructure
                                    WHERE  s.Logo LIKE 'data:image/%;base64,%');

DECLARE @logo AS VARBINARY (MAX) = CAST (N'' AS XML).value('xs:base64Binary(sql:variable("@base64"))', 'VARBINARY(MAX)');

UPDATE referentiel.etablissement
SET    logo        = @logo,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = @auteur
WHERE  logo IS NULL
       AND @logo IS NOT NULL;

SELECT raison_sociale,
       DATALENGTH(logo) AS logo_octets,
       CASE WHEN SUBSTRING(logo, 1, 3) = 0xFFD8FF THEN N'JPEG' ELSE N'?' END AS format
FROM   referentiel.etablissement;