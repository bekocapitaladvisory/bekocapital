-- Dépôts à terme (vague D) : fonctionnalités PLACEMENT.*, attribution aux profils, circuit DAT_CAP / DAT_INT.
-- Rejouable (WHERE NOT EXISTS). À lancer si Administration › Droits des rôles ne montre pas le module PLACEMENT.
USE Beko;


GO
INSERT INTO securite.politique_validation (
  id_type_operation,
  montant_seuil,
  nombre_niveaux,
  id_profil_requis,
  date_debut,
  cree_par
)
SELECT t.id,
       0,
       1,
       p.id,
       '2026-01-01',
       N'etl_56'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code IN (N'DAT_CAP', N'DAT_INT')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.politique_validation AS pv
                       WHERE  pv.id_type_operation = t.id);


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
       v.module,
       v.ordre,
       N'etl_56'
FROM   (VALUES (N'PLACEMENT', NULL, N'Dépôts à terme', N'PLACEMENT', 1), (N'PLACEMENT.CONSULTER', N'PLACEMENT', N'Consulter les placements en dépôt à terme et leurs remboursements', N'PLACEMENT', 2), (N'PLACEMENT.SAISIR', N'PLACEMENT', N'Saisir un placement ou un remboursement, rejeter un placement en attente', N'PLACEMENT', 3), (N'PLACEMENT.VALIDER', N'PLACEMENT', N'Valider ou rejeter un placement ou un remboursement (jamais les siens)', N'PLACEMENT', 4)) AS v(code, parent, libelle, module, ordre)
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
       N'etl_56'
FROM   (VALUES (N'PLACEMENT')) AS m(module)
       CROSS JOIN (VALUES (N'BACK_OFFICE', N'CONSULTER'), (N'MIDDLE_OFFICE', N'CONSULTER'), (N'FRONT_OFFICE', N'CONSULTER'), (N'GERANT', N'CONSULTER'), (N'COMPTABILITE', N'CONSULTER'), (N'CONFORMITE', N'CONSULTER'), (N'DIRECTION', N'CONSULTER'), (N'AUDITEUR', N'CONSULTER'), (N'BACK_OFFICE', N'SAISIR'), (N'MIDDLE_OFFICE', N'VALIDER'), (N'DIRECTION', N'VALIDER')) AS d(profil, droit)
       INNER JOIN
       securite.profil AS p
       ON p.code = d.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = m.module + N'.' + d.droit
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);