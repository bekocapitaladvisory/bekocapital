#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

# Restaure une sauvegarde Atlantis dans le conteneur SQL Server. Le dossier docs/ y est monté en lecture seule
# sous /backup/. Les sauvegardes sont confidentielles : elles ne sont pas versionnées (*.bak dans .gitignore).
#
#   ./restore.sh                                    sauvegarde de référence (23 novembre 2026) → base AtlantisBeko
#   ./restore.sh <fichier.bak>                      nouvelle sauvegarde de référence → base AtlantisBeko, qu'elle remplace
#   ./restore.sh <fichier.bak> <base> [position]    autre sauvegarde, dans une base à part, pour la comparer
#   ./restore.sh --sql <fichier.bak> <base> [position]   affiche le SQL sans l'exécuter
#
# AtlantisBeko est la base que lisent tous les scripts de reprise quand ATLANTIS_DB n'est pas donnée : elle porte
# toujours la sauvegarde de référence. Une base à part se nomme AtlantisBeko_<suffixe> et se lit en la désignant :
#   ./restore.sh BD_ATLANTIS_SGI_V2_BEKO_<date>.bak AtlantisBeko_<date>
#   ATLANTIS_DB=AtlantisBeko_<date> ./etl/run.sh --rebuild
# Un fichier .bak peut contenir plusieurs sauvegardes : la position (1 par défaut) désigne laquelle restaurer
# (RESTORE HEADERONLY, affiché ci-dessous, les liste).
# Une base du même nom est supprimée avant la restauration.
SEC=0
if [[ "${1:-}" == "--sql" ]]; then SEC=1; shift; fi
FICHIER="${1:-BD_ATLANTIS_SGI_V2_BEKO_23-11-2026.bak}"
BASE="${2:-AtlantisBeko}"
POSITION="${3:-1}"
[[ "$FICHIER" =~ ^[A-Za-z0-9._-]+\.bak$ ]] || { echo "Nom de fichier invalide : $FICHIER (attendu : un fichier .bak du dossier docs/)" >&2; exit 1; }
[[ "$BASE" =~ ^AtlantisBeko[A-Za-z0-9_]*$ ]] || { echo "Nom de base invalide : $BASE (attendu : AtlantisBeko ou AtlantisBeko_<suffixe>)" >&2; exit 1; }
[[ "$POSITION" =~ ^[1-9][0-9]*$ ]] || { echo "Position invalide : $POSITION" >&2; exit 1; }

SQLCMD=(docker compose exec -T sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P 'BekoMigration_Dev2026!' -C)
BAK="/backup/$FICHIER"

# restore.sql est écrit pour la sauvegarde de référence et la base AtlantisBeko : le fichier, la base et la position y sont remplacés.
sql() {
  sed -e "s/BD_ATLANTIS_SGI_V2_BEKO_23-11-2026\.bak/$FICHIER/" \
      -e "s/AtlantisBeko/$BASE/g" \
      -e "s/^  REPLACE,\$/  FILE = $POSITION,\n  REPLACE,/" restore.sql
}
if [[ "$SEC" == 1 ]]; then sql; exit 0; fi

echo "=== Sauvegardes contenues dans le fichier ==="
"${SQLCMD[@]}" -W -s "|" -Q "RESTORE HEADERONLY FROM DISK = N'$BAK';" | cut -d"|" -f6,19 | head -20

echo "=== Logical files in backup (position $POSITION) ==="
"${SQLCMD[@]}" -Q "RESTORE FILELISTONLY FROM DISK = N'$BAK' WITH FILE = $POSITION;"

echo ""
echo "=== Restore → $BASE (edit migration/restore.sql MOVE names if FILELISTONLY differs) ==="
sql | "${SQLCMD[@]}" -b -i /dev/stdin

echo "Restore finished : $BASE"
