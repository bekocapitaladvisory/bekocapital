-- Éditions transverses du panneau « États clients et comptes » de l'espace client (vague E, EXF-128) absentes de la
-- bibliothèque : liste des comptes titre, dossiers incomplets, barème standard, portefeuilles clients, comptes
-- n'atteignant pas la provision. Sans critère : arrêtées au jour de l'édition. Rejouable.
USE Beko;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

INSERT INTO reporting.etat (code, nom, domaine, description, modele, envoyable, reglementaire, ordre, actif, cree_par)
SELECT v.code, v.nom, N'CLIENTS', v.description, v.code, 0, 0, v.ordre, 1, N'etl_71'
FROM (VALUES
  (N'LISTE_COMPTES_TITRE', N'Liste des comptes titre',
   N'Comptes titre visibles : titulaire, type, catégorie, mode de gestion, groupe, statut et date d''ouverture (EXF-128).', 40),
  (N'DOSSIERS_INCOMPLETS', N'Dossiers incomplets par client',
   N'Pièces exigées absentes ou expirées, client par client, pour les clients ayant un compte non clôturé (EXF-128, RGM-025).', 41),
  (N'BAREME_STANDARD', N'Barème tarifaire standard',
   N'Commissions du barème standard en vigueur, tranche par tranche : taux, forfait, minimum et maximum (EXF-128).', 42),
  (N'PORTEFEUILLES_CLIENTS', N'Liste des portefeuilles clients',
   N'Valorisation de chaque portefeuille non clôturé : titres, espèces et total (EXF-128).', 43),
  (N'COMPTES_SOUS_PROVISION', N'Comptes n''atteignant pas la provision',
   N'Comptes dont le disponible, découvert autorisé compris, est négatif, avec le montant à couvrir (EXF-128).', 44)
) AS v(code, nom, description, ordre)
WHERE NOT EXISTS (SELECT 1 FROM reporting.etat e WHERE e.code = v.code);
GO
