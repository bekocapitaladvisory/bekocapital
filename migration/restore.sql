-- Run after FILELISTONLY confirms logical names (see restore.sh).
-- Backup mounted read-only at /backup/
IF DB_ID(N'AtlantisBeko') IS NOT NULL
  BEGIN
    ALTER DATABASE AtlantisBeko
      SET SINGLE_USER 
      WITH ROLLBACK IMMEDIATE;
    DROP DATABASE AtlantisBeko;
  END


GO
RESTORE DATABASE AtlantisBeko FROM DISK = N'/backup/BD_ATLANTIS_SGI_V2_BEKO_23-11-2026.bak'
  WITH MOVE N'BD_ATLANTIS_SGI_V2' TO N'/var/opt/mssql/data/AtlantisBeko.mdf', MOVE N'BD_ATLANTIS_SGI_V2_log' TO N'/var/opt/mssql/data/AtlantisBeko_log.ldf', REPLACE, STATS = 10;