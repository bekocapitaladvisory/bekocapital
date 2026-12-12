-- États du domaine Clients (vague E, EXF-261).
-- Ajoute les 18 états du domaine CLIENTS décrits dans EXF-261 et leurs paramètres.
-- Rejouable.
USE Beko;
GO
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO

INSERT INTO reporting.etat (code, nom, domaine, description, modele, envoyable, reglementaire, ordre, actif, cree_par)
SELECT v.code, v.nom, N'CLIENTS', v.description, v.code, 0, 0, v.ordre, 1, N'etl_66'
FROM (VALUES
  (N'CLIENTS_LISTE',                N'Liste des clients',                                N'Répertoire des clients avec type, pays de résidence, zone, statut et nombre de comptes (EXF-261).', 10),
  (N'CLIENTS_PAR_TITRE',            N'État des clients par titre',                       N'Porteurs par instrument financier : quantités détenues, CMP et coût d''acquisition (EXF-261).', 11),
  (N'CLIENTS_PAR_TITRE_DEPOSITAIRE',N'Clients par titre et compte dépositaire',          N'Répartition des porteurs par compte dépositaire et par titre (EXF-261).', 12),
  (N'COMPTES_SANS_TITRE',           N'Comptes sans titre',                               N'Comptes opérationnels ne détenant aucun titre en portefeuille, avec leur solde espèces (EXF-261).', 13),
  (N'SITUATION_COMPTES_ESPECES',    N'Situation des comptes espèces',                    N'Soldes comptables, disponibles et bloqués de tous les comptes espèces (EXF-261).', 14),
  (N'COMPTES_SANS_ACTIVITE',        N'Comptes sans activité',                            N'Comptes opérationnels sans opération validée sur la période demandée (EXF-261).', 15),
  (N'COMPTES_DORMANTS',             N'Comptes dormants',                                 N'Comptes opérationnels sans mouvement depuis un nombre de mois donné (EXF-261).', 16),
  (N'OUVERTURES_COMPTES_PERIODE',   N'Ouvertures de comptes par période',                N'Comptes ouverts sur la période, avec catégorie, mode de gestion et statut (EXF-261).', 17),
  (N'CLIENTS_PAR_PAYS',             N'Liste des clients par pays',                       N'Clients regroupés par pays de résidence, avec sous-totaux (EXF-261).', 18),
  (N'CLIENTS_PAR_ZONE',             N'Liste des clients par zone géographique',          N'Clients regroupés par zone géographique, avec sous-totaux (EXF-261).', 19),
  (N'COMPTES_CONTACTS',             N'Liste des comptes avec leurs contacts',            N'Comptes clients avec adresses courriel et numéros de téléphone (EXF-261).', 20),
  (N'MODIFICATIONS_COMPTES',        N'État des modifications de comptes',                N'Modifications enregistrées au journal d''audit sur les comptes et clients sur une période (EXF-261).', 21),
  (N'CLIENTS_BOURSE_EN_LIGNE',      N'Clients ayant accès à la bourse en ligne',         N'Clients disposant d''un accès extranet, statut et dernière connexion (EXF-261).', 22),
  (N'SITUATION_COMPTES_CLIENTELE',  N'Situation des comptes de la clientèle',            N'Synthèse du parc de comptes par statut, catégorie et mode de gestion (EXF-261).', 23),
  (N'LISTE_PPE',                    N'Liste des personnes politiquement exposées (PPE)', N'Clients déclarés PPE ou proches de PPE, fonction et dates de mandat (EXF-261).', 24),
  (N'BALANCE_COMPTES_TIERS',        N'Balance des comptes tiers',                        N'Synthèse par client : solde espèces, positions titres et coût d''acquisition (EXF-261).', 25),
  (N'PIECES_IDENTITE_EXPIREES',     N'Comptes avec document d''identité expiré',         N'Clients dont une pièce d''identité est expirée à la date de référence (EXF-261).', 26),
  (N'CLIENTS_PAR_APPORTEUR',        N'Clients par apporteur d''affaires',                N'Comptes regroupés par apporteur d''affaires, avec sous-totaux (EXF-261).', 27)
) AS v(code, nom, description, ordre)
WHERE NOT EXISTS (SELECT 1 FROM reporting.etat e WHERE e.code = v.code);
GO

INSERT INTO reporting.etat_parametre (id_etat, nom, libelle, type_valeur, ordre, cree_par)
SELECT e.id, v.nom, v.libelle, v.type_valeur, v.ordre, N'etl_66'
FROM reporting.etat e
JOIN (VALUES
  (N'CLIENTS_PAR_TITRE',             N'CodeTitre',     N'Code titre (optionnel)', N'TEXTE',  1),
  (N'CLIENTS_PAR_TITRE_DEPOSITAIRE', N'CodeTitre',     N'Code titre (optionnel)', N'TEXTE',  1),
  (N'COMPTES_SANS_ACTIVITE',         N'DateDebut',     N'Date début',             N'DATE',   1),
  (N'COMPTES_SANS_ACTIVITE',         N'DateFin',       N'Date fin',               N'DATE',   2),
  (N'COMPTES_DORMANTS',              N'Mois',          N'Inactivité (mois)',      N'NOMBRE', 1),
  (N'OUVERTURES_COMPTES_PERIODE',    N'DateDebut',     N'Date début',             N'DATE',   1),
  (N'OUVERTURES_COMPTES_PERIODE',    N'DateFin',       N'Date fin',               N'DATE',   2),
  (N'MODIFICATIONS_COMPTES',         N'DateDebut',     N'Date début',             N'DATE',   1),
  (N'MODIFICATIONS_COMPTES',         N'DateFin',       N'Date fin',               N'DATE',   2),
  (N'PIECES_IDENTITE_EXPIREES',      N'DateReference', N'Date de référence',      N'DATE',   1)
) AS v(code, nom, libelle, type_valeur, ordre) ON v.code = e.code
WHERE NOT EXISTS (
  SELECT 1 FROM reporting.etat_parametre p WHERE p.id_etat = e.id AND p.nom = v.nom
);
GO
