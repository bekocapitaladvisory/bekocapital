/*
  Atlantis ledger reconciliation (read-only, all accounts).

  Question: which Atlantis rows must be replayed into BEKO so that rebuilt cash
  balances and securities positions are right?

  How Atlantis stores things
    dbo.Mouvement      cash ledger          amount = Credit - Debit
    dbo.[Transaction]  securities ledger    quantity = QuantiteCreditee - QuantiteDebitee
    IsDeleted = 1      cancelled row (kept for history, never counted)
    Origine = 'REPORT' / Report = 1
                       carry-forward written on 1 January: restates the balance,
                       it is not a movement
    Mouvement.Origine = 'SOUSCRIPTION' (type SYD)
                       cash hold placed when a subscription is requested; replaced
                       by Origine = 'TRANSACTION' rows when the subscription is booked

  Two ways to compute a balance
    DETAIL    sum of every live detail row since the beginning
    ATLANTIS  last carry-forward + live detail rows of the current year
              (this is what Atlantis displays)

  Run with ./run-reconciliation.sh  ->  output/reconciliation.txt (git-ignored)
*/
SET NOCOUNT ON;

DECLARE @an AS DATE = DATEFROMPARTS(YEAR((SELECT MAX(DateJournee)
                                          FROM   dbo.Journee)), 1, 1);

DECLARE @photo AS DATE = (SELECT MAX(DateJournee)
                          FROM   dbo.Portefeuille);

DECLARE @premiere AS DATE = (SELECT MIN(DateJournee)
                             FROM   dbo.Journee);

DECLARE @photo_le AS DATETIME = (SELECT MAX(DateFermeture)
                                 FROM   dbo.Journee
                                 WHERE  DateJournee = (SELECT MAX(DateJournee)
                                                       FROM   dbo.Portefeuille));

-- Live detail rows ---------------------------------------------------------------
SELECT IdMouvement,
       IdCompte,
       DateOperation,
       DateCreation,
       ISNULL(Credit, 0) - ISNULL(Debit, 0) AS montant
INTO   #mvt
FROM   dbo.Mouvement
WHERE  IsDeleted = 0
       AND ISNULL(Origine, '') NOT IN ('REPORT', 'SOUSCRIPTION');

SELECT IdTransaction,
       IdCompte,
       IdTitre,
       DateOperation,
       DateCreation,
       Origine,
       IdOrigine,
       ISNULL(QuantiteCreditee, 0) - ISNULL(QuantiteDebitee, 0) AS quantite
INTO   #trx
FROM   dbo.[Transaction]
WHERE  IsDeleted = 0
       AND Report = 0;

-- Live carry-forward rows ----------------------------------------------------------
SELECT   IdCompte,
         DateOperation,
         SUM(ISNULL(Credit, 0) - ISNULL(Debit, 0)) AS montant,
         COUNT(*) AS nb
INTO     #ran
FROM     dbo.Mouvement
WHERE    IsDeleted = 0
         AND Origine = 'REPORT'
GROUP BY IdCompte, DateOperation;

SELECT   IdCompte,
         IdTitre,
         DateOperation,
         SUM(ISNULL(QuantiteCreditee, 0) - ISNULL(QuantiteDebitee, 0)) AS quantite,
         COUNT(*) AS nb
INTO     #rep
FROM     dbo.[Transaction]
WHERE    IsDeleted = 0
         AND Report = 1
GROUP BY IdCompte, IdTitre, DateOperation;

PRINT '## 0. Population';

SELECT 'annee courante (dernier report)' AS objet,
       CONVERT (VARCHAR (10), @an, 120) AS valeur
UNION ALL
SELECT 'comptes',
       CAST (COUNT(*) AS VARCHAR)
FROM   dbo.Compte
UNION ALL
SELECT 'mouvements especes vivants (detail)',
       CAST (COUNT(*) AS VARCHAR)
FROM   #mvt
UNION ALL
SELECT 'reports especes vivants',
       CAST (SUM(nb) AS VARCHAR)
FROM   #ran
UNION ALL
SELECT 'blocages de souscription vivants',
       CAST (COUNT(*) AS VARCHAR)
FROM   dbo.Mouvement
WHERE  IsDeleted = 0
       AND Origine = 'SOUSCRIPTION'
UNION ALL
SELECT 'mouvements especes annules',
       CAST (COUNT(*) AS VARCHAR)
FROM   dbo.Mouvement
WHERE  IsDeleted = 1
UNION ALL
SELECT 'transactions titres vivantes (detail)',
       CAST (COUNT(*) AS VARCHAR)
FROM   #trx
UNION ALL
SELECT 'reports titres vivants',
       CAST (SUM(nb) AS VARCHAR)
FROM   #rep
UNION ALL
SELECT 'transactions titres annulees',
       CAST (COUNT(*) AS VARCHAR)
FROM   dbo.[Transaction]
WHERE  IsDeleted = 1;

/* ---------------------------------------------------------------------------------
   1. Are the carry-forwards consistent with the detail before them ?
   --------------------------------------------------------------------------------- */
SELECT r.IdCompte,
       r.DateOperation,
       r.nb,
       r.montant AS report,
       ISNULL((SELECT SUM(m.montant)
               FROM   #mvt AS m
               WHERE  m.IdCompte = r.IdCompte
                      AND m.DateOperation < r.DateOperation), 0) AS avant
INTO   #c1
FROM   #ran AS r;

PRINT '## 1a. ESPECES - chaque report annuel vs somme du detail anterieur';

SELECT   YEAR(DateOperation) AS annee,
         COUNT(*) AS reports,
         SUM(CASE WHEN nb > 1 THEN 1 ELSE 0 END) AS doublons,
         SUM(CASE WHEN ABS(report - avant) < 0.005 THEN 1 ELSE 0 END) AS egal,
         SUM(CASE WHEN ABS(report - avant) >= 0.005 THEN 1 ELSE 0 END) AS ecart
FROM     #c1
GROUP BY YEAR(DateOperation)
ORDER BY 1;

SELECT   IdCompte,
         DateOperation,
         CAST (report AS DECIMAL (20, 2)) AS report,
         CAST (avant AS DECIMAL (20, 2)) AS detail_anterieur,
         CAST (report - avant AS DECIMAL (20, 2)) AS ecart
FROM     #c1
WHERE    ABS(report - avant) >= 0.005
ORDER BY IdCompte, DateOperation;

SELECT r.IdCompte,
       r.IdTitre,
       r.DateOperation,
       r.nb,
       r.quantite AS report,
       ISNULL((SELECT SUM(t.quantite)
               FROM   #trx AS t
               WHERE  t.IdCompte = r.IdCompte
                      AND t.IdTitre = r.IdTitre
                      AND t.DateOperation < r.DateOperation), 0) AS avant
INTO   #c1t
FROM   #rep AS r;

PRINT '## 1b. TITRES - chaque report annuel vs somme du detail anterieur';

SELECT   YEAR(DateOperation) AS annee,
         COUNT(*) AS reports,
         SUM(CASE WHEN nb > 1 THEN 1 ELSE 0 END) AS doublons,
         SUM(CASE WHEN report = avant THEN 1 ELSE 0 END) AS egal,
         SUM(CASE WHEN report <> avant THEN 1 ELSE 0 END) AS ecart
FROM     #c1t
GROUP BY YEAR(DateOperation)
ORDER BY 1;

SELECT   IdCompte,
         IdTitre,
         DateOperation,
         report,
         avant AS detail_anterieur,
         report - avant AS ecart
FROM     #c1t
WHERE    report <> avant
ORDER BY IdCompte, IdTitre, DateOperation;

/* ---------------------------------------------------------------------------------
   2. Cash: DETAIL and ATLANTIS computations vs the balance stored on the account
   --------------------------------------------------------------------------------- */
SELECT c.IdCompte,
       cc.Code AS categorie,
       ce.Libelle AS etat,
       ISNULL(c.SoldeApparent, 0) AS solde_compte,
       ISNULL((SELECT SUM(m.montant)
               FROM   #mvt AS m
               WHERE  m.IdCompte = c.IdCompte), 0) AS detail,
       ISNULL((SELECT SUM(m.montant)
               FROM   #mvt AS m
               WHERE  m.IdCompte = c.IdCompte
                      AND m.DateOperation < @an), 0) AS detail_avant,
       ISNULL((SELECT SUM(m.montant)
               FROM   #mvt AS m
               WHERE  m.IdCompte = c.IdCompte
                      AND m.DateOperation >= @an), 0) AS detail_annee,
       (SELECT SUM(r.montant)
        FROM   #ran AS r
        WHERE  r.IdCompte = c.IdCompte
               AND r.DateOperation = @an) AS report_annee,
       (SELECT COUNT(*)
        FROM   #mvt AS m
        WHERE  m.IdCompte = c.IdCompte
               AND m.DateOperation < @an
               AND m.DateCreation >= @an) AS lignes_anterieures_saisies_apres
INTO   #c2
FROM   dbo.Compte AS c
       LEFT OUTER JOIN
       dbo.CategorieCompte AS cc
       ON cc.IdCategorieCompte = c.IdCategorieCompte
       LEFT OUTER JOIN
       dbo.CompteEtat AS ce
       ON ce.IdEtatCompte = c.IdEtatCompte;

PRINT '## 2a. ESPECES - calcul ATLANTIS (report annee + detail annee) vs Compte.SoldeApparent';

SELECT COUNT(*) AS comptes,
       SUM(CASE WHEN ABS(ISNULL(report_annee, 0) + detail_annee - solde_compte) < 0.005 THEN 1 ELSE 0 END) AS egal,
       SUM(CASE WHEN ABS(ISNULL(report_annee, 0) + detail_annee - solde_compte) >= 0.005 THEN 1 ELSE 0 END) AS ecart
FROM   #c2;

PRINT '## 2b. ESPECES - calcul DETAIL (tout le detail vivant) vs Compte.SoldeApparent';

SELECT COUNT(*) AS comptes,
       SUM(CASE WHEN ABS(detail - solde_compte) < 0.005 THEN 1 ELSE 0 END) AS egal,
       SUM(CASE WHEN ABS(detail - solde_compte) >= 0.005 THEN 1 ELSE 0 END) AS ecart,
       CAST (SUM(solde_compte) AS DECIMAL (20, 2)) AS total_atlantis,
       CAST (SUM(detail) AS DECIMAL (20, 2)) AS total_detail
FROM   #c2;

PRINT '## 2c. ESPECES - comptes ou DETAIL <> ATLANTIS (a trancher par BEKO)';

SELECT   IdCompte,
         categorie,
         etat,
         CAST (detail AS DECIMAL (20, 2)) AS solde_detail,
         CAST (solde_compte AS DECIMAL (20, 2)) AS solde_atlantis,
         CAST (detail - solde_compte AS DECIMAL (20, 2)) AS ecart,
         CAST (detail_avant AS DECIMAL (20, 2)) AS detail_avant_annee,
         CASE WHEN report_annee IS NULL THEN 'absent' ELSE CAST (CAST (report_annee AS DECIMAL (20, 2)) AS VARCHAR (30)) END AS report_annee,
         lignes_anterieures_saisies_apres
FROM     #c2
WHERE    ABS(detail - solde_compte) >= 0.005
ORDER BY ABS(detail - solde_compte) DESC;

/* ---------------------------------------------------------------------------------
   3. Securities: DETAIL vs ATLANTIS computation
   --------------------------------------------------------------------------------- */
SELECT   IdCompte,
         IdTitre,
         SUM(quantite) AS q,
         SUM(CASE WHEN DateOperation < @an THEN quantite ELSE 0 END) AS q_avant,
         SUM(CASE WHEN DateOperation >= @an THEN quantite ELSE 0 END) AS q_annee,
         SUM(CASE WHEN DateOperation < @an
                       AND DateCreation >= @an THEN 1 ELSE 0 END) AS lignes_tardives
INTO     #pos_detail
FROM     #trx
GROUP BY IdCompte, IdTitre;

SELECT ISNULL(d.IdCompte, r.IdCompte) AS IdCompte,
       ISNULL(d.IdTitre, r.IdTitre) AS IdTitre,
       ISNULL(d.q, 0) AS detail,
       ISNULL(d.q_annee, 0) + ISNULL(r.quantite, 0) AS atlantis,
       ISNULL(d.q_avant, 0) AS detail_avant,
       r.quantite AS report_annee,
       ISNULL(d.lignes_tardives, 0) AS lignes_tardives
INTO   #c3
FROM   #pos_detail AS d
       FULL OUTER JOIN
       (SELECT IdCompte,
               IdTitre,
               quantite
        FROM   #rep
        WHERE  DateOperation = @an) AS r
       ON r.IdCompte = d.IdCompte
          AND r.IdTitre = d.IdTitre;

PRINT '## 3a. TITRES - calcul DETAIL vs calcul ATLANTIS (report annee + detail annee)';

SELECT COUNT(*) AS lignes,
       SUM(CASE WHEN detail = atlantis THEN 1 ELSE 0 END) AS egal,
       SUM(CASE WHEN detail <> atlantis THEN 1 ELSE 0 END) AS ecart
FROM   #c3
WHERE  detail <> 0
       OR atlantis <> 0;

PRINT '## 3b. TITRES - lignes ou DETAIL <> ATLANTIS (a trancher par BEKO)';

SELECT   x.IdCompte,
         cc.Code AS categorie,
         x.IdTitre,
         tt.CodeTypeTitre AS type_titre,
         x.detail AS quantite_detail,
         x.atlantis AS quantite_atlantis,
         x.detail - x.atlantis AS ecart,
         x.detail_avant AS detail_avant_annee,
         CASE WHEN x.report_annee IS NULL THEN 'absent' ELSE CAST (x.report_annee AS VARCHAR (20)) END AS report_annee,
         x.lignes_tardives AS lignes_anterieures_saisies_apres
FROM     #c3 AS x
         INNER JOIN
         dbo.Compte AS c
         ON c.IdCompte = x.IdCompte
         LEFT OUTER JOIN
         dbo.CategorieCompte AS cc
         ON cc.IdCategorieCompte = c.IdCategorieCompte
         LEFT OUTER JOIN
         dbo.Titre AS ti
         ON ti.IdTitre = x.IdTitre
         LEFT OUTER JOIN
         dbo.TypeTitre AS tt
         ON tt.IdTypeTitre = ti.IdTypeTitre
WHERE    x.detail <> x.atlantis
ORDER BY x.IdCompte, x.IdTitre;

/* ---------------------------------------------------------------------------------
   4. Independent check: quantities Atlantis used when it paid events
   --------------------------------------------------------------------------------- */
SELECT dc.IdDividende,
       dc.IdCompte,
       d.IdTitre,
       dc.Quantite AS q_evenement,
       ISNULL((SELECT SUM(t.quantite)
               FROM   #trx AS t
               WHERE  t.IdCompte = dc.IdCompte
                      AND t.IdTitre = d.IdTitre
                      AND t.DateOperation <= d.DateDetachementCoupon), 0) AS q_detail,
       ISNULL((SELECT SUM(t.quantite)
               FROM   #trx AS t
               WHERE  t.IdCompte = dc.IdCompte
                      AND t.IdTitre = d.IdTitre
                      AND t.DateOperation >= DATEFROMPARTS(YEAR(d.DateDetachementCoupon), 1, 1)
                      AND t.DateOperation <= d.DateDetachementCoupon), 0) + ISNULL((SELECT SUM(r.quantite)
                                                                                    FROM   #rep AS r
                                                                                    WHERE  r.IdCompte = dc.IdCompte
                                                                                           AND r.IdTitre = d.IdTitre
                                                                                           AND r.DateOperation = DATEFROMPARTS(YEAR(d.DateDetachementCoupon), 1, 1)), 0) AS q_atlantis
INTO   #c4
FROM   dbo.DividendeCompte AS dc
       INNER JOIN
       dbo.Dividendes AS d
       ON d.IdDividende = dc.IdDividende
WHERE  dc.IsDeleted = 0
       AND d.IsDeleted = 0
       AND dc.Etat = N'Validé';

PRINT '## 4a. DIVIDENDES payes - quantite retenue vs position a la date de detachement';

SELECT COUNT(*) AS lignes,
       SUM(q_evenement) AS quantite_payee,
       SUM(CASE WHEN q_evenement = q_detail THEN 1 ELSE 0 END) AS egal_calcul_detail,
       SUM(CASE WHEN q_evenement = q_atlantis THEN 1 ELSE 0 END) AS egal_calcul_atlantis,
       SUM(q_detail) AS quantite_selon_detail,
       SUM(q_atlantis) AS quantite_selon_atlantis
FROM   #c4;

SELECT   IdDividende,
         IdCompte,
         IdTitre,
         q_evenement AS quantite_payee,
         q_detail AS selon_detail,
         q_atlantis AS selon_atlantis
FROM     #c4
WHERE    q_evenement <> q_detail
ORDER BY IdCompte;

SELECT rc.IdRemboursementEcheance,
       rc.IdCompte,
       t.IdTitre,
       t.DateOperation,
       rc.QuantiteAvant,
       rc.QuantiteApres,
       -t.quantite AS amortie,
       ISNULL((SELECT SUM(x.quantite)
               FROM   #trx AS x
               WHERE  x.IdCompte = t.IdCompte
                      AND x.IdTitre = t.IdTitre
                      AND (x.DateOperation < t.DateOperation
                           OR (x.DateOperation = t.DateOperation
                               AND x.IdTransaction < t.IdTransaction))), 0) AS q_detail_avant
INTO   #c4r
FROM   dbo.RemboursementEcheanceCompte AS rc
       INNER JOIN
       #trx AS t
       ON t.Origine = 'REMBOURSEMENTECHEANCE'
          AND t.IdOrigine = rc.IdRemboursementEcheance
          AND t.IdCompte = rc.IdCompte
WHERE  rc.IsDeleted = 0;

PRINT '## 4b. REMBOURSEMENTS avec amortissement - quantite avant retenue vs position detail juste avant';

SELECT COUNT(*) AS lignes,
       SUM(CASE WHEN QuantiteAvant = q_detail_avant THEN 1 ELSE 0 END) AS egal,
       SUM(CASE WHEN QuantiteAvant <> q_detail_avant THEN 1 ELSE 0 END) AS ecart
FROM   #c4r;

SELECT   IdRemboursementEcheance,
         IdCompte,
         IdTitre,
         DateOperation,
         QuantiteAvant AS quantite_avant_atlantis,
         q_detail_avant,
         amortie
FROM     #c4r
WHERE    QuantiteAvant <> q_detail_avant
ORDER BY IdCompte, IdTitre;

/* ---------------------------------------------------------------------------------
   5. Subscription holds still live
   --------------------------------------------------------------------------------- */
PRINT '## 5. BLOCAGES de souscription vivants (exclus des soldes)';

SELECT   m.IdMouvement,
         m.IdCompte,
         m.DateOperation,
         CAST (m.Debit AS DECIMAL (20, 2)) AS montant_bloque,
         s.Etat AS etat_souscription,
         sc.Etat AS etat_ligne_client,
         (SELECT COUNT(*)
          FROM   #trx AS t
          WHERE  t.Origine = 'SOUSCRIPTION'
                 AND t.IdOrigine = m.IdOrigine) AS transaction_comptabilisee,
         CASE WHEN s.Etat = N'Annulé' THEN 'blocage orphelin (souscription annulee)' WHEN EXISTS (SELECT 1
                                                                                                  FROM   #trx AS t
                                                                                                  WHERE  t.Origine = 'SOUSCRIPTION'
                                                                                                         AND t.IdOrigine = m.IdOrigine) THEN 'blocage orphelin (souscription deja comptabilisee)' ELSE 'souscription en attente : a reprendre comme operation en cours' END AS lecture
FROM     dbo.Mouvement AS m
         LEFT OUTER JOIN
         dbo.SouscriptionCompte AS sc
         ON sc.IdSouscriptionCompte = m.IdOrigine
         LEFT OUTER JOIN
         dbo.Souscription AS s
         ON s.IdSouscription = sc.IdSouscription
WHERE    m.IsDeleted = 0
         AND m.Origine = 'SOUSCRIPTION'
ORDER BY m.DateOperation;

/* ---------------------------------------------------------------------------------
   6. Structure of the detail
   --------------------------------------------------------------------------------- */
SELECT t.IdTransaction,
       t.Origine,
       (SELECT COUNT(*)
        FROM   dbo.Mouvement AS m
        WHERE  m.IsDeleted = 0
               AND m.IdCompte = t.IdCompte
               AND m.IdOrigine = t.IdTransaction
               AND m.Origine IN ('TRANSACTION', t.Origine)) AS nb_mvt
INTO   #c6
FROM   #trx AS t;

PRINT '## 6a. Transactions titres vivantes : jambe especes presente ?';

SELECT   Origine,
         COUNT(*) AS transactions,
         SUM(CASE WHEN nb_mvt > 0 THEN 1 ELSE 0 END) AS avec_mouvement_especes,
         SUM(CASE WHEN nb_mvt = 0 THEN 1 ELSE 0 END) AS sans_mouvement_especes
FROM     #c6
GROUP BY Origine
ORDER BY 2 DESC;

PRINT '## 6b. Mouvements especes vivants par origine et type';

SELECT   m.Origine,
         tm.Code AS type_mouvement,
         COUNT(*) AS nb,
         CAST (SUM(ISNULL(m.Credit, 0)) AS DECIMAL (20, 2)) AS credit,
         CAST (SUM(ISNULL(m.Debit, 0)) AS DECIMAL (20, 2)) AS debit
FROM     dbo.Mouvement AS m
         LEFT OUTER JOIN
         dbo.TypeMouvement AS tm
         ON tm.IdTypeMouvement = m.IdTypeMouvement
WHERE    m.IsDeleted = 0
         AND ISNULL(m.Origine, '') NOT IN ('REPORT', 'SOUSCRIPTION')
GROUP BY m.Origine, tm.Code
ORDER BY m.Origine, tm.Code;

PRINT '## 6c. Dates : operations hors seance et saisies tardives';

SELECT 'mouvements especes' AS objet,
       COUNT(*) AS lignes,
       SUM(CASE WHEN m.DateOperation < @premiere THEN 1 ELSE 0 END) AS avant_premiere_seance,
       SUM(CASE WHEN j.DateJournee IS NULL THEN 1 ELSE 0 END) AS date_sans_seance,
       SUM(CASE WHEN DATEDIFF(day, m.DateOperation, m.DateCreation) > 30 THEN 1 ELSE 0 END) AS saisie_plus_30j_apres,
       SUM(CASE WHEN YEAR(m.DateCreation) > YEAR(m.DateOperation) THEN 1 ELSE 0 END) AS saisie_annee_suivante
FROM   #mvt AS m
       LEFT OUTER JOIN
       dbo.Journee AS j
       ON j.DateJournee = m.DateOperation
UNION ALL
SELECT 'transactions titres',
       COUNT(*),
       SUM(CASE WHEN t.DateOperation < @premiere THEN 1 ELSE 0 END),
       SUM(CASE WHEN j.DateJournee IS NULL THEN 1 ELSE 0 END),
       SUM(CASE WHEN DATEDIFF(day, t.DateOperation, t.DateCreation) > 30 THEN 1 ELSE 0 END),
       SUM(CASE WHEN YEAR(t.DateCreation) > YEAR(t.DateOperation) THEN 1 ELSE 0 END)
FROM   #trx AS t
       LEFT OUTER JOIN
       dbo.Journee AS j
       ON j.DateJournee = t.DateOperation;

/* ---------------------------------------------------------------------------------
   7. Last Portefeuille snapshot (indicative: taken before many late entries)
   --------------------------------------------------------------------------------- */
SELECT   IdCompte,
         IdTitre,
         SUM(Quantite) AS quantite
INTO     #photo
FROM     dbo.Portefeuille
WHERE    DateJournee = @photo
GROUP BY IdCompte, IdTitre;

SELECT ISNULL(d.IdCompte, p.IdCompte) AS IdCompte,
       ISNULL(d.IdTitre, p.IdTitre) AS IdTitre,
       ISNULL(d.q, 0) AS detail,
       ISNULL(p.quantite, 0) AS photo
INTO   #c7
FROM   (SELECT   IdCompte,
                 IdTitre,
                 SUM(quantite) AS q
        FROM     #trx
        WHERE    DateOperation <= @photo
        GROUP BY IdCompte, IdTitre) AS d
       FULL OUTER JOIN
       #photo AS p
       ON p.IdCompte = d.IdCompte
          AND p.IdTitre = d.IdTitre;

PRINT '## 7. TITRES - calcul DETAIL a la date de la derniere photographie Portefeuille (indicatif)';

SELECT @photo AS date_photo,
       CONVERT (VARCHAR (10), @photo_le, 120) AS seance_cloturee_le,
       (SELECT COUNT(*)
        FROM   dbo.Journee
        WHERE  DateJournee > @photo) AS seances_sans_photo,
       COUNT(*) AS lignes,
       SUM(CASE WHEN detail = photo THEN 1 ELSE 0 END) AS egal,
       SUM(CASE WHEN detail <> photo THEN 1 ELSE 0 END) AS ecart,
       (SELECT COUNT(*)
        FROM   #trx
        WHERE  DateOperation <= @photo
               AND DateCreation > @photo_le) AS transactions_saisies_apres_la_photo
FROM   #c7
WHERE  (detail <> 0
        OR photo <> 0)
       AND IdCompte IN (SELECT IdCompte
                        FROM   #photo);

/* ---------------------------------------------------------------------------------
   8. Three accounts in full (no names) : one clean, one with an orphan hold,
      one with entries keyed after the carry-forward
   --------------------------------------------------------------------------------- */
PRINT '## 8a. Trois comptes - grand livre especes (lignes vivantes)';

SELECT   m.IdCompte,
         m.IdMouvement,
         m.DateOperation,
         CONVERT (VARCHAR (10), m.DateCreation, 120) AS saisi_le,
         tm.Code AS type_mouvement,
         m.Origine,
         CAST (ISNULL(m.Credit, 0) - ISNULL(m.Debit, 0) AS DECIMAL (20, 2)) AS montant,
         CASE WHEN m.Origine = 'REPORT' THEN 'report (controle)' WHEN m.Origine = 'SOUSCRIPTION' THEN 'blocage (exclu)' ELSE 'detail' END AS role
FROM     dbo.Mouvement AS m
         LEFT OUTER JOIN
         dbo.TypeMouvement AS tm
         ON tm.IdTypeMouvement = m.IdTypeMouvement
WHERE    m.IsDeleted = 0
         AND m.IdCompte IN (2, 18, 60)
ORDER BY m.IdCompte, m.DateOperation, m.IdMouvement;

PRINT '## 8b. Trois comptes - grand livre titres (lignes vivantes)';

SELECT   t.IdCompte,
         t.IdTransaction,
         t.IdTitre,
         t.DateOperation,
         CONVERT (VARCHAR (10), t.DateCreation, 120) AS saisi_le,
         t.Origine,
         ISNULL(t.QuantiteCreditee, 0) - ISNULL(t.QuantiteDebitee, 0) AS quantite,
         CASE WHEN t.Report = 1 THEN 'report (controle)' ELSE 'detail' END AS role
FROM     dbo.[Transaction] AS t
WHERE    t.IsDeleted = 0
         AND t.IdCompte IN (2, 18, 60)
ORDER BY t.IdCompte, t.IdTitre, t.DateOperation, t.IdTransaction;

PRINT '## 8c. Trois comptes - resultat';

SELECT   c.IdCompte,
         CAST (c.detail AS DECIMAL (20, 2)) AS especes_detail,
         CAST (c.solde_compte AS DECIMAL (20, 2)) AS especes_atlantis,
         (SELECT SUM(x.detail)
          FROM   #c3 AS x
          WHERE  x.IdCompte = c.IdCompte) AS titres_detail,
         (SELECT SUM(x.atlantis)
          FROM   #c3 AS x
          WHERE  x.IdCompte = c.IdCompte) AS titres_atlantis
FROM     #c2 AS c
WHERE    c.IdCompte IN (2, 18, 60)
ORDER BY c.IdCompte;

/* ---------------------------------------------------------------------------------
   9. Migration regularisations (decision of 13 Nov 2026: BEKO opens on the figures
      Atlantis displays). One entry per gap, dated on the last carry-forward date:
        regularisation = last carry-forward (0 if absent) - detail before that date
      so that, from that date on, detail + regularisation = what Atlantis displays.
   --------------------------------------------------------------------------------- */
SELECT IdCompte,
       CAST (NULL AS BIGINT) AS IdTitre,
       'ESPECES' AS nature,
       CAST (ISNULL(report_annee, 0) - detail_avant AS DECIMAL (20, 2)) AS regularisation,
       CASE WHEN report_annee IS NULL THEN 'report absent' ELSE 'report different du detail' END AS cause
INTO   #regul
FROM   #c2
WHERE  ABS(ISNULL(report_annee, 0) - detail_avant) >= 0.005
UNION ALL
SELECT IdCompte,
       IdTitre,
       'TITRES',
       CAST (ISNULL(report_annee, 0) - detail_avant AS DECIMAL (20, 2)),
       CASE WHEN report_annee IS NULL THEN 'report absent' ELSE 'report different du detail' END
FROM   #c3
WHERE  ISNULL(report_annee, 0) <> detail_avant;

PRINT '## 9a. REGULARISATIONS DE REPRISE - synthese';

SELECT CONVERT (VARCHAR (10), @an, 120) AS date_regularisation,
       (SELECT COUNT(DISTINCT IdCompte)
        FROM   #regul) AS comptes_concernes,
       SUM(CASE WHEN nature = 'ESPECES' THEN 1 ELSE 0 END) AS ecritures_especes,
       SUM(CASE WHEN nature = 'TITRES' THEN 1 ELSE 0 END) AS ecritures_titres,
       SUM(CASE WHEN nature = 'ESPECES' THEN regularisation ELSE 0 END) AS total_especes,
       SUM(CASE WHEN nature = 'ESPECES' THEN ABS(regularisation) ELSE 0 END) AS total_especes_valeur_absolue
FROM   #regul;

PRINT '## 9b. REGULARISATIONS DE REPRISE - ecritures a passer';

SELECT   nature,
         IdCompte,
         IdTitre,
         regularisation,
         cause
FROM     #regul
ORDER BY nature, IdCompte, IdTitre;

PRINT '## 9c. Controle : detail + regularisation = chiffre affiche par Atlantis';

SELECT 'especes (Compte.SoldeApparent)' AS controle,
       COUNT(*) AS lignes,
       SUM(CASE WHEN ABS(c.detail + ISNULL(r.regularisation, 0) - c.solde_compte) < 0.005 THEN 1 ELSE 0 END) AS egal,
       SUM(CASE WHEN ABS(c.detail + ISNULL(r.regularisation, 0) - c.solde_compte) >= 0.005 THEN 1 ELSE 0 END) AS ecart
FROM   #c2 AS c
       LEFT OUTER JOIN
       #regul AS r
       ON r.nature = 'ESPECES'
          AND r.IdCompte = c.IdCompte
UNION ALL
SELECT 'titres (report annee + detail annee)',
       COUNT(*),
       SUM(CASE WHEN x.detail + ISNULL(r.regularisation, 0) = x.atlantis THEN 1 ELSE 0 END),
       SUM(CASE WHEN x.detail + ISNULL(r.regularisation, 0) <> x.atlantis THEN 1 ELSE 0 END)
FROM   #c3 AS x
       LEFT OUTER JOIN
       #regul AS r
       ON r.nature = 'TITRES'
          AND r.IdCompte = x.IdCompte
          AND r.IdTitre = x.IdTitre
WHERE  x.detail <> 0
       OR x.atlantis <> 0;