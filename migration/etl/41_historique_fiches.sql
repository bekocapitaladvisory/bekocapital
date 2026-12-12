-- Reprise Atlantis → Beko, passe 4 : historique des fiches clients et des fiches comptes (décision D5).
-- Lecture seule sur AtlantisBeko. S'exécute après 40_audit.sql.
--
-- Atlantis garde, dans le schéma hist, une copie de la fiche à chaque enregistrement. Beko garde, par champ
-- modifié, la valeur avant et la valeur après (securite.historique_modification), rattachées à un événement
-- du journal d'audit (securite.evenement_audit). Ce script compare donc les versions successives d'une fiche
-- et écrit une ligne par champ qui a changé.
--
-- Lecture des tables hist (vérifiée sur les données, voir etl/README.md) :
--   Personne, PersonneContact, PersonneInfosAutre, PersonneInfosProfessionnelle, Compte
--       une ligne par enregistrement de la fiche = la fiche telle qu'elle était AVANT cet enregistrement ;
--       la version suivante est la ligne hist suivante, la dernière est la fiche actuelle ;
--       DateMaj / ModifiedBy d'une version = quand et par qui cette version a été écrite.
--       Dans hist.PersonneContact, trois colonnes sont décalées par rapport à la fiche : la colonne
--       AdresseProfessionnelle contient l'adresse géographique, AdresseGeographique le code postal et
--       CodePostal l'adresse professionnelle. Le script les remet à leur place.
--   PersonneInfosFinanciere
--       une ligne à la création puis deux par enregistrement = la fiche APRÈS l'enregistrement, datée de celui-ci.
--   CompteOrigineFond, CompteTypePlacement
--       à chaque enregistrement Atlantis supprime et recrée la liste ; hist garde la liste remplacée, avec la
--       date (DateHisto) et l'auteur (HistorisePar) du remplacement.
--
-- Ce qui est écrit dans Beko :
--   - les valeurs sont celles que la reprise aurait chargées pour cette version (mêmes règles que 20_clients.sql
--     et 21_comptes.sql) : codes des listes Beko, identifiants Beko des pays, villes, sociétés, utilisateurs ;
--   - table_cible, id_ligne, colonne désignent la ligne Beko qui porte le champ aujourd'hui ;
--   - quand cette ligne n'existe pas (valeur retirée depuis, demande sans compte, profil et compte bancaire
--     qu'Atlantis historise par personne et que Beko tient par compte, listes), le changement est rattaché à la
--     fiche elle-même et la colonne est écrite « table.colonne » ;
--   - une ancienne version peut porter un identifiant qui ne désigne plus la même chose : une ville créée dans
--     Atlantis après la version (le numéro a été réutilisé), un type de compte absent du référentiel actuel.
--     La valeur est alors écrite entre crochets, « [Atlantis : ville n° 14, absente du référentiel à cette date] »,
--     au lieu d'un nom qui serait faux ;
--   - un changement est daté de la version où la nouvelle valeur apparaît ; si cette date est antérieure à
--     celle de la version précédente (Atlantis écrit parfois une date sans heure), il prend la date précédente.
--
-- Non repris ici : les soldes (ils se recalculent), les taux propres au compte (en attente de la décision D8),
-- les colonnes qu'aucun script de reprise ne lit. Les lignes hist antérieures à la création du compte
-- (restes d'une installation précédente d'Atlantis) sont écartées.
--
-- Contrôle bloquant : pour chaque fiche historisée, la valeur de la dernière version = la valeur présente dans
-- Beko. Un écart signifie que ce script et les scripts 20 / 21 ne lisent plus Atlantis de la même façon.
USE Beko;
SET NOCOUNT ON;
SET XACT_ABORT ON;

CREATE TABLE #version (
  groupe NVARCHAR(16) NOT NULL, cle BIGINT NOT NULL, n INT NOT NULL,
  maj DATETIME NULL, auteur BIGINT NULL, entite NVARCHAR(128) NOT NULL, id_entite BIGINT NOT NULL,
  PRIMARY KEY (groupe, cle, n)
);
CREATE TABLE #valeur (
  groupe NVARCHAR(16) NOT NULL, cle BIGINT NOT NULL, n INT NOT NULL, champ NVARCHAR(128) NOT NULL,
  table_cible NVARCHAR(128) NOT NULL, id_ligne BIGINT NULL, colonne NVARCHAR(128) NOT NULL,
  table_repli NVARCHAR(128) NOT NULL, id_repli BIGINT NOT NULL, valeur NVARCHAR(MAX) NULL
);

-- 1. Versions des fiches --------------------------------------------------------------------------------
-- n = rang de la version dans la fiche ; la fiche actuelle est la dernière.
SELECT ROW_NUMBER() OVER (PARTITION BY x.IdPersonne ORDER BY x.rang) AS n, x.*
INTO #v_personne
FROM (
  SELECT h.IdPersonneHisto AS rang, h.IdPersonne, h.DateMaj, h.ModifiedBy, h.TypePersonne, h.IdCivilite, h.Nom, h.PreNom, h.NomJeuneFille, h.DateNaissance,
         h.LieuNaissance, h.NombreEnfant, h.IdSituationMatrimoniale, h.IdRegimeMatrimoniale, h.NomConjoint, h.IdTypePieceIdentite, h.NumeroPieceIdentite,
         h.LieuPieceIdentite, h.PieceIdentiteEtabliPar, h.DatePieceIdentite, h.DateValiditePieceIdentite, h.IdPaysOrigine, h.IdPaysResidence, h.Resident,
         h.RegistreCommerce, h.CompteContribuable, h.Ninea, h.DateImmatriculation, h.IdFormeJuridique
  FROM AtlantisBeko.hist.Personne h
  UNION ALL
  SELECT 9223372036854775807, p.IdPersonne, p.DateMaj, p.ModifiedBy, p.TypePersonne, p.IdCivilite, p.Nom, p.PreNom, p.NomJeuneFille, p.DateNaissance,
         p.LieuNaissance, p.NombreEnfant, p.IdSituationMatrimoniale, p.IdRegimeMatrimoniale, p.NomConjoint, p.IdTypePieceIdentite, p.NumeroPieceIdentite,
         p.LieuPieceIdentite, p.PieceIdentiteEtabliPar, p.DatePieceIdentite, p.DateValiditePieceIdentite, p.IdPaysOrigine, p.IdPaysResidence, p.Resident,
         p.RegistreCommerce, p.CompteContribuable, p.Ninea, p.DateImmatriculation, p.IdFormeJuridique
  FROM AtlantisBeko.dbo.Personne p
  WHERE EXISTS (SELECT 1 FROM AtlantisBeko.hist.Personne e WHERE e.IdPersonne = p.IdPersonne)
) x;

SELECT ROW_NUMBER() OVER (PARTITION BY x.IdPersonne ORDER BY x.rang) AS n, x.*
INTO #v_contact
FROM (
  -- Atlantis écrit trois colonnes de hist.PersonneContact à la mauvaise place (voir l'en-tête) : elles sont remises ici.
  SELECT h.IdPersonneContactHisto AS rang, h.IdPersonne, h.Adresse, h.AdresseGeographique AS CodePostal, h.AdresseProfessionnelle AS AdresseGeographique,
         h.CodePostal AS AdresseProfessionnelle, h.IdVille, h.IdQuartier,
         h.Email, h.Email01, h.Email02, h.Mobile01, h.Mobile02, h.Mobile03, h.TelFixe01, h.TelFixe02, h.TelFixe03, h.Fax
  FROM AtlantisBeko.hist.PersonneContact h
  UNION ALL
  SELECT 9223372036854775807, p.IdPersonne, p.Adresse, p.CodePostal, p.AdresseGeographique, p.AdresseProfessionnelle, p.IdVille, p.IdQuartier,
         p.Email, p.Email01, p.Email02, p.Mobile01, p.Mobile02, p.Mobile03, p.TelFixe01, p.TelFixe02, p.TelFixe03, p.Fax
  FROM AtlantisBeko.dbo.PersonneContact p
  WHERE EXISTS (SELECT 1 FROM AtlantisBeko.hist.PersonneContact e WHERE e.IdPersonne = p.IdPersonne)
) x;

SELECT ROW_NUMBER() OVER (PARTITION BY x.IdPersonne ORDER BY x.rang) AS n, x.*
INTO #v_autre
FROM (
  SELECT h.IdPersonneInfosAutreHisto AS rang, h.IdPersonne, h.PolitiquementEngage, h.FonctionPolitique, h.DateDebutFonctionPolitique, h.DateFinFonctionPolitique,
         h.ProchePolitiquementEngage, h.NomDuProche, h.LienAvecProche, h.FonctionPolitiqueDuProche, h.IdLangue, h.IdCategorieFatca, h.DateMajKYC,
         h.IdPaysCorrespondance, h.IdPaysProvenanceFond, h.IdPaysDestinationFond, h.Observation, h.ModaliteEntreeRelation, h.DateEntreeRelation, h.AutreInformation
  FROM AtlantisBeko.hist.PersonneInfosAutre h
  UNION ALL
  SELECT 9223372036854775807, p.IdPersonne, p.PolitiquementEngage, p.FonctionPolitique, p.DateDebutFonctionPolitique, p.DateFinFonctionPolitique,
         p.ProchePolitiquementEngage, p.NomDuProche, p.LienAvecProche, p.FonctionPolitiqueDuProche, p.IdLangue, p.IdCategorieFatca, p.DateMajKYC,
         p.IdPaysCorrespondance, p.IdPaysProvenanceFond, p.IdPaysDestinationFond, p.Observation, p.ModaliteEntreeRelation, p.DateEntreeRelation, p.AutreInformation
  FROM AtlantisBeko.dbo.PersonneInfosAutre p
  WHERE EXISTS (SELECT 1 FROM AtlantisBeko.hist.PersonneInfosAutre e WHERE e.IdPersonne = p.IdPersonne)
) x;

SELECT ROW_NUMBER() OVER (PARTITION BY x.IdPersonne ORDER BY x.rang) AS n, x.*
INTO #v_prof
FROM (
  SELECT h.IdPersonneInfosProfessionnelleHisto AS rang, h.IdPersonne, h.IdProfession, h.IdTypeProfession, h.IdSecteurActivite, h.Fonction, h.Employeur,
         h.AddresseEmployeur, h.EstDirigeantSocieteCotee, h.EstAuControleDeSociete
  FROM AtlantisBeko.hist.PersonneInfosProfessionnelle h
  UNION ALL
  SELECT 9223372036854775807, p.IdPersonne, p.IdProfession, p.IdTypeProfession, p.IdSecteurActivite, p.Fonction, p.Employeur,
         p.AddresseEmployeur, p.EstDirigeantSocieteCotee, p.EstAuControleDeSociete
  FROM AtlantisBeko.dbo.PersonneInfosProfessionnelle p
  WHERE EXISTS (SELECT 1 FROM AtlantisBeko.hist.PersonneInfosProfessionnelle e WHERE e.IdPersonne = p.IdPersonne)
) x;

SELECT ROW_NUMBER() OVER (PARTITION BY x.IdPersonne ORDER BY x.rang) AS n, x.*
INTO #v_fin
FROM (
  SELECT h.IdPersonneInfosFinanciereHisto AS rang, h.IdPersonne, h.DateMaj, h.ModifiedBy, h.RevenuAnnuel, h.CompteBancaire, h.IdTrancheRevenuAnnuel,
         h.IdTrancheChiffreAffaire, h.IdOrigineFond, h.OrigineFondAutre, h.IdHorizonPlacement, h.IdProfilDinvestissement, h.PeuxEpargnerRevenu,
         h.IdNiveauConnaissance, h.PossedeDejaCompteTitre, h.EstMandate, h.EstFiducie, h.AeteDejaSanctionneParLeRegulateur, h.IdTrancheValeurPatrimoine,
         h.IdObjectifInvestissement, h.IdAversionRisque, h.IdContrainteLiquidite, h.IdNiveauRendement, h.MontantEpargne
  FROM AtlantisBeko.hist.PersonneInfosFinanciere h
  UNION ALL
  SELECT 9223372036854775807, p.IdPersonne, p.DateMaj, p.ModifiedBy, p.RevenuAnnuel, p.CompteBancaire, p.IdTrancheRevenuAnnuel,
         p.IdTrancheChiffreAffaire, p.IdOrigineFond, p.OrigineFondAutre, p.IdHorizonPlacement, p.IdProfilDinvestissement, p.PeuxEpargnerRevenu,
         p.IdNiveauConnaissance, p.PossedeDejaCompteTitre, p.EstMandate, p.EstFiducie, p.AeteDejaSanctionneParLeRegulateur, p.IdTrancheValeurPatrimoine,
         p.IdObjectifInvestissement, p.IdAversionRisque, p.IdContrainteLiquidite, p.IdNiveauRendement, p.MontantEpargne
  FROM AtlantisBeko.dbo.PersonneInfosFinanciere p
  WHERE EXISTS (SELECT 1 FROM AtlantisBeko.hist.PersonneInfosFinanciere e WHERE e.IdPersonne = p.IdPersonne)
) x;

SELECT ROW_NUMBER() OVER (PARTITION BY x.IdCompte ORDER BY x.rang) AS n, x.*
INTO #v_compte
FROM (
  SELECT h.IdCompteHisto AS rang, h.IdCompte, h.DateMaj, h.ModifiedBy, h.DateCreation, h.IdTypeCompte, h.IdCategorieCompte, h.Numero, h.NumeroCompteEspeces, h.Libelle,
         h.IdModeEnvoiAvis, h.IdLangueCorrespondance, h.MontantOuverture, h.IdSgiConservatrice, h.AutoriseDecouvert, h.IdEtatCompte, h.NumeroConvention,
         h.MontantDecouvert, h.IdGestionnaire, h.ModeGestion, h.CompteSensible, h.IdApporteurAffaire, h.DateDemande, h.DateOuverture, h.DateSuspension,
         h.DateCloture, h.ComptePersonnel, h.ReferenceCompteDCBR, h.TypeCompteDCBR, h.LectureTermeConvention, h.IdBanque
  FROM AtlantisBeko.hist.Compte h
  UNION ALL
  SELECT 9223372036854775807, c.IdCompte, c.DateMaj, c.ModifiedBy, c.DateCreation, c.IdTypeCompte, c.IdCategorieCompte, c.Numero, c.NumeroCompteEspeces, c.Libelle,
         c.IdModeEnvoiAvis, c.IdLangueCorrespondance, c.MontantOuverture, c.IdSgiConservatrice, c.AutoriseDecouvert, c.IdEtatCompte, c.NumeroConvention,
         c.MontantDecouvert, c.IdGestionnaire, c.ModeGestion, c.CompteSensible, c.IdApporteurAffaire, c.DateDemande, c.DateOuverture, c.DateSuspension,
         c.DateCloture, c.ComptePersonnel, c.ReferenceCompteDCBR, c.TypeCompteDCBR, c.LectureTermeConvention, c.IdBanque
  FROM AtlantisBeko.dbo.Compte c
  WHERE EXISTS (SELECT 1 FROM AtlantisBeko.hist.Compte e WHERE e.IdCompte = c.IdCompte)
) x;

-- Les quatre tables de la personne sont historisées ensemble : même nombre de versions, sinon arrêt.
IF EXISTS (SELECT p.IdPersonne, p.n FROM #v_personne p
           EXCEPT
           SELECT p.IdPersonne, p.n FROM #v_personne p
           JOIN #v_contact c ON c.IdPersonne = p.IdPersonne AND c.n = p.n
           JOIN #v_autre a ON a.IdPersonne = p.IdPersonne AND a.n = p.n
           JOIN #v_prof i ON i.IdPersonne = p.IdPersonne AND i.n = p.n)
   OR (SELECT COUNT(*) FROM #v_personne) <> (SELECT COUNT(*) FROM #v_contact)
   OR (SELECT COUNT(*) FROM #v_personne) <> (SELECT COUNT(*) FROM #v_autre)
   OR (SELECT COUNT(*) FROM #v_personne) <> (SELECT COUNT(*) FROM #v_prof)
  THROW 51000, N'Historique des fiches : les tables hist de la personne ne sont pas alignées version par version.', 1;

-- 2. Valeurs Beko de chaque version ---------------------------------------------------------------------
-- 2.1 Fiche client : identité, pièce d'identité, adresses, connaissance du client, profession.
INSERT #version (groupe, cle, n, maj, auteur, entite, id_entite)
SELECT N'CLIENT', p.IdPersonne, p.n, p.DateMaj, NULLIF(p.ModifiedBy, 0), N'referentiel.client', cl.id
FROM #v_personne p
JOIN referentiel.tiers t ON t.legacy_id_atlantis = p.IdPersonne
JOIN referentiel.client cl ON cl.id_tiers = t.id;

INSERT #valeur (groupe, cle, n, champ, table_cible, id_ligne, colonne, table_repli, id_repli, valeur)
SELECT N'CLIENT', p.IdPersonne, p.n, f.champ, f.table_cible, f.id_ligne, f.colonne,
       IIF(f.racine = N'T', N'referentiel.tiers', N'referentiel.client'), IIF(f.racine = N'T', t.id, cl.id), f.valeur
FROM #v_personne p
JOIN #v_contact c ON c.IdPersonne = p.IdPersonne AND c.n = p.n
JOIN #v_autre a ON a.IdPersonne = p.IdPersonne AND a.n = p.n
JOIN #v_prof i ON i.IdPersonne = p.IdPersonne AND i.n = p.n
JOIN referentiel.tiers t ON t.legacy_id_atlantis = p.IdPersonne
JOIN referentiel.client cl ON cl.id_tiers = t.id
LEFT JOIN referentiel.piece_identite pid ON pid.id_tiers = t.id
LEFT JOIN referentiel.tiers_adresse ag ON ag.id_tiers = t.id AND ag.type_adresse = N'GEOGRAPHIQUE'
LEFT JOIN referentiel.tiers_adresse ap ON ap.id_tiers = t.id AND ap.type_adresse = N'POSTALE'
LEFT JOIN referentiel.tiers_adresse af ON af.id_tiers = t.id AND af.type_adresse = N'PROFESSIONNELLE'
LEFT JOIN referentiel.client_kyc k ON k.id_client = cl.id
LEFT JOIN referentiel.client_profession pr ON pr.id_client = cl.id
LEFT JOIN referentiel.liste_valeur civ ON civ.legacy_table_atlantis = N'par.Civilite' AND civ.legacy_id_atlantis = p.IdCivilite
LEFT JOIN referentiel.liste_valeur sm ON sm.legacy_table_atlantis = N'par.SituationMatrimoniale' AND sm.legacy_id_atlantis = p.IdSituationMatrimoniale
LEFT JOIN referentiel.liste_valeur rm ON rm.legacy_table_atlantis = N'par.RegimeMatrimoniale' AND rm.legacy_id_atlantis = p.IdRegimeMatrimoniale
LEFT JOIN referentiel.liste_valeur lg ON lg.legacy_table_atlantis = N'dbo.Langue' AND lg.legacy_id_atlantis = a.IdLangue
LEFT JOIN referentiel.liste_valeur fj ON fj.legacy_table_atlantis = N'par.FormeJuridique' AND fj.legacy_id_atlantis = p.IdFormeJuridique
LEFT JOIN referentiel.liste_valeur tp ON tp.legacy_table_atlantis = N'par.TypePieceIdentite' AND tp.legacy_id_atlantis = p.IdTypePieceIdentite
LEFT JOIN referentiel.liste_valeur fa ON fa.legacy_table_atlantis = N'par.CategorieFatca' AND fa.legacy_id_atlantis = a.IdCategorieFatca
LEFT JOIN referentiel.liste_valeur tpf ON tpf.legacy_table_atlantis = N'par.TypeProfession' AND tpf.legacy_id_atlantis = i.IdTypeProfession
LEFT JOIN referentiel.liste_valeur pf ON pf.legacy_table_atlantis = N'par.Profession' AND pf.legacy_id_atlantis = i.IdProfession
LEFT JOIN referentiel.liste_valeur sa ON sa.legacy_table_atlantis = N'par.SecteurActivite' AND sa.legacy_id_atlantis = i.IdSecteurActivite
LEFT JOIN referentiel.pays po ON po.legacy_table_atlantis = N'par.Pays' AND po.legacy_id_atlantis = p.IdPaysOrigine
LEFT JOIN referentiel.pays pres ON pres.legacy_table_atlantis = N'par.Pays' AND pres.legacy_id_atlantis = p.IdPaysResidence
LEFT JOIN referentiel.pays pc ON pc.legacy_table_atlantis = N'par.Pays' AND pc.legacy_id_atlantis = a.IdPaysCorrespondance
LEFT JOIN referentiel.pays pp ON pp.legacy_table_atlantis = N'par.Pays' AND pp.legacy_id_atlantis = a.IdPaysProvenanceFond
LEFT JOIN referentiel.pays pd ON pd.legacy_table_atlantis = N'par.Pays' AND pd.legacy_id_atlantis = a.IdPaysDestinationFond
LEFT JOIN referentiel.localite v ON v.legacy_table_atlantis = N'par.Ville' AND v.legacy_id_atlantis = c.IdVille
LEFT JOIN AtlantisBeko.par.Quartier q ON q.IdQuartier = c.IdQuartier AND c.IdQuartier > 0 AND q.IsDeleted = 0
LEFT JOIN AtlantisBeko.par.Ville av ON av.IdVille = c.IdVille
-- Une version ne peut pas désigner une ville créée après elle : l'identifiant désignait alors une autre ville,
-- disparue depuis du référentiel d'Atlantis. La valeur est gardée telle quelle, entre crochets.
CROSS APPLY (SELECT IIF(v.id IS NOT NULL AND (p.rang = 9223372036854775807 OR av.DateCreation < DATEADD(DAY, 1, CAST(p.DateMaj AS DATE))), 1, 0) AS connue) zv
CROSS APPLY (SELECT CASE WHEN zv.connue = 1 THEN CAST(v.id AS NVARCHAR(80))
                         WHEN ISNULL(c.IdVille, 0) <> 0 THEN N'[Atlantis : ville n° ' + CAST(c.IdVille AS NVARCHAR(20)) + N', absente du référentiel à cette date]' END AS ville) lv
-- L'adresse géographique n'existe dans Beko que si la rue ou la ville est renseignée (20_clients.sql).
CROSS APPLY (SELECT IIF(NULLIF(LTRIM(RTRIM(c.AdresseGeographique)), '') IS NOT NULL OR lv.ville IS NOT NULL, 1, 0) AS geo) g
CROSS APPLY (VALUES
  (NULL, N'T', N'tiers.nom_ou_raison_sociale', N'referentiel.tiers', t.id, N'nom_ou_raison_sociale',
     CAST(LTRIM(RTRIM(CONCAT(LTRIM(RTRIM(p.Nom)), N' ', CASE WHEN p.TypePersonne = 'PP' THEN LTRIM(RTRIM(ISNULL(p.PreNom, ''))) END))) AS NVARCHAR(MAX))),
  -- personne physique
  (N'PP', N'T', N'client_personne_physique.civilite', N'referentiel.client_personne_physique', t.id, N'civilite', civ.code),
  (N'PP', N'T', N'client_personne_physique.nom', N'referentiel.client_personne_physique', t.id, N'nom', LTRIM(RTRIM(p.Nom))),
  (N'PP', N'T', N'client_personne_physique.prenom', N'referentiel.client_personne_physique', t.id, N'prenom', NULLIF(LTRIM(RTRIM(p.PreNom)), '')),
  (N'PP', N'T', N'client_personne_physique.nom_jeune_fille', N'referentiel.client_personne_physique', t.id, N'nom_jeune_fille', NULLIF(LTRIM(RTRIM(p.NomJeuneFille)), '')),
  (N'PP', N'T', N'client_personne_physique.date_naissance', N'referentiel.client_personne_physique', t.id, N'date_naissance', CONVERT(NVARCHAR(10), p.DateNaissance, 23)),
  (N'PP', N'T', N'client_personne_physique.lieu_naissance', N'referentiel.client_personne_physique', t.id, N'lieu_naissance', LEFT(NULLIF(LTRIM(RTRIM(p.LieuNaissance)), ''), 255)),
  (N'PP', N'T', N'client_personne_physique.nationalite', N'referentiel.client_personne_physique', t.id, N'nationalite', po.code_alpha2),
  (N'PP', N'T', N'client_personne_physique.situation_matrimoniale', N'referentiel.client_personne_physique', t.id, N'situation_matrimoniale', sm.code),
  (N'PP', N'T', N'client_personne_physique.regime_matrimonial', N'referentiel.client_personne_physique', t.id, N'regime_matrimonial', rm.code),
  (N'PP', N'T', N'client_personne_physique.nombre_enfants', N'referentiel.client_personne_physique', t.id, N'nombre_enfants', CAST(p.NombreEnfant AS NVARCHAR(20))),
  (N'PP', N'T', N'client_personne_physique.nom_conjoint', N'referentiel.client_personne_physique', t.id, N'nom_conjoint', NULLIF(LTRIM(RTRIM(p.NomConjoint)), '')),
  (N'PP', N'T', N'client_personne_physique.niu', N'referentiel.client_personne_physique', t.id, N'niu', LEFT(NULLIF(LTRIM(RTRIM(p.Ninea)), ''), 64)),
  (N'PP', N'T', N'client_personne_physique.langue', N'referentiel.client_personne_physique', t.id, N'langue', lg.code),
  -- personne morale
  (N'PM', N'T', N'client_personne_morale.raison_sociale', N'referentiel.client_personne_morale', t.id, N'raison_sociale', LTRIM(RTRIM(p.Nom))),
  (N'PM', N'T', N'client_personne_morale.forme_juridique', N'referentiel.client_personne_morale', t.id, N'forme_juridique', fj.code),
  (N'PM', N'T', N'client_personne_morale.rccm', N'referentiel.client_personne_morale', t.id, N'rccm', LEFT(NULLIF(LTRIM(RTRIM(p.RegistreCommerce)), ''), 64)),
  (N'PM', N'T', N'client_personne_morale.numero_contribuable', N'referentiel.client_personne_morale', t.id, N'numero_contribuable', LEFT(NULLIF(LTRIM(RTRIM(p.CompteContribuable)), ''), 64)),
  (N'PM', N'T', N'client_personne_morale.niu', N'referentiel.client_personne_morale', t.id, N'niu', LEFT(NULLIF(LTRIM(RTRIM(p.Ninea)), ''), 64)),
  (N'PM', N'T', N'client_personne_morale.date_creation', N'referentiel.client_personne_morale', t.id, N'date_creation', CONVERT(NVARCHAR(10), COALESCE(p.DateImmatriculation, p.DateNaissance), 23)),
  (N'PM', N'T', N'client_personne_morale.nationalite', N'referentiel.client_personne_morale', t.id, N'nationalite', po.code_alpha2),
  -- pièce d'identité
  (NULL, N'T', N'piece_identite.type_piece', N'referentiel.piece_identite', pid.id, N'type_piece', tp.code),
  (NULL, N'T', N'piece_identite.numero', N'referentiel.piece_identite', pid.id, N'numero', LEFT(NULLIF(LTRIM(RTRIM(p.NumeroPieceIdentite)), ''), 64)),
  (NULL, N'T', N'piece_identite.date_delivrance', N'referentiel.piece_identite', pid.id, N'date_delivrance', CONVERT(NVARCHAR(10), p.DatePieceIdentite, 23)),
  (NULL, N'T', N'piece_identite.date_expiration', N'referentiel.piece_identite', pid.id, N'date_expiration', CONVERT(NVARCHAR(10), p.DateValiditePieceIdentite, 23)),
  (NULL, N'T', N'piece_identite.etablie_par', N'referentiel.piece_identite', pid.id, N'etablie_par', NULLIF(LTRIM(RTRIM(p.PieceIdentiteEtabliPar)), '')),
  (NULL, N'T', N'piece_identite.lieu_etablissement', N'referentiel.piece_identite', pid.id, N'lieu_etablissement', NULLIF(LTRIM(RTRIM(p.LieuPieceIdentite)), '')),
  -- adresses
  (NULL, N'T', N'tiers_adresse.adresse (GEOGRAPHIQUE)', N'referentiel.tiers_adresse', ag.id, N'adresse',
     IIF(g.geo = 1, NULLIF(CONCAT_WS(N', ', NULLIF(LTRIM(RTRIM(c.AdresseGeographique)), ''), NULLIF(LTRIM(RTRIM(q.Libelle)), '')), N''), NULL)),
  (NULL, N'T', N'tiers_adresse.id_localite (GEOGRAPHIQUE)', N'referentiel.tiers_adresse', ag.id, N'id_localite', IIF(g.geo = 1, lv.ville, NULL)),
  (NULL, N'T', N'tiers_adresse.id_pays (GEOGRAPHIQUE)', N'referentiel.tiers_adresse', ag.id, N'id_pays', IIF(g.geo = 1, CAST(COALESCE(pres.id, IIF(zv.connue = 1, v.id_pays, NULL)) AS NVARCHAR(20)), NULL)),
  (NULL, N'T', N'tiers_adresse.adresse (POSTALE)', N'referentiel.tiers_adresse', ap.id, N'adresse', NULLIF(LTRIM(RTRIM(c.Adresse)), '')),
  (NULL, N'T', N'tiers_adresse.code_postal (POSTALE)', N'referentiel.tiers_adresse', ap.id, N'code_postal', LEFT(NULLIF(LTRIM(RTRIM(c.CodePostal)), ''), 32)),
  (NULL, N'T', N'tiers_adresse.adresse (PROFESSIONNELLE)', N'referentiel.tiers_adresse', af.id, N'adresse', NULLIF(LTRIM(RTRIM(c.AdresseProfessionnelle)), '')),
  -- client
  (NULL, N'C', N'client.resident', N'referentiel.client', cl.id, N'resident', CAST(CASE p.Resident WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END AS NVARCHAR(1))),
  (NULL, N'C', N'client.id_pays_residence', N'referentiel.client', cl.id, N'id_pays_residence', CAST(pres.id AS NVARCHAR(20))),
  (NULL, N'C', N'client.memo', N'referentiel.client', cl.id, N'memo', NULLIF(LTRIM(RTRIM(a.Observation)), '')),
  -- connaissance du client
  (NULL, N'C', N'client_kyc.ppe', N'referentiel.client_kyc', k.id, N'ppe', CAST(IIF(a.PolitiquementEngage = 'Oui', 1, 0) AS NVARCHAR(1))),
  (NULL, N'C', N'client_kyc.fonction_ppe', N'referentiel.client_kyc', k.id, N'fonction_ppe', NULLIF(LTRIM(RTRIM(a.FonctionPolitique)), '')),
  (NULL, N'C', N'client_kyc.date_debut_ppe', N'referentiel.client_kyc', k.id, N'date_debut_ppe', CONVERT(NVARCHAR(10), a.DateDebutFonctionPolitique, 23)),
  (NULL, N'C', N'client_kyc.date_fin_ppe', N'referentiel.client_kyc', k.id, N'date_fin_ppe', CONVERT(NVARCHAR(10), a.DateFinFonctionPolitique, 23)),
  (NULL, N'C', N'client_kyc.proche_ppe', N'referentiel.client_kyc', k.id, N'proche_ppe', CAST(IIF(a.ProchePolitiquementEngage = 'Oui', 1, 0) AS NVARCHAR(1))),
  (NULL, N'C', N'client_kyc.nom_proche', N'referentiel.client_kyc', k.id, N'nom_proche', NULLIF(LTRIM(RTRIM(a.NomDuProche)), '')),
  (NULL, N'C', N'client_kyc.lien_proche', N'referentiel.client_kyc', k.id, N'lien_proche', LEFT(NULLIF(LTRIM(RTRIM(a.LienAvecProche)), ''), 64)),
  (NULL, N'C', N'client_kyc.fonction_proche', N'referentiel.client_kyc', k.id, N'fonction_proche', NULLIF(LTRIM(RTRIM(a.FonctionPolitiqueDuProche)), '')),
  (NULL, N'C', N'client_kyc.categorie_fatca', N'referentiel.client_kyc', k.id, N'categorie_fatca', fa.code),
  (NULL, N'C', N'client_kyc.id_pays_correspondance', N'referentiel.client_kyc', k.id, N'id_pays_correspondance', CAST(pc.id AS NVARCHAR(20))),
  (NULL, N'C', N'client_kyc.id_pays_provenance_fonds', N'referentiel.client_kyc', k.id, N'id_pays_provenance_fonds', CAST(pp.id AS NVARCHAR(20))),
  (NULL, N'C', N'client_kyc.id_pays_destination_fonds', N'referentiel.client_kyc', k.id, N'id_pays_destination_fonds', CAST(pd.id AS NVARCHAR(20))),
  (NULL, N'C', N'client_kyc.modalite_entree_relation', N'referentiel.client_kyc', k.id, N'modalite_entree_relation', LEFT(NULLIF(LTRIM(RTRIM(a.ModaliteEntreeRelation)), ''), 255)),
  (NULL, N'C', N'client_kyc.date_entree_relation', N'referentiel.client_kyc', k.id, N'date_entree_relation', CONVERT(NVARCHAR(10), a.DateEntreeRelation, 23)),
  (NULL, N'C', N'client_kyc.date_maj_kyc', N'referentiel.client_kyc', k.id, N'date_maj_kyc', CONVERT(NVARCHAR(10), a.DateMajKYC, 23)),
  (NULL, N'C', N'client_kyc.autre_information', N'referentiel.client_kyc', k.id, N'autre_information', NULLIF(LTRIM(RTRIM(a.AutreInformation)), '')),
  -- profession
  (NULL, N'C', N'client_profession.type_profession', N'referentiel.client_profession', pr.id, N'type_profession', tpf.code),
  (NULL, N'C', N'client_profession.profession', N'referentiel.client_profession', pr.id, N'profession', pf.code),
  (NULL, N'C', N'client_profession.secteur_activite', N'referentiel.client_profession', pr.id, N'secteur_activite', sa.code),
  (NULL, N'C', N'client_profession.fonction', N'referentiel.client_profession', pr.id, N'fonction', NULLIF(LTRIM(RTRIM(i.Fonction)), '')),
  (NULL, N'C', N'client_profession.employeur', N'referentiel.client_profession', pr.id, N'employeur', NULLIF(LTRIM(RTRIM(i.Employeur)), '')),
  (NULL, N'C', N'client_profession.adresse_employeur', N'referentiel.client_profession', pr.id, N'adresse_employeur', NULLIF(LTRIM(RTRIM(i.AddresseEmployeur)), '')),
  (NULL, N'C', N'client_profession.dirigeant_societe_cotee', N'referentiel.client_profession', pr.id, N'dirigeant_societe_cotee',
     CAST(CASE i.EstDirigeantSocieteCotee WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END AS NVARCHAR(1))),
  (NULL, N'C', N'client_profession.controle_societe', N'referentiel.client_profession', pr.id, N'controle_societe', NULLIF(LTRIM(RTRIM(i.EstAuControleDeSociete)), ''))
) f (pour, racine, champ, table_cible, id_ligne, colonne, valeur)
WHERE f.pour IS NULL OR f.pour = t.type_tiers;

-- Contacts : Beko range les adresses électroniques et les numéros renseignés par type, sans trou (rang 1, 2, 3).
WITH brut AS (
  SELECT c.IdPersonne, c.n, x.type_contact, LEFT(LTRIM(RTRIM(x.valeur)), 255) AS valeur,
         ROW_NUMBER() OVER (PARTITION BY c.IdPersonne, c.n, x.type_contact ORDER BY x.ordre) AS rang
  FROM #v_contact c
  CROSS APPLY (VALUES
    (N'EMAIL', 1, c.Email), (N'EMAIL', 2, c.Email01), (N'EMAIL', 3, c.Email02),
    (N'MOBILE', 1, c.Mobile01), (N'MOBILE', 2, c.Mobile02), (N'MOBILE', 3, c.Mobile03),
    (N'FIXE', 1, c.TelFixe01), (N'FIXE', 2, c.TelFixe02), (N'FIXE', 3, c.TelFixe03),
    (N'FAX', 1, c.Fax)
  ) x (type_contact, ordre, valeur)
  WHERE NULLIF(LTRIM(RTRIM(x.valeur)), '') IS NOT NULL
)
INSERT #valeur (groupe, cle, n, champ, table_cible, id_ligne, colonne, table_repli, id_repli, valeur)
SELECT N'CLIENT', c.IdPersonne, c.n, N'tiers_contact.valeur (' + s.type_contact + N' ' + CAST(s.rang AS NVARCHAR(2)) + N')',
       N'referentiel.tiers_contact', tc.id, N'valeur', N'referentiel.tiers', t.id, b.valeur
FROM #v_contact c
JOIN referentiel.tiers t ON t.legacy_id_atlantis = c.IdPersonne
JOIN referentiel.client cl ON cl.id_tiers = t.id
CROSS JOIN (VALUES (N'EMAIL', 1), (N'EMAIL', 2), (N'EMAIL', 3), (N'MOBILE', 1), (N'MOBILE', 2), (N'MOBILE', 3),
                   (N'FIXE', 1), (N'FIXE', 2), (N'FIXE', 3), (N'FAX', 1)) s (type_contact, rang)
LEFT JOIN brut b ON b.IdPersonne = c.IdPersonne AND b.n = c.n AND b.type_contact = s.type_contact AND b.rang = s.rang
LEFT JOIN referentiel.tiers_contact tc ON tc.id_tiers = t.id AND tc.type_contact = s.type_contact AND tc.rang = s.rang;

-- 2.2 Fiche financière de la personne.
-- Le profil d'investissement et le compte bancaire sont tenus par compte dans Beko : Atlantis les historise par
-- personne, leur historique est donc rattaché au client (id_ligne vide ici → repli sur la fiche).
INSERT #version (groupe, cle, n, maj, auteur, entite, id_entite)
SELECT N'FINANCE', f.IdPersonne, f.n, f.DateMaj, NULLIF(f.ModifiedBy, 0), N'referentiel.client', cl.id
FROM #v_fin f
JOIN referentiel.tiers t ON t.legacy_id_atlantis = f.IdPersonne
JOIN referentiel.client cl ON cl.id_tiers = t.id;

INSERT #valeur (groupe, cle, n, champ, table_cible, id_ligne, colonne, table_repli, id_repli, valeur)
SELECT N'FINANCE', f.IdPersonne, f.n, x.champ, x.table_cible, x.id_ligne, x.colonne, N'referentiel.client', cl.id, x.valeur
FROM #v_fin f
JOIN referentiel.tiers t ON t.legacy_id_atlantis = f.IdPersonne
JOIN referentiel.client cl ON cl.id_tiers = t.id
LEFT JOIN referentiel.client_situation_financiere sf ON sf.id_client = cl.id
LEFT JOIN referentiel.client_kyc k ON k.id_client = cl.id
LEFT JOIN referentiel.liste_valeur tr ON tr.legacy_table_atlantis = N'par.TrancheRevenuAnnuel' AND tr.legacy_id_atlantis = f.IdTrancheRevenuAnnuel
LEFT JOIN referentiel.liste_valeur tca ON tca.legacy_table_atlantis = N'par.TrancheChiffreAffaire' AND tca.legacy_id_atlantis = f.IdTrancheChiffreAffaire
LEFT JOIN referentiel.liste_valeur orf ON orf.legacy_table_atlantis = N'par.OrigineFond' AND orf.legacy_id_atlantis = f.IdOrigineFond
LEFT JOIN referentiel.liste_valeur nc ON nc.legacy_table_atlantis = N'par.NiveauConnaissance' AND nc.legacy_id_atlantis = f.IdNiveauConnaissance
LEFT JOIN referentiel.liste_valeur hp ON hp.legacy_table_atlantis = N'par.HorizonPlacement' AND hp.legacy_id_atlantis = f.IdHorizonPlacement
LEFT JOIN referentiel.liste_valeur av ON av.legacy_table_atlantis = N'par.AversionRisque' AND av.legacy_id_atlantis = f.IdAversionRisque
LEFT JOIN referentiel.liste_valeur tvp ON tvp.legacy_table_atlantis = N'par.TrancheValeurPatrimoine' AND tvp.legacy_id_atlantis = f.IdTrancheValeurPatrimoine
LEFT JOIN referentiel.liste_valeur cq ON cq.legacy_table_atlantis = N'par.ContrainteLiquidite' AND cq.legacy_id_atlantis = f.IdContrainteLiquidite
LEFT JOIN referentiel.liste_valeur nr ON nr.legacy_table_atlantis = N'par.NiveauRendement' AND nr.legacy_id_atlantis = f.IdNiveauRendement
LEFT JOIN referentiel.liste_valeur oi ON oi.legacy_table_atlantis = N'par.ObjectifInvestissement' AND oi.legacy_id_atlantis = f.IdObjectifInvestissement
LEFT JOIN referentiel.liste_valeur pinv ON pinv.legacy_table_atlantis = N'par.ProfilDinvestissement' AND pinv.legacy_id_atlantis = f.IdProfilDinvestissement
CROSS APPLY (VALUES
  (N'client_situation_financiere.revenu_annuel', N'referentiel.client_situation_financiere', sf.id, N'revenu_annuel', CAST(CAST(NULLIF(f.RevenuAnnuel, 0) AS DECIMAL(18, 4)) AS NVARCHAR(MAX))),
  (N'client_situation_financiere.tranche_revenu', N'referentiel.client_situation_financiere', sf.id, N'tranche_revenu', tr.code),
  (N'client_situation_financiere.tranche_chiffre_affaires', N'referentiel.client_situation_financiere', sf.id, N'tranche_chiffre_affaires', tca.code),
  (N'client_situation_financiere.peut_epargner', N'referentiel.client_situation_financiere', sf.id, N'peut_epargner', CAST(CASE f.PeuxEpargnerRevenu WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END AS NVARCHAR(1))),
  (N'client_situation_financiere.montant_epargne', N'referentiel.client_situation_financiere', sf.id, N'montant_epargne', CAST(CAST(NULLIF(f.MontantEpargne, 0) AS DECIMAL(18, 4)) AS NVARCHAR(40))),
  (N'client_situation_financiere.possede_compte_titre', N'referentiel.client_situation_financiere', sf.id, N'possede_compte_titre', CAST(CASE f.PossedeDejaCompteTitre WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END AS NVARCHAR(1))),
  (N'client_situation_financiere.est_mandate', N'referentiel.client_situation_financiere', sf.id, N'est_mandate', CAST(CASE f.EstMandate WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END AS NVARCHAR(1))),
  (N'client_situation_financiere.est_fiducie', N'referentiel.client_situation_financiere', sf.id, N'est_fiducie', CAST(CASE f.EstFiducie WHEN 'Oui' THEN 1 WHEN 'Non' THEN 0 END AS NVARCHAR(1))),
  (N'client_situation_financiere.origine_fonds', N'referentiel.client_situation_financiere', sf.id, N'origine_fonds', orf.code),
  (N'client_situation_financiere.origine_fonds_autre', N'referentiel.client_situation_financiere', sf.id, N'origine_fonds_autre', NULLIF(LTRIM(RTRIM(f.OrigineFondAutre)), '')),
  (N'client_kyc.deja_sanctionne', N'referentiel.client_kyc', k.id, N'deja_sanctionne', CAST(IIF(f.AeteDejaSanctionneParLeRegulateur = 'Oui', 1, 0) AS NVARCHAR(1))),
  -- tenus par compte dans Beko : rattachés au client
  (N'compte_bancaire_client.numero_compte', N'tenue.compte_bancaire_client', NULL, N'numero_compte', LEFT(NULLIF(LTRIM(RTRIM(f.CompteBancaire)), ''), 64)),
  (N'compte_profil_investissement.profil_resultat', N'tenue.compte_profil_investissement', NULL, N'profil_resultat', pinv.code),
  (N'compte_profil_investissement.niveau_connaissance', N'tenue.compte_profil_investissement', NULL, N'niveau_connaissance', nc.code),
  (N'compte_profil_investissement.horizon_placement', N'tenue.compte_profil_investissement', NULL, N'horizon_placement', hp.code),
  (N'compte_profil_investissement.aversion_risque', N'tenue.compte_profil_investissement', NULL, N'aversion_risque', av.code),
  (N'compte_profil_investissement.tranche_patrimoine', N'tenue.compte_profil_investissement', NULL, N'tranche_patrimoine', tvp.code),
  (N'compte_profil_investissement.contrainte_liquidite', N'tenue.compte_profil_investissement', NULL, N'contrainte_liquidite', cq.code),
  (N'compte_profil_investissement.rendement_souhaite', N'tenue.compte_profil_investissement', NULL, N'rendement_souhaite', nr.code),
  (N'compte_profil_investissement.objectif_investissement', N'tenue.compte_profil_investissement', NULL, N'objectif_investissement', oi.code)
) x (champ, table_cible, id_ligne, colonne, valeur);

-- 2.3 Fiche compte. Une demande sans numéro n'a pas de compte titres : ses champs sont rattachés à la demande.
INSERT #version (groupe, cle, n, maj, auteur, entite, id_entite)
SELECT N'COMPTE', c.IdCompte, c.n, c.DateMaj, NULLIF(c.ModifiedBy, 0),
       IIF(ct.id IS NOT NULL, N'tenue.compte_titre', N'tenue.demande_ouverture_compte'), ISNULL(ct.id, d.id)
FROM #v_compte c
JOIN tenue.demande_ouverture_compte d ON d.legacy_id_atlantis = c.IdCompte
LEFT JOIN tenue.compte_titre ct ON ct.legacy_id_atlantis = c.IdCompte;

INSERT #valeur (groupe, cle, n, champ, table_cible, id_ligne, colonne, table_repli, id_repli, valeur)
SELECT N'COMPTE', c.IdCompte, c.n, x.champ, x.table_cible, x.id_ligne, x.colonne,
       IIF(ct.id IS NOT NULL, N'tenue.compte_titre', N'tenue.demande_ouverture_compte'), ISNULL(ct.id, d.id), x.valeur
FROM #v_compte c
JOIN tenue.demande_ouverture_compte d ON d.legacy_id_atlantis = c.IdCompte
LEFT JOIN tenue.compte_titre ct ON ct.legacy_id_atlantis = c.IdCompte
LEFT JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id
LEFT JOIN tenue.compte_bancaire_client cb ON cb.id_compte_titre = ct.id AND cb.legacy_id_atlantis IS NULL
LEFT JOIN referentiel.liste_valeur et ON et.legacy_table_atlantis = N'dbo.CompteEtat' AND et.legacy_id_atlantis = c.IdEtatCompte
LEFT JOIN referentiel.categorie_compte cc ON cc.legacy_id_atlantis = c.IdCategorieCompte
LEFT JOIN referentiel.liste_valeur tc ON tc.legacy_table_atlantis = N'dbo.TypeCompte' AND tc.legacy_id_atlantis = c.IdTypeCompte
LEFT JOIN AtlantisBeko.dbo.ModeGestionCompte amg ON amg.Code = c.ModeGestion
LEFT JOIN referentiel.liste_valeur mg ON mg.legacy_table_atlantis = N'dbo.ModeGestionCompte' AND mg.legacy_id_atlantis = amg.IdModeGestionCompte
LEFT JOIN securite.utilisateur ug ON ug.legacy_table_atlantis = N'Utilisateur' AND ug.legacy_id_atlantis = c.IdGestionnaire AND c.IdGestionnaire <> 0
LEFT JOIN referentiel.apporteur_affaires aa ON aa.legacy_id_atlantis = c.IdApporteurAffaire AND c.IdApporteurAffaire <> 0
LEFT JOIN AtlantisBeko.par.TypeCompteDepositaire atd ON atd.TypeCompteDCBR = c.TypeCompteDCBR AND ISNULL(atd.ReferenceCompteDCBR, '') = ISNULL(c.ReferenceCompteDCBR, '')
                                                    AND NULLIF(c.TypeCompteDCBR, '') IS NOT NULL
LEFT JOIN tenue.compte_depositaire cd ON cd.legacy_id_atlantis = atd.IdTypeCompteDCBR
LEFT JOIN referentiel.societe sc ON sc.legacy_table_atlantis = N'Societe' AND sc.legacy_id_atlantis = c.IdSgiConservatrice
LEFT JOIN referentiel.societe sb ON sb.legacy_table_atlantis = N'Societe' AND sb.legacy_id_atlantis = NULLIF(c.IdBanque, 0)
LEFT JOIN referentiel.liste_valeur me ON me.legacy_table_atlantis = N'par.ModeReception' AND me.legacy_id_atlantis = TRY_CAST(NULLIF(c.IdModeEnvoiAvis, '') AS INT)
LEFT JOIN referentiel.liste_valeur lg ON lg.legacy_table_atlantis = N'dbo.Langue' AND lg.legacy_id_atlantis = TRY_CAST(NULLIF(c.IdLangueCorrespondance, '') AS INT)
CROSS APPLY (SELECT NULLIF(LTRIM(RTRIM(c.Numero)), '') AS numero) nu
CROSS APPLY (VALUES
  (N'compte_titre.numero', N'tenue.compte_titre', ct.id, N'numero', CAST(nu.numero AS NVARCHAR(MAX))),
  (N'compte_titre.intitule', N'tenue.compte_titre', ct.id, N'intitule', NULLIF(LTRIM(RTRIM(c.Libelle)), '')),
  (N'compte_titre.type_compte', N'tenue.compte_titre', ct.id, N'type_compte',
     ISNULL(tc.code, IIF(ISNULL(c.IdTypeCompte, 0) <> 0, N'[Atlantis : type de compte n° ' + CAST(c.IdTypeCompte AS NVARCHAR(20)) + N', absent du référentiel actuel]', NULL))),
  (N'compte_titre.id_categorie_compte', N'tenue.compte_titre', ct.id, N'id_categorie_compte', CAST(cc.id AS NVARCHAR(20))),
  (N'compte_titre.mode_gestion', N'tenue.compte_titre', ct.id, N'mode_gestion', mg.code),
  (N'compte_titre.id_gestionnaire', N'tenue.compte_titre', ct.id, N'id_gestionnaire', CAST(ug.id AS NVARCHAR(20))),
  (N'compte_titre.id_apporteur_affaires', N'tenue.compte_titre', ct.id, N'id_apporteur_affaires', CAST(aa.id AS NVARCHAR(20))),
  (N'compte_titre.id_compte_depositaire', N'tenue.compte_titre', ct.id, N'id_compte_depositaire', CAST(cd.id AS NVARCHAR(20))),
  (N'compte_titre.id_societe_conservatrice', N'tenue.compte_titre', ct.id, N'id_societe_conservatrice', CAST(sc.id AS NVARCHAR(20))),
  (N'compte_titre.compte_personnel', N'tenue.compte_titre', ct.id, N'compte_personnel', CAST(ISNULL(c.ComptePersonnel, 0) AS NVARCHAR(1))),
  (N'compte_titre.compte_sensible', N'tenue.compte_titre', ct.id, N'compte_sensible', CAST(ISNULL(c.CompteSensible, 0) AS NVARCHAR(1))),
  (N'compte_titre.numero_convention', N'tenue.compte_titre', ct.id, N'numero_convention', NULLIF(NULLIF(LTRIM(RTRIM(c.NumeroConvention)), ''), '0')),
  (N'compte_titre.convention_lue', N'tenue.compte_titre', ct.id, N'convention_lue', CAST(IIF(c.LectureTermeConvention = 'Oui', 1, 0) AS NVARCHAR(1))),
  (N'compte_titre.mode_envoi_avis', N'tenue.compte_titre', ct.id, N'mode_envoi_avis', me.code),
  (N'compte_titre.langue_correspondance', N'tenue.compte_titre', ct.id, N'langue_correspondance', lg.code),
  (N'compte_titre.statut', N'tenue.compte_titre', ct.id, N'statut', et.code),
  (N'compte_titre.date_ouverture', N'tenue.compte_titre', ct.id, N'date_ouverture', CONVERT(NVARCHAR(10), c.DateOuverture, 23)),
  (N'compte_titre.date_suspension', N'tenue.compte_titre', ct.id, N'date_suspension', CONVERT(NVARCHAR(10), c.DateSuspension, 23)),
  (N'compte_titre.date_cloture', N'tenue.compte_titre', ct.id, N'date_cloture', CONVERT(NVARCHAR(10), c.DateCloture, 23)),
  (N'compte_especes.numero', N'tenue.compte_especes', ce.id, N'numero', NULLIF(LTRIM(RTRIM(ISNULL(NULLIF(c.NumeroCompteEspeces, ''), c.Numero))), '')),
  (N'compte_especes.decouvert_autorise', N'tenue.compte_especes', ce.id, N'decouvert_autorise', CAST(ISNULL(c.AutoriseDecouvert, 0) AS NVARCHAR(1))),
  (N'compte_especes.montant_decouvert', N'tenue.compte_especes', ce.id, N'montant_decouvert', CAST(CAST(NULLIF(c.MontantDecouvert, 0) AS DECIMAL(18, 4)) AS NVARCHAR(40))),
  (N'compte_bancaire_client.id_societe', N'tenue.compte_bancaire_client', cb.id, N'id_societe', CAST(sb.id AS NVARCHAR(20))),
  (N'demande_ouverture_compte.date_demande', N'tenue.demande_ouverture_compte', d.id, N'date_demande',
     CONVERT(NVARCHAR(10), COALESCE(c.DateDemande, c.DateOuverture, CAST(c.DateCreation AS DATE)), 23)),
  (N'demande_ouverture_compte.montant_ouverture', N'tenue.demande_ouverture_compte', d.id, N'montant_ouverture', CAST(CAST(NULLIF(c.MontantOuverture, 0) AS DECIMAL(18, 4)) AS NVARCHAR(40))),
  (N'demande_ouverture_compte.statut', N'tenue.demande_ouverture_compte', d.id, N'statut', IIF(nu.numero IS NOT NULL, N'ACCEPTEE', et.code))
) x (champ, table_cible, id_ligne, colonne, valeur)
-- demande sans compte : son état est déjà suivi par demande_ouverture_compte.statut
WHERE NOT (ct.id IS NULL AND x.champ = N'compte_titre.statut');

-- 2.4 Listes du compte : origines des fonds et types de placement souhaités.
-- Une version = la liste remplacée à DateHisto ; la dernière = la liste actuelle. Le changement entre deux
-- versions est daté du remplacement de la première : la date et l'auteur sont donc portés par la suivante.
SELECT x.liste, x.IdCompte, x.DateHisto, MAX(x.HistorisePar) AS HistorisePar,
       STRING_AGG(CAST(x.code AS NVARCHAR(MAX)), N', ') WITHIN GROUP (ORDER BY x.code) AS ensemble
INTO #lot
FROM (
  SELECT DISTINCT N'ORIGINE' AS liste, h.IdCompte, h.DateHisto, h.HistorisePar, lv.code
  FROM AtlantisBeko.hist.CompteOrigineFond h
  JOIN AtlantisBeko.dbo.Compte c ON c.IdCompte = h.IdCompte
  JOIN referentiel.liste_valeur lv ON lv.legacy_table_atlantis = N'par.OrigineFond' AND lv.legacy_id_atlantis = h.IdOrigineFond
  WHERE ISNULL(h.IsDeleted, 0) = 0 AND h.DateCreation >= DATEADD(SECOND, -5, c.DateCreation)
  UNION ALL
  SELECT DISTINCT N'PLACEMENT', k.IdCompte, k.DateHisto, k.HistorisePar, lv.code
  FROM AtlantisBeko.hist.CompteTypePlacement k
  JOIN AtlantisBeko.dbo.Compte c ON c.IdCompte = k.IdCompte
  JOIN referentiel.liste_valeur lv ON lv.legacy_table_atlantis = N'par.TypePlacement' AND lv.legacy_id_atlantis = k.IdTypePlacement
  WHERE ISNULL(k.IsDeleted, 0) = 0 AND k.DateCreation >= DATEADD(SECOND, -5, c.DateCreation)
) x
GROUP BY x.liste, x.IdCompte, x.DateHisto;

INSERT #lot (liste, IdCompte, DateHisto, HistorisePar, ensemble)
SELECT x.liste, x.IdCompte, NULL, NULL, STRING_AGG(CAST(x.code AS NVARCHAR(MAX)), N', ') WITHIN GROUP (ORDER BY x.code)
FROM (
  SELECT DISTINCT N'ORIGINE' AS liste, o.IdCompte, lv.code
  FROM AtlantisBeko.dbo.CompteOrigineFond o
  JOIN referentiel.liste_valeur lv ON lv.legacy_table_atlantis = N'par.OrigineFond' AND lv.legacy_id_atlantis = o.IdOrigineFond
  WHERE ISNULL(o.IsDeleted, 0) = 0
  UNION ALL
  SELECT DISTINCT N'PLACEMENT', y.IdCompte, lv.code
  FROM AtlantisBeko.dbo.CompteTypePlacement y
  JOIN referentiel.liste_valeur lv ON lv.legacy_table_atlantis = N'par.TypePlacement' AND lv.legacy_id_atlantis = y.IdTypePlacement
  WHERE ISNULL(y.IsDeleted, 0) = 0
) x
WHERE EXISTS (SELECT 1 FROM #lot l WHERE l.liste = x.liste AND l.IdCompte = x.IdCompte)
GROUP BY x.liste, x.IdCompte;

-- Un compte dont la liste actuelle est vide garde quand même une dernière version (vide).
INSERT #lot (liste, IdCompte, DateHisto, HistorisePar, ensemble)
SELECT DISTINCT l.liste, l.IdCompte, NULL, NULL, NULL
FROM #lot l
WHERE NOT EXISTS (SELECT 1 FROM #lot a WHERE a.liste = l.liste AND a.IdCompte = l.IdCompte AND a.DateHisto IS NULL);

WITH lot AS (
  SELECT l.liste, l.IdCompte, l.ensemble,
         ROW_NUMBER() OVER (PARTITION BY l.liste, l.IdCompte ORDER BY IIF(l.DateHisto IS NULL, 1, 0), l.DateHisto) AS n,
         LAG(l.DateHisto) OVER (PARTITION BY l.liste, l.IdCompte ORDER BY IIF(l.DateHisto IS NULL, 1, 0), l.DateHisto) AS remplace_le,
         LAG(l.HistorisePar) OVER (PARTITION BY l.liste, l.IdCompte ORDER BY IIF(l.DateHisto IS NULL, 1, 0), l.DateHisto) AS remplace_par
  FROM #lot l
)
SELECT l.liste, l.IdCompte, l.n, l.ensemble, l.remplace_le, NULLIF(l.remplace_par, 0) AS remplace_par,
       IIF(ct.id IS NOT NULL, N'tenue.compte_titre', N'tenue.demande_ouverture_compte') AS entite, ISNULL(ct.id, d.id) AS id_entite
INTO #v_liste
FROM lot l
JOIN tenue.demande_ouverture_compte d ON d.legacy_id_atlantis = l.IdCompte
LEFT JOIN tenue.compte_titre ct ON ct.legacy_id_atlantis = l.IdCompte;

INSERT #version (groupe, cle, n, maj, auteur, entite, id_entite)
SELECT l.liste, l.IdCompte, l.n, l.remplace_le, l.remplace_par, l.entite, l.id_entite FROM #v_liste l;

INSERT #valeur (groupe, cle, n, champ, table_cible, id_ligne, colonne, table_repli, id_repli, valeur)
SELECT l.liste, l.IdCompte, l.n,
       IIF(l.liste = N'ORIGINE', N'compte_origine_fonds.origine_fonds', N'compte_profil_placement.type_placement'),
       IIF(l.liste = N'ORIGINE', N'tenue.compte_origine_fonds', N'tenue.compte_profil_placement'), NULL,
       IIF(l.liste = N'ORIGINE', N'origine_fonds', N'type_placement'), l.entite, l.id_entite, l.ensemble
FROM #v_liste l;

-- 3. Changements : un champ dont la valeur diffère de celle de la version précédente ---------------------
-- Comparaison exacte (majuscules et accents comptent) ; vide et non renseigné sont la même chose.
WITH suite AS (
  SELECT v.groupe, v.cle, v.n, v.champ, v.table_cible, v.id_ligne, v.colonne, v.table_repli, v.id_repli, v.valeur AS apres,
         LAG(v.valeur) OVER (PARTITION BY v.groupe, v.cle, v.champ ORDER BY v.n) AS avant
  FROM #valeur v
)
SELECT s.groupe, s.cle, s.n, s.champ,
       IIF(s.id_ligne IS NOT NULL, s.table_cible, s.table_repli) AS table_cible,
       ISNULL(s.id_ligne, s.id_repli) AS id_ligne,
       IIF(s.id_ligne IS NOT NULL, s.colonne, s.champ) AS colonne,
       IIF(s.id_ligne IS NOT NULL, 0, 1) AS repli, s.avant, s.apres
INTO #changement
FROM suite s
WHERE s.n > 1
  AND (   (s.avant IS NULL AND s.apres IS NOT NULL)
       OR (s.avant IS NOT NULL AND s.apres IS NULL)
       OR s.avant COLLATE Latin1_General_100_BIN2 <> s.apres COLLATE Latin1_General_100_BIN2);

-- 4. Contrôle : dernière version = valeur présente dans Beko ---------------------------------------------
CREATE TABLE #ecart (table_cible NVARCHAR(128) NOT NULL, colonne NVARCHAR(128) NOT NULL, lignes INT NOT NULL, ecarts INT NOT NULL);

SELECT v.table_cible, v.id_ligne, v.colonne, v.valeur
INTO #actuel
FROM #valeur v
WHERE v.id_ligne IS NOT NULL
  AND v.n = (SELECT MAX(m.n) FROM #version m WHERE m.groupe = v.groupe AND m.cle = v.cle);

DECLARE @sql NVARCHAR(MAX) = N'';
SELECT @sql += N'INSERT #ecart SELECT N''' + x.table_cible + N''', N''' + x.colonne + N''', COUNT(*), '
             + N'SUM(CASE WHEN a.valeur IS NULL AND t.' + QUOTENAME(x.colonne) + N' IS NULL THEN 0 '
             + N'WHEN a.valeur COLLATE Latin1_General_100_BIN2 = CAST(t.' + QUOTENAME(x.colonne) + N' AS NVARCHAR(MAX)) COLLATE Latin1_General_100_BIN2 THEN 0 ELSE 1 END) '
             + N'FROM #actuel a LEFT JOIN ' + x.table_cible + N' t ON t.'
             + IIF(x.table_cible IN (N'referentiel.client_personne_physique', N'referentiel.client_personne_morale'), N'id_tiers', N'id') + N' = a.id_ligne '
             + N'WHERE a.table_cible = N''' + x.table_cible + N''' AND a.colonne = N''' + x.colonne + N''';' + NCHAR(10)
FROM (SELECT DISTINCT a.table_cible, a.colonne FROM #actuel a) x;
EXEC sp_executesql @sql;

DECLARE @ecarts INT = ISNULL((SELECT SUM(e.ecarts) FROM #ecart e), 0);
IF @ecarts > 0
BEGIN
  SELECT e.table_cible, e.colonne, e.lignes, e.ecarts FROM #ecart e WHERE e.ecarts > 0 ORDER BY e.table_cible, e.colonne;
  THROW 51000, N'Historique des fiches : la dernière version lue dans Atlantis diffère de la valeur chargée dans Beko (voir la liste ci-dessus).', 1;
END;

-- 5. Écriture -------------------------------------------------------------------------------------------
-- Un événement d'audit par fiche et par version qui porte au moins un changement.
WITH v AS (
  SELECT x.groupe, x.cle, x.n, x.maj, x.auteur, x.entite, x.id_entite,
         LAG(x.maj) OVER (PARTITION BY x.groupe, x.cle ORDER BY x.n) AS maj_avant
  FROM #version x
)
SELECT v.groupe, v.cle, v.n, v.entite, v.id_entite, v.auteur, u.id AS id_utilisateur,
       d.le AS survenu_local, IIF(v.groupe IN (N'ORIGINE', N'PLACEMENT') OR v.maj >= v.maj_avant, 0, 1) AS date_ramenee,
       c.champs,
       CASE v.groupe WHEN N'CLIENT' THEN N'Fiche client modifiée'
                     WHEN N'FINANCE' THEN N'Fiche client modifiée (situation financière et profil)'
                     WHEN N'COMPTE' THEN N'Fiche compte modifiée'
                     WHEN N'ORIGINE' THEN N'Fiche compte modifiée (origines des fonds)'
                     ELSE N'Fiche compte modifiée (types de placement)' END
         + N' : ' + CAST(c.champs AS NVARCHAR(10)) + IIF(c.champs = 1, N' champ', N' champs')
         + N' [reprise de l''historique Atlantis ; '
         + CASE v.groupe WHEN N'CLIENT' THEN N'Personne' WHEN N'FINANCE' THEN N'PersonneInfosFinanciere' WHEN N'COMPTE' THEN N'Compte'
                         WHEN N'ORIGINE' THEN N'CompteOrigineFond' ELSE N'CompteTypePlacement' END
         + IIF(v.groupe IN (N'CLIENT', N'FINANCE'), N' ; personne n° ', N' ; compte n° ') + CAST(v.cle AS NVARCHAR(20))
         + N' ; version ' + CAST(v.n - 1 AS NVARCHAR(10)) + N' → ' + CAST(v.n AS NVARCHAR(10))
         + IIF(u.id IS NULL AND v.auteur IS NOT NULL, N' ; utilisateur n° ' + CAST(v.auteur AS NVARCHAR(20)), N'')
         + IIF(v.groupe IN (N'ORIGINE', N'PLACEMENT') OR v.maj >= v.maj_avant, N'', N' ; date de la version précédente')
         + N']' AS detail
INTO #evenement
FROM v
JOIN (SELECT g.groupe, g.cle, g.n, COUNT(*) AS champs FROM #changement g GROUP BY g.groupe, g.cle, g.n) c
  ON c.groupe = v.groupe AND c.cle = v.cle AND c.n = v.n
CROSS APPLY (SELECT IIF(v.groupe IN (N'ORIGINE', N'PLACEMENT') OR v.maj >= v.maj_avant, v.maj, v.maj_avant) AS le) d
LEFT JOIN securite.utilisateur u ON u.legacy_table_atlantis = N'Utilisateur' AND u.legacy_id_atlantis = v.auteur;

IF EXISTS (SELECT 1 FROM #evenement e WHERE e.survenu_local IS NULL)
  THROW 51000, N'Historique des fiches : un changement n''a pas de date.', 1;
IF EXISTS (SELECT e.detail FROM #evenement e GROUP BY e.detail HAVING COUNT(*) > 1)
  THROW 51000, N'Historique des fiches : deux événements portent le même libellé.', 1;

BEGIN TRANSACTION;

INSERT securite.evenement_audit (survenu_le, id_utilisateur, action, entite, id_entite, id_seance, detail)
SELECT CAST(e.survenu_local AT TIME ZONE 'W. Central Africa Standard Time' AT TIME ZONE 'UTC' AS DATETIME2(3)),
       e.id_utilisateur, N'MODIFIER', e.entite, e.id_entite, s.id, e.detail
FROM #evenement e
LEFT JOIN tenue.seance s ON s.date_seance = CAST(e.survenu_local AS DATE) AND s.est_seance_reprise = 0
ORDER BY e.survenu_local, e.groupe, e.cle, e.n;

INSERT securite.historique_modification (id_evenement_audit, table_cible, id_ligne, colonne, valeur_avant, valeur_apres)
SELECT a.id, c.table_cible, c.id_ligne, c.colonne, c.avant, c.apres
FROM #changement c
JOIN #evenement e ON e.groupe = c.groupe AND e.cle = c.cle AND e.n = c.n
JOIN securite.evenement_audit a ON a.legacy_id_atlantis IS NULL AND a.action = N'MODIFIER'
                               AND a.entite = e.entite AND a.id_entite = e.id_entite AND a.detail = e.detail
ORDER BY a.id, c.champ;

IF @@ROWCOUNT <> (SELECT COUNT(*) FROM #changement)
  THROW 51000, N'Historique des fiches : tous les changements n''ont pas été rattachés à un événement.', 1;

COMMIT;

-- 6. Compte rendu (aucun nom, aucun numéro de compte) ----------------------------------------------------
SELECT t.nom AS table_beko, t.lignes
FROM (VALUES
  (N'securite.evenement_audit (historique des fiches)', (SELECT COUNT(*) FROM securite.evenement_audit WHERE legacy_id_atlantis IS NULL AND detail LIKE N'%reprise de l''historique Atlantis%')),
  (N'securite.historique_modification', (SELECT COUNT(*) FROM securite.historique_modification)),
  (N'  dont rattachés à la fiche (ligne Beko absente ou tenue autrement)', (SELECT COUNT(*) FROM #changement WHERE repli = 1)),
  (N'  dont valeur d''un ancien référentiel, gardée entre crochets', (SELECT COUNT(*) FROM #changement WHERE avant LIKE N'[[]Atlantis : %' OR apres LIKE N'[[]Atlantis : %')),
  (N'événements sans utilisateur Beko', (SELECT COUNT(*) FROM #evenement WHERE id_utilisateur IS NULL)),
  (N'événements datés de la version précédente', (SELECT COUNT(*) FROM #evenement WHERE date_ramenee = 1)),
  (N'contrôle : valeurs de la dernière version comparées à Beko', (SELECT SUM(lignes) FROM #ecart)),
  (N'contrôle : écarts', @ecarts)
) t (nom, lignes);

SELECT v.groupe,
       CASE v.groupe WHEN N'CLIENT' THEN N'hist.Personne, PersonneContact, PersonneInfosAutre, PersonneInfosProfessionnelle'
                     WHEN N'FINANCE' THEN N'hist.PersonneInfosFinanciere' WHEN N'COMPTE' THEN N'hist.Compte'
                     WHEN N'ORIGINE' THEN N'hist.CompteOrigineFond' ELSE N'hist.CompteTypePlacement' END AS source_atlantis,
       COUNT(DISTINCT v.cle) AS fiches, COUNT(*) AS versions,
       (SELECT COUNT(*) FROM #evenement e WHERE e.groupe = v.groupe) AS evenements,
       (SELECT COUNT(*) FROM #changement c WHERE c.groupe = v.groupe) AS changements
FROM #version v
GROUP BY v.groupe
ORDER BY v.groupe;

SELECT h.table_cible, h.colonne, COUNT(*) AS changements
FROM securite.historique_modification h
GROUP BY h.table_cible, h.colonne
ORDER BY h.table_cible, COUNT(*) DESC, h.colonne;

SELECT YEAR(a.survenu_le) AS annee, COUNT(*) AS evenements
FROM securite.evenement_audit a
WHERE a.legacy_id_atlantis IS NULL AND a.detail LIKE N'%reprise de l''historique Atlantis%'
GROUP BY YEAR(a.survenu_le)
ORDER BY 1;
