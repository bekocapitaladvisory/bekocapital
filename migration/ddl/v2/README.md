# DDL BEKO — version 2, lots 0 à 6

Scripts SQL Server qui créent la base **`Beko`** selon `docs/MODELE_DONNEES_V2.md` : 191 tables, soit les 51 tables du lot 0, les 65 tables du lot 1 (dont l'annexe technique du 25 novembre 2026), les 15 tables du lot 2, les 9 tables du lot 3, les 8 tables du lot 4, les 26 tables du lot 5 (dont 7 tables comptables créées avec le lot 1) et les 17 tables du lot 6, plus huit vues de contrôle. Tous les lots du modèle sont écrits.

Elle remplace la version 1 (40 tables, base `BekoPhase1`), dont les scripts et la base ont été retirés le 23 novembre 2026. La base Atlantis restaurée (`AtlantisBeko`) n'est jamais touchée.

## Utilisation

```bash
cd migration
docker compose up -d
./ddl/v2/apply.sh          # crée la base Beko et ses tables
./ddl/v2/test.sh           # 338 essais des règles portées par le schéma ; ne conserve aucune donnée
node ddl/v2/check-ddl.mjs  # compare le DDL au modèle (tables et colonnes)
```

`apply.sh` s'arrête à la première erreur et ne se rejoue pas sur une base déjà créée. Pour repartir de zéro : `./ddl/v2/drop.sh`, qui supprime la base `Beko` **et les données qu'elle contient**.

Le mot de passe par défaut des scripts est celui du conteneur de développement ; `BEKO_SQL_PASSWORD` le remplace.

## Fichiers

| Fichier | Contenu | Tables |
|---|---|---|
| `00_base.sql` | Base `Beko` et ses douze schémas | — |
| `10_lot0_securite.sql` | Utilisateurs, profils, fonctionnalités, périmètres, mots de passe, connexions, notifications | 10 |
| `11_lot0_referentiel.sql` | Devises, pays, calendriers, marchés, listes, établissement, agences, paramètres, sociétés, catégories de compte | 24 |
| `12_lot0_tarification.sql` | Types d'opération, commissions, barèmes, taux fiscaux, formules | 6 |
| `13_lot0_seance_audit.sql` | Séance, audit, historique des modifications, politique de validation, traitements, `staging.*` | 10 |
| `14_lot0_notifications.sql` | Notifications : nature (`A_TRAITER`, `INFORMATION`, `ALERTE`), criticité, code de la règle ALR (obligatoire pour une alerte), lue le, traitée le ; index de la boîte et par objet (EXF-310, Q-18) ; rejouable | — |
| `20_lot1_tiers_clients.sql` | Tiers, clients, pièces, KYC, intervenants, émetteurs, documents | 16 |
| `21_lot1_titres.sql` | Titres et leurs variantes, émissions, tableaux d'amortissement, cours, valeurs liquidatives, change | 11 |
| `22_lot1_echange.sql` | Formats de fichier, lots d'import et leurs lignes | 3 |
| `27_lot1_annexe_technique.sql` | Catalogue d'alertes ALR, flux FLX, modes de détention DET (annexe BEKO du 25 novembre 2026) | 4 |
| `28_lot1_ouverture_compte.sql` | Demande d'ouverture : compte proposé, origine des fonds, taux propres, profil et comptes bancaires (JSON), envoi et validation (EXF-120 à EXF-124) ; rejouable | — |
| `29_lot1_documents.sql` | Pièces jointes : type MIME, retrait motivé (`retire_le`, `retire_par`, `motif_retrait`), entités admises, index par entité, version corrigée liée à la précédente (`id_document_precedent`) ; trigger `TR_document_archive` (ni suppression ni modification, retrait seul) (EXF-230, EXF-231, EXD-016) ; rejouable | — |
| `23_lot1_tenue_comptes.sql` | Comptes titres et espèces, demandes d'ouverture, profils, contrôles de séance | 11 |
| `24_lot1_tenue_operations.sql` | Opérations, frais, règlements, validation, mouvements, blocages, positions, photographies, virements, suspens | 18 |
| `25_lot1_divers.sql` | Revues KYC, simulations | 2 |
| `26_lot1_compta.sql` | Plan comptable, journaux, périodes, schémas, écritures | 7 |
| `30_lot2_marche.sql` | Ordres, exécutions, transactions, souscriptions, adjudications, transferts de titres, transactions sur dossier, nantissements | 15 |
| `40_lot3_evenements_facturation.sql` | Événements sur valeurs et leur détail par porteur, vue du contrôle d'égalité, succession, campagnes de facturation, factures, calcul quotidien des droits de garde, exonérations | 9 |
| `41_lot3_interets_coupons.sql` | Taux d'intérêt créditeur (société ou compte, datés), calculs mensuels d'intérêts et leurs lignes par compte ; lien de l'événement sur valeur avec son opération de circuit et sa banque (Q-55, Q-56). Rejouable | 3 |
| `50_lot4_restitution.sql` | Résumé de séance et ses lignes, bibliothèque d'états et leurs paramètres, éditions archivées, modèles de courriel, envois et destinataires | 8 |
| `60_lot5_conformite_finance.sql` | Affectations comptables, lots d'export, règles et vues de contrôle de la comptabilité ; listes de sanctions, éléments de risque, scénarios, filtrage, évaluation du risque, alertes et leur dossier, déclarations de soupçon, surveillance, interdictions d'opérer, initiés ; courbes des taux, écarts par émetteur, prix théoriques | 19 |
| `70_lot6_ouverture.sql` | Relevés externes et leurs lignes, ancienneté des suspens ; placements en dépôt à terme et leurs remboursements ; messages sortants ; accès au portail, droits sur les comptes, demandes en ligne, alertes, foire aux questions, lexique, messagerie ; fonds gérés, ordres de souscription et de rachat, calcul de valeur liquidative et son inventaire, mandats. Pose les clés étrangères attendues par les lots 1 et 2 | 17 |
| `90_donnees_techniques.sql` | Devise `XAF`, types d'opération `REGUL_REPRISE` et `REGUL_MANUELLE`, les onze profils du cahier des charges (§3.1), et les droits de l'application déjà livrés (`ADMIN.*`, `SEANCE.*`, voir `docs/MATRICE_DROITS_V1.md`). Rejouable | — |
| `test-contraintes.sql`, `test.sh` | Essais du schéma | — |
| `check-ddl.mjs` | Contrôle du DDL contre le modèle | — |

## Règles portées par le schéma

Ces règles sont refusées par la base elle-même, quelle que soit l'application qui écrit. Chacune est essayée par `test.sh`.

| Règle | Mécanisme |
|---|---|
| Une seule séance ouverte à la fois (RGM-010) | Index unique filtré sur `tenue.seance` |
| Un mouvement ne se modifie ni ne se supprime ; l'opération se contre-passe (RGM-033) | Déclencheurs sur `tenue.mouvement_titre` et `tenue.mouvement_especes` |
| Le journal d'audit ne se modifie pas (EXD-034) | Déclencheurs sur `securite.evenement_audit` et `securite.historique_modification` |
| Une opération n'est contre-passée qu'une fois | Index unique filtré sur `tenue.operation.id_operation_contrepassee` |
| Un fichier ou un envoi rejoué ne crée pas de doublon (EXI-012) | Index unique filtré sur `tenue.operation.cle_idempotence` |
| Un forçage a un auteur | Contrainte sur `tenue.operation` |
| Une ligne par nature de frais et par opération | Unicité sur `tenue.operation_frais` |
| Un seul tableau d'amortissement validé par titre | Index unique filtré sur `referentiel.titre_tableau_amortissement` |
| Une seule devise système (DEC-11) | Index unique filtré sur `referentiel.devise` |
| Une ligne d'écriture est au débit ou au crédit, jamais les deux | Contrainte sur `compta.ecriture_ligne` |
| Un suspens désigne un compte et un écart | Contraintes sur `tenue.rapprochement_suspens` |
| La quantité exécutée d'un ordre ne dépasse pas la quantité de l'ordre ; la quantité restante en découle (RGM-054) | Contrainte et colonne calculée sur `marche.ordre` |
| L'historique d'un ordre ne se modifie pas (RGM-130) | Déclencheur sur `marche.ordre_evenement` |
| Une exécution annoncée deux fois par le marché sous la même référence ne crée pas de doublon (EXI-012) | Index unique filtré sur `marche.execution` |
| Une opération ne comptabilise qu'un objet métier de chaque nature | Unicité ou index unique filtré sur `id_operation` dans `marche.transaction_titre`, `marche.execution`, `marche.souscription_ligne`, `marche.transfert_titre_ligne`, `marche.transaction_dossier_ligne` |
| Un transfert interne a deux comptes distincts, un transfert sortant un compte source, un transfert entrant un compte de destination | Contrainte sur `marche.transfert_titre` |
| Le cédant d'une transaction sur dossier n'est pas l'acquéreur | Contrainte sur `marche.transaction_dossier` |
| Une mainlevée n'est pas antérieure au nantissement | Contrainte sur `marche.nantissement` |
| Un remboursement d'échéance désigne son échéance ; une échéance n'est réglée que par un événement non annulé (EXF-183) | Contrainte et index unique filtré sur `tenue.evenement_valeur` |
| Un porteur n'a qu'une ligne par événement ; une opération ne comptabilise qu'une ligne ; une ligne en attente n'a pas d'opération | Unicité, index unique filtré et contrainte sur `tenue.evenement_valeur_detail` |
| Un compte n'a qu'un dossier de succession non annulé ; un partage prononcé a sa date (EXF-177) | Index unique filtré et contraintes sur `marche.succession` |
| Les quotes-parts des ayants droit d'une succession ne dépassent pas 100 % | Déclencheur sur `marche.succession_ayant_droit` |
| Un avoir désigne la facture qu'il corrige ; le TTC d'une facture est son HT plus sa TVA (RGM-064) | Contraintes sur `compta.facture` |
| Une campagne ne facture un compte qu'une fois ; une opération ne règle qu'une facture (EXF-370) | Index uniques filtrés sur `compta.facture` |
| Une rubrique n'apparaît qu'une fois sur une facture | Unicité sur `compta.facture_ligne` |
| Un seul calcul de droits de garde par séance, compte et titre ; son total est la somme de ses rubriques ; « facturé » découle de la facture désignée (RGM-120) | Unicité, contrainte et colonne calculée sur `compta.droit_garde_journalier` |
| Une exonération désigne la cible que son type annonce (RGM-065) | Contrainte sur `compta.exoneration_facturation` |
| Une séance n'a qu'un résumé ; un résumé validé a sa date de validation, un résumé généré n'en a pas (EXF-102) | Unicité et contrainte sur `tenue.seance_resume` |
| Les lignes d'un résumé validé ne s'ajoutent, ne se modifient ni ne se suppriment ; annuler la validation les rouvre (RGM-013) | Déclencheur sur `tenue.seance_resume_ligne` |
| Une ligne n'apparaît qu'une fois dans un résumé | Unicité sur `tenue.seance_resume_ligne` |
| Un état a un code unique ; un paramètre n'apparaît qu'une fois par état et son type est une date, un nombre ou un texte (EXF-260) | Unicités et contrainte sur `reporting.etat` et `reporting.etat_parametre` |
| Une édition archivée ne se modifie ni ne se supprime ; elle a un auteur, un fichier et une empreinte ; un fichier n'appartient qu'à une édition (CNF-004, EXD-036) | Déclencheur, colonnes obligatoires et unicité sur `reporting.edition` |
| Un état n'a qu'un modèle de courriel ; un modèle a un objet ou un message (RGM-076) | Index unique filtré et contrainte sur `reporting.mail_modele` |
| Un envoi est public, privé ou de diffusion ; son statut est celui d'un panneau de la messagerie (EXF-270) | Contraintes sur `reporting.mail` |
| Un compte n'est destinataire qu'une fois d'un envoi ; seul un destinataire servi porte une date d'envoi (RGM-077) | Index unique filtré et contrainte sur `reporting.mail_destinataire` |
| Une pièce comptable s'écrit dans une période ouverte, à une date de cette période ; une période est ouverte ou clôturée (EXF-250) | Déclencheur sur `compta.ecriture_entete`, contrainte sur `compta.periode_comptable` |
| Une pièce est validée, ou exportée par un lot d'export désigné ; les lignes d'une pièce exportée ne s'ajoutent, ne se modifient ni ne se suppriment | Contrainte sur `compta.ecriture_entete`, déclencheur sur `compta.ecriture_ligne` |
| Un lot d'export validé a son valideur et sa date ; un lot annulé a sa date d'annulation | Contraintes sur `compta.export_ecriture` |
| Un axe comptable (type de personne, type de titre, catégorie de titre, société) n'a qu'un compte par valeur, résidence et date (EXF-251) | Contrainte et unicité sur `compta.affectation_comptable` |
| Une alerte affectée a son destinataire ; une alerte classée ou déclarée a sa date de clôture, les autres n'en ont pas (EXF-242) | Contraintes sur `conformite.alerte` |
| Le dossier d'une alerte ne se modifie ni ne se supprime ; une décision dit laquelle (classement ou déclaration) ; une pièce désigne son document (EXF-242) | Déclencheur et contraintes sur `conformite.alerte_traitement` |
| Une déclaration de soupçon transmise a sa date et son déclarant (EXF-240) | Contrainte sur `conformite.declaration_soupcon` |
| Une correspondance de filtrage confirmée ou écartée a son auteur et sa date ; une personne inscrite n'apparaît qu'une fois par filtrage | Contrainte et unicité sur `conformite.filtrage_resultat` |
| Une version de liste de sanctions n'est reçue qu'une fois | Unicité sur `conformite.liste_sanction` |
| Un pays à risque désigne sa fiche pays, une fonction ou un secteur à risque porte une valeur ; un même élément n'est inscrit qu'une fois par date | Contrainte et index uniques filtrés sur `conformite.element_risque` |
| Un client n'a qu'une surveillance en cours ; une évaluation du risque par client et par jour, au niveau faible, moyen ou élevé | Index unique filtré sur `conformite.client_surveillance`, unicité et contrainte sur `conformite.evaluation_risque` |
| Une interdiction d'opérer vise un type d'opération ou toutes les opérations, une fois par date ; un initié n'est inscrit qu'une fois par titre et par date | Unicités sur `conformite.interdiction_operation` et `conformite.initie` |
| Une courbe Svensson porte ses deux paramètres supplémentaires, une courbe Nelson-Siegel ne les porte pas ; les paramètres d'échelle sont positifs (RGM-127, RGM-128) | Contraintes sur `valorisation.courbe` |
| Une seule courbe validée par date et par type ; une courbe validée a son valideur | Index unique filtré et contrainte sur `valorisation.courbe` |
| Un point du modèle par maturité, un rendement observé par titre | Index uniques filtrés sur `valorisation.courbe_point` |
| Un seul prix validé par titre et par séance (RGM-073) ; un prix de modèle désigne sa courbe, un prix saisi son auteur ; le prix plein est le prix pied de coupon plus le coupon couru (RGM-123) | Index unique filtré et contraintes sur `valorisation.prix_theorique` |
| Un émetteur n'a qu'un écart de taux par date | Unicité sur `valorisation.spread_emetteur` |
| Un relevé rapproché a son auteur ; un fichier importé ne donne qu'un relevé (EXF-223, EXI-012) | Contrainte et index unique filtré sur `tenue.releve_externe` |
| Une ligne de relevé porte une quantité ou un montant ; une ligne concordante n'a pas d'écart, une ligne en écart en a un ; l'écart est calculé | Contraintes et colonnes calculées sur `tenue.releve_externe_ligne` |
| Les lignes d'un relevé rapproché ou annulé ne s'ajoutent, ne se modifient ni ne se suppriment (EXF-222) | Déclencheur sur `tenue.releve_externe_ligne` |
| Un suspens né d'un relevé désigne ce relevé, et une ligne de ce relevé s'il en désigne une ; un suspens de reprise n'en désigne pas | Contrainte et clé étrangère composée sur `tenue.rapprochement_suspens` |
| Un placement en dépôt à terme validé a son opération et son valideur, un placement en attente n'a pas d'opération ; l'échéance suit le début ; le titre est un dépôt à terme (EXF-292) | Contraintes et clé étrangère vers `referentiel.titre_dat` sur `marche.placement_dat` |
| Un placement ne prolonge qu'un placement, et pas lui-même ; une opération ne comptabilise qu'un placement | Index uniques filtrés et contrainte sur `marche.placement_dat` |
| Un remboursement porte du capital ou des intérêts ; il ne vise qu'un placement validé ; le capital remboursé ne dépasse pas le montant placé | Contraintes et déclencheur sur `marche.placement_dat_remboursement` |
| Un message sortant a un contenu ou un document ; émis, il a sa date d'émission ; acquitté, sa date d'acquittement ; rejoué avec la même clé, il n'est pas émis deux fois (EXI-011, EXI-012) | Contraintes et index unique filtré sur `echange.message_sortant` |
| Un accès actif au portail a la double authentification et le moyen de la recevoir, et a été ouvert par le back office (EXN-020, EXF-283) | Contraintes sur `extranet.compte_acces` |
| Un accès ne reçoit qu'un profil extranet, une fois par compte | Déclencheur et unicité sur `extranet.acces_compte` |
| Une demande en ligne ne porte que sur un compte que l'accès peut voir ; son contenu est du JSON ; rejouée, elle n'est reçue qu'une fois (EXT-036) | Clé étrangère composée, contrainte et unicité sur `extranet.demande_client` |
| Une demande n'est intégrée ou rejetée que par un utilisateur du back office ; intégrée, elle désigne l'objet créé ; rejetée, elle a son motif (RGM-078) | Contraintes sur `extranet.demande_client` |
| Une demande en ligne ne donne qu'un ordre de bourse | Index unique filtré sur `marche.ordre.id_demande_client` |
| Une alerte client désigne un type d'alerte connu, sur un compte que l'accès peut voir, une fois par titre ; le seuil bas ne dépasse pas le seuil haut | Clés étrangères, unicité et contrainte sur `extranet.abonnement_alerte` |
| Une question, une expression n'existe qu'une fois par langue (EXF-282) | Unicités sur `extranet.faq` et `extranet.lexique` |
| Un message envoyé ne se modifie ni ne se supprime, seule sa date de lecture se pose ; un message du back office a son auteur | Déclencheur et contrainte sur `extranet.message` |
| Un fonds liquidé a sa date de liquidation | Contrainte sur `gestion.opcvm` |
| Un ordre de souscription ou de rachat porte sur un fonds ; validé, il a ses parts, sa valeur liquidative, sa date et son opération (RGM-070) ; une opération ne comptabilise qu'un ordre | Clé étrangère vers `referentiel.titre_opcvm`, contraintes et index unique filtré sur `gestion.ordre_souscription_rachat` |
| Un seul calcul de valeur liquidative validé par fonds et par séance ; l'actif net est l'actif brut moins les frais ; l'inventaire d'un calcul validé ou rejeté est figé (EXF-202) | Index unique filtré et contrainte sur `gestion.calcul_vl`, déclencheur sur `gestion.calcul_vl_ligne` |
| Un compte n'a qu'un mandat non résilié ; un mandat résilié a sa date de fin (EXF-136) | Index unique filtré et contrainte sur `gestion.mandat` |

## Conventions

- **Clés.** `id BIGINT IDENTITY`, clé primaire `PK_<table>`. Clés étrangères `FK_…`, unicités `UQ_…`, contrôles `CK_…`, valeurs par défaut `DF_…`, index `IX_…`, index uniques filtrés `UX_…`. Toutes les contraintes sont nommées.
- **Traçabilité.** `cree_le`, `cree_par`, `modifie_le`, `modifie_par` sur chaque table ; les tables en ajout seul ne portent que la création. Les acteurs métier (`valide_par`, `force_par`, `id_gestionnaire`…) sont des clés vers `securite.utilisateur`.
- **Reprise.** `legacy_id_atlantis` sur les tables qui ont une source Atlantis, avec `legacy_table_atlantis` quand plusieurs tables Atlantis alimentent la même table.
- **Types.** Montants `DECIMAL(18,4)` ; quantités, prix et cours `DECIMAL(18,6)` ; taux `DECIMAL(12,6)` ; codes `NVARCHAR(32)` ; codes de liste `NVARCHAR(64)`.
- **Sens.** `CREDIT` / `DEBIT` pour les mouvements, toujours avec un montant ou une quantité positifs.
- **Référentiels datés.** `date_debut`, `date_fin` ; une ligne sans `date_fin` est en vigueur.
- **Listes simples.** Stockées par leur code, sans clé étrangère : le domaine de `referentiel.liste_valeur` est fixé par la colonne.

## Ce qui n'est pas dans ce DDL

- **Les domaines de statut.** Les colonnes `statut` ne sont contraintes que là où le modèle donne les valeurs (séance, tableau d'amortissement, suspens, résumé de séance, envois par courriel et leurs destinataires, tables des lots 5 et 6). Les autres le seront quand les diagrammes d'état du CDC (RGM-130) seront transcrits.
- **Le secret de la double authentification et les sessions du portail.** Ils relèvent du composant d'authentification, pas de la base métier. `extranet.compte_acces` porte le mode choisi, les échecs consécutifs et le verrouillage.
- **Ratios réglementaires, portefeuilles modèles et mesure de performance des fonds et des mandats** (EXF-202). Ils attendent l'arbitrage ARB-02 sur la gestion d'actifs.
- **Les règles qui demandent un calcul.** Équilibre débit / crédit d'une pièce et écriture de chaque opération validée (RGM-075 : le schéma ne les impose pas, les vues `compta.v_ecriture_equilibre` et `compta.v_operation_sans_ecriture` les contrôlent), calcul des courbes et des prix (RGM-123 à RGM-128), déclenchement des alertes par les scénarios, solde suffisant, séparation saisie / validation, écriture dans la séance ouverte, somme des exécutions égale à la quantité exécutée de l'ordre, intégration d'une demande en ligne avant la création de son ordre (RGM-078 : la vue `extranet.v_ordre_sans_validation` liste les ordres dont la demande n'est pas intégrée par le back office, ou désigne un autre objet ou un autre compte ; elle doit rester vide), inventaire d'un calcul de valeur liquidative égal à son actif brut (vue `gestion.v_calcul_vl_controle`), conversion entre montant et nombre de parts à la valeur liquidative (RGM-070), verrouillage d'un accès après des échecs, une seule nature d'objet métier par opération, régénération d'un état à l'identique (CNF-004 : le schéma archive l'édition et son empreinte, c'est le générateur d'états qui doit reproduire le même fichier), égalité entre l'en-tête d'un événement sur valeur et la somme de ses lignes (RGM-061, RGM-122 : la vue `tenue.v_evenement_valeur_egalite` donne les écarts, l'application refuse de valider tant qu'ils ne sont pas nuls) : elles relèvent de l'application ou de procédures, pas de contraintes de table.
- **Les droits d'accès SQL** (rôles, comptes de service) et le chiffrement.
- **Les données.** Hors les lignes de `90_donnees_techniques.sql` (devise, type d'opération de reprise, onze profils), la base est vide. Le chargement depuis Atlantis est fait par `migration/etl/` (`./etl/run.sh --rebuild`).

## Décisions confirmées par BEKO le 14 novembre 2026

- **Liste des tables (D1).** La liste de tables du modèle est validée ; le DDL la suit. Une correction demandée plus tard se fait ici tant que la base n'est pas en production.
- **Schémas `conformite` et `echange` (D2).** Acceptés.
- **Tables comptables au lot 1 (D4).** Le modèle range `compta.*` au lot 5. Sept tables sont créées dès le lot 1 parce que RGM-075 interdit de valider une opération sans son écriture ; les écrans comptables viennent au lot 5.
- **Mode de détention (D7).** `mode_detention` reste sur `tenue.compte_titre` et `tenue.mouvement_titre`, facultatif et sans domaine de valeurs tant que BEKO n'a pas donné la liste des modes pratiqués (ARB-04).

## Points à faire confirmer

- **Nom `marche.transaction_titre`.** Le modèle nommait cette table `marche.transaction`. « Transaction » est un mot réservé de SQL Server : la table aurait dû être écrite entre crochets dans chaque requête. Le modèle a été corrigé.
- **Rubriques de facture.** Le modèle prévoyait une colonne `rubrique` en texte libre. Le barème repris d'Atlantis contient déjà les rubriques (droits de garde, ComVal, commission sur actifs, gestion sous mandat, commission de succès, tenue de compte) : la ligne de facture et l'exonération désignent donc un type de commission. À confirmer avec la documentation des frais (D8, QO-09).
- **Cible d'une exonération.** Le modèle prévoyait `type_cible` et `id_cible` sans clé étrangère. Le DDL porte une colonne par cible possible (compte, groupe, titre), chacune avec sa clé étrangère.
- **Droits de garde quotidiens à six décimales.** Un droit quotidien est une fraction de franc ; à quatre décimales, l'arrondi pèserait sur le cumul de la période.
- **Modèle de courriel sans état.** Le modèle prévoyait un modèle de courriel par état. Atlantis a aussi des messages sans état joint (codes d'accès à l'extranet, anniversaire) : `reporting.mail_modele` porte donc un code et un libellé, et `id_etat` y est facultatif.
- **Colonnes ajoutées au lot 4.** `tenue.seance_resume.genere_par` ; `ordre` sur la ligne de résumé et sur l'état ; `reporting.mail.parametres` (valeurs des paramètres de l'état joint) ; `reporting.mail_destinataire.tentatives` (relances, RGM-077).
- **Statuts du résumé et des envois.** Résumé : `GENERE`, `VALIDE`. Envoi : `EN_ATTENTE`, `EN_COURS`, `ENVOYE`, `NON_ENVOYE`, `ANNULE`. Destinataire : `EN_ATTENTE`, `ENVOYE`, `ECHEC`, `ANNULE`. Ces valeurs suivent les panneaux d'EXF-270 et les actions d'EXF-102 ; à confirmer.
- **Statuts du lot 5.** Pièce comptable : `BROUILLON` (pièce manuelle seulement), `VALIDEE`, `EXPORTEE`. Période : `OUVERTE`, `CLOTUREE`. Lot d'export : `EN_ATTENTE`, `VALIDE`, `ANNULE`. Alerte : `NOUVELLE`, `AFFECTEE`, `EN_ANALYSE`, `CLASSEE`, `DECLAREE`. Déclaration de soupçon : `BROUILLON`, `TRANSMISE`, `ANNULEE`. Correspondance de filtrage : `EN_ATTENTE`, `CONFIRMEE`, `ECARTEE`. Niveau de risque : `FAIBLE`, `MOYEN`, `ELEVE`. Courbe : `CALCULEE`, `VALIDEE`, `REJETEE`. Prix : `CALCULE`, `VALIDE`, `REJETE`. Ces valeurs suivent EXF-240, EXF-242, EXF-250 et EXF-213 ; à confirmer par le responsable conformité (DEC-14) et les référents métier.
- **Pièce comptable : née d'une opération, ou manuelle.** La pièce née d'une opération naît validée, avec l'opération (RGM-075) ; elle ne se corrige que par la contre-passation de l'opération. BEKO a demandé le 23 novembre 2026 de pouvoir saisir une écriture manuelle (Q-15). `compta.ecriture_entete` porte donc une `origine` (`OPERATION`, `MANUELLE`) et, pour la pièce manuelle, `saisi_par`, `valide_par`, `valide_le` et `id_ecriture_contrepassee`. Une pièce manuelle naît au statut `BROUILLON`, sans opération, avec un libellé ; ses lignes se modifient tant qu'elle est en brouillon. Elle est validée par un autre utilisateur que celui qui l'a saisie, et seulement avec au moins deux lignes et un total débit égal au total crédit (`TR_ecriture_entete_manuelle`). Validée, ses lignes sont figées et elle ne revient pas en brouillon : elle se corrige par une pièce de contre-passation. Seule une pièce manuelle peut être en brouillon.
- **Barème de frais.** Taux en pourcentage. Tranche : `montant_min` inclus, `montant_max` exclu, plafond facultatif. `periodicite` : `A_L_EXECUTION`, `MENSUELLE`, `TRIMESTRIELLE`, `SEMESTRIELLE`, `ANNUELLE`. Une ligne de groupe ou de compte à zéro exonère ce groupe ou ce compte.
- **Profils du cahier des charges.** Les onze rôles du §3.1 sont des données techniques : l'administrateur les attribue aux utilisateurs (Q-20). Ils sont créés sans droit ; la matrice des droits par écran et par action (EXF-022, QO-08) est à produire en conception. Les profils repris d'Atlantis restent en base comme historique.
- **Opérations reprises et RGM-075.** Atlantis n'a jamais produit d'écriture : les opérations reprises n'en ont pas, et `compta.v_operation_sans_ecriture` ne contrôle que les opérations validées dans BEKO. À confirmer avec la comptabilité de BEKO : l'historique comptable reste dans le logiciel comptable actuel.
- **Axes d'affectation comptable.** Type de personne, type de titre, catégorie comptable de titre, société, avec un compte distinct pour les résidents et les non-résidents si besoin. Les axes viennent des écrans Atlantis, où aucun compte n'est affecté ; à revoir quand BEKO aura fourni son plan comptable (QO-05).
- **Colonnes ajoutées au lot 5.** Le modèle a été complété à l'écriture du DDL (détail de la personne inscrite sur une liste, paramètres d'un scénario, affectation et clôture d'une alerte, document d'un traitement, auteur des décisions, paramètres de Svensson, source et validation d'un prix) ; le §5 du modèle porte la liste à jour.
- **Quatre tables ajoutées au lot 6.** La liste validée comptait 13 tables pour le lot 6 ; le DDL en crée 17. `marche.placement_dat_remboursement` : un placement se rembourse en plusieurs fois et Atlantis a un formulaire « Remboursement DAT » ; les colonnes `capital_rembourse` et `interets_payes` du placement y sont passées. `extranet.faq` et `extranet.lexique` : EXF-283 demande qu'ils soient administrés depuis le back office. `extranet.message` : messagerie sécurisée d'EXF-281.
- **Ordre de souscription ou de rachat rattaché à la fiche du fonds.** Le modèle prévoyait `id_opcvm`. L'ordre désigne `id_titre` (`referentiel.titre_opcvm`) : un client peut souscrire à un fonds que la société distribue sans le gérer. `gestion.opcvm` ne sert qu'aux fonds dont la société calcule la valeur liquidative (ARB-02).
- **Objet créé par une demande en ligne.** Le modèle prévoyait `id_ordre`. Une demande peut aussi créer une souscription, un virement ou un transfert : la demande porte `type_entite` et `id_entite`, et l'ordre de bourse garde `id_demande_client`.
- **Suspens né d'un relevé.** `tenue.rapprochement_suspens` reçoit `id_releve_externe` en plus de `id_releve_externe_ligne` : une position que BEKO tient et que le relevé n'annonce pas n'a pas de ligne.
- **Alerte client à seuils.** Le modèle prévoyait une `valeur`. La table porte un seuil bas et un seuil haut, en montant et en taux, comme la table Atlantis `CompteAlerteParametre`.
- **Mandat et mode de gestion.** BEKO a répondu le 19 novembre 2026 que la « Gestion Privée » d'Atlantis n'est pas la « Gestion sous mandat » du CDC (RGM-023) et qu'elle veut trois modes : gestion privée, gestion libre, gestion sous mandat (`docs/QUESTIONS_OUVERTES_BEKO.md`, Q-27). Le mode de gestion est une liste de valeurs : le troisième mode n'a demandé aucun changement de schéma. La reprise ne crée plus de mandat ; `gestion.mandat` attend la liste des comptes sous mandat et leurs conventions. Rien dans le schéma ne lie le mode de gestion du compte à l'existence d'un mandat : l'application devra le tenir, ainsi que la restriction de consultation des portefeuilles en gestion privée.
- **Statuts du lot 6.** Relevé : `RECU`, `RAPPROCHE`, `ANNULE`. Ligne de relevé : `A_RAPPROCHER`, `CONCORDANT`, `ECART`, `NON_IDENTIFIE`. Placement : `EN_ATTENTE`, `VALIDE`, `REMBOURSE`, `ANNULE`. Message sortant : `A_EMETTRE`, `EMIS`, `ACQUITTE`, `REJETE`, `ECHEC`, `ANNULE`. Accès : `EN_ATTENTE`, `ACTIF`, `SUSPENDU`, `FERME`. Demande : `RECUE`, `EN_CONTROLE`, `INTEGREE`, `REJETEE`, `ANNULEE`. Ordre de souscription ou de rachat : `EN_ATTENTE`, `EN_COURS`, `VALIDE`, `ANNULE` (EXF-200). Calcul de valeur liquidative : `CALCULE`, `VALIDE`, `REJETE`. Mandat : `ACTIF`, `SUSPENDU`, `RESILIE`. À confirmer par les référents métier.
- **Questionnaire de profil et virement interne (Q-32, propositions retenues le 23 novembre 2026).** `tenue.compte_profil_investissement` reçoit `tranche_chiffre_affaires`, `peut_epargner`, `montant_epargne` (positif ou nul) et `activite_notions_financieres`. `tenue.virement_interne` reçoit `numero`, `valide_par` et `valide_le` (les deux ensemble ou aucun) ; `tenue.virement_interne_ligne` reçoit `id_societe`, la banque du bénéficiaire. Cinq essais.
- **Régularisation manuelle (décision de BEKO du 25 novembre 2026).** Type d'opération `REGUL_MANUELLE`, saisissable : correction d'un solde ou d'une position par le personnel. Le trigger `tenue.TR_operation_regularisation_manuelle` refuse de la valider sans motif (`libelle`) et sans une étape de validation signée par un autre utilisateur que son auteur ; la politique de validation demande le rôle middle office. Cinq essais.
- **Mots de passe et droits (lot 0).** `securite.historique_mot_de_passe` garde les empreintes successives (refus des cinq derniers, Q-21). `90_donnees_techniques.sql` crée les huit droits d'administration de la nouvelle application et leur attribution initiale aux rôles administrateur système, équipe informatique et auditeur.
- **Essais.** `test.sh` joue 338 essais sur une base chargée et 337 sur une base vide : l'essai de la clé entre simulation et ligne de souscription a besoin d'une simulation existante.
