-- Reprise Atlantis → Beko, passe 3 (suite) : virements de compte à compte et simulations de souscription.
-- Lecture seule sur AtlantisBeko.
--
-- Virement de compte à compte (TransfertCompteACompte). Ses deux mouvements espèces sont déjà repris par
-- 30_operations.sql, chacun comme une opération (débit de l'émetteur, crédit du bénéficiaire). Ce script
-- ajoute l'objet « virement » qui les relie : il est rattaché à l'opération de débit de l'émetteur.
-- Son numéro, sa validation et la banque du bénéficiaire sont repris depuis le 23 novembre 2026 (Q-32, proposition
-- retenue). Sa date d'opération n'est pas recopiée : c'est celle de l'opération (contrôle ci-dessous).
--
-- Simulation de souscription (SouscriptionSimulation). Les données saisies vont dans « parametres », les
-- montants calculés par Atlantis dans « resultats », en JSON. Rien n'est recalculé.
--
-- Non repris, faute de contenu :
--   OrdreDeVirement    6 ordres « en attente » sans montant, sans compte et sans banque
--   TitreBloqueOrdre   1 ligne supprimée
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.TransfertCompteACompte AS x
                  INNER JOIN
                  AtlantisBeko.dbo.Mouvement AS m
                  ON m.Origine = 'TRANSFERTCOMPTEACOMPTE'
                     AND m.IdOrigine = x.IdTransfertCompteACompte
                     AND m.IdCompte = x.IdCompteEmetteur
                     AND m.IsDeleted = 0
                     AND ISNULL(m.Debit, 0) > 0
           WHERE  x.IsDeleted = 0
                  AND x.DateOperation <> m.DateOperation)
       THROW 51000, N'Un virement de compte à compte n''a pas la date de son mouvement de débit.', 1;

IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.TransfertCompteACompte AS x
           WHERE  x.IsDeleted = 0
                  AND ((x.ValiderPar IS NULL
                        AND x.DateValidation IS NOT NULL)
                       OR (x.ValiderPar IS NOT NULL
                           AND x.DateValidation IS NULL)
                       OR (x.ValiderPar IS NOT NULL
                           AND NOT EXISTS (SELECT 1
                                           FROM   securite.utilisateur AS u
                                           WHERE  u.legacy_table_atlantis = N'Utilisateur'
                                                  AND u.legacy_id_atlantis = x.ValiderPar))
                       OR (NULLIF (x.IdSocieteBanqueBeneficaire, 0) IS NOT NULL
                           AND NOT EXISTS (SELECT 1
                                           FROM   referentiel.societe AS s
                                           WHERE  s.legacy_table_atlantis = N'Societe'
                                                  AND s.legacy_id_atlantis = x.IdSocieteBanqueBeneficaire))))
       THROW 51000, N'Un virement de compte à compte a une validation incomplète, un valideur inconnu ou une banque bénéficiaire inconnue.', 1;

BEGIN TRANSACTION;

INSERT tenue.virement_interne (
       id_operation,
       numero,
       id_compte_especes_emetteur,
       id_societe,
       montant_total,
       statut,
       valide_par,
       valide_le,
       legacy_id_atlantis,
       cree_le,
       cree_par
)
SELECT o.id,
       NULLIF (LTRIM(RTRIM(x.Numero)), ''),
       ce.id,
       b.id,
       ISNULL(x.Montant, 0),
       CASE x.Etat WHEN 'Validé' THEN N'VALIDEE' WHEN 'Annulé' THEN N'ANNULEE' ELSE N'EN_ATTENTE' END,
       uv.id,
       CASE WHEN x.ValiderPar IS NOT NULL THEN CAST ((CAST (x.DateValidation AS DATETIME) + CAST (ISNULL(x.HeureValidation, '00:00') AS DATETIME)) AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)) END,
       x.IdTransfertCompteACompte,
       CAST (x.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       ISNULL(u.login, N'atlantis:' + CAST (x.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.TransfertCompteACompte AS x
       INNER JOIN
       AtlantisBeko.dbo.Mouvement AS m
       ON m.Origine = 'TRANSFERTCOMPTEACOMPTE'
          AND m.IdOrigine = x.IdTransfertCompteACompte
          AND m.IdCompte = x.IdCompteEmetteur
          AND m.IsDeleted = 0
          AND ISNULL(m.Debit, 0) > 0
       INNER JOIN
       tenue.operation AS o
       ON o.legacy_table_atlantis = N'Mouvement'
          AND o.legacy_id_atlantis = m.IdMouvement
       INNER JOIN
       tenue.compte_titre AS cte
       ON cte.legacy_id_atlantis = x.IdCompteEmetteur
       INNER JOIN
       tenue.compte_especes AS ce
       ON ce.id_compte_titre = cte.id
       LEFT OUTER JOIN
       referentiel.societe AS b
       ON b.legacy_table_atlantis = N'Societe'
          AND b.legacy_id_atlantis = NULLIF (x.IdSocieteBanqueEmetteur, 0)
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = x.CreatedBy
       LEFT OUTER JOIN
       securite.utilisateur AS uv
       ON uv.legacy_table_atlantis = N'Utilisateur'
          AND uv.legacy_id_atlantis = x.ValiderPar
WHERE  x.IsDeleted = 0;

INSERT tenue.virement_interne_ligne (
       id_virement_interne,
       id_compte_especes_beneficiaire,
       id_societe,
       montant,
       frais,
       legacy_id_atlantis,
       cree_par
)
SELECT v.id,
       ce.id,
       bb.id,
       ISNULL(x.Montant, 0),
       NULLIF (x.Frais, 0),
       x.IdTransfertCompteACompte,
       v.cree_par
FROM   tenue.virement_interne AS v
       INNER JOIN
       AtlantisBeko.dbo.TransfertCompteACompte AS x
       ON x.IdTransfertCompteACompte = v.legacy_id_atlantis
       INNER JOIN
       tenue.compte_titre AS ctb
       ON ctb.legacy_id_atlantis = x.IdCompteBeneficiaire
       INNER JOIN
       tenue.compte_especes AS ce
       ON ce.id_compte_titre = ctb.id
       LEFT OUTER JOIN
       referentiel.societe AS bb
       ON bb.legacy_table_atlantis = N'Societe'
          AND bb.legacy_id_atlantis = NULLIF (x.IdSocieteBanqueBeneficaire, 0);

INSERT valorisation.simulation (
       numero,
       type_simulation,
       id_titre,
       id_compte_titre,
       date_operation,
       date_valeur,
       parametres,
       resultats,
       statut,
       legacy_id_atlantis,
       cree_le,
       cree_par
)
SELECT N'ATL-S-' + ISNULL(NULLIF (LTRIM(RTRIM(s.Numero)), ''), CAST (s.IdSouscriptionSimulation AS VARCHAR (20))),
       N'SOUSCRIPTION',
       t.id,
       ct.id,
       s.DateOperation,
       s.DateValeur,
       (SELECT s.Quantite AS quantite,
               s.Prix AS prix,
               s.Taux AS taux,
               s.TauxSgi AS taux_sgi,
               s.TauxTob AS taux_tva,
               s.TauxDecote AS taux_decote,
               s.TauxDecoteSgi AS taux_decote_sgi,
               s.TauxSurcote AS taux_surcote,
               s.TauxMarge AS taux_marge,
               s.SansFluxFinancier AS sans_flux_financier
        FOR    JSON PATH, WITHOUT_ARRAY_WRAPPER),
       (SELECT s.MontantBrut AS montant_brut,
               s.Interets AS interets,
               s.InteretsCouru AS interets_courus,
               s.FraisSgi AS frais_sgi,
               s.FraisTob AS tva,
               s.TotalFrais AS total_frais,
               s.Surcote AS surcote,
               s.Decote AS decote,
               s.Marge AS marge,
               s.Montant AS montant,
               s.MontantTotal AS montant_total
        FOR    JSON PATH, WITHOUT_ARRAY_WRAPPER),
       CASE s.Etat WHEN 'En Attente' THEN N'EN_ATTENTE' WHEN 'Validé' THEN N'VALIDEE' WHEN 'Annulé' THEN N'ANNULEE' ELSE UPPER(REPLACE(LTRIM(RTRIM(s.Etat)), ' ', '_')) END,
       s.IdSouscriptionSimulation,
       COALESCE (CAST (s.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)), SYSUTCDATETIME()),
       ISNULL(u.login, N'atlantis:' + CAST (s.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.SouscriptionSimulation AS s
       LEFT OUTER JOIN
       referentiel.titre AS t
       ON t.legacy_id_atlantis = s.IdTitre
       LEFT OUTER JOIN
       tenue.compte_titre AS ct
       ON ct.legacy_id_atlantis = NULLIF (s.IdCompte, 0)
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = s.CreatedBy
WHERE  ISNULL(s.IsDeleted, 0) = 0
       AND s.DateOperation IS NOT NULL;

COMMIT TRANSACTION;

SELECT t.nom AS table_beko,
       t.lignes
FROM   (VALUES (N'tenue.virement_interne', (SELECT COUNT(*)
                                            FROM   tenue.virement_interne)), (N'tenue.virement_interne_ligne', (SELECT COUNT(*)
                                                                                                                FROM   tenue.virement_interne_ligne)), (N'Atlantis : TransfertCompteACompte vivants', (SELECT COUNT(*)
                                                                                                                                                                                                       FROM   AtlantisBeko.dbo.TransfertCompteACompte
                                                                                                                                                                                                       WHERE  IsDeleted = 0)), (N'valorisation.simulation', (SELECT COUNT(*)
                                                                                                                                                                                                                                                             FROM   valorisation.simulation)), (N'valorisation.simulation (sans titre repris)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                 FROM   valorisation.simulation
                                                                                                                                                                                                                                                                                                                                                 WHERE  id_titre IS NULL)), (N'valorisation.simulation (sans compte repris)', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                               FROM   valorisation.simulation
                                                                                                                                                                                                                                                                                                                                                                                                                               WHERE  id_compte_titre IS NULL)), (N'Atlantis : SouscriptionSimulation vivantes', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  FROM   AtlantisBeko.dbo.SouscriptionSimulation
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  WHERE  ISNULL(IsDeleted, 0) = 0))) AS t(nom, lignes);