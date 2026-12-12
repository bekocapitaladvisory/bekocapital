-- Reprise Atlantis → Beko, passe 2 : titres, caractéristiques par nature, tableaux d'amortissement, cours.
-- Lecture seule sur AtlantisBeko.
--
-- Titres supprimés dans Atlantis (IsDeleted = 1) : non repris. Aucun ne porte d'opération rejouée.
-- Cours : Beko rattache chaque cours à une séance. Sont repris les cours des jours où Atlantis a une séance.
--   Atlantis enregistre aussi un cours les jours sans séance (samedis, dimanches, quelques jours fériés) : ce
--   sont des répétitions du dernier cours de séance (voir le contrôle en fin de script), elles ne sont pas reprises.
-- Tableaux d'amortissement : un tableau (version 1, validé) par obligation ayant des échéances dans Atlantis.
--   La table sgi.TableauAmortissement (48 lignes, 9 obligations) n'est pas reprise : son rôle reste à établir.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

-- Titres --------------------------------------------------------------------------------------------
-- statut : ECHU si Atlantis le dit échu, INACTIF s'il est désactivé, sinon ACTIF.
INSERT referentiel.titre (
  code,
  code_isin,
  libelle,
  type_titre,
  categorie_titre,
  id_emetteur,
  id_marche,
  id_societe_depositaire,
  code_devise,
  valeur_nominale,
  cours_souscription,
  est_cote,
  est_facture,
  conserve_depositaire,
  titre_prive,
  date_emission,
  date_insertion,
  date_cotation,
  date_fin,
  statut,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT LTRIM(RTRIM(t.Code)),
       NULLIF (LTRIM(RTRIM(t.CodeIsin)), ''),
       LTRIM(RTRIM(t.Libelle)),
       tt.code,
       ct.code,
       em.id,
       m.id,
       dep.id,
       N'XAF',
       NULLIF (t.ValeurNominale, 0),
       NULLIF (t.CourSouscription, 0),
       ISNULL(t.EstCote, 0),
       ISNULL(t.EstFacture, 0),
       IIF (t.ConserveAuDCBR = 'Oui', 1, 0),
       IIF (t.TitrePrive = 'Oui', 1, 0),
       t.DateEmission,
       t.DateInsertion,
       t.DateCotation,
       t.DateFinTitre,
       CASE WHEN t.Etat = 'Echu' THEN N'ECHU' WHEN t.Etat = 'Désactivé'
                                                   OR t.Actif = 0 THEN N'INACTIF' ELSE N'ACTIF' END,
       t.IdTitre,
       CAST (t.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       ISNULL(u.login, N'atlantis:' + CAST (t.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.Titre AS t
       INNER JOIN
       referentiel.liste_valeur AS tt
       ON tt.legacy_table_atlantis = N'dbo.TypeTitre'
          AND tt.legacy_id_atlantis = t.IdTypeTitre
       LEFT OUTER JOIN
       referentiel.liste_valeur AS ct
       ON ct.legacy_table_atlantis = N'par.CategorieTitre'
          AND ct.legacy_id_atlantis = t.IdCategorieTitre
       LEFT OUTER JOIN
       referentiel.emetteur AS em
       ON em.legacy_id_atlantis = t.IdEmetteur
       LEFT OUTER JOIN
       referentiel.marche AS m
       ON m.legacy_id_atlantis = t.IdMarcheBoursier
       LEFT OUTER JOIN
       referentiel.societe AS dep
       ON dep.legacy_table_atlantis = N'Depositaire'
          AND dep.legacy_id_atlantis = t.IdDepositaire
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = t.CreatedBy
WHERE  ISNULL(t.IsDeleted, 0) = 0;

-- Obligations. La décote est un texte libre dans Atlantis (« 10 », « 3% », « A NEGOCIER ») : seule une valeur
-- numérique est reprise. La base de calcul des intérêts (DEC-10) n'existe pas dans Atlantis : elle reste vide.
-- Une valeur nominale amortie de mille milliards ou plus par titre est une erreur de saisie : elle n'est pas reprise
-- (point à revoir de 90_controles.sql).
INSERT referentiel.titre_obligataire (
  id_titre,
  type_marche,
  mode_amortissement,
  taux_brut,
  taux_net,
  taux_ircm,
  periodicite,
  nombre_periodes,
  nombre_differes,
  type_differe,
  montant_emis,
  date_jouissance,
  date_echeance,
  date_debut_souscription,
  date_limite_souscription,
  base_generation_tableau,
  base_calcul_interets,
  decote,
  volume_min,
  volume_max,
  valeur_nominale_amortie,
  echue,
  legacy_id_atlantis,
  cree_par
)
SELECT ti.id,
       NULLIF (LTRIM(RTRIM(o.NatureObligation)), ''),
       ma.code,
       o.TauxInteretsBrut,
       o.TauxInteretsNet,
       o.TauxIrvm,
       pe.code,
       o.NbrePeriodes,
       o.NbreDifferes,
       -- Atlantis ne connaît que le différé partiel : les intérêts sont payés pendant le différé.
       N'PARTIEL',
       NULLIF (o.MontantEmis, 0),
       o.DateJouissance,
       o.DateFin,
       o.DateDebutSouscription,
       COALESCE (o.DateLimiteSouscription, o.DateFinSouscription),
       NULLIF (LTRIM(RTRIM(o.BaseGenerationTA)), ''),
       -- La base de génération d'Atlantis est en pratique la base des intérêts (QO-13, docs/QUESTIONS_OUVERTES_BEKO.md).
       CASE LTRIM(RTRIM(o.BaseGenerationTA))
         WHEN 'BASE_360_360' THEN N'30_360'
         WHEN 'BASE_365_365' THEN N'EXACT_365'
         WHEN 'BASE_365_360' THEN N'EXACT_365'
       END,
       TRY_CAST (REPLACE(REPLACE(LTRIM(RTRIM(o.Decote)), '%', ''), ',', '.') AS DECIMAL (18, 6)),
       NULLIF (o.VolumeEmissionMin, 0),
       NULLIF (o.VolumeEmissionMax, 0),
       IIF (ABS(o.ValeurNominaleAmortie) < 1000000000000, o.ValeurNominaleAmortie, NULL),
       IIF (o.Echue = 'Oui', 1, 0),
       o.IdObligation,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Obligation AS o
       INNER JOIN
       referentiel.titre AS ti
       ON ti.legacy_id_atlantis = o.IdTitre
       LEFT OUTER JOIN
       referentiel.liste_valeur AS ma
       ON ma.legacy_table_atlantis = N'dbo.ModeAmortissement'
          AND ma.legacy_id_atlantis = o.IdModeAmortissement
       LEFT OUTER JOIN
       referentiel.liste_valeur AS pe
       ON pe.legacy_table_atlantis = N'dbo.Periodicite'
          AND pe.legacy_id_atlantis = o.IdPeriodicite;

-- Bons. Atlantis ne dit pas si le taux est précompté ou in fine : convention_taux reste vide.
INSERT referentiel.titre_bon (
  id_titre,
  montant_emis,
  duree_jours,
  taux_interet,
  date_debut,
  date_fin,
  base_calcul_interets,
  legacy_id_atlantis,
  cree_par
)
SELECT ti.id,
       NULLIF (b.MontantEmis, 0),
       b.Duree,
       b.TauxInteret,
       b.DateDebut,
       b.DateFin,
       NULLIF (LTRIM(RTRIM(b.BaseJourAnnee)), ''),
       b.IdBon,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Bon AS b
       INNER JOIN
       referentiel.titre AS ti
       ON ti.legacy_id_atlantis = b.IdTitre;

INSERT referentiel.titre_opcvm (
  id_titre,
  type_fonds,
  taux_droit_entree,
  taux_droit_sortie,
  taux_commission_entree,
  taux_commission_sortie,
  legacy_id_atlantis,
  cree_par
)
SELECT ti.id,
       tf.code,
       f.TauxDroitsEntree,
       f.TauxDroitsSortie,
       f.TauxComEntreeSGI,
       f.TauxComSortieSGI,
       f.IdFcp,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Fcp AS f
       INNER JOIN
       referentiel.titre AS ti
       ON ti.legacy_id_atlantis = f.IdTitre
       LEFT OUTER JOIN
       referentiel.liste_valeur AS tf
       ON tf.legacy_table_atlantis = N'dbo.FcpType'
          AND tf.legacy_id_atlantis = f.IdFcpType;

INSERT referentiel.titre_dat (
  id_titre,
  montant,
  duree,
  legacy_id_atlantis,
  cree_par
)
SELECT ti.id,
       NULLIF (d.Montant, 0),
       d.Duree,
       d.IdDat,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Dat AS d
       INNER JOIN
       referentiel.titre AS ti
       ON ti.legacy_id_atlantis = d.IdTitre;

-- Émissions d'actions ---------------------------------------------------------------------------------
-- Module d'Atlantis mis en service en octobre 2026 (formulaire « Émission d'action ») : une ligne par émission
-- validée devient une ligne de referentiel.titre_emission (nombre de titres émis, prix d'émission). Le numéro,
-- le libellé et la validation d'Atlantis n'ont pas de colonne dans Beko ; une émission en attente n'est pas
-- reprise (point à revoir de 90_controles.sql). Les titres entrent en portefeuille par une intégration de titre
-- privé (35_marche.sql), pas par cette table. Une augmentation ou une réduction de capital arrête le script :
-- aucune n'existe à ce jour et la règle reste à écrire.
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.TitreEmission AS e
           WHERE  ISNULL(e.IsDeleted, 0) = 0
                  AND e.Etat = 'Validé'
                  AND (e.TypeOperation <> 'EMI_ACT'
                       OR ISNULL(e.QuantiteDebit, 0) <> 0
                       OR ISNULL(e.QuantiteCredit, 0) <= 0
                       OR ISNULL(e.QuantiteCredit, 0) <> ISNULL(e.Quantite, 0)
                       OR NOT EXISTS (SELECT 1
                                      FROM   referentiel.titre AS ti
                                      WHERE  ti.legacy_id_atlantis = e.IdTitre)))
  THROW 51000, N'TitreEmission : une ligne validée n''est pas une émission d''actions simple (type EMI_ACT, quantité créditée, titre repris) : la règle est à écrire.', 1;

INSERT referentiel.titre_emission (
  id_titre,
  date_operation,
  quantite,
  prix_emission,
  cree_par
)
SELECT ti.id,
       e.DateOperation,
       e.QuantiteCredit,
       NULLIF (e.CoursEmission, 0),
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.TitreEmission AS e
       INNER JOIN
       referentiel.titre AS ti
       ON ti.legacy_id_atlantis = e.IdTitre
WHERE  ISNULL(e.IsDeleted, 0) = 0
       AND e.Etat = 'Validé';

-- Tableaux d'amortissement --------------------------------------------------------------------------
INSERT referentiel.titre_tableau_amortissement (
  id_titre,
  version,
  statut,
  mode_amortissement,
  base_generation,
  motif,
  cree_par
)
SELECT ob.id_titre,
       1,
       N'VALIDE',
       ob.mode_amortissement,
       ob.base_generation_tableau,
       N'Reprise du tableau Atlantis',
       N'reprise_atlantis'
FROM   referentiel.titre_obligataire AS ob
WHERE  EXISTS (SELECT 1
               FROM   AtlantisBeko.dbo.Echeance AS e
               WHERE  e.IdObligation = ob.legacy_id_atlantis
                      AND ISNULL(e.IsDeleted, 0) = 0
                      AND e.DateEcheance IS NOT NULL);

-- Atlantis.Amortissement (remboursement par titre) n'est pas repris : c'est capital_rembourse / nombre_titres.
INSERT referentiel.titre_echeancier (
  id_tableau_amortissement,
  numero,
  date_echeance,
  nombre_titres,
  titres_amortis,
  valeur_nominale,
  capital_debut,
  interets,
  capital_rembourse,
  annuite,
  capital_restant,
  rembourse,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT ta.id,
       ROW_NUMBER() OVER (PARTITION BY e.IdObligation ORDER BY e.DateEcheance, e.IdEcheance),
       e.DateEcheance,
       e.NombreTitres,
       e.TitresAmortis,
       e.ValeurNominaleAmortie,
       e.CapitalDebutPeriode,
       e.InteretsBruts,
       e.CapitalRembourse,
       e.Annuite,
       e.CapitalRestant,
       ISNULL(e.Rembourse, 0),
       N'Echeance',
       e.IdEcheance,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Echeance AS e
       INNER JOIN
       referentiel.titre_obligataire AS ob
       ON ob.legacy_id_atlantis = e.IdObligation
       INNER JOIN
       referentiel.titre_tableau_amortissement AS ta
       ON ta.id_titre = ob.id_titre
          AND ta.version = 1
WHERE  ISNULL(e.IsDeleted, 0) = 0
       AND e.DateEcheance IS NOT NULL;

-- Valeur nominale des obligations : Atlantis ne la porte pas sur le titre, mais sur la première échéance et dans
-- le cours de souscription. Elle est reprise quand les deux concordent (décision du 26 novembre 2026,
-- docs/QUESTIONS_OUVERTES_BEKO.md) ; sinon le back office la saisit.
UPDATE ti
SET    valeur_nominale = premiere.valeur_nominale
FROM   referentiel.titre AS ti
       CROSS APPLY (SELECT TOP (1) ec.valeur_nominale
                    FROM   referentiel.titre_tableau_amortissement AS ta
                           INNER JOIN
                           referentiel.titre_echeancier AS ec
                           ON ec.id_tableau_amortissement = ta.id
                    WHERE  ta.id_titre = ti.id
                           AND ta.version = 1
                    ORDER BY ec.numero) AS premiere
WHERE  ti.type_titre = N'OBL'
       AND ti.valeur_nominale IS NULL
       AND premiere.valeur_nominale = ti.cours_souscription;

-- Cours ---------------------------------------------------------------------------------------------
INSERT referentiel.cours_titre (
  id_titre,
  id_seance,
  cours_ouverture,
  cours_cloture,
  cours_cloture_pourcentage,
  cours_haut,
  cours_bas,
  variation,
  volume,
  capitalisation,
  source,
  valide,
  valide_par,
  valide_le,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT ti.id,
       se.id,
       c.CoursOuverture,
       c.CoursCloture,
       NULLIF (c.CoursClotureEnPourcentage, 0),
       c.CoursPlusHaut,
       c.CoursPlusBas,
       c.VariationEnPourcentage,
       NULLIF (c.Volume, 0),
       NULLIF (c.CapitalisationTitre, 0),
       N'ATLANTIS',
       IIF (c.Valider = 'Oui', 1, 0),
       uv.id,
       CAST (c.DateValidation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       c.IdCour,
       CAST (CAST (c.DateCreation AS DATETIME2 (3)) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       ISNULL(u.login, N'atlantis:' + CAST (c.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.Cour AS c
       INNER JOIN
       referentiel.titre AS ti
       ON ti.legacy_id_atlantis = c.IdTitre
       INNER JOIN
       tenue.seance AS se
       ON se.date_seance = c.DateSeance
          AND se.est_seance_reprise = 0
       LEFT OUTER JOIN
       securite.utilisateur AS uv
       ON uv.legacy_table_atlantis = N'Utilisateur'
          AND uv.legacy_id_atlantis = c.ValiderPar
          AND c.Valider = 'Oui'
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = c.CreatedBy
WHERE  c.IsDeleted = 0;

-- Une séance a ses cours validés quand elle a des cours et qu'aucun n'est en attente de validation.
UPDATE se
SET    cours_valides = 1
FROM   tenue.seance AS se
WHERE  EXISTS (SELECT 1
               FROM   referentiel.cours_titre AS c
               WHERE  c.id_seance = se.id)
       AND NOT EXISTS (SELECT 1
                       FROM   referentiel.cours_titre AS c
                       WHERE  c.id_seance = se.id
                              AND c.valide = 0);

COMMIT TRANSACTION;

SELECT t.nom AS table_beko,
       t.lignes
FROM   (VALUES (N'referentiel.titre', (SELECT COUNT(*)
                                       FROM   referentiel.titre)), (N'referentiel.titre_obligataire', (SELECT COUNT(*)
                                                                                                       FROM   referentiel.titre_obligataire)), (N'referentiel.titre_bon', (SELECT COUNT(*)
                                                                                                                                                                           FROM   referentiel.titre_bon)), (N'referentiel.titre_opcvm', (SELECT COUNT(*)
                                                                                                                                                                                                                                         FROM   referentiel.titre_opcvm)), (N'referentiel.titre_dat', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                       FROM   referentiel.titre_dat)), (N'referentiel.titre_emission', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                        FROM   referentiel.titre_emission)), (N'referentiel.titre_tableau_amortissement', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                           FROM   referentiel.titre_tableau_amortissement)), (N'referentiel.titre_echeancier', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                FROM   referentiel.titre_echeancier)), (N'referentiel.cours_titre', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     FROM   referentiel.cours_titre)), (N'tenue.seance (cours validés)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   tenue.seance
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          WHERE  cours_valides = 1))) AS t(nom, lignes);

-- Contrôle : les cours des jours sans séance sont-ils bien des répétitions du dernier cours de séance ?
WITH   hors_seance
AS     (SELECT c.IdTitre,
               c.DateSeance,
               c.CoursCloture
        FROM   AtlantisBeko.dbo.Cour AS c
               INNER JOIN
               referentiel.titre AS ti
               ON ti.legacy_id_atlantis = c.IdTitre
        WHERE  c.IsDeleted = 0
               AND NOT EXISTS (SELECT 1
                               FROM   AtlantisBeko.dbo.Journee AS j
                               WHERE  j.DateJournee = c.DateSeance))
SELECT COUNT(*) AS cours_hors_seance_non_repris,
       SUM(CASE WHEN p.CoursCloture = h.CoursCloture THEN 1 ELSE 0 END) AS identiques_au_dernier_cours_de_seance,
       SUM(CASE WHEN p.CoursCloture <> h.CoursCloture THEN 1 ELSE 0 END) AS differents,
       SUM(CASE WHEN p.IdTitre IS NULL THEN 1 ELSE 0 END) AS sans_cours_de_seance_anterieur
FROM   hors_seance AS h
       OUTER APPLY (SELECT   TOP 1 c2.IdTitre,
                                   c2.CoursCloture
                    FROM     AtlantisBeko.dbo.Cour AS c2
                             INNER JOIN
                             AtlantisBeko.dbo.Journee AS j
                             ON j.DateJournee = c2.DateSeance
                    WHERE    c2.IdTitre = h.IdTitre
                             AND c2.DateSeance < h.DateSeance
                             AND c2.IsDeleted = 0
                    ORDER BY c2.DateSeance DESC) AS p;