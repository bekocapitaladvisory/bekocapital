-- Reprise Atlantis → Beko, dernière passe avant les contrôles : décisions de BEKO sur des comptes nommés.
-- Ne lit pas Atlantis. Source : réponses de BEKO du 19 novembre 2026 aux questions Q-03 et Q-05 de
-- docs/QUESTIONS_OUVERTES_BEKO.md.
--
-- La règle générale ne change pas : Beko ouvre sur les chiffres qu'Atlantis affiche (31_regularisations.sql).
-- Ce script n'ajoute ni ne retire aucun mouvement. Il fait deux choses :
--
--   1. Clôturer les comptes que BEKO a demandé de clôturer et qu'Atlantis porte encore à l'état opérationnel.
--      Un compte ne se clôture que soldé (RGM-027) : le script s'arrête si le compte porte un solde, un blocage
--      ou une position. Si Atlantis a été corrigé entre-temps (compte déjà clôturé), la ligne est sans objet.
--
--   2. Porter la réponse de BEKO sur les suspens de reprise :
--        CLORE    BEKO a confirmé le chiffre d'Atlantis : le suspens est clos, la régularisation reste ;
--        ANNOTER  la réponse explique l'écart sans dire quel chiffre est le bon : le suspens reste ouvert,
--                 la réponse et ce qu'il reste à trancher sont ajoutés à son commentaire.
--      Une décision vaut pour l'écart sur lequel elle a été donnée. Si l'écart a changé depuis (Atlantis
--      corrigé, autre sauvegarde), le suspens n'est pas touché et la ligne est signalée dans le compte rendu.
--
-- Une décision nouvelle s'ajoute dans l'une des deux listes ci-dessous, avec sa question et sa date.
--
-- Diffusion restreinte : ce fichier cite des numéros de compte, des numéros d'opération et des montants,
-- comme docs/QUESTIONS_OUVERTES_BEKO.md. Il ne contient aucun nom de client.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @date_decision AS DATE = '2026-11-19';

DECLARE @auteur AS NVARCHAR (128) = N'decision_beko_20261119';

-- 1. Comptes à clôturer -----------------------------------------------------------------------------------
CREATE TABLE #cloture (
  numero NVARCHAR (50)   NOT NULL PRIMARY KEY,
  motif  NVARCHAR (1000) NOT NULL
);

INSERT  #cloture (
  numero,
  motif
)
VALUES           (N'CCPM000028', N'Décision de BEKO du 19/11/2026 (Q-05) : compte à clôturer. Atlantis le portait à l''état opérationnel avec une clôture validée du 24/04/2024.'),
                 (N'CCPP000025', N'Décision de BEKO du 19/11/2026 (Q-05, Q-03 groupe G4) : compte à clôturer, puis à rouvrir dans le nouveau système. Atlantis le portait à l''état opérationnel avec une clôture validée du 24/04/2024.');

-- 2. Suspens de reprise -----------------------------------------------------------------------------------
-- titre vide = suspens espèces. ecart = écart sur lequel BEKO a répondu (sauvegarde du 19 novembre 2026).
-- Compte CCPP000006 : écart et texte mis à jour sur la sauvegarde du 23 novembre 2026. BEKO a saisi entre-temps
-- une souscription et cinq retraits sur ce compte ; sa réponse du 19 novembre (portage) vaut toujours.
CREATE TABLE #suspens (
  compte   NVARCHAR (50)   NOT NULL,
  titre    NVARCHAR (64)   NOT NULL,
  ecart    DECIMAL (20, 4) NOT NULL,
  decision NVARCHAR (8)    NOT NULL,
  texte    NVARCHAR (1000) NOT NULL,
  PRIMARY KEY (compte, titre)
);

INSERT  #suspens (
  compte,
  titre,
  ecart,
  decision,
  texte
)
VALUES           (N'NDPM000029', N'SYNDI CMR 3ANS', -400000, N'CLORE', N'Réponse de BEKO du 19/11/2026 (Q-03, groupe G5) : compte non dépositaire, écart sans incidence sur le portefeuille. Le chiffre d''Atlantis est retenu, la régularisation est confirmée.'),
                 (N'CCPP000022', N'OTA CON 4ANS', 30000, N'ANNOTER', N'Réponse de BEKO du 19/11/2026 (Q-03, groupe G2) : le compte CCPP000022 a été porté sur le compte CCPP000006. Ces 30 000 titres ont été ressaisis sur CCPP000006 (transaction Atlantis n° 00000588), puis transférés. La position ouverte ici ne vient que du report Atlantis n° 00001139 : à supprimer dans Atlantis avant la sauvegarde finale, ou régularisation à contre-passer.'),
                 (N'CCPP000022', N'SYNDY GABON 3ANS', 10000, N'ANNOTER', N'Réponse de BEKO du 19/11/2026 (Q-03, groupe G2) : le compte CCPP000022 a été porté sur le compte CCPP000006. Ces 10 000 titres n''ont été ressaisis sur aucun compte ; la position ouverte ici ne vient que du report Atlantis n° 00001140. BEKO doit dire où ils sont inscrits.'),
                 (N'CCPP000022', N'', -370856692, N'ANNOTER', N'Réponse de BEKO du 19/11/2026 (Q-03, groupe G2) : le compte CCPP000022 a été porté sur le compte CCPP000006. Les apports et le retrait de 2024 restent inscrits sur ce compte dans Atlantis (mouvements n° 00000304, 00000315 et 00000428) alors que les souscriptions qui les employaient sont annulées. Solde nul à confirmer par BEKO.'),
                 (N'CCPP000006', N'', 350000000, N'ANNOTER', N'Réponse de BEKO du 19/11/2026 (Q-03, groupe G3) : ce compte a reçu le portage du compte CCPP000022. Les 20 et 23/11/2026, BEKO a saisi sur ce compte une souscription et cinq retraits : Atlantis affiche maintenant un solde nul, et Beko ouvre sur ce solde nul. Les écritures du compte donnent 350 000 000 XAF de moins : 300 000 000 XAF que le report Atlantis du 01/01/2026 (mouvement n° 00000948) compte en plus des écritures, du fait du portage ; et 50 000 000 XAF pour le retrait daté du 29/11/2024 (mouvement n° 00001743, saisi le 20/11/2026), que les reports de 2025 et de 2026 ne comptent pas. À confirmer par BEKO sur le relevé bancaire avant la bascule : que le solde réel est nul, et que ce retrait est réel.'),
                 (N'CCPP000025', N'', -5000000, N'ANNOTER', N'Réponse de BEKO du 19/11/2026 (Q-03 groupe G4, Q-05) : compte à clôturer, puis à rouvrir dans le nouveau système. Il est clôturé à la reprise sur le chiffre d''Atlantis (solde nul). BEKO doit dire avec quels avoirs le compte sera rouvert.'),
                 (N'CCPP000025', N'OTA GAB 4ANS', -500, N'ANNOTER', N'Réponse de BEKO du 19/11/2026 (Q-03 groupe G4, Q-05) : compte à clôturer, puis à rouvrir dans le nouveau système. Il est clôturé à la reprise sur le chiffre d''Atlantis (aucune position). BEKO doit dire si les 500 titres souscrits le 26/02/2024 sont à inscrire à la réouverture.');

-- Contrôles de départ ------------------------------------------------------------------------------------
IF EXISTS (SELECT 1
           FROM   tenue.compte_changement_statut
           WHERE  cree_par LIKE N'decision_beko%')
   OR EXISTS (SELECT 1
              FROM   tenue.rapprochement_suspens
              WHERE  modifie_par LIKE N'decision_beko%')
  THROW 51000, N'Les décisions de BEKO sont déjà appliquées : la reprise se rejoue sur une base neuve (./etl/run.sh --rebuild).', 1;

IF EXISTS (SELECT 1
           FROM   #cloture AS k
           WHERE  NOT EXISTS (SELECT 1
                              FROM   tenue.compte_titre AS ct
                              WHERE  ct.numero = k.numero))
   OR EXISTS (SELECT 1
              FROM   #suspens AS s
              WHERE  NOT EXISTS (SELECT 1
                                 FROM   tenue.compte_titre AS ct
                                 WHERE  ct.numero = s.compte))
   OR EXISTS (SELECT 1
              FROM   #suspens AS s
              WHERE  s.titre <> N''
                     AND NOT EXISTS (SELECT 1
                                     FROM   referentiel.titre AS ti
                                     WHERE  ti.code = s.titre))
  THROW 51000, N'Une décision de BEKO désigne un compte ou un titre qui n''est pas repris : la liste des décisions est à revoir.', 1;

IF EXISTS (SELECT 1
           FROM   #suspens
           WHERE  decision NOT IN (N'CLORE', N'ANNOTER'))
  THROW 51000, N'Une décision sur un suspens n''est ni CLORE ni ANNOTER.', 1;

-- Un compte à clôturer doit être soldé : ni solde, ni blocage, ni position.
IF EXISTS (SELECT 1
           FROM   #cloture AS k
                  INNER JOIN
                  tenue.compte_titre AS ct
                  ON ct.numero = k.numero
                     AND ct.statut <> N'CLOTURE'
           WHERE  EXISTS (SELECT 1
                          FROM   tenue.compte_especes AS ce
                                 INNER JOIN
                                 tenue.solde_especes AS so
                                 ON so.id_compte_especes = ce.id
                          WHERE  ce.id_compte_titre = ct.id
                                 AND (so.solde <> 0
                                      OR so.montant_bloque <> 0))
                  OR EXISTS (SELECT 1
                             FROM   tenue.position AS p
                             WHERE  p.id_compte_titre = ct.id
                                    AND p.quantite <> 0))
  THROW 51000, N'Un compte que BEKO a demandé de clôturer porte un solde, un blocage ou une position : il ne peut pas être clôturé (RGM-027). La décision est à revoir avec BEKO.', 1;

-- Situation de chaque décision avant application -----------------------------------------------------------
SELECT k.numero,
       k.motif,
       ct.id AS id_compte_titre,
       ct.statut AS statut_avant
INTO   #a_cloturer
FROM   #cloture AS k
       INNER JOIN
       tenue.compte_titre AS ct
       ON ct.numero = k.numero;

SELECT s.compte,
       s.titre,
       s.ecart AS ecart_decision,
       s.decision,
       s.texte,
       r.id AS id_suspens,
       r.statut AS statut_suspens,
       CAST (CASE WHEN s.titre = N'' THEN r.ecart_montant ELSE r.ecart_quantite END AS DECIMAL (20, 4)) AS ecart_repris
INTO   #a_traiter
FROM   #suspens AS s
       INNER JOIN
       tenue.compte_titre AS ct
       ON ct.numero = s.compte
       LEFT OUTER JOIN
       referentiel.titre AS ti
       ON ti.code = s.titre
       LEFT OUTER JOIN
       tenue.rapprochement_suspens AS r
       ON r.origine = N'REPRISE_ATLANTIS'
          AND r.id_compte_titre = ct.id
          AND ((s.titre = N''
                AND r.id_titre IS NULL)
               OR r.id_titre = ti.id);

BEGIN TRANSACTION;

-- 1. Clôtures.
UPDATE ct
SET    statut       = N'CLOTURE',
       date_cloture = @date_decision,
       modifie_le   = SYSUTCDATETIME(),
       modifie_par  = @auteur
FROM   tenue.compte_titre AS ct
       INNER JOIN
       #a_cloturer AS k
       ON k.id_compte_titre = ct.id
WHERE  k.statut_avant <> N'CLOTURE';

UPDATE ce
SET    statut      = N'CLOTURE',
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = @auteur
FROM   tenue.compte_especes AS ce
       INNER JOIN
       #a_cloturer AS k
       ON k.id_compte_titre = ce.id_compte_titre
WHERE  k.statut_avant <> N'CLOTURE';

INSERT tenue.compte_changement_statut (
  id_compte_titre,
  statut_avant,
  statut_apres,
  date_effet,
  motif,
  cree_par
)
SELECT k.id_compte_titre,
       k.statut_avant,
       N'CLOTURE',
       @date_decision,
       k.motif,
       @auteur
FROM   #a_cloturer AS k
WHERE  k.statut_avant <> N'CLOTURE';

-- 2. Suspens : seulement ceux dont l'écart est celui sur lequel BEKO a répondu.
UPDATE r
SET    statut      = CASE WHEN t.decision = N'CLORE' THEN N'CLOS' ELSE r.statut END,
       resolu_le   = CASE WHEN t.decision = N'CLORE' THEN CAST (@date_decision AS DATETIME2 (3)) ELSE r.resolu_le END,
       commentaire = ISNULL(r.commentaire + N' ', N'') + t.texte,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = @auteur
FROM   tenue.rapprochement_suspens AS r
       INNER JOIN
       #a_traiter AS t
       ON t.id_suspens = r.id
WHERE  t.statut_suspens = N'OUVERT'
       AND t.ecart_repris = t.ecart_decision;

COMMIT TRANSACTION;

-- Compte rendu ---------------------------------------------------------------------------------------------
SELECT   k.numero AS compte,
         k.statut_avant,
         CASE WHEN k.statut_avant = N'CLOTURE' THEN N'sans objet : déjà clôturé dans Atlantis' ELSE N'clôturé au ' + CONVERT (NVARCHAR (10), @date_decision, 103) END AS suite
FROM     #a_cloturer AS k
ORDER BY k.numero;

SELECT   t.compte,
         NULLIF (t.titre, N'') AS titre,
         t.decision,
         t.ecart_decision,
         t.ecart_repris,
         CASE WHEN t.id_suspens IS NULL THEN N'sans objet : plus d''écart sur cette ligne' WHEN t.ecart_repris <> t.ecart_decision THEN N'non appliquée : l''écart a changé depuis la décision, suspens laissé ouvert' WHEN t.decision = N'CLORE' THEN N'suspens clos' ELSE N'suspens annoté, laissé ouvert' END AS suite
FROM     #a_traiter AS t
ORDER BY t.compte, t.titre;

SELECT (SELECT COUNT(*)
        FROM   tenue.compte_changement_statut
        WHERE  cree_par = @auteur) AS comptes_clotures,
       (SELECT COUNT(*)
        FROM   tenue.rapprochement_suspens
        WHERE  modifie_par = @auteur
               AND statut = N'CLOS') AS suspens_clos,
       (SELECT COUNT(*)
        FROM   tenue.rapprochement_suspens
        WHERE  modifie_par = @auteur
               AND statut = N'OUVERT') AS suspens_annotes,
       (SELECT COUNT(*)
        FROM   tenue.rapprochement_suspens
        WHERE  statut = N'OUVERT') AS suspens_ouverts;