-- Reprise Atlantis → Beko, lot 2 : objets métier du marché (schéma marche).
-- Lecture seule sur AtlantisBeko.
--
-- Les opérations, leurs mouvements et leurs frais sont déjà repris (30_operations.sql). Ce script reprend
-- l'objet métier de chaque opération portée par une transaction titres, et le relie à son opération :
--
--   origine Atlantis de la transaction   objet métier Beko
--   SOUSCRIPTION                         marche.souscription_ligne (et son en-tête marche.souscription)
--   ORDRE                                marche.ordre, marche.execution, marche.transaction_titre
--   MONETAIRE                            marche.transaction_titre
--   TITRE_PRIVE                          marche.transaction_titre (intégration d'un titre privé, EXF-174 : entrée sans espèces)
--   TRANSFERT                            marche.transfert_titre_ligne (et marche.transfert_titre)
--   TRANSACTIONDOSSIER                   marche.transaction_dossier_ligne (et marche.transaction_dossier)
--   REMBOURSEMENTECHEANCE, …BON          tenue.evenement_valeur_detail : repris par 36_evenements_valeurs.sql
--
-- Sont repris les objets validés et les objets en attente. Les objets annulés ne sont pas repris, comme les
-- lignes annulées du grand livre (décision D5) : ils restent dans la sauvegarde Atlantis.
-- Numéros : préfixe ATL- suivi de la nature (SOU, SOL, ORD, TRF, TSD) et du numéro Atlantis, pour ne pas
-- entrer en collision avec les numérotations de BEKO.
-- Non repris : les fichiers du marché de 2019 (TransactionBrvm, TransactionDepend et leurs lignes), antérieurs
-- à l'installation de BEKO, qui ne désignent aucun ordre ni aucun titre ; l'historique ht.Ordre (décision D5).
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @reprise AS BIGINT = (SELECT id
                              FROM   tenue.seance
                              WHERE  est_seance_reprise = 1);

DECLARE @n AS INT, @attendu AS INT;

-- Lignes Atlantis --------------------------------------------------------------------------------------
-- Transactions titres rejouées (mêmes critères que 30_operations.sql) et leur opération Beko.
SELECT x.IdTransaction,
       x.IdCompte,
       x.IdTitre,
       x.Origine,
       x.IdOrigine,
       o.id AS id_operation
INTO   #t
FROM   AtlantisBeko.dbo.[Transaction] AS x
       INNER JOIN
       tenue.operation AS o
       ON o.legacy_table_atlantis = N'Transaction'
          AND o.legacy_id_atlantis = x.IdTransaction
WHERE  x.IsDeleted = 0
       AND x.Report = 0;

SELECT s.IdSouscription
INTO   #s
FROM   AtlantisBeko.dbo.Souscription AS s
WHERE  ISNULL(s.IsDeleted, 0) = 0
       AND s.Etat <> N'Annulé';

SELECT c.IdSouscriptionCompte,
       c.IdSouscription
INTO   #sc
FROM   AtlantisBeko.dbo.SouscriptionCompte AS c
       INNER JOIN
       #s AS s
       ON s.IdSouscription = c.IdSouscription
WHERE  ISNULL(c.IsDeleted, 0) = 0
       AND c.Etat <> N'Annulé';

-- Une ligne restée « Validé » dont la transaction a été annulée n'a plus d'effet dans le grand livre : elle est traitée comme
-- une ligne annulée et n'est pas reprise (décision D5). Point à revoir de 90_controles.sql.
SELECT c.IdSouscriptionCompte
INTO   #sc_annulee
FROM   AtlantisBeko.dbo.SouscriptionCompte AS c
       INNER JOIN
       #sc AS k
       ON k.IdSouscriptionCompte = c.IdSouscriptionCompte
WHERE  c.Etat = N'Validé'
       AND NOT EXISTS (SELECT 1
                       FROM   AtlantisBeko.dbo.[Transaction] AS x
                       WHERE  x.Origine = 'SOUSCRIPTION'
                              AND x.IdOrigine = c.IdSouscriptionCompte
                              AND x.IsDeleted = 0
                              AND x.Report = 0)
       AND EXISTS (SELECT 1
                   FROM   AtlantisBeko.dbo.[Transaction] AS x
                   WHERE  x.Origine = 'SOUSCRIPTION'
                          AND x.IdOrigine = c.IdSouscriptionCompte
                          AND x.IsDeleted = 1);

DELETE k
FROM   #sc AS k
       INNER JOIN
       #sc_annulee AS a
       ON a.IdSouscriptionCompte = k.IdSouscriptionCompte;

SELECT r.IdTransfert
INTO   #tr
FROM   AtlantisBeko.dbo.Transfert AS r
WHERE  r.IsDeleted = 0
       AND r.EtatTransfert <> N'Annulé';

SELECT d.IdTransactionDossier
INTO   #td
FROM   AtlantisBeko.dbo.TransactionDossier AS d
WHERE  d.IsDeleted = 0
       AND d.Etat <> N'Annulé';

SELECT o.IdOrdre
INTO   #o
FROM   AtlantisBeko.dbo.Ordre AS o
WHERE  o.IsDeleted = 0
       AND o.Etat <> N'Annulé';

-- Contrôles de départ ----------------------------------------------------------------------------------
IF EXISTS (SELECT 1
           FROM   #t AS t
           WHERE  t.Origine NOT IN ('SOUSCRIPTION', 'ORDRE', 'MONETAIRE', 'TITRE_PRIVE', 'TRANSFERT', 'TRANSACTIONDOSSIER', 'REMBOURSEMENTECHEANCE', 'REMBOURSEMENTBON'))
   THROW 51000, N'Une transaction rejouée porte une origine que ce script ne connaît pas.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.Souscription AS s
                  INNER JOIN
                  #s AS k
                  ON k.IdSouscription = s.IdSouscription
           WHERE  s.Etat NOT IN (N'Validé', N'En Attente'))
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.SouscriptionCompte AS c
                     INNER JOIN
                     #sc AS k
                     ON k.IdSouscriptionCompte = c.IdSouscriptionCompte
              WHERE  c.Etat NOT IN (N'Validé', N'En Attente'))
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.Transfert AS r
                     INNER JOIN
                     #tr AS k
                     ON k.IdTransfert = r.IdTransfert
              WHERE  r.EtatTransfert <> N'Validé'
                     OR r.SensTransfert NOT IN ('ENTRANT', 'SORTANT', 'INTERNE'))
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.TransactionDossier AS d
                     INNER JOIN
                     #td AS k
                     ON k.IdTransactionDossier = d.IdTransactionDossier
              WHERE  d.Etat <> N'Validé')
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.Ordre AS o
                     INNER JOIN
                     #o AS k
                     ON k.IdOrdre = o.IdOrdre
              WHERE  o.Etat <> N'Cloturé')
   THROW 51000, N'Un objet du marché porte un état que ce script ne sait pas traduire.', 1;

-- Une transaction rejouée désigne toujours un objet repris.
IF EXISTS (SELECT 1
           FROM   #t AS t
           WHERE  t.Origine = 'SOUSCRIPTION'
                  AND NOT EXISTS (SELECT 1
                                  FROM   #sc AS c
                                  WHERE  c.IdSouscriptionCompte = t.IdOrigine))
   OR EXISTS (SELECT 1
              FROM   #t AS t
              WHERE  t.Origine = 'ORDRE'
                     AND NOT EXISTS (SELECT 1
                                     FROM   #o AS o
                                     WHERE  o.IdOrdre = t.IdOrigine))
   OR EXISTS (SELECT 1
              FROM   #t AS t
              WHERE  t.Origine = 'TRANSFERT'
                     AND NOT EXISTS (SELECT 1
                                     FROM   #tr AS r
                                     WHERE  r.IdTransfert = t.IdOrigine))
   OR EXISTS (SELECT 1
              FROM   #t AS t
              WHERE  t.Origine = 'TRANSACTIONDOSSIER'
                     AND NOT EXISTS (SELECT 1
                                     FROM   #td AS d
                                     WHERE  d.IdTransactionDossier = t.IdOrigine))
   THROW 51000, N'Une transaction rejouée désigne un objet du marché annulé ou absent.', 1;

-- Les blocages d'espèces repris désignent une ligne de souscription reprise.
IF EXISTS (SELECT 1
           FROM   tenue.blocage_especes AS b
           WHERE  b.type_origine = N'SOUSCRIPTION'
                  AND NOT EXISTS (SELECT 1
                                  FROM   #sc AS c
                                  WHERE  c.IdSouscriptionCompte = b.id_origine))
   THROW 51000, N'Un blocage d''espèces désigne une ligne de souscription non reprise.', 1;

BEGIN TRANSACTION;

-- 1. Souscriptions --------------------------------------------------------------------------------------
-- Un prix unitaire de mille milliards ou plus est une erreur de saisie (valeur nominale aberrante du titre, recopiée) :
-- il n'est pas repris (point à revoir de 90_controles.sql).
INSERT marche.souscription (
   numero,
   id_titre,
   id_seance,
   date_operation,
   date_valeur,
   prix_unitaire,
   libelle,
   statut,
   commission_sdb,
   valide_par,
   valide_le,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   N'ATL-SOU-' + LTRIM(RTRIM(s.Numero)),
         ti.id,
         ISNULL(se.id, @reprise),
         s.DateOperation,
         s.DateValeur,
         IIF (ABS(s.Cours) < 1000000000000, NULLIF (s.Cours, 0), NULL),
         NULLIF (LTRIM(RTRIM(s.Libelle)), ''),
         CASE s.Etat WHEN N'Validé' THEN N'VALIDEE' ELSE N'EN_ATTENTE' END,
         NULLIF (s.CommissionSgi, 0),
         uv.id,
         CASE WHEN s.DateValidation IS NOT NULL THEN CAST ((CAST (s.DateValidation AS DATETIME) + CAST (ISNULL(s.HeureValidation, '00:00') AS DATETIME)) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)) END,
         s.IdSouscription,
         CAST (s.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (s.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.Souscription AS s
         INNER JOIN
         #s AS k
         ON k.IdSouscription = s.IdSouscription
         INNER JOIN
         referentiel.titre AS ti
         ON ti.legacy_id_atlantis = s.IdTitre
         LEFT OUTER JOIN
         tenue.seance AS se
         ON se.date_seance = s.DateOperation
            AND se.est_seance_reprise = 0
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = s.CreatedBy
         LEFT OUTER JOIN
         securite.utilisateur AS uv
         ON uv.legacy_table_atlantis = N'Utilisateur'
            AND uv.legacy_id_atlantis = s.ValiderPar
ORDER BY s.IdSouscription;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   #s);

IF @n <> @attendu
   THROW 51000, N'Souscriptions : une souscription porte sur un titre non repris.', 1;

-- montant_net : MontantTotal d'Atlantis, ce que le client paie. decote_marche : décote du client + marge.
INSERT marche.souscription_ligne (
   id_souscription,
   numero,
   id_compte_titre,
   id_operation,
   date_operation,
   date_valeur,
   quantite,
   prix,
   montant_brut,
   taux_precompte,
   interets_precomptes,
   interets_courus,
   taux_decote,
   decote,
   taux_surcote,
   surcote,
   taux_marge,
   marge,
   taux_decote_marche,
   decote_marche,
   total_frais,
   montant_net,
   sans_flux_financier,
   statut,
   valide_par,
   valide_le,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   so.id,
         N'ATL-SOL-' + LTRIM(RTRIM(c.Numero)),
         ct.id,
         t.id_operation,
         c.DateOperation,
         c.DateValeur,
         c.Quantite,
         NULLIF (c.Prix, 0),
         NULLIF (c.MontantBrut, 0),
         NULLIF (c.Taux, 0),
         NULLIF (c.Interets, 0),
         NULLIF (c.InteretsCouru, 0),
         NULLIF (c.TauxDecote, 0),
         NULLIF (c.Decote, 0),
         NULLIF (c.TauxSurcote, 0),
         NULLIF (c.Surcote, 0),
         NULLIF (c.TauxMarge, 0),
         NULLIF (c.Marge, 0),
         NULLIF (c.TauxDecoteSgi, 0),
         CASE WHEN ISNULL(c.TauxDecoteSgi, 0) <> 0 THEN ISNULL(c.Decote, 0) + ISNULL(c.Marge, 0) END,
         NULLIF (c.TotalFrais, 0),
         c.MontantTotal,
         IIF (c.SansFluxFinancier = 'Oui', 1, 0),
         CASE c.Etat WHEN N'Validé' THEN N'VALIDEE' ELSE N'EN_ATTENTE' END,
         uv.id,
         CASE WHEN c.DateValidation IS NOT NULL THEN CAST ((CAST (c.DateValidation AS DATETIME) + CAST (ISNULL(c.HeureValidation, '00:00') AS DATETIME)) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)) END,
         c.IdSouscriptionCompte,
         CAST (c.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (c.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.SouscriptionCompte AS c
         INNER JOIN
         #sc AS k
         ON k.IdSouscriptionCompte = c.IdSouscriptionCompte
         INNER JOIN
         marche.souscription AS so
         ON so.legacy_id_atlantis = c.IdSouscription
         INNER JOIN
         tenue.compte_titre AS ct
         ON ct.legacy_id_atlantis = c.IdCompte
         LEFT OUTER JOIN
         #t AS t
         ON t.Origine = 'SOUSCRIPTION'
            AND t.IdOrigine = c.IdSouscriptionCompte
            AND t.IdCompte = c.IdCompte
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = c.CreatedBy
         LEFT OUTER JOIN
         securite.utilisateur AS uv
         ON uv.legacy_table_atlantis = N'Utilisateur'
            AND uv.legacy_id_atlantis = c.ValiderPar
ORDER BY c.IdSouscriptionCompte;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   #sc);

IF @n <> @attendu
   THROW 51000, N'Lignes de souscription : une ligne porte sur un compte non repris, ou se rattache à plusieurs transactions.', 1;

-- Une ligne validée a son opération ; une ligne en attente n'en a pas.
IF EXISTS (SELECT 1
           FROM   marche.souscription_ligne AS l
           WHERE  (l.statut = N'VALIDEE'
                   AND l.id_operation IS NULL)
                  OR (l.statut <> N'VALIDEE'
                      AND l.id_operation IS NOT NULL))
   THROW 51000, N'Lignes de souscription : état et opération ne concordent pas.', 1;

-- Le blocage d'espèces d'une souscription en attente désigne maintenant la ligne Beko.
UPDATE b
SET    b.id_origine   = l.id,
       b.type_origine = N'SOUSCRIPTION_LIGNE'
FROM   tenue.blocage_especes AS b
       INNER JOIN
       marche.souscription_ligne AS l
       ON l.legacy_id_atlantis = b.id_origine
WHERE  b.type_origine = N'SOUSCRIPTION';

-- 2. Ordres ---------------------------------------------------------------------------------------------
-- validite : Atlantis écrit sur l'ordre le code de la liste (« Déterminée »). Pour une validité à date
-- déterminée sans date de validité, la date de fin de l'ordre en tient lieu.
INSERT marche.ordre (
   numero,
   reference,
   id_seance,
   id_compte_titre,
   id_titre,
   sens,
   type_ordre,
   validite,
   date_validite,
   tout_ou_rien,
   quantite,
   quantite_min,
   quantite_executee,
   cours_reference,
   cours_limite,
   taux_obligation,
   date_reception,
   heure_reception,
   canal_reception,
   statut,
   statut_marche,
   mode_transmission,
   transmis_par,
   transmis_le,
   reconduction_automatique,
   compte_non_conservateur,
   taux_courtage,
   frais_traitement_ordre,
   montant_estime,
   reference_marche,
   force,
   force_par,
   observation,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   N'ATL-ORD-' + LTRIM(RTRIM(o.Numero)),
         NULLIF (LTRIM(RTRIM(o.Reference)), ''),
         ISNULL(se.id, @reprise),
         ct.id,
         ti.id,
         ls.code,
         lt.code,
         lv.code,
         ISNULL(o.DateValidite, CASE WHEN o.Validite = N'Déterminée' THEN o.DateFin END),
         ISNULL(o.EstToutOuRien, 0),
         o.Quantite,
         NULLIF (o.QuantiteMin, 0),
         ISNULL(o.QuantiteExecutee, 0),
         NULLIF (o.Cour, 0),
         NULLIF (o.CoursLimite, 0),
         NULLIF (o.TauxObligation, 0),
         o.DateReception,
         o.HeureReception,
         lr.code,
         N'CLOTURE',
         NULLIF (LTRIM(RTRIM(o.StatutBrvm)), ''),
         NULLIF (LTRIM(RTRIM(o.ModeTransmissionAuMarche)), ''),
         ut.id,
         CAST (o.DateTransmission AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(o.ReconductionAutomatique, 0),
         NULLIF (LTRIM(RTRIM(o.CompteNonConservateurDCBR)), ''),
         NULLIF (o.TauxFraisCourtage, 0),
         NULLIF (o.FraisTraitementOrdre, 0),
         NULLIF (o.MontantTotal, 0),
         NULLIF (LTRIM(RTRIM(o.ReferenceFIX)), ''),
         IIF (ISNULL(o.EstForce, 0) = 1
              AND uf.id IS NOT NULL, 1, 0),
         CASE WHEN ISNULL(o.EstForce, 0) = 1 THEN uf.id END,
         NULLIF (LTRIM(RTRIM(o.Observation)), ''),
         o.IdOrdre,
         CAST (o.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (o.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.Ordre AS o
         INNER JOIN
         #o AS k
         ON k.IdOrdre = o.IdOrdre
         INNER JOIN
         tenue.compte_titre AS ct
         ON ct.legacy_id_atlantis = o.IdCompte
         INNER JOIN
         referentiel.titre AS ti
         ON ti.legacy_id_atlantis = o.IdTitre
         INNER JOIN
         referentiel.liste_valeur AS ls
         ON ls.legacy_table_atlantis = N'dbo.SensOrdre'
            AND ls.legacy_id_atlantis = o.IdSensOrdre
         INNER JOIN
         referentiel.liste_valeur AS lt
         ON lt.legacy_table_atlantis = N'dbo.TypeOrdre'
            AND lt.legacy_id_atlantis = o.IdTypeOrdre
         LEFT OUTER JOIN
         AtlantisBeko.dbo.ValiditeOrdre AS vo
         ON vo.Code = o.Validite
         LEFT OUTER JOIN
         referentiel.liste_valeur AS lv
         ON lv.legacy_table_atlantis = N'dbo.ValiditeOrdre'
            AND lv.legacy_id_atlantis = vo.IdValiditeOrdre
         LEFT OUTER JOIN
         referentiel.liste_valeur AS lr
         ON lr.legacy_table_atlantis = N'par.ModeReception'
            AND lr.legacy_id_atlantis = o.IdModeReception
         LEFT OUTER JOIN
         tenue.seance AS se
         ON se.date_seance = o.DateDebut
            AND se.est_seance_reprise = 0
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = o.CreatedBy
         LEFT OUTER JOIN
         securite.utilisateur AS ut
         ON ut.legacy_table_atlantis = N'Utilisateur'
            AND ut.legacy_id_atlantis = o.TransmisPar
         LEFT OUTER JOIN
         securite.utilisateur AS uf
         ON uf.legacy_table_atlantis = N'Utilisateur'
            AND uf.legacy_id_atlantis = o.ForcerPar
ORDER BY o.IdOrdre;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   #o);

IF @n <> @attendu
   THROW 51000, N'Ordres : un ordre porte sur un compte, un titre, un sens ou un type non repris.', 1;

IF EXISTS (SELECT 1
           FROM   marche.ordre AS b
                  INNER JOIN
                  AtlantisBeko.dbo.Ordre AS o
                  ON o.IdOrdre = b.legacy_id_atlantis
           WHERE  b.quantite_restante <> ISNULL(o.QuantiteRestante, 0)
                  OR (NULLIF (o.Validite, '') IS NOT NULL
                      AND b.validite IS NULL))
   THROW 51000, N'Ordres : quantité restante ou validité différente de celle d''Atlantis.', 1;

-- Historique : les étapes qu'Atlantis date et signe sur l'ordre lui-même.
INSERT marche.ordre_evenement (
   id_ordre,
   type_evenement,
   statut_apres,
   detail,
   survenu_le,
   id_utilisateur
)
SELECT   b.id,
         e.type_evenement,
         e.statut_apres,
         CASE WHEN e.par IS NOT NULL
                   AND u.id IS NULL THEN IIF (e.par = -1, N'Par le système Atlantis', N'Utilisateur Atlantis n° ' + CAST (e.par AS NVARCHAR (20))) END,
         CAST ((CAST (e.jour AS DATETIME) + CAST (ISNULL(e.heure, '00:00') AS DATETIME)) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         u.id
FROM     marche.ordre AS b
         INNER JOIN
         AtlantisBeko.dbo.Ordre AS o
         ON o.IdOrdre = b.legacy_id_atlantis
         CROSS APPLY (VALUES (1, N'VALIDATION', NULL, o.DateValidation, o.HeureValidation, o.ValiderPar), (2, N'FORCAGE', NULL, o.DateForcage, o.HeureForcage, o.ForcerPar), (3, N'ANNULATION', NULL, o.DateAnnulation, o.HeureAnnulation, o.AnnulerPar), (4, N'CLOTURE', N'CLOTURE', o.DateCloture, o.HeureCloture, o.CloturerPar)) AS e(rang, type_evenement, statut_apres, jour, heure, par)
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = e.par
WHERE    e.jour IS NOT NULL
ORDER BY b.id, e.jour, e.heure, e.rang;

-- Exécutions : Atlantis n'a pas de table d'exécution pour ces ordres ; l'exécution est la transaction titres
-- née de l'ordre.
INSERT marche.execution (
   id_ordre,
   date_execution,
   heure_execution,
   quantite,
   cours,
   id_operation,
   legacy_table_atlantis,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   b.id,
         x.DateOperation,
         x.Heure,
         x.Quantite,
         x.Cours,
         t.id_operation,
         N'Transaction',
         x.IdTransaction,
         op.cree_le,
         op.cree_par
FROM     #t AS t
         INNER JOIN
         AtlantisBeko.dbo.[Transaction] AS x
         ON x.IdTransaction = t.IdTransaction
         INNER JOIN
         marche.ordre AS b
         ON b.legacy_id_atlantis = t.IdOrigine
         INNER JOIN
         tenue.operation AS op
         ON op.id = t.id_operation
WHERE    t.Origine = 'ORDRE'
ORDER BY x.IdTransaction;

IF EXISTS (SELECT 1
           FROM   marche.ordre AS b
                  OUTER APPLY (SELECT SUM(e.quantite) AS q
                               FROM   marche.execution AS e
                               WHERE  e.id_ordre = b.id) AS x
           WHERE  ISNULL(x.q, 0) <> b.quantite_executee)
   THROW 51000, N'Ordres : la somme des exécutions diffère de la quantité exécutée.', 1;

-- 3. Achats et ventes dénoués : exécutions d'ordres, marché monétaire, marché des titres privés ------------
-- Une transaction d'origine TITRE_PRIVE ne désigne aucun objet Atlantis (IdOrigine = 0) : c'est l'intégration d'un titre
-- non coté, sans mouvement d'espèces.
IF EXISTS (SELECT 1
           FROM   #t AS t
                  INNER JOIN
                  AtlantisBeko.dbo.[Transaction] AS x
                  ON x.IdTransaction = t.IdTransaction
           WHERE  t.Origine IN ('ORDRE', 'MONETAIRE', 'TITRE_PRIVE')
                  AND NULLIF (LTRIM(RTRIM(x.DateExecutionDcbr)), '') IS NOT NULL
                  AND TRY_CONVERT (DATE, x.DateExecutionDcbr, 103) IS NULL)
   THROW 51000, N'Transactions : une date d''exécution du dépositaire n''est pas lisible.', 1;

INSERT marche.transaction_titre (
   id_operation,
   id_execution,
   type_transaction,
   sens,
   id_titre,
   quantite,
   cours,
   cours_pourcentage,
   montant_brut,
   interets_courus,
   coupon_couru,
   taux_actuariel,
   cmp,
   cout_acquisition,
   date_jouissance,
   heure_transaction,
   reference_depositaire,
   date_execution_depositaire,
   taux_client,
   taux_sdb,
   prix_sdb,
   marge,
   id_societe_contrepartie,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   t.id_operation,
         e.id,
         CASE t.Origine WHEN 'ORDRE' THEN N'BOURSE' WHEN 'TITRE_PRIVE' THEN N'TITRE_PRIVE' ELSE N'MONETAIRE' END,
         CASE WHEN ISNULL(x.QuantiteCreditee, 0) > 0 THEN N'ACHAT' ELSE N'VENTE' END,
         op.id_titre,
         x.Quantite,
         NULLIF (x.Cours, 0),
         NULLIF (x.TauxObligation, 0),
         NULLIF (x.Montant, 0),
         NULLIF (x.InteretsCourus, 0),
         NULLIF (x.CouponCouru, 0),
         NULLIF (x.TauxActuarial, 0),
         NULLIF (x.CoursMoyenPondere, 0),
         NULLIF (x.CoutAcquisition, 0),
         x.DateJouissance,
         x.Heure,
         NULLIF (LTRIM(RTRIM(x.ReferenceDcbr)), ''),
         TRY_CONVERT (DATE, NULLIF (LTRIM(RTRIM(x.DateExecutionDcbr)), ''), 103),
         NULLIF (x.TauxDecote, 0),
         NULLIF (x.TauxSgi, 0),
         NULLIF (x.CoursSgi, 0),
         NULLIF (x.Marge, 0),
         so.id,
         x.IdTransaction,
         op.cree_le,
         op.cree_par
FROM     #t AS t
         INNER JOIN
         AtlantisBeko.dbo.[Transaction] AS x
         ON x.IdTransaction = t.IdTransaction
         INNER JOIN
         tenue.operation AS op
         ON op.id = t.id_operation
         LEFT OUTER JOIN
         marche.execution AS e
         ON e.id_operation = t.id_operation
         LEFT OUTER JOIN
         referentiel.societe AS so
         ON so.legacy_table_atlantis = N'Societe'
            AND so.legacy_id_atlantis = NULLIF (x.IdSociete, 0)
WHERE    t.Origine IN ('ORDRE', 'MONETAIRE', 'TITRE_PRIVE')
ORDER BY x.IdTransaction;

-- 4. Transferts de titres ---------------------------------------------------------------------------------
INSERT marche.transfert_titre (
   numero,
   id_seance,
   date_operation,
   type_transfert,
   id_compte_source,
   id_compte_destination,
   id_societe_source,
   id_societe_destination,
   libelle,
   reference,
   statut,
   date_validation,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   N'ATL-TRF-' + LTRIM(RTRIM(r.Numero)),
         ISNULL(se.id, @reprise),
         r.DateOperation,
         r.SensTransfert,
         cs.id,
         cd.id,
         ss.id,
         sd.id,
         NULLIF (LTRIM(RTRIM(r.Libelle)), ''),
         NULLIF (LTRIM(RTRIM(r.Reference)), ''),
         N'VALIDEE',
         r.DateValidation,
         r.IdTransfert,
         CAST (r.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (r.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.Transfert AS r
         INNER JOIN
         #tr AS k
         ON k.IdTransfert = r.IdTransfert
         LEFT OUTER JOIN
         tenue.compte_titre AS cs
         ON cs.legacy_id_atlantis = NULLIF (r.IdCompteSource, 0)
         LEFT OUTER JOIN
         tenue.compte_titre AS cd
         ON cd.legacy_id_atlantis = NULLIF (r.IdCompteDestination, 0)
         LEFT OUTER JOIN
         referentiel.societe AS ss
         ON ss.legacy_table_atlantis = N'Societe'
            AND ss.legacy_id_atlantis = NULLIF (r.IdSgiSource, 0)
         LEFT OUTER JOIN
         referentiel.societe AS sd
         ON sd.legacy_table_atlantis = N'Societe'
            AND sd.legacy_id_atlantis = NULLIF (r.IdSgiDestination, 0)
         LEFT OUTER JOIN
         tenue.seance AS se
         ON se.date_seance = r.DateOperation
            AND se.est_seance_reprise = 0
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = r.CreatedBy
ORDER BY r.IdTransfert;

IF EXISTS (SELECT 1
           FROM   marche.transfert_titre AS b
                  INNER JOIN
                  AtlantisBeko.dbo.Transfert AS r
                  ON r.IdTransfert = b.legacy_id_atlantis
           WHERE  (ISNULL(r.IdCompteSource, 0) <> 0
                   AND b.id_compte_source IS NULL)
                  OR (ISNULL(r.IdCompteDestination, 0) <> 0
                      AND b.id_compte_destination IS NULL)
                  OR (ISNULL(r.IdSgiSource, 0) <> 0
                      AND b.id_societe_source IS NULL)
                  OR (ISNULL(r.IdSgiDestination, 0) <> 0
                      AND b.id_societe_destination IS NULL))
   THROW 51000, N'Transferts : un compte ou une société désigné par Atlantis n''est pas repris.', 1;

-- La ligne désigne l'opération de sortie (transfert sortant ou interne) ou d'entrée (transfert entrant) sur le
-- compte de la société ; pour un transfert interne, l'entrée sur le compte de destination.
INSERT marche.transfert_titre_ligne (
   id_transfert_titre,
   id_titre,
   id_operation,
   id_operation_destination,
   quantite,
   cours,
   frais_sdb,
   frais_depositaire,
   reference_depositaire,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   b.id,
         ti.id,
         t1.id_operation,
         t2.id_operation,
         l.Quantite,
         NULLIF (l.Cours, 0),
         NULLIF (l.FraisSgi, 0),
         NULLIF (l.FraisDcbr, 0),
         NULLIF (LTRIM(RTRIM(l.ReferenceDcbr)), ''),
         l.IdTransfertTitre,
         b.cree_le,
         b.cree_par
FROM     AtlantisBeko.dbo.TransfertTitre AS l
         INNER JOIN
         marche.transfert_titre AS b
         ON b.legacy_id_atlantis = l.IdTransfert
         INNER JOIN
         AtlantisBeko.dbo.Transfert AS r
         ON r.IdTransfert = l.IdTransfert
         INNER JOIN
         referentiel.titre AS ti
         ON ti.legacy_id_atlantis = l.IdTitre
         LEFT OUTER JOIN
         #t AS t1
         ON t1.Origine = 'TRANSFERT'
            AND t1.IdOrigine = l.IdTransfert
            AND t1.IdTitre = l.IdTitre
            AND t1.IdCompte = CASE WHEN r.SensTransfert = 'ENTRANT' THEN r.IdCompteDestination ELSE r.IdCompteSource END
         LEFT OUTER JOIN
         #t AS t2
         ON t2.Origine = 'TRANSFERT'
            AND t2.IdOrigine = l.IdTransfert
            AND t2.IdTitre = l.IdTitre
            AND r.SensTransfert = 'INTERNE'
            AND t2.IdCompte = r.IdCompteDestination
WHERE    l.IsDeleted = 0
ORDER BY l.IdTransfertTitre;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   AtlantisBeko.dbo.TransfertTitre AS l
                       INNER JOIN
                       #tr AS k
                       ON k.IdTransfert = l.IdTransfert
                WHERE  l.IsDeleted = 0);

IF @n <> @attendu
   THROW 51000, N'Lignes de transfert : une ligne porte sur un titre non repris, ou se rattache à plusieurs transactions.', 1;

-- 5. Transactions sur dossier -----------------------------------------------------------------------------
INSERT marche.transaction_dossier (
   numero,
   id_seance,
   date_operation,
   date_autorisation,
   id_compte_cedant,
   id_compte_acquereur,
   statut,
   valide_par,
   valide_le,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   N'ATL-TSD-' + LTRIM(RTRIM(d.Numero)),
         ISNULL(se.id, @reprise),
         d.DateOperation,
         d.DateAutorisation,
         cc.id,
         ca.id,
         N'VALIDEE',
         uv.id,
         CASE WHEN d.DateValidation IS NOT NULL THEN CAST ((CAST (d.DateValidation AS DATETIME) + CAST (ISNULL(d.HeureValidation, '00:00') AS DATETIME)) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)) END,
         d.IdTransactionDossier,
         CAST (d.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (d.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.TransactionDossier AS d
         INNER JOIN
         #td AS k
         ON k.IdTransactionDossier = d.IdTransactionDossier
         INNER JOIN
         tenue.compte_titre AS cc
         ON cc.legacy_id_atlantis = d.IdCompteCedant
         INNER JOIN
         tenue.compte_titre AS ca
         ON ca.legacy_id_atlantis = d.IdCompteAcquereur
         LEFT OUTER JOIN
         tenue.seance AS se
         ON se.date_seance = d.DateOperation
            AND se.est_seance_reprise = 0
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = d.CreatedBy
         LEFT OUTER JOIN
         securite.utilisateur AS uv
         ON uv.legacy_table_atlantis = N'Utilisateur'
            AND uv.legacy_id_atlantis = d.ValiderPar
ORDER BY d.IdTransactionDossier;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   #td);

IF @n <> @attendu
   THROW 51000, N'Transactions sur dossier : un compte cédant ou acquéreur n''est pas repris.', 1;

INSERT marche.transaction_dossier_ligne (
   id_transaction_dossier,
   id_titre,
   quantite,
   prix_unitaire,
   cours,
   montant_negocie,
   montant_brut,
   montant_total_cedant,
   montant_total_acquereur,
   id_operation_cedant,
   id_operation_acquereur,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   b.id,
         ti.id,
         l.Quantite,
         NULLIF (l.PrixUnitaire, 0),
         NULLIF (l.Cours, 0),
         NULLIF (l.Montant, 0),
         NULLIF (l.MontantBrute, 0),
         NULLIF (l.MontantTotalCedant, 0),
         NULLIF (l.MontantTotalAcquereur, 0),
         tc.id_operation,
         ta.id_operation,
         l.IdTransactionDossierTitre,
         b.cree_le,
         b.cree_par
FROM     AtlantisBeko.dbo.TransactionDossierTitre AS l
         INNER JOIN
         marche.transaction_dossier AS b
         ON b.legacy_id_atlantis = l.IdTransactionDossier
         INNER JOIN
         AtlantisBeko.dbo.TransactionDossier AS d
         ON d.IdTransactionDossier = l.IdTransactionDossier
         INNER JOIN
         referentiel.titre AS ti
         ON ti.legacy_id_atlantis = l.IdTitre
         LEFT OUTER JOIN
         #t AS tc
         ON tc.Origine = 'TRANSACTIONDOSSIER'
            AND tc.IdOrigine = l.IdTransactionDossier
            AND tc.IdTitre = l.IdTitre
            AND tc.IdCompte = d.IdCompteCedant
         LEFT OUTER JOIN
         #t AS ta
         ON ta.Origine = 'TRANSACTIONDOSSIER'
            AND ta.IdOrigine = l.IdTransactionDossier
            AND ta.IdTitre = l.IdTitre
            AND ta.IdCompte = d.IdCompteAcquereur
WHERE    ISNULL(l.IsDeleted, 0) = 0
ORDER BY l.IdTransactionDossierTitre;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   AtlantisBeko.dbo.TransactionDossierTitre AS l
                       INNER JOIN
                       #td AS k
                       ON k.IdTransactionDossier = l.IdTransactionDossier
                WHERE  ISNULL(l.IsDeleted, 0) = 0);

IF @n <> @attendu
   THROW 51000, N'Lignes de transaction sur dossier : une ligne porte sur un titre non repris, ou se rattache à plusieurs transactions.', 1;

-- 6. Contrôle : chaque opération portée par une transaction titres a un objet métier, et un seul -----------
SELECT t.IdTransaction,
       t.Origine,
       (SELECT COUNT(*)
        FROM   marche.souscription_ligne AS l
        WHERE  l.id_operation = t.id_operation) + (SELECT COUNT(*)
                                                   FROM   marche.transaction_titre AS l
                                                   WHERE  l.id_operation = t.id_operation) + (SELECT COUNT(*)
                                                                                              FROM   marche.transfert_titre_ligne AS l
                                                                                              WHERE  l.id_operation = t.id_operation
                                                                                                     OR l.id_operation_destination = t.id_operation) + (SELECT COUNT(*)
                                                                                                                                                        FROM   marche.transaction_dossier_ligne AS l
                                                                                                                                                        WHERE  l.id_operation_cedant = t.id_operation
                                                                                                                                                               OR l.id_operation_acquereur = t.id_operation) AS objets
INTO   #objet
FROM   #t AS t;

IF EXISTS (SELECT 1
           FROM   #objet AS o
           WHERE  o.objets <> CASE WHEN o.Origine IN ('REMBOURSEMENTECHEANCE', 'REMBOURSEMENTBON') THEN 0 ELSE 1 END)
   THROW 51000, N'Une opération portée par une transaction titres n''a pas d''objet métier, ou en a plusieurs.', 1;

COMMIT TRANSACTION;

-- Compte rendu ------------------------------------------------------------------------------------------
SELECT v.objet,
       v.atlantis,
       v.annules,
       v.beko
FROM   (VALUES (N'souscriptions', (SELECT COUNT(*)
                                   FROM   AtlantisBeko.dbo.Souscription AS s
                                   WHERE  ISNULL(s.IsDeleted, 0) = 0), (SELECT COUNT(*)
                                                                        FROM   AtlantisBeko.dbo.Souscription AS s
                                                                        WHERE  ISNULL(s.IsDeleted, 0) = 0
                                                                               AND s.Etat = N'Annulé'), (SELECT COUNT(*)
                                                                                                         FROM   marche.souscription)), (N'lignes de souscription', (SELECT COUNT(*)
                                                                                                                                                                    FROM   AtlantisBeko.dbo.SouscriptionCompte AS c
                                                                                                                                                                    WHERE  ISNULL(c.IsDeleted, 0) = 0), (SELECT COUNT(*)
                                                                                                                                                                                                         FROM   AtlantisBeko.dbo.SouscriptionCompte AS c
                                                                                                                                                                                                         WHERE  ISNULL(c.IsDeleted, 0) = 0
                                                                                                                                                                                                                AND NOT EXISTS (SELECT 1
                                                                                                                                                                                                                                FROM   #sc AS k
                                                                                                                                                                                                                                WHERE  k.IdSouscriptionCompte = c.IdSouscriptionCompte)), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                           FROM   marche.souscription_ligne)), (N'ordres', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                            FROM   AtlantisBeko.dbo.Ordre AS o
                                                                                                                                                                                                                                                                                                                                            WHERE  o.IsDeleted = 0), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                      FROM   AtlantisBeko.dbo.Ordre AS o
                                                                                                                                                                                                                                                                                                                                                                      WHERE  o.IsDeleted = 0
                                                                                                                                                                                                                                                                                                                                                                             AND o.Etat = N'Annulé'), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                       FROM   marche.ordre)), (N'transferts de titres', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   AtlantisBeko.dbo.Transfert AS r
                                                                                                                                                                                                                                                                                                                                                                                                                                                         WHERE  r.IsDeleted = 0), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   FROM   AtlantisBeko.dbo.Transfert AS r
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   WHERE  r.IsDeleted = 0
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          AND r.EtatTransfert = N'Annulé'), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   marche.transfert_titre)), (N'transactions sur dossier', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   AtlantisBeko.dbo.TransactionDossier AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             WHERE  d.IsDeleted = 0), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       FROM   AtlantisBeko.dbo.TransactionDossier AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       WHERE  d.IsDeleted = 0
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              AND d.Etat = N'Annulé'), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        FROM   marche.transaction_dossier))) AS v(objet, atlantis, annules, beko);

SELECT v.objet,
       v.lignes
FROM   (VALUES (N'marche.souscription', (SELECT COUNT(*)
                                         FROM   marche.souscription)), (N'  dont validées', (SELECT COUNT(*)
                                                                                             FROM   marche.souscription
                                                                                             WHERE  statut = N'VALIDEE')), (N'  dont en attente', (SELECT COUNT(*)
                                                                                                                                                   FROM   marche.souscription
                                                                                                                                                   WHERE  statut = N'EN_ATTENTE')), (N'marche.souscription_ligne', (SELECT COUNT(*)
                                                                                                                                                                                                                    FROM   marche.souscription_ligne)), (N'  dont validées, reliées à leur opération', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                        FROM   marche.souscription_ligne
                                                                                                                                                                                                                                                                                                        WHERE  id_operation IS NOT NULL)), (N'  dont en attente', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                   FROM   marche.souscription_ligne
                                                                                                                                                                                                                                                                                                                                                                   WHERE  statut = N'EN_ATTENTE')), (N'tenue.blocage_especes reliés à une ligne de souscription', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                   FROM   tenue.blocage_especes
                                                                                                                                                                                                                                                                                                                                                                                                                                                                   WHERE  type_origine = N'SOUSCRIPTION_LIGNE')), (N'marche.ordre', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     FROM   marche.ordre)), (N'marche.ordre_evenement', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   marche.ordre_evenement)), (N'marche.execution', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 FROM   marche.execution)), (N'marche.transaction_titre', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           FROM   marche.transaction_titre)), (N'  dont exécutions d''ordres', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                FROM   marche.transaction_titre
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                WHERE  type_transaction = N'BOURSE')), (N'  dont marché monétaire', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     FROM   marche.transaction_titre
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     WHERE  type_transaction = N'MONETAIRE')), (N'  dont intégrations de titres privés', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   marche.transaction_titre
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          WHERE  type_transaction = N'TITRE_PRIVE')), (N'marche.transfert_titre', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   FROM   marche.transfert_titre)), (N'marche.transfert_titre_ligne', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       FROM   marche.transfert_titre_ligne)), (N'marche.transaction_dossier', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               FROM   marche.transaction_dossier)), (N'marche.transaction_dossier_ligne', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           FROM   marche.transaction_dossier_ligne)), (N'opérations portées par une transaction titres', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   #objet)), (N'  dont reliées à leur objet métier', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    FROM   #objet
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    WHERE  objets = 1)), (N'  dont remboursements (objet métier repris par 36_evenements_valeurs.sql)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   #objet
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         WHERE  objets = 0))) AS v(objet, lignes);

-- Cohérence entre l'objet métier et l'opération : écarts à connaître, non bloquants.
SELECT v.point,
       v.nombre
FROM   (VALUES (N'lignes de souscription « validées » dont la transaction est annulée : non reprises', (SELECT COUNT(*)
                                                                                                        FROM   #sc_annulee)), (N'lignes de souscription validées', (SELECT COUNT(*)
                                                                                                                                                                    FROM   marche.souscription_ligne
                                                                                                                                                                    WHERE  id_operation IS NOT NULL)), (N'  quantité différente de celle de l''opération', (SELECT COUNT(*)
                                                                                                                                                                                                                                                            FROM   marche.souscription_ligne AS l
                                                                                                                                                                                                                                                                   INNER JOIN
                                                                                                                                                                                                                                                                   tenue.operation AS o
                                                                                                                                                                                                                                                                   ON o.id = l.id_operation
                                                                                                                                                                                                                                                            WHERE  l.quantite <> o.quantite)), (N'  montant brut différent de celui de l''opération', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                       FROM   marche.souscription_ligne AS l
                                                                                                                                                                                                                                                                                                                                                              INNER JOIN
                                                                                                                                                                                                                                                                                                                                                              tenue.operation AS o
                                                                                                                                                                                                                                                                                                                                                              ON o.id = l.id_operation
                                                                                                                                                                                                                                                                                                                                                       WHERE  ISNULL(l.montant_brut, 0) <> ISNULL(o.montant_brut, 0))), (N'  montant net différent du débit net d''espèces de l''opération', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              FROM   marche.souscription_ligne AS l
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     OUTER APPLY (SELECT SUM(IIF (m.sens = N'DEBIT', m.montant, -m.montant)) AS net
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  FROM   tenue.mouvement_especes AS m
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  WHERE  m.id_operation = l.id_operation) AS x
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              WHERE  l.id_operation IS NOT NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     AND ISNULL(l.montant_net, 0) <> ISNULL(x.net, 0))), (N'  total des frais de la ligne différent des frais de l''opération', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 FROM   marche.souscription_ligne AS l
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        tenue.operation AS o
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        ON o.id = l.id_operation
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 WHERE  ISNULL(l.total_frais, 0) <> ISNULL(o.total_frais, 0))), (N'  décote du marché différente de brut × taux de décote du marché', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       FROM   marche.souscription_ligne AS l
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       WHERE  l.decote_marche IS NOT NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              AND ABS(l.decote_marche - l.montant_brut * l.taux_decote_marche / 100) > 1)), (N'souscriptions validées sans aucune ligne reprise', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   FROM   marche.souscription AS s
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   WHERE  s.statut = N'VALIDEE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          AND NOT EXISTS (SELECT 1
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   marche.souscription_ligne AS l
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          WHERE  l.id_souscription = s.id))), (N'souscriptions en attente portant des lignes validées', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   marche.souscription AS s
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         WHERE  s.statut = N'EN_ATTENTE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                AND EXISTS (SELECT 1
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            FROM   marche.souscription_ligne AS l
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            WHERE  l.id_souscription = s.id
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   AND l.statut = N'VALIDEE'))), (N'souscriptions validées portant des lignes en attente', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            FROM   marche.souscription AS s
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            WHERE  s.statut = N'VALIDEE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   AND EXISTS (SELECT 1
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               FROM   marche.souscription_ligne AS l
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               WHERE  l.id_souscription = s.id
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      AND l.statut = N'EN_ATTENTE'))), (N'souscriptions datées d''un jour sans séance, rattachées à la séance de reprise', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            FROM   marche.souscription
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            WHERE  id_seance = @reprise)), (N'ordres dont le forçage n''a pas d''auteur connu', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 FROM   marche.ordre AS b
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        AtlantisBeko.dbo.Ordre AS o
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        ON o.IdOrdre = b.legacy_id_atlantis
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 WHERE  ISNULL(o.EstForce, 0) = 1
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        AND b.force = 0))) AS v(point, nombre);