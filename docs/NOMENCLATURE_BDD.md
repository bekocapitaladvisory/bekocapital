# Nomenclature base de données (physique)

**Statut:** Norme pour le DDL SQL Server et l’ETL cible.  
**Public:** DSI BEKO, back office, équipe build.  
**Modèle logique (anglais):** `docs/SYSTEM_DESIGN.md` — même entités, libellés anglais pour traçabilité cahier des charges et équipe internationale.

---

## 1. Règles

| Sujet                  | Convention                                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Langue                 | **Français** pour tous les schémas, tables et colonnes physiques.                                                          |
| Casse                  | `snake_case` en minuscules (SQL Server sans guillemets → stockage en majuscules, mapping côté ORM).                        |
| Clé primaire           | `id` (`BIGINT IDENTITY`).                                                                                                  |
| Code métier            | Colonne `code` séparée (`C001`, `OP-2026-001846`, …).                                                                      |
| Clés étrangères        | Préfixe `id_` + nom de la table référencée au singulier : `id_client`, `id_compte_titre`, `id_titre`.                      |
| Horodatage audit       | `cree_le`, `cree_par` ; `modifie_le`, `modifie_par` si la ligne est modifiable.                                            |
| Énumérations / statuts | Valeurs en **français majuscules** déjà définies dans le cahier des charges (`COMPTABILISEE`, `ACTIF`, `SOUSCRIPTION`, …). |
| Abréviations métier    | Autorisées si usuelles chez BEKO : `cmp` (coût moyen pondéré), `rib`, `isin`, `kyc`, `pep`, `vl` (valeur liquidative).     |
| API / UI               | DTO JSON peuvent rester en anglais ou bilingues ; la base reste la source en français.                                     |

Atlantis SGI utilise souvent du PascalCase (`Client`, `IdClient`). **On ne renomme pas Atlantis** ; l’ETL **projette** vers cette nomenclature cible.

---

## 2. Schémas SQL Server

| Schéma         | Rôle                                                                 | Ancien libellé doc (EN) |
| -------------- | -------------------------------------------------------------------- | ----------------------- |
| `referentiel`  | Juridictions, calendriers, titres, clients, barèmes, taxes, formules | `REF`                   |
| `tenue`        | Comptes, opérations, mouvements, positions, blocages                 | `BOOK`                  |
| `compta`       | Plan comptable, schémas d’écriture, journal, facturation             | `GL`                    |
| `marche`       | Ordres, adjudications                                                | `MKT`                   |
| `gestion`      | OPCVM, VL, mandats                                                   | `AM`                    |
| `valorisation` | Courbes, valorisations, simulations                                  | `PX`                    |
| `reporting`    | Rapports, snapshots réglementaires, réconciliation, LAB/FT           | `RPT`                   |
| `securite`     | Utilisateurs, rôles, audit, files d’intégration, batch               | `SEC`                   |
| `extranet`     | Base **en ligne** uniquement : copie réduite + `demande_client`      | `XNET`                  |

Un utilisateur SQL par schéma, droits limités au service (même principe que le design).

---

## 3. Tables principales (Phase 1)

| Modèle logique (EN)           | Table physique                   | Schéma        |
| ----------------------------- | -------------------------------- | ------------- |
| `client`                      | `client`                         | `referentiel` |
| `client_person`               | `client_personne_physique`       | `referentiel` |
| `client_company`              | `client_personne_morale`         | `referentiel` |
| `party`                       | `tiers`                          | `referentiel` |
| `identity_document`           | `piece_identite`                 | `referentiel` |
| `instrument`                  | `titre`                          | `referentiel` |
| `debt_terms`                  | `titre_obligataire`              | `referentiel` |
| `instrument_cashflow`         | `titre_echeancier`               | `referentiel` |
| `market_price`                | `cours_titre`                    | `referentiel` |
| `fee_grid`                    | `bareme_frais`                   | `referentiel` |
| `tax_rate`                    | `taux_fiscal`                    | `referentiel` |
| `formula` / `formula_version` | `formule` / `formule_version`    | `referentiel` |
| `securities_account`          | `compte_titre`                   | `tenue`       |
| `cash_account`                | `compte_especes`                 | `tenue`       |
| `operation`                   | `operation`                      | `tenue`       |
| `approval_step`               | `etape_validation`               | `tenue`       |
| `operation_event`             | `evenement_operation`            | `tenue`       |
| `security_movement`           | `mouvement_titre`                | `tenue`       |
| `cash_movement`               | `mouvement_especes`              | `tenue`       |
| `quantity_block`              | `blocage_quantite`               | `tenue`       |
| `position`                    | `position`                       | `tenue`       |
| `cash_balance`                | `solde_especes`                  | `tenue`       |
| `position_snapshot`           | `snapshot_position`              | `tenue`       |
| `cash_snapshot`               | `snapshot_especes`               | `tenue`       |
| `gl_account`                  | `compte_general`                 | `compta`      |
| `posting_scheme`              | `schema_comptable`               | `compta`      |
| `journal_entry`               | `ecriture_entete`                | `compta`      |
| `journal_line`                | `ecriture_ligne`                 | `compta`      |
| `invoice`                     | `facture`                        | `compta`      |
| `app_user`                    | `utilisateur`                    | `securite`    |
| `audit_event`                 | `evenement_audit`                | `securite`    |
| `data_change`                 | `historique_modification`        | `securite`    |
| `document`                    | `document`                       | `referentiel` |
| `alert`                       | `alerte`                         | `reporting`   |
| `screening_hit`               | `alerte_liste`                   | `referentiel` |
| (listes param UI)             | `liste_domaine` / `liste_valeur` | `referentiel` |
| (trace harvest)               | `meta_ecran`                     | `referentiel` |

Phase 2 : `ordre_marche`, `adjudication`, `soumission_adjudication`, `fonds`, `vl_execution`, `mandat`, `courbe`, `valorisation`, `demande_client`, `file_sortante`, etc. — DDL détaillé au fil des sprints ; même règles de langue.

---

## 4. Colonnes types (Phase 1)

### 4.1 `referentiel.client`

| Colonne                                                                | Notes                   |
| ---------------------------------------------------------------------- | ----------------------- |
| `code`                                                                 | `C001`                  |
| `nature`                                                               | `PP`, `PM` (ex. `kind`) |
| `segment`, `categorie`                                                 |                         |
| `statut`                                                               |                         |
| `id_conseiller`                                                        |                         |
| `residence_fiscale`, `niveau_risque`, `pep`, `statut_kyc`, `ouvert_le` |                         |

### 4.2 `tenue.compte_titre`

| Colonne                                                       | Notes                                                                                  |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `code`                                                        | `CT-0001-01`                                                                           |
| `id_client`                                                   | Null pour compte propre                                                                |
| `nature_proprietaire`                                         | `CLIENT`, `PROPRE` (ex. `owner_kind` → `CLIENT` / `PROPRE` ; valeur maison = `PROPRE`) |
| `type_compte`                                                 | `INDIVIDUEL`, `JOINT`, …                                                               |
| `mode_detention`                                              | `NOMINATIF_PUR`, …                                                                     |
| `code_devise`, `statut`, `ouvert_le`, `cloture_le`, `libelle` |                                                                                        |

### 4.3 `tenue.operation`

| Colonne                                                                                 | Notes                                      |
| --------------------------------------------------------------------------------------- | ------------------------------------------ |
| `code`                                                                                  |                                            |
| `type_operation`                                                                        | `SOUSCRIPTION`, `VENTE`, … (ex. `op_type`) |
| `statut`                                                                                | `SAISIE`, … `COMPTABILISEE`                |
| `id_compte_titre`, `id_compte_especes`, `id_titre`                                      |                                            |
| `date_operation`, `date_valeur`                                                         |                                            |
| `quantite`, `prix`, `montant_brut`, `interets_courus`, `frais_ht`, `tva`, `montant_net` |                                            |
| `code_devise`, `id_formule_version`, `canal`                                            |                                            |
| `id_demande_client`, `id_operation_contrepasse`, `cle_idempotence`                      |                                            |

### 4.4 `tenue.mouvement_titre` / `mouvement_especes`

| Mouvement titre                                              | Mouvement espèces                                  |
| ------------------------------------------------------------ | -------------------------------------------------- |
| `id_operation`, `id_compte_titre`, `id_titre`                | `id_operation`, `id_compte_especes`                |
| `sens` : `ENTREE`, `SORTIE` (ex. `IN`/`OUT`)                 | `sens`, `montant`, `date_valeur`                   |
| `quantite`, `prix_unitaire`, `date_valeur`, `type_operation` | `composante` : `PRINCIPAL`, `INTERETS`, `FRAIS`, … |

### 4.5 `compta.ecriture_ligne`

| Colonne                                   | Notes                               |
| ----------------------------------------- | ----------------------------------- |
| `id_ecriture_entete`, `id_compte_general` |                                     |
| `journal`                                 | `CLIENTELE`, `PROPRE`, `HORS_BILAN` |
| `debit`, `credit`, `libelle`              |                                     |

---

## 5. ETL depuis Atlantis (rappel)

| Atlantis                | Cible physique                                |
| ----------------------- | --------------------------------------------- |
| `Client.IdClient`       | `referentiel.client.id`                       |
| `Client.NumeroClient`   | `referentiel.client.code`                     |
| `Compte.IdCompte`       | `tenue.compte_titre.id`                       |
| `Compte.Numero`         | `tenue.compte_titre.code`                     |
| `Titre`                 | `referentiel.titre`                           |
| `Transaction`           | `tenue.operation`                             |
| `Mouvement`             | `tenue.mouvement_titre` / `mouvement_especes` |
| `TypeMouvement`         | `tenue.operation.type_operation`              |
| `ComptaSchemaComptable` | `compta.schema_comptable`                     |
| `ComptaCompteGeneral`   | `compta.compte_general`                       |

Détail colonne à colonne : `migration/etl/README.md` (règles de reprise) et `migration/output/mapping/REPRISE_COLONNES.csv` (une ligne par colonne Atlantis lue).

---

## 6. DDL

Les scripts Phase 1 (`migration/ddl/` ou équivalent) **n’utilisent que** cette nomenclature. Toute nouvelle table passe par une PR qui met à jour ce fichier.
