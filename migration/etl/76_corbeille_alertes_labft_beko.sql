-- Corbeille d'alertes LAB-FT (vague F, EXF-240 à EXF-242 ; Q-16, Q-17, Q-90) : fonctionnalités CONFORMITE.ALERTES.* et
-- attribution aux profils ; types d'alerte levés par les scénarios (liste TYPE_ALERTE_LABFT).
-- Rejouable (WHERE NOT EXISTS).
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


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
       N'CONFORMITE',
       v.ordre,
       N'etl_76'
FROM   (VALUES (N'CONFORMITE', NULL, N'Conformité', 1),
               (N'CONFORMITE.ALERTES.CONSULTER', N'CONFORMITE', N'Consulter la corbeille d''alertes LAB-FT et le dossier d''analyse de chaque alerte', 2),
               (N'CONFORMITE.ALERTES.TRAITER', N'CONFORMITE', N'Affecter, analyser, classer ou déclarer une alerte LAB-FT ; rouvrir une alerte close', 3)) AS v(code, parent, libelle, ordre)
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
       N'etl_76'
FROM   (VALUES (N'CONFORMITE', N'CONSULTER'), (N'CONFORMITE', N'TRAITER'), (N'DIRECTION', N'CONSULTER'), (N'AUDITEUR', N'CONSULTER')) AS d(profil, droit)
       INNER JOIN
       securite.profil AS p
       ON p.code = d.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'CONFORMITE.ALERTES.' + d.droit
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
INSERT INTO referentiel.liste_valeur (
  code_domaine,
  code,
  libelle,
  ordre,
  actif,
  cree_par
)
SELECT N'TYPE_ALERTE_LABFT',
       v.code,
       v.libelle,
       v.ordre,
       1,
       N'etl_76'
FROM   (VALUES (N'MONTANT_INHABITUEL', N'Opération au-delà du seuil déclaratif', 3),
               (N'FRACTIONNEMENT', N'Fractionnement d''opérations sous le seuil', 4),
               (N'COMPTE_INACTIF_REACTIVE', N'Réactivation d''un compte dormant', 5)) AS v(code, libelle, ordre)
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.liste_valeur AS x
                   WHERE  x.code_domaine = N'TYPE_ALERTE_LABFT'
                          AND x.code = v.code);
