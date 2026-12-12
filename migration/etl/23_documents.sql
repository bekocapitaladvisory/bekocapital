-- Reprise Atlantis → Beko, passe 2 (suite) : photos et signatures des clients.
-- Lecture seule sur AtlantisBeko.
--
-- Atlantis garde la photo et la signature dans la base, en texte (« data:image/jpeg;base64,… »). Beko garde
-- le fichier hors de la base et n'enregistre que son chemin, sa taille et son empreinte SHA-256.
-- Ce script crée les lignes de referentiel.document ; les fichiers sont écrits par ./etl/export-documents.sh,
-- qui vérifie chaque fichier contre l'empreinte enregistrée ici.
--
-- Chemin : reprise/personne-<IdPersonne Atlantis>/<photo|signature>.<extension>, relatif à la racine du
-- dépôt de documents (à fixer au déploiement).
-- Non repris : DocumentDepose (32 lignes sur 11 comptes) désigne des documents d'une table Atlantis vide
-- (DocumentClient) : on ne sait plus de quel document il s'agit.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

CREATE TABLE #doc (
  id_personne_photo BIGINT          NOT NULL,
  id_personne       BIGINT          NOT NULL,
  nature            NVARCHAR (16)   NOT NULL,
  extension         NVARCHAR (8)    NOT NULL,
  contenu           VARBINARY (MAX) NOT NULL,
  cree_le           DATETIME        NULL,
  cree_par          BIGINT          NULL
);

-- Décodage base64 : la partie après « base64, ».
INSERT #doc (
  id_personne_photo,
  id_personne,
  nature,
  extension,
  contenu,
  cree_le,
  cree_par
)
SELECT p.IdPersonnePhoto,
       p.IdPersonne,
       x.nature,
       CASE WHEN x.texte LIKE 'data:image/jpeg;%' THEN N'jpg' WHEN x.texte LIKE 'data:image/png;%' THEN N'png' WHEN x.texte LIKE 'data:application/pdf;%' THEN N'pdf' ELSE N'bin' END,
       CAST (N'' AS XML).value('xs:base64Binary(sql:column("d.b64"))', 'VARBINARY(MAX)'),
       p.DateCreation,
       p.CreatedBy
FROM   AtlantisBeko.dbo.PersonnePhoto AS p
       CROSS APPLY (VALUES (N'photo', p.Photo), (N'signature', p.Signature)) AS x(nature, texte)
       CROSS APPLY (SELECT SUBSTRING(x.texte, CHARINDEX(';base64,', x.texte) + 8, LEN(x.texte)) AS b64) AS d
WHERE  x.texte LIKE 'data:%;base64,%';

BEGIN TRANSACTION;

INSERT referentiel.document (
  type_entite,
  id_entite,
  id_type_document,
  nom_fichier,
  chemin_fichier,
  taille,
  empreinte,
  date_document,
  date_reception,
  depose_par,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT N'TIERS',
       t.id,
       td.id,
       d.nature + N'.' + d.extension,
       N'reprise/personne-' + CAST (d.id_personne AS NVARCHAR (20)) + N'/' + d.nature + N'.' + d.extension,
       DATALENGTH(d.contenu),
       LOWER(CONVERT (NVARCHAR (64), HASHBYTES('SHA2_256', d.contenu), 2)),
       CAST (d.cree_le AS DATE),
       CAST (d.cree_le AS DATE),
       u.id,
       N'PersonnePhoto',
       d.id_personne_photo,
       COALESCE (CAST (d.cree_le AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)), SYSUTCDATETIME()),
       ISNULL(u.login, N'atlantis:' + CAST (d.cree_par AS NVARCHAR (20)))
FROM   #doc AS d
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = d.id_personne
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = d.cree_par
       OUTER APPLY (SELECT   TOP 1 x.id
                    FROM     referentiel.type_document AS x
                    WHERE    x.legacy_table_atlantis = N'TypeDocument'
                             AND x.actif = 1
                             AND x.libelle LIKE IIF (d.nature = N'photo', N'Photo%', N'Signature%')
                    ORDER BY x.id) AS td;

COMMIT TRANSACTION;

SELECT t.nom AS table_beko,
       t.lignes
FROM   (VALUES (N'referentiel.document', (SELECT COUNT(*)
                                          FROM   referentiel.document)), (N'referentiel.document (photos)', (SELECT COUNT(*)
                                                                                                             FROM   referentiel.document
                                                                                                             WHERE  nom_fichier LIKE N'photo.%')), (N'referentiel.document (signatures)', (SELECT COUNT(*)
                                                                                                                                                                                           FROM   referentiel.document
                                                                                                                                                                                           WHERE  nom_fichier LIKE N'signature.%')), (N'referentiel.document (sans type de document)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                        FROM   referentiel.document
                                                                                                                                                                                                                                                                                        WHERE  id_type_document IS NULL)), (N'referentiel.document (vides)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                              FROM   referentiel.document
                                                                                                                                                                                                                                                                                                                                                              WHERE  taille = 0)), (N'clients avec photo ou signature', (SELECT COUNT(DISTINCT id_entite)
                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   referentiel.document
                                                                                                                                                                                                                                                                                                                                                                                                                         WHERE  type_entite = N'TIERS')), (N'Atlantis : photos et signatures renseignées', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            FROM   #doc)), (N'Atlantis : dont personne non reprise', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      FROM   #doc AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      WHERE  NOT EXISTS (SELECT 1
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   referentiel.tiers AS t
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         WHERE  t.legacy_id_atlantis = d.id_personne))), (N'Atlantis : textes renseignés mais illisibles', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            FROM   AtlantisBeko.dbo.PersonnePhoto AS p
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   CROSS APPLY (VALUES (p.Photo), (p.Signature)) AS x(texte)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            WHERE  LEN(x.texte) > 0
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   AND x.texte NOT LIKE 'data:%;base64,%'))) AS t(nom, lignes);

SELECT   RIGHT(nom_fichier, 3) AS extension,
         COUNT(*) AS fichiers,
         SUM(taille) AS octets
FROM     referentiel.document
GROUP BY RIGHT(nom_fichier, 3);