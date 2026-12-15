# bekocapital

Plateforme BEKO (back office et extranet) : API Fastify, interface React, base SQL Server. Démarrage en local : voir [`app/README.md`](app/README.md). **Présentation du nouveau système** (mardi) : [`PRESENTATION_NOUVEAU_SYSTEME_BEKO.md`](PRESENTATION_NOUVEAU_SYSTEME_BEKO.md).

## Publier le code

Le dépôt `origin` envoie **les deux** dépôts GitHub à chaque `git push` :

| Dépôt | Usage |
| --- | --- |
| [bekocapitaladvisory/bekocapital](https://github.com/bekocapitaladvisory/bekocapital) | Copie organisation |
| [rudryl/bekocapital](https://github.com/rudryl/bekocapital) | Déploiement Vercel (branche `main`) |

```sh
git add …
git commit -m "…"
git push
```

Après un push sur `main`, Vercel reconstruit l’application web (`vercel.json` à la racine ou racine de projet `app/web`). Les appels `/api` sont relayés vers l’API sur Fly (`app/web/vercel.json` / `vercel.json`).

Pour mettre à jour **l’API** sur Fly (pas seulement le front) :

```sh
fly auth login   # une fois par machine
./deploy/deployer-api.sh
./deploy/deployer-simulation.sh   # si app/simulation a changé
```

Applications Fly : `beko-capital-api` (HTTP public), `beko-capital-sql` (SQL Server, réseau privé uniquement), `beko-capital-simulation` (service de calcul Python, réseau privé uniquement), région `fra`.

## Mettre à jour la base sur Fly.io

Prérequis pour une **copie complète** de la base : SQL Server local en marche (`migration/docker-compose.yml`, port 14333) et base `Beko` chargée comme en développement.

### Remplacer toute la base en ligne (copie anonymisée)

Utile pour resynchroniser la démo avec votre machine locale. **Efface** les saisies faites en ligne depuis le dernier envoi.

```sh
./deploy/pousser-base.sh
./deploy/deployer-api.sh   # recommandé après : vider le pool de connexions
```

Le script copie `Beko` → `BekoDemo`, exécute [`deploy/anonymiser.sql`](deploy/anonymiser.sql), téléverse une sauvegarde sur `beko-capital-sql` et restaure sous le nom `Beko`. Les données clients réelles (noms, pièces, etc.) ne partent pas tels quels : voir Q-91 dans [`docs/QUESTIONS_OUVERTES_BEKO.md`](docs/QUESTIONS_OUVERTES_BEKO.md).

### Appliquer un script SQL sans tout remplacer

Pour une migration ETL qui **n’efface pas** les données en ligne (par exemple `migration/etl/77_…_beko.sql` sans lecture d’Atlantis) :

```sh
./deploy/executer-sql.sh migration/etl/NN_nom_beko.sql
```

Variable optionnelle : `APP_SQL=beko-capital-sql` (valeur par défaut).

### Secrets et contrôle

Les mots de passe base et session (`MSSQL_SA_PASSWORD`, `DB_PASSWORD`, `JWT_SECRET`) sont dans Fly, pas dans le dépôt :

```sh
fly secrets list -a beko-capital-api
fly secrets list -a beko-capital-sql
```

Santé API : https://beko-capital-api.fly.dev/api/sante

## Rappels

- Ne jamais committer `app/api/.env` (clés, mots de passe).
- `deploy/pousser-base.sh` peut prendre plusieurs minutes (anonymisation + transfert ~17 Mo).
- Si `fly sftp` ou `fly ssh` échoue au tunnel : `fly wireguard websockets enable` puis réessayer.