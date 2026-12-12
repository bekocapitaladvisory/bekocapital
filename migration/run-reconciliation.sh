#!/usr/bin/env bash
# Read-only reconciliation of the Atlantis ledger (see reconciliation.sql).
# Output holds account ids and balances: it goes to output/, which is git-ignored.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p output

SA_PASSWORD="${MSSQL_SA_PASSWORD:-BekoMigration_Dev2026!}"
# Autre base que la sauvegarde de référence : ATLANTIS_DB=AtlantisBeko_<date> ./run-reconciliation.sh
SRC="${ATLANTIS_DB:-AtlantisBeko}"
[[ "$SRC" =~ ^[A-Za-z][A-Za-z0-9_]*$ ]] || { echo "ATLANTIS_DB invalide : $SRC" >&2; exit 1; }
SQLCMD=(docker compose exec -T sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$SA_PASSWORD" -C)

"${SQLCMD[@]}" -d "$SRC" -i /dev/stdin -s "|" -W < reconciliation.sql \
  | grep -v '^-' > output/reconciliation.txt

echo "Wrote output/reconciliation.txt ($(wc -l < output/reconciliation.txt | tr -d ' ') lines)"
