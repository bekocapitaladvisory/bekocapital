# Documentation index — BEKO platform

## Cahier des charges (functional truth)

| Artifact | Role |
|----------|------|
| **`Cahier_des_charges_Logiciel_SDB_Asset_Management_BEKO.pdf`** | Spécification métier et exigences (recette, lots, §5–10). **Référence prioritaire** pour le périmètre et la conformité. |
| **`PLAN_ARCHITECTURE_LIVRAISON.md`** | **Plan maître de construction applicative** (26 novembre 2026) : principes, stack `app/`, extranet, vagues A–H, jobs, tests, checklist schémas. À suivre pour toute livraison fonctionnelle après la base SQL. |
| **`TRACABILITE_CDC.md`** | Tableau de suivi exigence CDC → vague → module API → écran → statut. |
| **`SYSTEM_DESIGN.md`** | Conception d'ensemble (13 octobre 2026), **historique** : stack Oracle/Spring et base extranet séparée — remplacé pour l'exécution par `PLAN_ARCHITECTURE_LIVRAISON.md`. Utile pour les invariants métier et le contexte COSUMAF. |
| **`SECTIONS_5_6_EXPLIQUEES.md`** / **`SECTIONS_5_6_EXPLAINED.md`** | Explication en langage clair des sections 5 et 6 de la version précédente du cahier des charges (français / anglais), avec renvois à la maquette `prototype/`. |
| **`NOMENCLATURE_BDD.md`** | Règles de nommage de la base (français, `snake_case`, schémas). Sa liste de tables « Phase 1 » est remplacée par `MODELE_DONNEES_V2.md`. |
| **`MODELE_DONNEES_V2.md`** | **Modèle validé par BEKO le 14 novembre 2026 (décision D1)** : liste complète des tables BEKO (tous lots), fondée sur le CDC v1.0, le harvest, les captures et la base Atlantis. Matrices de couverture générées par `migration/mapping/build-coverage-matrix.mjs`. Le DDL des lots 0 à 6 (tous les lots) est dans `migration/ddl/v2/` (base `Beko`) ; le DDL v1 n'est pas modifié. |
| **`SECURITY.md`** | Risques et contrôles de sécurité (27 septembre 2026), écrits sur la version précédente du cahier des charges : à relire contre le CDC actuel. |
| **`QUESTIONS_OUVERTES_BEKO.md`** | **Questions à poser à BEKO** (14 novembre 2026, mis à jour les 19, 20 et 23 novembre 2026) : 39 questions issues de la reprise et de la construction de la base, chacune avec le constat chiffré, l'enjeu, une proposition de résolution et ce qui s'applique sans réponse. La mise à jour porte les réponses de BEKO aux questions urgentes, l'état de chaque question sur la sauvegarde du 19 novembre 2026 et quatre questions nouvelles. **Diffusion restreinte** : cite des numéros de compte et d'opération Atlantis, des soldes et des positions, pour vérification par BEKO ; aucun nom de client. À ne pas publier. |

## Migration depuis Atlantis

| Artifact | Role |
|----------|------|
| **`RAPPROCHEMENT_ATLANTIS.md`** | Rapprochement des soldes espèces et des quantités de titres sur les 95 comptes Atlantis : règle de reprise retenue, écarts constatés et régularisations de reprise (ouverture sur les chiffres d'Atlantis). Script : `migration/reconciliation.sql`. |
| **`migration/etl/README.md`** | Reprise Atlantis → base `Beko` : scripts, règles appliquées, contrôles de fin de reprise, points à faire revoir par BEKO, données non reprises. |
| **`migration/README.md`** | Dossier `migration/` : bases locales, commandes usuelles, marche à suivre à la réception d'une sauvegarde. Schéma : `migration/ddl/v2/README.md`. |

## Fichiers remis par BEKO (locaux, non versionnés)

| Fichier | Usage |
|---------|--------|
| **`BD_ATLANTIS_SGI_V2_BEKO_23-11-2026.bak`** | Sauvegarde Atlantis de référence, prise le 23 novembre 2026 à 14 h 20. Restaurée dans la base **`AtlantisBeko`** par `migration/restore.sh` ; c'est elle qui est chargée dans `Beko`. **Confidentiel** : le `.bak` est listé dans `.gitignore` et ne doit être ni publié ni poussé sur un dépôt distant. Les sauvegardes du 7 octobre et du 19 novembre 2026 ont été retirées le 23 novembre 2026 ; leurs comptes rendus restent dans `migration/output/`. |
| **`ELEMENTS DE REPONSES AUX QUESTIONS URGENTES BLOQUANTE-1.docx`** | Réponses de BEKO aux questions urgentes, version complétée le 20 novembre 2026 : grille de frais avec assiettes, périodicité et tranches de nantissement. Reportées dans `QUESTIONS_OUVERTES_BEKO.md` (Q-02 à Q-19, Q-27). |
| **`Annexe_Technique_Alertes_Flux_Modes_de_Detention_BEKO.pdf`** | Annexe technique (25 novembre 2026) : catalogue des 144 alertes paramétrables (§2), 39 flux de fichiers marché / dépositaire / banque (§3), sept modes de détention (§4). Exploitée par `migration/ddl/v2/27_lot1_annexe_technique.sql` et `migration/etl/46_annexe_technique_beko.sql` ; tranche Q-17, Q-24, Q-33 dans `QUESTIONS_OUVERTES_BEKO.md`. Texte extrait pour génération : `migration/output/annexe_technique_extract.txt` (à regénérer si le PDF change). **Confidentiel.** |
| **`PLAN COMPTABLE OHADA BEKO.xlsx`** | Plan de comptes de BEKO tel qu'il est tenu dans Sage 100 Comptabilité, remis le 25 novembre 2026 : 736 comptes (456 de détail, 280 de total), avec type, numéro, intitulé et nature. Analysé dans `QUESTIONS_OUVERTES_BEKO.md` (Q-14). Chargé dans la base par `migration/etl/45_plan_comptable_beko.sql`, avec les neuf journaux donnés par la comptabilité. |
| **`FICHE DE PROFIL PAR UTILISATEUR.xlsx`** | Profil attribué par BEKO à sept personnes (20 novembre 2026). Analysée dans `QUESTIONS_OUVERTES_BEKO.md` (Q-19, Q-20), sans les noms. Appliquée à la base par `migration/etl/44_utilisateurs_beko.sql`, qui cite donc ces noms et ces adresses : même restriction. **Données personnelles** (noms et adresses de messagerie du personnel) : ne pas diffuser. |

### Ménage du 23 novembre 2026

Retirés du dépôt, parce que remplacés : le DDL version 1 et sa base `BekoPhase1` ; les outils et fichiers de l'étape « Phase 1 » (registre de correspondance des champs, propositions P1, listes tirées des captures) ; les documents `docs/migration/` (inventaire d'octobre, correspondance en brouillon, marche à suivre Phase 1) ; la matrice `ECARTS_CDC.md` du 21 octobre. Ce qui les remplace : `MODELE_DONNEES_V2.md` et ses matrices de couverture, `migration/ddl/v2/`, `migration/etl/README.md`.

## Captures et preuves UI

Le dossier **`atlantis screenshots/`** regroupe PDF / images de navigation Atlantis ; elles complètent le **harvest JSON** (`migration/output/form-harvest/manual/`) pour le catalogue d’écrans et les trous de couverture. Pour les modules sans harvest (séance, comptabilité, mailing, reporting), elles sont la seule preuve des champs et colonnes Atlantis : voir `MODELE_DONNEES_V2.md` §2.
