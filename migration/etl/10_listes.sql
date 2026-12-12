-- Reprise Atlantis → Beko, passe 1 : listes de valeurs simples (referentiel.liste_domaine, liste_valeur).
-- Chaque petite table de paramétrage d'Atlantis devient un domaine. Lecture seule sur AtlantisBeko.
--
-- Code d'une valeur : le code Atlantis s'il contient au moins une lettre (OBL, CHQ, INDIVIDUEL…), sinon le
-- libellé mis en majuscules sans accent ni ponctuation (CELIBATAIRE, GESTION_LIBRE…). L'identifiant Atlantis
-- reste dans legacy_id_atlantis : c'est lui qui sert à retrouver la valeur pendant la reprise.
-- Les lignes « Non Précisé » d'Atlantis ne sont pas reprises : dans Beko, une valeur absente est vide.
-- Les valeurs supprimées dans Atlantis sont reprises inactives, pour que les fiches qui les portent restent lisibles.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

CREATE TABLE #liste (
  domaine          NVARCHAR (64)   NOT NULL,
  libelle_domaine  NVARCHAR (255)  NOT NULL,
  source           NVARCHAR (128)  NOT NULL,
  id_source        BIGINT          NOT NULL,
  code_source      NVARCHAR (150)  NULL,
  libelle          NVARCHAR (255)  NULL,
  ordre            INT             NULL,
  actif            BIT             NOT NULL,
  type_personne    NVARCHAR (2)    NULL,
  valeur_numerique DECIMAL (18, 4) NULL,
  code_regulateur  NVARCHAR (32)   NULL
);

-- Personnes
INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'CIVILITE',
       N'Civilité',
       N'par.Civilite',
       s.IdCivilite,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.Civilite AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'SITUATION_MATRIMONIALE',
       N'Situation matrimoniale',
       N'par.SituationMatrimoniale',
       s.IdSituationMatrimoniale,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.SituationMatrimoniale AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'REGIME_MATRIMONIAL',
       N'Régime matrimonial',
       N'par.RegimeMatrimoniale',
       s.IdRegimeMatrimoniale,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.RegimeMatrimoniale AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'TYPE_PIECE_IDENTITE',
       N'Type de pièce d''identité',
       N'par.TypePieceIdentite',
       s.IdTypePieceIdentite,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.TypePieceIdentite AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'FORME_JURIDIQUE',
       N'Forme juridique',
       N'par.FormeJuridique',
       s.IdFormeJuridique,
       s.Code,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.FormeJuridique AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'LANGUE',
       N'Langue',
       N'dbo.Langue',
       s.IdLangue,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND ISNULL(s.IsDeleted, 0) = 0, 1, 0)
FROM   AtlantisBeko.dbo.Langue AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'LIEN_PARENTE',
       N'Lien de parenté',
       N'par.LienParente',
       s.IdLienParente,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.LienParente AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'PROFESSION',
       N'Profession',
       N'par.Profession',
       s.IdProfession,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.Profession AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'TYPE_PROFESSION',
       N'Type de profession',
       N'par.TypeProfession',
       s.IdTypeProfession,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.TypeProfession AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'SECTEUR_ACTIVITE',
       N'Secteur d''activité',
       N'par.SecteurActivite',
       s.IdSecteurActivite,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.SecteurActivite AS s;

-- Clients et connaissance du client
INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif,
  type_personne
)
SELECT N'CATEGORIE_CLIENT',
       N'Catégorie de client',
       N'par.CategorieClient',
       s.IdCategorieClient,
       s.Code,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       CASE WHEN s.PourPersonnePhysique = 1
                 AND ISNULL(s.PourPersonneMorale, 0) = 0 THEN N'PP' WHEN s.PourPersonneMorale = 1
                                                                         AND ISNULL(s.PourPersonnePhysique, 0) = 0 THEN N'PM' END
FROM   AtlantisBeko.par.CategorieClient AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'ZONE',
       N'Zone géographique',
       N'par.Zone',
       s.IdZone,
       s.CodeZone,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.Zone AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'CATEGORIE_FATCA',
       N'Catégorie FATCA',
       N'par.CategorieFatca',
       s.IdCategorieFatca,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.CategorieFatca AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'ORIGINE_FONDS',
       N'Origine des fonds',
       N'par.OrigineFond',
       s.IdOrigineFond,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.OrigineFond AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'TRANCHE_REVENU',
       N'Tranche de revenu annuel',
       N'par.TrancheRevenuAnnuel',
       s.IdTrancheRevenuAnnuel,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.TrancheRevenuAnnuel AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'TRANCHE_CHIFFRE_AFFAIRES',
       N'Tranche de chiffre d''affaires',
       N'par.TrancheChiffreAffaire',
       s.IdTrancheChiffreAffaire,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.TrancheChiffreAffaire AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'TRANCHE_INVESTISSEMENT',
       N'Tranche d''investissement',
       N'par.TrancheInvestissement',
       s.IdTrancheInvestissement,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.TrancheInvestissement AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'TRANCHE_PATRIMOINE',
       N'Tranche de valeur du patrimoine',
       N'par.TrancheValeurPatrimoine',
       s.IdTrancheValeurPatrimoine,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.TrancheValeurPatrimoine AS s;

-- Profil d'investissement
INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'PROFIL_INVESTISSEMENT',
       N'Profil d''investissement',
       N'par.ProfilDinvestissement',
       s.IdProfilDinvestissement,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.ProfilDinvestissement AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'NIVEAU_CONNAISSANCE',
       N'Niveau de connaissance des marchés',
       N'par.NiveauConnaissance',
       s.IdNiveauConnaissance,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.NiveauConnaissance AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'HORIZON_PLACEMENT',
       N'Horizon de placement',
       N'par.HorizonPlacement',
       s.IdHorizonPlacement,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.HorizonPlacement AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'OBJECTIF_INVESTISSEMENT',
       N'Objectif d''investissement',
       N'par.ObjectifInvestissement',
       s.IdObjectifInvestissement,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.ObjectifInvestissement AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'AVERSION_RISQUE',
       N'Aversion au risque',
       N'par.AversionRisque',
       s.IdAversionRisque,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.AversionRisque AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'CONTRAINTE_LIQUIDITE',
       N'Contrainte de liquidité',
       N'par.ContrainteLiquidite',
       s.IdContrainteLiquidite,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.ContrainteLiquidite AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'NIVEAU_RENDEMENT',
       N'Niveau de rendement souhaité',
       N'par.NiveauRendement',
       s.IdNiveauRendement,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.NiveauRendement AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif,
  valeur_numerique
)
SELECT N'TYPE_PLACEMENT',
       N'Type de placement',
       N'par.TypePlacement',
       s.IdTypePlacement,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.Valeur
FROM   AtlantisBeko.par.TypePlacement AS s;

-- Comptes
INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif,
  type_personne
)
SELECT N'TYPE_COMPTE',
       N'Type de compte',
       N'dbo.TypeCompte',
       s.IdTypeCompte,
       s.Code,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND ISNULL(s.IsDeleted, 0) = 0, 1, 0),
       CASE WHEN s.TypePersonne IN ('PP', 'PM') THEN s.TypePersonne END
FROM   AtlantisBeko.dbo.TypeCompte AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif,
  code_regulateur
)
SELECT N'MODE_GESTION',
       N'Mode de gestion du compte',
       N'dbo.ModeGestionCompte',
       s.IdModeGestionCompte,
       s.Code,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND ISNULL(s.IsDeleted, 0) = 0, 1, 0),
       s.CodeRegulateur
FROM   AtlantisBeko.dbo.ModeGestionCompte AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'ETAT_COMPTE',
       N'État du compte',
       N'dbo.CompteEtat',
       s.IdEtatCompte,
       s.CodeEtatCompte,
       s.Libelle,
       1
FROM   AtlantisBeko.dbo.CompteEtat AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'MODE_RECEPTION',
       N'Mode de réception et d''envoi',
       N'par.ModeReception',
       s.IdModeReception,
       s.Code,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.ModeReception AS s;

-- Titres
INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  ordre,
  actif
)
SELECT N'TYPE_TITRE',
       N'Type de titre',
       N'dbo.TypeTitre',
       s.IdTypeTitre,
       s.CodeTypeTitre,
       s.Libelle,
       s.Ordre,
       1
FROM   AtlantisBeko.dbo.TypeTitre AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'CATEGORIE_TITRE',
       N'Catégorie de titre',
       N'par.CategorieTitre',
       s.IdCategorieTitre,
       s.Code,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.par.CategorieTitre AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'MODE_AMORTISSEMENT',
       N'Mode d''amortissement',
       N'dbo.ModeAmortissement',
       s.IdModeAmortissement,
       s.Code,
       s.Libelle,
       1
FROM   AtlantisBeko.dbo.ModeAmortissement AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'PERIODICITE',
       N'Périodicité',
       N'dbo.Periodicite',
       s.IdPeriodicite,
       s.Code,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1, 1, 0)
FROM   AtlantisBeko.dbo.Periodicite AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'TYPE_FONDS',
       N'Type de fonds (OPCVM)',
       N'dbo.FcpType',
       s.IdFcpType,
       s.Libelle,
       IIF (s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.dbo.FcpType AS s;

-- Opérations et sociétés
INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'TYPE_ALERTE',
       N'Type d''alerte',
       N'par.TypeAlerte',
       s.IdTypeAlerte,
       s.CodeTypeAlerte,
       s.Libelle,
       1
FROM   AtlantisBeko.par.TypeAlerte AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'MODE_REGLEMENT',
       N'Mode de règlement',
       N'dbo.ModeReglement',
       s.IdModeReglement,
       s.Code,
       s.Libelle,
       1
FROM   AtlantisBeko.dbo.ModeReglement AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'TYPE_SOCIETE',
       N'Rôle d''une société',
       N'dbo.TypeSociete',
       s.IdTypeSociete,
       s.Code,
       s.Libelle,
       IIF (ISNULL(s.Actif, 1) = 1
            AND ISNULL(s.IsDeleted, 0) = 0, 1, 0)
FROM   AtlantisBeko.dbo.TypeSociete AS s;

-- Marché (lot 2). « Afficher = Non » dans Atlantis : la valeur n'est plus proposée à la saisie.
INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'SENS_ORDRE',
       N'Sens d''un ordre',
       N'dbo.SensOrdre',
       s.IdSensOrdre,
       s.Code,
       s.Libelle,
       1
FROM   AtlantisBeko.dbo.SensOrdre AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'TYPE_ORDRE',
       N'Type d''ordre',
       N'dbo.TypeOrdre',
       s.IdTypeOrdre,
       s.Code,
       s.Libelle,
       IIF (ISNULL(s.Afficher, 'Oui') = 'Non', 0, 1)
FROM   AtlantisBeko.dbo.TypeOrdre AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'VALIDITE_ORDRE',
       N'Validité d''un ordre',
       N'dbo.ValiditeOrdre',
       s.IdValiditeOrdre,
       s.Code,
       s.Libelle,
       IIF (ISNULL(s.Afficher, 'Oui') = 'Non', 0, 1)
FROM   AtlantisBeko.dbo.ValiditeOrdre AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'TYPE_TRANSFERT',
       N'Type de transfert de titres',
       N'dbo.TypeTransfert',
       s.IdTypeTransfert,
       s.code,
       s.Libelle,
       1
FROM   AtlantisBeko.dbo.TypeTransfert AS s;

-- Restitution (lot 4) : lignes du résumé de séance. Le code Atlantis est écrit sans séparateur
-- (TransfertTitreValideEntrant) : un tiret bas est glissé devant chaque majuscule qui suit une minuscule.
INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  ordre,
  actif
)
SELECT N'RESUME_SEANCE_LIGNE',
       N'Ligne du résumé de séance',
       N'dbo.JourneeResumeParametre',
       s.IdJourneeResumeParametre,
       s.CodeParametre,
       s.Libelle,
       ROW_NUMBER() OVER (ORDER BY g.premier, s.Ordre, s.IdJourneeResumeParametre),
       IIF (ISNULL(s.Afficher, 'Oui') = 'Non', 0, 1)
FROM   AtlantisBeko.dbo.JourneeResumeParametre AS s
       CROSS APPLY (SELECT MIN(r.IdJourneeResumeParametre) AS premier
                    FROM   AtlantisBeko.dbo.JourneeResumeParametre AS r
                    WHERE  r.TypeParametre = s.TypeParametre) AS g;

DECLARE @i AS INT = 150;

WHILE @i > 1
  BEGIN
    UPDATE #liste
    SET    code_source = STUFF(code_source, @i, 0, N'_')
    WHERE  domaine = N'RESUME_SEANCE_LIGNE'
           AND @i <= LEN(code_source)
           AND SUBSTRING(code_source, @i, 1) COLLATE Latin1_General_BIN2 LIKE N'[A-Z]'
           AND SUBSTRING(code_source, @i - 1, 1) COLLATE Latin1_General_BIN2 LIKE N'[a-z]';
    SET @i -= 1;
  END

-- Conformité et comptabilité (lot 5). La nature « Aucune » (identifiant 0) n'est pas reprise : dans Beko,
-- un compte sans nature a une nature vide.
INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  libelle,
  actif
)
SELECT N'NATURE_COMPTE_GENERAL',
       N'Nature d''un compte général',
       N'dbo.ComptaNatureCompte',
       s.IdNatureCompte,
       s.Libelle,
       IIF (s.IsDeleted = 0, 1, 0)
FROM   AtlantisBeko.dbo.ComptaNatureCompte AS s
WHERE  s.IdNatureCompte <> 0;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'CATEGORIE_COMPTABLE_TITRE',
       N'Catégorie comptable d''un titre',
       N'dbo.ComptaCompteGeneralTitre',
       s.IdComptaCompteGeneralTitre,
       s.Code,
       s.Libelle,
       1
FROM   AtlantisBeko.dbo.ComptaCompteGeneralTitre AS s;

INSERT #liste (
  domaine,
  libelle_domaine,
  source,
  id_source,
  code_source,
  libelle,
  actif
)
SELECT N'CRITERE_RISQUE_LABFT',
       N'Critère de risque LAB-FT',
       N'par.LabFTCritere',
       s.IdLabFTCritere,
       s.Code,
       s.Libelle,
       1
FROM   AtlantisBeko.par.LabFTCritere AS s;

DELETE #liste
WHERE  NULLIF (LTRIM(RTRIM(libelle)), N'') IS NULL
       OR LTRIM(RTRIM(libelle)) IN (N'Non Précisé', N'Non précisé', N'Non Precise');

-- Construction du code.
CREATE TABLE #code (
  source    NVARCHAR (128) NOT NULL,
  id_source BIGINT         NOT NULL,
  domaine   NVARCHAR (64)  NOT NULL,
  code      NVARCHAR (64)  NOT NULL,
  PRIMARY KEY (source, id_source)
);

-- Ponctuation remplacée par un tiret bas : signes ASCII, tabulation, espace insécable, apostrophe et tirets
-- typographiques, degré, guillemets. La chaîne ne finit pas par une espace (LEN l'ignorerait).
DECLARE @ponctuation AS NVARCHAR (60) = N'-''/.,()&+:;%"<>=[]!?*#@\| ' + NCHAR(9) + NCHAR(160) + NCHAR(8217) + NCHAR(8212) + NCHAR(8211) + NCHAR(176) + NCHAR(171) + NCHAR(187);

WITH brut
AS   (-- Le passage par la page de codes 1253 retire les accents (é → e).
      SELECT l.source,
             l.id_source,
             l.domaine,
             CAST (UPPER(CAST (LTRIM(RTRIM(CASE WHEN l.code_source LIKE N'%[A-Za-z]%' THEN l.code_source ELSE l.libelle END)) AS VARCHAR (255)) COLLATE SQL_Latin1_General_CP1253_CI_AI) AS NVARCHAR (255)) COLLATE DATABASE_DEFAULT AS c
      FROM   #liste AS l),
     propre
AS   (SELECT b.source,
             b.id_source,
             b.domaine,
             TRIM(N'_' FROM REPLACE(REPLACE(REPLACE(REPLACE(TRANSLATE(b.c, @ponctuation, REPLICATE(N'_', LEN(@ponctuation))), N'____', N'_'), N'___', N'_'), N'__', N'_'), N'__', N'_')) AS c
      FROM   brut AS b),
     valide
AS   (SELECT p.source,
             p.id_source,
             p.domaine,
             CASE WHEN p.c = N''
                       OR LEN(p.c) > 48
                       OR (p.c COLLATE Latin1_General_BIN2) LIKE N'%[^A-Z0-9_]%' THEN N'V' + CAST (p.id_source AS NVARCHAR (20)) ELSE p.c END AS c
      FROM   propre AS p),
     rang
AS   (SELECT v.*,
             ROW_NUMBER() OVER (PARTITION BY v.domaine, v.c ORDER BY v.id_source) AS rn
      FROM   valide AS v)
INSERT #code (
  source,
  id_source,
  domaine,
  code
)
SELECT r.source,
       r.id_source,
       r.domaine,
       CASE WHEN r.rn = 1 THEN r.c ELSE r.c + N'_' + CAST (r.id_source AS NVARCHAR (20)) END
FROM   rang AS r;

BEGIN TRANSACTION;

INSERT referentiel.liste_domaine (
  code_domaine,
  libelle,
  legacy_table_atlantis
)
SELECT   l.domaine,
         MAX(l.libelle_domaine),
         MAX(l.source)
FROM     #liste AS l
GROUP BY l.domaine;

INSERT referentiel.liste_valeur (
  code_domaine,
  code,
  libelle,
  ordre,
  actif,
  type_personne,
  valeur_numerique,
  code_regulateur,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT l.domaine,
       c.code,
       LEFT(LTRIM(RTRIM(l.libelle)), 255),
       COALESCE (l.ordre, ROW_NUMBER() OVER (PARTITION BY l.domaine ORDER BY l.id_source)),
       l.actif,
       l.type_personne,
       l.valeur_numerique,
       NULLIF (LTRIM(RTRIM(l.code_regulateur)), N''),
       l.source,
       l.id_source,
       N'reprise_atlantis'
FROM   #liste AS l
       INNER JOIN
       #code AS c
       ON c.source = l.source
          AND c.id_source = l.id_source;

COMMIT TRANSACTION;

SELECT COUNT(DISTINCT code_domaine) AS domaines,
       COUNT(*) AS valeurs,
       SUM(CASE WHEN code LIKE N'V[0-9]%' THEN 1 ELSE 0 END) AS codes_de_repli
FROM   referentiel.liste_valeur;