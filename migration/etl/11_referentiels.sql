-- Reprise Atlantis → Beko, passe 1 : référentiels (devises, pays, marchés, société de bourse, sociétés,
-- types de client, de compte, d'opération et de commission, séquences, comptes dépositaire).
-- Lecture seule sur AtlantisBeko. Les listes (10_listes.sql) doivent être chargées avant.
--
-- Pays et villes : Atlantis a deux jeux de tables. Les fiches (Personne, PersonneContact, AdminStructure)
-- pointent sur par.Pays et par.Ville ; dbo.Pays et dbo.Ville ne sont utilisées par aucune fiche et ne sont pas reprises.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

-- Devises -------------------------------------------------------------------------------------------
-- La devise système (XAF) existe déjà : on lui rattache seulement la ligne Atlantis.
-- actif : Atlantis marque toutes les devises actives et n'en propose que quelques-unes à la saisie (Afficher).
UPDATE d
SET    legacy_id_atlantis = s.IdDevise,
       symbole            = NULLIF (LTRIM(RTRIM(s.Symbole)), ''),
       modifie_le         = SYSUTCDATETIME(),
       modifie_par        = N'reprise_atlantis'
FROM   referentiel.devise AS d
       INNER JOIN
       AtlantisBeko.dbo.Devise AS s
       ON s.CodeIso COLLATE DATABASE_DEFAULT = d.code_iso;

INSERT referentiel.devise (
  code_iso,
  libelle,
  symbole,
  nb_decimales,
  devise_systeme,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT s.CodeIso,
       LEFT(s.Libelle, 128),
       NULLIF (LTRIM(RTRIM(s.Symbole)), ''),
       CASE WHEN s.CodeIso IN ('BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF') THEN 0 WHEN s.CodeIso IN ('BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND') THEN 3 ELSE 2 END,
       0,
       IIF (ISNULL(s.Actif, 1) = 1
            AND ISNULL(s.IsDeleted, 0) = 0
            AND s.Afficher = 'Oui', 1, 0),
       s.IdDevise,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Devise AS s
WHERE  LEN(s.CodeIso) = 3
       AND NOT EXISTS (SELECT 1
                       FROM   referentiel.devise AS d
                       WHERE  d.code_iso = s.CodeIso COLLATE DATABASE_DEFAULT);

-- Pays et localités ---------------------------------------------------------------------------------
-- PaysUEMOA : dans cette installation, le drapeau désigne les six pays de la CEMAC (Atlantis vient de la zone
-- UEMOA, les libellés ont été adaptés, pas le nom de la colonne). Il alimente donc pays_cemac.
INSERT referentiel.pays (
  code_alpha2,
  code_alpha3,
  libelle,
  nationalite,
  indicatif,
  zone,
  code_regulateur,
  pays_gafi,
  pays_cemac,
  pays_uemoa,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT UPPER(s.CodeAlpha2),
       UPPER(NULLIF (LTRIM(RTRIM(s.CodeAlpha3)), '')),
       LEFT(s.Libelle, 128),
       NULLIF (LTRIM(RTRIM(s.Nationalite)), ''),
       LEFT(NULLIF (LTRIM(RTRIM(s.Indicatif)), ''), 8),
       z.code,
       NULLIF (LTRIM(RTRIM(s.CodeRegulateur)), ''),
       IIF (s.PaysGAFI = 'Oui', 1, 0),
       IIF (s.PaysUEMOA = 'Oui', 1, 0),
       0,
       N'par.Pays',
       s.IdPays,
       N'reprise_atlantis'
FROM   AtlantisBeko.par.Pays AS s
       LEFT OUTER JOIN
       referentiel.liste_valeur AS z
       ON z.legacy_table_atlantis = N'par.Zone'
          AND z.legacy_id_atlantis = s.IdZone
WHERE  s.IsDeleted = 0
       AND LEN(s.CodeAlpha2) = 2;

INSERT referentiel.localite (
  type_localite,
  libelle,
  id_parent,
  id_pays,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT N'VILLE',
       LTRIM(RTRIM(s.Libelle)),
       NULL,
       p.id,
       N'par.Ville',
       s.IdVille,
       N'reprise_atlantis'
FROM   AtlantisBeko.par.Ville AS s
       LEFT OUTER JOIN
       referentiel.pays AS p
       ON p.legacy_table_atlantis = N'par.Pays'
          AND p.legacy_id_atlantis = s.IdPays
WHERE  s.IsDeleted = 0;

-- Atlantis ne rattache ni la commune à une ville, ni le quartier à une commune : id_parent reste vide.
INSERT referentiel.localite (
  type_localite,
  libelle,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT N'COMMUNE',
       LTRIM(RTRIM(s.Libelle)),
       N'par.Commune',
       s.IdCommune,
       N'reprise_atlantis'
FROM   AtlantisBeko.par.Commune AS s
WHERE  s.IsDeleted = 0;

INSERT referentiel.localite (
  type_localite,
  libelle,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT N'QUARTIER',
       LTRIM(RTRIM(s.Libelle)),
       N'par.Quartier',
       s.IdQuartier,
       N'reprise_atlantis'
FROM   AtlantisBeko.par.Quartier AS s
WHERE  s.IsDeleted = 0;

-- Marchés -------------------------------------------------------------------------------------------
-- Atlantis ne donne pas de code aux marchés : code provisoire MB<identifiant Atlantis>, à renommer par BEKO.
INSERT referentiel.marche (
  code,
  libelle,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT N'MB' + CAST (s.IdMarcheBoursier AS NVARCHAR (10)),
       LTRIM(RTRIM(s.Libelle)),
       IIF (ISNULL(s.Actif, 1) = 1
            AND ISNULL(s.IsDeleted, 0) = 0, 1, 0),
       s.IdMarcheBoursier,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.MarcheBoursier AS s;

-- Société de bourse ---------------------------------------------------------------------------------
-- Les taux portés par la fiche Atlantis (courtage, droits de garde, TVA…) ne sont pas repris ici : ils relèvent
-- du barème et de la fiscalité, que BEKO doit fournir (décision D8).
INSERT referentiel.etablissement (
  raison_sociale,
  forme_juridique,
  numero_agrement,
  date_agrement,
  code_depositaire,
  code_societe,
  rccm,
  capital_social,
  adresse,
  telephones,
  email,
  site_web,
  id_marche,
  code_devise_systeme,
  legacy_id_atlantis,
  cree_par
)
SELECT s.RaisonSociale,
       fj.code,
       NULLIF (LTRIM(RTRIM(s.NumeroAgrement)), ''),
       s.DateAgrement,
       NULLIF (LTRIM(RTRIM(s.CodeDCBR)), ''),
       NULLIF (LTRIM(RTRIM(s.CodeSociete)), ''),
       NULLIF (LTRIM(RTRIM(s.RegistreDeCommerce)), ''),
       s.CapitalSocial,
       NULLIF (CONCAT_WS(N' — ', NULLIF (LTRIM(RTRIM(s.AdresseGeographique)), ''), NULLIF (LTRIM(RTRIM(s.AdressePostale)), '')), N''),
       LEFT(NULLIF (CONCAT_WS(N' / ', NULLIF (LTRIM(RTRIM(s.Telephone)), ''), NULLIF (LTRIM(RTRIM(s.TelephoneMobile)), '')), N''), 128),
       NULLIF (LTRIM(RTRIM(s.Email)), ''),
       NULLIF (LTRIM(RTRIM(s.SiteWeb)), ''),
       m.id,
       s.DeviseSysteme,
       s.IdStructure,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.AdminStructure AS s
       LEFT OUTER JOIN
       referentiel.liste_valeur AS fj
       ON fj.legacy_table_atlantis = N'par.FormeJuridique'
          AND fj.legacy_id_atlantis = s.IdFormeJuridique
       LEFT OUTER JOIN
       referentiel.marche AS m
       ON m.legacy_id_atlantis = s.IdMarcheBoursier;

-- Sociétés et contreparties -------------------------------------------------------------------------
-- La société 0 « Non Précisé » n'est pas reprise : les fiches qui la portent ont une référence vide dans Beko.
INSERT referentiel.societe (
  code,
  code_banque,
  raison_sociale,
  sigle,
  forme_juridique,
  secteur_activite,
  representant,
  fonction_representant,
  adresse,
  telephones,
  email,
  site_web,
  id_pays,
  numero_agrement,
  date_agrement,
  actif,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(s.Code)),
       NULLIF (LTRIM(RTRIM(s.CodeBanque)), ''),
       LTRIM(RTRIM(s.RaisonSociale)),
       LEFT(NULLIF (LTRIM(RTRIM(s.Sigle)), ''), 64),
       fj.code,
       sa.code,
       NULLIF (LTRIM(RTRIM(s.NomRepresentant)), ''),
       LEFT(NULLIF (LTRIM(RTRIM(s.Fonction)), ''), 128),
       NULLIF (LTRIM(RTRIM(s.Adresse)), ''),
       LEFT(NULLIF (CONCAT_WS(N' / ', NULLIF (LTRIM(RTRIM(s.Telephone)), ''), NULLIF (LTRIM(RTRIM(s.Mobile)), '')), N''), 128),
       NULLIF (LTRIM(RTRIM(s.Email)), ''),
       NULLIF (LTRIM(RTRIM(s.SiteWeb)), ''),
       p.id,
       NULLIF (LTRIM(RTRIM(s.NumeroAgrement)), ''),
       s.DateAgrement,
       IIF (ISNULL(s.Actif, 1) = 1
            AND ISNULL(s.IsDeleted, 0) = 0, 1, 0),
       N'Societe',
       s.IdSociete,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Societe AS s
       LEFT OUTER JOIN
       referentiel.liste_valeur AS fj
       ON fj.legacy_table_atlantis = N'par.FormeJuridique'
          AND fj.legacy_id_atlantis = s.IdFormeJuridique
       LEFT OUTER JOIN
       referentiel.liste_valeur AS sa
       ON sa.legacy_table_atlantis = N'par.SecteurActivite'
          AND sa.legacy_id_atlantis = s.IdSecteurActivite
       LEFT OUTER JOIN
       referentiel.pays AS p
       ON p.legacy_table_atlantis = N'par.Pays'
          AND p.legacy_id_atlantis = s.IdPays
WHERE  s.IdSociete <> 0;

-- Dépositaires : table à part dans Atlantis, sociétés portant le rôle DEPOSITAIRE dans Beko.
INSERT referentiel.societe (
  code,
  raison_sociale,
  adresse,
  actif,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT N'DEP_' + CAST (s.IdDepositaire AS NVARCHAR (10)),
       LTRIM(RTRIM(s.Nom)),
       NULLIF (LTRIM(RTRIM(s.AdresseGeographique)), ''),
       IIF (ISNULL(s.Actif, 1) = 1
            AND ISNULL(s.IsDeleted, 0) = 0, 1, 0),
       N'Depositaire',
       s.IdDepositaire,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Depositaire AS s;

INSERT referentiel.societe_role (
  id_societe,
  role,
  legacy_id_atlantis,
  cree_par
)
SELECT   so.id,
         ts.code,
         MIN(st.IdSocieteType),
         N'reprise_atlantis'
FROM     AtlantisBeko.dbo.SocieteType AS st
         INNER JOIN
         referentiel.societe AS so
         ON so.legacy_table_atlantis = N'Societe'
            AND so.legacy_id_atlantis = st.IdSociete
         INNER JOIN
         referentiel.liste_valeur AS ts
         ON ts.legacy_table_atlantis = N'dbo.TypeSociete'
            AND ts.legacy_id_atlantis = st.IdTypeSociete
WHERE    ISNULL(st.IsDeleted, 0) = 0
GROUP BY so.id, ts.code;

-- Une société inscrite comme émetteur dans Atlantis (table Emetteur) porte le rôle EMETTEUR même si son type ne le dit pas.
INSERT referentiel.societe_role (
  id_societe,
  role,
  cree_par
)
SELECT DISTINCT so.id,
                N'EMETTEUR',
                N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Emetteur AS e
       INNER JOIN
       referentiel.societe AS so
       ON so.legacy_table_atlantis = N'Societe'
          AND so.legacy_id_atlantis = e.IdSociete
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.societe_role AS r
                   WHERE  r.id_societe = so.id
                          AND r.role = N'EMETTEUR');

-- Atlantis tient les dépositaires dans une table à part, hors de TypeSociete : le rôle rejoint la liste des types
-- de société, pour que le référentiel des sociétés (EXD-022) les propose tous.
INSERT referentiel.liste_valeur (code_domaine, code, libelle, ordre, cree_par)
SELECT N'TYPE_SOCIETE', N'DEPOSITAIRE', N'Dépositaire central', 11, N'reprise_atlantis'
WHERE  NOT EXISTS (SELECT 1 FROM referentiel.liste_valeur WHERE code_domaine = N'TYPE_SOCIETE' AND code = N'DEPOSITAIRE');

INSERT referentiel.societe_role (
  id_societe,
  role,
  cree_par
)
SELECT so.id,
       N'DEPOSITAIRE',
       N'reprise_atlantis'
FROM   referentiel.societe AS so
WHERE  so.legacy_table_atlantis = N'Depositaire';

-- Types de client, catégories de compte, groupes ----------------------------------------------------
-- type_personne vide = le type vaut pour les personnes physiques et morales.
INSERT referentiel.type_client (
  code,
  libelle,
  type_personne,
  prefixe,
  suffixe,
  longueur,
  zone,
  resident,
  id_pays_residence,
  code_regulateur,
  code_compta,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(s.Code)),
       LTRIM(RTRIM(s.Libelle)),
       CASE WHEN s.Code LIKE 'PP[_]PM[_]%' THEN NULL WHEN s.Code LIKE 'PP[_]%' THEN N'PP' WHEN s.Code LIKE 'PM[_]%' THEN N'PM' END,
       NULLIF (LTRIM(RTRIM(s.Prefixe)), ''),
       NULLIF (LTRIM(RTRIM(s.Surfixe)), ''),
       s.Longueur,
       z.code,
       s.Resident,
       p.id,
       NULLIF (LTRIM(RTRIM(s.CodeRegulateur)), ''),
       NULLIF (LTRIM(RTRIM(s.CodeCompta)), ''),
       s.IdTypeClient,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.TypeClient AS s
       LEFT OUTER JOIN
       referentiel.liste_valeur AS z
       ON z.legacy_table_atlantis = N'par.Zone'
          AND z.legacy_id_atlantis = s.IdZone
       LEFT OUTER JOIN
       referentiel.pays AS p
       ON p.legacy_table_atlantis = N'par.Pays'
          AND p.legacy_id_atlantis = s.IdPaysResidence;

INSERT referentiel.categorie_compte (
  code,
  libelle,
  type_personne,
  prefixe,
  suffixe,
  longueur,
  code_regulateur,
  code_compta,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(s.Code)),
       LTRIM(RTRIM(s.Libelle)),
       CASE WHEN s.PourPersonnePhysique = 'Oui'
                 AND s.PourPersonneMorale = 'Oui' THEN NULL WHEN s.PourPersonneMorale = 'Oui' THEN N'PM' WHEN s.PourPersonnePhysique = 'Oui' THEN N'PP' END,
       NULLIF (LTRIM(RTRIM(s.Prefixe)), ''),
       NULLIF (LTRIM(RTRIM(s.Surfixe)), ''),
       s.Longueur,
       NULLIF (LTRIM(RTRIM(s.CodeRegulateur)), ''),
       NULLIF (LTRIM(RTRIM(s.CodeCompta)), ''),
       s.IdCategorieCompte,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.CategorieCompte AS s;

-- Le groupe 0 « Standard » est un vrai groupe (barème standard) : il est repris.
INSERT referentiel.groupe_client (
  code,
  libelle,
  mode_gestion,
  type_personne,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(s.Code)),
       LTRIM(RTRIM(s.Libelle)),
       mg.code,
       CASE WHEN s.PourPersonnePhysique = 1
                 AND s.PourPersonneMorale = 1 THEN NULL WHEN s.PourPersonneMorale = 1 THEN N'PM' WHEN s.PourPersonnePhysique = 1 THEN N'PP' END,
       IIF (ISNULL(s.Actif, 1) = 1
            AND ISNULL(s.IsDeleted, 0) = 0, 1, 0),
       s.IdGroupe,
       N'reprise_atlantis'
FROM   AtlantisBeko.par.Groupe AS s
       LEFT OUTER JOIN
       referentiel.liste_valeur AS mg
       ON mg.legacy_table_atlantis = N'dbo.ModeGestionCompte'
          AND mg.legacy_id_atlantis = s.IdModeGestionCompte;

-- Types d'opération ---------------------------------------------------------------------------------
-- Seule TypeMouvement est la liste métier des types d'opération. TypeTransaction (sens d'un mouvement titres),
-- TypeOperation (actions du journal d'audit) et Origine (module d'origine) n'en sont pas : elles ne sont pas chargées ici.
-- famille et impact_titres n'existent pas dans Atlantis : classement proposé, à valider par BEKO.
-- Un code porté par plusieurs lignes d'Atlantis (WEB et MOB depuis la mise à jour de novembre 2026) n'est repris qu'une fois :
-- la ligne la plus ancienne est gardée ; le type est saisissable si l'une des lignes est affichée dans Atlantis.
IF EXISTS (SELECT 1
           FROM   AtlantisBeko.dbo.Mouvement AS m
                  INNER JOIN
                  AtlantisBeko.dbo.TypeMouvement AS t
                  ON t.IdTypeMouvement = m.IdTypeMouvement
           WHERE  EXISTS (SELECT 1
                          FROM   AtlantisBeko.dbo.TypeMouvement AS d
                          WHERE  LTRIM(RTRIM(d.Code)) = LTRIM(RTRIM(t.Code))
                                 AND d.IdTypeMouvement < t.IdTypeMouvement))
  THROW 51000, N'Un mouvement Atlantis désigne un type en double (même code, identifiant plus récent) : ce type ne serait pas repris.', 1;

INSERT referentiel.type_operation (
  code,
  libelle,
  famille,
  sens_especes,
  impact_titres,
  genere_ecriture,
  virement_bancaire,
  code_import,
  saisissable,
  actif,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(s.Code)),
       LTRIM(RTRIM(s.Libelle)),
       CASE WHEN s.Code IN ('APL', 'RTL', 'VCC', 'APL_AT', 'RTL_AT', 'NANT', 'VCCC', 'VCCD', 'TRAN_REG_SEANCE_DEBIT', 'TRAN_REG_SEANCE_CREDIT', 'CP_CAUTION', 'CP_CAUTION_RESTITUTION') THEN N'ESPECES' WHEN s.Code IN ('ACH', 'VTT', 'ACH_NC', 'VTT_NC', 'TRT', 'SOUS', 'SFCP', 'RFCP', 'SPRO', 'RPRO', 'FRA', 'CP_ACH_ACT', 'CP_ACH_OBL', 'CP_VTT_ACT_PLUS_VALUE', 'CP_VTT_ACT_MOINS_VALUE', 'CP_VTT_OBL_PLUS_VALUE', 'CP_VTT_OBL_MOINS_VALUE', 'SOUS_MAT', 'ACH_MAT', 'VEN_MAT', 'NAT_MAT', 'DE_NANT_MAT', 'TRSF_MAT', 'EMI_ACT', 'CAP_AUG', 'CAP_RED', 'SUCE_DEBIT', 'SUCE_CREDIT') THEN N'TITRES' WHEN s.Code IN ('PDV', 'REC', 'PIN', 'REB', 'AGT', 'DAT_CAP', 'DAT_INT', 'PDV_RE_FOND', 'REC_RE_FOND', 'PIN_RE_FOND', 'REB_RE_FOND', 'CP_CAUTION_INTERETS', 'CONSIGNATION_INTERETS') THEN N'REVENUS' WHEN s.Code IN ('REPD', 'SYD', 'SYC', 'IMC', 'IMD', 'RAN', 'ANC', 'AND', 'OPD') THEN N'TECHNIQUE' ELSE N'FRAIS' END,
       CASE s.Sens WHEN 'C' THEN N'CREDIT' WHEN 'D' THEN N'DEBIT' END,
       CASE WHEN s.Code IN ('ACH', 'ACH_NC', 'SOUS', 'SFCP', 'SPRO', 'CP_ACH_ACT', 'CP_ACH_OBL', 'SOUS_MAT', 'ACH_MAT', 'EMI_ACT', 'CAP_AUG', 'SUCE_CREDIT') THEN N'CREDIT' WHEN s.Code IN ('VTT', 'VTT_NC', 'TRT', 'REC', 'REB', 'RFCP', 'RPRO', 'CP_VTT_ACT_PLUS_VALUE', 'CP_VTT_ACT_MOINS_VALUE', 'CP_VTT_OBL_PLUS_VALUE', 'CP_VTT_OBL_MOINS_VALUE', 'VEN_MAT', 'CAP_RED', 'SUCE_DEBIT') THEN N'DEBIT' WHEN s.Code IN ('FRA', 'TRSF_MAT') THEN N'VARIABLE' END,
       ISNULL(s.EstSchemaComptable, 0),
       IIF (s.VirementBancaire = 'Oui', 1, 0),
       NULLIF (LTRIM(RTRIM(s.CodeImportation)), ''),
       (SELECT MAX(CAST (ISNULL(d.Afficher, 0) AS INT))
        FROM   AtlantisBeko.dbo.TypeMouvement AS d
        WHERE  LTRIM(RTRIM(d.Code)) = LTRIM(RTRIM(s.Code))),
       1,
       N'TypeMouvement',
       s.IdTypeMouvement,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.TypeMouvement AS s
WHERE  NOT EXISTS (SELECT 1
                   FROM   AtlantisBeko.dbo.TypeMouvement AS d
                   WHERE  LTRIM(RTRIM(d.Code)) = LTRIM(RTRIM(s.Code))
                          AND d.IdTypeMouvement < s.IdTypeMouvement);

-- Types de commission -------------------------------------------------------------------------------
-- nature_frais (COURTAGE, TVA, CSS…) reste vide : le rattachement dépend du barème attendu de BEKO (décision D8).
INSERT referentiel.type_commission (
  code,
  libelle,
  mode_calcul,
  type_facturation,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(s.CodeCommission)),
       LTRIM(RTRIM(s.Libelle)),
       s.BaseDeCalcul,
       NULLIF (LTRIM(RTRIM(s.TypeFacturation)), ''),
       IIF (ISNULL(s.Actif, 1) = 1
            AND s.IsDeleted = 0, 1, 0),
       s.IdTypeCommission,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.TypeCommission AS s;

-- Séquences de numéros de compte --------------------------------------------------------------------
-- Atlantis ne garde pas ici le dernier numéro attribué : derniere_valeur part de la borne basse moins un.
INSERT referentiel.sequence_numerotation (
  code,
  prefixe,
  suffixe,
  longueur,
  valeur_min,
  valeur_max,
  derniere_valeur,
  type_personne,
  legacy_table_atlantis,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(s.CodeSequence)),
       NULLIF (LTRIM(RTRIM(s.Prefixe)), ''),
       NULLIF (LTRIM(RTRIM(s.Surfixe)), ''),
       s.Longueur,
       s.ValeurMin,
       s.ValeurMax,
       ISNULL(s.ValeurMin - 1, 0),
       CASE WHEN s.TypePersonne IN ('PP', 'PM') THEN s.TypePersonne END,
       N'par.CompteSequence',
       s.IdCompteSequence,
       N'reprise_atlantis'
FROM   AtlantisBeko.par.CompteSequence AS s
WHERE  ISNULL(s.IsDeleted, 0) = 0;

-- Comptes ouverts chez le dépositaire central --------------------------------------------------------
INSERT tenue.compte_depositaire (
  code,
  reference_compte,
  type_compte,
  libelle,
  description,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(s.Code)),
       NULLIF (LTRIM(RTRIM(s.ReferenceCompteDCBR)), ''),
       NULLIF (LTRIM(RTRIM(s.TypeCompteDCBR)), ''),
       LTRIM(RTRIM(s.Libelle)),
       NULLIF (CONCAT_WS(N' — ', NULLIF (LTRIM(RTRIM(s.Description)), ''), NULLIF (LTRIM(RTRIM(s.DescriptionType)), '')), N''),
       s.IdTypeCompteDCBR,
       N'reprise_atlantis'
FROM   AtlantisBeko.par.TypeCompteDepositaire AS s
WHERE  ISNULL(s.IsDeleted, 0) = 0;

COMMIT TRANSACTION;

SELECT t.nom AS table_beko,
       t.lignes
FROM   (VALUES (N'referentiel.devise', (SELECT COUNT(*)
                                        FROM   referentiel.devise)), (N'referentiel.pays', (SELECT COUNT(*)
                                                                                            FROM   referentiel.pays)), (N'referentiel.localite', (SELECT COUNT(*)
                                                                                                                                                  FROM   referentiel.localite)), (N'referentiel.marche', (SELECT COUNT(*)
                                                                                                                                                                                                          FROM   referentiel.marche)), (N'referentiel.etablissement', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                       FROM   referentiel.etablissement)), (N'referentiel.societe', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                     FROM   referentiel.societe)), (N'referentiel.societe_role', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                  FROM   referentiel.societe_role)), (N'referentiel.type_client', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                   FROM   referentiel.type_client)), (N'referentiel.categorie_compte', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        FROM   referentiel.categorie_compte)), (N'referentiel.groupe_client', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               FROM   referentiel.groupe_client)), (N'referentiel.type_operation', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    FROM   referentiel.type_operation)), (N'referentiel.type_commission', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           FROM   referentiel.type_commission)), (N'referentiel.sequence_numerotation', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   referentiel.sequence_numerotation)), (N'tenue.compte_depositaire', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    FROM   tenue.compte_depositaire))) AS t(nom, lignes);