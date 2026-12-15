# Plan d’architecture et de livraison — plateforme BEKO

**Statut :** document maître de construction à partir du 26 novembre 2026  
**Audience :** direction technique, métier, conformité, équipe de développement  
**Prérequis validés :** modèle `MODELE_DONNEES_V2.md` (décision D1), DDL lots 0–6 appliqué (`migration/ddl/v2/`, 191 tables), reprise Atlantis conforme, annexe technique du 25 novembre 2026 chargée (Q-17, Q-24, Q-33)  
**Références :** CDC v1.0 (`Cahier_des_charges_Logiciel_SDB_Asset_Management_BEKO.pdf`), `QUESTIONS_OUVERTES_BEKO.md`, maquette `prototype/`, application `app/`

Ce document remplace `SYSTEM_DESIGN.md` comme **fil conducteur de la livraison applicative**. L’ancien system design (Oracle, Spring, base extranet séparée) reste utile pour les idées métier, pas pour la stack ni pour le découpage des lots SQL.

---

## 1. Objectif : ne rien laisser de côté

| Source de vérité                                | Rôle dans la livraison                                                            |
| ----------------------------------------------- | --------------------------------------------------------------------------------- |
| **CDC §5–10**                                   | Périmètre fonctionnel, priorités P1/P2/P3, recette                                |
| **`MODELE_DONNEES_V2.md` §5**                   | Chaque table a un consommateur (API, job ou état)                                 |
| **`migration/output/mapping/COUVERTURE_*.csv`** | Aucun objet CDC sans table ; aucune table « orpheline »                           |
| **`prototype/`**                                | Catalogue d’écrans et parcours UX (intranet + extranet)                           |
| **`QUESTIONS_OUVERTES_BEKO.md`**                | Blocages, arbitrages, écarts CDC assumés (SQL Server, EXF-331, etc.)              |
| **`migration/ddl/v2/test.sh` (338 essais)**     | Invariants déjà garantis par le schéma — l’application ne doit pas les contourner |

**Règle d’or :** une fonctionnalité n’est « livrée » que si elle est **traçable** (exigence CDC ou table §5), **testée** (API + scénario métier), **habilitée** (`securite.fonctionnalite` + matrice EXF-022), **auditable** (`securite.evenement_audit` / `historique_modification`), et **compatible séance** (`tenue.seance` ouverte pour tout mouvement).

---

## 2. Principes d’architecture (invariants)

Ces principes sont alignés sur le CDC et sur les déclencheurs SQL déjà en place.

1. **Un seul rédacteur du grand livre client.** Seul le **service de tenue** (API Node) insère `tenue.mouvement_*`, `tenue.operation`, lignes comptables. L’extranet, les imports et les jobs passent par ce service — jamais d’`UPDATE` direct sur soldes ou positions.
2. **Quatre yeux.** L’utilisateur qui crée une opération sensible ne peut pas être celui qui valide le dernier niveau requis (`tenue.etape_validation`, règles ARB-08, ALR bloquantes).
3. **Statuts avant soldes.** Brouillon / en validation / validée / comptabilisée / contre-passée : aucun mouvement tant que l’opération n’est pas au bon statut (RGM-033 : pas de suppression de mouvement).
4. **Paramètres datés.** Barèmes, taux, schémas comptables, règles ALR, scénarios LAB-FT : lire la ligne **en vigueur à la date de l’opération ou de la séance**, pas le code en dur.
5. **Idempotence des flux.** Imports, exécutions marché, demandes extranet, messages sortants : clé d’idempotence obligatoire (EXI-012, EXT-036) — déjà dans le schéma.
6. **Séance unique ouverte** (RGM-010). Toute écriture métier est rattachée à `id_seance` ; fin de journée = clôture contrôlée + résumé (lot 4).
7. **Extranet en lecture contrôlée + demandes.** Le client **ne valide rien** ; `extranet.demande_client` est intégrée ou rejetée par le back office (RGM-078). La vue `extranet.v_ordre_sans_validation` doit rester vide.
8. **Décimaux pour l’argent.** Types décimaux côté API et Python ; pas de `number` JavaScript pour les montants transmis au client.
9. **Regénération des états** (CNF-004). Les éditions archivées portent critères + empreinte ; rééditer à une date passée doit donner le même fichier si les données n’ont pas changé.
10. **Sécurité.** Mots de passe Argon2id, politique en base, plages IP en production, 2FA obligatoire pour accès extranet actifs (EXN-020), journal des connexions.

---

## 3. Stack et découpage logiciel

### 3.1 Stack retenue (déjà amorcée dans `app/`)

| Couche                  | Technologie                                     | Responsabilité                                                                                   |
| ----------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| API intranet + extranet | Node 22, TypeScript, **Fastify**                | Authentification, habilitations, orchestration métier, **seul writer** des opérations            |
| UI back-office          | React, Vite, TypeScript                         | Écrans du §5.1–5.11, 5.13–5.15 (sauf extranet)                                                   |
| UI extranet             | React (projet séparé ou package `web-extranet`) | FON-12 : portefeuille, documents, demandes, messagerie — **domaine et cookies distincts**        |
| Calculs financiers      | Python, FastAPI (`app/simulation`)              | Pricing, accrued, BTA/OTA, courbe, VL — **aucune écriture SQL**                                  |
| Données                 | SQL Server, base `Beko`                         | Schéma lots 0–6, 12 schémas SQL                                                                  |
| Fichiers                | Disque ou stockage objet (pays)                 | PDF, pièces KYC ; métadonnées dans `referentiel.document`                                        |
| Jobs / batch            | À ajouter : worker Node ou SQL Agent + scripts  | Fin de journée, imports planifiés, envoi `echange.message_sortant`, facturation, droits de garde |

**Écart CDC assumé :** Oracle (DEC-01) → SQL Server (décision D3). Pas de deuxième base « extranet » : le modèle v2 concentre tout dans `Beko` ; l’isolation extranet est **applicative** (comptes `extranet.compte_acces`, périmètre `extranet.acces_compte`, API et habilitations).

### 3.2 Structure du monorepo (cible)

```
app/
  api/                    # Fastify : routes par domaine métier
    src/
      noyau/              # séance, séquences, erreurs, transactions SQL
      securite/           # (existant) sessions, politique
      administration/     # (existant) utilisateurs
      referentiel/        # listes, titres, paramètres
      tiers/              # clients, KYC, documents
      tenue/              # comptes, opérations, mouvements, validation
      marche/             # ordres, exécutions, souscriptions…
      echange/            # imports, parseurs par FLX
      compta/             # écritures, export Sage
      conformite/         # alertes, dossiers, filtrage
      reporting/          # états, éditions, mails
      extranet/           # login client, demandes, portefeuille lecture
      gestion/            # mandats, OPCVM, VL
      jobs/               # déclencheurs fin de journée (appels internes)
  web/                    # intranet
  extranet/             # (à créer) SPA client — ou sous-package web/
  simulation/           # Python
  packages/             # (optionnel) types partagés, i18n, formatage XAF
prototype/              # référence UX uniquement
```

### 3.3 Couches API internes

Chaque route HTTP :

1. Authentifie (cookie session intranet **ou** session extranet).
2. Vérifie `securite.profil_fonctionnalite` (intranet) ou périmètre compte (extranet).
3. Ouvre une **transaction** SQL.
4. Appelle un **service métier** (ex. `ValiderOperation`, `IntegrerDemandeClient`).
5. Écrit l’audit.
6. Commit ou rollback.

Les parseurs d’import (`echange.lot_import`) produisent des **propositions** ; la validation humaine ou les règles ALR décident avant insertion dans `tenue.*`.

---

## 4. Extranet client (FON-12) — ne pas traiter en option

L’extranet est le **lot applicatif 6** ; le schéma `extranet.*` est déjà créé (7 tables + FAQ, lexique, message).

### 4.1 Périmètre minimum viable (MVP extranet)

| Fonction                                  | Tables / règles                                  | Côté back-office couplé                               |
| ----------------------------------------- | ------------------------------------------------ | ----------------------------------------------------- |
| Ouverture / fermeture d’accès             | `extranet.compte_acces`, ouvert_par, 2FA         | Écran admin client (EXF-283)                          |
| Lien accès ↔ comptes titres               | `extranet.acces_compte`, profil extranet         | Même fiche client                                     |
| Connexion + 2FA + verrouillage            | politique mot de passe, audit                    | —                                                     |
| Tableau de bord / positions / soldes      | lecture `tenue.position`, `solde_especes`, cours | Filtrage strict par `id_compte_titre` autorisé        |
| Historique mouvements                     | `mouvement_*` + opérations                       | Export PDF = édition lot 4                            |
| Bibliothèque documents                    | `referentiel.document` + éditions                | Génération reporting                                  |
| Saisie de demande (ordre, virement, etc.) | `extranet.demande_client`, idempotence           | **File d’intégration** middle office                  |
| Intégration / rejet                       | `traitee_par`, `type_entite`, `id_entité`        | Crée `marche.ordre` ou opération **après** validation |
| Messagerie                                | `extranet.message`                               | Boîte back-office                                     |
| FAQ / lexique                             | `extranet.faq`, `lexique`                        | CMS interne                                           |
| Alertes client                            | `extranet.abonnement_alerte`                     | Moteur alertes + SMS/email via `message_sortant`      |
| Simulateur simplifié                      | appel `simulation` en lecture                    | Pas de persistance côté client                        |

### 4.2 Garde-fous obligatoires (recette)

- Test automatisé : toute demande `INTEGREE` a `traitee_par` non null et un objet créé référencé.
- Contrôle continu : `SELECT * FROM extranet.v_ordre_sans_validation` = 0 lignes.
- Aucune route extranet n’appelle les services d’écriture `tenue` sans passer par **IntegrerDemande** avec utilisateur interne.
- Cookies, CORS et hôte distincts pour réduire le risque de session confondue intranet/extranet.

### 4.3 UX

S’inspirer de `prototype/src/pages/Extranet.tsx` : FR/EN, mobile-first, onglets portefeuille / mouvements / documents / simulateur / demandes.

---

## 5. Cartographie modules ↔ CDC ↔ prototype

Chaque **module applicatif** ci-dessous doit figurer dans la matrice de traçabilité (fichier `docs/TRACABILITE_CDC.md` à tenir à jour — une ligne par exigence P1 livrée).

| Module                        | CDC / FON         | Routes prototype         | Schémas SQL principaux                            |
| ----------------------------- | ----------------- | ------------------------ | ------------------------------------------------- |
| Socle & séance                | §5.20, RGM-010    | Dashboard                | `tenue.seance`, `seance_controle`, `securite.*`   |
| Référentiels                  | FON-02            | Instruments (partiel)    | `referentiel.*`, annexe ALR/FLX/DET               |
| Clients & KYC                 | FON-02, FON-13    | Clients, ClientDetail    | `referentiel.client*`, `conformite.revue_kyc`     |
| Comptes & positions           | FON-03, FON-05    | ClientDetail, Dashboard  | `tenue.compte_*`, `position`, `mode_detention`    |
| Opérations & validation       | FON-04            | NewOperation, Validation | `tenue.operation`, mouvements, `etape_validation` |
| Régularisation & suspens      | EXF-222, reprise  | Reconciliation           | `rapprochement_suspens`, `releve_externe*`        |
| Ordres & exécutions           | FON-06            | Orders                   | `marche.ordre`, `execution`, imports FLX          |
| Primaire & adjudications      | FON-07            | Auctions                 | `souscription`, `adjudication`                    |
| Événements collectifs         | FON-04 (coupons…) | (dans opérations)        | `evenement_valeur`, `detail`                      |
| Facturation & droits de garde | FON-08            | Accounting (partiel)     | `compta.facture`, `droit_garde_journalier`        |
| Comptabilité & export         | FON-08, QO-05     | Accounting               | `compta.ecriture_*`, `export_ecriture`            |
| Conformité LAB-FT             | FON-13            | Compliance               | `conformite.*`, `alerte_regle` (144)              |
| Pricing & courbe              | FON-10, §6        | Pricing                  | `valorisation.*` + Python                         |
| Gestion d’actifs / OPCVM      | FON-09, ARB-02    | AssetManagement          | `gestion.*`, `valeur_liquidative`                 |
| Simulateur                    | FON-11            | Simulator                | `valorisation.simulation`                         |
| Reporting & mailing           | FON-14            | Reporting                | `reporting.*`                                     |
| Extranet                      | FON-12            | Extranet                 | `extranet.*`                                      |
| Imports / exports             | EXI-\*, annexe §3 | Reconciliation, jobs     | `echange.*`, `flux_referentiel` (39)              |

**Modules Atlantis hors CDC :** titrisation (D6) — pas de livraison.

---

## 5 bis. Inventaire écran par écran d'Atlantis (EXF-030 à EXF-033)

Chaque écran et sous-fonction d'Atlantis a sa place dans une vague. Sources : les douze menus d'EXF-030, l'inventaire d'EXF-033 et les captures de `docs/atlantis screenshots/` (menu Opérations, ouverture et étude de compte, applications collectives, séance, reporting, mailing, LAB-FT, comptabilité, passif OPCVM, paramétrage, administration). La nouvelle application reprend la fonction et le chapitre du cahier des charges, pas la disposition d'Atlantis : le prototype reste la référence d'ergonomie.

États au 26 novembre 2026 :

- **Fait** : en recette interne ;
- **Partiel** : une partie est livrée, la colonne « Reste » dit quoi ;
- **À faire** : rien de livré.

Chaque ligne livrée a sa ligne dans `docs/TRACABILITE_CDC.md`.

**Cadre commun**

| Écran                                                                                                                          | Exigences         | Vague                | État    | Reste                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------ | ----------------- | -------------------- | ------- | --------------------------------------------------------------------------------------------------------- |
| Connexion                                                                                                                      | EXF-110           | A                    | Fait    |                                                                                                           |
| Barre des six raccourcis : Tableau de bord, Espace client, Mouvements, Ordres de bourse, Portefeuille client, Portefeuille SDB | EXF-031           | B                    | Fait    | Raccourcis grisés jusqu'à leur écran : Mouvements (C), Ordres de bourse (D)                               |
| Accès rapides : Résumé de séance, Transactions, Souscriptions, Événements sur valeurs, Instruments, Facturation, Reporting     | EXF-032           | B, puis chaque vague | Partiel | Instruments, résumé de séance, événements, facturation et reporting en place ; les autres s'ajoutent avec leur écran |
| Gabarit commun : listes, recherche par critère, fenêtres modales, éditions                                                     | EXF-040 à EXF-051 | A à H                | Partiel | Appliqué à chaque écran livré                                                                             |
| Notifications internes (cloche, messagerie)                                                                                    | EXF-310           | C                    | Fait    | Escalade des alertes bloquantes à désigner (Q-53) ; alertes LAB-FT avec EXF-242                           |

**1. Accueil**

| Écran                                                                            | Exigences                  | Vague          | État    | Reste                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------- | -------------------------- | -------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tableau de bord : situation consolidée, répartition par classe d'actifs, alertes | EXF-111 à EXF-113, EXF-116 | B, puis E et F | Partiel | Indicateurs et file « À traiter » en place ; valorisation en F                                                                                                                                                                                 |
| Calendrier et liste des tombées de coupons, bandeau défilant                     | EXF-114, EXF-115, EXF-040  | E              | Fait    | Lit le tableau d'amortissement validé (EXF-299) ; Q-79                                                                                                                                                                                                |
| Portefeuille SDB                                                                 | EXF-117, RGM-018           | B              | Fait    | Titres conservés par la société, tous comptes, hors non dépositaires (comme Atlantis) ; vues compte propre et non dépositaires ; valorisation et intérêts courus identiques à Atlantis ; extrait du titre. Valorisation à une date passée en F |

**2. Clients et comptes** (capture « ouverture compte titre et étude de compte »)

| Écran                                                                                                                                                               | Exigences                            | Vague         | État    | Reste                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Demandes d'ouverture : personne physique, personne morale, client existant ; formulaire en quatre onglets (compte, client, barème, profil d'investissement, LAB-FT) | EXF-120 à EXF-123, EXD-001 à EXD-004 | C             | Fait    | Clientèle › Ouvertures de compte : cinq onglets (client, compte, banques, profil, barème) ; LAB-FT et pièces en E ; extranet en G (Q-50)                       |
| Étude des demandes : analyse, pièces jointes, décision                                                                                                              | EXF-124                              | C             | Fait    | Avis favorable, ajournement ou rejet par la conformité, validation MO à quatre yeux ; pièces jointes en E (Q-50)                                               |
| Espace client 360°, sept onglets : portefeuille, compte espèces, ordres, transactions, barème, facturation, dossier                                                 | EXF-125 à EXF-133                    | B, puis C à E | Fait    | Fiche compte à 360° le 10 décembre 2026 : indicateurs, caractéristiques, neuf onglets, panneau d'éditions transverses (Q-86) ; reçu de caisse à faire           |
| Dossier client et pièces, documents édités                                                                                                                          | EXF-134, EXF-135, EXF-230, EXD-016   | C             | Fait    | Dossier client et pièces, puis documents édités (EXF-135) sur une charte nouvelle, faits le 1er décembre 2026 ; texte des conventions à relire par BEKO (Q-52) |
| Espace client gestion sous mandat                                                                                                                                   | EXF-136                              | F             | À faire | Avec les mandats                                                                                                                                               |
| Portefeuille client                                                                                                                                                 | EXF-130                              | B, puis E     | Fait    | Positions valorisées, plus-values latentes et répartition par classe d'actifs sur la fiche compte (E)                                                          |
| Groupes clients et leur barème                                                                                                                                      | EXF-137                              | B             | Fait    | Paramètres SDB › Barèmes et groupes ; lien Clientèle › Groupes et barèmes. Barème propre à un compte : sur la fiche compte (C)                                 |
| Suspension et levée de suspension                                                                                                                                   | EXF-138                              | C             | Fait    | Clientèle › Suspensions et clôtures, et fiche du compte : demande motivée, validation MO (Q-49) ; RGM-026 appliquée                                            |
| Clôture de compte                                                                                                                                                   | EXF-030 (menu), RGM du cycle de vie  | C             | Fait    | Refusée tant qu'il reste des avoirs ou des opérations en cours (RGM-027) ; attestation de clôture                                                              |
| Régularisation des suspens repris                                                                                                                                   | EXF-222                              | B             | Fait    |                                                                                                                                                                |

**3. Opérations** (capture « opération et ses sous-menus »)

| Écran                                                                                                                                                                                                              | Exigences                           | Vague | État    | Reste                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- | ----- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mouvements sur compte espèces, sept onglets : en attente, validés, importation, remise de chèque, autres mouvements, annulés, extournes ; second niveau Mouvements, Mouvements courtage, Réservation de liquidités | EXF-140, EXD-010                    | C     | Partiel | Opérations › Mouvements espèces : onglets En attente, Rejetés (ajouté : un rejet revient à l’auteur), Validés, Extournes, Annulés ; apports, retraits et autres mouvements (frais et revenus, unitaires ou par lot) dans les mêmes onglets, avec un filtre. Importation livrée en D (fichier `FLX-017`, Q-58). Remise de chèque différée : jamais utilisée dans Atlantis (Q-45) |
| Formulaire de mouvement (type d'opération, mode de règlement, banque, origine des fonds ; solde après calculé)                                                                                                     | EXF-141, EXF-142                    | C     | Fait    | Apport et retrait ; solde et disponible après l’opération affichés pendant la saisie                                                                                                                                                                                                                                                                                            |
| Éditions : journal, reçu de caisse, situation des versements et retraits                                                                                                                                           | EXF-143                             | C     | Fait    | Aperçu, impression ou PDF par le navigateur, CSV pour le journal et la situation ; reçu à deux exemplaires, original puis duplicata. Visionneuse et archivage en E (EXF-264, CNF-004). Choix en Q-46                                                                                                                                                                            |
| Import de mouvements                                                                                                                                                                                               | EXF-144                             | D     | Fait    | Opérations › Mouvements espèces : Importer un fichier (`FLX-017` provisoire, Q-58), lots importés                                                                                                                                                                                                                                                                               |
| Virement espèce interne                                                                                                                                                                                            | EXF-145                             | C     | Fait    | Opérations › Virements espèce internes : émetteur, une ou plusieurs lignes bénéficiaires, banque optionnelle, frais par ligne ; réservation du montant total ; validation MO, mouvements multi-comptes et pièce 47310000 (Q-47). Virement Atlantis visible en Validés                                                                                                           |
| Ordres de virement bancaire, comptes bancaires                                                                                                                                                                     | EXF-146, EXF-147                    | C → E | Reporté | Le 30 novembre 2026, le back office a répondu que la comptabilité établit l’ordre et que BEKO ne renseigne pas ses numéros de compte. Le chèque et le virement désignent une banque de la liste, reliée à son compte 52 (Paramètres SDB › Banques, Q-41). L’écran d’ordres, livré le même jour, est désactivé (drapeau `ORDRES_VIREMENT`) et repris en E (Q-48)                 |
| Souscriptions : liste, ouverture, souscription TCN, souscription action, importation, adjudications, introductions                                                                                                 | EXF-150 à EXF-154                   | D     | Fait    | Bourse › Marché primaire : souscriptions, lignes des comptes, allocation, import `FLX-018`, adjudications, avis (Q-59, Q-60)                                                                                                                                                                                                                                                    |
| Simulation de souscription                                                                                                                                                                                         | EXF-155, EXF-156                    | F     | À faire | Avec le simulateur (FON-11)                                                                                                                                                                                                                                                                                                                                                     |
| Ordres de bourse, six onglets : carnet, listes, exécution, ordres extranet…                                                                                                                                        | EXF-160 à EXF-164, EXD-011, EXD-012 | D     | À faire | Ordres extranet reçus en G                                                                                                                                                                                                                                                                                                                                                      |
| Transactions                                                                                                                                                                                                       | EXF-178                             | D     | À faire |                                                                                                                                                                                                                                                                                                                                                                                 |
| Transferts de titres                                                                                                                                                                                               | EXF-170                             | D     | Fait    | Opérations › Transferts de titres (Q-61)                                                                                                                                                                                                                                                                                                                                        |
| Transactions sur dossier                                                                                                                                                                                           | EXF-171, EXF-172, EXD-013           | D     | Fait    | Bourse › Négociations hors bourse, vue Transactions sur dossier (Q-62)                                                                                                                                                                                                                                                                                                          |
| Marché gré à gré                                                                                                                                                                                                   | EXF-173                             | D     | Fait    | Bourse › Négociations hors bourse, marché Gré à gré (Q-63)                                                                                                                                                                                                                                                                                                                      |
| Marché titre privé : intégration, achat et vente                                                                                                                                                                   | EXF-174                             | D     | Fait    | Intégration : Opérations › Transferts de titres ; achat et vente : Négociations hors bourse (Q-61, Q-63)                                                                                                                                                                                                                                                                        |
| Marché monétaire                                                                                                                                                                                                   | EXF-175                             | D     | Fait    | Bourse › Négociations hors bourse, marché Monétaire ; dépôts à terme différés (Q-63)                                                                                                                                                                                                                                                                                            |
| Nantissement                                                                                                                                                                                                       | EXF-176                             | D     | Fait    | Opérations › Nantissements, avec mainlevée (Q-64) ; avis au reporting                                                                                                                                                                                                                                                                                                           |
| Succession                                                                                                                                                                                                         | EXF-177                             | D     | Fait    | Opérations › Successions (Q-66)                                                                                                                                                                                                                                                                                                                                                 |
| Documents opérations                                                                                                                                                                                               | EXF-230, EXD-016                    | C     | Fait    | Même table documentaire que le dossier client ; pièces des mouvements espèces et des virements internes (1er décembre 2026)                                                                                                                                                                                                                                                     |

**4. Applications collectives** (capture « application collective et facturation »)

| Écran                                                                                                                                 | Exigences                          | Vague | État    | Reste                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Événements sur valeurs : remboursement d'échéance, remboursement de bon, paiement de dividendes, attribution gratuite, fractionnement | EXF-180 à EXF-183, ACC-020         | E     | Partiel | Les cinq onglets livrés le 8 décembre 2026 ; avis livrés le 10 décembre ; reste le sous-onglet Importer (format à recevoir)                                            |
| Facturation : droits de garde, frais de gestion sous mandat, commission de succès, autres frais                                       | EXF-190, EXF-191, EXD-014, EXF-371 | E     | Partiel | Droits de garde, DCU et gestion sous mandat livrés le 7 décembre 2026, facture PDF le 8 décembre, avoirs le 10 décembre ; commission de succès et autres frais à venir |

**5. Passif OPCVM** (capture « passif OPCVM »)

| Écran                                                  | Exigences                          | Vague | État    | Reste                             |
| ------------------------------------------------------ | ---------------------------------- | ----- | ------- | --------------------------------- |
| Souscription et rachat de parts, transactions validées | EXF-200, EXF-201, EXD-015, EXF-373 | F     | À faire | Avec la gestion d'actifs (ARB-02) |
| Gestion d'actif des OPCVM : valeur liquidative, ratios | EXF-202, EXF-034                   | F     | À faire | Nouveau                           |

**6. Séances** (capture « séance »)

| Écran                                                  | Exigences        | Vague | État    | Reste                                                                                    |
| ------------------------------------------------------ | ---------------- | ----- | ------- | ---------------------------------------------------------------------------------------- |
| Séances de bourse : générer, ouvrir, clôturer, rouvrir | EXF-100, EXF-101 | A     | Fait    |                                                                                          |
| Résumé de séance : générer, éditer, valider            | EXF-102          | E     | Livré   | 8 décembre 2026 ; l'archivage du PDF suit la bibliothèque d'états (CNF-004)              |
| Cotation : saisie et validation des cours              | EXF-210, EXF-211 | B     | Fait    |                                                                                          |
| Cotation : import de fichier de cours                  | EXF-212, EXF-375 | D     | Fait    | Cotation : Importer les cours (`FLX-007` provisoire, Q-65) ; VL (EXF-375) avec les OPCVM |
| Cotation : saisie de la valeur liquidative             | EXF-210          | F     | À faire | Avec les OPCVM                                                                           |
| Pricing et courbe des taux                             | EXF-213          | F     | Fait    | Bourse › Pricing et courbe des taux (14 déc. 2026) ; hiérarchie des prix (RGM-073) branchée le 15 déc. ; Q-97 |

**7. Reporting** (captures « reporting » et « reporting VF »)

La bibliothèque (EXF-260) se construit en E. Chaque domaine arrive avec les données qu'il restitue.

| Domaine d'états                                                                                                                                 | Exigences                          | Vague | État    | Reste                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----- | ------- | ------------------------------------------------------------------------------------- |
| Bibliothèque, visionneuse, en-tête et archivage des états                                                                                       | EXF-260, EXF-264, EXF-265, EXD-036 | E     | Livré   | Reporting › Bibliothèque d'états, livré le 8 décembre 2026 : visionneuse, archive et réédition comparée (CNF-004, Q-75)                                                    |
| Clients (une vingtaine d'états : par titre, comptes sans titre, comptes dormants, ouvertures par période, PPE, pièces expirées, par apporteur…) | EXF-261                            | E     | Fait    | 18 états livrés (10 déc. 2026) : `reporting/etatsClients.ts`, `etl/66_etats_clients_beko.sql` |
| Portefeuille, instruments financiers, mouvements                                                                                                | EXF-262, EXF-263                   | E     | Fait    | Situation et relevé de portefeuille (avec et sans CMP), relevé de compte espèces (avec et sans solde), avis de mouvement et de débit-crédit livrés ; exports Excel/CSV, édition en masse et envoi selon le mode de réception livrés (Q-82) ; rapports internes EXF-263 livrés (positions par titre, échéancier, journal comptable, opérations sensibles, KYC expirés, suspens) | 
| Ordres, ordres de bourse, transactions, nantissements                                                                                           | EXF-263                            | E     | Fait    | Avis d'opéré, avis d'opéré FCP, de souscription, de transfert et de nantissement livrés (10 déc. 2026) : `reporting/etats.ts`, `etl/67_avis_marche_beko.sql` ; Q-81 |
| Événements sur valeurs                                                                                                                          | EXF-181                            | E     | Fait (10 déc. 2026)| Avis de dividende, d'échéance, d'opération sur titre ; envoi aux porteurs par le mailing (Q-78) |
| LAB-FT, contrôle utilisateur, contrôle interne                                                                                                  | EXF-240, EXF-263                   | F     | Partiel | LAB-FT fait le 14 déc. 2026 : registres des alertes et des déclarations, synthèse, mesures de vigilance (Q-95) ; contrôle utilisateur et contrôle interne à faire |
| Rapprochement titres SDB / dépositaire central                                                                                                  | EXF-222, EXF-223                   | D     | Fait    | Opérations › Rapprochement dépositaire (`FLX-010` provisoire, Q-69) ; EXF-223 à venir |
| États réglementaires COSUMAF, AMF-UEMOA, CAA                                                                                                    | EXF-011, CNF                       | H     | À faire | Formats à obtenir des régulateurs                                                     |

**8. Mailing** (capture « mailing »)

| Écran                                                                                                  | Exigences                          | Vague | État    | Reste                                                      |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------- | ----- | ------- | ---------------------------------------------------------- |
| Boîte d'envoi (message public, mail privé, diffusion), mails envoyés, non envoyés, annulés, paramètres | EXF-270, EXF-271, EXD-017, EXF-372 | E     | Fait (8 déc. 2026) | `reporting.mail`, `mail_destinataire`, `mail_modele` ; diffusion des états de la bibliothèque, relance des échecs (Q-77) |

**9. LAB-FT** (capture « LAB FT »)

| Écran                                                                                                                                                                       | Exigences        | Vague | État    | Reste                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ----- | ------- | ----------------------------- |
| Paramétrage des scénarios et seuils d'alerte                                                                                                                                | EXF-240, Q-17    | A     | Fait    | Seuils réels à fixer par BEKO |
| Surveillance des clients, interdiction d'opérer                                                                                                                             | EXF-240          | F     | Fait (13 déc. 2026) | Conformité › Surveillance des clients ; ordres contrôlés à la saisie seulement (Q-92) |
| Historique des transactions : ventes en moins-value, ventes dans un délai, achats et apports au-delà d'un montant                                                           | EXF-240, EXF-241 | F     | Fait (13 déc. 2026) | Conformité › Historiques des transactions, avec cumuls par client et export (Q-93) ; les scénarios chiffrés ne lisent que les mouvements d'espèces, les règles attachées au client toute opération (Q-90, Q-95) |
| Corbeille d'alertes : affectation, analyse, décision                                                                                                                        | EXF-242          | F     | Fait (14 déc. 2026) | Pièces jointes au dossier et déclaration de soupçon à l'ANIF (brouillon, fiche PDF, transmission archivée) le 14 déc. (Q-94) ; seconde validation à définir (Q-90) |
| Paramètres : fonctions politiquement exposées, pays à risque, opérations inhabituelles, personnes physiques et morales sous sanction (saisie et import), pays sous sanction | EXF-240          | F     | Fait (13 déc. 2026) | Conformité › Listes et filtrage ; filtrage des noms interne, sans fournisseur ; mandataires et dirigeants non filtrés (Q-92) |
| Registre des initiés ; alertes compte sensible, personnel, initié sur toute opération ; états LAB-FT (pas d'écran Atlantis, règles ALR-108, ALR-112 à ALR-114) | EXF-240, EXF-242 | F | Fait (14 déc. 2026) | Conformité › Listes et filtrage › Registre des initiés ; Reporting, domaine LAB-FT (Q-95) |

**10. Comptabilité** (capture « comptabilité »)

| Écran                                                                                                                                                                 | Exigences        | Vague | État    | Reste                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ----- | ------- | -------------------------------------------- |
| Écritures comptables, écritures importées                                                                                                                             | EXF-250, EXF-251 | F     | Livré   | Écran Comptabilité › Écritures : pièces d’opération et pièces manuelles (Q-87) |
| Reporting : export des écritures, états comptables, balance des comptes tiers                                                                                         | EXF-250          | F     | Livré   | Comptabilité › Exports vers Sage et › États : balance, grand livre, balance des tiers, journal (Q-88) |
| Paramètres : plan comptable, journaux, type de personne, type de titre, tiers client, schémas comptables (saisie et import), comptes par banque et catégorie de titre | EXF-251, QO-05   | F     | Fait (14 déc. 2026) | Plan, journaux, schémas versionnés et périodes ; import et export des schémas, affectations par axe (Q-96) |

**11. Paramétrages** (capture « paramétrage version complète »)

| Écran                                                                                                                                                                                                                                                                | Exigences                                   | Vague | État    | Reste                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ----- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Marchés boursiers                                                                                                                                                                                                                                                    | EXF-291, EXF-296, EXF-374                   | B     | Partiel | Règles de frais par marché, avec les barèmes des paramètres SDB                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Instruments financiers : obligations, actions, bons, OPCVM, droits, DAT, émetteurs ; tableau d'amortissement                                                                                                                                                         | EXF-292, EXD-020, EXD-021, EXF-297, EXF-298 | B     | Fait    | Éditions du tableau livrées en E le 10 décembre 2026                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Paramètres SDB, huit onglets : identification, agences, barème tarifaire, barème par groupe client, comptes bancaires, personnels, règles SDB, configuration des alertes                                                                                             | EXF-290, EXD-018, EXD-019, EXF-301          | B     | Fait    | Agences, règles de validation et alertes faites en A, liées depuis l'écran ; identification, barèmes standard et par groupe (versions datées), comptes bancaires et personnel faits en B. Restent logo, photo et signature par défaut (Q-34)                                                                                                                                                                                                                                           |
| Paramètres généraux : clients et comptes, situation professionnelle, profil d'investissement, situation géographique, LAB-FT, KYC, autres (jours fériés, types de documents, catégories de titre, procurations, devises, signatures), séquence des numéros de compte | EXF-293, EXF-294, EXF-295, EXD-031, EXD-033 | B     | Partiel | Faits : listes de valeurs (54 listes en huit thèmes), tables de référence (types de client, catégories de compte, segments, plages de numéros de compte, documents KYC, pays, localités, devises), calendriers et jours fériés, cours de change. Restent : pièces exigées par type de personne et de compte ; motifs de nantissement, canaux de transmission et types d’opération, avec les opérations (C) ; paramètres de la table `parametre`, branchés avec la fonction qui les lit |
| Sociétés (contreparties)                                                                                                                                                                                                                                             | EXD-022                                     | B     | Fait    | Liste filtrée par type, fiche, rôles ; utilisation dans les opérations en C                                                                                                                                                                                                                                                                                                                                                                                                            |
| Apporteurs d'affaires                                                                                                                                                                                                                                                | EXF-030 (menu), EXD-004                     | B     | Fait    | Choix sur le compte titre avec l'ouverture de compte (C) ; état « clients par apporteur » en E                                                                                                                                                                                                                                                                                                                                                                                         |
| Paramètres extranet                                                                                                                                                                                                                                                  | EXF-283                                     | G     | À faire |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

**12. Administration** (capture « administration »)

| Écran                                                                                      | Exigences        | Vague | État    | Reste                                                                                                                         |
| ------------------------------------------------------------------------------------------ | ---------------- | ----- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Utilisateurs, activation et désactivation, agences                                         | EXF-300          | A     | Fait    |                                                                                                                               |
| Profils et droits                                                                          | EXF-300, EXF-022 | A     | Partiel | Matrice des droits à valider par la conformité                                                                                |
| Stratégie de mot de passe, plages d'adresses                                               | EXF-300, EXT-010 | A, B  | Fait    | Écran Sécurité des accès ; plancher de robustesse à confirmer par la conformité ; double authentification avec l'extranet (G) |
| Journal d'audit, connexions, supervision des traitements                                   | EXF-300, EXD-034 | A     | Fait    |                                                                                                                               |
| Bourse en ligne : foire aux questions, lexique, comptes clients extranet, profils extranet | EXF-283, EXF-281 | G     | À faire |                                                                                                                               |

---

## 5 ter. Organisation du menu (décision du 28 novembre 2026)

Le menu latéral suit les métiers de BEKO, et non les douze menus d'Atlantis : chaque écran d'Atlantis du §5 bis a sa place dans un groupe ci-dessous. Un sous-menu d'Atlantis qui ne fait que découper un même sujet devient un onglet de l'écran (exemples : natures de titres dans Instruments financiers, huit onglets des paramètres SDB). Le menu n'affiche que les écrans livrés que l'utilisateur a le droit de voir ; un groupe sans écran visible n'apparaît pas. Chaque groupe se replie, sauf celui de l'écran affiché.

La barre des six raccourcis (EXF-031) reste au-dessus de chaque écran ; ⌥1 à ⌥6 (Alt+1 à Alt+6) y mènent. Définition dans `app/web/src/navigation.ts`.

| Groupe                | Écrans livrés                                                                                                                                     | Écrans à venir (vague)                                                                                    | Menus d'Atlantis d'origine                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Tableau de bord       | Tableau de bord                                                                                                                                   | Indicateurs et bandeau d'échéances (B, E)                                                                 | 1. Accueil                                           |
| Bourse                | Séances de bourse, Cotation, Cours de change                                                                                                      | Ordres de bourse, carnet et exécutions (D)                                                                | 6. Séances ; ordres de 3. Opérations                 |
| Clientèle             | Clients, Comptes et portefeuilles, Apporteurs d'affaires                                                                                          | Groupes clients (B) ; ouverture et étude de compte (C) ; mailing (E) ; demandes de l'extranet (G)         | 2. Clients et comptes ; 8. Mailing ; Bourse en ligne |
| Opérations            | Suspens de rapprochement                                                                                                                          | Mouvements, saisie et validation des opérations (C) ; opérations sur titres, applications collectives (E) | 3. Opérations ; 4. Applications collectives          |
| Gestion d'actifs      | Portefeuille SDB                                                                                                                                  | Passif OPCVM (E)                                                                                          | 5. Passif OPCVM ; raccourci Portefeuille SDB         |
| Finance               | —                                                                                                                                                 | Facturation (E) ; comptabilité (F)                                                                        | facturation de 4. ; 10. Comptabilité                 |
| Pilotage et reporting | —                                                                                                                                                 | États et reporting réglementaire (F, H)                                                                   | 7. Reporting                                         |
| Conformité            | Alertes et LAB-FT, Journal d'audit                                                                                                                | Surveillance des clients, corbeille d'alertes, listes de sanctions (F)                                    | 9. LAB-FT ; journal de 12. Administration            |
| Référentiels          | Marchés boursiers, Instruments financiers, Sociétés, Agences, Listes de valeurs, Tables de référence, Calendriers et jours fériés, Paramètres SDB | Paramètres système, au fil des fonctions qui les lisent                                                   | 11. Paramétrages                                     |
| Administration        | Utilisateurs et rôles, Droits des rôles, Règles de validation, Sécurité des accès, Supervision                                                    | —                                                                                                         | 12. Administration                                   |

---

## 6. Plan de livraison par vagues

Les **lots SQL 0–6** sont livrés (schéma + reprise). Les **vagues applicatives** ci-dessous sont l’ordre de construction **recommandé** ; chaque vague a une **porte de sortie** mesurable.

### Vague A — Fondations (en cours : lot 0 app)

**Livré (26 novembre 2026) :**

- Connexion, politique de mot de passe, verrouillage, plages IP, utilisateurs et rôles
- Séance de bourse (CDC §5.1) : état permanent dans l’en-tête (EXF-100), écran des séances et conditions de clôture (EXF-101), ouverture (jour ouvré, pas de date future ni passée), clôture contrôlée par les cinq conditions de RGM-012 conservées dans `tenue.seance_controle`, réouverture exceptionnelle motivée (RGM-015)
- Audit : `id_seance` = séance ouverte (l’identifiant de connexion allait par erreur dans cette colonne ; il est désormais dans le détail) ; consultation du journal et des connexions
- Droits des rôles : consultation, attribution et retrait tracés, interdits sur un rôle qu’on détient ; ébauche `docs/MATRICE_DROITS_V1.md`
- Socle : `enTransaction`, numérotation `ORD-2027-000001` (Q-25), tests d’intégration sur la base dans une transaction annulée
- `/api/sante` rapporte l’état du service de simulation
- EXF-300 : agences (création, modification, activation), rattachement d’un utilisateur à une agence, activation et désactivation d’un compte (motif obligatoire, connexions ouvertes fermées), avec historique avant/après dans `securite.historique_modification`
- Règles de validation (RGM-003, ARB-08) : nombre de validations par type d’opération et seuil de montant, rôle du dernier valideur, règles datées remplacées et non modifiées (`securite.politique_validation`)
- Paramétrage des alertes : seuils client (`referentiel.configuration_alerte`), catalogue ALR, scénarios LAB-FT ; supervision des imports (`echange.lot_import`), des exécutions (`securite.execution_traitement`) et du calendrier des flux (`echange.flux_referentiel`)

**Reste avant vague B :**

- Seuils réels des règles de validation et des alertes client, à fixer par BEKO (ARB-08, Q-17)
- Matrice des droits complétée module par module et validée par la conformité (EXF-022, QO-08)

**Porte de sortie A :** un utilisateur du back office ouvre et clôture une séance (refusée tant que les cours ne sont pas validés) ; un administrateur crée un utilisateur et règle les droits d’un rôle ; connexion depuis une IP autorisée ; audit et connexions consultables.

### Vague B — Référentiels et lecture portefeuille

- CRUD référentiels P1 (listes, titres, cours du jour, émetteurs, paramètres SDB) — cours du jour faits le 26 novembre 2026 : écran Cotation, saisie et validation distinctes (RGM-071) ; titres et émetteurs faits le 26 novembre 2026 : écran Instruments (EXF-292, EXD-020, EXD-021) ; tableau d’amortissement (RGM-083) fait le 26 novembre 2026 et aligné sur la spécification BEKO du 30 octobre 2026 (RGM-131 à RGM-144, ACC-023 à ACC-031) ; restent les listes et les paramètres SDB
- ~~Fiches client / compte (lecture + historique `historique_modification`)~~ — fait le 26 novembre 2026
- ~~Positions, soldes, mouvements (lecture seule, filtres, export CSV)~~ — fait le 26 novembre 2026 : solde et quantité cumulés après chaque mouvement, contrôle position = somme des mouvements affiché sur la fiche, export tracé ; comptes sensibles et périmètre d’agence appliqués (§8)
- ~~REGUL_MANUELLE (déjà en schéma) : écran suspens + régularisation manuelle~~ — fait le 26 novembre 2026 : liste des suspens, confirmation Atlantis, contre-passation de reprise avec validation MO
- Écrans Atlantis restants de la vague (§5 bis) :
  - barre des six raccourcis (EXF-031) ;
  - Portefeuille SDB en lecture (EXF-117) ;
  - marchés boursiers (EXF-291) ;
  - sociétés (EXD-022) et apporteurs d'affaires ;
  - paramètres généraux et listes administrables (EXF-293 à EXF-295) ;
  - paramètres SDB : identification, barèmes, barème par groupe client, comptes bancaires, personnels (EXF-290) ;
  - groupes clients (EXF-137) ;
  - réglage de la stratégie de mot de passe et des plages d'adresses (EXF-300, EXT-010).

**Porte de sortie B :** un back-office consulte un compte repris identique à Atlantis ; une régularisation manuelle crée opération + suspens si requis.

**Porte B franchie le 29 novembre 2026.** Les fiches des 96 comptes repris affichent le solde et les 152 positions non nulles d’Atlantis, sans écart (`test/integration/vague-b-porte-sortie.test.ts`, contre la base `AtlantisBeko`) ; `migration/etl/90_controles.sql` passe sans erreur bloquante. La régularisation manuelle de la vague B est la contre-passation d’un suspens de reprise, validée par le middle office, qui clôt le suspens (`vague-b-suspens.test.ts`) ; la saisie libre d’une régularisation hors suspens est en vague C (`MATRICE_DROITS_V1.md`).

### Vague C — Chaîne opération / validation / mouvements

- Saisie des types d’opération P1 (apport, retrait, achat/vente simple, virement interne…)
- Workflow `etape_validation` + ALR bloquantes (lecture `referentiel.alerte_regle`)
- Génération mouvements espèces/titres au passage « validée »
- Blocages, CMP, intérêts (selon priorité métier)
- Notifications internes
- Écrans Atlantis (§5 bis) :
  - Mouvements sur compte espèces, avec ses sept onglets, son formulaire et ses éditions (EXF-140 à EXF-143) ;
  - virement espèce interne et ordres de virement bancaire (EXF-145 à EXF-147) ;
  - demandes d'ouverture et étude des demandes au back office (EXF-120 à EXF-124) ;
  - suspension, levée de suspension et clôture de compte (EXF-138) ;
  - dossier client, documents clients et documents opérations (EXF-134, EXF-135, EXF-230).

**Porte de sortie C :** opération validée à deux niveaux produit mouvements ; tentative de suppression refusée par SQL ; ALR bloquante affichée.

**Avancement au 29 novembre 2026 — apports et retraits.** Écran Opérations › Apports et retraits (`ESPECES.MOUVEMENTS.*`) : saisie au back office, circuit de validation lu dans les règles de validation, mouvement, soldes et pièce comptable à la dernière validation, dans la même transaction (RGM-075). Le circuit à deux niveaux est testé (`vague-c-especes.test.ts`) ; à l’ouverture, BEKO a retenu un seul niveau par le middle office (Q-19), posé par `migration/etl/47_schemas_especes_beko.sql` avec les schémas comptables proposés et les périodes 2026–2027. Les contrôles de reprise (`90_controles.sql`) et la porte B ne comparent plus à Atlantis que la reprise : les mouvements saisis dans BEKO depuis s’y ajoutent. Un mouvement validé s’extourne (RGM-033) : opération inverse liée à l’origine, même circuit, pièce miroir à la validation (`genererContrePassation`). Points ouverts : Q-40 à Q-44.

**Avancement au 30 novembre 2026 — autres mouvements.** L’écran devient Opérations › Mouvements espèces. Les frais prélevés et revenus versés (familles FRAIS et REVENUS du référentiel des types) se saisissent sur un ou plusieurs comptes (`POST /api/mouvements-especes/lot`, lot atomique, une opération par compte) et suivent la même chaîne que les apports et retraits, extourne comprise. Le sens vient de `type_operation.sens_especes` ; un type sans schéma en vigueur est refusé dès la saisie. `migration/etl/48_schemas_autres_mouvements_beko.sql` propose les schémas des cinq types utilisés par la reprise (`PCC`, `PIN`, `REC`, `PDV`, `REB`) et la règle un niveau pour tous. La remise de chèque est différée : elle n’a jamais servi dans Atlantis. Point ouvert : Q-45.

**Avancement au 30 novembre 2026 — éditions des mouvements espèces.** Trois éditions sous le droit `ESPECES.MOUVEMENTS.CONSULTER`, sur les mouvements validés et par date d’opération : journal des mouvements (`GET /api/mouvements-especes/editions/journal`, filtre par catégorie, pièce comptable de chaque mouvement), situation des versements et retraits (`…/editions/situation`, détail ou total par compte ; une extourne est déduite de la catégorie qu’elle contre-passe), reçu de caisse ou avis de crédit ou de débit (`GET /api/mouvements-especes/:id/recu` pour l’aperçu, `POST` pour le tirage, inscrit à l’historique avec l’action `RECU_EDITE` : original, puis duplicata). Le journal et la situation s’exportent en CSV ; chaque consultation est tracée (`EDITER`, `EXPORTER`). L’en-tête commun vient de `referentiel.etablissement` (`GET /api/editions/entete`, `/api/editions/logo`) ; `migration/etl/49_logo_etablissement.sql` y reprend le logo d’Atlantis. L’impression passe par le navigateur (A4, numéro de page) ; la visionneuse et l’archivage restent en E. Point ouvert : Q-46.

**Avancement au 30 novembre 2026 — virement espèce interne.** Écran Opérations › Virements espèce internes (`tenue/virementsInternes.ts`, routes `/api/virements-internes`) : un compte émetteur, une à cinquante lignes bénéficiaires, banque de l’émetteur et du bénéficiaire optionnelles, frais par ligne ; le montant total est réservé sur l’émetteur jusqu’à validation ou annulation. Type `VCC`, circuit MO un niveau (`50_schemas_virement_interne_beko.sql`). À la validation : un débit sur l’émetteur, un crédit par bénéficiaire, pièce OD construite (`genererPieceVirementInterne`, Q-47) sans schéma `schema_comptable` pour `VCC`. Le virement repris d’Atlantis apparaît en Validés. Point ouvert : Q-47.

**Avancement au 30 novembre 2026 — suspension, levée de suspension et clôture de compte.** Écran Clientèle › Suspensions et clôtures (`tenue/etatsCompte.ts`, routes `/api/etats-compte`) et boutons sur la fiche du compte. Chaque demande est une opération sans montant de la famille `ETAT_COMPTE` (`CPT_SUSPENSION`, `CPT_LEVEE_SUSPENSION`, `CPT_CLOTURE`, posés par `90_donnees_techniques.sql` avec la règle un niveau MO et les droits `COMPTE.ETAT.CREER` et `COMPTE.ETAT.VALIDER`), motivée, une seule à la fois par compte. Le circuit commun est extrait dans `tenue/circuit.ts`. À la dernière validation, l’état du compte titres change (et, à la clôture, celui de ses comptes espèces), `compte_changement_statut` est écrit et l’historique du compte le montre. Un compte suspendu refuse les mouvements espèces et les virements internes, à la saisie comme à la validation (RGM-026) ; la clôture est refusée tant qu’il reste un solde, un blocage, une position, une opération en attente ou rejetée, ou un suspens ouvert (RGM-027). L’attestation de clôture s’édite comme le reçu de caisse (original puis duplicata, tracée). Point ouvert : Q-49.

**Avancement au 30 novembre 2026 — ouverture de compte.** Écran Clientèle › Ouvertures de compte (`tenue/ouvertures.ts`, routes `/api/ouvertures`, droits `COMPTE.OUVERTURE.CREER`, `.ETUDIER` et `.VALIDER`). La demande porte le compte proposé (`28_lot1_ouverture_compte.sql`) : le compte titres n’existe qu’à la validation. Pour un nouveau client, la fiche (tiers, identité, adresse, contacts, pièce, KYC) est écrite à la saisie avec le statut PROSPECT et reste modifiable depuis la demande tant qu’elle n’est pas validée. Circuit : en saisie, envoi en validation si le dossier est complet (RGM-020), étude par la conformité (favorable, ajournement rendu au back office, rejet), validation par le middle office sur séance ouverte, à quatre yeux. La validation numérote le compte (RGM-021, compteur `COMPTE_TITRE` de `sequence_numerotation`), crée le compte espèces du même numéro, le profil, l’origine des fonds, les comptes bancaires et les taux propres (barème niveau COMPTE), passe le client en ACTIF et trace `COMPTE_OUVERT`. Point ouvert : Q-50.

**Avancement au 1er décembre 2026 — documents remis aux clients.** À la demande de BEKO, les documents ne reprennent pas ceux d'Atlantis : une charte commune (`components/DocumentOfficiel.tsx`) sert l'avis d'ouverture, la convention de compte titres, la convention de mandat de gestion, l'attestation de compte titres et l'attestation de clôture (EXF-135), et l'en-tête des éditions existantes s'y aligne (EXF-265). Données lues par `editions/documentsCompte.ts` (routes `/api/comptes/:id/editions/:modele`, aperçu sans trace, tirage inscrit à l'historique, original puis duplicata). Texte des conventions à relire par BEKO (Q-52). Toute nouvelle édition, reporting compris, utilise cette charte.

**Avancement au 1er décembre 2026 — notifications internes et alertes bloquantes.** Cloche de l'en-tête (EXF-310) : pastille des non lues, panneau des notifications, fenêtres surgissantes des nouvelles arrivées (Q-18), file « À traiter » sur l'accueil ; un clic ouvre la fiche de l'objet (`?fiche=`). Table `securite.notification` complétée par `14_lot0_notifications.sql` (nature `A_TRAITER`, `INFORMATION` ou `ALERTE`, criticité, code de la règle, lue le, traitée le). Module `noyau/notifications.ts`, routes `/api/notifications` ; l'interrogation toutes les 30 secondes ne prolonge pas la session. Le circuit commun (`tenue/circuit.ts`) annonce chaque niveau en attente aux porteurs de son rôle qui voient le compte, ferme l'annonce quand le niveau est traité et informe l'auteur de l'issue ; branché sur les mouvements espèces, les virements internes, les états de compte et les demandes d'ouverture. Alertes bloquantes : les refus métier portent le code de leur règle du catalogue (`refusAlerte`) ; la gestion des erreurs renvoie le code, le libellé et la criticité de la règle en vigueur, consigne `ALERTE_DECLENCHEE` et alerte les profils en escalade (`noyau/alertes.ts`) ; l'écran affiche une fenêtre bloquante. Dix règles sont rattachées (Q-53). Tests : `vague-c-notifications.test.ts`.

**Porte C franchie le 1er décembre 2026.** `test/integration/vague-c-porte-sortie.test.ts` : un apport validé à deux niveaux produit son mouvement, dont la suppression est refusée par le déclencheur `tenue.TR_mouvement_especes_ajout_seul` ; un retrait au-delà du disponible est refusé avec ALR-024, consigné, escaladé et affiché ; la validation de sa propre saisie est refusée avec ALR-011. Restent en C, hors porte : blocages, CMP et intérêts (selon la priorité métier).

**Avancement au 1er décembre 2026 — blocages et prix de revient.** Écran Clientèle › Blocages (`tenue/blocages.ts`, routes `/api/blocages`, droits `COMPTE.BLOCAGE.CREER` et `.VALIDER`) et bouton Bloquer sur la fiche du compte. Trois types de la famille `BLOCAGE` (`BLQ_ESPECES`, `BLQ_TITRES`, `BLQ_MAINLEVEE`, posés par `90_donnees_techniques.sql`, règle un niveau MO). Le blocage manuel ne prend effet qu'à la validation : il écrit `blocage_especes` ou `blocage_quantite` (origine `BLOCAGE`), recalcule le disponible et trace `BLOCAGE_POSE` ; il ne peut dépasser le disponible, à la saisie comme à la validation. La mainlevée désigne l'opération de pose et désactive le blocage à sa validation (`BLOCAGE_LEVE`). Prix de revient moyen pondéré (`appliquerPrixRevient`, `tenue/caches.ts`) : même règle que la reprise (`33_prix_revient.sql`) ; l'extourne d'un mouvement titres garde le CMP courant. Tests : `vague-c-blocages.test.ts`, `vague-c-prix-revient.test.ts`. Point ouvert : Q-54.

**Avancement au 1er décembre 2026 — intérêts créditeurs et paiements d'échéance.** Intérêts créditeurs (Opérations › Intérêts créditeurs, `tenue/interets.ts`, routes `/api/interets`, droits `ESPECES.INTERETS.*`) : taux annuel de la société et taux propres aux comptes, datés (`41_lot3_interets_coupons.sql`) ; calcul d'un mois terminé sur le solde de fin de journée en date de valeur, jours exacts sur 365 ; opération enveloppe `INT_CALCUL` sans compte au circuit MO ; à la validation, soldes relus (`CALCUL_PERIME`), puis une opération `INT_CRED` par compte avec pièce `SC_INT_CRED` (`52_schemas_interets_coupons_beko.sql`). Paiements d'échéance obligataire (Opérations › Paiements d'échéance, `tenue/echeances.ts`, routes `/api/echeances`, droits `EVENEMENT.ECHEANCE.*`) : lot de la vague E avancé sous le drapeau `EVENEMENTS_ECHEANCES` ; l'événement porte une opération enveloppe `EVT_ECHEANCE` ; porteurs à la date d'échéance, répartition au prorata, contrôle d'égalité (RGM-061), puis une opération `REC` ou `PIN` par porteur avec mouvements titres et espèces et pièce. L'IRCM ne frappe que les dividendes (`tenue/fiscalite.ts`) : coupons, remboursements et intérêts créditeurs sont versés sans retenue. Tests : `vague-c-interets.test.ts`, `vague-c-echeances.test.ts` (ACC-006). Points ouverts : Q-55, Q-56.

### Vague D — Marché et échanges

- Ordres, groupes, historique `ordre_evenement`
- Import exécutions (connecteur FLX priorité P1 annexe : cours, exécutions)
- Transactions titre, rattachement exécution ↔ opération
- Souscriptions / transferts (données reprises + nouvelles saisies)
- Écrans Atlantis (§5 bis) :
  - transactions sur dossier (EXF-171, EXF-172) ;
  - marché gré à gré (EXF-173) et marché titre privé (EXF-174) ;
  - marché monétaire (EXF-175) ;
  - nantissement (EXF-176) et succession (EXF-177) ;
  - imports de mouvements (EXF-144) et de cours (EXF-212) ;
  - rapprochement des titres avec le dépositaire central (EXF-222).

**Porte de sortie D :** import fichier d’essai annexe → exécutions → transaction → opération validée ; idempotence vérifiée.

**Avancement au 2 décembre 2026 — ordres de bourse, exécutions et transactions.** Écran Bourse › Ordres de bourse (`pages/bourse/OrdresBourse.tsx`, routes `/api/ordres`, droits `ORDRE.BOURSE.*` et `ORDRE.EXECUTION.*`, raccourci Ordres de bourse). Ordre (`marche/ordres.ts`) : saisie par le front office ou le back office sur une action ou une obligation cotée, estimation en direct (`marche/frais.ts` : barème compte, groupe puis standard ; courtage 0,50 %, plus 0,30 % BVMAC sur une obligation de ce marché, les deux cumulés par décision du 2 décembre 2026, Q-11 ; TVA), réservation des espèces ou des titres (`marche/reservations.ts`, origine `ORDRE`), validation à quatre yeux, transmission, annulation ou révocation, expiration à la clôture de séance ; historique dans `marche.ordre_evenement`. Exécution (`marche/executions.ts`) : saisie à la main ou import du fichier `FLX-001` au format CSV provisoire (modèle dans `echange.format_fichier`, posé par `90_donnees_techniques.sql`) ; chacune crée une opération `ACH` ou `VTT` en attente avec ses frais, qui suit le circuit commun (MO, un niveau) et, validée, passe les mouvements titres (J+3) et espèces, le prix de revient et la pièce (`SC_ACH`, `SC_VTT`, projet de `etl/53_schemas_bourse_beko.sql`). Le marché lui-même n'est pas simulé : les exécutions viennent de la BVMAC.

**Porte D franchie le 2 décembre 2026.** `test/integration/vague-d-ordres.test.ts` : un fichier d'essai au format `FLX-001` est importé, une ligne acceptée, une rejetée (ordre inconnu, ALR-046) ; l'exécution acceptée crée sa transaction `VTT` avec courtage, commission BVMAC et TVA ; validée, elle passe ses mouvements et sa pièce équilibrée, et l'ordre est exécuté. Idempotence : le même fichier est refusé (ALR-131), la même exécution dans un autre fichier est un doublon. Restent en D, hors porte : groupes d'ordres, souscriptions et transferts, gré à gré, titres privés, marché monétaire, nantissement, succession, imports de mouvements et de cours, rapprochement avec le dépositaire. Point ouvert : Q-57.

**Avancement au 3 décembre 2026 — opérations sur titres hors bourse et connecteurs.** Toutes les opérations passent par le circuit commun (`tenue/circuit`, quatre yeux) ; seuls les services de `app/api` écrivent les opérations, mouvements et pièces.

- **Marché primaire** (`marche/souscriptions.ts`, `marche/adjudications.ts`, routes `/api/souscriptions` (adjudications comprises), écran Bourse › Marché primaire) : ouverture sur un titre, lignes des comptes avec calcul RGM-109 à RGM-113, allocation d'une introduction, import `FLX-018`, avis de souscription ; adjudications du Trésor (soumissions, transmission, résultats `FLX-008`, service). Pièce `SC_SOUS` (Q-59, Q-60).
- **Transferts** (`marche/transferts.ts`, `/api/transferts`, Opérations › Transferts de titres) : interne, entrant, sortant, intégration de titres privés ; pièce `SC_TRT` (Q-61).
- **Négociations hors bourse** (`marche/dossiers.ts`, `marche/horsBourse.ts`, `/api/negociations`, Bourse › Négociations hors bourse) : transactions sur dossier (RGM-117, Q-62) ; gré à gré, titres privés, marché monétaire (Q-63). Dépôts à terme livrés le 7 décembre 2026 (voir plus bas).
- **Garanties** (`marche/nantissements.ts`, `marche/successions.ts`, `/api/nantissements` et `/api/successions`, Opérations › Nantissements et Successions) : nantissement et mainlevée (`SC_FNT`, `SC_FDT`, Q-64) ; succession, ayants droit, partage des titres (Q-66).
- **Connecteurs** (`echange/connecteurs.ts`, `echange/fichiers.ts`, routes `/api/imports/*` et `/api/rapprochements`) : cours `FLX-007` (Cotation), mouvements d'espèces `FLX-017` (Mouvements espèces), relevé du dépositaire `FLX-010` (Opérations › Rapprochement dépositaire, suspens ouverts par écart). Formats provisoires (Q-58, Q-65, Q-69).
- **Schémas** : `migration/etl/54_schemas_hors_bourse_beko.sql` (projet, Q-59). **Droits** : `SOUSCRIPTION.*`, `TRANSFERT.*`, `NEGOCIATION.*`, `NANTISSEMENT.*`, `SUCCESSION.*`, `COMPTE.RAPPROCHEMENT.TRAITER` (Q-67).
- **Essais** : `vague-d-souscriptions`, `vague-d-transferts`, `vague-d-negociations`, `vague-d-garanties`, `vague-d-connecteurs`.

Reste en D : ALR-079 (bornes de cours sur la place, inconnues).

**Avancement au 7 décembre 2026 — éditions des ordres de bourse (EXF-160, EXF-164).** `marche/editionsOrdres.ts`, routes `/api/ordres/editions/carnet`, `/api/ordres/editions/executes`, `/api/ordres/transactions/:id/avis`, `/api/ordres/transactions/:id/bordereau`, `/api/ordres/:id/fiche-demande` (droit `ORDRE.BOURSE.CONSULTER`), écran `pages/bourse/EditionsOrdres.tsx`. Carnet d'ordres anonyme et nominatif (EXD-011), par titre et par sens, ordres en cours ou tous ; ordres exécutés de la période, avec leur transaction ; les deux à l'écran ou en CSV, chaque édition tracée (`EDITER`, `EXPORTER`). Documents remis au client, tirés comme le reçu de caisse (aperçu sans trace, tirage tracé, duplicata ensuite) : fiche de demande d'ordre à signer (`FICHE_ORDRE_EDITEE`), avis d'opéré (`AVIS_OPERE_EDITE`) et bordereau de règlement-livraison (`BORDEREAU_RL_EDITE`) d'une transaction dénouée. Essai `vague-d-editions-ordres.test.ts`. Le suivi des suspens de règlement (EXF-164) est livré avec le complément ci-dessous ; contenu des documents : Q-70.

**Avancement au 7 décembre 2026 — alertes d'échéance planifiées (ALR-035, ALR-036, ALR-037, ALR-072).** Première tâche planifiée de l'application (§7) : `tenue/alertesEcheance.ts`, lancée par `server.ts` au démarrage puis toutes les demi-heures, ne travaille qu'au premier passage d'un jour de Douala (verrou applicatif, journal `securite.execution_traitement`, traitement `ALERTES_ECHEANCE` visible dans Administration › Supervision ; coupure par `ALERTES_ECHEANCE=inactif`). Elle lève ALR-035 et ALR-036 (nantissements), ALR-037 (transferts en attente plus de trois jours ouvrés) et ALR-072 (suspens de titres ouverts plus de trois jours ouvrés), une fois par objet, dans la cloche de tous les profils destinataires de la règle qui voient le compte (`declencher`, diffusion `DESTINATAIRES`). Nouvel objet notifié `SUSPENS`, qui ouvre la fiche dans Suspens de rapprochement. Essai `vague-d-alertes-echeance.test.ts`. Premier passage le 7 décembre 2026 : ALR-072 sur les cinq suspens de titres repris d'Atlantis. Choix : Q-71.

**Avancement au 7 décembre 2026 — complément vague D (hors ALR-079).** Ordres groupés (`marche/ordresGroupes.ts`, routes `/api/ordres/groupes`, onglet Bourse › Ordres de bourse) : même ordre réparti sur au moins deux comptes (groupe client, mode de gestion, profil ou type client), validation et transmission groupées. Suspens de règlement-livraison (`marche/suspensReglement.ts`, routes `/api/ordres/suspens-reglement`) : transactions de bourse dénouées dont la date de règlement est passée sans confirmation du dépositaire ; saisie de la date et de la référence dépositaire. Dépôts à terme (`marche/placementsDat.ts`, routes `/api/placements`, Opérations › Dépôts à terme) : souscription `DAT_CAP`, remboursement `DAT_INT`, schémas `migration/etl/55_schemas_placement_dat_beko.sql`, droits `PLACEMENT.*`. Essai `vague-d-completion.test.ts`.

Reste en D : ALR-079 (bornes de cours inconnues).

### Vague E — Collectif, facturation, fin de journée

- Événements sur valeurs + détail porteur (ACC-020)
- Campagnes facturation, droits de garde journaliers, factures
- Résumé de séance + contrôles clôture
- Premier état PDF archivé (CNF-004)
- Écrans Atlantis (§5 bis) :
  - calendrier et liste des tombées, bandeau défilant (EXF-114, EXF-115) ;
  - éditions et usages du tableau d'amortissement (EXF-299) ;
  - bibliothèque de reporting et ses domaines : clients, portefeuille, instruments, mouvements, ordres, transactions, nantissements, événements (EXF-260 à EXF-265) ;
  - mailing (EXF-270, EXF-271).

**Porte de sortie E :** événement coupon sur 3 porteurs équilibré ; campagne facturation test ; séance clôturée avec résumé validé.

**Avancement au 7 décembre 2026 — facturation des droits de garde.** Opérations › Droits de garde (`compta/facturation.ts`, routes `/api/facturation`, droits `FACTURATION.*`, migration `etl/57_facturation_beko.sql`).

- Calcul quotidien (`compta.droit_garde_journalier`), à la clôture de chaque séance : position en date de valeur × prix du portefeuille SDB × taux annuel du barème (compte, groupe, standard) × jours écoulés depuis la séance précédente / 365, six décimales, TVA du jour. Rubriques : droits de garde (`COM_CONSERVATION`), conservation DCU (`COM_VALORISATION`), commission sur actifs, gestion sous mandat (`COM_GSM`, comptes en gestion privée seulement). Exclus : non dépositaires et compte propre, comptes du personnel, titres non facturables, exonérations validées. Les séances clôturées non calculées depuis l'entrée en vigueur du barème sont rattrapées ; une séance rouverte efface ses droits, sauf s'ils sont facturés.
- Campagne sur une période close : une facture provisoire par compte (rubriques arrondies au franc, TVA par rubrique) ; opération enveloppe `FAC_CAMPAGNE` au circuit MO ; écarter ou reprendre une facture, recalculer, rejeter, annuler. À la dernière validation : droits relus (`CALCUL_PERIME`), numéros `FAC-AAAA-NNNNNN`, droits quotidiens rattachés, puis prélèvement `FAC_REG` (pièce `SC_FAC_REG`) quand le disponible couvre le TTC ; sinon la facture reste à régler et se prélève ensuite.
- Exonérations au cas par cas (RGM-065) : compte, groupe, titre ou titre dans un compte, une rubrique ou toutes, validées par un autre utilisateur.
- Test : `vague-e-facturation.test.ts`. Points ouverts : Q-72. Restent : commission de succès, autres frais. Facture PDF livrée le 8 décembre 2026 (bibliothèque d'états), avoirs le 10 décembre.

**Avancement au 8 décembre 2026 — événements sur valeurs.** Opérations › Événements sur valeurs (`tenue/evenementsValeurs.ts`, routes `/api/evenements`, droits `EVENEMENT.VALEUR.*`, migration `etl/58_evenements_valeurs_beko.sql`) : un écran à cinq onglets (EXF-180), le premier reprenant les paiements d'échéance déjà livrés.

- Dividende : porteurs la veille du détachement, brut au prorata, IRCM au taux du jour de paiement (RGM-063), net crédité ; opération `PDV` par porteur, pièce `SC_PDV` avec la retenue au crédit de l'État.
- Remboursement de bon : à l'échéance de la fiche du titre, toute la position sort à la valeur nominale ; opération `REB`, pièce `SC_REB`.
- Attribution gratuite : N pour M, partie entière livrée sans coût (le prix de revient se dilue), rompus payés au prix de référence si l'émetteur les règle ; opération `ATG`, pièce `SC_ATG` pour les rompus.
- Fractionnement : coefficient entier, quantités multipliées, coût conservé, nominal du titre divisé ; opération `FRA` sans pièce.
- Chaque événement suit le circuit MO par une opération enveloppe `EVT_*` ; contrôle d'égalité avant validation (RGM-061) ; correction par l'auteur, rejet, annulation. Test : `vague-e-evenements.test.ts`. Points ouverts : Q-73. Restent : imports par fichier. Avis aux porteurs livrés le 10 décembre 2026.

**Avancement au 8 décembre 2026 — résumé de séance.** Séances de bourse › panneau « Résumé de séance » (`tenue/resumeSeance.ts`, routes `/api/seances/:id/resume`, droits `SEANCE.RESUME.*`, migration `etl/59_resume_seance_beko.sql`).

- Les 54 lignes d'Atlantis (liste RESUME_SEANCE_LIGNE) en onze rubriques : courtage, ordres, mouvements, transferts, souscriptions, dividendes, remboursements, fractionnements, attributions, comptes, nantissements ; pour chacune le nombre d'objets, leur montant et les clients concernés.
- Carnet d'ordres relu dans l'historique des ordres : en cours avant les exécutions du jour, puis après la clôture (expirations comprises).
- Générer à tout moment (provisoire tant que la séance est ouverte) ; valider après la clôture, sur des lignes calculées après elle, par un autre que l'auteur ; le résumé validé est figé par le schéma (RGM-013), se réédite à l'identique et bloque la réouverture de la séance tant que sa validation n'est pas annulée (motif tracé). Les résumés repris d'Atlantis se valident tels quels.
- Conditions de clôture conservées affichées pour une séance clôturée. Accès rapides (EXF-032) : résumé, événements, facturation.
- Test : `vague-e-resume-seance.test.ts`. Points ouverts : Q-74. Le PDF du résumé validé s'archive depuis le 8 décembre 2026 (bibliothèque d'états).

**Avancement au 8 décembre 2026 — bibliothèque d'états et premier état archivé (CNF-004).** Reporting › Bibliothèque d'états (`reporting/bibliotheque.ts`, `reporting/etats.ts`, `reporting/pdf.ts`, routes `/api/reporting`, droits `REPORTING.*`, migration `etl/60_bibliotheque_etats_beko.sql`).

- Douze domaines (EXF-260), les 19 états repris d'Atlantis et le résumé de séance ; recherche par nom ; activation par l'administrateur.
- PDF produit par le serveur (`pdf-lib`) : en-tête et pied de la société sur chaque page, page n / N, sans heure d'édition ni identifiant aléatoire. Édition archivée en ajout seul (`reporting.edition`) avec critères et empreinte SHA-256, fichier déposé comme document de l'état ; ouverture vérifiée contre l'empreinte et tracée ; réédition qui ajoute une édition et dit si elle est identique.
- Photographie des positions valorisées et des soldes espèces à chaque clôture (`portefeuille/photographie.ts`), effacée à la réouverture : un état arrêté à une séance clôturée ne lit que des données figées.
- États livrés : situation de portefeuille avec et sans CMP ; résumé de séance validé, rattaché à son résumé (`id_document`). Les autres états arrivent avec leur domaine.
- Test : `vague-e-reporting.test.ts`. Point ouvert : Q-75. Relevés et facture livrés ensuite (paragraphe suivant) ; restent les avis, les états clients et ordres ; l'envoi par courriel est livré avec le mailing.

**Avancement au 8 décembre 2026 — relevés clients et facture PDF.** Cinq états de plus dans la bibliothèque (`reporting/etats.ts`, migration `etl/61_releves_factures_beko.sql`).

- Relevé de portefeuille, avec et sans CMP (EXF-262, FON-14) : répartition par classe d'actifs, composition à la date d'arrêté (photographie de la séance close), transactions sur titres de la période.
- Relevé de compte espèces, avec et sans solde : opérations validées de la période par séance, débit et crédit ; soldes d'ouverture et de clôture déduits du solde courant moins les mouvements postérieurs (le solde est la somme des mouvements sur les 96 comptes). La version sans solde reste désactivée, comme dans Atlantis.
- Un relevé est figé quand la séance d'arrêté est close et qu'aucune séance n'est ouverte dans la période ; sinon il porte la mention « provisoire ».
- Facture de droits de garde (EXF-371) : désignée par son numéro (Q-76) ; seule une facture émise s'édite ; rubriques, assiette moyenne, taux, TVA, net à payer en chiffres et en lettres. Le fichier ne dit pas si elle est réglée : il ne change plus après l'émission. Bouton « PDF » dans Opérations › Droits de garde › Factures : ouvre l'édition archivée, ou l'archive la première fois.
- Recherche des éditions par critère (`/api/reporting/editions?critere=Numero&valeur=`). Test : `vague-e-releves.test.ts`.

**Avancement au 8 décembre 2026 — mailing.** Reporting › Mailing (EXF-270, EXF-271, EXD-017, RGM-076, RGM-077), migration `etl/62_mailing_beko.sql`.

- Trois types d'envoi : message public (sans pièce), mail privé (un compte, état facultatif), diffusion d'un état (chaque compte reçoit le sien, édité et archivé pour lui dans la bibliothèque). Un état qui désigne une seule pièce (facture, avis numéroté) ne part que par mail privé ; l'état est essayé sur le premier compte avant la programmation.
- Destinataires : comptes désignés, ou tous les comptes clients opérationnels hors compte propre (filtre mandat ou gestion libre) que l'utilisateur voit ; première adresse du titulaire en destinataire, les autres en copie ; comptes sans adresse écartés et signalés.
- Envoi immédiat ou programmé (date et heure de Douala). Le serveur passe chaque minute (`reporting/mailing.ts`, traitement `MAILING` en supervision) ; un destinataire en échec est retenté au passage suivant, trois fois au plus, puis l'envoi passe dans « non envoyés », d'où il se relance. Annulation motivée tant que l'envoi attend. Tout est journalisé (programmation, annulation, relance, envoi).
- Objet et message remplacent {Titulaire}, {NumeroCompte}, {Societe} et les critères de l'état ; formule d'appel et signature de la société ajoutées. Modèles d'Atlantis réécrits avec ces champs, modifiables par l'administrateur.
- Transport (`reporting/transport.ts`, `nodemailer`) : `smtp` en production, `fichier` ailleurs (fichiers `.eml`, aucun courriel ne part) ; `MAIL_REDIRECTION` envoie tout à une seule adresse pour la recette. Hors production, l'écran l'affiche en bandeau.
- Droits `MAILING.CONSULTER`, `.ENVOYER`, `.ADMINISTRER`. Test : `vague-e-mailing.test.ts`. Point ouvert : Q-77.

**Avancement au 10 décembre 2026 — avis aux porteurs.** Trois avis dans la bibliothèque (`reporting/etats.ts`, migration `etl/63_avis_porteurs_beko.sql`), désignés par le numéro de l'événement et le compte (EXF-181).

- Avis de paiement de dividende : titres détenus au détachement, dividende unitaire, brut, IRCM retenu et son taux, net crédité en chiffres et en lettres, compte espèces crédité.
- Avis de paiement d'échéance : coupon, titres amortis, capital remboursé, retenue, net crédité.
- Avis d'opération sur titre (nouveau) : remboursement de bon, attribution gratuite (titres avant, attribués, après, rompus payés), fractionnement (titres avant et après, prix de revient unitaire).
- Seul un événement validé a des avis ; l'avis est figé (l'événement validé ne change plus) et se réédite à l'identique. Un compte qui n'est pas porteur, ou un avis d'un autre type que l'événement, est refusé.
- Fiche d'un événement validé (Événements sur valeurs, Remboursements d'échéance) : aperçu de l'avis d'un porteur ; « Envoyer les avis par courriel » programme une diffusion du mailing aux porteurs de l'événement (nouvelle cible), chacun recevant son avis archivé. Test : `vague-e-avis-porteurs.test.ts`. Point ouvert : Q-78.

**Avancement au 10 décembre 2026 — tombées de coupons.** Lecture des échéances des tableaux d'amortissement validés (`referentiel/tombees.ts`, `routes/tombees.ts`), sans migration : écran Référentiels › Tombées de coupons sous le droit `REFERENTIEL.TITRES.CONSULTER`.

- Calendrier (EXF-114) : vues mois, semaine et jour, « Aujourd'hui », sélecteur de mois et d'année, période du/au ; jour de la séance ouverte en vert, jour de tombée en bleu, jour courant en gris ; sous la grille, les tombées du jour choisi ou de la période.
- Liste détaillée (EXF-115) : filtres année, période, type de titre, marché, nature (mode d'amortissement) ; colonnes N°, date, titre, durée, nombre de titres, titres amortis, valeur nominale, capital actuel, intérêts à payer, capital à rembourser, annuité, capital restant, jours restants ; ligne TOTAL. « Édition » et « Édition groupée » (par titre, avec sous-totaux) s'impriment par l'aperçu commun des éditions (EXF-265).
- Bandeau défilant de l'écran commun (EXF-040) : tombées non payées des 30 prochains jours, pour toute session ; il s'arrête au survol et mène au calendrier. Une tombée devient « payée » quand son paiement d'échéance est validé (EXF-180). Test : `vague-e-tombees.test.ts`. Point ouvert : Q-79.

**Avancement au 10 décembre 2026 — bibliothèque de reporting, domaine Clients (EXF-261).** 18 états ajoutés (`reporting/etatsClients.ts`, migration `etl/66_etats_clients_beko.sql`), tous respectant le périmètre de visibilité du lecteur (`compteVisible`) : liste des clients, par titre, par titre et compte dépositaire, comptes sans titre, situation des comptes espèces, comptes sans activité, comptes dormants, ouvertures par période, par pays, par zone géographique, comptes et contacts, modifications de comptes, accès bourse en ligne, situation des comptes de la clientèle, liste PPE, balance des comptes tiers, pièces d'identité expirées, clients par apporteur d'affaires. Test : `vague-e-etats-clients.test.ts`.

**Avancement au 10 décembre 2026 — rapports internes (EXF-263).** Six rapports ajoutés (`reporting/etatsInternes.ts`, migration `etl/65_etats_internes_beko.sql`) : positions par titre pour le contrôle des risques (valorisation, part, intérêts courus), échéancier des coupons et remboursements (réutilise le calendrier des tombées), journal des opérations avec soldes espèces pour la comptabilité, opérations sensibles (compte sensible ou forcée), KYC expirés ou jamais revus, suspens de rapprochement par ancienneté. Ils suivent le périmètre de visibilité du lecteur, sauf l’échéancier. Test : `vague-e-etats-internes.test.ts`. Points ouverts : Q-80. Restent les relevés clients en exports Excel/CSV, édition en masse et envoi sécurisé (EXF-262).

**Avancement au 10 décembre 2026 — avis du marché (EXF-263).** Cinq avis ajoutés à la bibliothèque (`reporting/etats.ts`, migration `etl/67_avis_marche_beko.sql`) : avis d’opéré (bourse, gré à gré, titre privé, monétaire, frais détaillés), avis d’opéré FCP, avis de souscription, de transfert (vu du compte qui cède comme de celui qui reçoit) et de nantissement. Chacun se demande par numéro de pièce ou par séance, et ne porte que des pièces validées ; ils suivent la visibilité du lecteur. La migration `etl/64_etats_clients_beko.sql` est renumérotée `66` : deux scripts portaient le numéro 64. Il ne restait alors dans la bibliothèque que trois états sans production : l’avis d’ouverture de compte et deux factures inactives. Test : `vague-e-avis-marche.test.ts`. Points ouverts : Q-81.

**Avancement au 10 décembre 2026 — relevés clients (EXF-262).** Tout état s’exporte en Excel ou en CSV (`reporting/export.ts`, `noyau/xlsx.ts`). Le fichier Excel est écrit sans dépendance externe, et les montants et les dates y sont de vraies valeurs. Un état par compte s’édite en masse : tous les clients, un mode de gestion ou une liste de numéros, au plus 500 comptes. Chaque relevé est archivé, les comptes en erreur sont listés, et les éditions se rassemblent en un seul PDF à imprimer. Le formulaire propose le mois, le trimestre ou l’année précédents et cale la date d’arrêté sur la dernière séance. Pour l’envoi sécurisé, le courriel part en TLS obligatoire, avec le PDF joint et aucun chiffre dans le corps du message. Un état n’est envoyé qu’aux comptes dont le mode de réception est « Courriel » ou vide (RGM-077) ; les autres sont écartés et listés. Test : `vague-e-releves-exports.test.ts`. Points ouverts : Q-82.

**Avancement au 10 décembre 2026 — avis d’ouverture de compte.** L’avis d’ouverture de la bibliothèque est désormais produit (`reporting/etats.ts`, migration `etl/68_avis_ouverture_beko.sql`). C’est la même lettre que celle de la fiche du compte (EXF-135), avec les mêmes données (`editions/documentsCompte.ts`), mais rendue en PDF par le serveur. Elle peut donc être archivée, éditée en masse et envoyée par courriel. La lettre est datée du jour demandé, qui ne peut précéder l’ouverture, et le barème est lu à cette date. Une édition depuis la bibliothèque n’entre pas dans le décompte original/duplicata de la fiche du compte. Le modèle de courriel reçoit un message. Il ne reste dans la bibliothèque que deux états sans production : les factures de tenue de compte et de gestion sous mandat, inactives. Test : `vague-e-avis-ouverture.test.ts`. Points ouverts : Q-83.

**Avancement au 10 décembre 2026 — avoirs (EXD-014, RGM-064).** Opérations › Droits de garde : bouton « Avoir » sur une facture à régler ou réglée, et nouvel onglet « Avoirs » (`compta/facturation.ts`, routes `/api/facturation/avoirs`, migration `etl/69_avoirs_beko.sql`).

- L'avoir est total ou partiel par rubrique, avec un motif obligatoire. Il est saisi puis validé par un autre utilisateur, en séance ouverte. Une facture n'a qu'un avoir en attente à la fois, et jamais plus que ce qui reste à créditer.
- À la validation, l'avoir reçoit un numéro `AVF-AAAA-NNNNNN`. Sur une facture réglée, il est remboursé au compte espèces (opération `FAC_AVOIR`, pièce `SC_FAC_AVO`). Sur une facture à régler, il réduit le prélèvement ; s'il la couvre entièrement, la facture est annulée.
- La pièce PDF « Avoir sur facture » est dans la bibliothèque (même état que la facture, désigné par le numéro de l'avoir) : facture corrigée, motif, rubriques, montant en lettres. La facture annulée par avoirs reste imprimable.
- Les factures de tenue de compte et de gestion sous mandat restent inactives dans la bibliothèque (Q-84). Test : `vague-e-facturation.test.ts`. Points ouverts : Q-84. Restent : commission de succès, autres frais.

**Avancement au 10 décembre 2026 — éditions du tableau d’amortissement (EXF-299).** Nouvel état `TABLEAU_AMORTISSEMENT` dans la bibliothèque, domaine Instruments financiers (`reporting/etats.ts`, migration `etl/70_tableau_amortissement_beko.sql`). Il se demande par code du titre et, au choix, par version ; sans version, c’est la version validée. Un brouillon s’imprime pour sa relecture, avec la mention « non validée » dans le sous-titre. Le document reprend les caractéristiques de l’obligation, puis chaque échéance : titres, titres amortis, nominal, capital de début, intérêts (et intérêts capitalisés s’il y en a), capital remboursé, annuité, capital restant, échéance payée, avec une ligne de total. Il s’archive en PDF et s’exporte en Excel ou en CSV comme tout état. Sur la fiche d’une obligation, la fenêtre du tableau d’amortissement propose « PDF » et « Excel » pour la version affichée (droit `REPORTING.EDITER`). Les autres usages d’EXF-299 étaient déjà livrés : remboursements d’échéance, tombées, bandeau et valorisation lisent tous la version validée. Test : `vague-e-tableau-amortissement.test.ts`. Points ouverts : Q-85.

**Bilan de la vague E au 10 décembre 2026.**

- **Porte de sortie : atteinte.** Échéance sur trois porteurs équilibrée (ACC-006, `vague-c-echeances.test.ts`, contrôle RGM-061) et dividende sur trois porteurs (`vague-e-evenements.test.ts`) ; campagne de facturation d’essai, validée et prélevée (`vague-e-facturation.test.ts`) ; séance clôturée avec résumé validé et figé (`vague-e-resume-seance.test.ts`). Les quatorze fichiers d’essai de la vague passent.
- **Livré :** les événements sur valeurs et leurs avis, la facturation des droits de garde (campagnes, factures PDF, exonérations, avoirs), le résumé de séance, les tombées et le bandeau, les éditions du tableau d’amortissement, et le mailing. La bibliothèque a 46 états, tous produits sauf deux factures laissées inactives (Q-84), avec exports, édition en masse et envoi sécurisé. Les photographies de fin de journée sont prises à chaque clôture.
- **Reste dans le périmètre E :**
  - ~~l’espace client à 360° (EXF-125 à EXF-133)~~ : livré le même jour, voir l’avancement ci-dessous ;
  - la commission de succès et les autres frais (EXF-191, EXF-371) : facture ponctuelle et règlement externe. La commission de succès est inactive et sans taux au barème : elle attend BEKO ;
  - l’import des événements par fichier : le format est à recevoir de BEKO (formats de fichiers, Q-33).
- **Renvoyé ailleurs :** la valorisation du tableau de bord passe en F (prix théoriques) ; les ordres de virement bancaire sont reportés (réponse du back office du 30 novembre 2026).

**Avancement au 10 décembre 2026 — espace client à 360° (EXF-125 à EXF-133).**

- **En-tête de la fiche compte.** Six indicateurs (EXF-125) : solde espèces, valorisation des titres, valorisation globale, performance, devise, profil d’investissement. Sous les indicateurs, une carte des caractéristiques (EXF-127) : ouverture, type, nature, mode de gestion, nationalité, groupe, taux de courtage, de droit de garde et de gestion sous mandat (avec leur niveau : compte, groupe ou standard), TVA, solde et disponible. Le service `syntheseCompte` (`portefeuille/espaceClient.ts`, route `GET /api/comptes/:id/synthese`) valorise aux mêmes prix que les photographies de fin de journée.
- **Neuf onglets (EXF-129).** Les sept du cahier des charges, plus Mouvements titres et Historique :
  - Portefeuille : répartition par classe d’actifs en anneau et en tableau, positions valorisées avec plus-value latente et poids, liens vers la situation et le relevé de portefeuille (EXF-130) ;
  - Compte espèces : sept indicateurs (solde, disponible, crédits et débits en attente, bloqué, nanti, provision), le journal des mouvements, un lien vers les mouvements espèces du compte pour les actions, et le relevé (EXF-131) ;
  - Ordres : à valider, à transmettre, carnet d’ordres, historique (EXF-132) ;
  - Transactions, Barème tarifaire (commission par commission, tranches et périodicité) et Facturation (factures avec avoirs, règlement et pièce PDF) (EXF-133) ;
  - Dossier client : informations et pièces.
  Chaque ordre, transaction ou facture s’ouvre dans son écran de traitement (`?fiche=`), où se font la validation, le forçage et l’annulation.
- **Liste des comptes (EXF-126).** Boutons « 10 derniers comptes ouverts » et « Comptes du client ».
- **Panneau « États clients et comptes » (EXF-128).** Sept éditions de la bibliothèque, ouvertes par le lien `?etat=`, et l’action Clôturer. Cinq de ces états ont été créés (`reporting/etatsEspaceClient.ts`, migration `etl/71_etats_espace_client_beko.sql`) : liste des comptes titre, dossiers incomplets par client, barème tarifaire standard, liste des portefeuilles clients, comptes n’atteignant pas la provision. Les deux autres existaient déjà.
- **Test :** `vague-e-espace-client.test.ts`. **Points ouverts :** Q-86. **Reste :** le reçu de caisse (EXF-131), absent de la bibliothèque reprise d’Atlantis.

### Vague F — Comptabilité, conformité, pricing

- Schémas comptables (QO-05) → écritures à la validation (RGM-075)
- Export Sage / lots export
- Moteur scénarios LAB-FT + dossiers alerte + listes sanctions (fournisseur à brancher)
- Courbe Nelson-Siegel, prix théoriques (Python + persistance)
- Mandats gestion privée (données reprises)
- Écrans Atlantis (§5 bis) :
  - LAB-FT : surveillance des clients, interdiction d'opérer, historiques de transactions, corbeille d'alertes, listes PPE, pays et personnes sous sanction (EXF-240 à EXF-242) ;
  - comptabilité : écritures, export, états, plan comptable, journaux, schémas (EXF-250, EXF-251) ;
  - espace client gestion sous mandat (EXF-136) ;
  - passif OPCVM et valeur liquidative (EXF-200 à EXF-202) ;
  - simulation de souscription (EXF-155, EXF-156) ;
  - états LAB-FT et contrôle interne.

**Porte de sortie F :** opération validée génère écriture équilibrée ; alerte seuil 5 M XAF simulée ; courbe du jour stockée.

**Avancement au 10 décembre 2026 — module comptable.** Écran Comptabilité (`/comptabilite`, `compta/comptabilite.ts`, routes `/api/compta/*`, droits `COMPTA.CONSULTER`, `.SAISIR`, `.VALIDER`, `.PARAMETRER`, `.CLOTURER` posés par `migration/etl/72_comptabilite_beko.sql` : tous au profil COMPTABILITE, consultation pour DIRECTION et AUDITEUR). Sept onglets. Écritures : pièces d’opération et pièces manuelles, filtres par statut, journal, origine, dates et compte. Une pièce manuelle (Q-15) naît en brouillon sous un numéro `BRO-`, se modifie ou se supprime par son auteur seul, et reçoit son numéro `ECR-` à la validation par une autre personne, si elle est équilibrée ; elle se corrige par contre-passation (brouillon inverse, même circuit). Plan de comptes (création, rattachement à un compte de total, désactivation refusée si un schéma en vigueur, un journal ou des comptes rattachés l’utilisent ; numéro et type figés dès qu’il est mouvementé). Journaux (code Sage de 6 caractères au plus, compte de trésorerie unique pour la banque et la caisse). Schémas versionnés par date d’effet : la version précédente s’arrête la veille, et une version ne peut pas commencer avant la dernière pièce produite par le type. Périodes : ouverture d’un exercice (douze mois), clôture dans l’ordre, refusée tant qu’il reste un brouillon, une pièce déséquilibrée, une opération validée sans écriture ou une séance ouverte de la période ; seule la dernière clôturée se rouvre, avec un motif. Exports vers Sage : un lot sur une période, préparé puis validé par une autre personne ; la validation passe les pièces en EXPORTEE et archive le fichier Excel (`EXPORT_COMPTABLE`, empreinte contrôlée au téléchargement) ; l’annulation d’un lot exporté les rend exportables. Contrôles : pièces déséquilibrées, opérations sans écriture (souscriptions sans flux exemptées, Q-59), brouillons, périodes échues ouvertes, types sans schéma. Tests : `vague-f-comptabilite.test.ts`. Point ouvert : Q-87.

**États comptables (10 décembre 2026).** Onglet Comptabilité › États (`compta/etatsComptables.ts`, routes `/api/compta/etats/*`) : balance générale (comptes de détail ou regroupés sur 2, 3 ou 4 chiffres, sous-totaux par classe, contrôle d’équilibre), grand livre (report, solde progressif, lien vers la pièce), balance des tiers (par compte collectif) et journal avec sa centralisation par journal et par mois ; filtres par période, début de numéro de compte et journal. Les mêmes états sont dans la bibliothèque (`reporting/etatsComptables.ts`, domaine Comptabilité, `migration/etl/73_etats_comptables_beko.sql`) : PDF, Excel, archivage. Un état de la bibliothèque peut désormais exiger un droit : les quatre exigent `COMPTA.CONSULTER`, et le domaine disparaît pour qui ne l’a pas. Tests : `vague-f-etats-comptables.test.ts`. Point ouvert : Q-88.

**Schémas des frais et revenus (10 décembre 2026).** `migration/etl/74_schemas_frais_revenus_beko.sql` donne un schéma aux quinze types proposés au formulaire des autres mouvements qui n’en avaient pas : leur validation n’est plus refusée. Les 58 types restants ne sont produits par aucun écran ; ils recevront leur schéma avec leur module. Le virement interne n’est plus compté parmi eux (pièce sans schéma). Comptabilité › Schémas et › Contrôles signalent un type proposé à la saisie qui perdrait son schéma. Essai : `vague-c-especes.test.ts`. Restent : LAB-FT ; pricing. Point ouvert : Q-89.

**Reprise des soldes de Sage (11 décembre 2026).** Comptabilité › Périodes › « Reprendre les soldes de Sage » (`compta/aNouveaux.ts`, routes `POST /api/compta/a-nouveaux/apercu` et `/api/compta/a-nouveaux`, droit `COMPTA.SAISIR`) : la balance de Sage en CSV, lue et contrôlée à l’écran (comptes inconnus, lignes écartées, équilibre, pièces déjà datées avant la bascule), devient une pièce d’à-nouveaux en brouillon dans le journal `AN` (`migration/etl/75_journal_a_nouveaux_beko.sql`), validée par une autre personne. Le 47310000 est réparti par client d’après les soldes espèces de la veille ; l’écart reste sur une ligne sans client. Une reprise par exercice ; les journaux `A_NOUVEAUX` sont exclus des lots d’export. Essai : `vague-f-a-nouveaux.test.ts`. Point ouvert : Q-88.

**Scénarios LAB-FT et corbeille d’alertes (11 décembre 2026).** À la dernière validation d’un mouvement d’espèces, `conformite/scenarios.ts` applique dans la même transaction les scénarios en vigueur (seuil déclaratif, fractionnement sur 5 jours, compte dormant réactivé) et la règle « client PPE » ; chaque alerte est écrite dans `conformite.alerte` et annoncée par la cloche aux seuls profils destinataires de sa règle ALR, jamais à la personne qui saisit ou valide. Conformité › Corbeille d’alertes LAB-FT (`conformite/alertes.ts`, routes `/api/conformite/alertes*`, droits `CONFORMITE.ALERTES.CONSULTER` et `.TRAITER`, `migration/etl/76_corbeille_alertes_labft_beko.sql`) : onglets par statut, filtres, fiche avec l’opération, le client et le dossier ; affectation, note d’analyse, classement ou déclaration de soupçon, réouverture, classement groupé des alertes reprises d’Atlantis. Le dossier `alerte_traitement` ne s’efface pas. Essai : `vague-f-labft.test.ts`. Points ouverts : Q-90.

**Vigilance LAB-FT : surveillance, interdiction d’opérer, listes et filtrage (13 décembre 2026).** Conformité › Surveillance des clients (`conformite/surveillance.ts`) : un client sous surveillance lève une alerte à chaque mouvement d’espèces validé (ALR-108) ; un client interdit d’opérer, pour tout ou pour des types choisis, voit ses opérations d’espèces et de titres refusées à la saisie et à la dernière validation (mouvements d’espèces, virements internes, opérations de titres) et ses ordres refusés à la saisie, sans que le guichet en connaisse le motif. Conformité › Listes et filtrage (`conformite/listes.ts`, `conformite/filtrage.ts`) : listes de sanctions, PPE et interne, versionnées, saisies ou importées en CSV ; pays, fonctions et secteurs à risque (un client lié à un pays à risque lève ALR-111) ; filtrage des noms des clients (similarité ≥ 85 %, ALR-103) à l’envoi d’une demande d’ouverture, à chaque mise à jour de liste et à la demande ; correspondance confirmée ou écartée, confirmée elle gèle le client (sanctions), le déclare PPE ou le place sous surveillance (interne). Une demande d’ouverture ne reçoit ni avis favorable ni validation tant qu’une correspondance attend. Droits `CONFORMITE.SURVEILLANCE.GERER` et `CONFORMITE.LISTES.GERER` (`migration/etl/77_vigilance_labft_beko.sql`). Essai : `vague-f-labft-vigilance.test.ts`. Points ouverts : Q-92.

**Historiques des transactions LAB-FT (13 décembre 2026).** Conformité › Historiques des transactions (`conformite/historiques.ts`, routes `/api/conformite/historiques/*`, droit `CONFORMITE.ALERTES.CONSULTER`) : les cinq écrans d'Atlantis, en lecture seule sur les opérations validées non extournées du périmètre du lecteur. Ventes en moins-value (prix sous le CMP noté sur la transaction, ou estimé d'après les entrées valorisées pour les ventes reprises), ventes dans un délai après l'entrée des titres (30 jours par défaut), achats et souscriptions au-delà d'un montant, apports ou retraits au-delà d'un montant, cumuls d'apports et de retraits par client. Par défaut : trois mois jusqu'à la séance, seuil déclaratif du scénario. Export CSV tracé au journal d'audit. Essai : `vague-f-labft-historiques.test.ts`. Point ouvert : Q-93.

**Pièces d'alerte et déclarations de soupçon (14 décembre 2026).** La fiche d'alerte reçoit des pièces (`alertes.verserPiece`, action `PIECE` du dossier, `POST /api/conformite/alertes/:id/pieces`). Décider « déclaration » ouvre un brouillon dans `conformite.declaration_soupcon` (`conformite/declarations.ts`, référence `DS-AAAA-NNNNNN`). Conformité › Déclarations de soupçon : exposé des faits, aperçu de la fiche PDF, transmission datée qui archive la fiche définitive avec son empreinte et la verse au dossier de l'alerte, annulation d'un brouillon qui rouvre l'alerte, pièces de suite. Pièces d'alerte et de déclaration servies par `/api/conformite/documents/:id/fichier` seulement (types `ALERTE_LABFT` et `DECLARATION_SOUPCON`, hors des routes générales de documents), téléchargements tracés. Migration `78_declarations_soupcon_beko.sql`. Essai : `vague-f-labft-declarations.test.ts`. Point ouvert : Q-94.

**Règles LAB-FT sur toute opération, initiés, relance et états LAB-FT (14 décembre 2026).** `scenarios.surveillerOperation` applique les règles attachées au client ou au compte — PPE (ALR-104), surveillance et compte sensible (ALR-108), juridiction à risque (ALR-111), initié du titre (ALR-112), compte du personnel (ALR-113) — à la dernière validation de toute opération d'un client : `marche/operations.validerNiveau` (opérations de titres, souscriptions, transferts, nantissements, DAT, successions, hors bourse), `marche/executions.validerTransaction` et les virements internes (émetteur et bénéficiaires) ; les mouvements d'espèces y passaient déjà avec leurs scénarios chiffrés. Registre des initiés (`conformite/inities.ts`, routes `/api/conformite/inities*`, onglet de Conformité › Listes et filtrage). Le balayage quotidien relance une déclaration de soupçon en brouillon depuis plus d'un jour ouvré (ALR-114, objet `DECLARATION_SOUPCON` de la cloche). Bibliothèque d'états, domaine LAB-FT (`reporting/etatsLabFt.ts`) : registre des alertes, synthèse par type, registre des déclarations, mesures de vigilance en cours ; réservés au droit `CONFORMITE.ALERTES.CONSULTER`, jamais envoyés. Migration `79_vigilance_operations_etats_labft_beko.sql`. Essai : `vague-f-labft-operations.test.ts`. Point ouvert : Q-95.

**Import des schémas et affectations par axe (14 décembre 2026).** Comptabilité › Schémas exporte les schémas en vigueur en CSV et importe un fichier de même forme : une version datée par type d'opération, refus du fichier entier à la moindre faute (`compta/importSchemas.ts`, `GET /api/compta/schemas/export`, `POST /api/compta/schemas/import`). Comptabilité › Affectations (`compta/affectations.ts`, routes `/api/compta/affectations*`) : un compte par axe (type de personne, type de titre, catégorie comptable, société émettrice), résidence et composante du schéma, daté ; `ecritures.genererPieceOperation` le substitue au compte du schéma, la plus précise l'emportant. Colonne `composante` ajoutée à `compta.affectation_comptable` (`migration/etl/80_affectations_comptables_beko.sql`). Essai : `vague-f-affectations-comptables.test.ts`. Point ouvert : Q-96.

**Pricing et courbe des taux (14 décembre 2026).** Bourse › Pricing et courbe des taux (`valorisation/pricing.ts`, routes `/api/pricing/*`, droits `REFERENTIEL.PRICING.CONSULTER`, `.CALCULER` au gérant et au middle office, `.VALIDER` au middle office, `migration/etl/81_pricing_courbe_beko.sql`). Le service Python (`app/simulation` : `/courbe/ajuster`, `/obligations/rendements`, `/obligations/prix`) calcule sans rien écrire : Nelson-Siegel ou Svensson par moindres carrés pondérés, rendement actuariel par Newton-Raphson avec repli par dichotomie (10⁻⁸), duration, sensibilité, convexité ; l'API enregistre dans `valorisation.courbe`, `courbe_point`, `prix_theorique` et `spread_emetteur`. Points proposés depuis les cours de clôture des obligations vivantes (rendement au prix plein, maturité résiduelle), à écarter, pondérer ou corriger ; courbe enregistrée avec ses points et une grille de maturités, contrôlée (ALR-083 non-convergence, ALR-082 variation de plus de deux écarts-types), validée par une autre personne (une par date et par type). Prix théoriques de la séance sur la dernière courbe validée plus l'écart de l'émetteur ; écart au cours de plus de 3 % : ALR-081 ; prix saisi (adjudication) ; validation à quatre yeux. La courbe du jour est stockée : la porte de sortie F est atteinte sur ce point. Essais : `vague-f-pricing.test.ts`, `app/simulation/tests/test_pricing.py` (rendement exact du cahier, 6,99 %). Hiérarchie des prix (RGM-073), 15 décembre 2026 : la valorisation (portefeuille SDB, compte, photographie de clôture, relevés, espace client, droits de garde) prend le dernier cours validé ou, s'il est plus récent, le prix théorique validé (source « Théorique ») ; le cours d'une obligation amortie est pris tel quel (il porte sur le nominal restant) et les obligations dont l'échéancier ne rembourse pas le nominal (six ACS et une in fine reprises d'Atlantis) sont écartées du pricing. Point ouvert : Q-97.

### Vague G — Extranet et ouverture client

- SPA extranet + auth 2FA
- Parcours demande → file middle office → intégration
- Documents et relevés téléchargeables
- Messagerie, FAQ, lexique
- Abonnements alertes client
- Écrans Atlantis (§5 bis) :
  - Bourse en ligne : foire aux questions, lexique, comptes et profils extranet (EXF-283) ;
  - paramètres extranet ;
  - ordres extranet reçus au back office (EXF-163).

**Porte de sortie G :** scénario recette RGM-078 complet ; extranet en pentest léger ; vue `v_ordre_sans_validation` vide.

### Vague H — Durcissement & recette CDC

- Couverture exigences P1 restantes, puis P2
- États réglementaires COSUMAF, AMF-UEMOA et CAA (§5 bis, reporting)
- Revue finale de l'inventaire §5 bis : plus aucune ligne « À faire »
- Performance (×3 volume NFR-03)
- PRA / sauvegardes, monitoring
- Jeu d’essai §6.7 automatisé où possible
- Formation et manuels par rôle

---

## 7. Jobs et intégrations (souvent oubliés)

| Job                                 | Déclencheur        | Tables                                                     |
| ----------------------------------- | ------------------ | ---------------------------------------------------------- |
| Fin de journée                      | Clôture séance     | contrôles, `droit_garde_journalier`, snapshots optionnels  |
| Alertes d’échéance (fait, Q-71)     | Quotidien          | nantissements, transferts, suspens ; `notification`        |
| Import cours / exécutions           | Planifié ou manuel | `echange.lot_import`, FLX référentiel                      |
| Rapprochement relevés               | EXF-222            | `releve_externe`, suspens                                  |
| Émission messages sortants          | File               | `echange.message_sortant` (dépositaire, banque, SMS, mail) |
| Filtrage sanctions / PPE            | Quotidien          | `conformite.*`                                             |
| Relance KYC                         | Paramétrable       | `revue_kyc`                                                |
| Réplication extranet (si cache CDN) | Optionnel          | pas de second ledger — cache lecture seule seulement       |

Chaque connecteur FLX : parser versionné, tests sur gabarit annexe, passage en prod seulement après fiche officielle (Q-33).

---

## 8. Habilitations et gouvernance

1. **Produire `docs/MATRICE_DROITS_V1.md`** (EXF-022) : pour chaque écran prototype, colonnes Consulter / Créer / Modifier / Valider / Forcer / Extourner / Éditer / Exporter.
2. **Alimenter** `securite.fonctionnalite` (arbre par module) et `profil_fonctionnalite` pour les 11 profils internes + profils extranet.
3. **Périmètre données** : `utilisateur_perimetre` (agence, segment) appliqué dans chaque requête liste comptes/clients.
4. **Comptes sensibles** : flag `compte_sensible` + droit `voir_comptes_sensibles`.
5. **Chaque PR applicative** cite les codes fonctionnalité touchés.

---

## 9. Stratégie de tests

| Niveau              | Contenu                                                                         |
| ------------------- | ------------------------------------------------------------------------------- |
| Schéma              | `migration/ddl/v2/test.sh` (CI)                                                 |
| Reprise             | `migration/etl/90_controles.sql`                                                |
| API                 | Vitest : auth, politique MDP, séance, un scénario métier par vague              |
| Métier              | Scénarios Gherkin par parcours (validation 4 yeux, extranet, import)            |
| Régression chiffres | Jeu §6.7 + comparaison Python ↔ SQL pour 3 cas OTA/BTA                          |
| Sécurité            | OWASP top 10 sur extranet ; revue secrets ; pas de données client dans les logs |

Base de test : Docker SQL Server + `etl/run.sh --rebuild` en CI (sur branche protégée).

---

## 10. Déploiement cible (rappel CDC)

- **Intranet :** réseau BEKO (Douala), accès IP restrictif.
- **Extranet :** DMZ ou hébergeur, TLS, WAF, rate limiting sur login.
- **Secrets :** `JWT_SECRET`, comptes SQL, clés SMS/email — jamais dans le dépôt.
- **Environnements :** dev (Docker local), recette (données anonymisées), préprod (reprise), prod.
- **Observabilité :** corrélation `id_seance` + `id_utilisateur` dans les logs applicatifs ; alignement `securite.evenement_audit`.

---

## 11. Dépendances BEKO (ne pas bloquer la construction)

| Sujet                        | Impact    | Contournement développement                      |
| ---------------------------- | --------- | ------------------------------------------------ |
| QO-05 schémas comptables     | Vague F   | écritures « stub » ou compte d’attente paramétré |
| Q-33 fiches officielles FLX  | Vague D   | gabarits annexe                                  |
| Q-17 listes sanctions        | Vague F   | moteur + fichier CSV test                        |
| EXF-331 relevés à la reprise | Données   | rapprochement post-ouverture                     |
| EXF-022 droits finaux        | Vague A   | matrice v1 provisoire                            |
| ARB-02 OPCVM                 | Vague F/G | fonds comme titres jusqu’à bascule gestion.\*    |

Tout contournement est **flaggé** dans `QUESTIONS_OUVERTES_BEKO.md` et désactivé en prod par paramètre.

---

## 12. Checklist « aucune table oubliée »

Avant recette finale, chaque schéma SQL doit avoir au moins un **lecteur** ou **writer** documenté :

| Schéma         | Writer principal   | Notes                     |
| -------------- | ------------------ | ------------------------- |
| `securite`     | Vague A            |                           |
| `referentiel`  | B, F               | annexe chargée            |
| `tenue`        | C, E               | cœur métier               |
| `marche`       | D                  |                           |
| `echange`      | D, jobs            | 39 FLX                    |
| `compta`       | E, F               |                           |
| `conformite`   | F                  | 144 ALR                   |
| `valorisation` | F                  | + Python                  |
| `reporting`    | E, H               |                           |
| `extranet`     | G                  |                           |
| `gestion`      | F, G               | mandats repris            |
| `staging`      | imports uniquement | jamais en prod long terme |

Table sans usage prévu dans le §5 → erreur de modèle ; table sans code à la recette → **trou fonctionnel**.

---

## 13. Comment l’équipe (et l’agent) utilise ce plan

1. **Choisir la vague en cours** (aujourd’hui : finir **A**, puis **B**).
2. **Pour chaque feature :** identifier l’exigence CDC, les tables §5, l’écran prototype, les fonctionnalités `securite.fonctionnalite`, la porte de sortie de la vague.
3. **Implémenter API d’abord** (contrat OpenAPI), puis UI, puis test scénario.
4. **Mettre à jour** `docs/TRACABILITE_CDC.md` (créé avec la première feature vague B) — statut : non démarré / en cours / recette / prod.
5. **Ne pas anticiper** les vagues suivantes sans feature flag (ex. pas d’écriture compta avant schémas validés).

---

## 14. Prochaines actions immédiates (26 novembre 2026)

1. ~~Finaliser vague A : séances + squelette menus~~ — fait ; module d’administration lot 0 complet. Vague B en cours : portefeuille en lecture, suspens, cotation, instruments, tableau d’amortissement, barre des raccourcis, marchés boursiers, sociétés et apporteurs d’affaires, listes de valeurs, tables de référence, calendriers, cours de change, paramètres SDB, groupes clients, Portefeuille SDB et sécurité des accès (stratégie de mot de passe, plages d’adresses) faits : la vague B est terminée et sa porte de sortie franchie (§6) ; les règles de frais par marché suivent les ordres (D). Vague C ouverte : chaîne opération, validation, mouvements. Première tranche faite le 29 novembre 2026 : apports et retraits de liquidités, de la saisie à la pièce comptable (§6, Vague C). Faites le 30 novembre 2026 : extourne d’un mouvement validé ; autres mouvements, frais et revenus, unitaires ou par lot (Q-45) ; éditions : journal, situation des versements et retraits, reçu de caisse (EXF-143, Q-46). Remise de chèque différée (jamais utilisée dans Atlantis). Fait le 30 novembre 2026 : virement espèce interne (EXF-145, Q-47) ; banque d’un chèque ou d’un virement choisie dans la liste et reliée à son compte 52 par la comptabilité (Q-41). Ordres de virement bancaire (EXF-146) livrés puis désactivés le même jour : établis par la comptabilité, repris en E (Q-48). Fait le 30 novembre 2026 : suspension, levée de suspension et clôture de compte, avec l’attestation de clôture (EXF-138, Q-49). Fait le 30 novembre 2026 : demandes d’ouverture de compte, de la saisie à l’ouverture du compte, étude par la conformité et validation par le middle office (EXF-120 à EXF-124, Q-50). Fait le 1er décembre 2026 : dossier client et pièces jointes des clients, comptes, demandes d'ouverture et opérations, pièces exigées contrôlées à l'ouverture (EXF-134, EXF-230, EXF-231, RGM-025, Q-51). Fait le 1er décembre 2026 : documents remis aux clients sur une charte nouvelle (EXF-135, Q-52) ; notifications internes et alertes bloquantes (EXF-310, Q-18, Q-53). La porte de sortie C est franchie (§6). Vague D ouverte le 2 décembre 2026 : ordres de bourse, exécutions saisies ou importées (format provisoire) et transactions dénouées ; la porte de sortie D est franchie (§6, Vague D). Fait le 3 décembre 2026 : marché primaire et adjudications, transferts et titres privés, transactions sur dossier, gré à gré, marché monétaire, nantissements, successions, imports de cours et de mouvements d’espèces, rapprochement avec le dépositaire (Q-58 à Q-69). Fait le 7 décembre 2026 : éditions des ordres de bourse, carnets, ordres exécutés, fiche de demande d'ordre, avis d'opéré et bordereau de règlement-livraison (EXF-160, EXF-164, Q-70). Fait le 7 décembre 2026 : alertes d’échéance planifiées ALR-035, ALR-036, ALR-037, ALR-072 (Q-71). Suivant en D : groupes d’ordres, dépôts à terme.
2. ~~Rédiger `docs/MATRICE_DROITS_V1.md`~~ — ébauche faite ; à compléter à chaque module.
3. Créer package ou route `app/extranet` (vide) avec auth séparée — pour cadrage infra.
4. Définir contrat OpenAPI `app/api/openapi.yaml` par module.
5. Ajouter job minimal `message_sortant` (lecture file + simulation émission).
6. Tenir `QUESTIONS_OUVERTES_BEKO.md` à jour à chaque contournement temporaire.

---

_Document maintenu par l’équipe projet. Toute décision d’architecture divergente du CDC doit être tracée dans `QUESTIONS_OUVERTES_BEKO.md` (section 9 ou écarts Q-34)._
