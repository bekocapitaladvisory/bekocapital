# Plateforme BEKO

Application qui remplace Atlantis, conforme au cahier des charges (CDC v1.0) et au modèle de données de `migration/ddl/v2`. Elle travaille sur la base SQL Server `Beko`.

| Dossier       | Rôle                                                      | Technologie                            |
| ------------- | --------------------------------------------------------- | -------------------------------------- |
| `api/`        | Services, sécurité, règles métier, accès à la base        | Node.js 22, TypeScript, Fastify, mssql |
| `web/`        | Écrans de l'intranet                                      | React, TypeScript, Vite                |
| `simulation/` | Simulations de prix et approximations, appelées par l'API | Python, FastAPI                        |

`prototype/` reste la maquette de référence des écrans ; il n'est pas utilisé par l'application.

## Démarrer en développement

Prérequis : la base `Beko` chargée (`migration/ddl/v2/apply.sh` puis `migration/etl/run.sh --rebuild`).

```sh
npm install                         # à la racine
cp app/api/.env.example app/api/.env  # puis renseigner DB_PASSWORD et JWT_SECRET
npm run dev:api                     # http://127.0.0.1:3000
npm run dev:web                     # http://localhost:5173
```

Service de simulation :

```sh
cd app/simulation
python3 -m venv .venv && .venv/bin/pip install -e '.[dev]'
.venv/bin/uvicorn beko_simulation.main:app --host 127.0.0.1 --port 8000
```

Tests : `npm test` (API) et `app/simulation/.venv/bin/pytest -q`. Quand `app/api/.env` existe, `npm test` joue aussi les essais d'intégration de `app/api/test/integration/` sur la base `Beko` : chacun travaille dans une transaction annulée à la fin, la base reste telle que la reprise l'a laissée.

`GET /api/sante` indique l'état de la base et du service de simulation (`SIMULATION_URL`). Bourse › Pricing et courbe des taux en dépend : sans lui, calibrage et prix répondent « service de calcul indisponible ». L'essai `vague-f-pricing.test.ts` lance le service lui-même (port 8765) ; il est sauté si `app/simulation/.venv` manque.

## Démonstration en ligne

Pour l'équipe, pendant le développement (Q-91) : l'application web sur Vercel (projet relié au dépôt GitHub, dossier `app/web`, redéployée à chaque envoi sur `main`), l'API, SQL Server et le service de calcul sur Fly.io (`beko-capital-api`, `beko-capital-sql`, `beko-capital-simulation`, région `fra`). Vercel renvoie `/api` vers l'API (`app/web/vercel.json`) : le cookie de session reste sur le domaine de l'application. La base en ligne est une copie anonymisée de la base locale ; aucun courriel ne part.

```sh
fly auth login
deploy/deployer-api.sh                              # nouvelle version de l'API
deploy/deployer-simulation.sh                       # nouvelle version du service de calcul (app/simulation)
deploy/executer-sql.sh migration/etl/NN_x_beko.sql  # nouvelle migration, sans toucher aux données en ligne
deploy/pousser-base.sh                              # remplace la base en ligne par une copie anonymisée de Beko
```

`pousser-base.sh` efface ce que l'équipe a saisi en ligne. Les secrets (`MSSQL_SA_PASSWORD`, `DB_PASSWORD`, `JWT_SECRET`) ne sont que chez Fly : `fly secrets list -a beko-capital-api`.

## Où placer le code

API (`app/api/src`) :

- `app.ts` assemble le serveur ; il n'y a pas de route dedans.
- `routes/<domaine>.ts` déclare les routes d'un domaine : schéma de saisie, droit exigé (`exiger('…')`), appel au service. Chaque nouveau module s'ajoute à la liste de `routes/index.ts`.
- Les règles métier et le SQL vivent dans les services du domaine : `administration/`, `securite/`, `tenue/`, `noyau/`.
- `http/` regroupe la session et les gardes de droits (`session.ts`), les schémas de saisie communs (`schemas.ts`) et la traduction des erreurs (`erreurs.ts`).
- Tout droit exigé doit exister dans `migration/ddl/v2/90_donnees_techniques.sql`. `test/routes.test.ts` refuse une route sans garde ou un code de droit inconnu.

Web (`app/web/src`) : `api/` porte le client HTTP (`client.ts`) et les types renvoyés par l'API, un fichier par domaine, réexportés par `api/index.ts` ; `components/` les éléments partagés (pagination, historique, filtres dans l'adresse) ; `pages/<domaine>/` les écrans d'un domaine.

Styles (`app/web/src/styles`) : `index.css` importe les feuilles dans l'ordre de la cascade. Les jetons de la charte (couleurs, dégradés, ombres) sont dans `fondations/tokens.css` ; un élément réutilisé va dans `composants/`, un style propre à un écran dans `pages/`. Une nouvelle feuille s'importe dans `index.css` avant `layout/responsive.css`.

## Premier administrateur

Aucun mot de passe n'est repris d'Atlantis : chaque compte reçoit un mot de passe provisoire à changer à la première connexion. Le premier se donne depuis le serveur :

```sh
npm run mot-de-passe-provisoire -w app/api -- <login>
npm run mot-de-passe-provisoire -w app/api -- <login> --creer "<nom>" --profil ADMIN_SYSTEME
```

Ensuite, un administrateur attribue les mots de passe provisoires depuis l'écran Utilisateurs et rôles. Personne ne peut le faire pour son propre compte, ni modifier ses propres rôles.

## Sécurité (lot 0)

- Politique de mot de passe active de `securite.politique_mot_de_passe` : longueur, complexité, durée de vie, nombre d'échecs avant verrouillage, refus des derniers mots de passe (`securite.historique_mot_de_passe`).
- Mots de passe stockés en empreinte Argon2id.
- Sans durée de verrouillage sur l'utilisateur, un compte verrouillé le reste jusqu'à l'attribution d'un mot de passe provisoire.
- Connexion refusée hors des plages de `securite.plage_adresse_autorisee`. `CONTROLE_PLAGES_ADRESSES=inactif` ne sert qu'en développement et est refusé en production.
- Session dans un cookie `httpOnly` lié à une ligne de `securite.connexion` ; la déconnexion ferme la ligne. Durée réglée par `SESSION_MINUTES`, prolongée à chaque requête.
- Chaque connexion, tentative et action d'administration est tracée dans `securite.connexion` et `securite.evenement_audit`.
- Droits : fonctionnalités `ADMIN.*` et `SEANCE.*`, attribuées aux rôles dans `securite.profil_fonctionnalite` (`docs/MATRICE_DROITS_V1.md`). Un administrateur les modifie depuis l'écran Droits des rôles, sauf pour un rôle qu'il détient.
- Journal d'audit : chaque événement porte la séance ouverte à ce moment (`id_seance`) et la connexion de son auteur dans son détail. Le journal et les connexions se consultent depuis l'écran Journal d'audit.
- Désactivation d'un compte : motif obligatoire, connexions ouvertes fermées, impossible sur son propre compte. Les changements d'un compte ou d'une agence sont aussi gardés colonne par colonne, avant et après, dans `securite.historique_modification`.

## Règles de validation (RGM-001 à RGM-003)

- Écran Règles de validation : pour un type d'opération et à partir d'un montant, le nombre de validations (2 à 5) et le rôle exigé au dernier niveau. Sans règle, une opération suit la double validation.
- Une règle ne se modifie pas : une nouvelle règle, datée d'aujourd'hui ou plus tard, clôt la précédente la veille. Clore une règle en vigueur l'arrête aujourd'hui (ce soir si elle a commencé aujourd'hui) ; annuler une règle à venir la supprime et remet en vigueur celle qu'elle remplaçait.
- Un seuil plus haut ne peut pas demander moins de validations qu'un seuil plus bas.

## Alertes et supervision (EXF-300)

- Écran **Alertes** : types d'alerte client repris d'Atlantis (`referentiel.configuration_alerte`), catalogue des 144 règles ALR en vigueur, scénarios LAB-FT (`conformite.scenario_alerte`).
- Écran **Supervision** : lots de fichiers importés, journal des exécutions de traitements (`securite.execution_traitement`), référentiel des flux et fréquences (`echange.flux_referentiel`). Les jobs de fin de journée s'y inscriront à la vague E.

## Sécurité des accès (EXF-300, EXT-010)

- Écran **Sécurité des accès** (`/administration/securite`, droits `ADMIN.SECURITE.CONSULTER` et `ADMIN.SECURITE.GERER`) : stratégies de mot de passe et plages d'adresses autorisées. Code dans `app/api/src/administration/securiteAcces.ts`.
- Une seule stratégie s'applique à la fois (index `UX_politique_mdp_active`). Une stratégie sous le plancher de robustesse (`PLANCHER` : 8 caractères, lettres et chiffres, expiration ≤ 180 j, verrouillage ≤ 5 échecs, 3 anciens refusés) ne s'enregistre ni ne s'applique ; la stratégie reprise d'Atlantis, sous ce plancher, reste appliquée et signalée.
- Appliquer une stratégie peut imposer un nouveau mot de passe à tous les comptes actifs à leur prochaine connexion. Un changement de plages qui exclurait le poste de l'administrateur est refusé, si `CONTROLE_PLAGES_ADRESSES=actif`.

## Séance de bourse (CDC §5.1)

- L'état de la séance s'affiche dans l'en-tête de chaque écran (EXF-100).
- Ouverture par le back office : un jour ouvré, après la dernière séance, jamais dans le futur, jamais pendant qu'une autre est ouverte (RGM-010).
- Clôture : refusée tant qu'une des cinq conditions de RGM-012 n'est pas remplie (cours saisis et validés pour chaque titre actif coté, opérations saisies ou importées en attente, lignes importées invalides). Chaque tentative, acceptée ou refusée, laisse ses résultats dans `tenue.seance_controle`.
- Réouverture de la dernière séance clôturée : Direction seulement, avec un motif, tracée (RGM-015).
- La reprise laisse ouverte la séance Atlantis du 16 novembre 2026 ; sa clôture attend la validation des cours (`docs/QUESTIONS_OUVERTES_BEKO.md`, Q-34).

## Mouvements espèces (vague C)

- Écran **Mouvements espèces** (`/operations/especes`, menu Opérations) : onglets À valider, Rejetés, Validés, Extournes, Annulés avec leurs compteurs ; recherche et filtre apports / retraits / autres ; fiche du mouvement avec les soldes du compte, le circuit de validation et la pièce comptable.
- Saisie au back office : compte opérationnel, montant, mode de règlement (espèce ; chèque avec numéro ; virement ; hors espèce, banque choisie dans la liste des sociétés et grisée tant que la comptabilité ne l’a pas reliée à son compte 52), origine des fonds obligatoire à partir du seuil LAB-FT, solde et disponible après l’opération calculés pendant la saisie. Un retrait au-delà du disponible est refusé, sauf forçage motivé ; un retrait en attente réserve son montant.
- Circuit : la règle de validation en vigueur pour le type et le montant (Administration › Règles de validation). À l’ouverture, un niveau par le middle office (Q-19). Personne ne valide sa propre saisie ni deux niveaux du même mouvement. Un rejet motivé revient à l’auteur, qui corrige (le circuit repart) ou annule.
- Dernière validation, dans une seule transaction : mouvement espèces, soldes et blocages recalculés, pièce comptable depuis le schéma en vigueur (`compta/ecritures.ts`, RGM-075). Schémas proposés dans `migration/etl/47_schemas_especes_beko.sql` (Q-40).
- Extourne (RGM-033) : un mouvement validé ne s’annule pas. **Extourner** crée, avec motif, une opération de sens contraire (ANC pour un apport, AND pour un retrait) qui suit le circuit du mouvement d’origine ; à sa validation, mouvement inverse et pièce miroir de la pièce d’origine. Annuler une extourne en attente permet d’en demander une autre.
- **Autres mouvements** : frais prélevés (mode Prélèvement, sans banque) et revenus versés (espèce ou virement), sur un ou plusieurs comptes. Le lot (`POST /api/mouvements-especes/lot`) crée une opération par compte, chacune avec son circuit ; il est refusé en entier si une ligne l’est. Un type sans schéma comptable en vigueur est refusé dès la saisie. Schémas proposés dans `migration/etl/48_schemas_autres_mouvements_beko.sql` (Q-45).
- **Éditions** (EXF-143, Q-46), sur les mouvements validés : journal des mouvements et situation des versements et retraits (détail ou total par compte), en aperçu, impression ou PDF par le navigateur, ou en CSV ; reçu de caisse (avis de crédit ou de débit hors espèce) depuis la fiche, deux exemplaires par feuille A4, original puis duplicata, chaque tirage inscrit à l’historique. Code : `tenue/editionsEspeces.ts`, `editions/entete.ts` (en-tête commun, `/api/editions/entete` et `/logo`), `noyau/lettres.ts` (montant en lettres) ; côté web `components/Impression.tsx` et `pages/operations/EditionsEspeces.tsx`. Le logo vient d’Atlantis (`migration/etl/49_logo_etablissement.sql`).
- **Virement espèce interne** (EXF-145, Q-47) : écran `/operations/virements-internes` ; un émetteur, plusieurs bénéficiaires, frais ; type `VCC` ; pièce construite à la validation (`genererPieceVirementInterne`). Code : `tenue/virementsInternes.ts`, `routes/virementsInternes.ts` ; test `test/integration/vague-c-virements-internes.test.ts`.
- **Banques et comptes de trésorerie** (Q-41) : BEKO ne renseigne pas ses numéros de compte ; la comptabilité relie chaque banque de la liste des sociétés à son compte 52 (Paramètres SDB › Banques, droit `COMPTA.BANQUES.GERER`, `compta.affectation_comptable` axe `BANQUE`). À la validation, ce compte porte la trésorerie de l’écriture et son journal de banque s’applique. Code : `compta/banques.ts`, routes `/api/sdb/banques` ; correspondance proposée par `migration/etl/51_comptes_banques_beko.sql`.
- **Ordres de virement bancaire** (EXF-146, Q-48) : **désactivés** (`ORDRES_VIREMENT=inactif` côté API, `web/src/fonctionnalites.ts` côté web) : la comptabilité établit l’ordre, repris en vague E. Code conservé : `tenue/ordresVirement.ts`, `routes/ordresVirement.ts`, `pages/operations/OrdresVirement.tsx` ; test `test/integration/vague-c-ordres-virement.test.ts` (fonctions appelées directement).
- **Paiements d'échéance obligataire** (EXF-180 à EXF-183, RGM-060 à RGM-063, Q-56) : écran `/operations/echeances`, lot de la vague E avancé sous le drapeau `EVENEMENTS_ECHEANCES` (`actif` par défaut côté API, `web/src/fonctionnalites.ts` côté web). Préparation au back office (`EVENEMENT.ECHEANCE.CREER`), validation au middle office (`.VALIDER`) qui crédite les porteurs (`REC` ou `PIN`), sort les titres amortis et passe les pièces. Code : `tenue/echeances.ts`, `tenue/fiscalite.ts`, `routes/echeances.ts`, `pages/operations/Echeances.tsx` ; test `test/integration/vague-c-echeances.test.ts` (ACC-006).
- **Intérêts créditeurs** (Q-55) : écran `/operations/interets` ; taux de la société et taux propres (`ESPECES.INTERETS.TAUX`), calcul d'un mois terminé (`.CALCULER`), validation qui crédite les comptes (`.VALIDER`, type `INT_CRED`). DDL `41_lot3_interets_coupons.sql`, schéma `migration/etl/52_schemas_interets_coupons_beko.sql`. Code : `tenue/interets.ts`, `routes/interets.ts`, `pages/operations/Interets.tsx` ; test `test/integration/vague-c-interets.test.ts`.
- **Ordres de bourse et exécutions** (EXF-160 à EXF-164, EXF-178, RGM-050 à RGM-054, Q-57) : écran `/bourse/ordres` (raccourci Ordres de bourse). Ordre saisi avec estimation des frais et réservation des espèces ou des titres (`ORDRE.BOURSE.CREER`), validé par un autre (`.VALIDER`), transmis (`.TRANSMETTRE`), annulé ou révoqué ; expiré à la clôture de séance. Exécutions saisies ou importées en CSV, format provisoire `FLX-001` (`ORDRE.EXECUTION.SAISIR`) ; la transaction `ACH` ou `VTT` validée (`ORDRE.EXECUTION.VALIDER`) passe titres, espèces, prix de revient et pièce (`migration/etl/53_schemas_bourse_beko.sql`). Un ordre demande un barème en vigueur à la date de séance : la grille de BEKO part du jour d'ouverture (ALR-087). Code : `marche/ordres.ts`, `marche/executions.ts`, `marche/reservations.ts`, `marche/frais.ts`, `marche/negociation.ts`, `routes/ordres.ts`, `pages/bourse/OrdresBourse.tsx` ; test `test/integration/vague-d-ordres.test.ts` (porte D).
- **Marché primaire et adjudications** (EXF-150 à EXF-154, RGM-040, RGM-109 à RGM-114, Q-59, Q-60) : écran `/bourse/souscriptions` (vues Souscriptions, Lignes des comptes, Adjudications, Fichiers importés). Ouverture, allocation, clôture (`SOUSCRIPTION.GERER`) ; ligne d'un compte avec estimation, import `FLX-018` (`.SAISIR`) ; validation qui dénoue (`.VALIDER`, pièce `SC_SOUS`) ; avis imprimable. Adjudication : soumissions réservées, fichier transmis, résultats saisis ou importés (`FLX-008`), service en lignes de souscription. Code : `marche/souscriptions.ts`, `marche/adjudications.ts`, `routes/souscriptions.ts`, `pages/bourse/Souscriptions.tsx` ; test `vague-d-souscriptions.test.ts`.
- **Transferts de titres** (EXF-170, EXF-174, RGM-055, RGM-056, Q-61) : écran `/operations/transferts` ; interne, entrant, sortant, intégration de titres privés ; frais par ligne (pièce `SC_TRT`). Droits `TRANSFERT.*`. Code : `marche/transferts.ts`, `routes/transferts.ts`, `pages/operations/Transferts.tsx` ; test `vague-d-transferts.test.ts`.
- **Négociations hors bourse** (EXF-171 à EXF-175, RGM-117, Q-62, Q-63) : écran `/bourse/negociations` ; transactions sur dossier entre deux clients (frais par partie, BVMAC et dépositaire par défaut) ; gré à gré, titres privés, marché monétaire (estimation, validation groupée). Droits `NEGOCIATION.*`. Code : `marche/dossiers.ts`, `marche/horsBourse.ts`, `routes/negociations.ts`, `pages/bourse/Negociations.tsx` ; test `vague-d-negociations.test.ts`.
- **Nantissements et successions** (EXF-176, EXF-177, RGM-024, RGM-057 à RGM-059, Q-64, Q-66) : écrans `/operations/nantissements` (constitution, mainlevée, échéances signalées) et `/operations/successions` (déclaration, ayants droit, pièces légales, partage des titres). Droits `NANTISSEMENT.*`, `SUCCESSION.*`. Code : `marche/nantissements.ts`, `marche/successions.ts`, `routes/garanties.ts`, `pages/operations/Nantissements.tsx`, `pages/operations/Successions.tsx` ; test `vague-d-garanties.test.ts`.
- **Connecteurs de fichiers** (EXF-212, EXF-144, EXF-222, Q-58, Q-65, Q-69) : import des cours (bouton de l'écran Cotation, `REFERENTIEL.COURS.SAISIR`), des mouvements d'espèces (écran Mouvements espèces, `ESPECES.MOUVEMENTS.CREER`), du relevé du dépositaire (écran `/rapprochements`, `COMPTE.RAPPROCHEMENT.TRAITER` ; consultation sous `COMPTE.SUSPENS.CONSULTER`). Formats provisoires dans `echange.format_fichier`. Composants communs `components/ImportFichier.tsx` et `components/Traitement.tsx`. Code : `echange/connecteurs.ts`, `echange/fichiers.ts`, `routes/connecteurs.ts`, `pages/portefeuille/Rapprochements.tsx` ; test `vague-d-connecteurs.test.ts`.
- **Suspension, levée de suspension et clôture de compte** (EXF-138, RGM-026, RGM-027, Q-49) : écran `/suspensions-clotures` et boutons de la fiche compte ; demande motivée (droit `COMPTE.ETAT.CREER`), validée par un autre utilisateur (`COMPTE.ETAT.VALIDER`) ; types `CPT_SUSPENSION`, `CPT_LEVEE_SUSPENSION`, `CPT_CLOTURE` ; attestation de clôture tracée. Code : `tenue/etatsCompte.ts`, `tenue/circuit.ts`, `routes/etatsCompte.ts`, `pages/portefeuille/EtatsComptes.tsx` ; test `test/integration/vague-c-etats-compte.test.ts`.
- **Ouverture de compte** (EXF-120 à EXF-124, RGM-020 à RGM-023, Q-50) : écran `/ouvertures` (Clientèle) ; demande pour un nouveau client ou un client existant (`COMPTE.OUVERTURE.CREER`), étude par la conformité (`.ETUDIER`), validation par le middle office (`.VALIDER`), à quatre yeux ; le compte titres, son compte espèces, son profil, ses comptes bancaires et ses taux propres sont créés à la validation. DDL `28_lot1_ouverture_compte.sql`. Code : `tenue/ouvertures.ts`, `routes/ouvertures.ts`, `pages/portefeuille/Ouvertures.tsx` ; test `test/integration/vague-c-ouvertures.test.ts`.
- **Pièces jointes et dossier client** (EXF-134, EXF-230, EXF-231, RGM-025, Q-51) : panneau de pièces sur la fiche du compte (onglet Pièces), le détail d'une demande d'ouverture, d'un mouvement espèces et d'un virement interne ; onglet Dossier de la fiche client (pièces exigées, pièces de la personne, des comptes et des demandes, comptes bancaires) ; Paramètres SDB › Pièces exigées. Fichiers hors base sous `DOCUMENTS_RACINE` (taille : `DOCUMENTS_TAILLE_MAX_MO`), envoyés tels quels (`application/octet-stream`, métadonnées dans l'adresse), empreinte vérifiée à la lecture ; retrait motivé, jamais de suppression. Droits `DOCUMENT.PIECES.CONSULTER`, `.DEPOSER`, `.RETIRER`. DDL `29_lot1_documents.sql`. Code : `documents/documents.ts`, `routes/documents.ts`, `components/Documents.tsx` ; test `test/integration/vague-c-documents.test.ts`.
- **Notifications internes et alertes bloquantes** (EXF-310, Q-18, Q-53) : cloche de l'en-tête (non lues, à traiter, panneau, fenêtres surgissantes, lien vers la fiche par `?fiche=`), carte « À traiter » de l'accueil. Le circuit (`tenue/circuit.ts`) annonce chaque niveau en attente à son rôle et l'issue à l'auteur. Un refus métier rattaché à une règle ALR (`refusAlerte` dans `erreurs.ts`) renvoie `alerte: {code, libelle, criticite}`, est consigné (`ALERTE_DECLENCHEE`) et escaladé aux profils cochés ; l'écran l'affiche en fenêtre. DDL `14_lot0_notifications.sql`. Code : `noyau/notifications.ts`, `noyau/alertes.ts`, `routes/notifications.ts`, `web/src/notifications.tsx` ; tests `vague-c-notifications.test.ts`, `vague-c-porte-sortie.test.ts`.
- **Alertes d'échéance planifiées** (ALR-035, ALR-036, ALR-037, ALR-072, Q-71) : tâche quotidienne lancée par `server.ts` (drapeau `ALERTES_ECHEANCE`), qui lève dans la cloche des profils destinataires les nantissements à échéance proche ou échus, les transferts en attente et les suspens de titres de plus de trois jours ouvrés, une fois par objet ; chaque passage est inscrit dans Administration › Supervision (`ALERTES_ECHEANCE`). Code : `tenue/alertesEcheance.ts` ; test `test/integration/vague-d-alertes-echeance.test.ts`.
- **Documents remis aux clients** (EXF-135, Q-52) : avis d'ouverture, convention de compte titres, convention de mandat de gestion, attestations de compte titres et de clôture, depuis le bouton Documents de la fiche du compte, l'onglet Dossier de la fiche client et le détail d'une demande acceptée. Routes `GET` (aperçu) et `POST` (tirage tracé) `/api/comptes/:id/editions/:modele` ; données dans `editions/documentsCompte.ts`, texte et mise en page dans `pages/portefeuille/DocumentsCompte.tsx`. Charte commune à toutes les éditions : `components/DocumentOfficiel.tsx` et `styles/pages/documents-officiels.css`.
- API : `app/api/src/tenue/mouvementsEspeces.ts`, `tenue/caches.ts`, routes `routes/mouvementsEspeces.ts` (`/api/mouvements-especes`). Droits : `ESPECES.MOUVEMENTS.CONSULTER`, `CREER`, `VALIDER`, `EXTOURNER`, `FORCER`. Tests : `test/integration/vague-c-especes.test.ts`.

## Portefeuille en lecture (vague B)

- Écrans **Clients** et **Comptes** : recherche par nom, numéro client, numéro de compte (ancien compris) ou pièce d'identité ; filtres gardés dans l'adresse.
- **Fiche client** : identité, coordonnées, KYC, comptes, intervenants, historique des modifications (y compris celles reprises d'Atlantis).
- **Fiche compte** : positions (avec le dernier cours validé), mouvements espèces et titres filtrés par dates, sens et titre, avec le solde ou la quantité après chaque mouvement. Un bandeau signale un suspens de reprise ouvert, ou une position qui diffère de la somme de ses mouvements (RGM-105).
- Export CSV (positions, mouvements) avec le droit `COMPTE.MOUVEMENTS.EXPORTER` : séparateur « ; », virgule décimale, tracé au journal d'audit.
- Un compte sensible et son titulaire ne sont visibles qu'avec `COMPTE.SENSIBLES.CONSULTER`. Un utilisateur rattaché à une agence voit les comptes de son agence et ceux qui n'en ont pas.
- **Portefeuille SDB** (`/portefeuille-sdb`, menu Gestion d’actifs et raccourci ⌥6, `?perimetre=PROPRE|NON_DEPOSITAIRE` pour les autres vues) : titres conservés par la société par panneau (Action, Obligation, Bon), valorisation au dernier cours validé avec intérêts courus, poids, ligne TOTAL, extrait du titre (détenteurs et derniers mouvements), export CSV tracé. Règles de valorisation d’Atlantis dans `app/api/src/portefeuille/valorisation.ts` (testées seules), lecture dans `portefeuille/sdb.ts`, routes dans `routes/comptes.ts`. Droit : `COMPTE.PORTEFEUILLE_SDB.CONSULTER`.
- **Suspens de rapprochement** (`/suspens`) : liste des suspens de reprise Atlantis (et futurs relevés), détail, clôture quand BEKO confirme le chiffre affiché, ou contre-passation de la `REGUL_REPRISE` par une `REGUL_MANUELLE` validée par le middle office (quatre yeux, séance ouverte requise).
- API : `app/api/src/tenue/suspens.ts`, `tenue/regularisation.ts`, routes `routes/suspens.ts`. Droits : `COMPTE.SUSPENS.CONSULTER`, `COMPTE.SUSPENS.TRAITER`, `COMPTE.REGUL.VALIDER`.
- **Cotation** (`/cotation`) : cours du jour par séance, onglets « Saisie des cours » et « Validation des cours », titres cotés actifs (ceux qu'exige la clôture) avec option pour les non cotés. Saisie et validation sur la séance ouverte seulement ; la validation est faite par une autre personne que la saisie. API : `app/api/src/referentiel/cours.ts`, routes `routes/cours.ts`. Droits : `REFERENTIEL.COURS.CONSULTER`, `REFERENTIEL.COURS.SAISIR`, `REFERENTIEL.COURS.VALIDER`.
- **Instruments** (`/instruments`) : titres par nature (obligations par marché financier ou monétaire, échues, désactivées ; autres natures par statut) et émetteurs. Création, modification, changement de statut avec motif ; chaque modification est historisée. API : `app/api/src/referentiel/instruments.ts`, `referentiel/emetteurs.ts`, aides communes `referentiel/ecriture.ts`, routes `routes/instruments.ts`. Droits : `REFERENTIEL.TITRES.CONSULTER`, `REFERENTIEL.TITRES.CREER`, `REFERENTIEL.TITRES.MODIFIER`.
- **Tableau d’amortissement** (fiche d’une obligation), selon la spécification BEKO du 30 octobre 2026 (RGM-131 à RGM-145) : génération à partir des caractéristiques, correction ligne à ligne avec motif, brouillon, validation par une autre personne (`REFERENTIEL.TITRES.VALIDER_TABLEAU`). Avec porteurs ou échéance traitée, une nouvelle version part du tableau validé et les échéances traitées sont figées. Calcul : `app/api/src/referentiel/amortissement.ts` (critères ACC-023 à ACC-031 dans `test/amortissement.test.ts`) ; versions : `referentiel/tableaux.ts`. `npm run comparer-echeanciers -w app/api` compare les tableaux repris d’Atlantis au calcul de l’application (écarts expliqués dans `docs/QUESTIONS_OUVERTES_BEKO.md`, section 9).
- **Marchés boursiers** (`/marches`, menu Paramétrage) : liste des marchés avec leurs titres, création et modification (code, libellé, zone, devise, calendrier de jours ouvrés), désactivation sans suppression ; un marché inactif n’accepte plus de nouveaux titres. API : `app/api/src/referentiel/marches.ts`, routes `routes/marches.ts`. Droits : lecture avec `ADMIN.REFERENTIELS.CONSULTER` ou `REFERENTIEL.TITRES.CONSULTER`, écriture avec `REFERENTIEL.MARCHES.GERER` (back office et administration).
- **Listes de valeurs** (`/parametres/listes`) : les 54 listes administrables rangées par thème, ajout, modification et désactivation des valeurs ; le code ne change jamais, les listes interprétées par l’application sont verrouillées (renommer et réordonner seulement). **Tables de référence** (`/parametres/tables`) : types de client, catégories de compte, segments, plages de numéros de compte, documents KYC, pays, localités et devises, sur un écran commun construit à partir de la description des champs que renvoie l’API (`referentiel/tables.ts`, une entrée par table avec ses contrôles propres). **Calendriers et jours fériés** (`/parametres/calendriers`) : vue annuelle, ajout et retrait des jours fériés futurs. API : `app/api/src/referentiel/listes.ts`, `referentiel/tables.ts`, `referentiel/calendriers.ts`, routes `routes/parametres.ts`. Droits : `REFERENTIEL.PARAMETRES.CONSULTER` et `REFERENTIEL.PARAMETRES.GERER` (back office et administration).
- **Paramètres SDB** (`/parametres/sdb`, onglet dans l’adresse : `?onglet=identification|baremes|comptes|personnel`) : identification de la société (EXD-018), barèmes standard et par groupe de clients en versions datées (programmer, arrêter, annuler une programmation future), groupes de clients, comptes bancaires de la société, personnel lié aux utilisateurs. API : `referentiel/sdb.ts`, `referentiel/baremes.ts`, routes `routes/sdb.ts`. Droits : `REFERENTIEL.PARAMETRES.CONSULTER` et `GERER` ; barèmes : `REFERENTIEL.BAREMES.GERER` (back office et direction).
- **Cours de change** (`/cours-change`, menu Bourse) : cours en XAF de chaque devise active pour la séance ouverte, avec le cours précédent et la variation. Droits des cours : `REFERENTIEL.COURS.CONSULTER`, `REFERENTIEL.COURS.SAISIR`.
- **Sociétés** (`/societes`, Référentiels) et **apporteurs d’affaires** (`/apporteurs`, Clientèle) : contreparties filtrées par type, fiche, types de société (liste `TYPE_SOCIETE`), apporteurs avec société et groupe de clients. API : `app/api/src/referentiel/societes.ts`, `referentiel/apporteurs.ts`, routes `routes/societes.ts`. Droits : `REFERENTIEL.SOCIETES.CONSULTER`, `REFERENTIEL.SOCIETES.GERER`.
- **Barre des raccourcis** (EXF-031), sous l’en-tête de chaque écran : les six raccourcis d’Atlantis, au style de l’application, accessibles aussi par ⌥1 à ⌥6 (Alt+1 à Alt+6) ; ceux dont l’écran n’est pas encore livré portent « Bientôt » (`RACCOURCIS` dans `app/web/src/Layout.tsx`).
- **Menu latéral** : groupes métier repliables (Bourse, Clientèle, Gestion d’actifs, Opérations, Référentiels, Conformité, Administration…), et non les douze menus d’Atlantis. Un écran s’ajoute dans `app/web/src/navigation.ts` ; la place prévue de chaque écran d’Atlantis est au §5 ter de `docs/PLAN_ARCHITECTURE_LIVRAISON.md`.
- Les essais d'intégration partagent la base locale : `npm test` lance les fichiers l'un après l'autre.
