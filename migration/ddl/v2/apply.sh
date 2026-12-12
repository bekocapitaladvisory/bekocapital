#!/usr/bin/env bash
# Applique le DDL v2 (lots 0 à 6) sur le SQL Server local (migration/docker-compose.yml) : base Beko.
# Ne touche pas AtlantisBeko. S'arrête à la première erreur ; pour repartir de zéro : ./drop.sh
set -euo pipefail
cd "$(dirname "$0")"

PASS="${BEKO_SQL_PASSWORD:-BekoMigration_Dev2026!}"
# -I = QUOTED_IDENTIFIER ON (index filtrés) ; -b = arrêt à la première erreur
SQLCMD=(docker compose -f ../../docker-compose.yml exec -T sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$PASS" -C -I -b)

for f in [0-9][0-9]_*.sql; do
  echo "==> $f"
  "${SQLCMD[@]}" -i /dev/stdin < "$f"
done

echo "Base Beko prête."
