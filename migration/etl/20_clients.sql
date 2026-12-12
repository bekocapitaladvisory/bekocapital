-- Reprise Atlantis → Beko, passe 2 : tiers, clients, connaissance du client, apporteurs d'affaires, émetteurs.
-- Lecture seule sur AtlantisBeko.
--
-- Atlantis : une ligne Client pointe sur une ligne Personne, complétée par PersonneContact, PersonneInfosAutre,
-- PersonneInfosProfessionnelle et PersonneInfosFinanciere (une ligne de chaque par personne).
-- Beko : un tiers (referentiel.tiers) porte l'identité ; le client, ses adresses, ses contacts et sa fiche de
-- connaissance client s'y rattachent.
-- Les références « Non Précisé » d'Atlantis (identifiant 0) deviennent des valeurs vides.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

BEGIN TRANSACTION;

-- Tiers ---------------------------------------------------------------------------------------------
INSERT referentiel.tiers (
  code,
  type_tiers,
  nom_ou_raison_sociale,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT LTRIM(RTRIM(c.NumeroClient)),
       p.TypePersonne,
       LTRIM(RTRIM(CONCAT(LTRIM(RTRIM(p.Nom)), N' ', CASE WHEN p.TypePersonne = 'PP' THEN LTRIM(RTRIM(ISNULL(p.PreNom, ''))) END))),
       p.IdPersonne,
       CAST (p.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       ISNULL(u.login, N'atlantis:' + CAST (p.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.Client AS c
       INNER JOIN
       AtlantisBeko.dbo.Personne AS p
       ON p.IdPersonne = c.IdPersonne
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = p.CreatedBy
WHERE  ISNULL(c.IsDeleted, 0) = 0;

INSERT referentiel.client_personne_physique (
  id_tiers,
  civilite,
  nom,
  prenom,
  nom_jeune_fille,
  date_naissance,
  lieu_naissance,
  nationalite,
  situation_matrimoniale,
  regime_matrimonial,
  nombre_enfants,
  nom_conjoint,
  niu,
  langue,
  cree_par
)
SELECT t.id,
       civ.code,
       LTRIM(RTRIM(p.Nom)),
       NULLIF (LTRIM(RTRIM(p.PreNom)), ''),
       NULLIF (LTRIM(RTRIM(p.NomJeuneFille)), ''),
       p.DateNaissance,
       LEFT(NULLIF (LTRIM(RTRIM(p.LieuNaissance)), ''), 255),
       po.code_alpha2,
       sm.code,
       rm.code,
       p.NombreEnfant,
       NULLIF (LTRIM(RTRIM(p.NomConjoint)), ''),
       LEFT(NULLIF (LTRIM(RTRIM(p.Ninea)), ''), 64),
       lg.code,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Personne AS p
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = p.IdPersonne
       LEFT OUTER JOIN
       AtlantisBeko.dbo.PersonneInfosAutre AS a
       ON a.IdPersonne = p.IdPersonne
       LEFT OUTER JOIN
       referentiel.liste_valeur AS civ
       ON civ.legacy_table_atlantis = N'par.Civilite'
          AND civ.legacy_id_atlantis = p.IdCivilite
       LEFT OUTER JOIN
       referentiel.liste_valeur AS sm
       ON sm.legacy_table_atlantis = N'par.SituationMatrimoniale'
          AND sm.legacy_id_atlantis = p.IdSituationMatrimoniale
       LEFT OUTER JOIN
       referentiel.liste_valeur AS rm
       ON rm.legacy_table_atlantis = N'par.RegimeMatrimoniale'
          AND rm.legacy_id_atlantis = p.IdRegimeMatrimoniale
       LEFT OUTER JOIN
       referentiel.liste_valeur AS lg
       ON lg.legacy_table_atlantis = N'dbo.Langue'
          AND lg.legacy_id_atlantis = a.IdLangue
       LEFT OUTER JOIN
       referentiel.pays AS po
       ON po.legacy_table_atlantis = N'par.Pays'
          AND po.legacy_id_atlantis = p.IdPaysOrigine
WHERE  p.TypePersonne = 'PP';

-- Personne morale : Atlantis range la date de création de la société dans DateNaissance.
INSERT referentiel.client_personne_morale (
  id_tiers,
  raison_sociale,
  forme_juridique,
  rccm,
  numero_contribuable,
  niu,
  date_creation,
  nationalite,
  cree_par
)
SELECT t.id,
       LTRIM(RTRIM(p.Nom)),
       fj.code,
       LEFT(NULLIF (LTRIM(RTRIM(p.RegistreCommerce)), ''), 64),
       LEFT(NULLIF (LTRIM(RTRIM(p.CompteContribuable)), ''), 64),
       LEFT(NULLIF (LTRIM(RTRIM(p.Ninea)), ''), 64),
       COALESCE (p.DateImmatriculation, p.DateNaissance),
       po.code_alpha2,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Personne AS p
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = p.IdPersonne
       LEFT OUTER JOIN
       referentiel.liste_valeur AS fj
       ON fj.legacy_table_atlantis = N'par.FormeJuridique'
          AND fj.legacy_id_atlantis = p.IdFormeJuridique
       LEFT OUTER JOIN
       referentiel.pays AS po
       ON po.legacy_table_atlantis = N'par.Pays'
          AND po.legacy_id_atlantis = p.IdPaysOrigine
WHERE  p.TypePersonne = 'PM';

INSERT referentiel.piece_identite (
  id_tiers,
  type_piece,
  numero,
  date_delivrance,
  date_expiration,
  etablie_par,
  lieu_etablissement,
  cree_par
)
SELECT t.id,
       tp.code,
       LEFT(NULLIF (LTRIM(RTRIM(p.NumeroPieceIdentite)), ''), 64),
       p.DatePieceIdentite,
       p.DateValiditePieceIdentite,
       NULLIF (LTRIM(RTRIM(p.PieceIdentiteEtabliPar)), ''),
       NULLIF (LTRIM(RTRIM(p.LieuPieceIdentite)), ''),
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Personne AS p
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = p.IdPersonne
       LEFT OUTER JOIN
       referentiel.liste_valeur AS tp
       ON tp.legacy_table_atlantis = N'par.TypePieceIdentite'
          AND tp.legacy_id_atlantis = p.IdTypePieceIdentite
WHERE  NULLIF (LTRIM(RTRIM(p.NumeroPieceIdentite)), '') IS NOT NULL
       OR tp.code IS NOT NULL;

-- Adresses ------------------------------------------------------------------------------------------
-- Atlantis ne relie pas le quartier à la ville : la localité de l'adresse est la ville, le nom du quartier
-- est ajouté au texte de l'adresse.
INSERT referentiel.tiers_adresse (
  id_tiers,
  type_adresse,
  adresse,
  code_postal,
  id_localite,
  id_pays,
  legacy_id_atlantis,
  cree_par
)
SELECT t.id,
       N'GEOGRAPHIQUE',
       NULLIF (CONCAT_WS(N', ', NULLIF (LTRIM(RTRIM(c.AdresseGeographique)), ''), NULLIF (LTRIM(RTRIM(q.Libelle)), '')), N''),
       NULL,
       v.id,
       COALESCE (pr.id, v.id_pays),
       c.IdPersonneContact,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.PersonneContact AS c
       INNER JOIN
       AtlantisBeko.dbo.Personne AS p
       ON p.IdPersonne = c.IdPersonne
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = c.IdPersonne
       LEFT OUTER JOIN
       referentiel.localite AS v
       ON v.legacy_table_atlantis = N'par.Ville'
          AND v.legacy_id_atlantis = c.IdVille
       LEFT OUTER JOIN
       AtlantisBeko.par.Quartier AS q
       ON q.IdQuartier = c.IdQuartier
          AND c.IdQuartier > 0
          AND q.IsDeleted = 0
       LEFT OUTER JOIN
       referentiel.pays AS pr
       ON pr.legacy_table_atlantis = N'par.Pays'
          AND pr.legacy_id_atlantis = p.IdPaysResidence
WHERE  NULLIF (LTRIM(RTRIM(c.AdresseGeographique)), '') IS NOT NULL
       OR v.id IS NOT NULL;

INSERT referentiel.tiers_adresse (
  id_tiers,
  type_adresse,
  adresse,
  code_postal,
  legacy_id_atlantis,
  cree_par
)
SELECT t.id,
       N'POSTALE',
       NULLIF (LTRIM(RTRIM(c.Adresse)), ''),
       LEFT(NULLIF (LTRIM(RTRIM(c.CodePostal)), ''), 32),
       c.IdPersonneContact,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.PersonneContact AS c
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = c.IdPersonne
WHERE  NULLIF (LTRIM(RTRIM(c.Adresse)), '') IS NOT NULL
       OR NULLIF (LTRIM(RTRIM(c.CodePostal)), '') IS NOT NULL;

INSERT referentiel.tiers_adresse (
  id_tiers,
  type_adresse,
  adresse,
  legacy_id_atlantis,
  cree_par
)
SELECT t.id,
       N'PROFESSIONNELLE',
       LTRIM(RTRIM(c.AdresseProfessionnelle)),
       c.IdPersonneContact,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.PersonneContact AS c
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = c.IdPersonne
WHERE  NULLIF (LTRIM(RTRIM(c.AdresseProfessionnelle)), '') IS NOT NULL;

-- Contacts : une ligne par adresse électronique ou numéro. Le premier de chaque type est le principal.
INSERT referentiel.tiers_contact (
  id_tiers,
  type_contact,
  valeur,
  rang,
  principal,
  legacy_id_atlantis,
  cree_par
)
SELECT t.id,
       x.type_contact,
       LEFT(LTRIM(RTRIM(x.valeur)), 255),
       ROW_NUMBER() OVER (PARTITION BY t.id, x.type_contact ORDER BY x.ordre),
       IIF (ROW_NUMBER() OVER (PARTITION BY t.id, x.type_contact ORDER BY x.ordre) = 1, 1, 0),
       c.IdPersonneContact,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.PersonneContact AS c
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = c.IdPersonne
       CROSS APPLY (VALUES (N'EMAIL', 1, c.Email), (N'EMAIL', 2, c.Email01), (N'EMAIL', 3, c.Email02), (N'MOBILE', 1, c.Mobile01), (N'MOBILE', 2, c.Mobile02), (N'MOBILE', 3, c.Mobile03), (N'FIXE', 1, c.TelFixe01), (N'FIXE', 2, c.TelFixe02), (N'FIXE', 3, c.TelFixe03), (N'FAX', 1, c.Fax)) AS x(type_contact, ordre, valeur)
WHERE  NULLIF (LTRIM(RTRIM(x.valeur)), '') IS NOT NULL;

-- Clients -------------------------------------------------------------------------------------------
-- statut : PROSPECT si Atlantis ne le compte pas encore comme client, INACTIF s'il est désactivé, sinon ACTIF.
INSERT referentiel.client (
  id_tiers,
  numero_client,
  id_type_client,
  categorie_client,
  id_groupe_client,
  zone,
  resident,
  id_pays_residence,
  statut,
  memo,
  legacy_id_atlantis,
  cree_le,
  cree_par
)
SELECT t.id,
       LTRIM(RTRIM(c.NumeroClient)),
       tc.id,
       cat.code,
       g.id,
       z.code,
       CASE p.Resident WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END,
       pr.id,
       CASE WHEN ISNULL(c.EstClient, 0) = 0 THEN N'PROSPECT' WHEN ISNULL(c.Actif, 1) = 0 THEN N'INACTIF' ELSE N'ACTIF' END,
       NULLIF (LTRIM(RTRIM(a.Observation)), ''),
       c.IdClient,
       CAST (c.DateCreation AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2 (3)),
       ISNULL(u.login, N'atlantis:' + CAST (c.CreatedBy AS NVARCHAR (20)))
FROM   AtlantisBeko.dbo.Client AS c
       INNER JOIN
       AtlantisBeko.dbo.Personne AS p
       ON p.IdPersonne = c.IdPersonne
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = c.IdPersonne
       LEFT OUTER JOIN
       AtlantisBeko.dbo.PersonneInfosAutre AS a
       ON a.IdPersonne = c.IdPersonne
       LEFT OUTER JOIN
       referentiel.type_client AS tc
       ON tc.legacy_id_atlantis = c.IdTypeClient
       LEFT OUTER JOIN
       referentiel.liste_valeur AS cat
       ON cat.legacy_table_atlantis = N'par.CategorieClient'
          AND cat.legacy_id_atlantis = c.IdCategorieClient
       LEFT OUTER JOIN
       referentiel.groupe_client AS g
       ON g.legacy_id_atlantis = c.IdGroupe
       LEFT OUTER JOIN
       referentiel.liste_valeur AS z
       ON z.legacy_table_atlantis = N'par.Zone'
          AND z.legacy_id_atlantis = c.IdZone
       LEFT OUTER JOIN
       referentiel.pays AS pr
       ON pr.legacy_table_atlantis = N'par.Pays'
          AND pr.legacy_id_atlantis = p.IdPaysResidence
       LEFT OUTER JOIN
       securite.utilisateur AS u
       ON u.legacy_table_atlantis = N'Utilisateur'
          AND u.legacy_id_atlantis = c.CreatedBy
WHERE  ISNULL(c.IsDeleted, 0) = 0;

-- Connaissance du client ----------------------------------------------------------------------------
INSERT referentiel.client_kyc (
  id_client,
  ppe,
  fonction_ppe,
  date_debut_ppe,
  date_fin_ppe,
  proche_ppe,
  nom_proche,
  lien_proche,
  fonction_proche,
  deja_sanctionne,
  categorie_fatca,
  id_pays_correspondance,
  id_pays_provenance_fonds,
  id_pays_destination_fonds,
  modalite_entree_relation,
  date_entree_relation,
  date_maj_kyc,
  autre_information,
  legacy_id_atlantis,
  cree_par
)
SELECT cl.id,
       IIF (a.PolitiquementEngage = 'Oui', 1, 0),
       NULLIF (LTRIM(RTRIM(a.FonctionPolitique)), ''),
       a.DateDebutFonctionPolitique,
       a.DateFinFonctionPolitique,
       IIF (a.ProchePolitiquementEngage = 'Oui', 1, 0),
       NULLIF (LTRIM(RTRIM(a.NomDuProche)), ''),
       LEFT(NULLIF (LTRIM(RTRIM(a.LienAvecProche)), ''), 64),
       NULLIF (LTRIM(RTRIM(a.FonctionPolitiqueDuProche)), ''),
       IIF (f.AeteDejaSanctionneParLeRegulateur = 'Oui', 1, 0),
       fa.code,
       pc.id,
       pp.id,
       pd.id,
       LEFT(NULLIF (LTRIM(RTRIM(a.ModaliteEntreeRelation)), ''), 255),
       a.DateEntreeRelation,
       a.DateMajKYC,
       NULLIF (LTRIM(RTRIM(a.AutreInformation)), ''),
       a.IdPersonneInfosAutre,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.PersonneInfosAutre AS a
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = a.IdPersonne
       INNER JOIN
       referentiel.client AS cl
       ON cl.id_tiers = t.id
       LEFT OUTER JOIN
       AtlantisBeko.dbo.PersonneInfosFinanciere AS f
       ON f.IdPersonne = a.IdPersonne
       LEFT OUTER JOIN
       referentiel.liste_valeur AS fa
       ON fa.legacy_table_atlantis = N'par.CategorieFatca'
          AND fa.legacy_id_atlantis = a.IdCategorieFatca
       LEFT OUTER JOIN
       referentiel.pays AS pc
       ON pc.legacy_table_atlantis = N'par.Pays'
          AND pc.legacy_id_atlantis = a.IdPaysCorrespondance
       LEFT OUTER JOIN
       referentiel.pays AS pp
       ON pp.legacy_table_atlantis = N'par.Pays'
          AND pp.legacy_id_atlantis = a.IdPaysProvenanceFond
       LEFT OUTER JOIN
       referentiel.pays AS pd
       ON pd.legacy_table_atlantis = N'par.Pays'
          AND pd.legacy_id_atlantis = a.IdPaysDestinationFond;

INSERT referentiel.client_profession (
  id_client,
  type_profession,
  profession,
  secteur_activite,
  fonction,
  employeur,
  adresse_employeur,
  dirigeant_societe_cotee,
  controle_societe,
  legacy_id_atlantis,
  cree_par
)
SELECT cl.id,
       tpf.code,
       pf.code,
       sa.code,
       NULLIF (LTRIM(RTRIM(i.Fonction)), ''),
       NULLIF (LTRIM(RTRIM(i.Employeur)), ''),
       NULLIF (LTRIM(RTRIM(i.AddresseEmployeur)), ''),
       CASE i.EstDirigeantSocieteCotee WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END,
       NULLIF (LTRIM(RTRIM(i.EstAuControleDeSociete)), ''),
       i.IdPersonneInfosProfessionnelle,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.PersonneInfosProfessionnelle AS i
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = i.IdPersonne
       INNER JOIN
       referentiel.client AS cl
       ON cl.id_tiers = t.id
       LEFT OUTER JOIN
       referentiel.liste_valeur AS tpf
       ON tpf.legacy_table_atlantis = N'par.TypeProfession'
          AND tpf.legacy_id_atlantis = i.IdTypeProfession
       LEFT OUTER JOIN
       referentiel.liste_valeur AS pf
       ON pf.legacy_table_atlantis = N'par.Profession'
          AND pf.legacy_id_atlantis = i.IdProfession
       LEFT OUTER JOIN
       referentiel.liste_valeur AS sa
       ON sa.legacy_table_atlantis = N'par.SecteurActivite'
          AND sa.legacy_id_atlantis = i.IdSecteurActivite;

-- Le profil d'investissement que porte aussi PersonneInfosFinanciere (horizon, niveau de connaissance…) est
-- repris depuis CompteProfilDinvestissement, par compte (21_comptes.sql). Le compte bancaire aussi.
INSERT referentiel.client_situation_financiere (
  id_client,
  revenu_annuel,
  tranche_revenu,
  tranche_chiffre_affaires,
  peut_epargner,
  montant_epargne,
  possede_compte_titre,
  est_mandate,
  est_fiducie,
  origine_fonds,
  origine_fonds_autre,
  legacy_id_atlantis,
  cree_par
)
SELECT cl.id,
       NULLIF (f.RevenuAnnuel, 0),
       tr.code,
       tca.code,
       CASE f.PeuxEpargnerRevenu WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END,
       NULLIF (f.MontantEpargne, 0),
       CASE f.PossedeDejaCompteTitre WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END,
       CASE f.EstMandate WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END,
       CASE f.EstFiducie WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END,
       orf.code,
       NULLIF (LTRIM(RTRIM(f.OrigineFondAutre)), ''),
       f.IdPersonneInfosFinanciere,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.PersonneInfosFinanciere AS f
       INNER JOIN
       referentiel.tiers AS t
       ON t.legacy_id_atlantis = f.IdPersonne
       INNER JOIN
       referentiel.client AS cl
       ON cl.id_tiers = t.id
       LEFT OUTER JOIN
       referentiel.liste_valeur AS tr
       ON tr.legacy_table_atlantis = N'par.TrancheRevenuAnnuel'
          AND tr.legacy_id_atlantis = f.IdTrancheRevenuAnnuel
       LEFT OUTER JOIN
       referentiel.liste_valeur AS tca
       ON tca.legacy_table_atlantis = N'par.TrancheChiffreAffaire'
          AND tca.legacy_id_atlantis = f.IdTrancheChiffreAffaire
       LEFT OUTER JOIN
       referentiel.liste_valeur AS orf
       ON orf.legacy_table_atlantis = N'par.OrigineFond'
          AND orf.legacy_id_atlantis = f.IdOrigineFond;

-- Apporteurs d'affaires et émetteurs -----------------------------------------------------------------
INSERT referentiel.apporteur_affaires (
  nom,
  prenom,
  id_societe,
  id_groupe_client,
  adresse,
  telephones,
  email,
  actif,
  legacy_id_atlantis,
  cree_par
)
SELECT LTRIM(RTRIM(a.Nom)),
       NULLIF (LTRIM(RTRIM(a.Prenom)), ''),
       so.id,
       g.id,
       NULLIF (LTRIM(RTRIM(a.Adresse)), ''),
       LEFT(NULLIF (CONCAT_WS(N' / ', NULLIF (LTRIM(RTRIM(a.PhoneMobile01)), ''), NULLIF (LTRIM(RTRIM(a.PhoneMobile02)), ''), NULLIF (LTRIM(RTRIM(a.PhoneFixe01)), ''), NULLIF (LTRIM(RTRIM(a.PhoneFixe02)), '')), N''), 128),
       NULLIF (LTRIM(RTRIM(a.Email)), ''),
       IIF (a.Actif = 1
            AND a.IsDeleted = 0, 1, 0),
       a.IdApporteurAffaire,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.ApporteurAffaire AS a
       LEFT OUTER JOIN
       referentiel.societe AS so
       ON so.legacy_table_atlantis = N'Societe'
          AND so.legacy_id_atlantis = a.IdSociete
       LEFT OUTER JOIN
       referentiel.groupe_client AS g
       ON g.legacy_id_atlantis = a.IdGroupe;

INSERT referentiel.emetteur (
  id_societe,
  secteur_activite,
  id_pays,
  legacy_id_atlantis,
  cree_par
)
SELECT so.id,
       so.secteur_activite,
       so.id_pays,
       e.IdEmetteur,
       N'reprise_atlantis'
FROM   AtlantisBeko.dbo.Emetteur AS e
       INNER JOIN
       referentiel.societe AS so
       ON so.legacy_table_atlantis = N'Societe'
          AND so.legacy_id_atlantis = e.IdSociete;

COMMIT TRANSACTION;

SELECT t.nom AS table_beko,
       t.lignes
FROM   (VALUES (N'referentiel.tiers', (SELECT COUNT(*)
                                       FROM   referentiel.tiers)), (N'referentiel.client_personne_physique', (SELECT COUNT(*)
                                                                                                              FROM   referentiel.client_personne_physique)), (N'referentiel.client_personne_morale', (SELECT COUNT(*)
                                                                                                                                                                                                      FROM   referentiel.client_personne_morale)), (N'referentiel.piece_identite', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                    FROM   referentiel.piece_identite)), (N'referentiel.tiers_adresse', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                         FROM   referentiel.tiers_adresse)), (N'referentiel.tiers_contact', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                             FROM   referentiel.tiers_contact)), (N'referentiel.client', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   referentiel.client)), (N'referentiel.client_kyc', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    FROM   referentiel.client_kyc)), (N'referentiel.client_profession', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         FROM   referentiel.client_profession)), (N'referentiel.client_situation_financiere', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               FROM   referentiel.client_situation_financiere)), (N'referentiel.apporteur_affaires', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      FROM   referentiel.apporteur_affaires)), (N'referentiel.emetteur', (SELECT COUNT(*)
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          FROM   referentiel.emetteur))) AS t(nom, lignes);