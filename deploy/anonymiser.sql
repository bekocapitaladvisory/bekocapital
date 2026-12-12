-- Copie anonymisée de la base Beko pour la démonstration en ligne (deploy/pousser-base.sh).
-- S'exécute seulement sur BekoDemo, copie jetable restaurée depuis Beko et détruite après sauvegarde. Les triggers
-- d'ajout seul y sont suspendus le temps de masquer les noms dans le journal d'audit et l'historique, puis rétablis.
-- Les clients (personnes physiques et morales), leurs contacts, pièces, comptes bancaires, proches et apporteurs
-- reçoivent des valeurs fictives ; chaque document pointe vers un fichier de démonstration (deploy/documents-demo).
-- BEKO, ses comptes propres, les sociétés du marché et les utilisateurs (l'équipe) gardent leurs valeurs.
-- Variables sqlcmd : PDF_SHA, PDF_TAILLE, IMG_SHA, IMG_TAILLE.
:on error exit
SET NOCOUNT ON;
SET XACT_ABORT ON;
IF DB_NAME() <> N'BekoDemo'
  THROW 50000, N'anonymiser.sql ne s''exécute que sur la copie BekoDemo.', 1;
GO

DISABLE TRIGGER securite.TR_evenement_audit_ajout_seul ON securite.evenement_audit;
DISABLE TRIGGER securite.TR_historique_modification_ajout_seul ON securite.historique_modification;
DISABLE TRIGGER referentiel.TR_document_archive ON referentiel.document;
DISABLE TRIGGER conformite.TR_alerte_traitement_ajout_seul ON conformite.alerte_traitement;
DISABLE TRIGGER marche.TR_ordre_evenement_ajout_seul ON marche.ordre_evenement;
DISABLE TRIGGER reporting.TR_edition_ajout_seul ON reporting.edition;
GO

BEGIN TRANSACTION;

CREATE TABLE #noms (n INT PRIMARY KEY, v NVARCHAR(40) NOT NULL);
INSERT INTO #noms (n, v)
VALUES (1, N'ABENA'), (2, N'ATANGANA'), (3, N'BELINGA'), (4, N'BIYONG'), (5, N'DJOMO'), (6, N'EBODE'), (7, N'EKANI'),
       (8, N'ESSOMBA'), (9, N'FOUDA'), (10, N'KAMGA'), (11, N'KENGNE'), (12, N'MANGA'), (13, N'MBARGA'), (14, N'MBIDA'),
       (15, N'MVONDO'), (16, N'NANGA'), (17, N'NDJOCK'), (18, N'NGONO'), (19, N'NKOA'), (20, N'ONANA'), (21, N'OWONA'),
       (22, N'TCHAMI'), (23, N'TCHOUA'), (24, N'WAFO'), (25, N'YOMBI'), (26, N'ZAMBO'), (27, N'AMOUGOU'), (28, N'DIKONGUE'),
       (29, N'EYENGA'), (30, N'FOTSO'), (31, N'KOUAM'), (32, N'MOUKOKO'), (33, N'NJOYA'), (34, N'ETOUNDI'), (35, N'NDONGO'),
       (36, N'TAKAM'), (37, N'BILOA');

CREATE TABLE #prenoms (n INT PRIMARY KEY, v NVARCHAR(40) NOT NULL);
INSERT INTO #prenoms (n, v)
VALUES (1, N'Alain'), (2, N'Aline'), (3, N'Armel'), (4, N'Béatrice'), (5, N'Brice'), (6, N'Carine'), (7, N'Christian'),
       (8, N'Clarisse'), (9, N'Cyrille'), (10, N'Diane'), (11, N'Didier'), (12, N'Edith'), (13, N'Eric'), (14, N'Estelle'),
       (15, N'Fabrice'), (16, N'Flore'), (17, N'Franck'), (18, N'Gisèle'), (19, N'Hervé'), (20, N'Ingrid'), (21, N'Joël'),
       (22, N'Josiane'), (23, N'Laure'), (24, N'Léon'), (25, N'Linda'), (26, N'Marcel'), (27, N'Mireille'), (28, N'Nadège'),
       (29, N'Olivier'), (30, N'Pascal'), (31, N'Patricia'), (32, N'Raoul'), (33, N'Rose'), (34, N'Serge'), (35, N'Sylvie'),
       (36, N'Thierry'), (37, N'Vanessa'), (38, N'Yannick'), (39, N'Yvette'), (40, N'Gaston');

DECLARE @nn INT = (SELECT COUNT(*) FROM #noms);
DECLARE @np INT = (SELECT COUNT(*) FROM #prenoms);

-- Tiers à masquer : tous sauf BEKO (comptes propres).
CREATE TABLE #tiers (
  id BIGINT PRIMARY KEY,
  type_tiers NVARCHAR(8) NOT NULL,
  ancien NVARCHAR(1024) NULL,
  nouveau NVARCHAR(1024) NULL,
  nom NVARCHAR(700) NULL,
  prenom NVARCHAR(700) NULL
);
INSERT INTO #tiers (id, type_tiers, ancien)
SELECT id, type_tiers, nom_ou_raison_sociale
FROM   referentiel.tiers
WHERE  nom_ou_raison_sociale NOT LIKE N'BEKO CAPITAL%';

WITH pp AS (SELECT id, ROW_NUMBER() OVER (ORDER BY id) - 1 AS r FROM #tiers WHERE type_tiers = N'PP')
UPDATE t
SET    nom = n.v, prenom = p.v, nouveau = n.v + N' ' + p.v
FROM   #tiers AS t
       INNER JOIN pp ON pp.id = t.id
       INNER JOIN #noms AS n ON n.n = pp.r % @nn + 1
       INNER JOIN #prenoms AS p ON p.n = (pp.r / @nn + pp.r * 7) % @np + 1;

UPDATE #tiers
SET    nouveau = N'Société Démo ' + RIGHT(N'000' + CAST(id AS NVARCHAR(10)), 3) + N' SA'
WHERE  type_tiers <> N'PP';

-- Correspondances appliquées aux textes libres (journal d'audit, historique, libellés, notifications…).
CREATE TABLE #remplacement (ancien NVARCHAR(1024) NOT NULL, nouveau NVARCHAR(1024) NOT NULL);

INSERT INTO #remplacement (ancien, nouveau)
SELECT ancien, nouveau FROM #tiers WHERE LEN(ancien) >= 4;

INSERT INTO #remplacement (ancien, nouveau)
SELECT v.ancien, v.nouveau
FROM   referentiel.client_personne_physique AS pp
       INNER JOIN #tiers AS t ON t.id = pp.id_tiers
       CROSS APPLY (VALUES (pp.nom + N' ' + pp.prenom, t.nouveau),
                           (pp.prenom + N' ' + pp.nom, t.prenom + N' ' + t.nom),
                           (pp.nom, t.nom),
                           (pp.prenom, t.prenom),
                           (pp.nom_jeune_fille, t.nom),
                           (pp.nom_conjoint, N'DEMO'),
                           (pp.niu, N'P-DEMO-' + RIGHT(N'000000' + CAST(t.id AS NVARCHAR(10)), 6))) AS v (ancien, nouveau)
WHERE  LEN(v.ancien) >= 4;

INSERT INTO #remplacement (ancien, nouveau)
SELECT v.ancien, v.nouveau
FROM   referentiel.client_personne_morale AS pm
       INNER JOIN #tiers AS t ON t.id = pm.id_tiers
       CROSS APPLY (VALUES (pm.raison_sociale, t.nouveau),
                           (pm.rccm, N'RC/DLA/DEMO/' + CAST(t.id AS NVARCHAR(10))),
                           (pm.numero_contribuable, N'M-DEMO-' + RIGHT(N'000000' + CAST(t.id AS NVARCHAR(10)), 6)),
                           (pm.niu, N'M-DEMO-' + RIGHT(N'000000' + CAST(t.id AS NVARCHAR(10)), 6))) AS v (ancien, nouveau)
WHERE  LEN(v.ancien) >= 4;

INSERT INTO #remplacement (ancien, nouveau)
SELECT ct.intitule, t.nouveau
FROM   tenue.compte_titre AS ct
       INNER JOIN referentiel.client AS c ON c.id = ct.id_client
       INNER JOIN #tiers AS t ON t.id = c.id_tiers
WHERE  LEN(ct.intitule) >= 4;

INSERT INTO #remplacement (ancien, nouveau)
SELECT c.valeur, CASE c.type_contact
                   WHEN N'EMAIL' THEN N'contact' + CAST(c.id AS NVARCHAR(20)) + N'@exemple.invalid'
                   WHEN N'MOBILE' THEN N'+237 6' + RIGHT(N'00000000' + CAST(c.id AS NVARCHAR(20)), 8)
                   ELSE N'+237 222 ' + RIGHT(N'000000' + CAST(c.id AS NVARCHAR(20)), 6)
                 END
FROM   referentiel.tiers_contact AS c
       INNER JOIN #tiers AS t ON t.id = c.id_tiers
WHERE  LEN(c.valeur) >= 6;

INSERT INTO #remplacement (ancien, nouveau)
SELECT p.numero, N'DEMO' + RIGHT(N'000000' + CAST(p.id AS NVARCHAR(20)), 6)
FROM   referentiel.piece_identite AS p
       INNER JOIN #tiers AS t ON t.id = p.id_tiers
WHERE  LEN(p.numero) >= 6;

INSERT INTO #remplacement (ancien, nouveau)
SELECT v.ancien, v.nouveau
FROM   tenue.compte_bancaire_client AS b
       CROSS APPLY (VALUES (b.numero_compte, RIGHT(N'00000000000' + CAST(b.id AS NVARCHAR(20)), 11)),
                           (b.iban, N'CM21DEMO' + RIGHT(N'0000000000' + CAST(b.id AS NVARCHAR(20)), 10))) AS v (ancien, nouveau)
WHERE  LEN(v.ancien) >= 6;

INSERT INTO #remplacement (ancien, nouveau)
SELECT v.ancien, v.nouveau
FROM   referentiel.apporteur_affaires AS a
       CROSS APPLY (VALUES (a.nom + N' ' + a.prenom, N'APPORTEUR Démo ' + CAST(a.id AS NVARCHAR(10))),
                           (a.prenom + N' ' + a.nom, N'Démo ' + CAST(a.id AS NVARCHAR(10)) + N' APPORTEUR'),
                           (a.nom, N'APPORTEUR'),
                           (a.email, N'apporteur' + CAST(a.id AS NVARCHAR(10)) + N'@exemple.invalid'),
                           (a.telephones, N'+237 699 00 00 ' + RIGHT(N'00' + CAST(a.id AS NVARCHAR(10)), 2))) AS v (ancien, nouveau)
WHERE  LEN(v.ancien) >= 4;

INSERT INTO #remplacement (ancien, nouveau)
SELECT nom_proche, N'PROCHE DÉMO'
FROM   referentiel.client_kyc
WHERE  LEN(nom_proche) >= 4;

-- Une valeur par texte d'origine ; les plus longues d'abord, pour qu'un nom complet passe avant ses parties.
CREATE TABLE #correspondance (rang INT IDENTITY(1, 1) PRIMARY KEY, ancien NVARCHAR(1024) NOT NULL, nouveau NVARCHAR(1024) NOT NULL);
INSERT INTO #correspondance (ancien, nouveau)
SELECT   LTRIM(RTRIM(ancien)), MIN(nouveau)
FROM     #remplacement
WHERE    LEN(LTRIM(RTRIM(ancien))) >= 4
GROUP BY LTRIM(RTRIM(ancien))
ORDER BY LEN(LTRIM(RTRIM(ancien))) DESC;

-- Valeurs structurées.
UPDATE pp
SET    nom = t.nom,
       prenom = t.prenom,
       nom_jeune_fille = CASE WHEN pp.nom_jeune_fille IS NULL THEN NULL ELSE t.nom END,
       nom_conjoint = CASE WHEN pp.nom_conjoint IS NULL THEN NULL ELSE N'DEMO' END,
       date_naissance = DATEADD(DAY, (t.id * 37) % 365 - 182, pp.date_naissance),
       lieu_naissance = CASE WHEN pp.lieu_naissance IS NULL THEN NULL ELSE N'Douala' END,
       niu = CASE WHEN pp.niu IS NULL THEN NULL ELSE N'P-DEMO-' + RIGHT(N'000000' + CAST(t.id AS NVARCHAR(10)), 6) END
FROM   referentiel.client_personne_physique AS pp
       INNER JOIN #tiers AS t ON t.id = pp.id_tiers;

UPDATE pm
SET    raison_sociale = t.nouveau,
       rccm = CASE WHEN pm.rccm IS NULL THEN NULL ELSE N'RC/DLA/DEMO/' + CAST(t.id AS NVARCHAR(10)) END,
       numero_contribuable = CASE WHEN pm.numero_contribuable IS NULL THEN NULL ELSE N'M-DEMO-' + RIGHT(N'000000' + CAST(t.id AS NVARCHAR(10)), 6) END,
       niu = CASE WHEN pm.niu IS NULL THEN NULL ELSE N'M-DEMO-' + RIGHT(N'000000' + CAST(t.id AS NVARCHAR(10)), 6) END
FROM   referentiel.client_personne_morale AS pm
       INNER JOIN #tiers AS t ON t.id = pm.id_tiers;

UPDATE ti SET nom_ou_raison_sociale = t.nouveau FROM referentiel.tiers AS ti INNER JOIN #tiers AS t ON t.id = ti.id;

UPDATE ct
SET    intitule = t.nouveau
FROM   tenue.compte_titre AS ct
       INNER JOIN referentiel.client AS c ON c.id = ct.id_client
       INNER JOIN #tiers AS t ON t.id = c.id_tiers;

UPDATE d
SET    intitule = CASE WHEN d.intitule IS NULL THEN NULL ELSE t.nouveau END,
       observation = NULL,
       comptes_bancaires = NULL
FROM   tenue.demande_ouverture_compte AS d
       INNER JOIN referentiel.client AS c ON c.id = d.id_client
       INNER JOIN #tiers AS t ON t.id = c.id_tiers;

UPDATE tenue.demande_ouverture_avis SET observation = NULL WHERE observation IS NOT NULL;

UPDATE a
SET    adresse = N'BP ' + CAST(1000 + a.id AS NVARCHAR(20)) + N', Douala', code_postal = NULL
FROM   referentiel.tiers_adresse AS a
       INNER JOIN #tiers AS t ON t.id = a.id_tiers;

UPDATE c
SET    valeur = CASE c.type_contact
                  WHEN N'EMAIL' THEN N'contact' + CAST(c.id AS NVARCHAR(20)) + N'@exemple.invalid'
                  WHEN N'MOBILE' THEN N'+237 6' + RIGHT(N'00000000' + CAST(c.id AS NVARCHAR(20)), 8)
                  ELSE N'+237 222 ' + RIGHT(N'000000' + CAST(c.id AS NVARCHAR(20)), 6)
                END
FROM   referentiel.tiers_contact AS c
       INNER JOIN #tiers AS t ON t.id = c.id_tiers;

UPDATE p
SET    numero = N'DEMO' + RIGHT(N'000000' + CAST(p.id AS NVARCHAR(20)), 6),
       lieu_etablissement = CASE WHEN p.lieu_etablissement IS NULL THEN NULL ELSE N'Douala' END
FROM   referentiel.piece_identite AS p
       INNER JOIN #tiers AS t ON t.id = p.id_tiers;

UPDATE k
SET    nom_proche = CASE WHEN k.nom_proche IS NULL THEN NULL ELSE N'PROCHE DÉMO' END,
       fonction_ppe = CASE WHEN k.fonction_ppe IS NULL THEN NULL ELSE N'Fonction publique (démonstration)' END,
       fonction_proche = CASE WHEN k.fonction_proche IS NULL THEN NULL ELSE N'Fonction publique (démonstration)' END,
       autre_information = NULL
FROM   referentiel.client_kyc AS k;

UPDATE referentiel.client_profession
SET    employeur = CASE WHEN employeur IS NULL THEN NULL ELSE N'Employeur démo ' + CAST(id AS NVARCHAR(20)) END,
       adresse_employeur = CASE WHEN adresse_employeur IS NULL THEN NULL ELSE N'Douala' END,
       fonction = CASE WHEN fonction IS NULL THEN NULL ELSE N'Cadre' END;

UPDATE referentiel.client SET memo = NULL WHERE memo IS NOT NULL;

UPDATE tenue.compte_bancaire_client
SET    numero_compte = CASE WHEN numero_compte IS NULL THEN NULL ELSE RIGHT(N'00000000000' + CAST(id AS NVARCHAR(20)), 11) END,
       iban = CASE WHEN iban IS NULL THEN NULL ELSE N'CM21DEMO' + RIGHT(N'0000000000' + CAST(id AS NVARCHAR(20)), 10) END;

UPDATE referentiel.apporteur_affaires
SET    nom = N'APPORTEUR',
       prenom = N'Démo ' + CAST(id AS NVARCHAR(10)),
       adresse = CASE WHEN adresse IS NULL THEN NULL ELSE N'Douala' END,
       telephones = CASE WHEN telephones IS NULL THEN NULL ELSE N'+237 699 00 00 ' + RIGHT(N'00' + CAST(id AS NVARCHAR(10)), 2) END,
       email = CASE WHEN email IS NULL THEN NULL ELSE N'apporteur' + CAST(id AS NVARCHAR(10)) + N'@exemple.invalid' END;

UPDATE reporting.mail_destinataire
SET    email = N'destinataire' + CAST(id AS NVARCHAR(20)) + N'@exemple.invalid',
       email_copie = NULL;

-- Historique des fiches : les valeurs personnelles sont masquées, quelle que soit la table.
UPDATE h
SET    valeur_avant = CASE WHEN h.valeur_avant IS NULL THEN NULL ELSE N'(masqué)' END,
       valeur_apres = CASE WHEN h.valeur_apres IS NULL THEN NULL ELSE N'(masqué)' END
FROM   securite.historique_modification AS h
WHERE  EXISTS (SELECT 1
               FROM   (VALUES (N'nom'), (N'prenom'), (N'naissance'), (N'niu'), (N'rccm'), (N'contribuable'), (N'raison_sociale'),
                              (N'adresse'), (N'code_postal'), (N'valeur'), (N'numero'), (N'employeur'), (N'fonction'), (N'iban'),
                              (N'memo'), (N'intitule'), (N'lieu_etablissement'), (N'proche'), (N'autre_information'),
                              (N'observation'), (N'nom_fichier'), (N'chemin_fichier'), (N'empreinte')) AS m (cle)
               WHERE  h.colonne LIKE N'%' + m.cle + N'%');

-- Documents : chaque pièce pointe vers un fichier de démonstration, avec son empreinte.
UPDATE referentiel.document
SET    chemin_fichier = CASE WHEN type_mime = N'application/pdf' OR nom_fichier LIKE N'%.pdf' THEN N'demo/document.pdf' ELSE N'demo/photo.png' END,
       nom_fichier = CASE WHEN type_mime = N'application/pdf' OR nom_fichier LIKE N'%.pdf' THEN N'document-demo.pdf' ELSE N'photo-demo.png' END,
       taille = CASE WHEN type_mime = N'application/pdf' OR nom_fichier LIKE N'%.pdf' THEN $(PDF_TAILLE) ELSE $(IMG_TAILLE) END,
       empreinte = CASE WHEN type_mime = N'application/pdf' OR nom_fichier LIKE N'%.pdf' THEN N'$(PDF_SHA)' ELSE N'$(IMG_SHA)' END,
       type_mime = CASE WHEN type_mime = N'application/pdf' OR nom_fichier LIKE N'%.pdf' THEN N'application/pdf' ELSE N'image/png' END,
       reference_piece = CASE WHEN reference_piece IS NULL THEN NULL ELSE N'DEMO' END,
       observations = NULL
WHERE  chemin_fichier IS NOT NULL;

-- Textes libres : chaque correspondance est appliquée aux colonnes qui la contiennent.
CREATE TABLE #cible (tbl NVARCHAR(256) NOT NULL, col SYSNAME NOT NULL);
INSERT INTO #cible (tbl, col)
VALUES (N'securite.evenement_audit', N'detail'),
       (N'securite.historique_modification', N'valeur_avant'),
       (N'securite.historique_modification', N'valeur_apres'),
       (N'securite.notification', N'titre'),
       (N'securite.notification', N'message'),
       (N'securite.execution_traitement', N'compte_rendu'),
       (N'tenue.operation', N'libelle'),
       (N'tenue.operation', N'motif_annulation'),
       (N'tenue.operation', N'motif_forcage'),
       (N'tenue.compte_changement_statut', N'motif'),
       (N'tenue.etape_validation', N'motif'),
       (N'tenue.rapprochement_suspens', N'commentaire'),
       (N'conformite.alerte', N'libelle'),
       (N'conformite.alerte', N'description'),
       (N'conformite.alerte_traitement', N'commentaire'),
       (N'marche.ordre_evenement', N'detail'),
       (N'reporting.mail', N'objet'),
       (N'reporting.mail', N'message'),
       (N'reporting.mail', N'parametres'),
       (N'reporting.edition', N'parametres'),
       (N'echange.lot_import_ligne', N'contenu');

DECLARE @tbl NVARCHAR(256), @col SYSNAME, @sql NVARCHAR(MAX);
DECLARE cibles CURSOR LOCAL FAST_FORWARD FOR SELECT tbl, col FROM #cible;
OPEN cibles;
FETCH NEXT FROM cibles INTO @tbl, @col;
WHILE @@FETCH_STATUS = 0
BEGIN
  SET @sql = N'
    DECLARE @r INT = 1, @max INT = (SELECT MAX(rang) FROM #correspondance), @a NVARCHAR(1024), @n NVARCHAR(1024);
    WHILE @r <= @max
    BEGIN
      SELECT @a = ancien, @n = nouveau FROM #correspondance WHERE rang = @r;
      UPDATE ' + @tbl + N' SET ' + QUOTENAME(@col) + N' = REPLACE(' + QUOTENAME(@col) + N', @a, @n)
      WHERE CHARINDEX(@a, ' + QUOTENAME(@col) + N') > 0;
      SET @r += 1;
    END;';
  EXEC sys.sp_executesql @sql;
  FETCH NEXT FROM cibles INTO @tbl, @col;
END;
CLOSE cibles;
DEALLOCATE cibles;

-- Contrôle : plus aucun nom complet d'origine dans le journal d'audit.
DECLARE @restants INT = (SELECT COUNT(*)
                         FROM   securite.evenement_audit AS e
                         WHERE  EXISTS (SELECT 1 FROM #tiers AS t WHERE LEN(t.ancien) >= 6 AND CHARINDEX(t.ancien, e.detail) > 0));
IF @restants > 0
  THROW 50001, N'Des noms de clients subsistent dans le journal d''audit.', 1;

COMMIT TRANSACTION;
GO

ENABLE TRIGGER securite.TR_evenement_audit_ajout_seul ON securite.evenement_audit;
ENABLE TRIGGER securite.TR_historique_modification_ajout_seul ON securite.historique_modification;
ENABLE TRIGGER referentiel.TR_document_archive ON referentiel.document;
ENABLE TRIGGER conformite.TR_alerte_traitement_ajout_seul ON conformite.alerte_traitement;
ENABLE TRIGGER marche.TR_ordre_evenement_ajout_seul ON marche.ordre_evenement;
ENABLE TRIGGER reporting.TR_edition_ajout_seul ON reporting.edition;
GO

ALTER DATABASE CURRENT SET RECOVERY SIMPLE;
GO
CHECKPOINT;
DBCC SHRINKFILE (N'Beko_log', 64) WITH NO_INFOMSGS;
GO
PRINT N'Copie anonymisée prête.';
