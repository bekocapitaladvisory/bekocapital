-- Tables de la base Atlantis et nombre de lignes. La base est choisie par run-inventory.sh (ATLANTIS_DB).
SET NOCOUNT ON;

SELECT   s.name AS schema_name,
         t.name AS table_name,
         SUM(p.rows) AS row_count
FROM     sys.tables AS t
         INNER JOIN
         sys.schemas AS s
         ON t.schema_id = s.schema_id
         INNER JOIN
         sys.partitions AS p
         ON t.object_id = p.object_id
WHERE    p.index_id IN (0, 1)
         AND t.is_ms_shipped = 0
GROUP BY s.name, t.name
ORDER BY row_count DESC, s.name, t.name;