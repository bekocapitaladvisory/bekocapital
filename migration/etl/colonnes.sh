#!/usr/bin/env bash
# Colonnes Atlantis que la reprise ne lit pas : lesquelles portent réellement des données ?
#   1. node etl/check-colonnes.mjs  → output/mapping/REPRISE_COLONNES.csv (reprise / technique / non placée)
#   2. comptage sur AtlantisBeko    → output/mapping/REPRISE_COLONNES_NON_PLACEES.txt
#      (colonnes non placées ayant au moins une valeur ni vide ni nulle ; nombres seulement, aucune donnée)
set -euo pipefail
cd "$(dirname "$0")/.."

PASS="${BEKO_SQL_PASSWORD:-BekoMigration_Dev2026!}"

node etl/check-colonnes.mjs > output/mapping/REPRISE_COLONNES_RESUME.txt
head -2 output/mapping/REPRISE_COLONNES_RESUME.txt

docker compose exec -T sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$PASS" -C -I -b -d "${ATLANTIS_DB:-AtlantisBeko}" -s "|" -W -i /dev/stdin \
  < output/mapping/reprise_colonnes_non_placees.sql | grep -v "^-" > output/mapping/REPRISE_COLONNES_NON_PLACEES.txt

echo "Colonnes non placées portant des données : $(($(wc -l < output/mapping/REPRISE_COLONNES_NON_PLACEES.txt) - 1))"
echo "Détail : migration/output/mapping/REPRISE_COLONNES_NON_PLACEES.txt"
