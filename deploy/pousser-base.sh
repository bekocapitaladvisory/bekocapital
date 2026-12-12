#!/usr/bin/env bash
# Envoie une copie anonymisée de la base locale Beko vers le SQL Server de Fly.io, où elle remplace la base en ligne :
# ce que l'équipe y a saisi depuis le dernier envoi est perdu.
#   1. copie Beko en BekoDemo sur le SQL Server local (migration/docker-compose.yml) ;
#   2. anonymise BekoDemo (deploy/anonymiser.sql), la sauvegarde, puis la supprime ;
#   3. téléverse la sauvegarde sur la machine Fly et la restaure sous le nom Beko.
# Préalables : fly auth login ; l'application SQL créée (deploy/sql/fly.toml).
set -euo pipefail
cd "$(dirname "$0")"

APP_SQL="${APP_SQL:-beko-capital-sql}"
PASS="${BEKO_SQL_PASSWORD:-BekoMigration_Dev2026!}"
COMPOSE=(docker compose -f ../migration/docker-compose.yml)
SQLCMD=("${COMPOSE[@]}" exec -T sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$PASS" -C -I -b)
CONTENEUR=$("${COMPOSE[@]}" ps -q sqlserver)
[[ -n "$CONTENEUR" ]] || { echo "Le SQL Server local ne tourne pas (docker compose up -d dans migration/)." >&2; exit 1; }

PDF=documents-demo/document.pdf
IMG=documents-demo/photo.png
PDF_SHA=$(shasum -a 256 "$PDF" | cut -d' ' -f1)
IMG_SHA=$(shasum -a 256 "$IMG" | cut -d' ' -f1)
PDF_TAILLE=$(wc -c < "$PDF" | tr -d ' ')
IMG_TAILLE=$(wc -c < "$IMG" | tr -d ' ')

mkdir -p .sortie
echo "1/4 Copie de Beko en BekoDemo"
"${SQLCMD[@]}" -Q "
BACKUP DATABASE Beko TO DISK = N'/var/opt/mssql/data/beko_copie.bak' WITH COPY_ONLY, INIT, COMPRESSION;
IF DB_ID(N'BekoDemo') IS NOT NULL BEGIN ALTER DATABASE BekoDemo SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE BekoDemo; END;
RESTORE DATABASE BekoDemo FROM DISK = N'/var/opt/mssql/data/beko_copie.bak'
  WITH MOVE N'Beko' TO N'/var/opt/mssql/data/BekoDemo.mdf', MOVE N'Beko_log' TO N'/var/opt/mssql/data/BekoDemo_log.ldf';" > /dev/null

echo "2/4 Anonymisation"
"${SQLCMD[@]}" -d BekoDemo -v PDF_SHA="$PDF_SHA" IMG_SHA="$IMG_SHA" PDF_TAILLE="$PDF_TAILLE" IMG_TAILLE="$IMG_TAILLE" -i /dev/stdin < anonymiser.sql

echo "3/4 Sauvegarde de la copie anonymisée"
"${SQLCMD[@]}" -Q "
BACKUP DATABASE BekoDemo TO DISK = N'/var/opt/mssql/data/beko_demo.bak' WITH COPY_ONLY, INIT, COMPRESSION;
ALTER DATABASE BekoDemo SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE BekoDemo;" > /dev/null
docker cp "$CONTENEUR:/var/opt/mssql/data/beko_demo.bak" .sortie/beko_demo.bak
docker exec "$CONTENEUR" rm -f /var/opt/mssql/data/beko_copie.bak /var/opt/mssql/data/beko_demo.bak
echo "   $(du -h .sortie/beko_demo.bak | cut -f1)"

echo "4/4 Envoi et restauration sur $APP_SQL"
fly ssh console -a "$APP_SQL" -C "mkdir -p /var/opt/mssql/backup" > /dev/null
fly ssh console -a "$APP_SQL" -C "rm -f /var/opt/mssql/backup/beko_demo.bak" > /dev/null
fly sftp put -a "$APP_SQL" .sortie/beko_demo.bak /var/opt/mssql/backup/beko_demo.bak
fly ssh console -a "$APP_SQL" -C "bash /opt/beko/restaurer.sh"
rm -f .sortie/beko_demo.bak

echo "Base en ligne remplacée. Relancez l'API pour vider ses connexions : fly apps restart beko-capital-api"
