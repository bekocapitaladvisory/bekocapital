-- Rapports internes (vague E, EXF-263) : positions par titre pour le contrôle des risques, échéancier des coupons et
-- remboursements, journal des opérations et soldes espèces, opérations sensibles, KYC expirés, suspens et ancienneté.
-- Rejouable.
USE Beko;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

INSERT INTO reporting.etat (code, nom, domaine, description, modele, envoyable, reglementaire, ordre, actif, cree_par)
SELECT v.code, v.nom, v.domaine, v.description, v.code, 0, 0, v.ordre, 1, N'etl_65'
FROM (VALUES
  (N'POSITIONS_PAR_TITRE_RISQUE', N'Positions par titre (contrôle des risques)', N'PORTEFEUILLE',
     N'Quantités, porteurs, intérêts courus et valorisation par titre au dernier cours validé, avec la part de chaque titre (EXF-263).', 28),
  (N'ECHEANCIER_COUPONS_A_VENIR', N'Échéancier des coupons et remboursements', N'INSTRUMENTS_FINANCIERS',
     N'Coupons, capital et annuités à payer sur une période, par tableau d''amortissement validé (EXF-263).', 28),
  (N'JOURNAL_OPERATIONS_COMPTABLE', N'Journal des opérations et soldes espèces', N'MOUVEMENTS',
     N'Mouvements validés de la période avec leur écriture comptable, et soldes des comptes espèces (EXF-263).', 28),
  (N'OPERATIONS_SENSIBLES', N'Opérations sensibles', N'ETATS_REGLEMENTAIRES',
     N'Opérations validées sur comptes sensibles ou forcées, avec leur auteur de forçage et leur motif (EXF-263).', 28),
  (N'KYC_EXPIRES', N'KYC expirés', N'ETATS_REGLEMENTAIRES',
     N'Clients dont la dernière revue KYC a dépassé sa prochaine échéance, ou jamais revus (EXF-263).', 29),
  (N'SUSPENS_ANCIENNETE', N'Suspens de rapprochement et ancienneté', N'PORTEFEUILLE',
     N'Suspens de rapprochement ouverts, du plus ancien au plus récent, avec leur synthèse par tranche d''ancienneté (EXF-263).', 29)
) AS v(code, nom, domaine, description, ordre)
WHERE NOT EXISTS (SELECT 1 FROM reporting.etat e WHERE e.code = v.code);
GO

INSERT INTO reporting.etat_parametre (id_etat, nom, libelle, type_valeur, ordre, cree_par)
SELECT e.id, v.nom, v.libelle, N'DATE', v.ordre, N'etl_65'
FROM reporting.etat e
JOIN (VALUES
  (N'POSITIONS_PAR_TITRE_RISQUE', N'DateReference', N'Date de référence', 1),
  (N'ECHEANCIER_COUPONS_A_VENIR', N'DateDebut', N'Date début', 1),
  (N'ECHEANCIER_COUPONS_A_VENIR', N'DateFin', N'Date fin', 2),
  (N'JOURNAL_OPERATIONS_COMPTABLE', N'DateDebut', N'Date début', 1),
  (N'JOURNAL_OPERATIONS_COMPTABLE', N'DateFin', N'Date fin', 2),
  (N'OPERATIONS_SENSIBLES', N'DateDebut', N'Date début', 1),
  (N'OPERATIONS_SENSIBLES', N'DateFin', N'Date fin', 2),
  (N'KYC_EXPIRES', N'DateReference', N'Date de référence', 1)
) AS v(code, nom, libelle, ordre) ON v.code = e.code
WHERE NOT EXISTS (SELECT 1 FROM reporting.etat_parametre p WHERE p.id_etat = e.id AND p.nom = v.nom);
GO
