#!/usr/bin/env bash
# Supprime la base Beko (DDL v2) du SQL Server local, pour rejouer apply.sh depuis zéro.
# Ne touche pas AtlantisBeko. Efface aussi les données déjà chargées dans Beko.
set -euo pipefail
cd "$(dirname "$0")"

PASS="${BEKO_SQL_PASSWORD:-BekoMigration_Dev2026!}"
SQLCMD=(docker compose -f ../../docker-compose.yml exec -T sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$PASS" -C -I -b)

"${SQLCMD[@]}" -Q "
IF DB_ID(N'Beko') IS NOT NULL
BEGIN
  ALTER DATABASE Beko SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
  DROP DATABASE Beko;
  PRINT 'Base Beko supprimée';
END
ELSE
  PRINT 'La base Beko n''existe pas';
"
