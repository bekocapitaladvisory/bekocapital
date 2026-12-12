#!/usr/bin/env bash
# Applique un script SQL à la base en ligne sans la remplacer, par exemple une nouvelle migration qui ne lit pas Atlantis :
#   deploy/executer-sql.sh migration/etl/77_exemple_beko.sql
set -euo pipefail
[[ $# -eq 1 && -f "$1" ]] || { echo "Usage : $0 fichier.sql" >&2; exit 1; }
APP_SQL="${APP_SQL:-beko-capital-sql}"
DISTANT="/var/opt/mssql/backup/$(basename "$1")"

fly ssh console -a "$APP_SQL" -C "mkdir -p /var/opt/mssql/backup" > /dev/null
fly ssh console -a "$APP_SQL" -C "rm -f $DISTANT" > /dev/null
fly sftp put -a "$APP_SQL" "$1" "$DISTANT"
fly ssh console -a "$APP_SQL" -C "bash /opt/beko/executer.sh $DISTANT"
