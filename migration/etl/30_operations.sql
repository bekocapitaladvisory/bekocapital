-- Reprise Atlantis → Beko, passe 3 : opérations, mouvements titres et espèces, frais, règlements, validations,
-- blocages de souscription en attente.
-- Lecture seule sur AtlantisBeko. Règle de reprise : docs/RAPPROCHEMENT_ATLANTIS.md §6.
--
-- Lignes rejouées
--   espèces : Mouvement vivant (IsDeleted = 0), hors reports (Origine REPORT) et blocages (Origine SOUSCRIPTION) ;
--   titres  : Transaction vivante (IsDeleted = 0), hors reports (Report = 1).
--   Les reports ne sont pas des mouvements : ils servent de contrôle (31_regularisations.sql).
--   Les lignes annulées ne sont pas rejouées.
--
-- Une opération Beko =
--   une transaction titres et ses mouvements espèces (Mouvement.IdOrigine = Transaction.IdTransaction, même compte,
--   Mouvement.Origine = 'TRANSACTION' ou l'origine de la transaction) ;
--   ou un mouvement espèces seul (apport, retrait, dividende, intérêts, droits de garde, virement de compte à compte).
--
-- Séance : celle du jour de l'opération. Si Atlantis n'a pas de séance ce jour-là, la séance de reprise ;
--   l'opération garde sa date d'opération, sa date de valeur et sa date de saisie.
-- Numéro : ATL-T-<numéro Atlantis> pour une transaction, ATL-M-<numéro Atlantis> pour un mouvement seul
--   (les deux numérotations d'Atlantis se chevauchent).
-- Frais : repris tels qu'Atlantis les a comptabilisés, sans recalcul. La colonne « TOB » d'Atlantis est la TVA.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @reprise AS BIGINT = (SELECT id
                              FROM   tenue.seance
                              WHERE  est_seance_reprise = 1);

IF @reprise IS NULL
  BEGIN
    RAISERROR (N'Séance de reprise absente : exécuter 12_securite_seances.sql.', 16, 1);
    RETURN;
  END

-- Lignes Atlantis rejouées ----------------------------------------------------------------------------
SELECT m.IdMouvement,
       m.IdCompte,
       m.IdTypeMouvement,
       m.IdOrigine,
       m.Origine,
       m.CodeMouvement,
       m.Sens,
       m.Montant,
       m.DateOperation,
       m.DateValeur,
       m.DateEffet
INTO   #m
FROM   AtlantisBeko.dbo.Mouvement AS m
WHERE  m.IsDeleted = 0
       AND ISNULL(m.Origine, '') NOT IN ('REPORT', 'SOUSCRIPTION');

SELECT t.IdTransaction,
       t.IdCompte,
       t.Origine
INTO   #t
FROM   AtlantisBeko.dbo.[Transaction] AS t
WHERE  t.IsDeleted = 0
       AND t.Report = 0;

-- Rattachement d'un mouvement espèces à sa transaction.
SELECT m.IdMouvement,
       t.IdTransaction
INTO   #lien
FROM   #m AS m
       INNER JOIN
       #t AS t
       ON t.IdTransaction = m.IdOrigine
          AND t.IdCompte = m.IdCompte
          AND m.Origine IN ('TRANSACTION', t.Origine);

IF EXISTS (SELECT   1
           FROM     #lien
           GROUP BY IdMouvement
           HAVING   COUNT(*) > 1)
  BEGIN
    RAISERROR (N'Un mouvement espèces se rattache à plusieurs transactions : règle de regroupement à revoir.', 16, 1);
    RETURN;
  END

IF EXISTS (SELECT 1
           FROM   #m AS m
           WHERE  NOT EXISTS (SELECT 1
                              FROM   tenue.compte_especes AS ce
                              WHERE  ce.legacy_id_atlantis = m.IdCompte))
   OR EXISTS (SELECT 1
              FROM   #t AS t
              WHERE  NOT EXISTS (SELECT 1
                                 FROM   tenue.compte_titre AS ct
                                 WHERE  ct.legacy_id_atlantis = t.IdCompte))
   OR EXISTS (SELECT 1
              FROM   AtlantisBeko.dbo.[Transaction] AS x
                     INNER JOIN
                     #t AS t
                     ON t.IdTransaction = x.IdTransaction
              WHERE  NOT EXISTS (SELECT 1
                                 FROM   referentiel.titre AS ti
                                 WHERE  ti.legacy_id_atlantis = x.IdTitre))
  BEGIN
    RAISERROR (N'Des lignes à rejouer portent sur un compte ou un titre non repris.', 16, 1);
    RETURN;
  END

BEGIN TRANSACTION;

-- 1. Opérations portées par une transaction titres -----------------------------------------------------
INSERT tenue.operation (
  numero,
  id_type_operation,
  id_seance,
  date_operation,
  date_valeur,
  date_effet,
  statut,
  libelle,
  reference,
  id_compte_titre,
  id_compte_especes,
  id_titre,
  quantite,
  prix,
  montant_brut,
  interets_courus,
  total_frais,
  montant_net,
  code_devise,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT   N'ATL-T-' + LTRIM(RTRIM(x.Numero)),
         ty.id,
         ISNULL(se.id, @reprise),
         x.DateOperation,
         x.DateValeur,
         x.DateEffet,
         N'VALIDEE',
         NULLIF (LTRIM(RTRIM(x.Libelle)), ''),
         NULLIF (LTRIM(RTRIM(x.Reference)), ''),
         ct.id,
         CASE WHEN EXISTS (SELECT 1
                           FROM   #lien AS l
                           WHERE  l.IdTransaction = x.IdTransaction) THEN ce.id END,
         ti.id,
         x.Quantite,
         NULLIF (x.Cours, 0),
         NULLIF (x.Montant, 0),
         COALESCE (NULLIF (x.InteretsCourus, 0), NULLIF (x.CouponCouru, 0)),
         NULLIF (ISNULL(x.FraisCourtage, 0) + ISNULL(x.FraisTob, 0) + ISNULL(x.FraisCSS, 0) + ISNULL(x.FraisIRVM, 0) + ISNULL(x.CommissionBrvm, 0) + ISNULL(x.CommissionDcbr, 0), 0),
         NULLIF (x.MontantTotal, 0),
         N'XAF',
         N'Transaction',
         x.IdTransaction,
         CAST (x.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (x.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.[Transaction] AS x
         INNER JOIN
         #t AS t
         ON t.IdTransaction = x.IdTransaction
         INNER JOIN
         tenue.compte_titre AS ct
         ON ct.legacy_id_atlantis = x.IdCompte
         INNER JOIN
         tenue.compte_especes AS ce
         ON ce.legacy_id_atlantis = x.IdCompte
         INNER JOIN
         referentiel.titre AS ti
         ON ti.legacy_id_atlantis = x.IdTitre
         INNER JOIN
         referentiel.type_operation AS ty
         ON ty.code = CASE WHEN x.Origine = 'SOUSCRIPTION' THEN N'SOUS' WHEN x.Origine = 'REMBOURSEMENTECHEANCE' THEN N'REC' WHEN x.Origine = 'REMBOURSEMENTBON' THEN N'REB' WHEN x.Origine = 'TRANSFERT' THEN N'TRT' WHEN ISNULL(x.QuantiteCreditee, 0) > 0 THEN N'ACH' ELSE N'VTT' END
         LEFT OUTER JOIN
         tenue.seance AS se
         ON se.date_seance = x.DateOperation
            AND se.est_seance_reprise = 0
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = x.CreatedBy
ORDER BY x.DateOperation, x.IdTransaction;

INSERT tenue.mouvement_titre (
  id_operation,
  id_seance,
  id_compte_titre,
  id_titre,
  sens,
  quantite,
  prix_unitaire,
  date_valeur,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT   o.id,
         o.id_seance,
         o.id_compte_titre,
         o.id_titre,
         CASE WHEN ISNULL(x.QuantiteCreditee, 0) > 0 THEN N'CREDIT' ELSE N'DEBIT' END,
         ISNULL(x.QuantiteCreditee, 0) + ISNULL(x.QuantiteDebitee, 0),
         NULLIF (x.Cours, 0),
         x.DateValeur,
         x.IdTransaction,
         o.cree_le,
         o.cree_par
FROM     tenue.operation AS o
         INNER JOIN
         AtlantisBeko.dbo.[Transaction] AS x
         ON x.IdTransaction = o.legacy_id_atlantis
WHERE    o.legacy_table_atlantis = N'Transaction'
ORDER BY o.id;

-- Frais d'une transaction : une ligne par nature, pour les montants non nuls.
INSERT tenue.operation_frais (
  id_operation,
  nature_frais,
  base,
  taux,
  montant,
  cree_par
)
SELECT o.id,
       f.nature,
       NULLIF (x.Montant, 0),
       NULLIF (f.taux, 0),
       f.montant,
       N'reprise_atlantis'
FROM   tenue.operation AS o
       INNER JOIN
       AtlantisBeko.dbo.[Transaction] AS x
       ON x.IdTransaction = o.legacy_id_atlantis
       CROSS APPLY (VALUES (N'COURTAGE', x.FraisCourtage, x.TauxFraisCourtage), (N'TVA', x.FraisTob, x.TauxTob), (N'CSS', x.FraisCSS, x.TauxCSS), (N'IRCM', x.FraisIRVM, x.TauxIRVM), (N'BVMAC', x.CommissionBrvm, x.TauxCommissionBrvm), (N'DCU', x.CommissionDcbr, x.TauxCommissionDcbr)) AS f(nature, montant, taux)
WHERE  o.legacy_table_atlantis = N'Transaction'
       AND ISNULL(f.montant, 0) <> 0;

-- 2. Opérations portées par un mouvement espèces seul --------------------------------------------------
INSERT tenue.operation (
  numero,
  id_type_operation,
  id_seance,
  date_operation,
  date_valeur,
  date_effet,
  statut,
  libelle,
  numero_piece,
  reference,
  id_compte_titre,
  id_compte_especes,
  montant_brut,
  montant_net,
  code_devise,
  force,
  force_par,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT   N'ATL-M-' + LTRIM(RTRIM(x.Numero)),
         ty.id,
         ISNULL(se.id, @reprise),
         x.DateOperation,
         x.DateValeur,
         x.DateEffet,
         N'VALIDEE',
         NULLIF (LTRIM(RTRIM(x.Libelle)), ''),
         NULLIF (LTRIM(RTRIM(x.NumeroPiece)), ''),
         NULLIF (LTRIM(RTRIM(x.Reference)), ''),
         ce.id_compte_titre,
         ce.id,
         x.Montant,
         x.Montant,
         N'XAF',
         IIF (ISNULL(x.EstForce, 0) = 1
              AND uf.id IS NOT NULL, 1, 0),
         CASE WHEN ISNULL(x.EstForce, 0) = 1 THEN uf.id END,
         N'Mouvement',
         x.IdMouvement,
         CAST (x.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (x.CreatedBy AS NVARCHAR (20)))
FROM     AtlantisBeko.dbo.Mouvement AS x
         INNER JOIN
         #m AS m
         ON m.IdMouvement = x.IdMouvement
         INNER JOIN
         tenue.compte_especes AS ce
         ON ce.legacy_id_atlantis = x.IdCompte
         INNER JOIN
         referentiel.type_operation AS ty
         ON ty.legacy_table_atlantis = N'TypeMouvement'
            AND ty.legacy_id_atlantis = x.IdTypeMouvement
         LEFT OUTER JOIN
         tenue.seance AS se
         ON se.date_seance = x.DateOperation
            AND se.est_seance_reprise = 0
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = x.CreatedBy
         LEFT OUTER JOIN
         securite.utilisateur AS uf
         ON uf.legacy_table_atlantis = N'Utilisateur'
            AND uf.legacy_id_atlantis = x.ForcerPar
WHERE    NOT EXISTS (SELECT 1
                     FROM   #lien AS l
                     WHERE  l.IdMouvement = x.IdMouvement)
ORDER BY x.DateOperation, x.IdMouvement;

-- 3. Mouvements espèces --------------------------------------------------------------------------------
-- composante : ce que porte la ligne.
--   NET                 achat ou vente : montant net, frais compris (le détail des frais est dans operation_frais)
--   PRINCIPAL           capital souscrit ou remboursé, apport, retrait, dividende, droits de garde, virement
--   INTERETS            intérêts payés
--   INTERETS_COURUS, INTERETS_PRECOMPTES, DECOTE   composantes d'une souscription
--   COURTAGE, TVA       commission de la société de bourse et sa TVA
INSERT tenue.mouvement_especes (
  id_operation,
  id_seance,
  id_compte_especes,
  sens,
  montant,
  date_valeur,
  composante,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT   o.id,
         o.id_seance,
         ce.id,
         CASE m.Sens WHEN 'C' THEN N'CREDIT' ELSE N'DEBIT' END,
         m.Montant,
         m.DateValeur,
         CASE WHEN ty.code IN (N'ACH', N'VTT') THEN N'NET' WHEN ty.code = N'TOB' THEN N'TVA' WHEN ty.code = N'CSG' THEN N'COURTAGE' WHEN ty.code = N'PIN' THEN N'INTERETS' WHEN ty.code = N'SOUS'
                                                                                                                                                                                AND m.CodeMouvement IN ('DECOTE', 'INTERETS_COURUS', 'INTERETS_PRECOMPTES') THEN CAST (m.CodeMouvement AS NVARCHAR (32)) COLLATE DATABASE_DEFAULT ELSE N'PRINCIPAL' END,
         m.IdMouvement,
         CAST (x.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
         ISNULL(u.login, N'atlantis:' + CAST (x.CreatedBy AS NVARCHAR (20)))
FROM     #m AS m
         INNER JOIN
         AtlantisBeko.dbo.Mouvement AS x
         ON x.IdMouvement = m.IdMouvement
         LEFT OUTER JOIN
         #lien AS l
         ON l.IdMouvement = m.IdMouvement
         INNER JOIN
         tenue.operation AS o
         ON (l.IdTransaction IS NOT NULL
             AND o.legacy_table_atlantis = N'Transaction'
             AND o.legacy_id_atlantis = l.IdTransaction)
            OR (l.IdTransaction IS NULL
                AND o.legacy_table_atlantis = N'Mouvement'
                AND o.legacy_id_atlantis = m.IdMouvement)
         INNER JOIN
         tenue.compte_especes AS ce
         ON ce.legacy_id_atlantis = m.IdCompte
         INNER JOIN
         referentiel.type_operation AS ty
         ON ty.legacy_table_atlantis = N'TypeMouvement'
            AND ty.legacy_id_atlantis = m.IdTypeMouvement
         LEFT OUTER JOIN
         securite.utilisateur AS u
         ON u.legacy_table_atlantis = N'Utilisateur'
            AND u.legacy_id_atlantis = x.CreatedBy
ORDER BY o.id, m.IdMouvement;

-- 4. Règlement des opérations espèces seules : mode, banque, origine des fonds --------------------------
INSERT tenue.operation_reglement (
  id_operation,
  mode_reglement,
  id_societe,
  origine_fonds,
  cree_par
)
SELECT o.id,
       mr.code,
       so.id,
       orf.code,
       N'reprise_atlantis'
FROM   tenue.operation AS o
       INNER JOIN
       AtlantisBeko.dbo.Mouvement AS x
       ON x.IdMouvement = o.legacy_id_atlantis
       INNER JOIN
       referentiel.liste_valeur AS mr
       ON mr.legacy_table_atlantis = N'dbo.ModeReglement'
          AND mr.legacy_id_atlantis = x.IdModeReglement
       LEFT OUTER JOIN
       referentiel.societe AS so
       ON so.legacy_table_atlantis = N'Societe'
          AND so.legacy_id_atlantis = NULLIF (x.IdSociete, 0)
       LEFT OUTER JOIN
       referentiel.liste_valeur AS orf
       ON orf.legacy_table_atlantis = N'par.OrigineFond'
          AND orf.legacy_id_atlantis = x.IdOrigineFond
WHERE  o.legacy_table_atlantis = N'Mouvement';

-- 5. Validation : une étape par opération, quand Atlantis connaît le valideur ----------------------------
-- Atlantis n'imposait pas les quatre yeux : le valideur est souvent l'auteur de la saisie.
INSERT tenue.etape_validation (
  id_operation,
  niveau,
  statut,
  valide_par,
  valide_le,
  cree_par
)
SELECT o.id,
       1,
       N'VALIDEE',
       uv.id,
       CAST ((CAST (x.DateValidation AS DATETIME) + CAST (ISNULL(x.HeureValidation, '00:00') AS DATETIME)) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       N'reprise_atlantis'
FROM   tenue.operation AS o
       INNER JOIN
       AtlantisBeko.dbo.[Transaction] AS x
       ON x.IdTransaction = o.legacy_id_atlantis
       INNER JOIN
       securite.utilisateur AS uv
       ON uv.legacy_table_atlantis = N'Utilisateur'
          AND uv.legacy_id_atlantis = x.ValiderPar
WHERE  o.legacy_table_atlantis = N'Transaction'
       AND x.DateValidation IS NOT NULL;

INSERT tenue.etape_validation (
  id_operation,
  niveau,
  statut,
  valide_par,
  valide_le,
  cree_par
)
SELECT o.id,
       1,
       N'VALIDEE',
       uv.id,
       CAST ((CAST (x.DateValidation AS DATETIME) + CAST (ISNULL(x.HeureValidation, '00:00') AS DATETIME)) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       N'reprise_atlantis'
FROM   tenue.operation AS o
       INNER JOIN
       AtlantisBeko.dbo.Mouvement AS x
       ON x.IdMouvement = o.legacy_id_atlantis
       INNER JOIN
       securite.utilisateur AS uv
       ON uv.legacy_table_atlantis = N'Utilisateur'
          AND uv.legacy_id_atlantis = x.ValiderPar
WHERE  o.legacy_table_atlantis = N'Mouvement'
       AND x.DateValidation IS NOT NULL;

-- 6. Blocages de souscription encore en attente ---------------------------------------------------------
-- Un blocage Atlantis (Origine SOUSCRIPTION) n'est repris que si la souscription n'est ni annulée ni déjà
-- comptabilisée : les autres sont des restes sans objet.
INSERT tenue.blocage_especes (
  id_compte_especes,
  montant_bloque,
  motif,
  type_origine,
  id_origine,
  actif,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT ce.id,
       ISNULL(x.Debit, x.Montant),
       LEFT(NULLIF (LTRIM(RTRIM(x.Libelle)), ''), 255),
       N'SOUSCRIPTION',
       x.IdOrigine,
       1,
       x.IdMouvement,
       CAST (x.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       ISNULL(u.login, N'atlantis:' + CAST (x.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.Mouvement AS x
       INNER JOIN
       tenue.compte_especes AS ce
       ON ce.legacy_id_atlantis = x.IdCompte
       LEFT OUTER JOIN
       AtlantisBeko.dbo.SouscriptionCompte AS sc
       ON sc.IdSouscriptionCompte = x.IdOrigine
       LEFT OUTER JOIN
       AtlantisBeko.dbo.Souscription AS s
       ON s.IdSouscription = sc.IdSouscription
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = x.CreatedBy
WHERE  x.IsDeleted = 0
       AND x.Origine = 'SOUSCRIPTION'
       AND ISNULL(s.Etat, '') <> N'Annulé'
       AND NOT EXISTS (SELECT 1
                       FROM   AtlantisBeko.dbo.[Transaction] AS t
                       WHERE  t.IsDeleted = 0
                              AND t.Report = 0
                              AND t.Origine = 'SOUSCRIPTION'
                              AND t.IdOrigine = x.IdOrigine);

COMMIT TRANSACTION;

SELECT t.nom AS objet,
       t.lignes
FROM   (VALUES (N'Atlantis : mouvements espèces à rejouer', (SELECT COUNT(*)
                                                             FROM   #m)), (N'Atlantis : transactions titres à rejouer', (SELECT COUNT(*)
                                                                                                                         FROM   #t)), (N'Beko : tenue.operation', (SELECT COUNT(*)
                                                                                                                                                                   FROM   tenue.operation)), (N'Beko :   dont portées par une transaction', (SELECT COUNT(*)
                                                                                                                                                                                                                                             FROM   tenue.operation
                                                                                                                                                                                                                                             WHERE  legacy_table_atlantis = N'Transaction')), (N'Beko :   dont mouvement espèces seul', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                         FROM   tenue.operation
                                                                                                                                                                                                                                                                                                                                         WHERE  legacy_table_atlantis = N'Mouvement')), (N'Beko :   dont rattachées à la séance de reprise', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                              FROM   tenue.operation
                                                                                                                                                                                                                                                                                                                                                                                                                                              WHERE  id_seance = @reprise)), (N'Beko : tenue.mouvement_titre', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                FROM   tenue.mouvement_titre)), (N'Beko : tenue.mouvement_especes', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     FROM   tenue.mouvement_especes)), (N'Beko : tenue.operation_frais', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   tenue.operation_frais)), (N'Beko : tenue.operation_reglement', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 FROM   tenue.operation_reglement)), (N'Beko : tenue.etape_validation', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   tenue.etape_validation)), (N'Beko : tenue.blocage_especes', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   tenue.blocage_especes))) AS t(nom, lignes);

SELECT   ty.code AS type_operation,
         COUNT(*) AS operations
FROM     tenue.operation AS o
         INNER JOIN
         referentiel.type_operation AS ty
         ON ty.id = o.id_type_operation
GROUP BY ty.code
ORDER BY ty.code;