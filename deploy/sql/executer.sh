#!/usr/bin/env bash
# Exécuté sur la machine Fly du SQL Server par deploy/executer-sql.sh : applique un script à la base Beko, puis l'efface.
set -euo pipefail
trap 'rm -f "$1"' EXIT
/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "${MSSQL_SA_PASSWORD:?}" -C -I -b -d Beko -i "$1"
