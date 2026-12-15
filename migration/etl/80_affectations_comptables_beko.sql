-- Affectations comptables par axe (vague F, EXF-251, QO-05 ; Q-96).
-- Une affectation remplace, sur les lignes du schéma qui portent sa composante, le compte du schéma par le sien,
-- selon le type de personne du client, le type ou la catégorie comptable du titre, ou la société émettrice du titre.
-- L'axe BANQUE garde son rôle : le compte de trésorerie de la banque (composante TRESORERIE, implicite).
-- Ne lit pas Atlantis : aucune affectation n'y était renseignée. Rejouable.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
IF COL_LENGTH(N'compta.affectation_comptable', N'composante') IS NULL
  ALTER TABLE compta.affectation_comptable ADD composante NVARCHAR (32) NULL;


GO
IF EXISTS (SELECT 1
           FROM   sys.key_constraints
           WHERE  name = N'UQ_affectation_comptable'
                  AND parent_object_id = OBJECT_ID(N'compta.affectation_comptable'))
   AND NOT EXISTS (SELECT 1
                   FROM   sys.index_columns ic
                          JOIN sys.indexes i
                            ON i.object_id = ic.object_id
                               AND i.index_id = ic.index_id
                   WHERE  i.name = N'UQ_affectation_comptable'
                          AND COL_NAME(ic.object_id, ic.column_id) = N'composante')
  ALTER TABLE compta.affectation_comptable DROP CONSTRAINT UQ_affectation_comptable;


GO
IF NOT EXISTS (SELECT 1
               FROM   sys.key_constraints
               WHERE  name = N'UQ_affectation_comptable'
                      AND parent_object_id = OBJECT_ID(N'compta.affectation_comptable'))
  ALTER TABLE compta.affectation_comptable
    ADD CONSTRAINT UQ_affectation_comptable UNIQUE (axe, valeur_axe, resident, composante, date_debut);


GO
-- BANQUE : sans composante ; autres axes : une composante du schéma, hors trésorerie (celle de la banque).
IF NOT EXISTS (SELECT 1
               FROM   sys.check_constraints
               WHERE  name = N'CK_affectation_comptable_composante')
  ALTER TABLE compta.affectation_comptable
    ADD CONSTRAINT CK_affectation_comptable_composante CHECK ((axe = N'BANQUE'
                                                               AND composante IS NULL)
                                                              OR (axe <> N'BANQUE'
                                                                  AND composante IN (N'PRINCIPAL', N'COMMISSION', N'COMMISSION_MARCHE',
                                                                                     N'TVA', N'IRCM', N'CHARGE', N'MARGE', N'REVENU')));


GO
SELECT COL_LENGTH(N'compta.affectation_comptable', N'composante') AS composante,
       (SELECT COUNT(*)
        FROM   sys.check_constraints
        WHERE  name = N'CK_affectation_comptable_composante') AS controle;
