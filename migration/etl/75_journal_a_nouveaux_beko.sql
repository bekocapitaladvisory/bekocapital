-- Journal des à-nouveaux (Q-88) : il reçoit la reprise des soldes de Sage à la bascule. Ses pièces ne sont jamais
-- remises à Sage, qui tient déjà ces soldes. Code AN, à confirmer par la comptabilité. Ne lit pas Atlantis.
-- Rejouable : rien n'est créé si un journal de type A_NOUVEAUX existe déjà.
USE Beko;
GO

SET NOCOUNT ON;
SET XACT_ABORT ON;

IF NOT EXISTS (SELECT 1 FROM compta.journal WHERE type_journal = N'A_NOUVEAUX')
  INSERT INTO compta.journal (code, libelle, type_journal, cree_par)
  VALUES (N'AN', N'À-nouveaux', N'A_NOUVEAUX', N'journal_a_nouveaux_beko_20261210');

SELECT code, libelle, type_journal FROM compta.journal WHERE type_journal = N'A_NOUVEAUX';
