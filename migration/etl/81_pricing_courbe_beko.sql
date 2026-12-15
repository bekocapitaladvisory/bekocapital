-- Pricing et courbe des taux (vague F, EXF-213, FON-10 ; Q-97) : droits REFERENTIEL.PRICING.*, liste des types de
-- courbe, destinataires des alertes de pricing (ALR-081 à ALR-083).
--   CONSULTER : tous les profils qui consultent les cours ;
--   CALCULER  : calibrer la courbe, calculer les prix théoriques, saisir un prix manuel, tenir les écarts d'émetteur
--               (gérant, middle office) ;
--   VALIDER   : valider ou rejeter une courbe ou un prix calculé par un autre (middle office).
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
       N'REFERENTIEL',
       v.libelle,
       N'REFERENTIEL',
       v.ordre,
       N'etl_81'
FROM   (VALUES (N'REFERENTIEL.PRICING.CONSULTER', N'Écran Pricing : courbes des taux, prix théoriques, écarts d''émetteur', 5),
               (N'REFERENTIEL.PRICING.CALCULER', N'Calibrer la courbe, calculer les prix théoriques, saisir un prix, tenir les écarts d''émetteur', 6),
               (N'REFERENTIEL.PRICING.VALIDER', N'Valider ou rejeter une courbe ou un prix théorique (pas les siens)', 7)) AS v(code, libelle, ordre)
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
       N'etl_81'
FROM   securite.profil AS p
       INNER JOIN
       (VALUES (N'REFERENTIEL.PRICING.CONSULTER', N'ADMIN_SYSTEME'),
               (N'REFERENTIEL.PRICING.CONSULTER', N'EQUIPE_INFORMATIQUE'),
               (N'REFERENTIEL.PRICING.CONSULTER', N'BACK_OFFICE'),
               (N'REFERENTIEL.PRICING.CONSULTER', N'MIDDLE_OFFICE'),
               (N'REFERENTIEL.PRICING.CONSULTER', N'FRONT_OFFICE'),
               (N'REFERENTIEL.PRICING.CONSULTER', N'GERANT'),
               (N'REFERENTIEL.PRICING.CONSULTER', N'COMPTABILITE'),
               (N'REFERENTIEL.PRICING.CONSULTER', N'CONFORMITE'),
               (N'REFERENTIEL.PRICING.CONSULTER', N'DIRECTION'),
               (N'REFERENTIEL.PRICING.CONSULTER', N'AUDITEUR'),
               (N'REFERENTIEL.PRICING.CALCULER', N'GERANT'),
               (N'REFERENTIEL.PRICING.CALCULER', N'MIDDLE_OFFICE'),
               (N'REFERENTIEL.PRICING.VALIDER', N'MIDDLE_OFFICE')) AS v(fonctionnalite, profil)
       ON v.profil = p.code
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
INSERT INTO referentiel.liste_domaine (
  code_domaine,
  libelle
)
SELECT N'TYPE_COURBE',
       N'Type de courbe des taux'
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.liste_domaine
                   WHERE  code_domaine = N'TYPE_COURBE');


GO
INSERT INTO referentiel.liste_valeur (
  code_domaine,
  code,
  libelle,
  ordre,
  actif,
  cree_par
)
SELECT N'TYPE_COURBE',
       N'SOUVERAIN_CEMAC',
       N'Titres publics CEMAC',
       1,
       1,
       N'etl_81'
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.liste_valeur
                   WHERE  code_domaine = N'TYPE_COURBE'
                          AND code = N'SOUVERAIN_CEMAC');


GO
-- Le middle office valide la courbe : il reçoit aussi la variation anormale d'un paramètre et l'échec de calibrage.
INSERT INTO referentiel.alerte_regle_destinataire (
  id_alerte_regle,
  code_profil,
  escalade,
  cree_par
)
SELECT ar.id,
       N'MIDDLE_OFFICE',
       0,
       N'etl_81'
FROM   referentiel.alerte_regle AS ar
WHERE  ar.code IN (N'ALR-082', N'ALR-083')
       AND NOT EXISTS (SELECT 1
                       FROM   referentiel.alerte_regle_destinataire AS d
                       WHERE  d.id_alerte_regle = ar.id
                              AND d.code_profil = N'MIDDLE_OFFICE');


GO
