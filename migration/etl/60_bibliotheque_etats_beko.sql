-- Bibliothèque d'états et archivage des éditions (vague E, EXF-260, EXF-264, EXF-265, EXD-036, CNF-004).
-- Droits REPORTING.* ; le fichier d'une édition est un document rattaché à l'état (type_entite ETAT) ; le résumé de
-- séance entre dans la bibliothèque, avec les états réglementaires (Q-75).
-- Rejouable (WHERE NOT EXISTS, contrainte remplacée seulement si elle ignore ETAT).
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
IF EXISTS (SELECT 1
           FROM   sys.check_constraints
           WHERE  name = N'CK_document_type_entite'
                  AND definition NOT LIKE N'%N''ETAT''%')
  ALTER TABLE referentiel.document DROP CONSTRAINT CK_document_type_entite;


GO
IF NOT EXISTS (SELECT 1
               FROM   sys.check_constraints
               WHERE  name = N'CK_document_type_entite')
  ALTER TABLE referentiel.document
    ADD CONSTRAINT CK_document_type_entite CHECK (type_entite IN (N'TIERS', N'CLIENT', N'COMPTE_TITRE', N'DEMANDE_OUVERTURE',
                                                                  N'OPERATION', N'VIREMENT_INTERNE', N'SUCCESSION', N'ETAT'));


GO
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT v.code,
       v.parent,
       v.libelle,
       N'REPORTING',
       v.ordre,
       N'etl_60'
FROM   (VALUES (N'REPORTING', NULL, N'Reporting', 1), (N'REPORTING.CONSULTER', N'REPORTING', N'Consulter la bibliothèque d''états et ouvrir les éditions archivées', 2), (N'REPORTING.EDITER', N'REPORTING', N'Éditer un état, l''archiver et le rééditer', 3), (N'REPORTING.ADMINISTRER', N'REPORTING', N'Activer ou désactiver un état de la bibliothèque', 4)) AS v(code, parent, libelle, ordre)
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.fonctionnalite AS f
                   WHERE  f.code = v.code);


GO
INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'etl_60'
FROM   (VALUES (N'BACK_OFFICE', N'CONSULTER'), (N'BACK_OFFICE', N'EDITER'), (N'MIDDLE_OFFICE', N'CONSULTER'), (N'MIDDLE_OFFICE', N'EDITER'), (N'COMPTABILITE', N'CONSULTER'), (N'COMPTABILITE', N'EDITER'), (N'CONFORMITE', N'CONSULTER'), (N'CONFORMITE', N'EDITER'), (N'DIRECTION', N'CONSULTER'), (N'DIRECTION', N'EDITER'), (N'GERANT', N'CONSULTER'), (N'AUDITEUR', N'CONSULTER'), (N'ADMIN_SYSTEME', N'CONSULTER'), (N'ADMIN_SYSTEME', N'ADMINISTRER')) AS d(profil, droit)
       INNER JOIN
       securite.profil AS p
       ON p.code = d.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'REPORTING.' + d.droit
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
INSERT INTO reporting.etat (
  code,
  nom,
  domaine,
  description,
  modele,
  envoyable,
  reglementaire,
  ordre,
  actif,
  cree_par
)
SELECT N'RESUME_SEANCE',
       N'Résumé de séance',
       N'ETATS_REGLEMENTAIRES',
       N'Pièce justificative de la journée (EXF-102) : les 54 lignes du résumé, par rubrique. Seul un résumé validé s''archive.',
       N'ResumeSeance',
       0,
       1,
       1,
       1,
       N'etl_60'
WHERE  NOT EXISTS (SELECT 1
                   FROM   reporting.etat
                   WHERE  code = N'RESUME_SEANCE');


GO
INSERT INTO reporting.etat_parametre (
  id_etat,
  nom,
  libelle,
  type_valeur,
  ordre,
  cree_par
)
SELECT e.id,
       N'Date',
       N'Date Séance',
       N'DATE',
       1,
       N'etl_60'
FROM   reporting.etat AS e
WHERE  e.code = N'RESUME_SEANCE'
       AND NOT EXISTS (SELECT 1
                       FROM   reporting.etat_parametre AS p
                       WHERE  p.id_etat = e.id
                              AND p.nom = N'Date');
