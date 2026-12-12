#!/usr/bin/env bash
# Exécuté sur la machine Fly du SQL Server par deploy/pousser-base.sh : restaure la copie envoyée sous le nom Beko.
set -euo pipefail
/opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "${MSSQL_SA_PASSWORD:?}" -C -b -Q "
IF DB_ID(N'Beko') IS NOT NULL ALTER DATABASE Beko SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
RESTORE DATABASE Beko FROM DISK = N'/var/opt/mssql/backup/beko_demo.bak'
  WITH REPLACE, MOVE N'Beko' TO N'/var/opt/mssql/data/Beko.mdf', MOVE N'Beko_log' TO N'/var/opt/mssql/data/Beko_log.ldf';
ALTER DATABASE Beko SET MULTI_USER;"
rm -f /var/opt/mssql/backup/beko_demo.bak
echo "Base Beko restaurée."
