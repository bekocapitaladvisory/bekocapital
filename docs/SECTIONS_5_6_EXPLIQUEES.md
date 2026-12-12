# Les exigences de BEKO en langage clair — Sections 5 et 6

**Source :** _Cahier des charges_ v2.0, BEKO CAPITAL ADVISORY S.A. (17 septembre 2026)
**Périmètre :** section 5 (ce que le logiciel doit faire) et section 6 (comment il doit calculer)
**Public :** toute personne du projet qui n'est pas spécialiste des marchés de capitaux
**À utiliser avec :** le prototype cliquable du dossier `prototype/` ; chaque partie indique l'écran correspondant

---

## Avant de commencer : cinq idées qui expliquent tout le reste

**1. BEKO n'est pas une banque.** C'est une société de bourse agréée par la COSUMAF, le régulateur du marché financier d'Afrique centrale. Elle achète et vend des titres pour ses clients, les conserve (la conservation) et gère des fonds d'investissement. Elle ne prête pas d'argent.

**2. Chaque client a deux « poches » chez BEKO.**

- Le **compte-titres** contient ce qu'il possède : obligations d'État, actions, parts de fonds.
- Le **compte espèces** contient l'argent en attente d'être investi, ou qui revient des coupons et des ventes.

La plupart des opérations touchent les deux poches à la fois : acheter une obligation ajoute des titres et retire des espèces. Le cahier des charges appelle cela le « double impact titres + espèces ».

**3. Les avoirs des clients ne sont pas ceux de BEKO.** Le logiciel doit séparer strictement l'argent et les titres des clients de ceux de BEKO (REG-12). Si BEKO faisait faillite, les avoirs des clients devraient rester intacts et identifiables.

**4. Les « quatre yeux » : celui qui saisit ne valide pas.** Toute opération sensible suit ce circuit :

```text
Saisie (back office) → contrôles automatiques → validation N1 (back office)
  → validation N2 (middle office, une autre personne) → comptabilisation → avis client
```

Rien ne modifie les positions ni la comptabilité avant la validation de second niveau.

**5. Rien n'est jamais supprimé.** Une erreur se corrige par une contre-passation visible, jamais en effaçant l'original. Chaque action enregistre qui l'a faite et quand.

### Les mots que vous verrez sans cesse

| Terme                   | Sens en clair                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OTA**                 | Obligation du Trésor Assimilable : obligation d'État de 2 à plus de 10 ans, qui verse un intérêt (le coupon) une ou deux fois par an                |
| **BTA**                 | Bon du Trésor Assimilable : titre de moins d'un an, sans coupon ; on paie moins que la valeur faciale et on récupère la valeur faciale à l'échéance |
| **Nominal**             | La valeur faciale d'une obligation : le montant remboursé à la fin                                                                                  |
| **Coupon**              | L'intérêt versé par une obligation, en pourcentage du nominal                                                                                       |
| **Coupon couru**        | Les intérêts acquis depuis la dernière date de coupon mais pas encore versés                                                                        |
| **Décote**              | L'écart entre le nominal et le prix payé : une décote de 2 % sur 10 M signifie qu'on paie 9,8 M                                                     |
| **CMP**                 | Coût moyen pondéré : le prix moyen de revient d'une ligne                                                                                           |
| **OPCVM / FCP / SICAV** | Fonds d'investissement : de nombreux clients mettent leur argent en commun et un gérant l'investit                                                  |
| **VL**                  | Valeur liquidative : la valeur d'une part de fonds                                                                                                  |
| **DVP**                 | Règlement contre livraison : les titres et les espèces changent de mains au même moment                                                             |
| **BVMAC**               | La Bourse régionale d'Afrique centrale                                                                                                              |
| **BEAC**                | La banque centrale régionale ; elle organise les adjudications de titres publics                                                                    |
| **CAA**                 | Caisse autonome d'amortissement : l'organisme qui gère la dette publique du Cameroun                                                                |
| **KYC / LBC-FT**        | Connaissance client / lutte contre le blanchiment de capitaux et le financement du terrorisme                                                       |
| **PPE**                 | Personne politiquement exposée : un client qui exige une vigilance renforcée                                                                        |
| **RCCI**                | Le responsable de la conformité et du contrôle interne de BEKO                                                                                      |
| **P1 / P2 / P3**        | Phase 1 (indispensable au lancement), phase 2, phase 3 (évolutions ultérieures)                                                                     |

### Les personnes de la démonstration

| Personne       | Rôle              | Ce qu'elle fait dans le prototype                     |
| -------------- | ----------------- | ----------------------------------------------------- |
| Marie Atangana | Back office       | Saisit les opérations, validation N1                  |
| Jean Essomba   | Back office       | Comme Marie ; utile pour montrer un second saisisseur |
| Paul Mbarga    | Middle office     | Validation N2, publie la courbe des taux et la VL     |
| Esther Njoya   | Conformité (RCCI) | Valide les états réglementaires, traite les alertes   |

---

# Section 5 — Ce que le logiciel doit faire

## 5.1 Page d'accueil et tableau de bord (FON-01, P1)

**En clair :** le premier écran montre le total détenu par BEKO pour l'ensemble des clients, réparti entre espèces, actions, obligations et bons, ainsi que ce qui demande une action aujourd'hui.

**Ce qui doit y figurer :**

- Le total des espèces, la valorisation des titres et la valorisation globale, en XAF.
- Un graphique en anneau et un tableau par classe d'actifs. **Ils doivent afficher les mêmes chiffres avec la même précision, pour un total d'exactement 100 %.** L'outil actuel de BEKO ne le fait pas.
- Les prochaines tombées de coupons et les remboursements, par date.
- Les alertes : opérations en attente de validation, suspens de rapprochement, alertes de conformité, soldes espèces débiteurs.
- Des filtres (date, client, compte, segment, devise) et l'export PDF / Excel.

**La correction importante :** le tableau de bord actuel affiche un solde espèces de −5 640 800 XAF sans réagir. Un client ne devrait jamais être à découvert. Le nouveau système doit déclencher une alerte et bloquer tout nouveau retrait sur ce compte, sauf dérogation accordée par la direction.

**Exemple :** Paul ouvre le tableau de bord à 8 h. Il voit 22,3 Md XAF en conservation, 4 opérations qui l'attendent et une alerte rouge : une société cliente (SAIM) a un solde espèces négatif.

**Dans le prototype :** _Tableau de bord_ (`/app`).

---

## 5.2 Référentiels (FON-02, P1)

Les « référentiels » sont les informations de base sur lesquelles tout repose : qui sont les clients, quels sont les titres, qui sont les partenaires.

### Clients

Deux types de clients, avec des informations différentes :

- **Personnes physiques :** nom, date de naissance, nationalité, pièce d'identité avec date d'expiration, profession, origine des fonds, statut PPE.
- **Personnes morales :** dénomination sociale, numéro RCCM, numéro de contribuable, représentants légaux, **les vrais propriétaires de la société** (bénéficiaires effectifs) et les signataires autorisés avec leurs plafonds.

Paramètres propres à chaque client : type de client (individuel, institutionnel, OPCVM), type de compte (individuel, joint, mineur…), conditions tarifaires particulières, mode de réception des relevés.

**Ajouté par le cahier des charges :** un **questionnaire de profil investisseur** (tolérance au risque, horizon de placement, date de revue). Il sert ensuite à vérifier qu'un client n'achète pas un produit qui ne lui convient pas.

**Exemple :** le passeport de Mme Ngo expire dans 45 jours. Le système prévient le back office dès maintenant, pour que le dossier soit mis à jour avant que son compte ne soit bloqué.

### Titres (instruments financiers)

Chaque titre a un identifiant (ISIN), un émetteur, un marché et un type (OTA, BTA, action, OPCVM…). Les obligations ont des caractéristiques supplémentaires :

- Nominal, taux facial, périodicité du coupon (annuelle, semestrielle, trimestrielle).
- Dates d'émission, de jouissance et d'échéance.
- **Mode de remboursement :** en une fois à la fin (_in fine_), par tranches égales (_constant_), ou par tranches après une période de grâce (_avec différé_). Le système génère l'échéancier complet.
- **Base de calcul** (Exact/365, Exact/360, 30/360…), qui détermine comment les intérêts sont comptés. Elle doit être enregistrée pour chaque titre, jamais codée en dur.

Chaque prix est conservé dans un historique, avec sa source et l'auteur de la saisie.

### Tiers et paramètres

Dépositaire central, banques de règlement, émetteurs, bourses, calendriers des jours fériés par pays, cours de change, et **grilles tarifaires** (courtage, droits de garde, commissions de souscription, TVA par pays).

**Dans le prototype :** _Clients & comptes_, _Instruments financiers_.

---

## 5.3 Comptes-titres et positions (FON-03, P1)

**En clair :** comment on ouvre et on clôture les comptes, et ce que le système affiche pour chaque ligne détenue.

**Règles d'ouverture et de clôture :**

- Un client peut détenir plusieurs comptes-titres, chacun lié à un ou plusieurs comptes espèces.
- **Un compte ne peut pas être ouvert tant que le dossier KYC n'est pas complet et validé.**
- **Un compte ne peut pas être clôturé tant qu'il contient des titres ou des espèces.**

**Ce que montre chaque ligne (position) :**

| Donnée                      | Sens en clair                                                                     |
| --------------------------- | --------------------------------------------------------------------------------- |
| Quantité disponible         | Ce que le client peut vendre maintenant : le total moins ce qui est bloqué        |
| Quantité bloquée            | Nantie en garantie, réservée pour un ordre en cours, ou frappée d'opposition      |
| CMP                         | Le prix d'achat moyen. Recalculé à chaque achat, inchangé lors d'une vente        |
| Valorisation                | Quantité × dernier cours (ou le prix théorique du module de pricing)              |
| Intérêts courus             | Les intérêts acquis sur une obligation jusqu'à aujourd'hui                        |
| Plus ou moins-value latente | Valorisation − (quantité × CMP) : le gain ou la perte si l'on vendait aujourd'hui |

**Exemple :** Mme Ngo détient 200 actions CDS. 50 sont réservées par un ordre de vente. Sa quantité disponible est de 150 : elle ne peut donc pas passer un second ordre de vente de 200.

**Dans le prototype :** ouvrir n'importe quel client, onglet _Positions_.

---

## 5.4 Opérations sur titres et espèces (FON-04, P1)

**En clair :** la liste de tous les événements qui modifient les titres ou les espèces d'un client, et les contrôles à passer avant.

Chaque opération porte une date d'opération, une date de valeur (le moment où elle prend réellement effet), un statut (saisie → validée N1 → validée N2 → comptabilisée, ou annulée), et **génère automatiquement ses écritures comptables**.

| Opération                    | Déclencheur                              | Effet sur les titres        | Effet sur les espèces                                 |
| ---------------------------- | ---------------------------------------- | --------------------------- | ----------------------------------------------------- |
| Souscription / achat         | Saisie du back office                    | + quantité, CMP recalculé   | Débit du montant total                                |
| Vente / cession              | Idem                                     | − quantité, CMP inchangé    | Crédit net de frais ; plus ou moins-value enregistrée |
| Remboursement du capital     | Automatique, d'après l'échéancier        | Ligne réduite ou soldée     | Crédit du capital remboursé                           |
| Paiement de coupon           | Automatique, à la date de tombée         | Aucun                       | Crédit du coupon **après retenue fiscale**            |
| Transfert interne            | Entre deux comptes BEKO                  | Passe d'un compte à l'autre | Aucun, sauf frais                                     |
| Transfert externe            | Vers ou depuis un autre teneur de compte | En attente, puis dénoué     | Frais éventuels                                       |
| Nantissement / blocage       | Demande validée                          | La quantité devient bloquée | Aucun                                                 |
| Dividende, division, droits  | Événement sur valeur saisi ou importé    | Selon l'événement           | Selon l'événement ; retenue fiscale                   |
| Versement client             | Avis de crédit bancaire                  | —                           | Crédit                                                |
| Retrait / virement au client | Ordre de virement signé                  | —                           | Débit, **uniquement si la provision est suffisante**  |
| Prélèvement de frais         | Droits de garde, commissions             | —                           | Débit, TVA collectée                                  |

**Contrôles bloquants à la saisie :**

- Quantité ou montant nul ou négatif.
- Dates invalides : date de valeur antérieure à la date d'opération, ou week-end, ou jour férié.
- Solde titres ou espèces insuffisant.
- Titre échu ou suspendu.
- Compte bloqué ou clôturé, ou KYC du client expiré.

**Annulation :** une opération comptabilisée ne peut être annulée que par une contre-passation tracée, jamais par suppression.

**Exemple :** Marie saisit un retrait de 25 M XAF pour un client qui n'a que 18 M. L'écran refuse la saisie avant même qu'elle puisse l'envoyer en validation.

**Dans le prototype :** _Nouvelle opération_, puis _Corbeille de validation_.

---

## 5.5 Dématérialisation et tenue de compte (FON-05, P1)

« Dématérialisé » signifie que les titres n'existent que sous forme d'inscriptions en compte, et non de certificats papier.

**Ce qui est exigé :**

- Trois modes de détention légaux : _nominatif pur_ (inscrit directement chez l'émetteur), _nominatif administré_ (inscrit chez l'émetteur, mais géré par BEKO) et _porteur_.
- **Un registre des détenteurs pour chaque émission, consultable à n'importe quelle date passée.** Exemple : « qui détenait l'OTA 2031 au 30 juin ? »
- **Un rapprochement quotidien.** Les positions de BEKO doivent correspondre aux registres du dépositaire central, et ses espèces aux relevés bancaires. Tout écart (suspens) est suivi avec son ancienneté jusqu'à sa résolution.
- L'import des relevés du dépositaire : par fichiers en phase 2, par interface automatique en phase 3.
- La conversion des derniers titres papier en titres inscrits en compte, avec un circuit de contrôle.
- Le respect des formats et délais de la CAA pour les titres publics camerounais.

**Exemple :** le dépositaire indique que la CPA détient 400 M de BTA ; les livres de BEKO indiquent 395 M. Un suspens de 5 M s'ouvre à l'écran de rapprochement et passe au rouge après 3 jours si personne ne l'explique.

**Dans le prototype :** _Rapprochements_.

---

## 5.6 Ordres et marché secondaire (FON-06, P2)

**En clair :** comment un ordre d'achat ou de vente d'un client sur la BVMAC est reçu, contrôlé, transmis, exécuté puis réglé.

**Types d'ordres :**

- **Au marché :** acheter ou vendre au prix disponible, quel qu'il soit.
- **À cours limité :** pas plus cher (à l'achat) ou pas moins cher (à la vente) qu'un prix donné.
- **À la meilleure limite :** au meilleur prix affiché au moment de l'ordre.

**Durée de validité :** la journée, jusqu'à une date, ou jusqu'à révocation.

**Ce qui doit se passer :**

1. **Des contrôles avant transmission.** Le client a-t-il les espèces (pour acheter) ou les titres (pour vendre) ? Le produit est-il adapté à son profil investisseur ? Sinon, le client doit prendre acte de l'avertissement.
2. **Un horodatage à chaque étape :** réception, transmission à la bourse, exécution, allocation.
3. **Un avis d'opéré** pour le client et un **bordereau de règlement-livraison** (DVP).
4. **Le suivi des suspens de règlement.** Exemple : les espèces de l'acheteur ne sont jamais arrivées à J+3.

**Exemple :** depuis l'extranet, Mme Ngo passe un ordre d'achat de 50 actions CDS à 19 800 maximum. La séance exécute 40 à 19 750 et 10 à 19 800, soit un cours moyen de 19 760. Son avis d'opéré détaille le courtage, les commissions de la bourse et du dépositaire, plus la TVA, pour un débit net de 998 604 XAF.

**Dans le prototype :** _Ordres de bourse_ (`/app/ordres`).

---

## 5.7 Marché primaire et adjudications (FON-07, P2)

**En clair :** quand l'État émet de nouvelles OTA ou de nouveaux BTA, la BEAC organise une adjudication. BEKO recueille les souscriptions de ses clients, envoie une soumission globale, puis répartit ce qu'elle obtient.

**Les quatre étapes :**

1. **Collecter** les souscriptions des clients (montant + taux ou prix proposé). Les espèces du client sont bloquées immédiatement.
2. **Préparer la soumission globale**, regroupée par niveau de taux, et l'envoyer à la BEAC après validation du middle office.
3. **Importer les résultats et allouer automatiquement.** La BEAC retient les soumissions jusqu'à un taux limite (le taux marginal) :
   - Les soumissions à un taux plus avantageux que le taux marginal sont servies en totalité.
   - Les soumissions exactement au taux marginal se partagent le reste, au prorata ou par ordre d'arrivée, avec arrondi.
   - Les soumissions au-delà du taux marginal ne sont pas servies.
4. **Restituer les fonds bloqués non utilisés** et envoyer à chaque client un avis de souscription.

Cela couvre aussi les introductions en bourse : carnet d'ordres, réduction en cas de sursouscription, allocation.

**Exemple :** taux marginal de 4,10 %. La CPA a soumis à 4,00 % et obtient la totalité de ses 400 M. AMG a soumis 180 M à 4,10 % et obtient 57 %, soit environ 103 M. La MEC a soumis à 4,15 % et n'obtient rien : tous ses fonds bloqués lui sont restitués.

**Dans le prototype :** _Adjudications OTA/BTA_ (les introductions en bourse ne sont pas montrées).

---

## 5.8 Comptabilité et facturation (FON-08, P2)

**En clair :** chaque opération crée automatiquement ses propres écritures comptables, et BEKO facture ses frais.

**Comptabilité :**

- **Les schémas comptables** sont paramétrés par type d'opération, selon le SYSCOHADA révisé (la norme comptable de l'espace OHADA). Exemple : « un achat client débite le compte X et crédite le compte Y ». Ce sont des paramètres, pas du code.
- **La comptabilité clients est séparée de la comptabilité propre de BEKO.** C'est à nouveau la règle de ségrégation.
- Journaux, balance, grand livre, soldes espèces.
- Des fichiers d'export pour le logiciel comptable existant de BEKO (puis, plus tard, une interface directe).

**Facturation :**

- Factures automatiques des droits de garde et des commissions, avec TVA.
- **La numérotation des factures doit être continue, sans trou.** Les contrôleurs fiscaux le vérifient.
- Une facture émise n'est jamais modifiée. Une erreur se corrige par un **avoir**.

**Exemple :** en fin de trimestre, le système facture les droits de garde aux 7 clients. Le calcul pour Mme Ngo donne 9 564 XAF, sous le minimum de 30 000 : elle est donc facturée 30 000 + 19,25 % de TVA = 35 775 XAF. La SAIM n'a pas d'espèces : son prélèvement reste en attente au lieu de rendre son solde négatif.

**Dans le prototype :** _Comptabilité & facturation_.

---

## 5.9 Gestion d'actifs (FON-09, P2)

**En clair :** BEKO gère aussi des fonds d'investissement et, pour certains clients, leur portefeuille à leur place.

### OPCVM (FCP, SICAV)

- **Calculer la valeur liquidative.** Valoriser tout ce que le fonds détient, retirer ses frais et ses dettes, diviser par le nombre de parts.
- **Souscriptions et rachats :** les investisseurs achètent ou revendent des parts à la prochaine VL, un prix que personne ne connaît au moment de passer l'ordre.
- **Frais :** frais de gestion, frais du dépositaire, et éventuellement une commission de performance au-delà d'un rendement cible.
- **Ratios réglementaires et limites du prospectus, avec alertes.** Exemples : au moins 60 % en titres publics CEMAC, au plus 15 % sur un même émetteur privé, un minimum de liquidités.

### Mandats de gestion

Un client signe un mandat et BEKO investit pour lui selon un **portefeuille modèle** (par exemple « Prudent » : 50 % d'obligations, 40 % de bons, 5 % d'OPCVM, 5 % d'espèces).

Quand le portefeuille réel s'écarte trop du modèle, le système **propose des ordres de rééquilibrage**. Ces ordres passent ensuite par le circuit de validation normal.

Des rapports sont adressés aux porteurs de parts et au dépositaire de l'OPCVM, avec la mesure de performance.

**Exemple :** la VL du FCP Beko Trésor est de 11 246,75 XAF, en hausse de 3,94 % depuis janvier. Ses liquidités ne représentent que 1,03 % pour un minimum de 2 % : une alerte part vers le gérant et vers la conformité.

**Dans le prototype :** _Gestion d'actifs_ (deux onglets : OPCVM et mandats).

---

## 5.10 Module de pricing (FON-10, P2)

**En clair :** beaucoup d'obligations de la CEMAC s'échangent rarement, il n'existe donc pas de prix de marché fiable. Le système doit estimer un prix juste à partir d'une courbe des taux.

**Ce qui est exigé :**

- **Les sources de prix :** cotations BVMAC et BRVM, résultats d'adjudication, et saisies manuelles (soumises à validation).
- **Une courbe des taux quotidienne**, construite avec le modèle de Nelson-Siegel (voir 6.5), et en option l'extension de Svensson. La courbe répond à la question : « quel taux le marché exige-t-il à 1 an, à 3 ans, à 10 ans ? »
- **Pour chaque obligation :** prix théorique, prix pied de coupon et prix plein, coupon couru, rendement actuariel, duration, sensibilité et convexité (voir 6.4).
- **Une valorisation par modèle pour les titres peu liquides** (mark-to-model), avec une alerte quand le prix de marché et le prix théorique s'écartent trop.
- **Un historique complet** des prix et des paramètres de courbe, avec l'auteur et la date.

**Exemple :** l'OTA Gabon ne s'est pas échangée depuis des semaines. Le système la valorise à partir de la courbe camerounaise plus une prime de risque propre au Gabon. Quand une cotation de l'OTA 2031 arrive 2,2 points sous le prix théorique, le système la signale pour vérification.

**Dans le prototype :** _Pricing & courbe_.

---

## 5.11 Simulateur d'investissement OTA / BTA (FON-11, P1)

**En clair :** avant d'acheter, un client ou un conseiller voit exactement ce qu'il paiera, ce qu'il recevra et quand, et le rendement.

| Entrées                                                                                                                                                                    | Sorties                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Titre (depuis le référentiel, ou saisi librement), nominal, quantité, décote ou prix, taux facial, dates, nombre de semaines (BTA), taux de courtage, TVA, retenue fiscale | Prix de soumission, coupon couru, intérêt précompté, commission HT / TVA / TTC, montant total, échéancier des flux, rendement simplifié, YTM, TRI |

**Également exigé :**

- **Une comparaison côte à côte** de plusieurs titres ou hypothèses de taux.
- **Formules, bases de calcul et taux modifiables par un administrateur métier sans développeur**, grâce à un moteur de formules versionné.
- Une fiche de simulation PDF à l'en-tête de BEKO, un export Excel.
- Une version simplifiée sur l'extranet client.
- **Une simulation enregistrée peut être transformée directement en ordre de souscription.**

**Exemple :** un client demande : « si je place 10 M dans un BTA à 26 semaines à 4 %, combien je paie ? » Réponse : 9 797 778 XAF aujourd'hui, et 10 000 000 XAF récupérés dans 26 semaines.

**Dans le prototype :** _Simulateur OTA / BTA_ (les deux conventions de taux BTA sont disponibles).

---

## 5.12 Extranet client (FON-12, P2)

**En clair :** un site sécurisé où les clients consultent leur portefeuille et envoient leurs demandes.

- **Accès :** une adresse web dédiée, **une double authentification** (SMS, e-mail ou application), un verrouillage après plusieurs échecs.
- **Tableau de bord et portefeuille :** les mêmes indicateurs qu'en 5.1, limités aux comptes du client.
- **Historique :** mouvements titres et espèces, filtrables et téléchargeables.
- **Documents :** relevés, avis d'opéré, avis de coupon, IFU, factures.
- **Demandes :** ordres de bourse, souscriptions OTA/BTA et OPCVM, rachats, virements, transferts. **Toutes passent par la validation interne de BEKO** : un client ne peut pas déplacer de l'argent directement.
- Simulateur simplifié, messagerie sécurisée, notifications par e-mail et SMS.
- Plus tard (P3) : alimenter le compte par Mobile Money.
- Fonctionne sur téléphone, en français et en anglais.

**Exemple :** M. Kamga se connecte sur son téléphone, voit que son coupon d'OTA est arrivé la veille et demande à le réinvestir dans la prochaine adjudication de BTA. Marie trouve la demande dans sa corbeille le lendemain matin.

**Dans le prototype :** _Extranet_ (la vue côté client).

---

## 5.13 Conformité et LBC-FT (FON-13, P1)

**En clair :** BEKO doit savoir qui sont ses clients, repérer les activités suspectes et les déclarer.

- **Filtrer les clients et leurs bénéficiaires effectifs** contre les listes de sanctions et de PPE, à l'entrée en relation puis régulièrement.
- **Classer le risque de chaque client** (faible, moyen, élevé) et revoir plus souvent les dossiers les plus risqués.
- **Des scénarios d'alerte paramétrables :**
  - Montants inhabituels.
  - Fractionnement : découper un gros montant en plusieurs petits pour rester sous les seuils.
  - Comptes inactifs soudainement réactivés.
  - Opérations sensibles.
- **Des dossiers d'analyse**, et la génération des **déclarations de soupçon** à l'ANIF (CEMAC) ou à la CENTIF (UEMOA).
- **La détection des abus de marché** et un **registre des initiés** (les personnes qui détiennent une information privilégiée).

**Exemple :** un client PPE demande à retirer 25 M XAF vers un compte bancaire jamais utilisé. Une alerte s'ouvre ; Esther analyse le dossier avant que l'argent ne parte.

**Dans le prototype :** _Conformité LBC-FT_ (les abus de marché et le registre des initiés ne sont pas montrés).

---

## 5.14 Reporting et états (FON-14)

### Relevés clients (P1)

Un relevé de portefeuille pour n'importe quelle période (mois, trimestre, année), qui présente :

- La situation globale et la répartition par classe d'actifs.
- Chaque ligne avec la quantité, le CMP, le cours, les intérêts courus et la valorisation.
- Les transactions de la période.

Généré automatiquement en PDF, également en Excel / CSV. Édité en masse ; envoyé par e-mail sécurisé en P3.

### Rapports internes (P1-P2)

- Positions par titre, pour le contrôle des risques.
- Échéancier des coupons et remboursements.
- Journaux pour la comptabilité.
- Listes de conformité (opérations sensibles, comptes inactifs, KYC expirés).
- Suspens de rapprochement non résolus et leur ancienneté.

### Reporting réglementaire (P2)

- États périodiques destinés à la COSUMAF, à la BEAC, au dépositaire central et à la CAA (plus tard à l'AMF-UMOA et à la BCEAO).
- Déclarations fiscales (retenues à la source, TVA) et l'imprimé fiscal unique (IFU) annuel de chaque client.
- **Un envoi automatique planifié, avec archivage de l'accusé de réception du régulateur.**

**Règle clé (REG-11) :** tout état doit pouvoir être régénéré à une date passée **à l'identique**. Si la COSUMAF demande en 2028 « montrez-nous l'état du T2 2026 », le système doit produire exactement ce qui a été envoyé. C'est pourquoi chaque état est figé avec une empreinte numérique.

**Dans le prototype :** _Reporting réglementaire_ ; les relevés clients se trouvent dans l'onglet _Relevés_ de chaque client.

---

## 5.15 Gestion documentaire et archivage (FON-15, P2)

**En clair :** la paperasse de BEKO passe au numérique.

- Numériser les documents et les rattacher aux clients, aux comptes et aux opérations (pièces d'identité, ordres signés, statuts de société).
- **Les documents émis sont archivés sans possibilité de modification** pendant la durée légale (au moins 10 ans pour les pièces comptables).
- Recherche plein texte, avec un accès contrôlé selon le profil.

**Dans le prototype :** en partie ; l'onglet _Documents_ de chaque client.

---

# Section 6 — Comment le logiciel doit calculer

## La règle qui s'applique à toute la section 6

Chaque formule doit être stockée dans un **moteur de formules versionné**. Un administrateur métier (et non un développeur) peut modifier un taux ou une base de calcul. Chaque modification crée une nouvelle version, testée sur des cas de référence avant sa mise en service.

Pourquoi c'est important :

- Les taux fiscaux et les conventions de marché évoluent.
- BEKO doit pouvoir prouver quelle version de formule a produit n'importe quel chiffre passé.

Les chiffres ci-dessous proviennent des cas d'essai du cahier des charges lui-même (6.7). Ce sont les tests de recette que le logiciel doit réussir.

---

## 6.1 Ce que le client paie pour souscrire

```text
Montant total à payer = Prix de soumission + Coupon couru + Commission de courtage TTC

Prix de soumission          = Nominal × (1 − Décote)
Commission de courtage TTC  = Commission de courtage HT + TVA
TVA                         = Commission HT × Taux de TVA (paramétrable par pays)
```

**Exemple chiffré (cas d'essai du cahier) :** un client achète 10 000 000 XAF de nominal d'une OTA avec une décote de 2 %, un courtage de 0,5 % et une TVA de 19,25 %.

| Étape                     | Calcul                          | Montant (XAF)            |
| ------------------------- | ------------------------------- | ------------------------ |
| Prix de soumission        | 10 000 000 × (1 − 2 %)          | 9 800 000                |
| Coupon couru              | voir 6.2                        | 331 233                  |
| Commission HT             | 0,5 % × 9 800 000               | 49 000                   |
| TVA                       | 49 000 × 19,25 %                | 9 432,50                 |
| **Montant total à payer** | 9 800 000 + 331 233 + 58 432,50 | **10 189 665** (arrondi) |

**Une correction apportée par le cahier des charges :** l'ancien document de BEKO appelait ce total « montant net à recevoir du client ». C'est en réalité ce que le client **paie**. Pour une **vente**, la formule s'inverse :

```text
Montant net à recevoir (vente) = Prix de cession + Coupon couru − Commission TTC − Retenues éventuelles
```

---

## 6.2 Le coupon couru (OTA et obligations)

**Pourquoi il existe :** une obligation verse son coupon une fois par an (ou deux). Si vous achetez en cours d'année, le vendeur a déjà « gagné » une partie des intérêts : vous la lui payez. Vous la récupérez en totalité à la date du prochain coupon.

```text
Coupon couru = Nominal × Taux facial × (Nombre de jours depuis le dernier coupon / Base)
Base = 365 ou 366 pour les OTA, 360 pour les BTA
```

**Exemple chiffré :** 10 000 000 de nominal, coupon de 6,5 %, dernier coupon le 15 mars 2026, date de valeur de l'achat le 17 septembre 2026, soit 186 jours.

10 000 000 × 6,5 % × 186 / 365 = **331 233 XAF**

**La règle :** la base (365 / 366 / 360) doit être enregistrée sur chaque titre, et non codée en dur dans le programme.

---

## 6.3 L'intérêt précompté (BTA)

**Pourquoi c'est différent :** un BTA ne verse pas de coupon. L'intérêt est retiré du prix dès le départ : on paie moins aujourd'hui et on reçoit le nominal complet à l'échéance.

```text
Intérêt précompté = Nominal × Taux × (Nombre de jours / 360)
Nombre de jours   = 7 × Nombre de semaines
Montant payé      = Nominal − Intérêt précompté
```

**Exemple chiffré :** 10 000 000 de nominal, 4 %, 26 semaines (182 jours).

- Intérêt précompté = 10 000 000 × 4 % × 182 / 360 = **202 222 XAF**
- Montant payé = **9 797 778 XAF**, et le client reçoit 10 000 000 dans 26 semaines.

**Une question encore ouverte pour BEKO :** si la BEAC exprime le taux en taux « in fine » plutôt qu'en taux précompté, le prix devient `Nominal / (1 + Taux × Jours / 360)`, ce qui donne un résultat légèrement différent. Le simulateur doit proposer les deux conventions jusqu'à ce que BEKO confirme laquelle est la norme.

---

## 6.4 Prix, rendement et indicateurs de risque des obligations

### Le prix

Le prix juste d'une obligation est la somme de tous ses paiements futurs, chacun ramené à sa valeur d'aujourd'hui :

```text
Prix = C/(1+r)¹ + C/(1+r)² + … + C/(1+r)ⁿ + F/(1+r)ⁿ
C = coupon, r = rendement exigé, n = nombre d'années jusqu'à l'échéance, F = nominal
```

En clair : de l'argent reçu plus tard vaut moins que de l'argent reçu aujourd'hui, donc chaque paiement futur est « réduit » par le rendement.

Le cahier des charges ajoute ce que la formule de base ne gère pas : les périodes fractionnaires, les coupons semestriels ou trimestriels, et les obligations remboursées par tranches. Il définit aussi :

```text
Prix plein = Prix pied de coupon + Coupon couru
```

### Le rendement actuariel (TRI)

Le **rendement** est le taux d'intérêt unique pour lequel la formule de prix donne exactement ce que l'on paie. C'est le vrai rendement annuel de l'obligation si on la garde jusqu'à l'échéance.

Il n'existe pas de formule directe : l'ordinateur fait une estimation puis l'affine. Le cahier impose la méthode de Newton-Raphson, avec repli par dichotomie, avec une précision de 10⁻⁸. Il corrige aussi un exposant manquant dans l'ancien document de BEKO.

| Indicateur                                           | Formule                            | Exemple du cahier (nominal 10 000, coupon 6,5 %, prix 9 800, 5 ans) |
| ---------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------- |
| **Rendement actuariel exact** (le chiffre principal) | Résolu numériquement               | **6,99 %**                                                          |
| Rendement approché (indicateur secondaire)           | [C + (F − P)/t] / [(F + P)/2]      | 6,97 %                                                              |
| Rendement simplifié                                  | Coupon + Décote / Années restantes | 6,5 % + 2 %/5 = **6,90 %**                                          |

**La règle :** le logiciel doit afficher le rendement exact en priorité. L'approximation n'est qu'un indicateur secondaire.

### Les indicateurs de risque (ajoutés par le cahier des charges)

| Indicateur                           | Sens en clair                                                                                                         |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| **Duration de Macaulay**             | Le temps moyen, en années, avant de récupérer son argent, pondéré par la taille de chaque paiement                    |
| **Sensibilité** = Duration / (1 + r) | De combien le prix baisse, en %, si les taux montent de 1 point. Une sensibilité de 4 signifie −4 % pour +1 % de taux |
| **Convexité**                        | Une correction pour les fortes variations de taux ; la relation entre prix et taux est une courbe, pas une droite     |

**Pourquoi BEKO en a besoin :** un gérant de fonds doit savoir « si les taux montent de 1 %, combien mon fonds perd-il ? ». La limite de sensibilité du fonds (5.9) repose sur ce calcul.

---

## 6.5 La courbe des taux : le modèle de Nelson-Siegel

**Le problème :** le marché ne fournit que quelques taux observés : 3,8 % à 3 mois, 5,4 % à 2 ans, 7,3 % à 10 ans. Pour valoriser n'importe quelle obligation, il faut un taux pour **chaque** maturité intermédiaire.

**La solution :** tracer une courbe lisse à travers les points observés. Nelson-Siegel est une formule standard, utilisée par de nombreuses banques centrales, pour obtenir cette courbe :

```text
R(τ) = β0 + β1 × [(1 − e^(−τ/λ)) / (τ/λ)] + β2 × [(1 − e^(−τ/λ)) / (τ/λ) − e^(−τ/λ)]
τ = maturité en années
```

Seulement quatre nombres déterminent toute la courbe :

| Paramètre | Ce qu'il contrôle       | En clair                                                                |
| --------- | ----------------------- | ----------------------------------------------------------------------- |
| **β0**    | Le niveau de long terme | Le niveau vers lequel tend la courbe pour les maturités très longues    |
| **β1**    | La pente                | De combien les taux courts sont plus bas (ou plus hauts)                |
| **β2**    | La courbure             | Une bosse au milieu (β2 > 0) ou un creux (β2 < 0)                       |
| **λ**     | La position             | L'endroit, sur l'axe des maturités, où se situe la bosse ou l'inflexion |

**Ce que le logiciel doit faire :**

- Trouver les quatre nombres qui font passer la courbe **au plus près** des taux observés (moindres carrés pondérés : les taux les plus fiables comptent davantage).
- En option, utiliser **Svensson**, qui ajoute une seconde bosse pour les courbes de forme inhabituelle.
- **Contrôler le résultat :**
  - Le calcul a-t-il convergé ?
  - À quelle distance les points sont-ils de la courbe ?
  - Alerter si un paramètre varie anormalement par rapport à la veille, ce qui signale généralement une erreur de saisie d'un taux.
- Afficher la courbe et les points sur un graphique, et conserver l'historique des paramètres.

**Exemple :** quelqu'un saisit 9,30 % au lieu de 7,30 % pour le taux à 10 ans. La courbe se redresse, β0 bondit de 12 points, et le système affiche un avertissement avant que quiconque puisse la publier.

---

## 6.6 Autres règles de calcul

**Le CMP après un achat :**

```text
Nouveau CMP = (Qté détenue × Ancien CMP + Qté achetée × Prix d'achat + Frais capitalisés)
              / (Qté détenue + Qté achetée)
```

Exemple : 150 actions à 18 200, puis achat de 50 à 19 760 → (150 × 18 200 + 50 × 19 760) / 200 = **18 590**. Une vente ne modifie pas le CMP.

**La plus ou moins-value latente :**

```text
Plus-value latente = Qté × (Cours − CMP)
```

**Les droits de garde :**

```text
Droits de garde = max(Encours de base × Taux × Durée / Base annuelle ; Minimum forfaitaire)
```

Exemple : 37,9 M XAF × 0,10 % × 92/365 = 9 564, sous le minimum de 30 000 : c'est donc 30 000 qui est facturé.

Ce sont des paramètres, pas du code :

- L'encours de base : l'encours moyen sur la période, ou l'encours à une date.
- La périodicité de facturation : mensuelle, trimestrielle, semestrielle ou annuelle.

**Le coupon net :**

```text
Coupon net = Coupon brut × (1 − Taux de retenue fiscale)
```

Exemple : un coupon brut de 650 000 avec une retenue IRCM de 16,5 % donne un coupon net de 542 750 XAF.

**L'arrondi :** paramétré par devise. Le XAF est sans décimale par défaut.

---

## 6.7 Le jeu d'essai de référence (critères de recette)

Ce sont les chiffres que le logiciel final **doit** reproduire avant que BEKO ne l'accepte. C'est en quelque sorte l'examen.

| Cas                                                        | Résultat attendu                         |
| ---------------------------------------------------------- | ---------------------------------------- |
| Coupon couru OTA (10 M, 6,5 %, 186 jours, base 365)        | 331 233 XAF                              |
| Prix de soumission (10 M, décote 2 %)                      | 9 800 000 XAF                            |
| Commission TTC (0,5 %, TVA 19,25 %)                        | 58 432,50 XAF                            |
| Montant total à payer                                      | 10 189 665 XAF                           |
| Intérêt précompté BTA (10 M, 4 %, 26 semaines)             | 202 222 XAF ; montant payé 9 797 778 XAF |
| Rendement simplifié (coupon 6,5 %, décote 2 %, 5 ans)      | 6,90 %                                   |
| Rendement approché (C 650, F 10 000, P 9 800, 5 ans)       | 6,97 %                                   |
| Rendement actuariel exact (mêmes données, coupons annuels) | 6,99 %                                   |

Le cahier précise que le courtage de 0,5 % et la TVA de 19,25 % sont donnés à titre d'illustration. BEKO confirmera les taux réels au lancement.

---

# Comment tout s'enchaîne : un exemple du début à la fin

Mme Ngo, cliente particulière, investit dans un BTA à 26 semaines :

1. **Entrée en relation (5.2, 5.3, 5.13).** Sa pièce d'identité et son KYC sont validés, le filtrage ne remonte rien. Ses comptes sont ouverts.
2. **Versement (5.4).** Elle vire 10 M XAF ; Marie enregistre l'avis de crédit bancaire et Paul le valide.
3. **Simulation (5.11, 6.3).** Sur l'extranet (5.12), elle simule 5 M de nominal à 4,05 % et voit ce qu'elle paiera.
4. **Adjudication (5.7).** Elle souscrit ; ses espèces sont bloquées. BEKO envoie une soumission globale ; Mme Ngo est servie en totalité ; elle reçoit son avis de souscription.
5. **Comptabilisation (5.4, 5.8).** L'opération est comptabilisée automatiquement, dans la comptabilité clients, séparée de celle de BEKO.
6. **Valorisation (5.10, 6.4).** Chaque jour, le BTA est valorisé ; son tableau de bord et ses relevés l'affichent (5.1, 5.14).
7. **Frais (5.8, 6.6).** En fin de trimestre, elle reçoit une facture de droits de garde, prélevée sur ses espèces.
8. **Échéance (5.4).** Au bout de 26 semaines, le BTA est remboursé automatiquement ; son compte espèces est crédité.
9. **Reporting (5.14).** Sa ligne apparaît dans le registre de la CAA et dans l'état trimestriel de la COSUMAF. Les deux peuvent être régénérés à l'identique des années plus tard.

À chaque étape : validation à quatre yeux, piste d'audit horodatée, aucune suppression.

---

# Où trouver chaque partie dans le prototype

| Section du cahier               | Écran du prototype                                                | État                                                                   |
| ------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 5.1 Tableau de bord             | Tableau de bord                                                   | Réalisé                                                                |
| 5.2 Référentiels                | Clients & comptes, Instruments financiers                         | Réalisé                                                                |
| 5.3 Comptes et positions        | Fiche client → Positions                                          | Réalisé                                                                |
| 5.4 Opérations                  | Nouvelle opération, Corbeille de validation                       | Réalisé                                                                |
| 5.5 Tenue de compte             | Rapprochements                                                    | Réalisé (conversion des titres papier non montrée)                     |
| 5.6 Ordres de bourse            | Ordres de bourse                                                  | Réalisé                                                                |
| 5.7 Adjudications               | Adjudications OTA/BTA                                             | Réalisé (introductions en bourse non montrées)                         |
| 5.8 Comptabilité et facturation | Comptabilité & facturation                                        | Réalisé                                                                |
| 5.9 Gestion d'actifs            | Gestion d'actifs                                                  | Réalisé                                                                |
| 5.10 Pricing                    | Pricing & courbe                                                  | Réalisé                                                                |
| 5.11 Simulateur                 | Simulateur OTA / BTA                                              | Réalisé                                                                |
| 5.12 Extranet                   | Extranet                                                          | Réalisé                                                                |
| 5.13 Conformité                 | Conformité LBC-FT                                                 | Réalisé (abus de marché et registre des initiés non montrés)           |
| 5.14 Reporting                  | Reporting réglementaire, onglet Relevés du client                 | Réalisé                                                                |
| 5.15 Documents                  | Onglet Documents du client                                        | En partie                                                              |
| 6.1–6.7 Formules                | Simulateur et Pricing ; les calculs respectent le jeu d'essai 6.7 | Réalisé (le moteur de formules modifiable n'est pas dans le prototype) |

Le prototype utilise des données fictives et se réinitialise quand on recharge la page. Il montre comment le système se comportera ; ce n'est pas le système de production.
