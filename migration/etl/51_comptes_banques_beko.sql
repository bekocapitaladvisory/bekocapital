-- Compte de trésorerie de chaque banque (Q-41, réponse du back office du 30 novembre 2026).
-- BEKO ne renseigne pas les numéros de ses comptes bancaires : un chèque ou un virement désigne seulement la banque,
-- choisie dans la liste des sociétés. Le compte 52 de cette banque porte la ligne de trésorerie de l'écriture.
-- Correspondance proposée d'après les libellés du plan de comptes Sage ; la comptabilité la corrige à l'écran
-- (Paramètres SDB, onglet Banques). Une banque sans compte 52 dans le plan reste sans correspondance.
USE Beko;
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @auteur NVARCHAR(128) = N'comptes_banques_20261130';

BEGIN TRANSACTION;

INSERT INTO compta.affectation_comptable (axe, valeur_axe, resident, id_compte_general, date_debut, cree_par)
SELECT N'BANQUE', s.code, NULL, cg.id, '2026-01-01', @auteur
FROM (VALUES
  (N'BGFICM', N'52111000'),     -- BGFI : BGFI BCA Operation Marche Financier
  (N'BGFI CMCX', N'52111000'),  -- BGFI Holding Corporation
  (N'01900', N'52112000'),      -- Société Générale Cameroun : SGC BANK ACCOUNT
  (N'ECOBANK-CM', N'52113000'), -- Ecobank Cameroun : ECOBANK ACCOUNT
  (N'10033', N'52115000'),      -- UBA : UBA MARCHE FINANCIER
  (N'00020', N'52118000'),      -- Union Bank of Cameroon : UBC BCA OPERATION
  (N'UCMACMCX', N'52118000')    -- Union Bank of Cameroon PLC
) v (societe, compte)
JOIN referentiel.societe s ON s.code = v.societe
JOIN compta.compte_general cg ON cg.numero = v.compte
WHERE NOT EXISTS (SELECT 1 FROM compta.affectation_comptable a WHERE a.axe = N'BANQUE' AND a.valeur_axe = s.code);

COMMIT;

SELECT s.sigle AS banque, cg.numero AS compte, cg.libelle
FROM compta.affectation_comptable a
JOIN referentiel.societe s ON s.code = a.valeur_axe
JOIN compta.compte_general cg ON cg.id = a.id_compte_general
WHERE a.axe = N'BANQUE' AND a.date_fin IS NULL
ORDER BY s.sigle;
