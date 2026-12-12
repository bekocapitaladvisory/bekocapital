-- Module comptable (vague F, EXF-250, EXF-251, RGM-075 ; Q-14, Q-15, Q-87) : fonctionnalités COMPTA.* et attribution
-- aux profils ; le fichier d'un lot d'export vers Sage est un document rattaché au lot (type_entite EXPORT_COMPTABLE).
-- Rejouable (WHERE NOT EXISTS, contrainte remplacée seulement si elle ignore EXPORT_COMPTABLE).
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
IF EXISTS (SELECT 1
           FROM   sys.check_constraints
           WHERE  name = N'CK_document_type_entite'
                  AND definition NOT LIKE N'%N''EXPORT_COMPTABLE''%')
  ALTER TABLE referentiel.document DROP CONSTRAINT CK_document_type_entite;


GO
IF NOT EXISTS (SELECT 1
               FROM   sys.check_constraints
               WHERE  name = N'CK_document_type_entite')
  ALTER TABLE referentiel.document
    ADD CONSTRAINT CK_document_type_entite CHECK (type_entite IN (N'TIERS', N'CLIENT', N'COMPTE_TITRE', N'DEMANDE_OUVERTURE',
                                                                  N'OPERATION', N'VIREMENT_INTERNE', N'SUCCESSION', N'ETAT',
                                                                  N'EXPORT_COMPTABLE'));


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
       N'COMPTA',
       v.libelle,
       N'COMPTA',
       v.ordre,
       N'etl_72'
FROM   (VALUES (N'COMPTA.CONSULTER', N'Consulter les pièces comptables, le plan de comptes, les journaux, les schémas, les périodes, les exports et les contrôles', 2),
               (N'COMPTA.SAISIR', N'Saisir, modifier ou supprimer ses pièces manuelles en brouillon, contre-passer une pièce manuelle, préparer ou annuler un lot d''export', 3),
               (N'COMPTA.VALIDER', N'Valider une pièce manuelle ou un lot d''export préparés par un autre utilisateur', 4),
               (N'COMPTA.PARAMETRER', N'Tenir le plan de comptes, les journaux et les schémas comptables ; ouvrir un exercice', 5),
               (N'COMPTA.CLOTURER', N'Clôturer une période comptable ou rouvrir la dernière période clôturée', 6)) AS v(code, libelle, ordre)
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
       N'etl_72'
FROM   (VALUES (N'COMPTABILITE', N'CONSULTER'), (N'COMPTABILITE', N'SAISIR'), (N'COMPTABILITE', N'VALIDER'), (N'COMPTABILITE', N'PARAMETRER'),
               (N'COMPTABILITE', N'CLOTURER'), (N'DIRECTION', N'CONSULTER'), (N'AUDITEUR', N'CONSULTER')) AS d(profil, droit)
       INNER JOIN
       securite.profil AS p
       ON p.code = d.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'COMPTA.' + d.droit
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);
