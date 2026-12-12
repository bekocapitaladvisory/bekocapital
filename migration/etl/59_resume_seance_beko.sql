-- Résumé de séance (vague E, EXF-102, RGM-013) : fonctionnalités SEANCE.RESUME.*. La consultation et l'édition
-- relèvent de SEANCE.CONSULTER. Le back office génère ; le middle office ou la direction valide, jamais le résumé
-- qu'il a lui-même généré, et annule une validation pour rouvrir la séance (Q-74).
-- Rejouable (WHERE NOT EXISTS).
USE Beko;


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
       N'SEANCE',
       v.libelle,
       N'SEANCE',
       v.ordre,
       N'etl_59'
FROM   (VALUES (N'SEANCE.RESUME.GENERER', N'Générer ou régénérer le résumé d''une séance', 6), (N'SEANCE.RESUME.VALIDER', N'Valider le résumé d''une séance clôturée (jamais celui qu''on a généré) ou annuler sa validation', 7)) AS v(code, libelle, ordre)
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
       N'etl_59'
FROM   (VALUES (N'BACK_OFFICE', N'GENERER'), (N'MIDDLE_OFFICE', N'VALIDER'), (N'DIRECTION', N'VALIDER')) AS d(profil, droit)
       INNER JOIN
       securite.profil AS p
       ON p.code = d.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'SEANCE.RESUME.' + d.droit
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);
