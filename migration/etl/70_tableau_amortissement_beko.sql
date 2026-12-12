-- Tableau d'amortissement d'une obligation dans la bibliothèque (vague E, EXF-299) : PDF, Excel et CSV d'une version du
-- tableau, la version validée par défaut. Pas d'équivalent dans Atlantis. Rejouable.
USE Beko;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

INSERT INTO reporting.etat (code, nom, domaine, description, modele, envoyable, reglementaire, ordre, actif, cree_par)
SELECT N'TABLEAU_AMORTISSEMENT', N'Tableau d''amortissement', N'INSTRUMENTS_FINANCIERS',
       N'Échéancier d''une obligation : caractéristiques, échéances, intérêts, capital remboursé, annuités et capital restant ; la version validée, ou une version désignée (EXF-299).',
       N'TABLEAU_AMORTISSEMENT', 0, 0, 27, 1, N'etl_70'
WHERE NOT EXISTS (SELECT 1 FROM reporting.etat e WHERE e.code = N'TABLEAU_AMORTISSEMENT');
GO

INSERT INTO reporting.etat_parametre (id_etat, nom, libelle, type_valeur, ordre, cree_par)
SELECT e.id, v.nom, v.libelle, v.type_valeur, v.ordre, N'etl_70'
FROM reporting.etat e
JOIN (VALUES
  (N'CodeTitre', N'Code du titre', N'TEXTE', 1),
  (N'Version', N'Version (vide : la version validée)', N'NOMBRE', 2)
) AS v(nom, libelle, type_valeur, ordre) ON 1 = 1
WHERE e.code = N'TABLEAU_AMORTISSEMENT'
  AND NOT EXISTS (SELECT 1 FROM reporting.etat_parametre p WHERE p.id_etat = e.id AND p.nom = v.nom);
GO
