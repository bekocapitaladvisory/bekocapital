-- Vigilance LAB-FT (vague F, EXF-240, EXF-241 ; Q-17, Q-92) : surveillance des clients, interdiction d'opérer, listes
-- de sanctions et de personnes politiquement exposées, pays et fonctions à risque, filtrage des clients.
-- Fonctionnalités CONFORMITE.SURVEILLANCE.GERER et CONFORMITE.LISTES.GERER (profil Conformité) ; types d'alerte levés
-- par la surveillance, le filtrage et les juridictions à risque (liste TYPE_ALERTE_LABFT).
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
       N'CONFORMITE',
       v.libelle,
       N'CONFORMITE',
       v.ordre,
       N'etl_77'
FROM   (VALUES (N'CONFORMITE.SURVEILLANCE.GERER', N'Placer un client sous surveillance, lui interdire d''opérer, lever la surveillance ou l''interdiction', 4),
               (N'CONFORMITE.LISTES.GERER', N'Tenir les listes de sanctions, de PPE et la liste interne, les pays et fonctions à risque ; filtrer les clients', 5)) AS v(code, libelle, ordre)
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
       N'etl_77'
FROM   securite.profil AS p
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code IN (N'CONFORMITE.SURVEILLANCE.GERER', N'CONFORMITE.LISTES.GERER')
WHERE  p.code = N'CONFORMITE'
       AND NOT EXISTS (SELECT 1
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
       N'etl_77'
FROM   (VALUES (N'OPERATION_CLIENT_SURVEILLE', N'Opération d''un client sous surveillance', 6),
               (N'CORRESPONDANCE_LISTE', N'Correspondance sur une liste de sanctions ou de PPE', 7),
               (N'JURIDICTION_RISQUE', N'Opération d''un client lié à une juridiction à risque', 8)) AS v(code, libelle, ordre)
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.liste_valeur AS x
                   WHERE  x.code_domaine = N'TYPE_ALERTE_LABFT'
                          AND x.code = v.code);
