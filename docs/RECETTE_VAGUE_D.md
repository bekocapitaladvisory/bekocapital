# Recette — vague D (marché et échanges)

Ce document décrit comment vérifier la vague D : tests automatisés (API), puis parcours manuel (intranet).

## Prérequis

1. Base **Beko** chargée : `migration/ddl/v2/apply.sh` puis `migration/etl/run.sh` (ou `--rebuild` sur environnement jetable).
2. `app/api/.env` avec `DB_PASSWORD` et `JWT_SECRET` (les essais d'intégration sont ignorés sans mot de passe).
3. Pour l'intranet : API sur `http://127.0.0.1:3000`, web sur `http://localhost:5173` (ou `5174`), **séance ouverte** (indicateur vert en tête).
4. Compte de recette back office avec les droits D (ex. `beko.recette.bo`, profil `BACK_OFFICE`) ; middle office pour valider (`beko.recette.mo`).

## 1. Tests automatisés (recommandé en premier)

Depuis `app/api` :

```sh
# Toute la vague D (28 essais)
npx vitest run --no-file-parallelism test/integration/vague-d-*.test.ts

# Régression complète (191 essais au 7 décembre 2026)
npx vitest run --no-file-parallelism
```

Chaque essai d'intégration s'exécute dans une **transaction annulée** : la base ne change pas.

| Fichier                            | Ce qui est prouvé                                                                                                                                         |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vague-d-ordres.test.ts`           | Ordres, import FLX-001, exécutions, transactions, pièces SC_ACH/SC_VTT, idempotence (porte D initiale)                                                    |
| `vague-d-souscriptions.test.ts`    | Ouverture, ligne, calcul décote, SC_SOUS, introduction, import FLX-018, adjudication FLX-008                                                              |
| `vague-d-transferts.test.ts`       | Interne, sortant rejeté/annulé, titres privés, SC_TRT                                                                                                     |
| `vague-d-negociations.test.ts`     | Dossier RGM-117, annulation, marché monétaire, gré à gré / titres privés                                                                                  |
| `vague-d-garanties.test.ts`        | Nantissement, mainlevée, ALR-033, succession ALR-102, partage                                                                                             |
| `vague-d-connecteurs.test.ts`      | Cours FLX-007 + ALR-078, espèces FLX-017, relevé FLX-010 + suspens + ALR-075                                                                              |
| `vague-d-lecture-reprise.test.ts`  | Listes et fiches lisibles sur données reprises Atlantis                                                                                                   |
| `vague-d-editions-ordres.test.ts`  | Fiche de demande, avis d’opéré, bordereau RL (tirages tracés, duplicata, refus avant dénouement) ; carnet anonyme et nominatif, ordres exécutés, CSV      |
| `vague-d-alertes-echeance.test.ts` | ALR-035 et ALR-036 sur un nantissement, ALR-037 sur un transfert en attente, ALR-072 sur un suspens de titres ; une seule fois, aux profils destinataires |
| `vague-d-completion.test.ts`       | Ordre groupé (validation et transmission), suspens de règlement EXF-164, dépôt à terme souscription et remboursement                                      |

Typecheck et build web :

```sh
cd app/web && npx tsc --noEmit -p . && npm run build
```

## 2. Recette E2E HTTP (écriture réelle en base)

Avec l’API démarrée et une **séance ouverte**, depuis `app/api` :

```sh
npx tsx --env-file=.env scripts/recette-e2e-vague-d.mts
```

Variables optionnelles : `E2E_BASE_URL`, `E2E_BO_LOGIN`, `E2E_BO_MDP`, `E2E_MO_LOGIN`, `E2E_MO_MDP`, `E2E_MO_MDP_PROV` (si le MO doit encore changer son mot de passe).

Le script enchaîne : connexion BO/MO, smoke des compteurs/formats, **ligne de souscription** (souvent `sansFluxFinancier` car soldes recette à 0) + validation MO, **import FLX-007** et **FLX-017**, transfert interne si positions disponibles. Préfixer les libellés / noms de fichier avec `E2E` pour repérage.

Attention : ces écritures sont réelles et ne s’effacent pas. Après une exécution, trois essais comparés aux chiffres d’Atlantis échouent (`vague-a` : l’apport laissé en attente empêche la clôture de séance ; `vague-b-porte-sortie` et `vague-b-portefeuille-sdb` : positions nouvelles). À ne lancer que sur une base de recette qu’on peut restaurer.

Intranet : **port Vite BEKO souvent 5174** si un autre service occupe 5173 ; séance verte en tête.

## 3. Smoke HTTP (routes protégées)

Après connexion (`POST /api/auth/connexion` avec cookie), les routes suivantes doivent répondre **200** (pas 401/403) pour un back office :

- `GET /api/souscriptions/compteurs`
- `GET /api/transferts/compteurs`
- `GET /api/negociations/dossiers/compteurs` et `GET /api/negociations/compteurs?marche=GRE_A_GRE`
- `GET /api/nantissements/compteurs`, `GET /api/successions/compteurs`
- `GET /api/rapprochements?page=1`
- `GET /api/imports/cours/format`, `GET /api/imports/especes/format`, `GET /api/rapprochements/format`

## 4. Parcours manuel intranet

Utiliser un compte **BACK_OFFICE** pour saisir et **MIDDLE_OFFICE** (autre personne) pour valider. Sans séance ouverte, les boutons de saisie restent désactivés (RGM-015).

### Bourse › Ordres de bourse (déjà en porte D)

- [ ] Carnet : saisie achat avec bloc **Estimation** (frais, provision).
- [ ] Validation MO → transmission → exécution → validation transaction → mouvements et pièce sur la fiche.
- [ ] Liens **Carnet d’ordres**, **Carnet nominatif**, **Ordres exécutés** : période (les ordres repris datent de juillet à septembre 2026), état, Afficher, CSV.
- [ ] Fiche d’un ordre : **Fiche de demande d’ordre** ; l’impression d’un deuxième tirage est marquée « Duplicata ».
- [ ] Transaction dénouée (ex. `ATL-T-00000585`) : **Avis d’opéré** et **Bordereau de règlement-livraison**.
- [ ] Onglet **Ordres groupés** : prévisualiser les comptes, saisir un groupe (≥ 2 comptes), valider et transmettre en une fois.
- [ ] Onglet **Suspens de règlement** : une transaction en retard de confirmation dépositaire, saisie de la date et de la référence.

### Bourse › Marché primaire

- [ ] Onglet **Souscriptions** : ouvrir une souscription, fiche avec en-tête coloré.
- [ ] **Souscriptions de compte** : saisie avec estimation, validation à quatre yeux.
- [ ] **Adjudications** : soumission, import résultats (format provisoire).
- [ ] **Fichiers importés** : lots FLX-018.

### Bourse › Négociations hors bourse

- [ ] Vue **Transactions sur dossier** : fiche Atlantis `ATL-TSD-00000001` en Validées.
- [ ] Vue **Hors bourse** : filtre marché, fiches validées reprises.

### Opérations › Dépôts à terme

- [ ] Souscription d'un DAT : validation MO, espèces réservées puis débitées ; remboursement capital et intérêts.

### Opérations › Transferts de titres

- [ ] Fiche transfert validé (ex. `ATL-TRF-00000012`) : lignes, frais, validation.

### Opérations › Nantissements / Successions

- [ ] Listes et fiches reprises ; badges échéance si applicable.

### Connecteurs

- [ ] **Cotation** : « Importer les cours » → format FLX-007, exemple, lot après import.
- [ ] **Mouvements espèces** : « Importer un fichier » → FLX-017.
- [ ] **Rapprochement dépositaire** : import relevé (dépositaire + date séance), rapprocher, lien suspens si écart.

### Notifications

- [ ] Après validation d'une opération D, cloche : lien vers l'écran concerné (`?fiche=`).
- [ ] Alertes d'échéance : avec un compte middle office ou direction, la cloche porte ALR-072 pour les suspens de titres repris ; le lien ouvre la fiche dans Suspens de rapprochement. Administration › Supervision, onglet des traitements : une ligne `ALERTES_ECHEANCE` par jour.

## 5. Critères « vague D OK »

- Les **28 essais** `vague-d-*.test.ts` passent.
- La **suite complète** API passe (pas de régression).
- **Build web** sans erreur TypeScript.
- Parcours manuel : au moins une fiche reprise **et** un import fichier (cours ou espèces ou relevé) sans bannière d'erreur.

## 6. Hors périmètre recette D (connus)

- ALR-079 (cours hors des bornes de la place) : bornes inconnues.
- Rappel des alertes d'échéance tant que la situation dure (une seule alerte par objet, Q-71).
- Formats de fichiers officiels (Q-58) : provisoires seulement.
