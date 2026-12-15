-- Vigilance LAB-FT sur toutes les opérations des clients et états LAB-FT (vague F, EXF-240, EXF-263 ; Q-95).
-- Types d'alerte levés par les règles attachées au compte ou au client : compte sensible (ALR-108), compte du
-- personnel (ALR-113), initié sur son titre (ALR-112). Domaine LABFT de la bibliothèque d'états et ses quatre états,
-- réservés au droit CONFORMITE.ALERTES.CONSULTER par l'application et jamais envoyés par courriel (envoyable = 0).
-- Ne lit pas Atlantis. Rejouable (WHERE NOT EXISTS).
USE Beko;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

INSERT INTO referentiel.liste_valeur (code_domaine, code, libelle, ordre, actif, cree_par)
SELECT N'TYPE_ALERTE_LABFT', v.code, v.libelle, v.ordre, 1, N'etl_79'
FROM (VALUES (N'OPERATION_COMPTE_SENSIBLE', N'Opération sur un compte sensible', 9),
             (N'OPERATION_PERSONNEL', N'Opération du personnel de la société', 10),
             (N'OPERATION_INITIE', N'Opération d''un initié sur son titre', 11)) AS v(code, libelle, ordre)
WHERE NOT EXISTS (SELECT 1 FROM referentiel.liste_valeur x WHERE x.code_domaine = N'TYPE_ALERTE_LABFT' AND x.code = v.code);
GO

INSERT INTO referentiel.liste_valeur (code_domaine, code, libelle, ordre, actif, cree_par)
SELECT N'DOMAINE_ETAT', N'LABFT', N'LAB-FT', 14, 1, N'etl_79'
WHERE NOT EXISTS (SELECT 1 FROM referentiel.liste_valeur WHERE code_domaine = N'DOMAINE_ETAT' AND code = N'LABFT');
GO

INSERT INTO reporting.etat (code, nom, domaine, description, modele, envoyable, reglementaire, ordre, actif, cree_par)
SELECT v.code, v.nom, N'LABFT', v.description, v.code, 0, 0, v.ordre, 1, N'etl_79'
FROM (VALUES
  (N'LABFT_REGISTRE_ALERTES', N'Registre des alertes LAB-FT',
     N'Alertes levées sur une période : type, client, opération, statut, personne chargée, clôture (EXF-240).', 1),
  (N'LABFT_SYNTHESE_ALERTES', N'Synthèse des alertes par type',
     N'Alertes levées sur une période par type : nouvelles, en cours, classées, déclarées, délai moyen de clôture (EXF-240).', 2),
  (N'LABFT_REGISTRE_DECLARATIONS', N'Registre des déclarations de soupçon',
     N'Déclarations à l''ANIF ouvertes ou transmises sur une période, avec leur statut et leur déclarant (EXF-240, Q-94).', 3),
  (N'LABFT_MESURES_VIGILANCE', N'Mesures de vigilance en vigueur',
     N'Clients sous surveillance, interdictions d''opérer et registre des initiés à une date (EXF-240, Q-92).', 4)
) AS v(code, nom, description, ordre)
WHERE NOT EXISTS (SELECT 1 FROM reporting.etat e WHERE e.code = v.code);
GO

INSERT INTO reporting.etat_parametre (id_etat, nom, libelle, type_valeur, ordre, cree_par)
SELECT e.id, v.nom, v.libelle, v.type_valeur, v.ordre, N'etl_79'
FROM reporting.etat e
JOIN (VALUES
  (N'LABFT_REGISTRE_ALERTES',      N'DateDebut',     N'Date début',                        N'DATE', 1),
  (N'LABFT_REGISTRE_ALERTES',      N'DateFin',       N'Date fin',                          N'DATE', 2),
  (N'LABFT_SYNTHESE_ALERTES',      N'DateDebut',     N'Date début',                        N'DATE', 1),
  (N'LABFT_SYNTHESE_ALERTES',      N'DateFin',       N'Date fin',                          N'DATE', 2),
  (N'LABFT_REGISTRE_DECLARATIONS', N'DateDebut',     N'Date début',                        N'DATE', 1),
  (N'LABFT_REGISTRE_DECLARATIONS', N'DateFin',       N'Date fin',                          N'DATE', 2),
  (N'LABFT_MESURES_VIGILANCE',     N'DateReference', N'Date de référence (facultative)',  N'DATE', 1)
) AS v(code, nom, libelle, type_valeur, ordre) ON v.code = e.code
WHERE NOT EXISTS (SELECT 1 FROM reporting.etat_parametre p WHERE p.id_etat = e.id AND p.nom = v.nom);
GO
