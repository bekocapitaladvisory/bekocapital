# La comptabilité de BEKO, expliquée simplement

Ce document explique tout ce que fait la partie **Comptabilité** de la nouvelle application BEKO, pour quelqu'un qui n'a jamais fait de comptabilité. On avance pas à pas, avec des images de la vie de tous les jours. Les mots techniques sont expliqués la première fois qu'ils apparaissent, et repris dans le petit dictionnaire à la fin.

---

## 1. D'abord : c'est quoi, la comptabilité ?

Imagine que tu as une **tirelire**. Chaque fois que quelqu'un te donne une pièce, ou que tu achètes un bonbon, tu l'écris dans un **petit cahier** :

> Lundi : Mamie m'a donné 500 francs.
> Mardi : j'ai acheté un bonbon à 100 francs.

Grâce à ce cahier, tu sais toujours **combien tu as**, **d'où vient l'argent** et **où il est parti**. Si quelqu'un te demande « pourquoi il ne te reste que 400 francs ? », tu ouvres le cahier et tu montres.

**La comptabilité, c'est exactement ça, mais pour une entreprise.** BEKO est une société de bourse : des clients lui confient leur argent et leurs titres (des actions, des obligations). BEKO doit écrire **chaque mouvement d'argent**, sans en oublier un seul, pour pouvoir le prouver à tout moment : au client, au patron, au contrôleur de l'État (la COSUMAF) et au fisc.

---

## 2. La règle d'or : tout est écrit deux fois

Dans la comptabilité des grandes personnes, l'argent ne « disparaît » jamais et n'« apparaît » jamais : il **passe d'une boîte à une autre**. Donc chaque mouvement s'écrit **deux fois** :

- une fois dans la boîte **où l'argent arrive** : c'est le **débit** ;
- une fois dans la boîte **d'où l'argent vient** : c'est le **crédit**.

Pense à une **balançoire à deux places** : ce qu'on met d'un côté (débit) doit toujours peser exactement autant que ce qu'on met de l'autre (crédit). Si la balançoire penche, c'est qu'il y a une erreur.

> **Exemple.** Un client apporte 1 000 000 FCFA en espèces au guichet de BEKO.
>
> | Boîte | Débit (l'argent arrive) | Crédit (l'argent vient de) |
> | --- | ---: | ---: |
> | 57110000 — la caisse de BEKO | 1 000 000 | |
> | 47310000 — l'argent qui appartient aux clients | | 1 000 000 |
> | **Total** | **1 000 000** | **1 000 000** |
>
> La caisse a reçu un million. Mais cet argent **n'est pas à BEKO** : il est au client. Alors on l'écrit aussi dans la boîte « argent des clients », pour se souvenir que BEKO le **doit** au client. La balançoire est droite : 1 000 000 de chaque côté.

C'est la vraie recette utilisée par l'application pour un **apport de liquidités**.

---

## 3. Les boîtes : le plan de comptes

Chaque « boîte » s'appelle un **compte**. Toutes les boîtes ensemble forment le **plan de comptes**. C'est comme une grande armoire avec **738 tiroirs**, chacun avec un numéro et un nom (par exemple 57110000 « Caisse »).

Les numéros ne sont pas choisis au hasard. Ils suivent la règle commune aux pays d'Afrique centrale et de l'Ouest (le **SYSCOHADA**). Le **premier chiffre** dit à quelle **famille** appartient la boîte :

| Premier chiffre | Famille | Image simple |
| --- | --- | --- |
| 1 | Capitaux | l'argent de départ des propriétaires |
| 2 | Immobilisations | les choses qu'on garde longtemps (ordinateurs, bureaux) |
| 3 | Stocks | ce qu'on a en réserve |
| 4 | Tiers | ce qu'on doit aux autres, ou ce que les autres nous doivent (clients, État…) |
| 5 | Trésorerie | l'argent disponible : caisse, banques |
| 6 | Charges | ce qu'on dépense (loyer, salaires…) |
| 7 | Produits | ce qu'on gagne (commissions, frais facturés…) |
| 8 | Autres | le reste |

Il y a deux sortes de tiroirs :

- les tiroirs de **détail**, dans lesquels on range vraiment de l'argent ;
- les tiroirs de **total**, qui servent seulement d'étiquette pour regrouper plusieurs tiroirs de détail.

**Ce que fait l'application (onglet « Plan de comptes »).** Elle montre l'armoire, permet de chercher un compte, d'en créer un ou de changer son nom. Une règle de sécurité : un tiroir **déjà utilisé** garde son numéro pour toujours, sinon on ne retrouverait plus ce qui y a été rangé. Le plan de comptes vient de **Sage**, le logiciel de comptabilité que BEKO utilisait déjà (remis le 25 novembre 2026).

---

## 4. Les cahiers : les journaux

Au lieu d'avoir un seul gros cahier, BEKO a **plusieurs cahiers**, un par sorte d'activité. On les appelle des **journaux**. C'est comme à l'école : un cahier pour les maths, un pour le français.

Les journaux de BEKO dans l'application :

| Code | Cahier | Ce qu'on y écrit |
| --- | --- | --- |
| CAI | Caisse | l'argent liquide qui entre et sort au guichet |
| AFG, ECO, UBA, UBC | Banques (Banque Atlantique, Ecobank, UBA, Union Bank of Cameroon) | l'argent qui passe par chaque banque |
| ACH | Achat | ce que BEKO achète |
| VTE | Vente | ce que BEKO vend ou facture |
| OD | Opérations diverses | tout ce qui ne rentre pas ailleurs |
| PAI | Paie | les salaires |
| AN | À-nouveaux | les soldes recopiés au début (voir le chapitre 11) |

**Ce que fait l'application (onglet « Journaux »).** Elle liste les cahiers et permet d'en ajouter ou de les modifier (code, nom, sorte de journal).

---

## 5. Une page du cahier : la pièce comptable

Chaque fois qu'il se passe quelque chose, on écrit une **pièce comptable** (on dit aussi une **écriture**). Une pièce, c'est comme **une page** du cahier. Elle contient :

- une **date** ;
- un **journal** (quel cahier) ;
- un **numéro** ;
- un **libellé** (une petite phrase qui explique) ;
- au moins **deux lignes** : une au débit, une au crédit, et la balançoire doit être droite.

Une pièce passe par plusieurs **états**, comme un dessin qu'on fait d'abord au crayon, puis qu'on repasse au feutre :

| État | Image | Ce qu'on peut faire |
| --- | --- | --- |
| **Brouillon** | écrit au crayon | on peut encore modifier ou effacer |
| **Validée** | repassé au feutre | on ne touche plus |
| **Exportée** | photocopié et envoyé à Sage | figée pour toujours |

### Deux façons de créer une pièce

**1. Toute seule, automatiquement.** Quand un employé de BEKO valide une opération (un apport d'argent, un achat d'actions, un retrait…), l'application écrit **elle-même** la pièce, au même moment. Personne n'a besoin de la recopier. Elle naît directement **validée**.

**2. À la main, par la comptabilité.** Parfois, le comptable doit écrire quelque chose qui ne vient d'aucune opération (une facture de loyer, une correction…). C'est une **pièce manuelle**. Elle naît en **brouillon**, avec un numéro provisoire qui commence par `BRO-`.

### La règle des quatre yeux

Une pièce manuelle ne peut **pas être validée par la personne qui l'a écrite**. Il faut qu'**une deuxième personne** la relise et la valide. C'est comme un devoir que le maître corrige : on ne se corrige pas soi-même. À la validation, la pièce reçoit son vrai numéro, qui commence par `ECR-`. Les numéros se suivent **sans trou**, pour qu'on voie tout de suite s'il en manque une.

### On ne gomme jamais : la contre-passation

Une fois au feutre, on **n'efface plus**. Si on s'est trompé, on écrit **une nouvelle page qui dit exactement l'inverse** : c'est la **contre-passation**. Comme si tu avais écrit « +500 » par erreur : tu n'arraches pas la page, tu écris « −500, c'était une erreur » juste après. Les deux pages restent visibles, et on comprend toute l'histoire.

- Pour une **pièce manuelle** : l'application prépare la page inverse en brouillon, avec un motif ; une deuxième personne la valide.
- Pour la pièce **d'une opération** : on contre-passe l'**opération** elle-même (on dit aussi une **extourne**), et l'application écrit toute seule la pièce miroir.

**Ce que fait l'application (onglet « Écritures »).** Elle montre toutes les pièces avec des onglets Toutes, Brouillons, Validées, Exportées. On peut ouvrir une pièce pour voir ses lignes, en saisir une nouvelle, la modifier tant qu'elle est en brouillon, la valider (si on n'en est pas l'auteur), ou la contre-passer.

---

## 6. Les recettes : les schémas comptables

Comment l'application sait-elle **quoi écrire** quand une opération est validée ? Grâce à des **recettes de cuisine**, qu'on appelle des **schémas comptables**.

Pour chaque sorte d'opération (apport, retrait, achat d'actions, paiement d'un coupon…), le schéma dit :

- dans **quel cahier** écrire (par exemple la Caisse) ;
- **quelles lignes** écrire, dans **quelles boîtes**, au débit ou au crédit.

> **La recette de l'apport de liquidités**, cahier Caisse :
> 1. au débit, 57110000 « Caisse » : les fonds reçus du client ;
> 2. au crédit, 47310000 « Argent des clients » : les fonds que BEKO doit au client.

Une opération peut avoir plusieurs « ingrédients », appelés **composantes** : le montant principal, la commission de BEKO, la TVA sur cette commission, l'impôt sur les revenus (IRCM), le courtage de la bourse, etc. La recette dit dans quelle boîte va chaque ingrédient.

### Les recettes ont une date

Une recette peut changer avec le temps (par exemple si on change de boîte pour la TVA). On ne réécrit pas l'ancienne : on crée une **nouvelle version** avec une **date de début**. L'ancienne s'arrête la veille. Ainsi, une opération de mars suit la recette de mars, et une opération de juin suit celle de juin. Les vieilles pages ne changent jamais.

### Pas de recette, pas de validation

Si une sorte d'opération qui doit être écrite **n'a pas de recette**, l'application **refuse de la valider**. Mieux vaut bloquer que d'oublier une écriture.

**Ce que fait l'application (onglet « Schémas »).** Elle liste les recettes (34 en vigueur aujourd'hui), montre leur historique, permet d'en créer une nouvelle version, et signale les sortes d'opération qui n'ont pas encore de recette. On peut aussi **exporter** toutes les recettes dans un fichier, les corriger dans Excel, puis **réimporter** le fichier. Si une seule ligne du fichier est fausse, tout le fichier est refusé, avec la liste des erreurs : rien n'est à moitié importé.

---

## 7. Les variantes de recette : les affectations

Parfois, la même recette doit utiliser une **boîte différente selon le client ou le titre**. Par exemple : la commission sur une action de telle société va dans une boîte, mais sur une obligation de l'État dans une autre. Ou un client entreprise n'utilise pas la même boîte qu'un particulier.

Plutôt que d'écrire des dizaines de recettes presque pareilles, on écrit **des variantes** : les **affectations**. Une affectation dit : « pour **cet ingrédient**, quand le client ou le titre est **comme ceci**, utilise **cette boîte-là** à la place ».

On peut choisir la variante selon quatre critères, qu'on appelle des **axes** :

1. la **société** qui a émis le titre ;
2. la **catégorie comptable** du titre ;
3. le **type de titre** (action, obligation…) ;
4. le **type de personne** du client (particulier ou entreprise).

Si plusieurs variantes conviennent, **la plus précise gagne** : société, puis catégorie, puis type de titre, puis type de personne. Et à précision égale, celle qui vise les clients résidents (ou non résidents) passe avant celle qui vaut pour tout le monde. S'il n'y a aucune variante, on prend la boîte de la recette.

Les affectations ont aussi une **date de début** (et éventuellement une date de fin). Les pages déjà écrites gardent leur boîte.

**Ce que fait l'application (onglet « Affectations »).** Elle liste les variantes en vigueur et passées, permet d'en créer une, ou d'en terminer une à une date.

---

## 8. Quelle boîte pour quelle banque ?

Quand un client paie par **chèque** ou par **virement**, l'argent arrive dans une **banque**. Chaque banque a sa propre boîte de trésorerie (famille 5). La comptabilité **relie chaque banque à sa boîte**, une fois pour toutes. Ensuite, quand quelqu'un saisit un paiement en choisissant la banque, l'application sait toute seule dans quelle boîte écrire.

Si on change la boîte d'une banque, le changement vaut à partir du jour des opérations ; les pages déjà écrites ne bougent pas.

---

## 9. Les mois et les années : périodes et exercices

La comptabilité se découpe dans le temps :

- un **exercice**, c'est **une année** de comptabilité ;
- chaque exercice est coupé en **12 périodes**, une par **mois**.

Une période est soit **ouverte** (on peut encore y écrire), soit **clôturée** (fermée à clé). C'est comme **finir un chapitre** : une fois le mois de mars fermé, plus personne ne peut ajouter de page en mars.

### Ouvrir une année

L'application crée d'un coup les 12 mois de la nouvelle année, à la suite de la précédente.

### Fermer un mois

On ferme les mois **dans l'ordre** (janvier avant février). L'application refuse de fermer un mois tant que :

- il reste une page **au crayon** (brouillon) dans ce mois ;
- une page **penche** (débit différent du crédit) ;
- une opération validée de ce mois **attend encore sa pièce** ;
- une **séance de bourse est encore ouverte** à une date de ce mois.

### Rouvrir un mois

On peut rouvrir **le dernier mois fermé**, en écrivant **pourquoi** (un motif). Mais les pages déjà envoyées à Sage restent figées quand même.

**Ce que fait l'application (onglet « Périodes »).** Elle montre les 12 mois de l'année choisie avec leur état, et propose d'ouvrir une nouvelle année, de fermer un mois ou de rouvrir le dernier.

---

## 10. Envoyer les pages à Sage : les exports

BEKO garde **Sage** comme logiciel de comptabilité officiel. La nouvelle application ne le remplace pas : elle **prépare les pages et les lui envoie**. C'est comme faire ses devoirs au brouillon à la maison, puis les **recopier proprement** dans le cahier officiel de l'école.

Les pages sont envoyées par paquets, appelés **lots** :

1. **Préparer un lot.** Quelqu'un choisit une période (par exemple du 1er au 30 novembre). L'application montre ce que le lot contiendra, et prévient si quelque chose manque. À ce stade, **rien n'est encore figé**.
2. **Valider le lot.** Une **deuxième personne** (encore les quatre yeux) valide. À ce moment :
   - toutes les pages validées de la période passent à l'état **exportée**, et ne pourront plus jamais changer ;
   - l'application fabrique un **fichier Excel** au format attendu par Sage (avec les bonnes longueurs de champs : code journal, numéro de pièce, libellé…) ;
   - le fichier est **rangé dans les archives** avec une **empreinte** : une sorte de code secret calculé à partir du contenu. Si quelqu'un modifiait le fichier, l'empreinte ne correspondrait plus, et on le verrait.
3. **Télécharger le fichier** pour l'importer dans Sage. Chaque téléchargement est noté dans le journal d'audit (qui, quand).
4. **Annuler un lot**, avec un motif, si Sage a refusé le fichier. Les pages redeviennent alors envoyables, et le fichier refusé reste dans les archives.

Les pages du cahier **À-nouveaux** ne sont jamais envoyées à Sage (le chapitre suivant explique pourquoi).

**Ce que fait l'application (onglet « Exports vers Sage »).** Les lots en attente, exportés ou annulés, la préparation d'un nouveau lot, sa validation, le téléchargement et l'annulation.

---

## 11. Recopier les soldes du début : les à-nouveaux

Quand BEKO commence à utiliser la nouvelle application, Sage contient **déjà des années de comptabilité**. On ne va pas tout réécrire ! On recopie juste **combien il y a dans chaque boîte** au jour du départ. C'est comme commencer un **nouveau cahier** en écrivant en première page : « Report : il me reste 400 francs ». Ces montants s'appellent les **à-nouveaux**.

Comment ça marche dans l'application :

1. La comptabilité dépose la **balance de Sage** (la liste des boîtes avec leur montant) dans un fichier.
2. L'application montre d'abord un **aperçu**, sans rien écrire, et dit si tout est prêt.
3. Elle crée une **pièce d'à-nouveaux en brouillon**, dans le cahier À-nouveaux.
4. Une **deuxième personne** la valide, comme toute pièce manuelle.

Un détail malin : la boîte « argent des clients » (47310000) est **découpée client par client**, d'après ce que chaque client avait sur son compte la veille. S'il y a une petite différence entre Sage et la somme des clients, elle reste sur une ligne à part, **à expliquer**.

On ne fait cette recopie **qu'une fois par année**. Si on s'est trompé, on la contre-passe, puis on la refait. Et ces pages ne sont **jamais renvoyées à Sage**, puisque Sage connaît déjà ces montants.

---

## 12. Lire le cahier : les états comptables

Écrire, c'est bien ; mais il faut aussi pouvoir **relire** et **résumer**. Les **états** sont des rapports que l'application fabrique à partir des pages validées ou exportées (jamais à partir des brouillons).

| État | Image simple | Ce qu'il montre |
| --- | --- | --- |
| **Balance générale** | la photo de l'armoire | pour chaque boîte : ce qu'il y avait au début, ce qui est entré, ce qui est sorti, ce qui reste |
| **Grand livre** | l'histoire de chaque boîte | toutes les lignes d'une boîte, une par une, dans l'ordre |
| **Balance des tiers** | la liste « qui doit quoi » | ce que chaque client (ou autre personne) a dans chaque boîte |
| **Journal** | la relecture d'un cahier | toutes les pages d'un journal, dans l'ordre |
| **Centralisation** | le résumé des cahiers | pour chaque journal et chaque mois : le nombre de pages et les totaux au débit et au crédit |

Deux règles importantes :

- **Le report du début.** Pour les boîtes des familles 1 à 5 (ce qu'on possède et ce qu'on doit), on reprend **tout ce qui s'est passé avant**. Pour les boîtes des familles 6 à 8 (dépenses et gains), on **repart de zéro au début de chaque année** : on veut savoir combien on a gagné ou dépensé **cette année**.
- **La discrétion.** Si un client est « sensible » ou appartient à une autre agence, et que la personne qui lit n'a pas le droit de le voir, son nom est caché : son montant est regroupé avec d'autres, sans nom. Le total reste juste.

Si un rapport est trop long (plus de 5 000 lignes), l'application demande de choisir une période plus courte ou une seule boîte.

**Ce que fait l'application (onglet « États »).** On choisit l'état, la période et éventuellement un compte, puis on l'affiche à l'écran, on l'imprime depuis l'aperçu, ou on le télécharge en fichier Excel.

---

## 13. Le gardien : les contrôles

L'onglet **« Contrôles »** est comme un **gardien** qui fait le tour de la maison chaque jour et dit ce qui ne va pas. Il liste :

1. les **pages qui penchent** : débit différent du crédit (cela ne devrait jamais arriver) ;
2. les **opérations validées sans leur page** comptable ;
3. les **brouillons qui traînent** et attendent qu'on les valide ou les efface ;
4. les **mois passés encore ouverts**, qu'il faudrait fermer ;
5. les **sortes d'opération sans recette** (sans schéma).

Le comptable regarde cet onglet régulièrement. Quand tout est vide, tout va bien.

---

## 14. Le loyer des titres : les droits de garde

Cette partie se trouve dans le menu **Opérations › Droits de garde**, mais c'est aussi de la comptabilité.

BEKO **garde les titres** de ses clients (leurs actions, leurs obligations), un peu comme une **consigne** garde tes affaires à la gare. Ce service se paie : ce sont les **droits de garde**. C'est un petit **loyer**, calculé sur la valeur des titres.

### Chaque jour : le compteur tourne

À la fermeture de **chaque séance de bourse**, l'application calcule ce que chaque client doit pour chaque titre :

> valeur du titre × taux annuel × nombre de jours depuis la séance précédente ÷ 365

> **Exemple inventé.** Un client a des titres qui valent 10 000 000 FCFA. Le taux est de 0,20 % par an. Il s'est passé 1 jour.
> 10 000 000 × 0,20 % × 1 ÷ 365 ≈ 55 FCFA pour ce jour-là.

Le **taux** vient du **barème** : celui du compte s'il en a un, sinon celui de son groupe, sinon le barème standard. Ne paient pas : les comptes que BEKO ne fait que suivre sans garder les titres, son propre compte, les comptes du personnel, les titres non facturables, et les clients **exonérés**.

### Les exonérations

Une **exonération**, c'est une **dispense** : « ce client (ou ce titre) ne paie pas de droits de garde ». Elle est saisie par quelqu'un et **validée par une autre personne** (jamais par celle qui l'a saisie). Elle peut avoir une date de fin.

### À la fin d'une période : la campagne de factures

À la fin d'une période (par exemple un trimestre), on lance une **campagne** : l'application additionne tous les petits montants quotidiens pas encore facturés, et prépare **une facture par compte**.

1. Elle montre d'abord un **aperçu**.
2. On peut **écarter une facture** de la campagne (elle sera facturée plus tard).
3. La campagne passe par le **circuit de validation** (des personnes différentes valident).
4. À la **dernière validation** :
   - chaque facture reçoit son **numéro définitif**, dans une suite sans trou ;
   - si le client a **assez d'argent** sur son compte, la facture est **prélevée** tout de suite (avec sa pièce comptable) ;
   - sinon, elle reste **à régler**, et on pourra demander le prélèvement plus tard.

On peut **rejeter** une campagne (avec un motif) ou l'**annuler** : la période redevient alors facturable.

### Les avoirs : rendre de l'argent

Si on a facturé trop, on fait un **avoir** : c'est une **facture à l'envers**, qui rend de l'argent. Il est validé par une autre personne. Si la facture était déjà payée, l'avoir **rembourse** le compte du client ; sinon, il **diminue** ce qui reste à payer. La TVA suit le même taux que la facture.

---

## 15. Les règles de sécurité, en résumé

| Règle | Pourquoi |
| --- | --- |
| Chaque page est équilibrée (débit = crédit) | pour ne jamais perdre ni inventer d'argent |
| Une page validée ne se modifie pas : on la contre-passe | pour garder toute l'histoire, même les erreurs |
| Quatre yeux : celui qui écrit n'est pas celui qui valide | pour éviter les erreurs et les tricheries |
| Les numéros se suivent sans trou | pour voir tout de suite s'il manque une page |
| Les recettes, variantes et liens de banque ont une date | pour qu'une vieille page reste toujours vraie |
| Un mois fermé est fermé à clé | pour que les chiffres d'un mois ne bougent plus |
| Une page envoyée à Sage est figée pour toujours | pour que les deux logiciels disent la même chose |
| Le fichier envoyé à Sage a une empreinte | pour prouver qu'il n'a pas été modifié |
| Tout est noté dans le journal d'audit | pour savoir qui a fait quoi, et quand |
| Seule l'application (son serveur) écrit les pièces | pour qu'aucun autre programme ne glisse une page en douce |

---

## 16. Le voyage d'un franc, du début à la fin

Pour tout relier, suivons **un apport de 1 000 000 FCFA**, du guichet jusqu'à Sage :

1. **Au guichet.** Un employé saisit l'apport du client. C'est une opération **en attente**.
2. **Validation.** Un deuxième employé la valide. Au même instant, l'application :
   - ajoute 1 000 000 sur le compte espèces du client ;
   - lit la **recette** de l'apport en vigueur ce jour-là, et ses éventuelles **variantes** ;
   - écrit la **pièce** dans le cahier **Caisse** : débit 57110000, crédit 47310000 ;
   - la range dans le **mois** en cours, qui doit être ouvert.
3. **Le gardien** (les contrôles) vérifie qu'aucune opération n'est restée sans page et qu'aucune page ne penche.
4. **Fin du mois.** La comptabilité prépare un **lot** pour le mois ; une deuxième personne le valide ; le **fichier Excel** part dans Sage. La page devient **exportée**, figée.
5. **Fermeture.** La comptabilité **ferme le mois**.
6. **Les rapports.** La balance, le grand livre et la balance des tiers montrent ce million : dans la caisse, et comme une somme due au client.

Si l'apport avait été une erreur, on n'aurait rien effacé : on aurait **contre-passé** l'opération, et l'application aurait écrit la page inverse.

---

## 17. Ce qui reste à décider avec la comptabilité de BEKO

Certaines recettes ont été préparées par l'équipe technique et portent la mention « projet, à valider par la comptabilité ». Quelques points restent ouverts (voir `docs/QUESTIONS_OUVERTES_BEKO.md`, question Q-14) :

- le code du cahier des opérations diverses : `OD` ou `DO` ;
- la boîte de certains cahiers de banque ou de caisse ;
- le cahier à utiliser pour les comptes BGFI, SGC et Access Bank ;
- la relecture des recettes par le service comptable.

---

## 18. Le petit dictionnaire

| Mot | Explication simple |
| --- | --- |
| **À-nouveaux** | les montants recopiés au début, depuis l'ancien logiciel (Sage) |
| **Affectation** | une variante de recette : une autre boîte selon le client ou le titre |
| **Avoir** | une facture à l'envers, qui rend de l'argent |
| **Balance** | la photo de toutes les boîtes avec leurs montants |
| **Brouillon** | une page écrite au crayon, encore modifiable |
| **Campagne** | le moment où l'on fabrique toutes les factures de droits de garde d'une période |
| **Clôturer** | fermer un mois à clé |
| **Compte** | une boîte, avec un numéro et un nom |
| **Contre-passation** | une page qui dit l'inverse d'une autre, pour corriger sans effacer |
| **Crédit** | le côté de la page qui dit d'où vient l'argent |
| **Débit** | le côté de la page qui dit où arrive l'argent |
| **Droits de garde** | le loyer payé par le client pour que BEKO garde ses titres |
| **Empreinte** | un code calculé sur un fichier, qui change si on modifie le fichier |
| **Exercice** | une année de comptabilité |
| **Exonération** | une dispense de payer les droits de garde |
| **Export (lot)** | un paquet de pages envoyé à Sage |
| **Grand livre** | l'histoire détaillée de chaque boîte |
| **Journal** | un cahier pour une sorte d'activité (caisse, banque…) |
| **Période** | un mois de comptabilité |
| **Pièce (écriture)** | une page du cahier, avec au moins une ligne au débit et une au crédit |
| **Plan de comptes** | l'armoire avec toutes les boîtes |
| **Quatre yeux** | la règle : une personne écrit, une autre vérifie et valide |
| **Sage** | le logiciel de comptabilité officiel de BEKO, qui reçoit les pages |
| **Schéma** | la recette qui dit quoi écrire pour chaque sorte d'opération |
| **SYSCOHADA** | la règle commune de comptabilité des pays d'Afrique centrale et de l'Ouest |
| **Tiers** | une autre personne que BEKO : un client, une banque, l'État… |
| **Validée** | une page repassée au feutre, qu'on ne modifie plus |
