# Présentation — le nouveau système BEKO

**Document** : support de présentation (mardi)  
**Public** : direction, middle office, conformité, comptabilité, équipe technique  
**État au** : 13 décembre 2026  
**Dépôt** : monorepo `bekocapital` — application dans `app/`, plan maître dans [`docs/PLAN_ARCHITECTURE_LIVRAISON.md`](docs/PLAN_ARCHITECTURE_LIVRAISON.md)

---

## 1. En une minute

BEKO remplace **Atlantis** par une **plateforme unique** pour la société de bourse et la gestion de portefeuilles :

| Avant (Atlantis) | Maintenant (BEKO) |
| --- | --- |
| Logiciel historique, écrans calqués sur un ancien menu | Application web moderne, menu organisé par **métier** (clientèle, opérations, bourse…) |
| Données et règles peu traçables | **Une base SQL Server** (`Beko`), **règles dans la base** (triggers, statuts, audit immuable) |
| Alertes LAB-FT souvent non traitées dans l’outil | **Corbeille d’alertes**, scénarios automatiques, dossier de traitement |
| Comptabilité et reporting partiellement déconnectés | **Écritures**, schémas, **export vers Sage**, bibliothèque d’états et mailing |
| Pas de portail client intégré au même modèle | **Extranet** prévu (vague G), même schéma `extranet.*`, sans valider à la place du back office |

La **reprise** des données d’Atlantis (sauvegarde du 23 novembre 2026) est faite : soldes espèces, positions titres, clients, opérations historiques, alertes, plan comptable Sage, etc. Le développement suit des **vagues** A → H pour livrer écran par écran sans oublier le cahier des charges.

---

## 2. Pourquoi ce changement ?

1. **Cahier des charges COSUMAF / BEKO** : traçabilité, quatre yeux, séance, LAB-FT, export comptable, extranet obligatoire.  
2. **Fin de vie d’Atlantis** : dette technique, écrans non alignés sur les processus actuels, 327 alertes jamais clôturées dans l’outil.  
3. **Un seul référentiel** : 191 tables, 12 schémas SQL, matrices de couverture CDC ↔ base (voir [`docs/MODELE_DONNEES_V2.md`](docs/MODELE_DONNEES_V2.md)).  
4. **Évolutivité** : API TypeScript + interface React ; calculs financiers lourds en Python (`app/simulation`) sans écriture directe en base.

**Exemple concret.** En Atlantis, une modification de fiche client pouvait lever une « alerte occasionnelle » sans suite dans l’outil. Dans BEKO, la même alerte reprise arrive en statut **Nouvelle** ; la corbeille LAB-FT permet de l’**affecter**, d’**analyser**, de **classer** ou de **déclarer**, avec un journal d’actions qui ne s’efface pas.

---

## 3. Vue d’ensemble technique

```mermaid
flowchart LR
  subgraph utilisateurs
    BO[Back office / MO / Compta / Conformité]
    CLI[Clients — extranet à venir]
  end
  subgraph hebergement_demo[Démonstration en ligne]
    Vercel[Vercel — interface React]
    FlyAPI[Fly.io — API Fastify]
    FlySQL[Fly.io — SQL Server]
  end
  subgraph local[Poste développeur]
    Docker[SQL Server local + base Beko]
    Sim[Simulation Python]
  end
  BO --> Vercel
  CLI -.-> Vercel
  Vercel -->|"/api"| FlyAPI
  FlyAPI --> FlySQL
  BO -->|dev| localhost
  localhost --> Docker
  FlyAPI -.-> Sim
```

| Couche | Technologie | Rôle |
| --- | --- | --- |
| Interface back office | React 19, Vite, TypeScript | Tous les écrans livrés (menu latéral par métier) |
| API | Node 22, Fastify, Zod | **Seul rédacteur** des opérations, mouvements, écritures |
| Base | SQL Server, base `Beko` | Vérité métier + audit + habilitations |
| Calculs | Python, FastAPI (`app/simulation`) | Pricing, courbes, simulations — lecture seule côté SQL |
| Fichiers | Disque (pièces KYC, PDF générés) | Métadonnées dans `referentiel.document` |
| Prototype | `prototype/` | **Référence UX uniquement** — pas le code de prod |

Références : [`app/README.md`](app/README.md) (démarrage local), [`README.md`](README.md) (publication GitHub / Fly / Vercel).

---

## 4. Les dix règles que le système impose

Ces principes ne sont pas seulement « dans le code » : une partie est **garantie par la base** (triggers, contraintes).

| # | Règle | Ce que ça veut dire pour le métier |
| --- | --- | --- |
| 1 | **Un seul rédacteur du grand livre** | Seule l’API insère mouvements espèces/titres, opérations et écritures. Pas de correction « à la main » en SQL. |
| 2 | **Quatre yeux** | Le créateur d’une opération sensible ne peut pas être le dernier valideur (RGM-003, ARB-08). |
| 3 | **Statuts avant soldes** | Pas de mouvement tant que l’opération n’est pas au bon statut ; **pas de suppression** de mouvement (extourne uniquement). |
| 4 | **Paramètres datés** | Barèmes, schémas comptables, règles ALR, scénarios LAB-FT : on lit la version **en vigueur à la date de l’opération**. |
| 5 | **Séance unique ouverte** | Toute écriture métier est rattachée à la séance ouverte (RGM-010). |
| 6 | **Extranet sans pouvoir** | Le client dépose des **demandes** ; le back office **intègre ou rejette** — jamais de validation client sur une opération. |
| 7 | **Audit immuable** | Journal d’audit et historique des modifications en **ajout seul**. |
| 8 | **Pièces et documents** | Retrait motivé, pas de suppression brute d’un document client. |
| 9 | **Montants** | Décimaux partout ; pas de calcul d’argent en flottant JavaScript côté échange API ↔ écran. |
| 10 | **Sécurité** | Sessions, droits par fonctionnalité, plages IP en production, mots de passe Argon2. |

**Exemple — extourne.** Un apport de 5 M FCFA validé par erreur ne se « supprime » pas : on crée une **extourne** liée à l’original ; à la validation, mouvement miroir et pièce comptable inverse, dans la même logique que l’apport initial.

---

## 5. De la séance au mouvement : un parcours type

### 5.1 Matinée : ouvrir la séance

1. Un utilisateur habilité ouvre **Bourse › Séances de bourse**.  
2. La séance du jour s’ouvre si c’est un **jour ouvré**, qu’**aucune autre séance n’est ouverte**, et que les **cours du jour sont validés** (contrôles RGM-012).  
3. La barre d’en-tête affiche la **séance ouverte** (ex. 16/11/2026 en recette).

Sans séance ouverte, les saisies qui modifient le portefeuille sont refusées.

### 5.2 Saisie : apport de liquidités

**Acteurs** : saisisseur back office → valideur middle office (souvent un seul niveau en recette, configurable).

1. **Opérations › Mouvements espèces** → onglet **En attente** → **Apport**.  
2. Choix du **compte espèces** (ex. compte titres `CCPP000004`), montant, mode de règlement, banque, origine des fonds.  
3. L’écran affiche le **solde et le disponible après** l’opération pendant la saisie.  
4. **Envoi en validation** : notification aux valideurs (cloche + file « À traiter » sur l’accueil).  
5. Le valideur **valide** (il ne peut pas être l’auteur si la règle l’interdit).  
6. En une transaction : statut **VALIDEE**, **mouvement espèces**, **pièce comptable** selon le schéma en vigueur (journal caisse ou OD selon le type).

**Exemple LAB-FT.** Si le montant atteint le seuil déclaratif (5 M XAF par défaut) **et** que la date d’opération est postérieure à la mise en vigueur des scénarios, une alerte est levée **à la dernière validation**, visible uniquement par les profils **Conformité** (et **Direction** pour les clients PPE) — pas par le saisisseur ni le valideur.

### 5.3 Fiche client 360°

**Clientèle › Comptes et portefeuilles** → ouverture d’une fiche compte.

Exemple de ce que l’équipe voit (structure livrée le 10 décembre 2026) :

| Zone | Contenu |
| --- | --- |
| Bandeau | Statut du compte, séance, indicateurs (soldes, positions) |
| Onglets | Portefeuille, compte espèces, ordres, transactions, barème, facturation, dossier, … |
| Panneau éditions | Convention, attestation, relevés selon droits |
| Actions | Blocage, suspension, clôture, mouvements (selon habilitations) |

Les **positions** et **soldes** repris d’Atlantis ont été **vérifiés** : la « porte de sortie » vague B compare comptes et positions à la sauvegarde Atlantis (`vague-b-porte-sortie.test.ts`).

### 5.4 Ouverture d’un nouveau compte (résumé)

1. **Clientèle › Ouvertures de compte** : saisie client (physique, morale ou compte pour client existant), compte proposé, banques, profil d’investissement, barème.  
2. **Étude conformité** : avis favorable, ajournement ou rejet.  
3. **Validation MO** à quatre yeux sur séance ouverte → création du **numéro de compte** (séquence `COMPTE_TITRE`), compte espèces associé, client **ACTIF**, trace `COMPTE_OUVERT`.  
4. Édition possible : **avis d’ouverture**, conventions (charte documentaire commune).

### 5.5 Fin de journée

1. **Résumé de séance** (vague E) : génération, édition, validation — agrégats par rubrique pour la séance.  
2. **Clôture de séance** si tous les contrôles sont au vert.  
3. **Reporting › Bibliothèque d’états** : relevés, avis, états clients ; **Mailing** pour diffusion (en démo en ligne, les mails sont écrits sur disque, rien ne part vers les vrais clients).

---

## 6. Menu de l’application (organisation métier)

Le menu **ne reprend pas** les 12 menus d’Atlantis. Il regroupe les écrans **déjà livrés** et masque ceux sans droit.

| Groupe | Exemples d’écrans livrés |
| --- | --- |
| **Tableau de bord** | Accueil, file à traiter, raccourcis |
| **Bourse** | Séances, ordres (partiel), marché primaire, négociations hors bourse, cotation |
| **Clientèle** | Clients, comptes 360°, ouvertures, suspensions/clôtures, blocages, apporteurs, barèmes |
| **Gestion d’actifs** | Portefeuille SDB |
| **Opérations** | Mouvements espèces, virements internes, événements sur valeurs, intérêts, droits de garde, transferts, nantissements, successions, rapprochement dépositaire |
| **Comptabilité** | Écritures, schémas, périodes, états, export Sage, reprise soldes Sage |
| **Reporting** | Bibliothèque d’états, mailing |
| **Référentiels** | Marchés, instruments, sociétés, listes, paramètres SDB, calendriers |
| **Conformité** | Corbeille LAB-FT, paramétrage alertes, journal d’audit |
| **Administration** | Utilisateurs, droits, validation, sécurité, supervision |

Barre de **six raccourcis** (Alt+1 … Alt+6) : tableau de bord, espace client (à venir), mouvements, ordres, portefeuille client, portefeuille SDB.

---

## 7. Modules livrés — panorama par vague

Les **lots SQL 0 à 6** (schéma + reprise) sont terminés. Les **vagues applicatives** structurent la livraison des écrans.

| Vague | Intitulé | Exemples livrés (état déc. 2026) | Principalement à venir |
| --- | --- | --- | --- |
| **A** | Fondations | Connexion, séances, utilisateurs, droits, audit, règles de validation, alertes paramétrables | Matrice droits finale validée conformité |
| **B** | Référentiels & lecture | Fiches client/compte, portefeuille SDB, cotation, instruments, suspens & régularisation reprise | — (porte B franchie) |
| **C** | Opérations & validation | Mouvements espèces, virements internes, ouvertures, suspensions/clôtures, blocages, intérêts, notifications | Ordres virement bancaire (reporté vague E, Q-48) |
| **D** | Marché | Souscriptions, négociations hors bourse, transferts, nantissements, successions, imports cours/mouvements | Carnet d’ordres bourse complet, transactions |
| **E** | Événements, facturation, reporting | Événements sur valeurs, droits de garde, bibliothèque d’états, mailing, résumé de séance, états clients | Commission succès, autres frais |
| **F** | Compta, LAB-FT, pilotage | Comptabilité, exports Sage, états comptables, à-nouveaux, corbeille LAB-FT, scénarios sur espèces | Listes sanctions, surveillance clients, OPCVM, pricing |
| **G** | Extranet | — | Portail client, demandes en ligne, 2FA |
| **H** | Réglementaire | — | États COSUMAF / AMF-UEMOA formats officiels |

*Détail écran par écran : [`docs/PLAN_ARCHITECTURE_LIVRAISON.md`](docs/PLAN_ARCHITECTURE_LIVRAISON.md) §5 bis et [`docs/TRACABILITE_CDC.md`](docs/TRACABILITE_CDC.md).*

---

## 8. Comptabilité et Sage (exemples)

| Besoin | Où dans l’app | Mécanisme |
| --- | --- | --- |
| Voir les pièces générées par les opérations | Comptabilité › Écritures | Pièces liées aux opérations validées ; brouillon / validation pour saisies manuelles |
| Contrôler qu’un type d’opération a un schéma | Comptabilité › Schémas, › Contrôles | Schémas **versionnés datés** ; 15 types de frais/revenus saisis à la main (Q-89) |
| Exporter vers Sage | Comptabilité › Exports | Lots d’export ; les à-nouveaux de reprise **ne partent pas** vers Sage |
| Balance / grand livre | Comptabilité › États | Balance, GL, balance tiers, journal |
| Bascule depuis Sage | Comptabilité › Périodes › Reprendre les soldes de Sage | CSV de balance contrôlé → pièce à-nouveaux brouillon, validation par une autre personne (Q-88) |

**Exemple schéma.** Un frais de tenue saisi comme « autre mouvement » : deux lignes comptables via le schéma du type, dont le compte transitoire client **47310000** au tiers du client, journal OD, hors taxe selon choix provisoires documentés en Q-45 / Q-89.

---

## 9. Conformité LAB-FT (état actuel)

| Fonction | Statut |
| --- | --- |
| Catalogue 144 règles ALR, scénarios paramétrables | En base depuis l’annexe technique |
| **Corbeille d’alertes** (affecter, analyser, classer, déclarer, rouvrir, classement groupé) | Livré (déc. 2026) |
| **Scénarios à la validation espèces** : seuil 5 M, fractionnement 5 j, compte dormant, client PPE | Livré ; en recette séance du 16/11/2026, scénarios effectifs au 25/11 |
| Reprise **327 alertes** Atlantis en statut Nouvelle | Traitables dans la corbeille |
| Listes sanctions, filtrage, déclaration ANIF structurée, surveillance | À faire (vague F) |

**Exemple fractionnement.** Quatre apports de 1,3 M FCFA le même sens sur cinq jours : alerte **fractionnement** à partir de la quatrième opération si le cumul atteint 5 M et qu’aucune opération seule n’a déjà dépassé le seuil (choix documentés Q-90).

---

## 10. Reprise Atlantis en chiffres (base de recette)

| Indicateur | Ordre de grandeur |
| --- | --- |
| Comptes titres repris | ~96 comptes avec positions / soldes contrôlés |
| Clients | ~104 tiers client |
| Opérations historiques | Centaines d’opérations en état validé |
| Alertes LAB-FT reprises | 327 (dont 34 sans objet opérationnel annulé) |
| Scripts ETL | `migration/etl/` (00 → 90), plan comptable Sage, schémas, droits, états… |

La sauvegarde Atlantis de référence **ne doit pas** être publiée sur Git (fichier `.bak` ignoré). La **démonstration en ligne** utilise une **copie anonymisée** : noms, contacts, pièces et écritures sensibles du journal sont fictifs (Q-91).

---

## 11. Habilitations et profils

Onze **profils** cahier des charges (ex. Middle office, Conformité, Comptabilité, Direction, Auditeur…). Chaque écran exige une **fonctionnalité** (ex. `ESPECES.MOUVEMENTS.VALIDER`, `CONFORMITE.ALERTES.TRAITER`).

**Exemple.**

| Profil | Peut voir la corbeille LAB-FT | Peut traiter (affecter, décider) |
| --- | --- | --- |
| Conformité | Oui | Oui |
| Direction | Oui | Non (consultation + alertes PPE notifiées) |
| Middle office | Non (sauf droit explicite) | Non |

Les rôles se gèrent dans **Administration › Utilisateurs et rôles** et **Droits des rôles** ; toute attribution est auditée.

---

## 12. Démonstration en ligne (équipe Douala)

| Composant | Hébergement |
| --- | --- |
| Interface | Vercel (projet GitHub `rudryl/bekocapital`, build `app/web`) |
| API | Fly.io `beko-capital-api` |
| Base | Fly.io `beko-capital-sql` (SQL Server, réseau privé) |

- Données **anonymisées** ; pas d’envoi d’e-mails réels.  
- Accès **ouvert** (pas de plage IP) pour faciliter les tests — **pas** le modèle de la production.  
- Mise à jour : [`README.md`](README.md) (push code + `./deploy/pousser-base.sh` pour resynchroniser la base).

**Ce que vous pouvez montrer mardi.**

1. Connexion et séance affichée.  
2. Fiche compte : portefeuille + mouvement espèces.  
3. Circuit validation + notification cloche.  
4. Corbeille LAB-FT : onglets, fiche alerte, dossier.  
5. Bibliothèque d’états : aperçu PDF.  
6. Comptabilité : écritures ou export (selon droits du compte de démo).

---

## 13. Ce qui n’est pas encore dans l’application

À mentionner clairement en présentation pour cadrer les attentes :

| Sujet | Commentaire |
| --- | --- |
| **Extranet client** | Schéma prêt (`extranet.*`), écrans vague G |
| **Ordres de bourse** (carnet, exécution complète) | Partiel ; priorité marché |
| **OPCVM / gestion d’actifs** | Passif OPCVM, VL — vague F |
| **Simulateur / pricing** | Service Python local ; pas sur la démo Fly |
| **États réglementaires COSUMAF** | Formats à recevoir — vague H |
| **Production** | Autre environnement, plages IP, SMTP réel, édition SQL non Developer |

---

## 14. Qualité et traçabilité

| Mécanisme | Rôle |
| --- | --- |
| **338 essais SQL** sur le schéma (`migration/ddl/v2/test.sh`) | Contraintes, triggers, statuts |
| **Tests d’intégration API** (`app/api/test/integration/`) | Scénarios métier sur base `Beko` en transaction annulée |
| **`docs/TRACABILITE_CDC.md`** | Lien exigence CDC → code → écran |
| **`docs/QUESTIONS_OUVERTES_BEKO.md`** | Décisions provisoires et points à valider avec BEKO |

Chaque livraison significative met à jour le plan et la traçabilité (règle du dépôt `.cursor/rules/plan-architecture.mdc`).

---

## 15. Schéma métier simplifié

```mermaid
flowchart TB
  subgraph referentiel[Referentiel]
    Client[Client / KYC / tiers]
    Titre[Instruments / cours]
    Param[Barèmes / ALR / scénarios]
  end
  subgraph tenue[Tenue]
    Op[Operation]
    MV[Mouvement espèces / titres]
    Pos[Positions / soldes]
  end
  subgraph marche[Marche]
    Ord[Ordres / souscriptions]
  end
  subgraph compta[Compta]
    Ecr[Ecriture piece / lignes]
    Exp[Export Sage]
  end
  subgraph conformite[Conformite]
    Alt[Alerte / traitement]
  end
  Client --> Op
  Op --> MV
  MV --> Pos
  Op --> Ecr
  Ord --> Op
  Param --> Op
  Op --> Alt
  Ecr --> Exp
```

---

## 16. Messages clés pour la réunion du mardi

1. **Ce n’est pas une « refonte d’écran »** : c’est un socle métier + réglementaire avec reprise contrôlée et règles dans la base.  
2. **Une grande partie du back office quotidien est déjà utilisable** : clientèle, espèces, ouvertures, événements, reporting, compta, LAB-FT (corbeille + scénarios espèces).  
3. **La reprise Atlantis est la fondation** ; les nouvelles saisies suivent le même moteur (opération → validation → mouvement → compta).  
4. **La démo en ligne** permet à Douala de suivre l’avancement sans installer SQL Server.  
5. **Les prochaines priorités** dépendent de BEKO : ordres bourse, extranet, listes sanctions, mise en production (Q-91, plan vague F→G→H).

---

## 17. Où approfondir

| Document | Contenu |
| --- | --- |
| [`docs/PLAN_ARCHITECTURE_LIVRAISON.md`](docs/PLAN_ARCHITECTURE_LIVRAISON.md) | Plan maître, inventaire écrans, vagues |
| [`docs/TRACABILITE_CDC.md`](docs/TRACABILITE_CDC.md) | Exigences livrées |
| [`docs/SECTIONS_5_6_EXPLIQUEES.md`](docs/SECTIONS_5_6_EXPLIQUEES.md) | Cahier des charges en langage clair |
| [`app/README.md`](app/README.md) | Installation développeur, démo en ligne |
| [`README.md`](README.md) | Git (double push), Fly, base anonymisée |
| Cahier des charges PDF | Référence contractuelle recette |

---

*Document rédigé pour la présentation interne BEKO. Les exemples de montants et de comptes sont illustratifs ; la recette utilise la séance et les données chargées en novembre–décembre 2026.*