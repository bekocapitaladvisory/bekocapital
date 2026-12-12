-- Dépôts à terme : schémas comptables provisoires (Q-63). Suppose 45_plan_comptable_beko passé.
USE Beko;

SET NOCOUNT ON;

SET XACT_ABORT ON;

DECLARE @auteur AS NVARCHAR (128) = N'schemas_placement_dat_beko_20261207';

BEGIN TRANSACTION;

INSERT INTO compta.schema_comptable (
  code,
  libelle,
  id_type_operation,
  id_journal,
  date_debut,
  cree_par
)
SELECT v.code,
       v.libelle,
       ty.id,
       j.id,
       '2026-01-01',
       @auteur
FROM   (VALUES (N'SC_DAT_CAP', N'Souscription dépôt à terme (projet)', N'DAT_CAP', N'OD'), (N'SC_DAT_INT', N'Remboursement dépôt à terme (projet)', N'DAT_INT', N'OD')) AS v(code, libelle, type_operation, journal)
       INNER JOIN
       referentiel.type_operation AS ty
       ON ty.code = v.type_operation
       INNER JOIN
       compta.journal AS j
       ON j.code = v.journal
WHERE  NOT EXISTS (SELECT 1
                   FROM   compta.schema_comptable AS s
                   WHERE  s.code = v.code);

INSERT INTO compta.schema_comptable_ligne (
  id_schema,
  ordre,
  id_compte_general,
  sens,
  composante,
  libelle,
  cree_par
)
SELECT s.id,
       v.ordre,
       cg.id,
       v.sens,
       v.composante,
       v.libelle,
       @auteur
FROM   (VALUES (N'SC_DAT_CAP', 1, N'47310000', N'DEBIT', N'PRINCIPAL', N'Placement DAT : sortie de trésorerie client'), (N'SC_DAT_CAP', 2, N'52111000', N'CREDIT', N'TRESORERIE', N'Placement DAT : virement à la banque'), (N'SC_DAT_INT', 1, N'52111000', N'DEBIT', N'TRESORERIE', N'Remboursement DAT : retour banque'), (N'SC_DAT_INT', 2, N'47310000', N'CREDIT', N'PRINCIPAL', N'Remboursement DAT : trésorerie client'), (N'SC_DAT_INT', 3, N'70610020', N'CREDIT', N'REVENU', N'Intérêts du dépôt à terme')) AS v(schema_code, ordre, compte, sens, composante, libelle)
       INNER JOIN
       compta.schema_comptable AS s
       ON s.code = v.schema_code
       INNER JOIN
       compta.compte_general AS cg
       ON cg.numero = v.compte
WHERE  NOT EXISTS (SELECT 1
                   FROM   compta.schema_comptable_ligne AS l
                   WHERE  l.id_schema = s.id
                          AND l.ordre = v.ordre);

COMMIT TRANSACTION;