-- Reprise Atlantis → Beko, passe 2 : comptes titres, comptes espèces, demandes d'ouverture, historique des
-- statuts, comptes bancaires, profil d'investissement.
-- Lecture seule sur AtlantisBeko.
--
-- Dans Atlantis, la table Compte porte à la fois les comptes ouverts et les demandes d'ouverture en cours
-- (ligne sans numéro de compte). Dans Beko :
--   toute ligne Compte                → une demande d'ouverture (tenue.demande_ouverture_compte) ;
--   ligne Compte avec un numéro       → en plus, un compte titres et son compte espèces en XAF.
-- Une demande sans numéro n'a donc pas de compte : ce qu'Atlantis lui rattache déjà (profil d'investissement,
-- historique d'état) n'a pas encore de place dans Beko et n'est pas repris — voir etl/README.md.
--
-- Les soldes ne sont pas copiés : ils se recalculent depuis les mouvements (30 à 32).
-- Les taux propres au compte (courtage, droits de garde, TVA…) ne sont pas repris ici — voir etl/README.md.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

-- Statut Beko = libellé de l'état Atlantis (EN_ATTENTE, OPERATIONNEL, SUSPENDU, CLOTURE…).
SELECT e.legacy_id_atlantis AS IdEtatCompte,
       e.code
INTO   #etat
FROM   referentiel.liste_valeur AS e
WHERE  e.legacy_table_atlantis = N'dbo.CompteEtat';

BEGIN TRANSACTION;

-- Comptes titres ------------------------------------------------------------------------------------
INSERT tenue.compte_titre (
  numero,
  ancien_numero,
  intitule,
  id_client,
  type_compte,
  id_categorie_compte,
  id_groupe_client,
  mode_gestion,
  id_gestionnaire,
  id_apporteur_affaires,
  id_compte_depositaire,
  id_societe_conservatrice,
  compte_personnel,
  compte_sensible,
  numero_convention,
  convention_lue,
  mode_envoi_avis,
  langue_correspondance,
  code_devise,
  statut,
  date_ouverture,
  date_suspension,
  date_cloture,
  date_dernier_droit_garde,
  statut_lab_ft,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT LTRIM(RTRIM(c.Numero)),
       CASE WHEN NULLIF (LTRIM(RTRIM(c.AncienCompteTitre)), '') <> LTRIM(RTRIM(c.Numero)) THEN LTRIM(RTRIM(c.AncienCompteTitre)) END,
       NULLIF (LTRIM(RTRIM(c.Libelle)), ''),
       cl.id,
       tc.code,
       cc.id,
       g.id,
       mg.code,
       ug.id,
       aa.id,
       cd.id,
       sc.id,
       ISNULL(c.ComptePersonnel, 0),
       ISNULL(c.CompteSensible, 0),
       NULLIF (NULLIF (LTRIM(RTRIM(c.NumeroConvention)), ''), '0'),
       IIF (c.LectureTermeConvention = 'Oui', 1, 0),
       me.code,
       lg.code,
       N'XAF',
       et.code,
       c.DateOuverture,
       c.DateSuspension,
       c.DateCloture,
       c.DateDroitDeGarde,
       NULLIF (LTRIM(RTRIM(c.StatutLabFt)), ''),
       c.IdCompte,
       CAST (c.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       ISNULL(u.login, N'atlantis:' + CAST (c.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.Compte AS c
       INNER JOIN
       referentiel.client AS cl
       ON cl.legacy_id_atlantis = c.IdClient
       INNER JOIN
       referentiel.categorie_compte AS cc
       ON cc.legacy_id_atlantis = c.IdCategorieCompte
       INNER JOIN
       #etat AS et
       ON et.IdEtatCompte = c.IdEtatCompte
       LEFT OUTER JOIN
       AtlantisBeko.dbo.Client AS ac
       ON ac.IdClient = c.IdClient
       LEFT OUTER JOIN
       referentiel.liste_valeur AS tc
       ON tc.legacy_table_atlantis = N'dbo.TypeCompte'
          AND tc.legacy_id_atlantis = c.IdTypeCompte
       LEFT OUTER JOIN
       referentiel.groupe_client AS g
       ON g.legacy_id_atlantis = ac.IdGroupe
       LEFT OUTER JOIN
       AtlantisBeko.dbo.ModeGestionCompte AS amg
       ON amg.Code = c.ModeGestion
       LEFT OUTER JOIN
       referentiel.liste_valeur AS mg
       ON mg.legacy_table_atlantis = N'dbo.ModeGestionCompte'
          AND mg.legacy_id_atlantis = amg.IdModeGestionCompte
       LEFT OUTER JOIN
       securite.utilisateur AS ug
       ON ug.legacy_table_atlantis = N'Utilisateur'
          AND ug.legacy_id_atlantis = c.IdGestionnaire
          AND c.IdGestionnaire <> 0
       LEFT OUTER JOIN
       referentiel.apporteur_affaires AS aa
       ON aa.legacy_id_atlantis = c.IdApporteurAffaire
          AND c.IdApporteurAffaire <> 0
       LEFT OUTER JOIN
       AtlantisBeko.par.TypeCompteDepositaire AS atd
       ON atd.TypeCompteDCBR = c.TypeCompteDCBR
          AND ISNULL(atd.ReferenceCompteDCBR, '') = ISNULL(c.ReferenceCompteDCBR, '')
          AND NULLIF (c.TypeCompteDCBR, '') IS NOT NULL
       LEFT OUTER JOIN
       tenue.compte_depositaire AS cd
       ON cd.legacy_id_atlantis = atd.IdTypeCompteDCBR
       LEFT OUTER JOIN
       referentiel.societe AS sc
       ON sc.legacy_table_atlantis = N'Societe'
          AND sc.legacy_id_atlantis = c.IdSgiConservatrice
       LEFT OUTER JOIN
       referentiel.liste_valeur AS me
       ON me.legacy_table_atlantis = N'par.ModeReception'
          AND me.legacy_id_atlantis = TRY_CAST (NULLIF (c.IdModeEnvoiAvis, '') AS INT)
       LEFT OUTER JOIN
       referentiel.liste_valeur AS lg
       ON lg.legacy_table_atlantis = N'dbo.Langue'
          AND lg.legacy_id_atlantis = TRY_CAST (NULLIF (c.IdLangueCorrespondance, '') AS INT)
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = c.CreatedBy
WHERE  c.IsDeleted = 0
       AND NULLIF (LTRIM(RTRIM(c.Numero)), '') IS NOT NULL;

-- Comptes espèces : un par compte titres, en XAF.
INSERT tenue.compte_especes (
  numero,
  id_compte_titre,
  code_devise,
  decouvert_autorise,
  montant_decouvert,
  statut,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT LTRIM(RTRIM(ISNULL(NULLIF (c.NumeroCompteEspeces, ''), c.Numero))),
       ct.id,
       N'XAF',
       ISNULL(c.AutoriseDecouvert, 0),
       NULLIF (c.MontantDecouvert, 0),
       ct.statut,
       c.IdCompte,
       ct.cree_le,
       ct.cree_par
FROM   AtlantisBeko.dbo.Compte AS c
       INNER JOIN
       tenue.compte_titre AS ct
       ON ct.legacy_id_atlantis = c.IdCompte;

-- Demandes d'ouverture ------------------------------------------------------------------------------
-- Atlantis ne numérote pas les demandes : numéro ATL-<identifiant Atlantis du compte>.
INSERT tenue.demande_ouverture_compte (
  numero_demande,
  date_demande,
  id_client,
  id_compte_titre,
  statut,
  montant_ouverture,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT N'ATL-' + CAST (c.IdCompte AS NVARCHAR (20)),
       COALESCE (c.DateDemande, c.DateOuverture, CAST (c.DateCreation AS DATE)),
       cl.id,
       ct.id,
       CASE WHEN ct.id IS NOT NULL THEN N'ACCEPTEE' ELSE et.code END,
       NULLIF (c.MontantOuverture, 0),
       c.IdCompte,
       CAST (c.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       ISNULL(u.login, N'atlantis:' + CAST (c.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.Compte AS c
       INNER JOIN
       referentiel.client AS cl
       ON cl.legacy_id_atlantis = c.IdClient
       INNER JOIN
       #etat AS et
       ON et.IdEtatCompte = c.IdEtatCompte
       LEFT OUTER JOIN
       tenue.compte_titre AS ct
       ON ct.legacy_id_atlantis = c.IdCompte
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = c.CreatedBy
WHERE  c.IsDeleted = 0;

-- Historique des statuts ----------------------------------------------------------------------------
INSERT tenue.compte_changement_statut (
  id_compte_titre,
  statut_avant,
  statut_apres,
  date_effet,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT ct.id,
       LAG(et.code) OVER (PARTITION BY h.IdCompte ORDER BY h.DateOperation, h.IdCompteHistoriqueEtat),
       et.code,
       h.DateOperation,
       N'CompteHistoriqueEtat',
       h.IdCompteHistoriqueEtat,
       ISNULL(u.login, N'atlantis:' + CAST (h.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.CompteHistoriqueEtat AS h
       INNER JOIN
       tenue.compte_titre AS ct
       ON ct.legacy_id_atlantis = h.IdCompte
       INNER JOIN
       #etat AS et
       ON et.IdEtatCompte = h.IdEtatCompte
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = h.CreatedBy
WHERE  h.DateOperation IS NOT NULL;

-- Clôtures validées : Atlantis les tient dans une table à part, sans ligne dans l'historique d'état.
INSERT tenue.compte_changement_statut (
  id_compte_titre,
  statut_avant,
  statut_apres,
  date_effet,
  motif,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT ct.id,
       N'OPERATIONNEL',
       N'CLOTURE',
       COALESCE (k.DateValidation, k.DateOperation),
       NULLIF (LTRIM(RTRIM(k.LibelleOperation)), ''),
       N'CompteCloture',
       k.IdCompteCloture,
       ISNULL(u.login, N'atlantis:' + CAST (k.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.CompteCloture AS k
       INNER JOIN
       tenue.compte_titre AS ct
       ON ct.legacy_id_atlantis = k.IdCompte
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = k.CreatedBy
WHERE  ISNULL(k.IsDeleted, 0) = 0
       AND k.Etat = 'Validé';

-- Comptes bancaires du client -----------------------------------------------------------------------
-- Deux sources : la table CompteBancaireClient (compte bancaire par usage) et, pour la plupart des clients,
-- le numéro saisi sur la fiche financière de la personne avec la banque saisie sur le compte.
INSERT tenue.compte_bancaire_client (
  id_compte_titre,
  id_societe,
  numero_compte,
  usage,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT ct.id,
       so.id,
       LEFT(LTRIM(RTRIM(b.CompteBancaire)), 64),
       tm.code,
       IIF (ISNULL(b.Actif, 1) = 1, 1, 0),
       b.IdCompteBancaireClient,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.CompteBancaireClient AS b
       INNER JOIN
       tenue.compte_titre AS ct
       ON ct.legacy_id_atlantis = b.IdCompte
       LEFT OUTER JOIN
       referentiel.societe AS so
       ON so.legacy_table_atlantis = N'Societe'
          AND so.legacy_id_atlantis = COALESCE (NULLIF (b.IdSociete, 0), NULLIF (b.IdBanque, 0))
       LEFT OUTER JOIN
       referentiel.type_operation AS tm
       ON tm.legacy_table_atlantis = N'TypeMouvement'
          AND tm.legacy_id_atlantis = b.IdTypeMouvement
WHERE  ISNULL(b.IsDeleted, 0) = 0
       AND NULLIF (LTRIM(RTRIM(b.CompteBancaire)), '') IS NOT NULL;

INSERT tenue.compte_bancaire_client (
  id_compte_titre,
  id_societe,
  numero_compte,
  actif,
  cree_par
)
SELECT ct.id,
       so.id,
       LEFT(LTRIM(RTRIM(f.CompteBancaire)), 64),
       1,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Compte AS c
       INNER JOIN
       tenue.compte_titre AS ct
       ON ct.legacy_id_atlantis = c.IdCompte
       INNER JOIN
       AtlantisBeko.dbo.Client AS ac
       ON ac.IdClient = c.IdClient
       INNER JOIN
       AtlantisBeko.dbo.PersonneInfosFinanciere AS f
       ON f.IdPersonne = ac.IdPersonne
       LEFT OUTER JOIN
       referentiel.societe AS so
       ON so.legacy_table_atlantis = N'Societe'
          AND so.legacy_id_atlantis = NULLIF (c.IdBanque, 0)
WHERE  NULLIF (LTRIM(RTRIM(f.CompteBancaire)), '') IS NOT NULL;

-- Profil d'investissement ---------------------------------------------------------------------------
-- Atlantis crée une ligne de profil par compte, souvent vide : seules les lignes renseignées sont reprises.
-- Quatre réponses du questionnaire sont reprises depuis le 23 novembre 2026 (Q-32, proposition retenue) : la tranche de
-- chiffre d'affaires, le montant épargné, « peut épargner » et « activité demandant des notions financières ».
-- Ces deux dernières sont des cases Oui / Non qu'Atlantis remplit sur presque toutes les lignes : seules, elles ne
-- suffisent pas à faire reprendre une ligne.
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.CompteProfilDinvestissement AS p
           WHERE  ISNULL(p.IsDeleted, 0) = 0
                  AND (NULLIF (LTRIM(RTRIM(p.PeuxEpargnerRevenu)), '') NOT IN ('Oui', 'Non')
                       OR NULLIF (LTRIM(RTRIM(p.ActiviteNecessiteNotionFinanciere)), '') NOT IN ('Oui', 'Non')
                       OR p.MontantEpargne < 0))
  THROW 51000, N'Questionnaire de profil : une réponse Oui / Non porte une autre valeur, ou un montant épargné est négatif.', 1;

INSERT tenue.compte_profil_investissement (
  id_compte_titre,
  date_evaluation,
  niveau_connaissance,
  tranche_revenu,
  tranche_chiffre_affaires,
  peut_epargner,
  montant_epargne,
  activite_notions_financieres,
  horizon_placement,
  aversion_risque,
  tranche_patrimoine,
  contrainte_liquidite,
  rendement_souhaite,
  objectif_investissement,
  revenu,
  profil_resultat,
  legacy_id_atlantis,
  cree_par
)
SELECT ct.id,
       CAST (p.DateCreation AS DATE),
       nc.code,
       tr.code,
       tca.code,
       CASE NULLIF (LTRIM(RTRIM(p.PeuxEpargnerRevenu)), '') WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END,
       NULLIF (p.MontantEpargne, 0),
       CASE NULLIF (LTRIM(RTRIM(p.ActiviteNecessiteNotionFinanciere)), '') WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END,
       hp.code,
       av.code,
       tp.code,
       cq.code,
       nr.code,
       oi.code,
       NULLIF (p.RevenuAnnuel, 0),
       pi.code,
       p.IdCompteProfilDinvestissement,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.CompteProfilDinvestissement AS p
       INNER JOIN
       tenue.compte_titre AS ct
       ON ct.legacy_id_atlantis = p.IdCompte
       LEFT OUTER JOIN
       referentiel.liste_valeur AS nc
       ON nc.legacy_table_atlantis = N'par.NiveauConnaissance'
          AND nc.legacy_id_atlantis = p.IdNiveauConnaissance
       LEFT OUTER JOIN
       referentiel.liste_valeur AS tr
       ON tr.legacy_table_atlantis = N'par.TrancheRevenuAnnuel'
          AND tr.legacy_id_atlantis = p.IdTrancheRevenuAnnuel
       LEFT OUTER JOIN
       referentiel.liste_valeur AS tca
       ON tca.legacy_table_atlantis = N'par.TrancheChiffreAffaire'
          AND tca.legacy_id_atlantis = p.IdTrancheChiffreAffaire
       LEFT OUTER JOIN
       referentiel.liste_valeur AS hp
       ON hp.legacy_table_atlantis = N'par.HorizonPlacement'
          AND hp.legacy_id_atlantis = p.IdHorizonPlacement
       LEFT OUTER JOIN
       referentiel.liste_valeur AS av
       ON av.legacy_table_atlantis = N'par.AversionRisque'
          AND av.legacy_id_atlantis = p.IdAversionRisque
       LEFT OUTER JOIN
       referentiel.liste_valeur AS tp
       ON tp.legacy_table_atlantis = N'par.TrancheValeurPatrimoine'
          AND tp.legacy_id_atlantis = p.IdTrancheValeurPatrimoine
       LEFT OUTER JOIN
       referentiel.liste_valeur AS cq
       ON cq.legacy_table_atlantis = N'par.ContrainteLiquidite'
          AND cq.legacy_id_atlantis = p.IdContrainteLiquidite
       LEFT OUTER JOIN
       referentiel.liste_valeur AS nr
       ON nr.legacy_table_atlantis = N'par.NiveauRendement'
          AND nr.legacy_id_atlantis = p.IdNiveauRendement
       LEFT OUTER JOIN
       referentiel.liste_valeur AS oi
       ON oi.legacy_table_atlantis = N'par.ObjectifInvestissement'
          AND oi.legacy_id_atlantis = p.IdObjectifInvestissement
       LEFT OUTER JOIN
       referentiel.liste_valeur AS pi
       ON pi.legacy_table_atlantis = N'par.ProfilDinvestissement'
          AND pi.legacy_id_atlantis = p.IdProfilDinvestissement
       LEFT OUTER JOIN
       referentiel.liste_valeur AS pl
       ON pl.legacy_table_atlantis = N'par.TypePlacement'
          AND pl.legacy_id_atlantis = p.IdTypePlacement
WHERE  ISNULL(p.IsDeleted, 0) = 0
       AND (COALESCE (nc.code, tr.code, tca.code, hp.code, av.code, tp.code, cq.code, nr.code, oi.code, pi.code, pl.code) IS NOT NULL
            OR NULLIF (p.RevenuAnnuel, 0) IS NOT NULL
            OR NULLIF (p.MontantEpargne, 0) IS NOT NULL
            OR EXISTS (SELECT 1
                       FROM   AtlantisBeko.dbo.CompteTypePlacement AS x
                       WHERE  x.IdCompte = p.IdCompte
                              AND ISNULL(x.IsDeleted, 0) = 0));

-- Types de placement souhaités : le choix porté par le profil et ceux de CompteTypePlacement, sans doublon.
WITH placement
AS   (SELECT p.IdCompte,
             p.IdTypePlacement,
             CAST (NULL AS BIGINT) AS id_source
      FROM   AtlantisBeko.dbo.CompteProfilDinvestissement AS p
      WHERE  ISNULL(p.IsDeleted, 0) = 0
      UNION ALL
      SELECT x.IdCompte,
             x.IdTypePlacement,
             x.IdCompteTypePlacement
      FROM   AtlantisBeko.dbo.CompteTypePlacement AS x
      WHERE  ISNULL(x.IsDeleted, 0) = 0)
INSERT tenue.compte_profil_placement (
  id_compte_profil_investissement,
  type_placement,
  legacy_id_atlantis,
  cree_par
)
SELECT   cpi.id,
         pl.code,
         MAX(a.id_source),
         N'reprise_atlantis'
FROM     placement AS a
         INNER JOIN
         tenue.compte_titre AS ct
         ON ct.legacy_id_atlantis = a.IdCompte
         INNER JOIN
         tenue.compte_profil_investissement AS cpi
         ON cpi.id_compte_titre = ct.id
         INNER JOIN
         referentiel.liste_valeur AS pl
         ON pl.legacy_table_atlantis = N'par.TypePlacement'
            AND pl.legacy_id_atlantis = a.IdTypePlacement
GROUP BY cpi.id, pl.code;

INSERT tenue.compte_origine_fonds (
  id_compte_titre,
  origine_fonds,
  legacy_id_atlantis,
  cree_par
)
SELECT   ct.id,
         orf.code,
         MIN(o.IdCompteOrigineFond),
         N'reprise_atlantis'
FROM     AtlantisBeko.dbo.CompteOrigineFond AS o
         INNER JOIN
         tenue.compte_titre AS ct
         ON ct.legacy_id_atlantis = o.IdCompte
         INNER JOIN
         referentiel.liste_valeur AS orf
         ON orf.legacy_table_atlantis = N'par.OrigineFond'
            AND orf.legacy_id_atlantis = o.IdOrigineFond
WHERE    ISNULL(o.IsDeleted, 0) = 0
GROUP BY ct.id, orf.code;

COMMIT TRANSACTION;

SELECT t.nom AS table_beko,
       t.lignes
FROM   (VALUES (N'tenue.compte_titre', (SELECT COUNT(*)
                                        FROM   tenue.compte_titre)), (N'tenue.compte_especes', (SELECT COUNT(*)
                                                                                                FROM   tenue.compte_especes)), (N'tenue.demande_ouverture_compte', (SELECT COUNT(*)
                                                                                                                                                                    FROM   tenue.demande_ouverture_compte)), (N'tenue.demande_ouverture_compte (sans compte)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                FROM   tenue.demande_ouverture_compte
                                                                                                                                                                                                                                                                WHERE  id_compte_titre IS NULL)), (N'tenue.compte_changement_statut', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                       FROM   tenue.compte_changement_statut)), (N'tenue.compte_bancaire_client', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                   FROM   tenue.compte_bancaire_client)), (N'tenue.compte_profil_investissement', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   FROM   tenue.compte_profil_investissement)), (N'tenue.compte_profil_placement', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    FROM   tenue.compte_profil_placement)), (N'tenue.compte_origine_fonds', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   tenue.compte_origine_fonds))) AS t(nom, lignes);

SELECT   statut,
         COUNT(*) AS comptes
FROM     tenue.compte_titre
GROUP BY statut;