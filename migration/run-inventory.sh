#!/usr/bin/env bash
# Catalogue de la base Atlantis restaurée : tables, colonnes et clés étrangères. Lecture seule ; aucune donnée
# de client n'est écrite, seulement des noms de tables et de colonnes et des nombres de lignes.
#   output/inventory-by-rows.txt   une ligne par table, avec son nombre de lignes
#   output/all-columns.txt         une ligne par colonne des tables non vides (lu par etl/check-colonnes.mjs et mapping/build-coverage-matrix.mjs)
#   output/all-fks.txt             une ligne par colonne de clé étrangère
# Autre base que la sauvegarde de référence : ATLANTIS_DB=AtlantisBeko_<date> ./run-inventory.sh
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p output

SRC="${ATLANTIS_DB:-AtlantisBeko}"
[[ "$SRC" =~ ^[A-Za-z][A-Za-z0-9_]*$ ]] || { echo "ATLANTIS_DB invalide : $SRC" >&2; exit 1; }
SQLCMD=(docker compose exec -T sqlserver /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P 'BekoMigration_Dev2026!' -C)

echo "=== Tables et nombres de lignes ($SRC) ==="
"${SQLCMD[@]}" -d "$SRC" -i /dev/stdin -s "|" -W < inventory.sql > output/inventory-by-rows.txt

echo "=== Colonnes ==="
"${SQLCMD[@]}" -d "$SRC" -Q "
SET NOCOUNT ON;
SELECT s.name AS schema_name, t.name AS table_name,
       (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = t.object_id AND p.index_id IN (0, 1)) AS row_count,
       c.column_id, c.name AS column_name, ty.name AS type_name, c.max_length, c.is_nullable
FROM sys.tables t
JOIN sys.schemas s ON s.schema_id = t.schema_id
JOIN sys.columns c ON c.object_id = t.object_id
JOIN sys.types ty ON ty.user_type_id = c.user_type_id
WHERE t.is_ms_shipped = 0
  AND (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = t.object_id AND p.index_id IN (0, 1)) > 0
ORDER BY s.name, t.name, c.column_id;
" -s "|" -W > output/all-columns.txt

echo "=== Clés étrangères ==="
"${SQLCMD[@]}" -d "$SRC" -Q "
SET NOCOUNT ON;
SELECT OBJECT_SCHEMA_NAME(f.parent_object_id) AS child_schema, OBJECT_NAME(f.parent_object_id) AS child_table,
       COL_NAME(fc.parent_object_id, fc.parent_column_id) AS child_col,
       OBJECT_SCHEMA_NAME(f.referenced_object_id) AS parent_schema, OBJECT_NAME(f.referenced_object_id) AS parent_table,
       COL_NAME(fc.referenced_object_id, fc.referenced_column_id) AS parent_col
FROM sys.foreign_keys f
JOIN sys.foreign_key_columns fc ON fc.constraint_object_id = f.object_id
ORDER BY child_schema, child_table, child_col, parent_table;
" -s "|" -W > output/all-fks.txt

echo "Écrit : output/inventory-by-rows.txt, output/all-columns.txt, output/all-fks.txt"
