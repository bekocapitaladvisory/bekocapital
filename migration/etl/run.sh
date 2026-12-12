#!/usr/bin/env bash
# Reprise Atlantis → Beko sur le SQL Server local (migration/docker-compose.yml).
#   ./etl/run.sh             charge une base Beko neuve (créée par ./ddl/v2/apply.sh)
#   ./etl/run.sh --rebuild   supprime la base Beko, la recrée, puis la charge
# AtlantisBeko, qui porte la sauvegarde de référence (./restore.sh), n'est que lue. S'arrête à la première erreur.
# Compte rendu : output/reprise.txt ; sa première ligne dit quelle base et quelle sauvegarde ont été lues.
# Autre sauvegarde Atlantis : la restaurer sous un autre nom et le donner dans ATLANTIS_DB, par exemple
#   ATLANTIS_DB=AtlantisBeko_20261231 ./etl/run.sh --rebuild
# Les scripts nomment la base source « AtlantisBeko » ; ce nom est remplacé à la volée, les fichiers ne changent pas.
set -euo pipefail
cd "$(dirname "$0")/.."

PASS="${BEKO_SQL_PASSWORD:-BekoMigration_Dev2026!}"
SQLCMD=(docker compose exec -T sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "$PASS" -C -I -b -s "|" -W)
SRC="${ATLANTIS_DB:-AtlantisBeko}"
[[ "$SRC" =~ ^[A-Za-z][A-Za-z0-9_]*$ ]] || { echo "ATLANTIS_DB invalide : $SRC" >&2; exit 1; }

if [[ "${1:-}" == "--rebuild" ]]; then
  ./ddl/v2/drop.sh
  ./ddl/v2/apply.sh > /dev/null
  echo "Base Beko recréée."
fi

mkdir -p output
# Date de la sauvegarde restaurée dans la base source, lue dans l'historique des restaurations du serveur.
PRISE=$("${SQLCMD[@]}" -h -1 -Q "SET NOCOUNT ON; SELECT TOP 1 CONVERT(VARCHAR(16), b.backup_finish_date, 120) FROM msdb.dbo.restorehistory r JOIN msdb.dbo.backupset b ON b.backup_set_id = r.backup_set_id WHERE r.destination_database_name = N'$SRC' ORDER BY r.restore_date DESC;" | tr -d '\r' | grep -E "^[0-9]{4}-" | head -1 || true)
echo "Base source : $SRC (sauvegarde Atlantis du ${PRISE:-date inconnue})" | tee output/reprise.txt
for f in etl/[0-9][0-9]_*.sql; do
  echo "==> $f" | tee -a output/reprise.txt
  sed -E "s/AtlantisBeko([^A-Za-z0-9_]|\$)/${SRC}\\1/g" "$f" | "${SQLCMD[@]}" -i /dev/stdin 2>&1 | grep -v -e "^-" -e "^Changed database context" -e "^Warning: Null value is eliminated" | tee -a output/reprise.txt
done

echo "Reprise terminée. Compte rendu : migration/output/reprise.txt"
