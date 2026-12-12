-- États comptables (vague F, EXF-250) : balance générale, grand livre, balance des tiers, journal et centralisation.
-- Nouveau domaine COMPTABILITE de la bibliothèque. Les états sont réservés au droit COMPTA.CONSULTER (code applicatif).
-- Rejouable.
USE Beko;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

INSERT INTO referentiel.liste_valeur (code_domaine, code, libelle, ordre, actif, cree_par)
SELECT N'DOMAINE_ETAT', N'COMPTABILITE', N'Comptabilité', 13, 1, N'etl_73'
WHERE NOT EXISTS (SELECT 1 FROM referentiel.liste_valeur WHERE code_domaine = N'DOMAINE_ETAT' AND code = N'COMPTABILITE');
GO

INSERT INTO reporting.etat (code, nom, domaine, description, modele, envoyable, reglementaire, ordre, actif, cree_par)
SELECT v.code, v.nom, N'COMPTABILITE', v.description, v.code, 0, 0, v.ordre, 1, N'etl_73'
FROM (VALUES
  (N'COMPTA_BALANCE_GENERALE', N'Balance générale',
     N'Report, mouvements et soldes de chaque compte sur une période, sous-totaux par classe ; regroupement possible sur les premiers chiffres du numéro (EXF-250).', 1),
  (N'COMPTA_GRAND_LIVRE', N'Grand livre',
     N'Lignes de chaque compte sur une période, avec report et solde progressif ; filtre par compte ou journal (EXF-250).', 2),
  (N'COMPTA_BALANCE_TIERS', N'Balance des tiers',
     N'Report, mouvements et soldes par tiers et par compte sur une période (EXF-250).', 3),
  (N'COMPTA_JOURNAL', N'Journal et centralisation',
     N'Pièces d''une période avec leurs lignes, puis totaux par journal et par mois ; filtre par journal (EXF-250).', 4)
) AS v(code, nom, description, ordre)
WHERE NOT EXISTS (SELECT 1 FROM reporting.etat e WHERE e.code = v.code);
GO

INSERT INTO reporting.etat_parametre (id_etat, nom, libelle, type_valeur, ordre, cree_par)
SELECT e.id, v.nom, v.libelle, v.type_valeur, v.ordre, N'etl_73'
FROM reporting.etat e
JOIN (VALUES
  (N'COMPTA_BALANCE_GENERALE', N'DateDebut', N'Date début', N'DATE', 1),
  (N'COMPTA_BALANCE_GENERALE', N'DateFin', N'Date fin', N'DATE', 2),
  (N'COMPTA_BALANCE_GENERALE', N'Compte', N'Début du numéro de compte', N'TEXTE', 3),
  (N'COMPTA_BALANCE_GENERALE', N'Regroupement', N'Regroupement (nombre de chiffres)', N'NOMBRE', 4),
  (N'COMPTA_GRAND_LIVRE', N'DateDebut', N'Date début', N'DATE', 1),
  (N'COMPTA_GRAND_LIVRE', N'DateFin', N'Date fin', N'DATE', 2),
  (N'COMPTA_GRAND_LIVRE', N'Compte', N'Début du numéro de compte', N'TEXTE', 3),
  (N'COMPTA_GRAND_LIVRE', N'Journal', N'Code du journal', N'TEXTE', 4),
  (N'COMPTA_BALANCE_TIERS', N'DateDebut', N'Date début', N'DATE', 1),
  (N'COMPTA_BALANCE_TIERS', N'DateFin', N'Date fin', N'DATE', 2),
  (N'COMPTA_BALANCE_TIERS', N'Compte', N'Début du numéro de compte', N'TEXTE', 3),
  (N'COMPTA_JOURNAL', N'DateDebut', N'Date début', N'DATE', 1),
  (N'COMPTA_JOURNAL', N'DateFin', N'Date fin', N'DATE', 2),
  (N'COMPTA_JOURNAL', N'Journal', N'Code du journal', N'TEXTE', 3)
) AS v(code, nom, libelle, type_valeur, ordre) ON v.code = e.code
WHERE NOT EXISTS (SELECT 1 FROM reporting.etat_parametre p WHERE p.id_etat = e.id AND p.nom = v.nom);
GO
