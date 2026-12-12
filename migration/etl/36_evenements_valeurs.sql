-- Reprise Atlantis → Beko, lot 3 : événements sur valeurs (tenue.evenement_valeur et son détail par porteur).
-- Lecture seule sur AtlantisBeko.
--
-- Les opérations et leurs mouvements sont déjà repris (30_operations.sql). Ce script reprend l'événement
-- (Ost et sa table de nature) et la ligne de chaque porteur, puis relie la ligne à l'opération qui l'a
-- comptabilisée :
--
--   nature Atlantis             ligne du porteur                opération Beko de la ligne
--   RemboursementEcheance       RemboursementEcheanceCompte     REC : transaction titres (capital amorti) et ses mouvements espèces
--                                                               PIN : mouvement d'intérêts seul, quand aucun titre n'est amorti
--   RemboursementBon            RemboursementBonCompte          REB : transaction titres et son mouvement espèces
--   Dividendes                  DividendeCompte                 PDV : mouvement espèces
--
-- Sont repris les événements validés et les événements en attente. Les événements annulés et les lignes
-- annulées ne sont pas repris, comme les autres objets annulés (décision D5).
-- Numéros : ATL-ECH-, ATL-BON- suivis de l'identifiant Atlantis, ATL-DIV- suivi du numéro Atlantis.
-- Échéance réglée : celle de l'échéancier du titre dont la date est la date de détachement de l'événement.
-- Ligne du porteur :
--   quantite_a_amortir = quantité calculée par Atlantis ; quantite_amortie = quantité saisie par l'utilisateur ;
--   capital, interet = montants reçus par le porteur (ceux des mouvements espèces) ; capital_attendu = capital théorique ;
--   montant_net = capital + intérêts − frais : la colonne MontantNet d'Atlantis est restée à zéro sur toutes les lignes.
-- Non repris : les fichiers d'import de remboursements (RemboursementEcheanceImporte et ses lignes), tous annulés ;
-- les taux de frais de l'en-tête (aucun frais n'a été prélevé sur ces événements).
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @reprise AS BIGINT = (SELECT id
                              FROM   tenue.seance
                              WHERE  est_seance_reprise = 1);

DECLARE @n AS INT, @attendu AS INT;

-- Lignes Atlantis --------------------------------------------------------------------------------------
-- Événements non annulés, toutes natures : un Ost et sa ligne dans la table de sa nature.
SELECT x.IdOst,
       x.type_evenement,
       x.IdNature
INTO   #e
FROM   (SELECT r.IdOst,
               N'REMBOURSEMENT_ECHEANCE' AS type_evenement,
               r.IdRemboursementEcheance AS IdNature
        FROM   AtlantisBeko.dbo.RemboursementEcheance AS r
        WHERE  r.IsDeleted = 0
        UNION ALL
        SELECT b.IdOst,
               N'REMBOURSEMENT_BON',
               b.IdRemboursementBon
        FROM   AtlantisBeko.dbo.RemboursementBon AS b
        WHERE  b.IsDeleted = 0
        UNION ALL
        SELECT v.IdOst,
               N'DIVIDENDE',
               v.IdDividende
        FROM   AtlantisBeko.dbo.Dividendes AS v
        WHERE  v.IsDeleted = 0) AS x
       INNER JOIN
       AtlantisBeko.dbo.Ost AS o
       ON o.IdOst = x.IdOst
WHERE  o.IsDeleted = 0
       AND o.EtatOst <> N'Annulé';

-- Opérations Beko nées d'un événement : par nature, identifiant de l'événement dans sa table et compte.
SELECT x.Origine,
       x.IdOrigine,
       x.IdCompte,
       o.id AS id_operation
INTO   #op
FROM   AtlantisBeko.dbo.[Transaction] AS x
       INNER JOIN
       tenue.operation AS o
       ON o.legacy_table_atlantis = N'Transaction'
          AND o.legacy_id_atlantis = x.IdTransaction
WHERE  x.IsDeleted = 0
       AND x.Report = 0
       AND x.Origine IN ('REMBOURSEMENTECHEANCE', 'REMBOURSEMENTBON')
UNION ALL
SELECT m.Origine,
       m.IdOrigine,
       m.IdCompte,
       o.id
FROM   AtlantisBeko.dbo.Mouvement AS m
       INNER JOIN
       tenue.operation AS o
       ON o.legacy_table_atlantis = N'Mouvement'
          AND o.legacy_id_atlantis = m.IdMouvement
WHERE  m.Origine IN ('REMBOURSEMENTECHEANCE', 'REMBOURSEMENTBON', 'DIVIDENDE');

-- Contrôles de départ ----------------------------------------------------------------------------------
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.AttributionGratuite)
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.Fractionnement)
   THROW 51000, N'Atlantis contient une attribution gratuite ou un fractionnement : ce script ne les reprend pas encore.', 1;

-- Un événement non annulé a une nature et une seule.
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.Ost AS o
           WHERE  o.IsDeleted = 0
                  AND o.EtatOst <> N'Annulé'
                  AND (SELECT COUNT(*)
                       FROM   #e AS e
                       WHERE  e.IdOst = o.IdOst) <> 1)
   THROW 51000, N'Un événement sur valeur n''a pas de nature, ou en a plusieurs.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.Ost AS o
                  INNER JOIN
                  #e AS e
                  ON e.IdOst = o.IdOst
           WHERE  o.EtatOst NOT IN (N'Validé', N'En Attente'))
   THROW 51000, N'Un événement sur valeur porte un état que ce script ne sait pas traduire.', 1;

-- Le titre de la nature est celui de l'événement.
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.RemboursementEcheance AS r
                  INNER JOIN
                  #e AS e
                  ON e.type_evenement = N'REMBOURSEMENT_ECHEANCE'
                     AND e.IdNature = r.IdRemboursementEcheance
                  INNER JOIN
                  AtlantisBeko.dbo.Ost AS o
                  ON o.IdOst = r.IdOst
                  LEFT OUTER JOIN
                  AtlantisBeko.dbo.Obligation AS ob
                  ON ob.IdObligation = r.IdObligation
           WHERE  ob.IdTitre IS NULL
                  OR ob.IdTitre <> o.IdTitre)
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.RemboursementBon AS b
                     INNER JOIN
                     AtlantisBeko.dbo.Ost AS o
                     ON o.IdOst = b.IdOst
              WHERE  b.IsDeleted = 0
                     AND b.IdTitre <> o.IdTitre)
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.Dividendes AS v
                     INNER JOIN
                     AtlantisBeko.dbo.Ost AS o
                     ON o.IdOst = v.IdOst
              WHERE  v.IsDeleted = 0
                     AND v.IdTitre <> o.IdTitre)
   THROW 51000, N'Un événement sur valeur et sa nature ne désignent pas le même titre.', 1;

-- Une opération au plus par événement et par compte.
IF EXISTS (SELECT   1
           FROM     #op AS p
           GROUP BY p.Origine, p.IdOrigine, p.IdCompte
           HAVING   COUNT(*) > 1)
   THROW 51000, N'Un événement sur valeur a produit plusieurs opérations pour un même compte.', 1;

-- Une opération née d'un événement désigne un événement repris.
IF EXISTS (SELECT 1
           FROM   #op AS p
           WHERE  NOT EXISTS (SELECT 1
                              FROM   #e AS e
                              WHERE  e.IdNature = p.IdOrigine
                                     AND e.type_evenement = CASE p.Origine WHEN 'REMBOURSEMENTECHEANCE' THEN N'REMBOURSEMENT_ECHEANCE' WHEN 'REMBOURSEMENTBON' THEN N'REMBOURSEMENT_BON' ELSE N'DIVIDENDE' END))
   THROW 51000, N'Une opération rejouée désigne un événement sur valeur annulé ou absent.', 1;

BEGIN TRANSACTION;

-- 1. Événements -----------------------------------------------------------------------------------------
-- Remboursements d'échéance. L'échéance réglée est retrouvée par sa date dans l'échéancier du titre.
INSERT tenue.evenement_valeur (
   numero,
   type_evenement,
   id_titre,
   id_echeance,
   id_seance,
   libelle,
   date_operation,
   date_jouissance,
   date_detachement,
   date_valeur,
   valeur_nominale,
   coupon_unitaire,
   quantite_base,
   capital_attendu,
   interet_attendu,
   capital_recu,
   interet_recu,
   commission_sdb,
   statut,
   valide_le,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   N'ATL-ECH-' + RIGHT(N'00000000' + CAST (r.IdRemboursementEcheance AS NVARCHAR (20)), 8),
         e.type_evenement,
         ti.id,
         ec.id,
         ISNULL(se.id, @reprise),
         NULLIF (LTRIM(RTRIM(o.Libelle)), ''),
         o.DateOperation,
         r.DateJouissance,
         r.DateDetachement,
         ISNULL(r.DateValeur, o.DateValeur),
         NULLIF (r.ValeurNominale, 0),
         NULLIF (r.CouponUnitaire, 0),
         NULLIF (r.QuantiteAamortir, 0),
         r.CapitalAttendu,
         r.InteretAttendu,
         r.CapitalRembourse,
         r.InteretsPayes,
         NULLIF (r.CommissionSgi, 0),
         CASE o.EtatOst WHEN N'Validé' THEN N'VALIDE' ELSE N'EN_ATTENTE' END,
         CASE WHEN o.DateValidation IS NOT NULL THEN CAST (CAST (o.DateValidation AS DATETIME) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)) END,
         o.IdOst,
         CAST (o.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (o.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.RemboursementEcheance AS r
         INNER JOIN
         #e AS e
         ON e.type_evenement = N'REMBOURSEMENT_ECHEANCE'
            AND e.IdNature = r.IdRemboursementEcheance
         INNER JOIN
         AtlantisBeko.dbo.Ost AS o
         ON o.IdOst = r.IdOst
         INNER JOIN
         referentiel.titre AS ti
         ON ti.legacy_id_atlantis = o.IdTitre
         INNER JOIN
         referentiel.titre_tableau_amortissement AS ta
         ON ta.id_titre = ti.id
         INNER JOIN
         referentiel.titre_echeancier AS ec
         ON ec.id_tableau_amortissement = ta.id
            AND ec.date_echeance = r.DateDetachement
         LEFT OUTER JOIN
         tenue.seance AS se
         ON se.date_seance = o.DateOperation
            AND se.est_seance_reprise = 0
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = o.CreatedBy
ORDER BY o.IdOst;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   #e
                WHERE  type_evenement = N'REMBOURSEMENT_ECHEANCE');

IF @n <> @attendu
   THROW 51000, N'Remboursements d''échéance : un titre n''est pas repris, ou la date de détachement ne désigne pas une échéance et une seule.', 1;

-- Remboursements de bon.
INSERT tenue.evenement_valeur (
   numero,
   type_evenement,
   id_titre,
   id_seance,
   libelle,
   date_operation,
   date_valeur,
   capital_recu,
   commission_sdb,
   statut,
   valide_le,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   N'ATL-BON-' + RIGHT(N'00000000' + CAST (b.IdRemboursementBon AS NVARCHAR (20)), 8),
         e.type_evenement,
         ti.id,
         ISNULL(se.id, @reprise),
         NULLIF (LTRIM(RTRIM(o.Libelle)), ''),
         o.DateOperation,
         o.DateValeur,
         b.MontantRembourse,
         NULLIF (b.CommissionSgi, 0),
         CASE o.EtatOst WHEN N'Validé' THEN N'VALIDE' ELSE N'EN_ATTENTE' END,
         CASE WHEN o.DateValidation IS NOT NULL THEN CAST (CAST (o.DateValidation AS DATETIME) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)) END,
         o.IdOst,
         CAST (o.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (o.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.RemboursementBon AS b
         INNER JOIN
         #e AS e
         ON e.type_evenement = N'REMBOURSEMENT_BON'
            AND e.IdNature = b.IdRemboursementBon
         INNER JOIN
         AtlantisBeko.dbo.Ost AS o
         ON o.IdOst = b.IdOst
         INNER JOIN
         referentiel.titre AS ti
         ON ti.legacy_id_atlantis = o.IdTitre
         LEFT OUTER JOIN
         tenue.seance AS se
         ON se.date_seance = o.DateOperation
            AND se.est_seance_reprise = 0
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = o.CreatedBy
ORDER BY o.IdOst;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   #e
                WHERE  type_evenement = N'REMBOURSEMENT_BON');

IF @n <> @attendu
   THROW 51000, N'Remboursements de bon : un événement porte sur un titre non repris.', 1;

-- Dividendes. quantite_base : titres détenus par l'ensemble des porteurs ; montant_attendu en découle.
INSERT tenue.evenement_valeur (
   numero,
   type_evenement,
   id_titre,
   id_seance,
   libelle,
   date_operation,
   date_detachement,
   date_paiement,
   date_valeur,
   exercice,
   dividende_unitaire,
   quantite_base,
   montant_attendu,
   montant_recu,
   commission_sdb,
   statut,
   valide_le,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   N'ATL-DIV-' + ISNULL(NULLIF (LTRIM(RTRIM(v.Numero)), ''), RIGHT(N'00000000' + CAST (v.IdDividende AS NVARCHAR (20)), 8)),
         e.type_evenement,
         ti.id,
         ISNULL(se.id, @reprise),
         LEFT(ISNULL(NULLIF (LTRIM(RTRIM(o.Libelle)), ''), NULLIF (LTRIM(RTRIM(v.LibelleAnnonce)), '')), 255),
         o.DateOperation,
         v.DateDetachementCoupon,
         v.DatePaiement,
         ISNULL(v.DateValeur, o.DateValeur),
         NULLIF (LTRIM(RTRIM(v.Exercice)), ''),
         NULLIF (v.DividendeUnitaire, 0),
         NULLIF (v.QuantiteSgi, 0),
         v.MontantAttendu,
         v.MontantRecu,
         NULLIF (v.CommissionSgi, 0),
         CASE o.EtatOst WHEN N'Validé' THEN N'VALIDE' ELSE N'EN_ATTENTE' END,
         CASE WHEN o.DateValidation IS NOT NULL THEN CAST (CAST (o.DateValidation AS DATETIME) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)) END,
         o.IdOst,
         CAST (o.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (o.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.Dividendes AS v
         INNER JOIN
         #e AS e
         ON e.type_evenement = N'DIVIDENDE'
            AND e.IdNature = v.IdDividende
         INNER JOIN
         AtlantisBeko.dbo.Ost AS o
         ON o.IdOst = v.IdOst
         INNER JOIN
         referentiel.titre AS ti
         ON ti.legacy_id_atlantis = o.IdTitre
         LEFT OUTER JOIN
         tenue.seance AS se
         ON se.date_seance = o.DateOperation
            AND se.est_seance_reprise = 0
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = o.CreatedBy
ORDER BY o.IdOst;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   #e
                WHERE  type_evenement = N'DIVIDENDE');

IF @n <> @attendu
   THROW 51000, N'Dividendes : un événement porte sur un titre non repris.', 1;

-- 2. Lignes des porteurs --------------------------------------------------------------------------------
-- CompteOst double chaque ligne (même événement, même compte) : il donne l'identifiant commun de la ligne,
-- le rompu, le prix de revient avant et après, et l'indicateur de flux financier.
-- Remboursements d'échéance.
INSERT tenue.evenement_valeur_detail (
   id_evenement_valeur,
   id_compte_titre,
   id_operation,
   quantite_avant,
   quantite_a_amortir,
   quantite_amortie,
   quantite_attribuee,
   quantite_apres,
   rompu,
   valeur_nominale,
   cmp_avant,
   cmp_apres,
   capital_attendu,
   capital,
   interet,
   montant_brut,
   total_frais,
   montant_net,
   sans_flux_financier,
   statut,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   ev.id,
         ct.id,
         p.id_operation,
         d.QuantiteAvant,
         NULLIF (d.QuantiteAamortie, 0),
         NULLIF (d.QuantiteAamortieUser, 0),
         NULLIF (c.QuantiteAttribuee, 0),
         d.QuantiteApres,
         NULLIF (c.QuantiteResiduelle, 0),
         NULLIF (d.ValeurNominale, 0),
         NULLIF (c.CMPAvant, 0),
         NULLIF (c.CMPApres, 0),
         NULLIF (d.Capital, 0),
         NULLIF (d.CapitalRecu, 0),
         NULLIF (d.InteretRecu, 0),
         ISNULL(d.CapitalRecu, 0) + ISNULL(d.InteretRecu, 0),
         NULLIF (d.TotalFrais, 0),
         ISNULL(d.CapitalRecu, 0) + ISNULL(d.InteretRecu, 0) - ISNULL(d.TotalFrais, 0),
         IIF (c.FluxFinancier = 'Non', 1, 0),
         CASE WHEN ev.statut = N'VALIDE'
                   AND ISNULL(d.Valide, 0) = 1 THEN N'VALIDE' ELSE N'EN_ATTENTE' END,
         c.IdCompteOst,
         CAST (c.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (c.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.RemboursementEcheanceCompte AS d
         INNER JOIN
         #e AS e
         ON e.type_evenement = N'REMBOURSEMENT_ECHEANCE'
            AND e.IdNature = d.IdRemboursementEcheance
         INNER JOIN
         tenue.evenement_valeur AS ev
         ON ev.legacy_id_atlantis = e.IdOst
         INNER JOIN
         AtlantisBeko.dbo.CompteOst AS c
         ON c.IdOst = e.IdOst
            AND c.IdCompte = d.IdCompte
         INNER JOIN
         tenue.compte_titre AS ct
         ON ct.legacy_id_atlantis = d.IdCompte
         LEFT OUTER JOIN
         #op AS p
         ON p.Origine = 'REMBOURSEMENTECHEANCE'
            AND p.IdOrigine = d.IdRemboursementEcheance
            AND p.IdCompte = d.IdCompte
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = c.CreatedBy
WHERE    d.IsDeleted = 0
ORDER BY c.IdCompteOst;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   AtlantisBeko.dbo.RemboursementEcheanceCompte AS d
                       INNER JOIN
                       #e AS e
                       ON e.type_evenement = N'REMBOURSEMENT_ECHEANCE'
                          AND e.IdNature = d.IdRemboursementEcheance
                WHERE  d.IsDeleted = 0);

IF @n <> @attendu
   THROW 51000, N'Lignes de remboursement d''échéance : une ligne porte sur un compte non repris, ou n''a pas son double dans CompteOst.', 1;

-- Remboursements de bon : tous les titres du porteur sont remboursés à leur valeur nominale.
INSERT tenue.evenement_valeur_detail (
   id_evenement_valeur,
   id_compte_titre,
   id_operation,
   quantite_avant,
   quantite_amortie,
   quantite_apres,
   rompu,
   valeur_nominale,
   cmp_avant,
   cmp_apres,
   capital,
   interet,
   montant_brut,
   total_frais,
   montant_net,
   sans_flux_financier,
   statut,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   ev.id,
         ct.id,
         p.id_operation,
         c.QuantiteAvant,
         d.Quantite,
         c.QuantiteApres,
         NULLIF (c.QuantiteResiduelle, 0),
         NULLIF (d.ValeurNominale, 0),
         NULLIF (c.CMPAvant, 0),
         NULLIF (c.CMPApres, 0),
         NULLIF (d.Valorisation, 0),
         NULLIF (c.InteretRecu, 0),
         ISNULL(d.Valorisation, 0) + ISNULL(c.InteretRecu, 0),
         NULLIF (c.TotalFrais, 0),
         ISNULL(d.Valorisation, 0) + ISNULL(c.InteretRecu, 0) - ISNULL(c.TotalFrais, 0),
         IIF (c.FluxFinancier = 'Non', 1, 0),
         CASE WHEN ev.statut = N'VALIDE'
                   AND (ISNULL(d.Valide, 0) = 1
                        OR d.Etat = N'Validé') THEN N'VALIDE' ELSE N'EN_ATTENTE' END,
         c.IdCompteOst,
         CAST (c.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (c.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.RemboursementBonCompte AS d
         INNER JOIN
         #e AS e
         ON e.type_evenement = N'REMBOURSEMENT_BON'
            AND e.IdNature = d.IdRemboursementBon
         INNER JOIN
         tenue.evenement_valeur AS ev
         ON ev.legacy_id_atlantis = e.IdOst
         INNER JOIN
         AtlantisBeko.dbo.CompteOst AS c
         ON c.IdOst = e.IdOst
            AND c.IdCompte = d.IdCompte
         INNER JOIN
         tenue.compte_titre AS ct
         ON ct.legacy_id_atlantis = d.IdCompte
         LEFT OUTER JOIN
         #op AS p
         ON p.Origine = 'REMBOURSEMENTBON'
            AND p.IdOrigine = d.IdRemboursementBon
            AND p.IdCompte = d.IdCompte
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = c.CreatedBy
WHERE    d.IsDeleted = 0
ORDER BY c.IdCompteOst;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   AtlantisBeko.dbo.RemboursementBonCompte AS d
                       INNER JOIN
                       #e AS e
                       ON e.type_evenement = N'REMBOURSEMENT_BON'
                          AND e.IdNature = d.IdRemboursementBon
                WHERE  d.IsDeleted = 0);

IF @n <> @attendu
   THROW 51000, N'Lignes de remboursement de bon : une ligne porte sur un compte non repris, ou n''a pas son double dans CompteOst.', 1;

-- Dividendes : la position du porteur ne change pas, seul le compte espèces est crédité.
INSERT tenue.evenement_valeur_detail (
   id_evenement_valeur,
   id_compte_titre,
   id_operation,
   quantite_avant,
   montant_brut,
   total_frais,
   montant_net,
   sans_flux_financier,
   statut,
   legacy_id_atlantis,
   cree_le,
   cree_par
)
SELECT   ev.id,
         ct.id,
         p.id_operation,
         d.Quantite,
         ISNULL(d.Montant, 0),
         NULLIF (c.TotalFrais, 0),
         ISNULL(d.Montant, 0) - ISNULL(c.TotalFrais, 0),
         IIF (c.FluxFinancier = 'Non', 1, 0),
         CASE WHEN ev.statut = N'VALIDE'
                   AND d.Etat = N'Validé' THEN N'VALIDE' ELSE N'EN_ATTENTE' END,
         c.IdCompteOst,
         CAST (c.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (c.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.DividendeCompte AS d
         INNER JOIN
         #e AS e
         ON e.type_evenement = N'DIVIDENDE'
            AND e.IdNature = d.IdDividende
         INNER JOIN
         tenue.evenement_valeur AS ev
         ON ev.legacy_id_atlantis = e.IdOst
         INNER JOIN
         AtlantisBeko.dbo.CompteOst AS c
         ON c.IdOst = e.IdOst
            AND c.IdCompte = d.IdCompte
         INNER JOIN
         tenue.compte_titre AS ct
         ON ct.legacy_id_atlantis = d.IdCompte
         LEFT OUTER JOIN
         #op AS p
         ON p.Origine = 'DIVIDENDE'
            AND p.IdOrigine = d.IdDividende
            AND p.IdCompte = d.IdCompte
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = c.CreatedBy
WHERE    ISNULL(d.IsDeleted, 0) = 0
ORDER BY c.IdCompteOst;

SET @n = @@ROWCOUNT;

SET @attendu = (SELECT COUNT(*)
                FROM   AtlantisBeko.dbo.DividendeCompte AS d
                       INNER JOIN
                       #e AS e
                       ON e.type_evenement = N'DIVIDENDE'
                          AND e.IdNature = d.IdDividende
                WHERE  ISNULL(d.IsDeleted, 0) = 0);

IF @n <> @attendu
   THROW 51000, N'Lignes de dividende : une ligne porte sur un compte non repris, ou n''a pas son double dans CompteOst.', 1;

-- 3. L'échéance réglée par un événement validé est marquée remboursée dans l'échéancier du titre ---------
UPDATE ec
SET    ec.rembourse = 1
FROM   referentiel.titre_echeancier AS ec
       INNER JOIN
       tenue.evenement_valeur AS ev
       ON ev.id_echeance = ec.id
WHERE  ev.statut = N'VALIDE';

-- 4. Contrôle : chaque opération née d'un événement est l'opération d'une ligne, et d'une seule ------------
-- (l'unicité est portée par le schéma ; reste à vérifier qu'aucune opération n'est restée sans ligne).
IF EXISTS (SELECT 1
           FROM   #op AS p
           WHERE  NOT EXISTS (SELECT 1
                              FROM   tenue.evenement_valeur_detail AS d
                              WHERE  d.id_operation = p.id_operation))
   THROW 51000, N'Une opération née d''un événement sur valeur n''a pas de ligne de porteur.', 1;

-- Aucune autre opération de remboursement n'existe : les types REC et REB ne servent qu'aux événements.
IF EXISTS (SELECT 1
           FROM   tenue.operation AS o
                  INNER JOIN
                  referentiel.type_operation AS ty
                  ON ty.id = o.id_type_operation
           WHERE  ty.code IN (N'REC', N'REB')
                  AND NOT EXISTS (SELECT 1
                                  FROM   tenue.evenement_valeur_detail AS d
                                  WHERE  d.id_operation = o.id))
   THROW 51000, N'Une opération de remboursement n''est rattachée à aucun événement sur valeur.', 1;

COMMIT TRANSACTION;

-- Compte rendu ------------------------------------------------------------------------------------------
SELECT v.objet,
       v.atlantis,
       v.annules,
       v.beko
FROM   (VALUES (N'remboursements d''échéance', (SELECT COUNT(*)
                                                FROM   AtlantisBeko.dbo.RemboursementEcheance), (SELECT COUNT(*)
                                                                                                 FROM   AtlantisBeko.dbo.RemboursementEcheance AS r
                                                                                                 WHERE  r.IsDeleted = 1), (SELECT COUNT(*)
                                                                                                                           FROM   tenue.evenement_valeur
                                                                                                                           WHERE  type_evenement = N'REMBOURSEMENT_ECHEANCE')), (N'  lignes de porteur', (SELECT COUNT(*)
                                                                                                                                                                                                          FROM   AtlantisBeko.dbo.RemboursementEcheanceCompte), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                 FROM   AtlantisBeko.dbo.RemboursementEcheanceCompte AS d
                                                                                                                                                                                                                                                                 WHERE  d.IsDeleted = 1), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                           FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                  INNER JOIN
                                                                                                                                                                                                                                                                                                  tenue.evenement_valeur AS e
                                                                                                                                                                                                                                                                                                  ON e.id = d.id_evenement_valeur
                                                                                                                                                                                                                                                                                           WHERE  e.type_evenement = N'REMBOURSEMENT_ECHEANCE')), (N'remboursements de bon', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                              FROM   AtlantisBeko.dbo.RemboursementBon), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   AtlantisBeko.dbo.RemboursementBon AS b
                                                                                                                                                                                                                                                                                                                                                                                                                          WHERE  b.IsDeleted = 1), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                    FROM   tenue.evenement_valeur
                                                                                                                                                                                                                                                                                                                                                                                                                                                    WHERE  type_evenement = N'REMBOURSEMENT_BON')), (N'  lignes de porteur', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              FROM   AtlantisBeko.dbo.RemboursementBonCompte), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                FROM   AtlantisBeko.dbo.RemboursementBonCompte AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                WHERE  d.IsDeleted = 1), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 tenue.evenement_valeur AS e
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 ON e.id = d.id_evenement_valeur
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          WHERE  e.type_evenement = N'REMBOURSEMENT_BON')), (N'dividendes', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   AtlantisBeko.dbo.Dividendes), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   FROM   AtlantisBeko.dbo.Dividendes AS v
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   WHERE  v.IsDeleted = 1), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   tenue.evenement_valeur
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             WHERE  type_evenement = N'DIVIDENDE')), (N'  lignes de porteur', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               FROM   AtlantisBeko.dbo.DividendeCompte), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   AtlantisBeko.dbo.DividendeCompte AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          WHERE  ISNULL(d.IsDeleted, 0) = 1), (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      tenue.evenement_valeur AS e
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      ON e.id = d.id_evenement_valeur
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               WHERE  e.type_evenement = N'DIVIDENDE'))) AS v(objet, atlantis, annules, beko);

SELECT v.objet,
       v.lignes
FROM   (VALUES (N'tenue.evenement_valeur', (SELECT COUNT(*)
                                            FROM   tenue.evenement_valeur)), (N'  dont validés', (SELECT COUNT(*)
                                                                                                  FROM   tenue.evenement_valeur
                                                                                                  WHERE  statut = N'VALIDE')), (N'  dont en attente', (SELECT COUNT(*)
                                                                                                                                                       FROM   tenue.evenement_valeur
                                                                                                                                                       WHERE  statut = N'EN_ATTENTE')), (N'tenue.evenement_valeur_detail', (SELECT COUNT(*)
                                                                                                                                                                                                                            FROM   tenue.evenement_valeur_detail)), (N'  dont validées', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                          FROM   tenue.evenement_valeur_detail
                                                                                                                                                                                                                                                                                          WHERE  statut = N'VALIDE')), (N'  dont en attente', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                               FROM   tenue.evenement_valeur_detail
                                                                                                                                                                                                                                                                                                                                               WHERE  statut = N'EN_ATTENTE')), (N'opérations nées d''un événement sur valeur', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                 FROM   #op)), (N'  dont reliées à leur ligne de porteur', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            FROM   #op AS p
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            WHERE  EXISTS (SELECT 1
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           WHERE  d.id_operation = p.id_operation))), (N'  remboursements de capital (REC)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     tenue.operation AS o
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     ON o.id = d.id_operation
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     referentiel.type_operation AS ty
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     ON ty.id = o.id_type_operation
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              WHERE  ty.code = N'REC')), (N'  paiements d''intérêts seuls (PIN)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          tenue.operation AS o
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          ON o.id = d.id_operation
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          referentiel.type_operation AS ty
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          ON ty.id = o.id_type_operation
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   WHERE  ty.code = N'PIN')), (N'  remboursements de bon (REB)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         tenue.operation AS o
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         ON o.id = d.id_operation
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         referentiel.type_operation AS ty
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         ON ty.id = o.id_type_operation
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  WHERE  ty.code = N'REB')), (N'  paiements de dividende (PDV)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         tenue.operation AS o
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         ON o.id = d.id_operation
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         INNER JOIN
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         referentiel.type_operation AS ty
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         ON ty.id = o.id_type_operation
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  WHERE  ty.code = N'PDV')), (N'échéances marquées remboursées dans l''échéancier', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     FROM   referentiel.titre_echeancier
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     WHERE  rembourse = 1))) AS v(objet, lignes);

-- Cohérence entre l'événement, ses lignes et les opérations : écarts à connaître, non bloquants.
SELECT v.point,
       v.nombre
FROM   (VALUES (N'événements validés', (SELECT COUNT(*)
                                        FROM   tenue.evenement_valeur
                                        WHERE  statut = N'VALIDE')), (N'  capital reçu différent de la somme des lignes', (SELECT COUNT(*)
                                                                                                                           FROM   tenue.v_evenement_valeur_egalite AS g
                                                                                                                           WHERE  g.statut = N'VALIDE'
                                                                                                                                  AND g.ecart_capital <> 0)), (N'  intérêts reçus différents de la somme des lignes', (SELECT COUNT(*)
                                                                                                                                                                                                                       FROM   tenue.v_evenement_valeur_egalite AS g
                                                                                                                                                                                                                       WHERE  g.statut = N'VALIDE'
                                                                                                                                                                                                                              AND g.ecart_interet <> 0)), (N'    dont écart supérieur à 1 franc', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                   FROM   tenue.v_evenement_valeur_egalite AS g
                                                                                                                                                                                                                                                                                                   WHERE  g.statut = N'VALIDE'
                                                                                                                                                                                                                                                                                                          AND ABS(g.ecart_interet) > 1)), (N'  dividende reçu différent de la somme des lignes', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                  FROM   tenue.v_evenement_valeur_egalite AS g
                                                                                                                                                                                                                                                                                                                                                                                                  WHERE  g.statut = N'VALIDE'
                                                                                                                                                                                                                                                                                                                                                                                                         AND g.type_evenement = N'DIVIDENDE'
                                                                                                                                                                                                                                                                                                                                                                                                         AND g.ecart_total <> 0)), (N'  sans aucune ligne', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   tenue.v_evenement_valeur_egalite AS g
                                                                                                                                                                                                                                                                                                                                                                                                                                                             WHERE  g.statut = N'VALIDE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                    AND g.lignes = 0)), (N'  portant une ligne en attente', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   tenue.evenement_valeur AS e
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             WHERE  e.statut = N'VALIDE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    AND EXISTS (SELECT 1
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                WHERE  d.id_evenement_valeur = e.id
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       AND d.statut <> N'VALIDE'))), (N'lignes validées', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           FROM   tenue.evenement_valeur_detail
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           WHERE  statut = N'VALIDE')), (N'  sans opération (aucun montant, aucun titre amorti)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   WHERE  d.statut = N'VALIDE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          AND d.id_operation IS NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          AND ISNULL(d.montant_brut, 0) = 0
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          AND ISNULL(d.quantite_apres, d.quantite_avant) = d.quantite_avant)), (N'  sans opération alors qu''un montant ou un amortissement est porté', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         WHERE  d.statut = N'VALIDE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                AND d.id_operation IS NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                AND NOT (ISNULL(d.montant_brut, 0) = 0
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         AND ISNULL(d.quantite_apres, d.quantite_avant) = d.quantite_avant))), (N'  montant net différent du crédit net d''espèces de l''opération', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             OUTER APPLY (SELECT SUM(IIF (m.sens = N'CREDIT', m.montant, -m.montant)) AS net
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   tenue.mouvement_especes AS m
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          WHERE  m.id_operation = d.id_operation) AS x
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      WHERE  d.id_operation IS NOT NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             AND ISNULL(d.montant_net, 0) <> ISNULL(x.net, 0))), (N'  titres débités par l''opération différents de quantité avant − quantité après', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              OUTER APPLY (SELECT SUM(IIF (m.sens = N'DEBIT', m.quantite, -m.quantite)) AS debit
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           FROM   tenue.mouvement_titre AS m
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           WHERE  m.id_operation = d.id_operation) AS x
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       WHERE  d.id_operation IS NOT NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              AND d.quantite_apres IS NOT NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              AND d.quantite_avant - d.quantite_apres <> ISNULL(x.debit, 0))), (N'  quantité amortie saisie avec une fraction de titre (position débitée d''un nombre entier)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 WHERE  d.statut = N'VALIDE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        AND d.quantite_amortie <> FLOOR(d.quantite_amortie))), (N'  quantité amortie saisie différente de quantité avant − quantité après', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   tenue.evenement_valeur_detail AS d
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             WHERE  d.statut = N'VALIDE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    AND d.quantite_apres IS NOT NULL
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    AND ISNULL(d.quantite_amortie, 0) <> d.quantite_avant - d.quantite_apres)), (N'événements en attente', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            FROM   tenue.evenement_valeur
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            WHERE  statut = N'EN_ATTENTE')), (N'  dividendes en attente déjà réglés par un dividende validé (même titre, même exercice)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           FROM   tenue.evenement_valeur AS e
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           WHERE  e.statut = N'EN_ATTENTE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  AND e.type_evenement = N'DIVIDENDE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  AND EXISTS (SELECT 1
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              FROM   tenue.evenement_valeur AS k
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              WHERE  k.type_evenement = N'DIVIDENDE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     AND k.statut = N'VALIDE'
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     AND k.id_titre = e.id_titre
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     AND ISNULL(k.exercice, N'') = ISNULL(e.exercice, N'')))), (N'événements datés d''un jour sans séance, rattachés à la séance de reprise', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               FROM   tenue.evenement_valeur
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               WHERE  id_seance = @reprise))) AS v(point, nombre);