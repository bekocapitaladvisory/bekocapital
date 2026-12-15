# Modèle de données BEKO — version 2

| | |
|---|---|
| **Statut** | Liste des tables validée par BEKO le 14 novembre 2026 (décision D1, §9). Le DDL des lots 0 à 6 — tous les lots — est écrit et appliqué en local dans `migration/ddl/v2/` (base `Beko`, 191 tables) et la base est chargée depuis Atlantis par `migration/etl/` (référentiels, habilitations, paramètres, clients, comptes, titres, cours, grand livre, prix de revient, photos et signatures, journal d'audit, historique des fiches clients et comptes, objets du marché, événements sur valeurs, résumés de séance, bibliothèque d'états et modèles de courriel, plan comptable, alertes LAB-FT, mandats de gestion ; contrôles de reprise conformes). Le lot 6 ajoute quatre tables à la liste validée (§5.9, §5.17) : elles sont retenues depuis le 23 novembre 2026, BEKO ayant accepté les propositions restées sans réponse (`QUESTIONS_OUVERTES_BEKO.md`, Q-34). La base est chargée depuis la sauvegarde Atlantis du 23 novembre 2026. Le DDL version 1 a été retiré du dépôt le 23 novembre 2026. |
| **Date** | 12 novembre 2026 ; mis à jour le 13 novembre 2026 (décisions D3, D6, D8, règle de reprise, DDL des lots 0 et 1, reprise des données des lots 0 et 1 et corrections du modèle qui en découlent, décision D5, DDL et reprise du lot 2) et le 14 novembre 2026 (DDL et reprise du lot 3, décisions D1, D2, D4 et D7, DDL et reprise des lots 4, 5 et 6, relecture des tables Atlantis déclarées reprises) |
| **Référence** | Cahier des charges v1.0 du 16 octobre 2026 (97 pages) et son addendum « Tableau d'amortissement des obligations » du 30 octobre 2026 |
| **Remplace** | La liste de tables « Phase 1 » de `NOMENCLATURE_BDD.md` et le modèle logique de `SYSTEM_DESIGN.md`, tous deux antérieurs au cahier des charges actuel |

## 1. Objet

Ce document liste **toutes** les tables de la base BEKO, tous lots confondus, pour que BEKO puisse les valider avant que le DDL soit écrit.

Le cahier des charges le demande explicitement : le modèle de données « complet, documenté et commenté » est un livrable attendu avant développement (EXF-330), il fait partie du lot 0, et le lot 0 « doit être validé avant tout développement fonctionnel » (EXF-340). Le modèle est donc conçu en entier ; ce sont les écrans et les traitements qui sont livrés par lot.

## 2. Sources et méthode

Quatre sources, chacune avec un rôle précis :

| Source | Ce qu'elle apporte | Volume exploité |
|---|---|---|
| Cahier des charges (CDC) | Ce que le système doit faire : objets (EXD-030), champs, règles, états, lots | Chapitres 1 à 20 lus ; 53 objets de données |
| Harvest JSON (`migration/output/form-harvest/manual/`) | Les champs de saisie réels des formulaires Atlantis | 129 captures, 1 195 champs |
| Captures d'écran (`docs/atlantis screenshots/`) | Les colonnes de listes, onglets et modules sans harvest (séance, comptabilité, mailing, reporting, étude des demandes) | 12 PDF, 308 images |
| Base Atlantis restaurée (`AtlantisBeko`) | Les colonnes réellement stockées et les données à reprendre | 566 tables, dont 218 non vides (3 374 colonnes) |

Chaque table proposée ci-dessous cite ses exigences CDC et ses tables Atlantis d'origine. Quatre matrices générées vérifient la couverture ; elles se régénèrent avec `node migration/mapping/build-coverage-matrix.mjs` (voir §11).

Résultat des contrôles au 14 novembre 2026 :

| Contrôle | Résultat |
|---|---|
| Tables BEKO proposées | 191 : 8 gardées telles quelles, 30 étendues, 153 nouvelles |
| Tables du DDL v1 | 40 : 38 conservées, 2 remplacées (§5.19). Les scripts de la version 1 ont été retirés du dépôt le 23 novembre 2026 ; la colonne « v1 » du §5 en garde la trace |
| Objets de données du CDC (EXD-030) | 53 sur 53 ont au moins une table |
| Tables Atlantis non vides | 218 sur 218 ont une décision : 146 ont une destination (137 sont chargées, 9 attendent un élément de BEKO), 72 ne sont pas reprises, aucune n'est à décider (§7). Sur la sauvegarde du 23 novembre 2026 : 219 sur 219, `TitreEmission` n'étant plus vide (147 avec une destination, 72 non reprises) |
| Champs harvestés | 1 195 sur 1 195 classés : 931 saisis et stockés, 88 calculés et stockés, 141 affichés depuis une autre table, 5 critères de recherche, 9 techniques (confirmation de mot de passe), 21 hors CDC (titrisation) |
| Tables sans source Atlantis ni champ harvest | 65 : elles reposent sur le CDC seul (liste donnée par le script) |

## 3. Constats sur le DDL version 1

Le DDL v1 (40 tables) a été dérivé de `SYSTEM_DESIGN.md`, qui cite un cahier des charges antérieur (identifiants FON/REG/TEC/SEC, absents du CDC actuel) et précise ne pas disposer du schéma Atlantis. Conséquences mesurées :

1. **La séance n'existe pas.** Le CDC en fait le noyau du système (DEC-07) et impose la date de séance sur toute opération (RGM-014).
2. **Une vingtaine des 53 objets de données du CDC** (EXD-030) ont une table. Manquent notamment : ordre et exécutions, souscription, transfert, nantissement, événements sur valeurs, barèmes à trois niveaux, émetteurs, sociétés, profils et habilitations.
3. **Les frais sont deux colonnes** (`frais_ht`, `tva`) alors que le CDC exige sept natures de frais par opération (RGM-115).
4. **Les tables existantes sont plus étroites que les écrans.** Exemple : la fiche client personne physique a 45 champs saisis dans Atlantis, la table v1 en a 15.
5. **Sur 1 195 champs harvestés, 237 ont une colonne cible qui existe réellement** dans le DDL v1.

Le noyau de tenue de compte du DDL v1 est en revanche sain et il est conservé : une enveloppe `operation`, des étapes de validation, des mouvements titres et espèces en ajout seul, des positions et soldes en cache.

Constats sur les données Atlantis, vérifiés par requête le 12 novembre 2026 :

- `Mouvement` (1 628 lignes) est le journal **espèces** seulement. Les jambes titres sont dans `Transaction` (1 143 lignes).
- Sur 1 143 transactions, 368 sont actives ; 158 d'entre elles sont des **reports** (soldes d'ouverture). L'historique Atlantis commence donc lui-même par une reprise : la migration devra reprendre ces reports comme soldes d'ouverture, puis les opérations postérieures.
- Les séances Atlantis vont du 27/12/2022 au 08/10/2026 (971 lignes), mais des mouvements sont datés dès le 01/01/2022. Les opérations antérieures à la première séance devront être rattachées à une séance technique de reprise.
- La comptabilité n'est pas paramétrée dans Atlantis : 5 comptes généraux, 3 lignes de schéma, 8 écritures. C'est une construction, pas une reprise.
- Les codes Atlantis gardent le vocabulaire UEMOA (`COM_BRVM_ACTION`, `COM_TOB`, `IRVM`) alors que les libellés ont été renommés en vocabulaire CEMAC (BVMAC, TVA, IRCM). Les codes BEKO suivront le vocabulaire CEMAC ; l'ancien code est gardé dans `legacy_id_atlantis`.

## 4. Principes de conception

Conservés de la version 1 :

- Un seul point d'écriture comptable : le service de comptabilisation crée les mouvements.
- Quatre yeux : validation à deux niveaux par deux utilisateurs distincts avant tout impact (RGM-001 à RGM-004, DEC-02).
- Ajout seul : une opération validée ne se modifie pas, elle se contre-passe (RGM-033).
- Les mouvements font foi ; positions et soldes sont un cache recalculable (RGM-105).
- Ségrégation des avoirs clients et des avoirs propres (CNF-002).
- Nommage de `NOMENCLATURE_BDD.md` : français, `snake_case`, `id BIGINT IDENTITY`, `id_<table>` pour les clés étrangères.

Ajoutés en version 2 :

1. **Séance partout.** `id_seance` obligatoire sur `tenue.operation`, les cours, les événements sur valeurs, les imports et les résumés (RGM-014, RGM-015).
2. **Une opération = une enveloppe + un objet métier.** `tenue.operation` porte ce qui est commun (numéro, séance, dates, état, validation). L'objet métier (transaction, ligne de souscription, détail d'événement sur valeur, virement…) porte ses champs propres et pointe vers l'opération. Seule une opération validée crée des mouvements.
3. **Frais ventilés par nature.** Une ligne de `tenue.operation_frais` par nature de frais (courtage, TVA, CSS, BVMAC, DCU, IRCM, frais de traitement d'ordre…), avec base, taux et montant (RGM-115 à RGM-119).
4. **Référentiels datés.** Tout référentiel porte `date_debut` / `date_fin` pour restituer les paramètres à une date passée (EXD-033, RGM-082, RGM-100, CNF-018).
5. **Listes simples dans `liste_valeur`, référentiels à attributs dans leur propre table.** Une liste qui ne porte qu'un code et un libellé (civilité, forme juridique…) reste dans `referentiel.liste_valeur`. Un référentiel dont des règles dépendent (type de client, type de commission, type d'opération) a sa table.
6. **Documents polymorphes.** Une seule table documentaire rattachée à n'importe quelle entité (EXD-016).
7. **Imports génériques.** Tout fichier importé passe par `echange.lot_import` avec compte rendu des lignes acceptées et rejetées, et rejeu sans doublon (EXI-012).
8. **Historique des modifications centralisé.** `securite.historique_modification` (valeur avant / après, EXD-034) remplace les tables `hist.*` d'Atlantis. `table_cible`, `id_ligne` et `colonne` désignent la ligne et la colonne modifiées. Quand la ligne n'existe pas ou plus (valeur retirée, liste, champ repris d'Atlantis que BEKO tient à un autre niveau), le changement est rattaché à la fiche (tiers, client, compte ou demande) et la colonne s'écrit `table.colonne`.
9. **Photographies par séance.** `tenue.snapshot_position` et `tenue.snapshot_especes` figent les positions à chaque clôture, pour régénérer un état à l'identique (CNF-004).

Colonnes standard, non répétées dans les listes ci-dessous : `id`, `cree_le`, `cree_par`, `modifie_le`, `modifie_par`, et `legacy_id_atlantis` sur toute table reprise d'Atlantis. Pas de suppression physique : `statut` ou `actif` (EXD-038).

## 5. Liste des tables par schéma

Lecture des colonnes : **Lot** = lot du CDC où la table est utilisée pour la première fois (chapitre 14). **v1** = `garder` (inchangée), `étendre` (existe en v1, colonnes à ajouter), `nouveau` ; la version 1 (40 tables) a été retirée du dépôt le 23 novembre 2026, cette colonne en garde la trace. **Source Atlantis** = tables d'origine ; leur nombre de lignes est dans `COUVERTURE_TABLES_V2.csv`. Une source à 0 ligne (par exemple `Nantissement`) renseigne la structure, pas les données.

Deux schémas sont ajoutés à ceux de `NOMENCLATURE_BDD.md` : `conformite` (LAB-FT) et `echange` (imports et interfaces). BEKO les a acceptés le 14 novembre 2026 (décision D2, §9).

### 5.1 `referentiel` — société, géographie, listes

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `referentiel.etablissement` | Identité de la société de bourse | raison_sociale, forme_juridique, numero_agrement, date_agrement, code_depositaire, code_societe, rccm, capital_social, adresse, adresse_postale, ville, telephones, email, site_web, id_marche, code_devise_systeme, logo | EXD-018, EXF-290, CNF-020 | AdminStructure | L0 | nouveau |
| `referentiel.agence` | Agences de la société ; entre dans la composition du numéro de compte | code, libelle, prefixe, suffixe, longueur, adresse, actif | EXD-018, EXF-123, EXF-300 | par.AgenceSGI | L0 | nouveau |
| `referentiel.personnel` | Personnel cité dans les éditions (signataires) | nom, prenom, fonction, id_utilisateur, actif | EXD-018, EXF-301 | AdminStructurePersonnel | L0 | nouveau |
| `referentiel.compte_bancaire_etablissement` | Comptes bancaires de la société | id_societe (banque), numero_compte, iban, code_devise, id_compte_general, actif | EXF-147, EXD-018 | ComptaBanque, ComptaRib | L0 | nouveau |
| `referentiel.parametre` | Paramètres généraux datés (clé / valeur) | code, libelle, valeur, type_valeur, date_debut, date_fin | EXD-033, RGM-100 | Parametre, ParametreDossierIncomplet | L0 | nouveau |
| `referentiel.regle_gestion` | Règles de la société activables par entité et critère | code_regle, entite, critere, date_debut, date_fin | EXD-018, EXF-301 | — | L0 | nouveau |
| `referentiel.configuration_alerte` | Seuils d'alerte par défaut | type_alerte, valeur, type_valeur, alerte_client, actif | EXD-018, EXF-300 | par.TypeAlerte | L0 | nouveau |
| `referentiel.mode_detention` | Modes de détention des titres (annexe BEKO, DET-010) | code, libelle, conserve_par_societe, registre_tenu_par, droits_de_garde, code_depositaire, actif | EXF-220, DET-010 | — | L1 | nouveau |
| `referentiel.alerte_regle` | Catalogue des déclencheurs d'alerte ALR, versionné | code, libelle, famille, nature, condition_texte, criticite, effet, bloquant, version, date_debut, date_fin, actif, parametres | EXD-051, EXF-401 | — | L1 | nouveau |
| `referentiel.alerte_regle_destinataire` | Profils destinataires d'une règle d'alerte | id_alerte_regle, code_profil, escalade | EXD-051 | — | L1 | nouveau |
| `referentiel.sequence_numerotation` | Séquences de numéros (clients, comptes, pièces, factures) | code, prefixe, suffixe, longueur, valeur_min, valeur_max, derniere_valeur, type_personne, annee, mois | EXD-031, RGM-064 | par.CompteSequence | L0 | nouveau |
| `referentiel.pays` | Pays | code_alpha2, code_alpha3, libelle, nationalite, indicatif, zone, code_regulateur, pays_gafi, pays_cemac, pays_uemoa | EXF-293, CNF-019 | par.Pays | L0 | nouveau |
| `referentiel.localite` | Villes, communes, quartiers (hiérarchie) | type_localite, libelle, id_parent, id_pays | EXF-293 | par.Ville, par.Commune, par.Quartier | L0 | nouveau |
| `referentiel.devise` | Devises et règles d'arrondi | code_iso, libelle, symbole, nb_decimales, devise_systeme, actif | DEC-11, RGM-102 | Devise | L0 | nouveau |
| `referentiel.cours_change` | Cours de change par séance | code_devise_source, code_devise_cible, id_seance, taux, source | EXF-295, EXF-211 | DeviseCour | L1 | nouveau |
| `referentiel.calendrier` | Calendriers de jours ouvrés par pays ou marché | code, libelle, id_pays, id_marche | EXF-295, CNF-019 | — | L0 | nouveau |
| `referentiel.jour_ferie` | Jours fériés d'un calendrier | id_calendrier, date_ferie, libelle | EXF-295 | JourFerie | L0 | nouveau |
| `referentiel.marche` | Marchés boursiers | code, libelle, zone, code_devise, id_calendrier, actif | EXF-291, EXF-296, EXF-374 | MarcheBoursier | L0 | nouveau |
| `referentiel.liste_domaine` | Domaines de listes déroulantes | code_domaine, libelle, source_ecran | EXF-294 | — | L0 | garder |
| `referentiel.liste_valeur` | Valeurs des listes simples, datées | code_domaine, code, libelle, ordre, actif, type_personne, valeur_numerique, code_regulateur, date_debut, date_fin | EXF-293, EXF-294, EXD-033 | par.Civilite, par.SituationMatrimoniale, par.RegimeMatrimoniale, par.FormeJuridique, par.Profession, par.TypeProfession, par.SecteurActivite, Langue, par.TypePieceIdentite, par.OrigineFond, par.LienParente, par.CategorieFatca, par.CategorieClient, par.Zone, par.AversionRisque, par.ContrainteLiquidite, par.HorizonPlacement, par.NiveauConnaissance, par.NiveauRendement, par.ObjectifInvestissement, par.ProfilDinvestissement, par.TypePlacement, par.TrancheChiffreAffaire, par.TrancheInvestissement, par.TrancheRevenuAnnuel, par.TrancheValeurPatrimoine, par.ModeReception, par.CategorieTitre, par.LabFTCritere, TypeCompte, CompteEtat, ModeGestionCompte, ModeReglement, ModeAmortissement, Periodicite, SensOrdre, TypeOrdre, ValiditeOrdre, TypeTitre, TypeTransfert, TypeSociete, FcpType, ComptaNatureCompte, JourneeResumeParametre, ComptaCompteGeneralTitre | L0 | étendre |
| `referentiel.meta_ecran` | Catalogue des écrans Atlantis capturés (outil de migration) | source_file, hash_path, form_title, form_tab, field_count | — | — | L0 | garder |

### 5.2 `referentiel` — tiers, clients, contreparties

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `referentiel.tiers` | Toute personne physique ou morale connue (client, intervenant) | code, type_tiers (PP / PM), nom_ou_raison_sociale | EXD-030, EXD-001 | Personne | L1 | étendre |
| `referentiel.tiers_adresse` | Adresses d'un tiers | id_tiers, type_adresse (postale, domicile, professionnelle, siège), adresse, code_postal, id_localite, id_pays | EXD-001 | PersonneContact | L1 | nouveau |
| `referentiel.tiers_contact` | Téléphones, e-mails, fax d'un tiers | id_tiers, type_contact, valeur, rang, principal | EXD-001 | PersonneContact | L1 | nouveau |
| `referentiel.client` | Rôle client d'un tiers | id_tiers, numero_client, id_type_client, categorie_client, id_groupe_client, zone, resident, id_pays_residence, id_commercial, statut, memo | EXD-001, EXD-003, EXD-031 | Client | L1 | étendre |
| `referentiel.client_personne_physique` | État civil | civilite, nom, prenom, nom_jeune_fille, date_naissance, lieu_naissance, nationalite, situation_matrimoniale, regime_matrimonial, nombre_enfants, nom_conjoint, niu, langue | EXD-001 | Personne | L1 | étendre |
| `referentiel.client_personne_morale` | Identité de la personne morale | raison_sociale, forme_juridique, rccm, numero_contribuable, niu, date_creation, nationalite | EXD-001 | Personne | L1 | étendre |
| `referentiel.piece_identite` | Pièces d'identité | id_tiers, type_piece, numero, date_delivrance, date_expiration, etablie_par, lieu_etablissement, statut | EXD-001, RGM-025 | Personne | L1 | étendre |
| `referentiel.client_profession` | Situation professionnelle | id_client, type_profession, profession, secteur_activite, fonction, employeur, adresse_employeur, type_acteur_marche, dirigeant_societe_cotee, controle_societe | EXD-001, EXF-241 | PersonneInfosProfessionnelle | L1 | nouveau |
| `referentiel.client_situation_financiere` | Situation financière déclarée | id_client, revenu_annuel, tranche_revenu, tranche_chiffre_affaires, peut_epargner, mode_epargne, montant_epargne, possede_compte_titre, est_mandate, est_fiducie, origine_fonds, origine_fonds_autre | EXD-001 | PersonneInfosFinanciere | L1 | nouveau |
| `referentiel.client_kyc` | Données KYC et LAB-FT du client | id_client, ppe, fonction_ppe, date_debut_ppe, date_fin_ppe, proche_ppe, nom_proche, lien_proche, fonction_proche, deja_sanctionne, categorie_fatca, id_pays_correspondance, id_pays_provenance_fonds, id_pays_destination_fonds, mode_entree_relation, modalite_entree_relation, date_entree_relation, date_maj_kyc, autre_information | EXD-001, EXF-241, RGM-020 | PersonneInfosAutre | L1 | nouveau |
| `referentiel.intervenant` | Personnes liées à un client ou un compte : cotitulaire, mandataire, représentant légal, signataire, bénéficiaire effectif, ayant droit | id_tiers, id_client, id_compte_titre, role, pourcentage_detention, plafond_signature, pouvoir, date_debut, date_fin | EXD-001, EXD-030 | CompteCotitulaire, CompteMandataire | L1 | nouveau |
| `referentiel.type_client` | Types de client ; pilote la numérotation | code, libelle, type_personne, prefixe, suffixe, longueur, zone, resident, id_pays_residence, code_regulateur, code_compta | EXD-002, EXD-031 | TypeClient | L0 | nouveau |
| `referentiel.categorie_compte` | Nature du compte : client, non client, compte propre, non dépositaire, nantissement, refinancement | code, libelle, type_personne, prefixe, suffixe, longueur, code_regulateur, code_compta | EXD-003, RGM-018, RGM-024 | CategorieCompte | L0 | nouveau |
| `referentiel.segment_client` | Segments de clientèle ; entre dans le numéro de compte | code, libelle, prefixe, suffixe, longueur | EXF-123, EXN-021 | par.SegmentClient | L0 | nouveau |
| `referentiel.groupe_client` | Groupes de clients partageant un barème | code, libelle, mode_gestion, type_personne, actif | EXF-137, RGM-080 | par.Groupe | L0 | nouveau |
| `referentiel.apporteur_affaires` | Apporteurs d'affaires | nom, prenom, id_societe, id_groupe_client, adresse, telephones, email, actif | EXD-004, EXD-030 | ApporteurAffaire | L1 | nouveau |
| `referentiel.societe` | Sociétés et contreparties : sociétés de bourse, banques, teneurs de compte, dépositaires, émetteurs | code, code_banque, raison_sociale, sigle, forme_juridique, secteur_activite, representant, fonction_representant, adresse, telephones, email, site_web, id_pays, numero_agrement, date_agrement, actif | EXD-022 | Societe, Depositaire | L0 | nouveau |
| `referentiel.societe_role` | Rôles d'une société (une société peut en avoir plusieurs) | id_societe, role | EXD-022 | SocieteType | L0 | nouveau |
| `referentiel.emetteur` | Émetteurs de titres | id_societe, type_emetteur, secteur_activite, id_pays | EXD-021 | Emetteur | L1 | nouveau |
| `referentiel.type_document` | Types de documents et pièces KYC | code, libelle, type_personne, procuration, actif | EXF-134, RGM-025 | TypeDocument, par.KycDocument | L0 | nouveau |
| `referentiel.type_document_exigence` | Pièces exigées par type de personne ou de compte (contrôle « dossier incomplet ») | id_type_document, type_personne, type_compte, obligatoire | RGM-020, RGM-025 | TypePersonneDocument | L1 | nouveau |
| `referentiel.document` | Table documentaire générique : un document rattaché à une entité (TIERS, CLIENT, COMPTE_TITRE, DEMANDE_OUVERTURE, OPERATION, VIREMENT_INTERNE). Le fichier est sous la racine du dépôt, la ligne garde son chemin relatif et son empreinte SHA-256. Un document ne se supprime ni ne se modifie : il se retire, avec un motif, ou se corrige par une nouvelle version qui désigne la précédente (`id_document_precedent`, `TR_document_archive`) | type_entite, id_entite, id_type_document, nom_fichier, chemin_fichier, taille, empreinte, type_mime, date_document, date_fin_validite, reference_piece, date_reception, depose_par, observations, retire_le, retire_par, motif_retrait, id_document_precedent | EXD-016, EXF-230, EXF-231 | PersonnePhoto | L1 | étendre |
| `referentiel.profil_investissement_allocation` | Allocation cible par profil d'investissement et classe d'actifs | profil_investissement, type_titre, valeur | EXD-003 | par.ProfilDinvestissementParametre | L1 | nouveau |

### 5.3 `referentiel` — instruments et cours

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `referentiel.titre` | Instrument financier, tous types | code (symbole), code_isin, code_interne, libelle, type_titre, categorie_titre, id_emetteur, id_marche, id_societe_depositaire, code_devise, valeur_nominale, cours_souscription, est_cote, est_facture, conserve_depositaire, titre_prive, mode_cotation, date_emission, date_insertion, date_cotation, date_fin, id_titre_sous_jacent, statut, radie_le | EXF-292, EXD-032, RGM-040 | Titre | L1 | étendre |
| `referentiel.titre_obligataire` | Fiche technique d'une obligation | id_titre, type_marche, mode_amortissement, type_coupon, taux_brut, taux_net, taux_ircm, base_calcul_interets, periodicite, nombre_periodes, nombre_differes, type_differe (PARTIEL, TOTAL), repartition_amortissement (NOMINAL, QUANTITE ; annuités constantes), montant_emis, date_jouissance, date_echeance, date_debut_souscription, date_limite_souscription, base_generation_tableau, decote, volume_min, volume_max, valeur_nominale_amortie, echue | EXD-020, EXD-023, DEC-10, RGM-108, RGM-136 à RGM-139 | Obligation | L1 | étendre |
| `referentiel.titre_bon` | Fiche technique d'un bon (BTA) | id_titre, montant_emis, duree_jours, taux_interet, convention_taux (précompté / in fine), date_debut, date_fin, base_calcul_interets | EXF-292, RGM-110 | Bon | L1 | nouveau |
| `referentiel.titre_opcvm` | Fiche d'un OPCVM en tant qu'instrument détenu | id_titre, type_fonds, taux_droit_entree, taux_droit_sortie, taux_commission_entree, taux_commission_sortie, vl_depart, id_opcvm | EXF-292, EXF-200 | Fcp | L1 | nouveau |
| `referentiel.titre_dat` | Fiche d'un dépôt à terme | id_titre, montant, duree, date_jouissance | EXF-292 | Dat | L1 | nouveau |
| `referentiel.titre_emission` | Émissions successives d'une action (nombre de titres en circulation) | id_titre, date_operation, quantite, prix_emission | EXF-292 | TitreEmission | L1 | nouveau |
| `referentiel.titre_tableau_amortissement` | En-tête versionné du tableau d'amortissement | id_titre, version, statut (brouillon, validé, remplacé), mode_amortissement, base_generation, motif, genere_par, valide_par, valide_le, fige | EXD-023 à EXD-026, EXF-297 à EXF-299, RGM-131 à RGM-145, RGM-083 | — | L1 | nouveau |
| `referentiel.titre_echeancier` | Lignes du tableau d'amortissement | id_tableau_amortissement, numero, date_echeance, type_periode, nombre_titres, titres_amortis, valeur_nominale, capital_debut, interets, interets_capitalises, capital_rembourse, annuite, capital_restant, rembourse | EXD-023 à EXD-026, RGM-083, EXF-114 | Echeance, sgi.TableauAmortissement | L1 | étendre |
| `referentiel.cours_titre` | Cours par titre et par séance | id_titre, id_seance, cours_ouverture, cours_cloture, cours_cloture_pourcentage, cours_haut, cours_bas, variation, volume, capitalisation, source, valide, valide_par, valide_le | EXF-210, EXF-211, RGM-071 à RGM-073, EXF-375 | Cour | L1 | étendre |
| `referentiel.valeur_liquidative` | Valeur liquidative publiée par OPCVM et par séance | id_titre, id_seance, valeur_liquidative, source, valide | EXF-211, RGM-070 | FcpValeurLiquidative | L1 | nouveau |

### 5.4 `referentiel` — tarification, fiscalité, types d'opération

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `referentiel.type_commission` | Types de commissions paramétrables | code, libelle, mode_calcul (TAUX, FRAIS, TAUX_OU_FRAIS), type_facturation, nature_frais, actif | EXD-019, RGM-081 | TypeCommission | L0 | nouveau |
| `referentiel.bareme_frais` | Barème à trois niveaux : standard, groupe, compte | niveau, id_groupe_client, id_compte_titre, id_type_commission, montant_min, montant_max, taux, frais, frais_min, frais_max, periodicite, date_debut, date_fin, statut | RGM-080 à RGM-082, EXF-137, QO-03 | ParametreCommission, ParametreCommissionGroupe, hist.ParametreCommissionGroupe, ParametreFrais, BaremeTarifaire | L0 | étendre |
| `referentiel.taux_fiscal` | Taux fiscaux datés par type d'opération (TVA 19,25 % par défaut, dérogations, IRCM, CSS) | code_taxe, id_type_operation, type_titre, resident, taux, date_debut, date_fin, motif_derogation | RGM-118, RGM-119, CNF-018, ARB-12, DEC-03 | — | L0 | nouveau |
| `referentiel.formule` | Formules de calcul nommées | code, libelle, domaine | RGM-100, EXN-006 | — | L0 | nouveau |
| `referentiel.formule_version` | Versions datées d'une formule (expression, arrondi) | id_formule, version, expression, regle_arrondi, date_debut, date_fin, valide_par | RGM-100, RGM-102 | — | L0 | nouveau |
| `referentiel.type_operation` | Types d'opération : sens espèces, impact titres, schéma comptable, origine. Contient le type technique `REGUL_REPRISE`, non saisissable | code, libelle, famille, sens_especes, impact_titres, genere_ecriture, virement_bancaire, code_import, saisissable, actif | DEC-08, RGM-030, RGM-130 | TypeMouvement | L0 | nouveau |

### 5.5 `tenue` — séance

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `tenue.seance` | Séance de bourse : une seule ouverte à la fois | date_seance, statut, ouverte_le, ouverte_par, cloturee_le, cloturee_par, cours_saisis, cours_valides, droits_garde_calcules, mails_envoyes, est_seance_reprise | EXF-100, EXF-101, RGM-010 à RGM-016, DEC-07 | Journee | L0 | nouveau |
| `tenue.seance_controle` | Résultat des conditions de clôture, conservé pour preuve | id_seance, code_controle, resultat, detail, evalue_le | RGM-011, RGM-012 | — | L1 | nouveau |
| `tenue.seance_resume` | Résumé de séance, un par séance : pièce justificative figée à la validation | id_seance, statut, genere_le, genere_par, valide_par, valide_le, id_document | EXF-102, RGM-013 | JourneeResume | L4 | nouveau |
| `tenue.seance_resume_ligne` | Lignes du résumé par rubrique ; non modifiables une fois le résumé validé | id_seance_resume, rubrique, code_ligne, libelle, ordre, nombre, montant, nombre_clients | EXF-102, RGM-013 | JourneeResume | L4 | nouveau |

### 5.6 `tenue` — comptes

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `tenue.demande_ouverture_compte` | Demande d'ouverture et son cycle d'étude | numero_demande, date_demande, id_client, id_compte_titre, statut, observation, montant_ouverture, mode_creation, intitule, type_compte, id_categorie_compte, id_agence, id_groupe_client, mode_gestion, id_gestionnaire, id_apporteur_affaires, compte_personnel, compte_sensible, numero_convention, mode_envoi_avis, langue_correspondance, origine_fonds, taux_courtage, taux_droit_garde, taux_gestion, profil_investissement, comptes_bancaires, envoye_le, envoye_par, valide_le, valide_par | EXF-120 à EXF-124, RGM-020 à RGM-022, RGM-130 | Compte | L1 | nouveau |
| `tenue.demande_ouverture_avis` | Avis rendus pendant l'étude | id_demande, niveau, avis, observation, rendu_par, rendu_le | EXF-124, RGM-001 | — | L1 | nouveau |
| `tenue.compte_titre` | Compte titres | numero, ancien_numero, intitule, id_client, type_compte, id_categorie_compte, id_agence, id_segment_client, id_sequence, id_groupe_client, mode_gestion, id_gestionnaire, id_commercial, id_apporteur_affaires, id_compte_depositaire, id_societe_conservatrice, compte_personnel, compte_sensible, numero_convention, convention_lue, mode_envoi_avis, langue_correspondance, mode_detention, code_devise, consentement_prelevement, statut, date_ouverture, date_suspension, date_cloture, date_dernier_droit_garde, statut_lab_ft | EXD-003, EXD-004, EXF-123, RGM-023, EXF-370 | Compte | L1 | étendre |
| `tenue.compte_especes` | Compte espèces lié au compte titres | numero, id_compte_titre, code_devise, decouvert_autorise, montant_decouvert, statut | EXD-030, EXF-131 | Compte | L1 | étendre |
| `tenue.compte_changement_statut` | Historique des états du compte : suspension, levée, clôture | id_compte_titre, statut_avant, statut_apres, date_effet, motif, id_operation | EXF-138, RGM-026, RGM-027, RGM-130 | CompteHistoriqueEtat, CompteCloture | L1 | nouveau |
| `tenue.compte_bancaire_client` | Comptes bancaires du client | id_compte_titre, id_societe (banque), agence_bancaire, numero_compte, iban, usage, actif | EXD-030 | CompteBancaireClient | L1 | nouveau |
| `tenue.compte_profil_investissement` | Questionnaire et profil d'investissement, daté | id_compte_titre, date_evaluation, niveau_connaissance, situation_financiere, tranche_revenu, tranche_epargne, tranche_chiffre_affaires, peut_epargner, montant_epargne, activite_notions_financieres, horizon_placement, periodicite_rendement, aversion_risque, baisse_acceptable, valeur_portefeuille_acceptable, tranche_patrimoine, contrainte_liquidite, rendement_souhaite, objectif_investissement, revenu, profil_resultat | EXD-003 | CompteProfilDinvestissement | L1 | nouveau |
| `tenue.compte_profil_placement` | Types de placement déjà détenus (plusieurs par profil) | id_compte_profil_investissement, type_placement | EXD-003 | CompteTypePlacement | L1 | nouveau |
| `tenue.compte_origine_fonds` | Origines des fonds déclarées pour le compte | id_compte_titre, origine_fonds | RGM-031, EXF-241 | CompteOrigineFond | L1 | nouveau |
| `tenue.compte_depositaire` | Comptes de la société chez le dépositaire central (type et référence) | code, reference_compte, type_compte, libelle, description | EXF-123, EXF-222, CNF-002 | par.TypeCompteDepositaire | L1 | nouveau |

### 5.7 `tenue` — opérations, mouvements, positions

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `tenue.operation` | Enveloppe commune de toute opération | numero, id_type_operation, id_seance, date_operation, date_valeur, date_effet, statut, libelle, numero_piece, reference, id_compte_titre, id_compte_especes, id_titre, quantite, prix, montant_brut, interets_courus, total_frais, montant_net, code_devise, canal, force, force_par, motif_forcage, motif_annulation, id_operation_contrepassee, id_lot_import, cle_idempotence | RGM-014, RGM-015, RGM-032, RGM-033, RGM-130, EXD-010, EXD-037 | Mouvement, Transaction | L1 | étendre |
| `tenue.operation_frais` | Frais d'une opération, une ligne par nature | id_operation, nature_frais, id_type_commission, base, taux, montant, derogation, motif_derogation | RGM-115 à RGM-119, ARB-06 | Transaction, Mouvement | L1 | nouveau |
| `tenue.operation_reglement` | Détail de règlement d'un apport ou retrait | id_operation, mode_reglement, id_societe (banque), numero_cheque, id_compte_bancaire_client, id_compte_bancaire_etablissement (compte de la société qui reçoit ou paie, et son compte comptable), origine_fonds | EXD-010, EXF-141, RGM-031, DEC-12 | Mouvement | L1 | nouveau |
| `tenue.etape_validation` | Étapes de validation (niveau 1, niveau 2, niveaux supplémentaires) | id_operation, niveau, role_validateur, statut, valide_par, valide_le, motif | RGM-001 à RGM-004, DEC-02 | — | L1 | étendre |
| `tenue.evenement_operation` | Journal du cycle de vie d'une opération | id_operation, type_evenement, detail, survenu_le | RGM-130 | — | L1 | garder |
| `tenue.mouvement_titre` | Mouvements titres, en ajout seul | id_operation, id_seance, id_compte_titre, id_titre, sens, quantite, prix_unitaire, date_valeur, mode_detention | EXD-030, RGM-104, EXD-040 | Transaction | L1 | étendre |
| `tenue.mouvement_especes` | Mouvements espèces, en ajout seul | id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, composante | EXD-010, RGM-030, EXD-040 | Mouvement | L1 | étendre |
| `tenue.blocage_quantite` | Titres bloqués (ordre de vente, nantissement, succession, transfert) | id_compte_titre, id_titre, quantite_bloquee, motif, type_origine, id_origine, actif | RGM-051, RGM-057 | — | L1 | étendre |
| `tenue.blocage_especes` | Espèces réservées (ordre d'achat, souscription en attente, retrait en attente) | id_compte_especes, montant_bloque, motif, type_origine, id_origine, actif | RGM-051, EXF-131 | — | L1 | nouveau |
| `tenue.position` | Position courante par compte et titre (cache) | id_compte_titre, id_titre, quantite, quantite_disponible, quantite_nantie, cmp, cout_acquisition | RGM-104, RGM-105 | — | L1 | étendre |
| `tenue.solde_especes` | Solde courant par compte espèces (cache) | id_compte_especes, solde, montant_disponible, montant_bloque | EXF-131, RGM-105 | — | L1 | étendre |
| `tenue.snapshot_position` | Photographie des positions à la clôture de séance | id_seance, id_compte_titre, id_titre, quantite, quantite_disponible, quantite_nantie, cmp, cout_acquisition, cours, valorisation, interets_courus | RGM-016, CNF-004 | Portefeuille | L1 | nouveau |
| `tenue.snapshot_especes` | Photographie des soldes à la clôture de séance | id_seance, id_compte_especes, solde, montant_disponible | RGM-016, CNF-004 | Portefeuille | L1 | nouveau |
| `tenue.virement_interne` | Virement d'espèces entre comptes de l'établissement | id_operation, numero, id_compte_especes_emetteur, id_societe (banque de l'émetteur), montant_total, statut, valide_par, valide_le | EXF-145 | TransfertCompteACompte | L1 | nouveau |
| `tenue.virement_interne_ligne` | Lignes bénéficiaires d'un virement interne | id_virement_interne, id_compte_especes_beneficiaire, id_societe (banque du bénéficiaire), montant, frais | EXF-145 | TransfertCompteACompte | L1 | nouveau |
| `tenue.ordre_virement_bancaire` | Ordre de virement sortant vers une banque | numero, date_operation, id_compte_bancaire_etablissement, periode_debut, periode_fin, montant_total, statut, valide_par, valide_le | EXF-146, RGM-034 | — | L1 | nouveau |
| `tenue.ordre_virement_bancaire_ligne` | Mouvements réglés par l'ordre de virement | id_ordre_virement_bancaire, id_operation, id_compte_bancaire_client, montant | RGM-034 | — | L1 | nouveau |

### 5.8 `tenue` — événements sur valeurs et rapprochement

L'objet métier d'une opération née d'un événement sur valeur est la ligne du porteur (`tenue.evenement_valeur_detail`), selon le principe 2. La vue `tenue.v_evenement_valeur_egalite` compare, pour chaque événement, les montants de l'en-tête à la somme des lignes : c'est le contrôle d'égalité que l'application exige avant de valider (RGM-061, RGM-122).

Rapprochement (lot 6, EXF-222, EXF-223) : un relevé du dépositaire ou d'une banque est saisi ou importé avec ses lignes ; chaque ligne reçoit le compte et le titre BEKO reconnus, le chiffre de BEKO et l'écart. Un écart non expliqué devient un suspens (`tenue.rapprochement_suspens`, §5.7), qui désigne le relevé et, quand elle existe, la ligne : une position que BEKO tient et que le relevé n'annonce pas donne un suspens sans ligne. Les lignes d'un relevé rapproché sont figées. La vue `tenue.v_rapprochement_suspens_anciennete` donne l'ancienneté de chaque suspens. Atlantis n'a aucun rapprochement enregistré (`RaproPortefeuilleDcbr` et ses tables sont vides) : leurs colonnes ont servi à dessiner la ligne de relevé.

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `tenue.evenement_valeur` | En-tête d'un événement sur valeur : remboursement d'échéance, remboursement de bon, dividende, attribution gratuite, fractionnement. Une échéance n'est réglée que par un événement non annulé | numero, type_evenement, id_titre, id_echeance, id_seance, libelle, date_operation, date_jouissance, date_detachement, date_paiement, date_valeur, exercice, valeur_nominale, coupon_unitaire, dividende_unitaire, quantite_base, quantite_attribuee, coefficient, prix_attribution, mode_attribution, paiement_rompus_automatique, capital_attendu, interet_attendu, capital_recu, interet_recu, montant_attendu, montant_recu, commission_sdb, statut, valide_par, valide_le, motif_annulation, id_lot_import | EXF-180 à EXF-183, RGM-060 à RGM-063, RGM-121, RGM-122 | Ost, RemboursementEcheance, Dividendes, RemboursementBon, AttributionGratuite, Fractionnement | L3 | nouveau |
| `tenue.evenement_valeur_detail` | Détail par porteur ; la ligne validée désigne l'opération qui l'a comptabilisée | id_evenement_valeur, id_compte_titre, id_operation, quantite_avant, quantite_a_amortir, quantite_amortie, quantite_attribuee, quantite_apres, rompu, montant_rompu, rompu_paye, valeur_nominale, cmp_avant, cmp_apres, capital_attendu, capital, interet, montant_brut, total_frais, montant_net, sans_flux_financier, statut | EXF-180 à EXF-183, RGM-122, EXD-040 | CompteOst, RemboursementEcheanceCompte, DividendeCompte, RemboursementBonCompte, AttributionGratuiteCompte | L3 | nouveau |
| `tenue.releve_externe` | Relevé reçu du dépositaire (positions) ou d'une banque (soldes), saisi ou importé ; rapproché, il est figé | reference, source, id_societe, date_releve, id_seance, id_lot_import, libelle, statut, rapproche_par, rapproche_le | EXF-222, EXF-223, EXF-331 | — | L6 | nouveau |
| `tenue.releve_externe_ligne` | Lignes du relevé : position ou solde annoncé, compte et titre BEKO reconnus, chiffre de BEKO et écart | id_releve_externe, numero_ligne, reference_compte, titulaire, code_isin, symbole, libelle_titre, quantite, quantite_disponible, achats_en_attente, ventes_en_attente, montant, code_devise, id_compte_depositaire, id_compte_titre, id_compte_especes, id_titre, quantite_interne, montant_interne, ecart_quantite, ecart_montant, statut, observation | EXF-222, EXF-223 | — | L6 | nouveau |
| `tenue.rapprochement_suspens` | Écarts de rapprochement et leur résolution : relevés externes et écarts de reprise Atlantis | origine, id_releve_externe, id_releve_externe_ligne, id_compte_titre, id_compte_especes, id_titre, ecart_quantite, ecart_montant, id_operation_regularisation, reference_source, statut, resolu_par, resolu_le, commentaire | EXF-222, EXF-331 | — | L1 | nouveau |

### 5.9 `marche` — ordres, transactions, opérations particulières

Une opération validée désigne un seul objet métier de ce schéma (principe 2) : ligne de souscription, transaction, ligne de transfert ou ligne de transaction sur dossier. La table des transactions s'appelle `marche.transaction_titre` et non `marche.transaction`, parce que « transaction » est un mot réservé de SQL Server.

Dépôts à terme (lot 6, EXF-292) : `marche.placement_dat` est le placement, `marche.placement_dat_remboursement` chacun de ses remboursements. La seconde table ne figurait pas dans la liste validée : un placement se rembourse en plusieurs fois (intérêts périodiques, puis capital) et Atlantis a un formulaire « Remboursement DAT » distinct de la souscription. Le capital remboursé ne peut pas dépasser le montant placé ; la vue `marche.v_placement_dat_encours` donne le capital restant dû. Atlantis n'a aucun placement : la seule fiche de dépôt à terme est supprimée.

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `marche.ordre` | Ordre de bourse | numero, reference, id_seance, id_compte_titre, id_titre, sens, type_ordre, validite, date_validite, tout_ou_rien, quantite, quantite_min, quantite_executee, quantite_restante (calculée), cours_reference, cours_limite, taux_obligation, date_reception, heure_reception, canal_reception, statut, statut_marche, mode_transmission, transmis_par, transmis_le, reconduction_automatique, compte_non_conservateur, taux_courtage, frais_traitement_ordre, montant_estime, id_ordre_groupe, id_demande_client, reference_marche, force, force_par, observation | EXF-160, EXF-161, EXD-011, EXD-012, RGM-050 à RGM-053, DEC-09 | Ordre | L2 | nouveau |
| `marche.ordre_groupe` | Ordre groupé réparti sur plusieurs comptes | numero, id_seance, libelle, id_titre, sens, id_groupe_client, mode_gestion, profil_investissement, id_type_client, statut | EXF-160 | OrdreGroupe, OrdreGroupeDetail | L2 | nouveau |
| `marche.ordre_evenement` | Historique d'un ordre, en ajout seul : modification, transmission, exécution partielle, reconduction, expiration, annulation | id_ordre, type_evenement, statut_avant, statut_apres, detail, survenu_le, id_utilisateur | RGM-130, RGM-053 | Ordre | L2 | nouveau |
| `marche.execution` | Exécutions d'un ordre (un ordre, plusieurs exécutions) | id_ordre, date_execution, heure_execution, quantite, cours, reference_marche, contrepartie, id_lot_import_ligne, id_operation | RGM-054, EXF-162 | Transaction | L2 | nouveau |
| `marche.transaction_titre` | Achat ou vente dénoué sur le portefeuille : exécution d'un ordre, marché monétaire, gré à gré, titre privé, parts d'OPCVM. Les souscriptions du marché primaire, les transferts et les transactions sur dossier ont leur propre table | id_operation, id_execution, type_transaction, sens, id_titre, quantite, cours, cours_pourcentage, montant_brut, interets_courus, coupon_couru, taux_actuariel, cmp, cout_acquisition, date_jouissance, heure_transaction, reference_depositaire, date_execution_depositaire, taux_client, taux_sdb, prix_sdb, marge, id_societe_contrepartie, id_transaction_liee | EXF-178, EXF-173 à EXF-175, DEC-08, RGM-116, EXF-164 | Transaction | L2 | nouveau |
| `marche.souscription` | Souscription ouverte sur un titre du marché primaire | numero, id_titre, id_seance, date_operation, date_valeur, prix_unitaire, libelle, statut, commission_sdb, valide_par, valide_le | EXF-150, EXF-151, RGM-040 | Souscription | L2 | nouveau |
| `marche.souscription_ligne` | Souscription d'un compte (TCN, action, sans flux financier) | id_souscription, numero, id_compte_titre, id_operation, date_operation, date_valeur, quantite, prix, montant_brut, taux_precompte, interets_precomptes, interets_courus, taux_decote, decote, taux_surcote, surcote, taux_marge, marge, taux_decote_marche, decote_marche, total_frais, montant_net, montant_net_marche, sans_flux_financier, statut, valide_par, valide_le | EXF-152, RGM-041, RGM-042, RGM-109 à RGM-114 | SouscriptionCompte | L2 | nouveau |
| `marche.adjudication` | Adjudication de titres publics | id_titre, date_adjudication, type_titre, montant_annonce, statut, id_lot_import | EXF-153, DEC-04, CNF-013 | — | L2 | nouveau |
| `marche.adjudication_soumission` | Soumissions par compte et résultat servi | id_adjudication, id_compte_titre, montant_soumis, taux_ou_prix_soumis, quantite_servie, taux_ou_prix_servi, id_souscription_ligne | EXF-153, DEC-04 | — | L2 | nouveau |
| `marche.transfert_titre` | Transfert de titres entrant, sortant ou interne | numero, id_seance, date_operation, type_transfert, id_compte_source, id_compte_destination, id_societe_source, id_societe_destination, libelle, reference, statut, date_validation | EXF-170 | Transfert | L2 | nouveau |
| `marche.transfert_titre_ligne` | Lignes de titres transférés | id_transfert_titre, id_titre, id_operation, id_operation_destination, quantite, cours, frais_sdb, frais_depositaire, reference_depositaire | EXF-170 | TransfertTitre | L2 | nouveau |
| `marche.transaction_dossier` | Transaction sur dossier entre un cédant et un acquéreur | numero, id_seance, date_operation, date_autorisation, id_compte_cedant, id_compte_acquereur, statut, valide_par, valide_le | EXF-171, EXD-013, RGM-117 | TransactionDossier | L2 | nouveau |
| `marche.transaction_dossier_ligne` | Lignes de titres d'une transaction sur dossier | id_transaction_dossier, id_titre, quantite, prix_unitaire, cours, montant_negocie, montant_brut, montant_total_cedant, montant_total_acquereur, id_operation_cedant, id_operation_acquereur | EXD-013, RGM-117 | TransactionDossierTitre | L2 | nouveau |
| `marche.nantissement` | Nantissement de titres et sa mainlevée | numero_instruction, id_seance, date_operation, id_compte_titre, id_compte_nantissement, id_societe_beneficiaire, date_fin, motif, reference_depositaire, statut, date_mainlevee | EXF-176, RGM-057, RGM-024 | Nantissement | L2 | nouveau |
| `marche.nantissement_ligne` | Titres nantis | id_nantissement, id_titre, quantite, cours, valorisation, id_operation | EXF-176 | TitreNantissement | L2 | nouveau |
| `marche.succession` | Dossier de succession d'un compte : déclaration du décès, puis partage. Un seul dossier non annulé par compte ; les pièces légales sont des documents rattachés au dossier | numero, id_compte_titre, id_seance, date_deces, date_declaration, statut_partage, date_partage, observation, valide_par, valide_le | EXF-177, RGM-058, RGM-059 | — | L3 | nouveau |
| `marche.succession_ayant_droit` | Ayants droit et quote-part en pourcentage ; la somme d'un dossier ne dépasse pas 100 | id_succession, id_tiers, lien_parente, quote_part, id_compte_titre_destination, id_transfert_titre | EXF-177, RGM-058 | — | L3 | nouveau |
| `marche.placement_dat` | Placement d'un client en dépôt à terme auprès d'une banque | numero, id_seance, date_operation, date_valeur, id_compte_titre, id_titre, id_societe (banque), valeur_nominale, montant, taux_client, taux_banque, taux_ircm, duree, periodicite, date_debut, date_fin, reconduction_tacite, id_placement_reconduit, libelle, statut, valide_par, valide_le, annule_par, annule_le, motif_annulation, id_operation | EXF-292, EXF-175 | — | L6 | nouveau |
| `marche.placement_dat_remboursement` | Remboursements d'un placement : capital et intérêts versés, retenue IRCM ; le capital remboursé ne dépasse pas le montant placé | id_placement_dat, numero, id_seance, date_operation, date_valeur, date_echeance, capital_attendu, interets_attendus, capital_rembourse, interets_payes, taux_ircm, montant_ircm, libelle, statut, valide_par, valide_le, annule_par, annule_le, id_operation | EXF-292, EXF-175 | — | L6 | nouveau |

### 5.10 `compta` — facturation et comptabilité

Une opération validée produit une pièce (`compta.ecriture_entete`) selon le schéma de son type d'opération (RGM-075). La comptabilité peut aussi saisir une pièce manuelle, sans opération (décision de BEKO du 23 novembre 2026, Q-15) : elle naît en brouillon, est validée par un second utilisateur une fois équilibrée, et se corrige ensuite par contre-passation. La pièce s'écrit dans une période ouverte, à une date de cette période ; exportée, ses lignes sont figées. Trois vues de contrôle accompagnent ces tables : `compta.v_ecriture_equilibre` (débit, crédit et écart de chaque pièce), `compta.v_operation_sans_ecriture` (opérations validées dans BEKO dont le type exige une écriture et qui n'en ont pas) et `compta.v_type_operation_sans_schema` (types d'opération qui exigent une écriture et n'ont pas de schéma en vigueur portant un débit et un crédit). Les opérations reprises d'Atlantis n'ont pas d'écriture, Atlantis n'en ayant jamais produit : la deuxième vue ne les compte pas. Le plan comptable, les schémas et le logiciel comptable cible restent à fournir par BEKO (QO-05) ; l'essai de comptabilité d'Atlantis n'est pas repris (§7).

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `compta.compte_general` | Plan comptable | numero, abrege, libelle, id_compte_rattache, nature_compte, type_compte (total / détail), classe, actif | EXF-250, EXF-251, CNF-015 | ComptaPlanComptable, ComptaCompteGeneral | L5 | étendre |
| `compta.journal` | Journaux comptables | code, libelle, type_journal, id_compte_general_contrepartie | EXF-250 | ComptaJournal | L5 | nouveau |
| `compta.periode_comptable` | Exercices et périodes, avec état ouvert ou clos | exercice, periode, date_debut, date_fin, statut | EXF-250 | — | L5 | nouveau |
| `compta.schema_comptable` | Schéma comptable par type d'opération | code, libelle, id_type_operation, id_journal, date_debut, date_fin | EXF-250, EXF-251, RGM-075 | — | L5 | étendre |
| `compta.schema_comptable_ligne` | Lignes d'un schéma | id_schema, ordre, id_compte_general, id_compte_general_non_resident, sens, composante, libelle | EXF-250, CNF-002 | — | L5 | étendre |
| `compta.affectation_comptable` | Compte général affecté par axe : type de personne, type de titre, catégorie comptable de titre, société émettrice, à la place du compte du schéma sur les lignes de sa composante (Q-96) ; axe `BANQUE` : compte de trésorerie de la banque d'un chèque ou d'un virement (Q-41) | axe, valeur_axe, resident, composante, id_compte_general, date_debut, date_fin | EXF-251, CNF-002 | — | L5 | nouveau |
| `compta.ecriture_entete` | Pièce comptable, écrite dans une période ouverte. Née d'une opération, elle est validée d'office. Saisie à la main par la comptabilité (Q-15), elle passe par un brouillon, puis est validée par un second utilisateur. Validée, puis exportée | numero, origine, id_operation, id_journal, id_periode_comptable, date_ecriture, numero_piece, reference, libelle, statut, saisi_par, valide_par, valide_le, id_ecriture_contrepassee, id_export_ecriture | RGM-075, EXF-250, RGM-001 | — | L5 | étendre |
| `compta.ecriture_ligne` | Lignes débit / crédit ; figées une fois la pièce exportée | id_ecriture_entete, id_compte_general, id_tiers, debit, credit, libelle | RGM-075 | — | L5 | étendre |
| `compta.export_ecriture` | Lots d'écritures exportés vers le logiciel comptable | numero, libelle, date_debut, date_fin, id_type_operation, statut, valide_par, valide_le, annule_par, annule_le, id_document | EXF-250, QO-05 | — | L5 | nouveau |
| `compta.campagne_facturation` | Campagne de facturation : droits de garde, gestion sous mandat, commissions de succès, autres frais | numero, type_facturation, id_type_commission, mode_calcul, libelle, id_seance, date_facturation, periode_debut, periode_fin, total_ht, total_tva, total_ttc, statut, valide_par, valide_le, motif_annulation | EXF-190, EXF-191, EXF-371, ARB-07 | — | L3 | nouveau |
| `compta.facture` | Facture ou avoir par compte, numérotation continue ; un avoir désigne la facture qu'il corrige ; la facture désigne l'opération qui la règle | numero, type_piece (facture / avoir), id_campagne_facturation, id_client, id_compte_titre, date_facture, periode_debut, periode_fin, valorisation, montant_ht, montant_tva, montant_ttc, statut, exclue, id_facture_origine, motif (avoir : obligatoire), mode_reglement, id_operation_reglement | EXD-014, RGM-064, RGM-120, EXF-370 | — | L3 | étendre |
| `compta.facture_ligne` | Rubriques d'une facture. La rubrique est un type de commission du barème : droits de garde, ComVal, commission sur actifs, gestion sous mandat, commission de succès, tenue de compte | id_facture, id_type_commission, base, taux, duree_jours, montant_ht, taux_tva, montant_tva | EXD-014, RGM-120, QO-09 | — | L3 | nouveau |
| `compta.droit_garde_journalier` | Calcul quotidien des droits de garde par séance, compte et titre ; la ligne désigne la facture qui l'a reprise | id_seance, id_compte_titre, id_titre, quantite, cours, valorisation, taux_droit_garde, droit_garde, taux_comval, comval, taux_com_actif, com_actif, taux_gestion, gestion, tva, montant_total, id_facture, facture | EXF-190, RGM-016, RGM-120 | — | L3 | nouveau |
| `compta.exoneration_facturation` | Exonérations décidées au cas par cas pour un compte, un groupe, un titre ou un titre dans un compte, en plus des comptes du personnel et des titres non facturables portés par les fiches | type_cible, id_compte_titre, id_groupe_client, id_titre, id_type_commission, date_debut, date_fin, motif, statut, valide_par, valide_le | RGM-065 | FacturationCompteExclus, CompteTitreExclusFacturation | L3 | nouveau |

### 5.11 `conformite` — LAB-FT

Les tables suivent EXF-240 à EXF-242 et les formulaires « LAB FT » d'Atlantis (interdiction d'opérer, surveillance, paramètres). Atlantis ne contient que des alertes, jamais traitées : elles sont reprises au statut `NOUVELLE`. Une alerte désigne l'objet qui l'a déclenchée par `type_entite` et `id_entite` ; une alerte reprise dont l'objet est annulé dans Atlantis garde sa nature et le dit dans sa description. Le dossier d'une alerte (`conformite.alerte_traitement`) est en ajout seul. La spécification LAB-FT reste soumise à la validation du responsable conformité (DEC-14).

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `conformite.liste_sanction` | Listes de sanctions et de PPE, une ligne par version reçue | code, libelle, type_liste, source, date_version, actif | EXF-240, CNF-014 | — | L5 | nouveau |
| `conformite.liste_sanction_entree` | Personnes physiques ou morales inscrites sur une liste | id_liste_sanction, type_personne, nom_ou_raison_sociale, autres_noms, dates_naissance, lieu_naissance, type_piece, numero_piece, id_pays, profession, reference_externe, date_inscription, date_radiation, commentaire, details | EXF-240 | LabFtParametreEntite | L5 | nouveau |
| `conformite.element_risque` | Pays, fonctions et secteurs d'activité à risque, avec cause, datés | type_element (pays, fonction, secteur d'activité), id_pays, valeur, cause, date_debut, date_fin | EXF-240 | — | L5 | nouveau |
| `conformite.scenario_alerte` | Scénarios d'alerte : montant inhabituel, fractionnement, compte inactif réactivé, opération sensible | code, libelle, type_scenario, id_type_operation, montant_seuil, id_compte_titre, periode_jours, nombre_operations, parametres, date_debut, date_fin, actif | EXF-240 | LabFtParametreOperations, LabFtParametreOperationsLigne | L5 | nouveau |
| `conformite.filtrage` | Passage de filtrage d'un tiers contre les listes | id_tiers, date_filtrage, declencheur, resultat, fournisseur, reference_externe, effectue_par | EXF-240 | LabFtLexisNexisEntitySearch | L5 | nouveau |
| `conformite.filtrage_resultat` | Correspondances trouvées et décision | id_filtrage, id_liste_sanction_entree, score, decision, decide_par, decide_le, commentaire | EXF-240 | — | L5 | nouveau |
| `conformite.evaluation_risque` | Classification du risque client, datée | id_client, date_evaluation, niveau_risque, score, criteres, evalue_par, commentaire | EXF-240, EXD-001 | — | L5 | nouveau |
| `conformite.revue_kyc` | Revues périodiques du dossier KYC | id_client, date_revue, resultat, prochaine_revue, revu_par, commentaire | RGM-020, EXD-001 | — | L1 | nouveau |
| `conformite.alerte` | Alertes LAB-FT : corbeille avec affectation, analyse et décision | id_client, id_scenario_alerte, type_alerte, libelle, type_entite, id_entite, id_seance, date_alerte, description, statut, affecte_a, affecte_le, cloturee_le | EXF-242 | LabFtAlerteEntite | L5 | nouveau |
| `conformite.alerte_traitement` | Dossier d'analyse d'une alerte, en ajout seul | id_alerte, action, commentaire, decision, id_document, utilisateur, date_traitement | EXF-242 | — | L5 | nouveau |
| `conformite.declaration_soupcon` | Déclarations de soupçon | id_alerte, id_client, reference, date_declaration, autorite, motif, statut, declare_par, id_document | EXF-240, CNF-014 | — | L5 | nouveau |
| `conformite.client_surveillance` | Clients placés sous surveillance, une seule surveillance en cours par client | id_client, date_debut, date_fin, motif, decide_par | EXF-240 | LabFtClientSousSurveillance | L5 | nouveau |
| `conformite.interdiction_operation` | Interdictions d'opérer par client et type d'opération | id_client, id_type_operation, date_debut, date_fin, motif, decide_par | EXF-240 | LabFtInterdictionOperation, LabFtInterdictionOperationLigne | L5 | nouveau |
| `conformite.initie` | Initiés par titre | id_tiers, id_titre, fonction, date_debut, date_fin | EXF-240 | — | L5 | nouveau |

### 5.12 `valorisation` — simulateur et pricing

Le pricing n'existe pas dans Atlantis : ses quatre tables viennent du CDC seul (EXF-213, RGM-123 à RGM-128). Plusieurs courbes peuvent être calculées pour une date ; une seule est validée par date et par type. Il en va de même des prix : plusieurs calculs, un seul prix validé par titre et par séance, qui sert la hiérarchie des prix de valorisation (RGM-073). Les paramètres de courbe et les taux actuariels sont tenus à dix décimales (RGM-124).

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `valorisation.simulation` | Simulation de souscription, convertible en souscription | numero, type_simulation, id_titre, id_compte_titre, date_operation, date_valeur, parametres, resultats, statut, id_souscription_ligne | EXF-155, EXF-156, DEC-06, ARB-05 | SouscriptionSimulation | L1 | nouveau |
| `valorisation.courbe` | Courbe des taux à une date (paramètres Nelson-Siegel, Svensson en option) ; une seule courbe validée par date et par type | date_courbe, type_courbe, methode, beta0, beta1, beta2, tau, beta3, tau2, ecart_type_residus, converge, source, statut, calcule_par, valide_par, valide_le | EXF-213, RGM-127, RGM-128 | — | L5 | nouveau |
| `valorisation.courbe_point` | Points de la courbe : rendements observés et points du modèle | id_courbe, maturite, taux, id_titre, poids, taux_modele | EXF-213 | — | L5 | nouveau |
| `valorisation.prix_theorique` | Prix théoriques et indicateurs de risque par titre ; un seul prix validé par titre et par séance | id_titre, id_seance, id_courbe, source_prix, prix, prix_pied_coupon, coupon_couru, taux_actuariel, duration, sensibilite, convexite, spread, prix_marche, ecart_marche, statut, saisi_par, valide_par, valide_le | EXF-213, RGM-123 à RGM-126, RGM-073 | — | L5 | nouveau |
| `valorisation.spread_emetteur` | Écart de taux par émetteur, daté | id_emetteur, date_debut, date_fin, spread | EXF-213 | — | L5 | nouveau |

### 5.13 `gestion` — OPCVM et mandats

Deux objets distincts portent les fonds. La fiche d'instrument (`referentiel.titre_opcvm`, §5.3) existe pour tout fonds dont un client peut détenir des parts ; `gestion.opcvm` n'existe que pour un fonds dont la société calcule elle-même la valeur liquidative. Un ordre de souscription ou de rachat désigne donc la fiche d'instrument (`id_titre`) : il vaut pour un fonds simplement distribué comme pour un fonds géré. Le côté actif — calcul de la valeur liquidative, inventaire — est dans le modèle mais reste soumis à l'arbitrage ARB-02 ; ratios réglementaires, portefeuilles modèles et mesure de performance n'ont pas de table tant que cet arbitrage n'est pas rendu.

Mandat : Atlantis n'a pas d'objet « mandat », mais un mode de gestion du compte. BEKO a répondu le 19 novembre 2026 que la « Gestion Privée » d'Atlantis n'est pas la « Gestion sous mandat » du CDC (RGM-023) : elle veut trois modes (gestion privée, gestion libre, gestion sous mandat ; `QUESTIONS_OUVERTES_BEKO.md`, Q-27). La reprise ne crée donc aucun mandat (`migration/etl/39_gestion_ouverture.sql`) ; la table attend la liste des comptes sous mandat et leurs conventions. Le taux de gestion sous mandat reste au barème (décision D8).

Atlantis n'a aucun ordre de souscription ou de rachat, aucune valeur liquidative et aucun inventaire de fonds : ses cinq fonds sont des fiches d'instrument, déjà reprises au lot 1. Aucun n'est inscrit dans `gestion.opcvm`, rien n'indiquant que BEKO les gère.

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `gestion.opcvm` | Fonds géré par la société, dont elle calcule la valeur liquidative | code, libelle, type_fonds, numero_agrement, date_agrement, date_creation, id_societe_depositaire, code_devise, id_compte_titre, periodicite_vl, capital_depart, taux_frais_gestion, taux_commission_performance, statut, date_liquidation | EXF-200, EXF-202, ARB-02 | — | L6 | nouveau |
| `gestion.ordre_souscription_rachat` | Ordres de souscription et de rachat de parts d'un fonds, géré ou non par la société | numero, reference, id_seance, date_operation, date_valeur, id_compte_titre, id_titre, sens, type_valeur_saisie, valeur_saisie, nombre_parts, vl_appliquee, date_vl, montant_brut, taux_droits, montant_droits, total_frais, montant_total, apport_de_titres, libelle, observation, id_lot_import, force, force_par, statut, valide_par, valide_le, annule_par, annule_le, motif_annulation, id_operation | EXF-200, EXD-015, RGM-070 | — | L6 | nouveau |
| `gestion.calcul_vl` | Calcul de valeur liquidative d'un fonds géré ; un seul calcul validé par fonds et par séance | id_opcvm, id_seance, actif_brut, frais_provisionnes, actif_net, nombre_parts, valeur_liquidative, statut, calcule_par, valide_par, valide_le, commentaire | EXF-202 | — | L6 | nouveau |
| `gestion.calcul_vl_ligne` | Inventaire valorisé du calcul : titres, liquidités, autres éléments d'actif ; figé une fois le calcul validé | id_calcul_vl, nature, id_titre, libelle, quantite, cours, valorisation | EXF-202 | — | L6 | nouveau |
| `gestion.mandat` | Mandat de gestion d'un compte ; un seul mandat non résilié par compte | id_compte_titre, numero_convention, profil_investissement, date_debut, date_fin, id_gestionnaire, id_document, statut, motif_fin | EXF-136, EXF-202, RGM-023 | Compte | L6 | nouveau |

### 5.14 `reporting` — états et mailing

Un état de la bibliothèque (`reporting.etat`) se génère en édition (`reporting.edition`) : le fichier est déposé comme document, l'édition en garde les critères et l'empreinte, et elle ne se modifie plus. Rééditer un état à une date passée ajoute une édition ; l'égalité des empreintes prouve que la réédition est identique (CNF-004). Un modèle de courriel est celui d'un état envoyable, ou un message sans état joint (accès à l'extranet, anniversaire). Le domaine d'un état prend ses valeurs dans la liste `DOMAINE_ETAT` (les douze panneaux d'EXF-260).

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `reporting.etat` | Bibliothèque d'états par domaine | code, nom, domaine, description, modele, envoyable, reglementaire, ordre, actif | EXF-260 à EXF-263, EXF-360 | MailRapport | L4 | nouveau |
| `reporting.etat_parametre` | Paramètres d'un état | id_etat, nom, libelle, type_valeur, ordre | EXF-260 | MailRapportParametre | L4 | nouveau |
| `reporting.edition` | État généré et archivé, en ajout seul | id_etat, id_seance, date_arrete, parametres, empreinte, id_document, genere_par, genere_le | CNF-004, EXD-036, EXF-265 | — | L4 | nouveau |
| `reporting.mail_modele` | Modèle d'objet et de message : celui d'un état envoyable (un par état) ou un message sans état joint | code, libelle, id_etat, objet, message, actif | EXF-270, RGM-076 | MailRapport | L4 | nouveau |
| `reporting.mail` | Envoi programmé : public, privé ou diffusion | numero, id_seance, id_etat, objet, message, parametres, type_envoi, date_envoi, heure_envoi, statut, expediteur | EXF-270, EXD-017 | — | L4 | nouveau |
| `reporting.mail_destinataire` | Destinataire d'un envoi et son résultat, avec le nombre de tentatives | id_mail, id_compte_titre, email, email_copie, statut, tentatives, envoye_le, id_edition, erreur | EXD-017, RGM-077 | — | L4 | nouveau |

### 5.15 `securite` — utilisateurs, habilitations, audit

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `securite.utilisateur` | Utilisateurs internes | login, nom, prenom, email, telephone, adresse, fonction, empreinte_mot_de_passe, empreinte_mot_de_passe_operation, doit_changer_mot_de_passe, double_authentification, duree_verrouillage, compte_permanent, date_debut_validite, date_fin_validite, page_accueil, voir_comptes_sensibles, est_gestionnaire, est_commercial, actif | EXF-300, EXN-020, EXN-021 | Utilisateur | L0 | étendre |
| `securite.profil` | Profils | code, intitule, description, extranet | EXF-300, EXF-020 | Profil | L0 | nouveau |
| `securite.utilisateur_profil` | Profils d'un utilisateur, datés | id_utilisateur, id_profil, date_debut, date_fin | EXF-300, CNF-005 | UtilisateurProfil | L0 | nouveau |
| `securite.fonctionnalite` | Écrans et actions habilitables (arbre) | code, code_parent, libelle, module, ordre, extranet | EXF-300, QO-08 | Fonctionnalite | L0 | nouveau |
| `securite.profil_fonctionnalite` | Matrice des droits : profil × fonctionnalité | id_profil, id_fonctionnalite, autorise | EXF-300, QO-08, CNF-005 | ProfilFonctionnalite | L0 | nouveau |
| `securite.utilisateur_perimetre` | Périmètre de données d'un utilisateur : agence, segment, groupe | id_utilisateur, type_perimetre, id_perimetre | EXN-021 | — | L0 | nouveau |
| `securite.politique_mot_de_passe` | Politique de mot de passe | libelle, longueur_min, complexite, duree_vie, tentatives_avant_verrouillage, historique, actif | EXN-020 | SysStrategieMotDePasse, SysComplexiteMotDePasse | L0 | nouveau |
| `securite.historique_mot_de_passe` | Empreintes des mots de passe successifs : refus des n derniers, date du dernier changement (ajoutée le 25 novembre 2026, Q-21) | id_utilisateur, empreinte, cree_le | EXN-020 | — | L0 | nouveau |
| `securite.plage_adresse_autorisee` | Plages d'adresses IP autorisées | adresse_debut, adresse_fin, actif | EXN-020 | SysPlageAdresseAutorisee | L0 | nouveau |
| `securite.connexion` | Journal des connexions | id_utilisateur, date_connexion, adresse_ip, resultat, date_deconnexion | EXD-034, EXN-023 | — | L0 | nouveau |
| `securite.evenement_audit` | Journal d'audit inaltérable | survenu_le, id_utilisateur, action, entite, id_entite, id_seance, detail | EXD-034, EXN-009, EXN-023 | Trace, TypeOperation | L0 | étendre |
| `securite.historique_modification` | Valeurs avant et après par colonne modifiée | id_evenement_audit, table_cible, id_ligne, colonne, valeur_avant, valeur_apres | EXD-034, EXN-022 | hist.Personne, hist.PersonneContact, hist.PersonneInfosAutre, hist.PersonneInfosProfessionnelle, hist.PersonneInfosFinanciere, hist.Compte, hist.CompteOrigineFond, hist.CompteTypePlacement | L0 | étendre |
| `securite.politique_validation` | Niveaux de validation requis par type d'opération et seuil de montant | id_type_operation, montant_seuil, nombre_niveaux, id_profil_requis, date_debut, date_fin | RGM-003, ARB-08, DEC-02 | — | L0 | nouveau |
| `securite.notification` | Notifications aux utilisateurs (cloche, fenêtres surgissantes, Q-18) | id_utilisateur, titre, message, type_entite, id_entite, nature (`A_TRAITER`, `INFORMATION`, `ALERTE`), criticite, code_alerte, lue, lue_le, traitee_le | EXF-113, EXF-300, EXF-310 | — | L0 | nouveau |
| `securite.execution_traitement` | Suivi des traitements de masse et de fin de journée | code_traitement, id_seance, debut, fin, statut, lignes_traitees, compte_rendu | EXF-300, RGM-016, EXN-002 | — | L0 | nouveau |

### 5.16 `echange` — imports et interfaces

`echange.message_sortant` (lot 6) est la file des messages et fichiers à émettre vers le dépositaire, les banques, la comptabilité, le portail et les SMS (EXI-011). Un message rejoué porte la même clé d'idempotence et n'est émis qu'une fois (EXI-012, EXT-036).

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `echange.format_fichier` | Formats de fichiers paramétrables par type d'import ou d'export | code, type_flux, sens, description, version, modele | EXI-001, EXI-011, QO-02 | — | L1 | nouveau |
| `echange.flux_referentiel` | Référentiel des flux FLX (interlocuteur, sens, priorité) | code, libelle, interlocuteur, sens, frequence, priorite, ref_cahier, id_format_fichier, obligatoire, actif | EXI-050, QO-02 | — | L1 | nouveau |
| `echange.lot_import` | Fichier importé : compte rendu et clé anti-doublon | reference, id_format_fichier, id_seance, nom_fichier, empreinte, lignes_acceptees, lignes_rejetees, statut, importe_par, valide_par, valide_le | EXI-012, EXF-144, EXF-162, EXF-375 | MouvementImporte, CourImporte | L1 | nouveau |
| `echange.lot_import_ligne` | Ligne brute, son état et l'objet créé | id_lot_import, numero_ligne, contenu, statut, motif_rejet, type_entite, id_entite | EXI-012, EXI-001 | MouvementImporteDetail | L1 | nouveau |
| `echange.message_sortant` | Messages et fichiers sortants à émettre (dépositaire, banques, comptabilité, extranet, SMS), émis une seule fois | reference, type_flux, canal, id_format_fichier, destinataire, id_societe, id_seance, contenu, id_document, empreinte, cle_idempotence, type_entite, id_entite, statut, tentatives, prochaine_tentative_le, emis_le, acquitte_le, reference_externe, erreur | EXI-011, EXT-036 | — | L6 | nouveau |

### 5.17 `extranet` — portail client

Règle RGM-078 : aucune opération saisie en ligne n'est exécutée sans validation du back office. Le portail ne fait que déposer une demande (`extranet.demande_client`) ; le schéma refuse qu'elle soit intégrée ou rejetée sans utilisateur du back office, et qu'elle soit intégrée sans désigner l'objet créé. Un ordre de bourse né d'une demande la désigne (`marche.ordre.id_demande_client`), et une demande ne donne qu'un ordre. Le schéma ne peut pas, à lui seul, empêcher l'application de créer l'ordre avant d'avoir intégré la demande : la vue `extranet.v_ordre_sans_validation` liste ces ordres et doit rester vide. Une demande rejouée après une coupure porte la même clé d'idempotence et n'est reçue qu'une fois (EXT-036).

Un accès actif a obligatoirement la double authentification (EXN-020) et a été ouvert par un utilisateur du back office (EXF-283) ; il ne reçoit qu'un profil extranet. Le secret de la double authentification et les sessions ne sont pas dans ce modèle : ils relèvent du composant d'authentification. Les connexions au portail se journalisent dans `securite.evenement_audit`.

Trois tables ne figuraient pas dans la liste validée : `extranet.faq` et `extranet.lexique` (foire aux questions et lexique administrés depuis le back office, EXF-283 ; Atlantis a les tables `FoireAuxQuestion` et `Lexique`, vides) et `extranet.message` (messagerie sécurisée, EXF-281). Atlantis n'a aucune donnée de portail : ni accès, ni ordre en ligne, ni alerte, ni profil extranet.

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `extranet.compte_acces` | Accès d'un client au portail, ouvert depuis le back office, avec double authentification | id_client, id_tiers, login, email, telephone, empreinte_mot_de_passe, doit_changer_mot_de_passe, double_authentification, mode_double_authentification, echecs_consecutifs, verrouille_jusqu_a, langue, statut, ouvert_par, ouvert_le, ferme_le, motif_fermeture, derniere_connexion | EXF-280, EXF-281, EXF-283, EXN-020 | — | L6 | nouveau |
| `extranet.acces_compte` | Comptes titres visibles par un accès et profil extranet | id_compte_acces, id_compte_titre, id_profil, actif | EXF-281 | — | L6 | nouveau |
| `extranet.demande_client` | Ordres et demandes saisis en ligne, intégrés ou rejetés par le back office | numero, id_compte_acces, id_compte_titre, type_demande, contenu, note_client, cle_idempotence, id_demande_initiale, statut, saisie_le, recue_le, traitee_par, traitee_le, motif_rejet, reponse, type_entite, id_entite | EXF-163, EXF-281, RGM-078, EXT-036 | — | L6 | nouveau |
| `extranet.abonnement_alerte` | Alertes choisies par le client et leurs seuils | id_compte_acces, id_compte_titre, type_alerte, id_titre, valeur_min, valeur_max, taux_min, taux_max, canal, actif | EXF-281 | — | L6 | nouveau |
| `extranet.faq` | Foire aux questions du portail, en français et en anglais | question, reponse, langue, ordre, actif | EXF-283, EXF-281, EXF-282 | — | L6 | nouveau |
| `extranet.lexique` | Lexique du portail | code, expression, definition, langue, actif | EXF-283, EXF-281 | — | L6 | nouveau |
| `extranet.message` | Messagerie sécurisée entre le client et le back office ; un message envoyé ne se modifie pas | id_compte_acces, sens, objet, contenu, id_message_parent, id_utilisateur, id_document, envoye_le, lu_le | EXF-281 | — | L6 | nouveau |

### 5.18 `staging` — zone de chargement de la migration

| Table | Rôle | Colonnes principales | CDC | Source Atlantis | Lot | v1 |
|---|---|---|---|---|---|---|
| `staging.meta_chargement` | Suivi des chargements | table_source, charge_le, nb_lignes | EXF-331 | — | L0 | garder |
| `staging.client` | Copie brute des clients | id_atlantis, payload | EXF-331 | — | L0 | garder |
| `staging.compte` | Copie brute des comptes | id_atlantis, payload | EXF-331 | — | L0 | garder |
| `staging.titre` | Copie brute des titres | id_atlantis, payload | EXF-331 | — | L0 | garder |
| `staging.mouvement` | Copie brute des mouvements | id_atlantis, payload | EXF-331 | — | L0 | garder |

La zone `staging` sera complétée par table source au moment d'écrire les scripts de reprise ; elle ne fait pas partie du modèle métier.

### 5.19 Tables de la version 1 remplacées

| Table v1 | Remplacée par | Motif |
|---|---|---|
| `referentiel.alerte_liste` | `conformite.filtrage` et `conformite.filtrage_resultat` | Le filtrage contre les listes a besoin d'un passage daté et d'une décision par correspondance |
| `reporting.alerte` | `conformite.alerte` (LAB-FT) et `securite.notification` (alertes opérationnelles) | Deux usages différents : la corbeille LAB-FT a un cycle de traitement (EXF-242) |

## 6. Couverture des objets de données du CDC (EXD-030)

| Objet du CDC | Tables BEKO |
|---|---|
| Client (physique / morale) | `referentiel.tiers`, `referentiel.client`, `referentiel.client_personne_physique`, `referentiel.client_personne_morale` |
| Cotitulaire | `referentiel.intervenant` |
| Mandataire | `referentiel.intervenant` |
| Bénéficiaire effectif | `referentiel.intervenant` |
| Groupe client | `referentiel.groupe_client` |
| Apporteur d'affaires | `referentiel.apporteur_affaires` |
| Société | `referentiel.societe`, `referentiel.societe_role` |
| Agence | `referentiel.agence` |
| Personnel SDB | `referentiel.personnel` |
| Compte titres | `tenue.compte_titre` |
| Position titre | `tenue.position`, `tenue.snapshot_position` |
| Mouvement titre | `tenue.mouvement_titre` |
| Compte espèces | `tenue.compte_especes`, `tenue.solde_especes` |
| Mouvement espèces | `tenue.mouvement_especes`, `tenue.operation_reglement` |
| Compte bancaire client | `tenue.compte_bancaire_client` |
| Barème tarifaire (compte, groupe, standard) | `referentiel.bareme_frais`, `referentiel.type_commission` |
| Émetteur | `referentiel.emetteur` |
| Instrument obligation | `referentiel.titre`, `referentiel.titre_obligataire` |
| Instrument action | `referentiel.titre`, `referentiel.titre_emission` |
| Instrument bon | `referentiel.titre`, `referentiel.titre_bon` |
| Instrument OPCVM | `referentiel.titre`, `referentiel.titre_opcvm` |
| Instrument droit | `referentiel.titre` |
| Instrument DAT | `referentiel.titre`, `referentiel.titre_dat` |
| Échéancier | `referentiel.titre_tableau_amortissement`, `referentiel.titre_echeancier` |
| Cours (par séance) | `referentiel.cours_titre` |
| Valeur liquidative | `referentiel.valeur_liquidative` |
| Cours de change | `referentiel.cours_change` |
| Marché boursier | `referentiel.marche` |
| Calendrier de jours ouvrés | `referentiel.calendrier`, `referentiel.jour_ferie` |
| Ordre de bourse | `marche.ordre`, `marche.ordre_groupe`, `marche.ordre_evenement` |
| Exécution / Allocation | `marche.execution` |
| Transaction (achat, vente, souscription) | `marche.transaction_titre`, `tenue.operation`, `tenue.operation_frais` |
| Souscription primaire | `marche.souscription`, `marche.souscription_ligne` |
| Adjudication | `marche.adjudication`, `marche.adjudication_soumission` |
| Transfert de titres | `marche.transfert_titre`, `marche.transfert_titre_ligne` |
| Transaction sur dossier | `marche.transaction_dossier`, `marche.transaction_dossier_ligne` |
| Gré à gré | `marche.transaction_titre` |
| Titre privé | `marche.transaction_titre`, `referentiel.titre` |
| Nantissement | `marche.nantissement`, `marche.nantissement_ligne`, `tenue.blocage_quantite` |
| Succession | `marche.succession`, `marche.succession_ayant_droit` |
| Virement interne | `tenue.virement_interne`, `tenue.virement_interne_ligne` |
| Ordre de virement bancaire | `tenue.ordre_virement_bancaire`, `tenue.ordre_virement_bancaire_ligne` |
| Événement sur valeur | `tenue.evenement_valeur` |
| Détail par porteur | `tenue.evenement_valeur_detail` |
| Facturation | `compta.campagne_facturation`, `compta.facture`, `compta.facture_ligne`, `compta.droit_garde_journalier` |
| Paramètres de courbe (Nelson-Siegel) | `valorisation.courbe`, `valorisation.courbe_point` |
| Prix théoriques | `valorisation.prix_theorique` |
| Simulation | `valorisation.simulation` |
| Séance | `tenue.seance`, `tenue.seance_controle`, `tenue.seance_resume`, `tenue.seance_resume_ligne` |
| Utilisateur / Profil / Habilitation | `securite.utilisateur`, `securite.profil`, `securite.utilisateur_profil`, `securite.fonctionnalite`, `securite.profil_fonctionnalite` |
| Journal d'audit | `securite.evenement_audit`, `securite.historique_modification`, `securite.connexion` |
| Document (GED polymorphe) | `referentiel.document`, `referentiel.type_document` |
| Paramètres et référentiels (datés) | `referentiel.parametre`, `referentiel.liste_domaine`, `referentiel.liste_valeur`, `referentiel.type_operation`, `referentiel.taux_fiscal` |

## 7. Tables Atlantis non reprises ou à décider

Toute table Atlantis non vide a une destination au §5 ou une ligne ci-dessous. Depuis la décision D5 du 13 novembre 2026, plus aucune table n'est « À décider » : les historiques des fiches clients et comptes sont repris (§5, `securite.historique_modification`), le reste ne l'est pas. Les nombres de lignes sont ceux de la sauvegarde du 23 novembre 2026 (`migration/run-inventory.sh`).

| Table Atlantis | Lignes | Décision | Motif |
|---|---|---|---|
| MailLog | 118387 | Non repris | Journal technique d'envoi de mails |
| MailParametre | 25 | Non repris | Réglages du serveur Atlantis : SMTP, chemins de fichiers, comptes de service et leurs mots de passe. La messagerie de BEKO se configure au déploiement ; aucun secret n'est repris |
| DocumentDepose | 40 | Non repris | Liste de documents déposés sur 17 comptes, qui désigne les documents d'une table Atlantis vide (`DocumentClient`) : on ne sait plus de quel document il s'agit. Aucun fichier n'y est attaché |
| Pays | 248 | Non repris | Ancienne liste de pays, qu'aucune fiche n'utilise : personnes, contacts et société pointent sur `par.Pays`, qui est reprise |
| Ville | 7 | Non repris | Ancienne liste de villes, qu'aucune fiche n'utilise : les contacts pointent sur `par.Ville`, qui est reprise |
| TypeTransaction | 8 | Non repris | Sens d'un mouvement titres (crédit, débit, système) : porté par `tenue.mouvement_titre.sens`. Ce n'est pas une liste de types d'opération |
| Origine | 28 | Non repris | Module Atlantis à l'origine d'une ligne (souscription, ordre, remboursement…) : se déduit du type d'opération Beko et de `legacy_table_atlantis`. Ce n'est pas une liste de types d'opération |
| ProfilFonctionnaliteHisto | 209040 | Non repris | Historique technique des droits ; la matrice courante est reprise comme référence |
| sgi.BrvmCour | 179507 | Non repris | Décision D5. Flux brut de cours BRVM (UEMOA), non rattaché aux titres ; les cours rattachés sont dans `Cour`, qui est reprise |
| PortefeuilleTemp | 11274 | Non repris | Table de travail ; les photographies validées sont dans `Portefeuille` |
| SysMailBox | 5314 | Non repris | File technique d'envoi |
| UtilisateurSession | 4516 | Non repris | Sessions passées ; le journal des connexions repart de zéro |
| SysLogDDG | 1544 | Non repris | Journal technique du calcul des droits de garde |
| myTable | 900 | Non repris | Table de test |
| SysLog | 461 | Non repris | Journal technique |
| TransactionAnterieur | 276 | Non repris | Décision D5. Lien de recalcul du coût moyen entre transactions. La reprise retrouve les quantités et le prix de revient sans cette table (`migration/etl/README.md`) |
| ExternalAppNotification | 232 | Non repris | File technique de notifications vers une application externe |
| Corbeille | 172 | Non repris | Corbeille de validation ; se déduit de `tenue.etape_validation` |
| WsBrvmCoursObligation | 51 | Non repris | Flux web BRVM (UEMOA) |
| WsBrvmCoursAction | 46 | Non repris | Flux web BRVM (UEMOA) |
| WsBrvmCoursIndice | 4 | Non repris | Flux web BRVM (UEMOA) |
| UtilisateurHisto | 25 | Non repris | Historique des fiches utilisateurs |
| UtilisateurProfilHisto | 25 | Non repris | Historique des profils par utilisateur |
| CarnetOrdre | 20 | Non repris | Photographie quotidienne du carnet ; se déduit de `marche.ordre` et `marche.ordre_evenement` |
| SysObjet | 19 | Non repris | Paramétrage interne d'Atlantis |
| UtilisateurParametrePassCode | 17 | Non repris | Secrets d'authentification ; chaque utilisateur se réenrôle |
| sysdiagrams | 12 | Non repris | Objet système SQL Server |
| SysOperation | 11 | Non repris | Paramétrage interne ; équivalent BEKO : `securite.politique_validation` |
| DroitsDeGardeTemp | 11 | Non repris | Table de travail |
| UtilisateurSysOperation | 5 | Non repris | Paramétrage interne lié à `SysOperation` |
| SysNotification | 5 | Non repris | Notifications transitoires |
| FormulaireProjet | 4 | Non repris | Paramétrage interne |
| SysPageApplication | 3 | Non repris | Paramétrage interne (pages d'accueil) |
| RepartitionClasseActifSGI | 3 | Non repris | Table de travail du tableau de bord |
| WorkflowCircuit | 2 | Non repris | Circuit d'étude ; remplacé par `securite.politique_validation` |
| FacturationPrevisionnelleCompte | 2 | Non repris | Facturation prévisionnelle, recalculable |
| Critere | 1 | Non repris | Paramétrage interne de génération de numéros |
| UtilisateurFonctionnalite | 1 | Non repris | Décision D5. Droit accordé à un utilisateur hors profil ; dans BEKO les droits passent uniquement par les profils |
| TableCode | 1 | Non repris | Paramétrage interne |
| hist.PersonnePhoto | 61 | Non repris | Décision D5. Photos et signatures antérieures : les 41 images qu'elle contient sont toutes identiques aux images actuelles, déjà reprises (vérifié par empreinte) |
| hist.Titre | 66 | Non repris | Décision D5. Historique des fiches titres, hors des fiches clients et comptes |
| hist.CompteCloture | 2 | Non repris | Décision D5. Deux lignes de 2018, antérieures à l'installation de BEKO, sans clôture correspondante dans `CompteCloture` |
| TransactionBrvm | 5 | Non repris | Fichiers de transactions d'un marché importés en août 2019, avant l'installation de BEKO (première fiche client : novembre 2022). Aucune ligne ne désigne un ordre ni un titre de BEKO |
| TransactionBrvmDetail | 80 | Non repris | Lignes de ces fichiers |
| TransactionDepend | 1 | Non repris | Fichier du dépositaire importé en novembre 2019 : même motif |
| TransactionDependDetail | 17 | Non repris | Lignes de ce fichier |
| RemboursementEcheanceImporte | 2 | Non repris | Deux fichiers d'import de remboursements d'échéance, annulés tous les deux. Les objets annulés ne sont pas repris |
| RemboursementEcheanceImporteDetail | 32 | Non repris | Lignes de ces deux fichiers |
| Facturation | 1 | Non repris | Seule campagne de facturation d'Atlantis : droits de garde de 2023, créée le 7 mai 2024 puis annulée, ses 51 mouvements espèces avec elle. Sa structure est reprise dans `compta.campagne_facturation` |
| FacturationCompte | 21 | Non repris | Lignes par compte de cette campagne annulée. Structure reprise dans `compta.facture` et `compta.facture_ligne` |
| Rapport | 3 | Non repris | Trois avis (avis d'opéré, avis de débit/crédit, avis de transfert) déjà présents dans `MailRapport`, repris dans `reporting.etat` |
| MailToSend | 3 | Non repris | Essai d'envoi de courriels des 7 et 13 mai 2024, jamais parti (EXF-271 : le module n'a pas été déployé). Les reprendre laisserait des envois en attente dans la boîte d'envoi. Structure reprise dans `reporting.mail` |
| MailBox | 30 | Non repris | Destinataires de ces trois envois, aucun courriel envoyé. Structure reprise dans `reporting.mail_destinataire` |
| ComptaSchemaComptable | 3 | Non repris | Essai de comptabilité : trois lignes de schéma qui désignent un journal absent d'Atlantis ; le schéma de l'apport est équilibré, la troisième ligne, « cash withdrawal », est seule et rattachée à l'achat de titres. Repris, il produirait des écritures fausses. Les schémas sont à fournir par BEKO (QO-05). Structure reprise dans `compta.schema_comptable` et `compta.schema_comptable_ligne` |
| ComptaEcriture | 8 | Non repris | Essai du 4 juillet 2024 : quatre pièces pour quatre des sept apports du 25 juin 2024, sur 148 apports. Deux de ces apports ont été annulés le 8 août 2024 sans contre-passation. Structure reprise dans `compta.ecriture_entete` et `compta.ecriture_ligne` |
| ComptaEcritureExportee | 1 | Non repris | Lot d'export de ces huit lignes, « validé » sans valideur. Structure reprise dans `compta.export_ecriture` |
| TypePersonne | 2 | Non repris | Personne physique et personne morale, sans compte général affecté. Les deux valeurs sont fixes dans BEKO (`PP`, `PM`) ; l'axe existe dans `compta.affectation_comptable` |
| Action | 71 | Non repris | Une ligne par titre de type action, qui répète le libellé et l'indicateur de facturation de `Titre` : les deux sont identiques sur les 71 lignes. `Titre` est repris |
| TitreArchive | 20 | Non repris | Décision D5. Historique des archivages, désactivations et réintégrations de 10 titres. L'état actuel de chacun est repris dans `referentiel.titre.statut` (7 échus, 2 inactifs, 1 actif) |
| TypeReference | 24 | Non repris | Menu de l'écran « Références » d'Atlantis : 24 intitulés de liste. Les domaines de BEKO sont créés par la reprise (`migration/etl/10_listes.sql`) |
| WorkflowNote | 3 | Non repris | Trois décisions d'un circuit de validation (accepter, ajourner, rejeter) qu'aucune table Atlantis n'utilise |
| SecteurActivite | 7 | Non repris | Sept secteurs créés en 2016, identiques aux sept premiers de `par.SecteurActivite` (mêmes identifiants, mêmes libellés). `par.SecteurActivite`, que désignent les fiches, est repris |
| ProfilDinvestissementClasseAcfif | 7 | Non repris | Sept classes d'actif qui doublent la liste des types de titre. Les allocations cibles reprises désignent le type de titre lui-même |
| Compteur | 6 | Non repris | Compteurs internes d'Atlantis : nombre de mouvements, de transactions et d'ordres. Les références réelles des mouvements, transactions et transferts sont des horodatages. La numérotation de BEKO est à définir ; le dernier numéro d'ordre attribué est 00000004 |
| ElementGenere | 6 | Non repris | Préfixe et longueur des références générées par Atlantis (compte, ordre, transaction, mouvement, transfert, remise de chèque). Les références existantes sont reprises telles quelles ; ces formats ne s'imposent pas à BEKO |
| par.Continent | 5 | Non repris | Cinq continents ; aucun pays n'est rattaché à un continent |
| Gestionnaire | 1 | Non repris | Une fiche créée le 2 novembre 2023, qu'aucun compte ne désigne. Les gestionnaires des comptes sont des utilisateurs, repris dans `securite.utilisateur` |
| MouvementSgi | 1 | Non repris | Commission de la société sur le dividende validé (1 202 705 XAF), déjà portée par l'événement repris (`tenue.evenement_valeur.commission_sdb`). L'écriture de ce produit viendra du schéma comptable (QO-05) |
| OrdreDeVirement | 6 | Non repris | Six ordres « en attente », sans montant, sans compte et sans banque. Structure reprise dans `tenue.ordre_virement_bancaire` |
| TitreBloqueOrdre | 1 | Non repris | Une ligne, supprimée. Structure reprise dans `tenue.blocage_quantite` |
| DroitDeGarde | 7711 | Non repris | Calcul quotidien de l'année 2023, produit en une seule fois le 7 mai 2024 pour cette campagne annulée : aucune facture n'en est issue et 2 219 lignes portent sur des jours sans séance. Recalculable par BEKO ; structure reprise dans `compta.droit_garde_journalier` |
| ht.Ordre | 8 | Non repris | Décision D5. Historique de deux ordres : une ligne pour l'un, sept lignes identiques pour l'autre. Les étapes qu'Atlantis date sur l'ordre lui-même (validation, forçage, annulation, clôture) sont reprises dans `marche.ordre_evenement` |

Neuf tables Atlantis ont une destination au §5 et ne sont pas encore chargées. Elles attendent un élément de BEKO (détail dans `migration/etl/README.md`) :

- `ParametreCommission` (19 lignes), `ParametreCommissionGroupe` (29), `hist.ParametreCommissionGroupe` (15), `ParametreFrais` (8), destinés à `referentiel.bareme_frais` : ils ne sont pas repris, les sources d'Atlantis se contredisant. `referentiel.bareme_frais` et `referentiel.taux_fiscal` sont chargés depuis le 23 novembre 2026 avec la grille remise par BEKO (décision D8), à effet du jour d'ouverture.
- `Portefeuille` (10 983 lignes), destiné à `tenue.snapshot_position` et `tenue.snapshot_especes` : BEKO doit dire s'il veut rééditer les relevés des 433 jours couverts.
- `MouvementImporte` (3 lignes), `MouvementImporteDetail` (41), `CourImporte` (187), destinés à `echange.lot_import` et `echange.lot_import_ligne` : BEKO doit dire s'il veut garder la trace des fichiers importés dans Atlantis ; les mouvements et les cours qu'ils ont produits sont repris.
- `sgi.TableauAmortissement` (48 lignes), destiné à `referentiel.titre_echeancier` : le rôle de cette table, qui recoupe en partie `Echeance`, reste à établir.

Écrans Atlantis sans exigence dans le CDC : le module **Titrisation** (2 formulaires d'opération, plus les paramètres « type de créance » et « type d'intervenants »). Aucune table n'est proposée. À confirmer par BEKO (décision D6).

## 8. Ordre de construction

Le modèle est validé en entier au lot 0. Le DDL est ensuite écrit et appliqué par lot, dans l'ordre des dépendances :

| Lot | Tables créées | Condition de sortie |
|---|---|---|
| L0 — Socle | `securite.*`, référentiels société, géographie, listes, tarification, `tenue.seance` | Un utilisateur se connecte, une séance s'ouvre et se clôture, les référentiels sont repris d'Atlantis |
| L1 — Noyau | Tiers, clients, comptes, instruments, cours, opérations, mouvements, positions, suspens de reprise, imports, simulation | Clients, comptes, titres et cours repris ; positions et soldes repris égaux à ceux d'Atlantis (EXF-331), les écarts étant portés par des régularisations identifiées |
| L2 — Marché | `marche.*` sauf succession et DAT | Ordre saisi, exécuté par import, transaction dénouée avec ses sept natures de frais |
| L3 — Collectif | Événements sur valeurs, facturation, succession | Remboursement d'échéance sur trois porteurs avec contrôle d'égalité (ACC-020) |
| L4 — Restitution | `reporting.*`, résumé de séance | État régénéré à l'identique à une date passée (CNF-004) |
| L5 — Conformité et finance | `conformite.*`, `compta.*` (comptabilité), `valorisation.*` (pricing) | Aucune opération validée sans écriture (RGM-075) |
| L6 — Ouverture | `extranet.*`, `gestion.*`, relevés externes et rapprochement, messages sortants | Ordre extranet intégré après validation du back office (RGM-078) |

Le lot 6 compte 17 tables et non 13 : `marche.placement_dat_remboursement`, `extranet.faq`, `extranet.lexique` et `extranet.message` s'ajoutent à la liste validée (§5.9, §5.17). Sa condition de sortie est portée par le schéma — une demande n'est intégrée que par un utilisateur du back office, et la vue `extranet.v_ordre_sans_validation` doit rester vide — mais elle ne pourra être constatée qu'avec le portail lui-même : Atlantis n'a aucun ordre en ligne.

Point d'attention : RGM-075 (priorité P1) interdit de valider une opération sans son écriture comptable, alors que le module comptable est au lot 5. Les tables `compta.schema_comptable`, `compta.ecriture_entete` et `compta.ecriture_ligne` doivent donc exister dès le lot 1, même si les écrans comptables arrivent plus tard (décision D4, confirmée par BEKO le 14 novembre 2026). Le DDL des lots 0 et 1 les crée, avec les quatre tables dont elles dépendent (`compta.compte_general`, `compta.journal`, `compta.periode_comptable`, `compta.schema_comptable_ligne`) : sept tables classées L5 au §5.10 ont donc été créées avec le lot 1 ; le lot 5 les complète (statuts, période ouverte, export, vues de contrôle).

## 9. Décisions attendues de BEKO

| Réf. | Décision | Recommandation |
|---|---|---|
| D1 | Valider la liste des tables du §5 comme modèle du lot 0 | **Confirmé le 14 novembre 2026 : la liste des tables du §5 est le modèle de la base.** Le DDL des lots 0 à 6 la suit ; le lot 6 y ajoute quatre tables, à confirmer (§8). Une correction demandée plus tard par un référent métier reste possible tant que la base n'est pas en production |
| D2 | Accepter deux schémas supplémentaires, `conformite` et `echange` | **Confirmé le 14 novembre 2026 : les deux schémas sont acceptés.** `echange` porte les imports depuis le lot 1 ; `conformite` porte déjà la revue KYC (lot 1), ses treize autres tables viennent au lot 5 |
| D3 | Système de base de données : le CDC impose Oracle (DEC-01, EXT-034), le projet construit sur SQL Server | **Décidé le 13 novembre 2026 : SQL Server.** Écart assumé par rapport à DEC-01 et EXT-034, à faire acter dans le CDC |
| D4 | Écritures comptables dès le lot 1 (RGM-075) ou au lot 5 | **Confirmé le 14 novembre 2026 : dès le lot 1 pour les tables et la génération ; écrans au lot 5.** Les sept tables sont dans le DDL (`26_lot1_compta.sql`) |
| D5 | Sort des historiques `hist.*` et des tables « À décider » du §7 | **Décidé le 13 novembre 2026 : reprendre l'historique des fiches clients et comptes ; ne pas reprendre le reste.** Fait : 994 changements de valeur repris dans `securite.historique_modification` (`migration/etl/41_historique_fiches.sql`). Non repris : fiches titres, flux BRVM, `TransactionAnterieur`, droits hors profil, lignes annulées du grand livre |
| D6 | Module Titrisation d'Atlantis, absent du CDC | **Décidé le 13 novembre 2026 : hors périmètre.** |
| D7 | Modes de détention effectivement pratiqués (ARB-04) | **Tranché le 25 novembre 2026** par l'annexe technique : sept modes internes (NP, NA, PO, TPI, REG, PHY, HCO) dans `referentiel.mode_detention` ; le mode est porté par la position (`tenue.compte_titre.mode_detention`, `tenue.mouvement_titre.mode_detention`) avec rattachement au référentiel ; les codes dépositaire restent à compléter (DET-011, QO-06). Atlantis ne porte aucun mode : rien n'est repris |
| D8 | Assiettes des commissions et TVA dérogatoire (ARB-06, ARB-12) | Le modèle les stocke en table (`bareme_frais`, `taux_fiscal`, `formule_version`) ; les valeurs seront fournies par le personnel de BEKO, avec une documentation des frais à ajouter au dossier |

Les huit décisions sont prises. BEKO doit encore fournir : les assiettes de commission, la TVA dérogatoire et la documentation des frais (D8) ; la liste des modes de détention pratiqués (D7, ARB-04) ; son plan comptable et ses schémas (QO-05) ; les référentiels de conformité (DEC-14) ; l'arbitrage sur la gestion d'actifs (ARB-02) ; les relevés du dépositaire et des banques (EXF-331).

## 10. Limites

- **Niveau de détail.** Les colonnes listées sont les colonnes principales, pas un DDL. Types, longueurs, contraintes et index sont dans `migration/ddl/v2/`. Les domaines de valeurs des colonnes `statut` ne sont pas encore contraints, sauf séance, tableau d'amortissement, suspens, résumé de séance, envois par courriel et tables des lots 5 et 6.
- **Priorités.** La colonne Lot vient du chapitre 14 du CDC. Les priorités P1 / P2 par exigence ne sont pas reportées table par table.
- **Captures d'écran.** Les modules sans harvest ont été lus sur un échantillon de captures (séance, comptabilité, mailing, étude des demandes, barème, instruments), pas image par image.
- **Colonnes Atlantis.** La couverture est vérifiée au niveau des tables (218 sur 218) et des champs de formulaire (1 195 sur 1 195). La correspondance colonne par colonne est faite pour les 137 tables Atlantis lues par la reprise (2 172 colonnes : 1 336 reprises, 416 techniques, 420 non lues dont 197 portent des données ; voir `migration/etl/README.md`). Le 23 novembre 2026, BEKO a retenu nos recommandations sur ces colonnes (Q-32) : elles sont écartées, sauf les réponses du questionnaire de profil et les champs du virement de compte à compte, repris depuis. Sur la sauvegarde du 23 novembre : 138 tables, 2 194 colonnes, 1 355 reprises, 420 techniques, 419 non lues dont 194 portent des données. Elle n'est pas faite pour les 9 tables qui attendent un élément de BEKO ni pour les 72 tables non reprises (§7).
- **Classement des champs.** Les 1 195 champs sont classés par règles (formulaire, onglet, identifiant du champ), relues par groupe mais pas champ par champ. Le formulaire sans titre des Paramètres SDB (code, libellé, préfixe, suffixe, longueur) est rattaché à `referentiel.agence` par déduction : à confirmer.
- **Tables fondées sur le CDC seul.** 65 tables n'ont ni source Atlantis reprise ni champ harvest (validation, positions, rapprochement et relevés externes, adjudication, succession, factures, éditions archivées, envois par courriel, schémas et écritures comptables, pricing, une partie de LAB-FT et de la sécurité, fonds gérés et calcul de valeur liquidative, messages sortants, tables du portail client). Les tables de facturation suivent en plus la structure des tables Atlantis `Facturation`, `FacturationCompte` et `DroitDeGarde`, dont les données ne sont pas reprises (§7). Leur structure vient du texte du CDC et doit être relue en priorité par les référents métier.
- **Rapprochement.** Le rapprochement interne des soldes et des quantités est fait sur les 95 comptes (`RAPPROCHEMENT_ATLANTIS.md`) : la règle de reprise est établie, les reports annuels ne sont pas rejoués. Cinq groupes d'écarts (13 comptes) subsistent. Décision du 13 novembre 2026 : ils ne bloquent pas la reprise ; BEKO ouvre sur les chiffres affichés par Atlantis et chaque écart est porté par une régularisation de type `REGUL_REPRISE`, suivie dans `tenue.rapprochement_suspens`. Le contrôle contre les relevés du dépositaire et de la banque (EXF-331) ne sera pas fait à la reprise : BEKO a précisé le 23 novembre 2026 qu'elle ne peut pas fournir de relevé bancaire par client ; son personnel corrige les anomalies dans la nouvelle application (`QUESTIONS_OUVERTES_BEKO.md`, Q-02). Le coût moyen pondéré est rejoué et vérifié contre les reports annuels d'Atlantis (voir `migration/etl/README.md`) ; intérêts courus et frais par nature ne sont pas recalculés. La reprise est écrite et jouée (`migration/etl/`) : les soldes et positions recalculés depuis les mouvements de `Beko` sont égaux à ceux d'Atlantis (95 soldes sur 95, 140 couples compte-titre sur 140).
- **Reprise.** Ce que la reprise ne charge pas est listé dans `migration/etl/README.md` : barème et taux par compte (D8), photographies de portefeuille, lots d'import (§7). L'historique des fiches est repris avec les référentiels d'aujourd'hui : 41 valeurs anciennes désignent une ville ou un type de compte qui n'existe plus sous ce numéro et sont gardées telles quelles, entre crochets. Les quatre demandes d'ouverture en cours ont dans Atlantis un profil d'investissement et un historique d'état que le modèle rattache au compte, lequel n'existe pas encore : ces données n'ont pas de place aujourd'hui. Pour le lot 2, les objets annulés ne sont pas repris (8 souscriptions, 6 transferts, 33 lignes de souscription dont 3 en attente sous une souscription annulée), comme les lignes annulées du grand livre ; les tables d'ordres groupés, de nantissement et d'adjudication n'ont pas de données dans Atlantis. Pour le lot 3, seuls les événements sur valeurs ont des données à reprendre (46 événements, 287 lignes de porteur) ; les 10 remboursements d'échéance annulés ne sont pas repris ; la seule campagne de facturation d'Atlantis est annulée et son calcul quotidien n'est pas repris ; succession, attribution gratuite, fractionnement et exonérations n'ont pas de données dans Atlantis. Quatre dividendes en attente doublent un dividende déjà validé : BEKO doit dire s'ils sont à annuler avant l'ouverture. Pour le lot 4, sont repris 970 résumés de séance (829 validés, 141 générés et jamais validés) avec leurs 52 380 lignes, 19 états envoyables avec 44 paramètres et 20 modèles de courriel ; le domaine de chaque état dans la bibliothèque (EXF-260) n'existe pas dans Atlantis et a été proposé à la reprise, il est à relire par BEKO ; un résumé d'essai daté d'avant la première journée n'a pas de séance et n'est pas repris ; les trois envois d'essai de mai 2024 et leurs 30 destinataires ne sont pas repris, aucun courriel n'étant parti ; aucune édition archivée n'existe dans Atlantis, l'archive commence avec BEKO. Pour le lot 5, sont repris les 5 comptes du plan comptable d'Atlantis et 326 alertes LAB-FT, toutes au statut « nouvelle » : Atlantis ne porte ni affectation, ni analyse, ni décision. 34 de ces alertes désignent un objet annulé dans Atlantis, donc absent de BEKO ; elles sont gardées sans objet. L'essai de comptabilité du 4 juillet 2024 (3 lignes de schéma, 8 lignes d'écriture, 1 lot d'export) n'est pas repris. Aucun type d'opération n'a de schéma comptable : la condition de sortie du lot 5 (RGM-075) ne pourra être constatée que lorsque BEKO aura fourni son plan comptable et ses schémas (QO-05). Les opérations reprises n'ont pas d'écriture et le contrôle ne porte que sur les opérations validées dans BEKO. Listes de sanctions, filtrages, évaluations du risque, surveillances, interdictions d'opérer, initiés, courbes et prix théoriques n'ont aucune donnée dans Atlantis. Pour le lot 6, seuls les mandats sont repris : 13 mandats actifs, un par compte en « Gestion Privée », datés de l'ouverture du compte ; aucun n'a de numéro de convention, 3 n'ont pas de gestionnaire et 2 pas de profil d'investissement. Dix-huit autres comptes ont quitté ce mode en novembre 2023 : ils n'ont pas de mandat, le changement reste dans l'historique des fiches. Portail client, ordres en ligne, souscriptions et rachats de parts, valeurs liquidatives, placements en dépôt à terme, rapprochement avec le dépositaire et messages sortants n'ont aucune donnée dans Atlantis : ces tables sont créées vides. La relecture finale a reclassé en « non repris » treize tables Atlantis que le modèle déclarait reprises et qu'aucun script ne lisait (doublons, menus, compteurs et tables sans contenu utile ; motifs au §7).
- **Modules non documentés.** Le CDC indique que LAB-FT, comptabilité et administration reposent sur l'expression de besoin et demandent un atelier de cadrage (§20.2). Les tables `conformite.*` et `compta.*` sont donc les plus susceptibles de changer.

## 11. Fichiers générés

Commande : `node migration/mapping/build-coverage-matrix.mjs` (lit ce document, le harvest et le catalogue de la base Atlantis écrit par `migration/run-inventory.sh` ; échoue si une table ou un champ reste sans destination).

| Fichier | Contenu |
|---|---|
| `migration/output/mapping/COUVERTURE_TABLES_V2.csv` | Une ligne par table BEKO : CDC, sources Atlantis avec nombre de lignes, formulaires harvestés, PDF de captures, lot, statut v1 |
| `migration/output/mapping/COUVERTURE_CHAMPS_HARVEST.csv` | Une ligne par champ harvesté : table BEKO de destination et nature (stocké, calculé, affichage, filtre, technique, hors CDC) |
| `migration/output/mapping/COUVERTURE_TABLES_ATLANTIS.csv` | Une ligne par table Atlantis non vide : tables BEKO de destination ou décision de non-reprise |
| `migration/output/mapping/COUVERTURE_OBJETS_CDC.csv` | Une ligne par objet EXD-030 : tables BEKO |

DDL des lots 0 à 6, écrit à la main à partir du §5 (détail dans `migration/ddl/v2/README.md`) :

| Fichier | Contenu |
|---|---|
| `migration/ddl/v2/00_base.sql` à `90_donnees_techniques.sql` | Base `Beko` : 191 tables (51 du lot 0, 65 du lot 1 dont l'annexe technique du 25 novembre 2026, 15 du lot 2, 9 du lot 3, 8 du lot 4, 26 du lot 5 dont 7 tables comptables créées avec le lot 1, 17 du lot 6) et huit vues de contrôle, devise `XAF` et types d'opération `REGUL_REPRISE` et `REGUL_MANUELLE` |
| `migration/ddl/v2/apply.sh`, `drop.sh` | Création et suppression de la base `Beko` sur le SQL Server local |
| `migration/ddl/v2/check-ddl.mjs` | Contrôle que chaque table et chaque colonne du §5 est dans le DDL |
| `migration/etl/` | Reprise Atlantis → `Beko` et ses contrôles (`./etl/run.sh --rebuild`) ; détail, règles et points à revoir dans `migration/etl/README.md` |
| `migration/ddl/v2/test-contraintes.sql`, `test.sh` | 338 essais des règles portées par le schéma (séance unique, ajout seul, contre-passation, suspens, ordres, exécutions, transferts, événements sur valeurs, succession, factures, résumé de séance figé, éditions archivées, envois par courriel, période comptable ouverte, pièce exportée figée, dossier d'alerte, filtrage, courbe et prix validés, relevé rapproché figé, remboursement de dépôt à terme, message sortant rejoué, accès au portail, demande en ligne et RGM-078, ordre de souscription, valeur liquidative, mandat…) |
