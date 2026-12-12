#!/usr/bin/env bash
# Essais des règles portées par le schéma Beko (test-contraintes.sql). Ne conserve aucune donnée.
set -euo pipefail
cd "$(dirname "$0")"

PASS="${BEKO_SQL_PASSWORD:-BekoMigration_Dev2026!}"
docker compose -f ../../docker-compose.yml exec -T sqlserver /opt/mssql-tools18/bin/sqlcmd \
  -S localhost -U sa -P "$PASS" -C -I -b -s "|" -W -i /dev/stdin < test-contraintes.sql | grep -v "^-"
