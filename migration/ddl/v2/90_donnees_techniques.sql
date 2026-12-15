-- Données techniques sans lesquelles le schéma ne fonctionne pas. Rejouable.
--   XAF : devise système (DEC-11), valeur par défaut des colonnes code_devise.
--   REGUL_REPRISE : type d'opération des régularisations de reprise, non saisissable
--     (docs/RAPPROCHEMENT_ATLANTIS.md §6, règle 6).
--   REGUL_MANUELLE : correction d'un solde ou d'une position par le personnel de BEKO (décision du
--     25 novembre 2026). Saisissable ; validée par un second utilisateur du middle office
--     (politique de validation ci-dessous, trigger tenue.TR_operation_regularisation_manuelle).
--   Profils du cahier des charges (§3.1, EXF-020) : les rôles que l'administrateur attribue aux utilisateurs
--     (réponse de BEKO à Q-20). Ils sont créés sans droit : la matrice des droits par écran et par action
--     (EXF-022, QO-08) est produite en conception et validée par la conformité.
-- Les autres référentiels (types d'opération métier, listes, barèmes…) viennent de la reprise Atlantis.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
IF NOT EXISTS (SELECT 1
               FROM   referentiel.devise
               WHERE  code_iso = N'XAF')
  INSERT  INTO referentiel.devise (
    code_iso,
    libelle,
    symbole,
    nb_decimales,
    devise_systeme,
    cree_par
  )
  VALUES                          (N'XAF', N'Franc CFA (BEAC)', N'FCFA', 0, 1, N'ddl_v2');

IF NOT EXISTS (SELECT 1
               FROM   referentiel.type_operation
               WHERE  code = N'REGUL_REPRISE')
  INSERT  INTO referentiel.type_operation (
    code,
    libelle,
    famille,
    sens_especes,
    impact_titres,
    genere_ecriture,
    virement_bancaire,
    saisissable,
    cree_par
  )
  VALUES                                  (N'REGUL_REPRISE', N'Régularisation de reprise Atlantis', N'REPRISE', N'VARIABLE', N'VARIABLE', 0, 0, 0, N'ddl_v2');

IF NOT EXISTS (SELECT 1
               FROM   referentiel.type_operation
               WHERE  code = N'REGUL_MANUELLE')
  INSERT  INTO referentiel.type_operation (
    code,
    libelle,
    famille,
    sens_especes,
    impact_titres,
    genere_ecriture,
    virement_bancaire,
    saisissable,
    cree_par
  )
  VALUES                                  (N'REGUL_MANUELLE', N'Régularisation manuelle', N'REGULARISATION', N'VARIABLE', N'VARIABLE', 1, 0, 1, N'ddl_v2');


GO
INSERT INTO securite.profil (
  code,
  intitule,
  description,
  extranet,
  cree_par
)
SELECT v.code,
       v.intitule,
       v.description,
       v.extranet,
       N'ddl_v2'
FROM   (VALUES (N'ADMIN_SYSTEME', N'Administrateur système', N'Paramétrage global : référentiels, profils, droits ; validation des profils et des circuits de validation. Administration, sans saisie d''opérations.', 0), (N'EQUIPE_INFORMATIQUE', N'Équipe informatique', N'Création et modification des profils d''utilisateur ; désignation des valideurs. Administration des habilitations.', 0), (N'BACK_OFFICE', N'Back office / Conservation', N'Création et mise à jour des comptes titres ; saisie des opérations titres et espèces ; rapprochements ; consultation des positions ; simulations. Saisie, validation de premier niveau.', 0), (N'MIDDLE_OFFICE', N'Middle office / Contrôle', N'Contrôle de cohérence des opérations ; validation de second niveau ; suivi des limites et des risques. Validation, rejet, commentaire.', 0), (N'FRONT_OFFICE', N'Front office / Négociateur', N'Réception et exécution des ordres ; soumissions aux adjudications. Saisie d''ordres.', 0), (N'GERANT', N'Gérant de portefeuille', N'Décisions de gestion des fonds et des mandats ; suivi des ratios. Ordres de gestion, consultation.', 0), (N'COMPTABILITE', N'Comptabilité', N'Écritures, rapprochements, états financiers. Comptabilité, consultation.', 0), (N'CONFORMITE', N'Conformité / RCCI', N'Connaissance du client, alertes LAB-FT, abus de marché, déclarations au régulateur. Consultation globale, gestion des alertes.', 0), (N'DIRECTION', N'Direction', N'Tableaux de bord, validation des dérogations. Consultation, validation hiérarchique.', 0), (N'AUDITEUR', N'Auditeur interne ou externe', N'Contrôles. Lecture seule, piste d''audit.', 0), (N'CLIENT', N'Client (portail)', N'Consultation, ordres, souscriptions et rachats. Limité à ses propres comptes.', 1)) AS v(code, intitule, description, extranet)
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil AS p
                   WHERE  p.code = v.code);


GO
-- Une régularisation manuelle, quel que soit son montant, demande une validation par le middle office.
IF NOT EXISTS (SELECT 1
               FROM   securite.politique_validation AS pv
                      INNER JOIN
                      referentiel.type_operation AS t
                      ON t.id = pv.id_type_operation
               WHERE  t.code = N'REGUL_MANUELLE')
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
         '2026-11-25',
         N'ddl_v2'
  FROM   referentiel.type_operation AS t, securite.profil AS p
  WHERE  t.code = N'REGUL_MANUELLE'
         AND p.code = N'MIDDLE_OFFICE';


GO
-- Droits de l'application, lot 0 (EXF-022). Codes propres à la nouvelle application, distincts des écrans
-- d'Atlantis repris dans la même table. Attribution initiale selon les rôles du cahier des charges (§3.1) :
-- l'administrateur système gère les utilisateurs et leurs rôles (réponse de BEKO à Q-20), les droits et les
-- référentiels ; l'équipe informatique gère les utilisateurs ; l'auditeur consulte le journal d'audit.
-- Le tableau complet des droits est validé par la conformité.
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         N'ADMINISTRATION',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'ADMIN', NULL, N'Administration', 1), (N'ADMIN.UTILISATEURS.CONSULTER', N'ADMIN', N'Consulter les utilisateurs et leurs rôles', 2), (N'ADMIN.UTILISATEURS.GERER', N'ADMIN', N'Créer et modifier un utilisateur, attribuer un rôle, donner un mot de passe provisoire', 3), (N'ADMIN.ROLES.CONSULTER', N'ADMIN', N'Consulter les rôles et leurs droits', 4), (N'ADMIN.ROLES.GERER', N'ADMIN', N'Modifier les droits d''un rôle', 5), (N'ADMIN.REFERENTIELS.CONSULTER', N'ADMIN', N'Consulter les référentiels', 6), (N'ADMIN.REFERENTIELS.GERER', N'ADMIN', N'Modifier les référentiels', 7), (N'ADMIN.AUDIT.CONSULTER', N'ADMIN', N'Consulter le journal d''audit', 8)) AS v(code, parent, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'ADMIN_SYSTEME', N'ADMIN.UTILISATEURS.CONSULTER'), (N'ADMIN_SYSTEME', N'ADMIN.UTILISATEURS.GERER'), (N'ADMIN_SYSTEME', N'ADMIN.ROLES.CONSULTER'), (N'ADMIN_SYSTEME', N'ADMIN.ROLES.GERER'), (N'ADMIN_SYSTEME', N'ADMIN.REFERENTIELS.CONSULTER'), (N'ADMIN_SYSTEME', N'ADMIN.REFERENTIELS.GERER'), (N'ADMIN_SYSTEME', N'ADMIN.AUDIT.CONSULTER'), (N'EQUIPE_INFORMATIQUE', N'ADMIN.UTILISATEURS.CONSULTER'), (N'EQUIPE_INFORMATIQUE', N'ADMIN.UTILISATEURS.GERER'), (N'EQUIPE_INFORMATIQUE', N'ADMIN.ROLES.CONSULTER'), (N'AUDITEUR', N'ADMIN.AUDIT.CONSULTER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Règles de validation (EXF-300, RGM-003, ARB-08) : seuils de montant et rôle des valideurs par type d'opération.
-- Gérées par l'administrateur système (« validation des circuits de validation ») et l'équipe informatique
-- (« désignation des valideurs ») selon le §3.1 ; consultées par ceux qui contrôlent ou arbitrent.
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         N'ADMIN',
         v.libelle,
         N'ADMINISTRATION',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'ADMIN.VALIDATION.CONSULTER', N'Consulter les règles de validation (seuils et valideurs)', 9), (N'ADMIN.VALIDATION.GERER', N'Créer et clore une règle de validation', 10)) AS v(code, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'ADMIN_SYSTEME', N'ADMIN.VALIDATION.CONSULTER'), (N'ADMIN_SYSTEME', N'ADMIN.VALIDATION.GERER'), (N'EQUIPE_INFORMATIQUE', N'ADMIN.VALIDATION.CONSULTER'), (N'EQUIPE_INFORMATIQUE', N'ADMIN.VALIDATION.GERER'), (N'CONFORMITE', N'ADMIN.VALIDATION.CONSULTER'), (N'DIRECTION', N'ADMIN.VALIDATION.CONSULTER'), (N'AUDITEUR', N'ADMIN.VALIDATION.CONSULTER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Alertes et supervision (EXF-300) : seuils client, catalogue ALR, scénarios LAB-FT ; imports et traitements.
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         N'ADMIN',
         v.libelle,
         N'ADMINISTRATION',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'ADMIN.ALERTES.CONSULTER', N'Consulter le paramétrage des alertes', 11), (N'ADMIN.ALERTES.GERER', N'Modifier seuils et activation des alertes', 12), (N'ADMIN.SUPERVISION.CONSULTER', N'Superviser les imports de fichiers et les traitements planifiés', 13)) AS v(code, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'ADMIN_SYSTEME', N'ADMIN.ALERTES.CONSULTER'), (N'ADMIN_SYSTEME', N'ADMIN.ALERTES.GERER'), (N'ADMIN_SYSTEME', N'ADMIN.SUPERVISION.CONSULTER'), (N'EQUIPE_INFORMATIQUE', N'ADMIN.ALERTES.CONSULTER'), (N'EQUIPE_INFORMATIQUE', N'ADMIN.ALERTES.GERER'), (N'EQUIPE_INFORMATIQUE', N'ADMIN.SUPERVISION.CONSULTER'), (N'CONFORMITE', N'ADMIN.ALERTES.CONSULTER'), (N'BACK_OFFICE', N'ADMIN.SUPERVISION.CONSULTER'), (N'AUDITEUR', N'ADMIN.SUPERVISION.CONSULTER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Séance de bourse (CDC §5.1) : le back office ouvre et clôture, tous les utilisateurs consultent.
-- La reprise d'une séance clôturée (RGM-015) est proposée à la Direction, qui valide les dérogations (§3.1) :
-- à confirmer avec la matrice des droits (docs/MATRICE_DROITS_V1.md).
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         N'SEANCE',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'SEANCE', NULL, N'Séance de bourse', 1), (N'SEANCE.CONSULTER', N'SEANCE', N'Consulter les séances et leurs conditions de clôture', 2), (N'SEANCE.OUVRIR', N'SEANCE', N'Ouvrir la séance du jour', 3), (N'SEANCE.CLOTURER', N'SEANCE', N'Clôturer la séance', 4), (N'SEANCE.ROUVRIR', N'SEANCE', N'Rouvrir une séance clôturée (procédure exceptionnelle, RGM-015)', 5)) AS v(code, parent, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (SELECT code AS profil,
               N'SEANCE.CONSULTER' AS fonctionnalite
        FROM   securite.profil
        WHERE  legacy_id_atlantis IS NULL
               AND extranet = 0
        UNION ALL
        SELECT N'BACK_OFFICE',
               N'SEANCE.OUVRIR'
        UNION ALL
        SELECT N'BACK_OFFICE',
               N'SEANCE.CLOTURER'
        UNION ALL
        SELECT N'DIRECTION',
               N'SEANCE.ROUVRIR') AS v
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Lecture du portefeuille (vague B, FON-03 et FON-05) : fiches client et compte, positions, soldes, mouvements.
-- Un compte sensible (tenue.compte_titre.compte_sensible) et le client qui le détient ne sont visibles qu'avec
-- COMPTE.SENSIBLES.CONSULTER. Attribution à confirmer par la conformité (docs/MATRICE_DROITS_V1.md).
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         v.module,
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'CLIENT', NULL, N'Clients', N'CLIENT', 1), (N'CLIENT.FICHE.CONSULTER', N'CLIENT', N'Consulter les clients et leur fiche (identité, KYC, comptes, historique)', N'CLIENT', 2), (N'COMPTE', NULL, N'Comptes et positions', N'COMPTE', 1), (N'COMPTE.FICHE.CONSULTER', N'COMPTE', N'Consulter les comptes, positions, soldes et mouvements', N'COMPTE', 2), (N'COMPTE.MOUVEMENTS.EXPORTER', N'COMPTE', N'Exporter positions et mouvements (CSV)', N'COMPTE', 3), (N'COMPTE.SENSIBLES.CONSULTER', N'COMPTE', N'Voir les comptes sensibles et leurs titulaires', N'COMPTE', 4), (N'COMPTE.SUSPENS.CONSULTER', N'COMPTE', N'Consulter les suspens de rapprochement (reprise Atlantis, relevés)', N'COMPTE', 5), (N'COMPTE.SUSPENS.TRAITER', N'COMPTE', N'Clôturer un suspens ou lancer une contre-passation de reprise', N'COMPTE', 6), (N'COMPTE.REGUL.VALIDER', N'COMPTE', N'Valider une régularisation manuelle (quatre yeux)', N'COMPTE', 7)) AS v(code, parent, libelle, module, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.module, v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (SELECT x.profil,
               d.droit
        FROM   (VALUES (N'BACK_OFFICE'), (N'MIDDLE_OFFICE'), (N'FRONT_OFFICE'), (N'GERANT'), (N'COMPTABILITE'), (N'CONFORMITE'), (N'DIRECTION'), (N'AUDITEUR')) AS x(profil)
               CROSS JOIN (VALUES (N'CLIENT.FICHE.CONSULTER'), (N'COMPTE.FICHE.CONSULTER')) AS d(droit)
        UNION ALL
        SELECT x.profil,
               N'COMPTE.MOUVEMENTS.EXPORTER'
        FROM   (VALUES (N'BACK_OFFICE'), (N'MIDDLE_OFFICE'), (N'COMPTABILITE'), (N'CONFORMITE'), (N'AUDITEUR')) AS x(profil)
        UNION ALL
        SELECT x.profil,
               N'COMPTE.SENSIBLES.CONSULTER'
        FROM   (VALUES (N'CONFORMITE'), (N'DIRECTION'), (N'AUDITEUR')) AS x(profil)
        UNION ALL
        SELECT x.profil,
               d.droit
        FROM   (VALUES (N'BACK_OFFICE'), (N'MIDDLE_OFFICE'), (N'COMPTABILITE'), (N'CONFORMITE'), (N'DIRECTION'), (N'AUDITEUR')) AS x(profil)
               CROSS JOIN (VALUES (N'COMPTE.SUSPENS.CONSULTER')) AS d(droit)
        UNION ALL
        SELECT x.profil,
               d.droit
        FROM   (VALUES (N'BACK_OFFICE'), (N'MIDDLE_OFFICE')) AS x(profil)
               CROSS JOIN (VALUES (N'COMPTE.SUSPENS.TRAITER'), (N'COMPTE.REGUL.VALIDER')) AS d(droit)) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Cotation (CDC §5.11.1, RGM-071) : le back office saisit les cours du jour ; la validation, étape distincte,
-- est faite par une autre personne du back ou du middle office. Tous les utilisateurs internes consultent.
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         N'REFERENTIEL',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'REFERENTIEL', NULL, N'Référentiels', 1), (N'REFERENTIEL.COURS.CONSULTER', N'REFERENTIEL', N'Consulter les cours des séances', 2), (N'REFERENTIEL.COURS.SAISIR', N'REFERENTIEL', N'Saisir et modifier les cours du jour', 3), (N'REFERENTIEL.COURS.VALIDER', N'REFERENTIEL', N'Valider les cours du jour (autre personne que la saisie)', 4), (N'REFERENTIEL.PRICING.CONSULTER', N'REFERENTIEL', N'Écran Pricing : courbes des taux, prix théoriques, écarts d''émetteur', 5), (N'REFERENTIEL.PRICING.CALCULER', N'REFERENTIEL', N'Calibrer la courbe, calculer les prix théoriques, saisir un prix, tenir les écarts d''émetteur', 6), (N'REFERENTIEL.PRICING.VALIDER', N'REFERENTIEL', N'Valider ou rejeter une courbe ou un prix théorique (pas les siens)', 7)) AS v(code, parent, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (SELECT code AS profil,
               N'REFERENTIEL.COURS.CONSULTER' AS fonctionnalite
        FROM   securite.profil
        WHERE  legacy_id_atlantis IS NULL
               AND extranet = 0
        UNION ALL
        SELECT N'BACK_OFFICE',
               N'REFERENTIEL.COURS.SAISIR'
        UNION ALL
        SELECT N'BACK_OFFICE',
               N'REFERENTIEL.COURS.VALIDER'
        UNION ALL
        SELECT N'MIDDLE_OFFICE',
               N'REFERENTIEL.COURS.VALIDER'
        UNION ALL
        SELECT code,
               N'REFERENTIEL.PRICING.CONSULTER'
        FROM   securite.profil
        WHERE  legacy_id_atlantis IS NULL
               AND extranet = 0
        UNION ALL
        SELECT N'GERANT',
               N'REFERENTIEL.PRICING.CALCULER'
        UNION ALL
        SELECT N'MIDDLE_OFFICE',
               N'REFERENTIEL.PRICING.CALCULER'
        UNION ALL
        SELECT N'MIDDLE_OFFICE',
               N'REFERENTIEL.PRICING.VALIDER') AS v
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Référentiel des instruments et des émetteurs (EXF-292, EXD-020, EXD-021) : tenu par le back et le middle office,
-- consulté par tous les utilisateurs internes. Attribution à confirmer (docs/MATRICE_DROITS_V1.md).
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         N'REFERENTIEL',
         v.libelle,
         N'REFERENTIEL',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'REFERENTIEL.TITRES.CONSULTER', N'Consulter les instruments financiers et les émetteurs', 5), (N'REFERENTIEL.TITRES.CREER', N'Créer un instrument financier ou un émetteur', 6), (N'REFERENTIEL.TITRES.MODIFIER', N'Modifier un instrument ou un émetteur, changer le statut d''un titre', 7)) AS v(code, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (SELECT code AS profil,
               N'REFERENTIEL.TITRES.CONSULTER' AS fonctionnalite
        FROM   securite.profil
        WHERE  legacy_id_atlantis IS NULL
               AND extranet = 0
        UNION ALL
        SELECT x.profil,
               d.droit
        FROM   (VALUES (N'BACK_OFFICE'), (N'MIDDLE_OFFICE')) AS x(profil)
               CROSS JOIN (VALUES (N'REFERENTIEL.TITRES.CREER'), (N'REFERENTIEL.TITRES.MODIFIER')) AS d(droit)) AS v
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Tableau d'amortissement (RGM-083) : généré et corrigé avec REFERENTIEL.TITRES.MODIFIER, validé par une autre
-- personne du back ou du middle office (Q-19).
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
       N'ddl_v2'
FROM   (VALUES (N'REFERENTIEL.TITRES.VALIDER_TABLEAU', N'Valider le tableau d''amortissement d''une obligation (autre personne que la génération)', 8)) AS v(code, libelle, ordre)
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.fonctionnalite AS f
                   WHERE  f.code = v.code);

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE'), (N'MIDDLE_OFFICE')) AS v(profil)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'REFERENTIEL.TITRES.VALIDER_TABLEAU'
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Marchés boursiers (EXF-291, EXF-296) : créés et modifiés par le back office (décision BEKO du 28/11/2026),
-- et par l'administration, qui tient déjà les autres référentiels.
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
       N'ddl_v2'
FROM   (VALUES (N'REFERENTIEL.MARCHES.GERER', N'Créer, modifier et désactiver un marché boursier', 9)) AS v(code, libelle, ordre)
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.fonctionnalite AS f
                   WHERE  f.code = v.code);

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE'), (N'ADMIN_SYSTEME')) AS v(profil)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'REFERENTIEL.MARCHES.GERER'
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Sociétés et apporteurs d'affaires (EXD-022) : consultés par tous les utilisateurs internes, tenus par le back office
-- et l'administration, comme les marchés.
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         N'REFERENTIEL',
         v.libelle,
         N'REFERENTIEL',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'REFERENTIEL.SOCIETES.CONSULTER', N'Consulter les sociétés et les apporteurs d''affaires', 10), (N'REFERENTIEL.SOCIETES.GERER', N'Créer, modifier et désactiver une société ou un apporteur d''affaires', 11)) AS v(code, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (SELECT code AS profil,
               N'REFERENTIEL.SOCIETES.CONSULTER' AS fonctionnalite
        FROM   securite.profil
        WHERE  legacy_id_atlantis IS NULL
               AND extranet = 0
        UNION ALL
        SELECT x.profil,
               N'REFERENTIEL.SOCIETES.GERER'
        FROM   (VALUES (N'BACK_OFFICE'), (N'ADMIN_SYSTEME')) AS x(profil)) AS v
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Paramètres généraux (EXF-293 à EXF-295) : listes de valeurs, calendriers et jours fériés ; consultés par tous les
-- utilisateurs internes, tenus par le back office et l'administration. Les cours de change relèvent des droits des cours.
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         N'REFERENTIEL',
         v.libelle,
         N'REFERENTIEL',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'REFERENTIEL.PARAMETRES.CONSULTER', N'Consulter les paramètres généraux : listes de valeurs, calendriers', 12), (N'REFERENTIEL.PARAMETRES.GERER', N'Modifier les listes de valeurs, les calendriers et les jours fériés', 13)) AS v(code, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (SELECT code AS profil,
               N'REFERENTIEL.PARAMETRES.CONSULTER' AS fonctionnalite
        FROM   securite.profil
        WHERE  legacy_id_atlantis IS NULL
               AND extranet = 0
        UNION ALL
        SELECT x.profil,
               N'REFERENTIEL.PARAMETRES.GERER'
        FROM   (VALUES (N'BACK_OFFICE'), (N'ADMIN_SYSTEME')) AS x(profil)) AS v
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Barèmes tarifaires (EXF-290, RGM-080, RGM-082) : décision commerciale, tenue par le back office et la direction ;
-- l'administration informatique ne fixe pas les prix. Les autres onglets des paramètres SDB relèvent de REFERENTIEL.PARAMETRES.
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
       14,
       N'ddl_v2'
FROM   (VALUES (N'REFERENTIEL.BAREMES.GERER', N'Fixer les barèmes tarifaires standard et par groupe de clients')) AS v(code, libelle)
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.fonctionnalite AS f
                   WHERE  f.code = v.code);

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   securite.profil AS p
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'REFERENTIEL.BAREMES.GERER'
WHERE  p.code IN (N'BACK_OFFICE', N'DIRECTION')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.profil_fonctionnalite AS x
                       WHERE  x.id_profil = p.id
                              AND x.id_fonctionnalite = f.id);


GO
-- Portefeuille SDB (EXF-117) : les avoirs de toute la société, tous comptes confondus ; réservé aux fonctions qui en
-- répondent ou les contrôlent. Le front office et l'administration informatique n'en ont pas besoin.
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT v.code,
       N'COMPTE',
       v.libelle,
       N'COMPTE',
       8,
       N'ddl_v2'
FROM   (VALUES (N'COMPTE.PORTEFEUILLE_SDB.CONSULTER', N'Consulter le portefeuille de la société : titres conservés, compte propre, non dépositaires')) AS v(code, libelle)
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.fonctionnalite AS f
                   WHERE  f.code = v.code);

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   securite.profil AS p
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'COMPTE.PORTEFEUILLE_SDB.CONSULTER'
WHERE  p.code IN (N'BACK_OFFICE', N'MIDDLE_OFFICE', N'GERANT', N'COMPTABILITE', N'CONFORMITE', N'DIRECTION', N'AUDITEUR')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.profil_fonctionnalite AS x
                       WHERE  x.id_profil = p.id
                              AND x.id_fonctionnalite = f.id);


GO
-- Sécurité des accès (EXF-300, EXT-010) : stratégie de mot de passe et plages d'adresses autorisées. La conformité
-- et l'audit consultent ; seul l'administrateur système modifie, comme pour les droits des rôles.
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         N'ADMIN',
         v.libelle,
         N'ADMINISTRATION',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'ADMIN.SECURITE.CONSULTER', N'Consulter la stratégie de mot de passe et les plages d''adresses autorisées', 14), (N'ADMIN.SECURITE.GERER', N'Créer, modifier et activer une stratégie de mot de passe ; gérer les plages d''adresses', 15)) AS v(code, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'ADMIN_SYSTEME', N'ADMIN.SECURITE.CONSULTER'), (N'ADMIN_SYSTEME', N'ADMIN.SECURITE.GERER'), (N'EQUIPE_INFORMATIQUE', N'ADMIN.SECURITE.CONSULTER'), (N'CONFORMITE', N'ADMIN.SECURITE.CONSULTER'), (N'AUDITEUR', N'ADMIN.SECURITE.CONSULTER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Mouvements sur compte espèces (EXF-140 à EXF-142, RGM-001 à RGM-004, RGM-030 à RGM-033) : apports et retraits.
-- Le back office saisit et valide au premier niveau, le middle office au second (RGM-002) ; un valideur ne valide
-- jamais ce qu'il a saisi ni deux niveaux de la même opération. La direction valide les niveaux supplémentaires
-- qu'une règle de validation lui confie (RGM-003) et lève le contrôle de provision (forçage, RGM-004).
-- Le back office demande l'extourne d'un mouvement validé ; elle suit le circuit du mouvement extourné (RGM-033).
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         N'ESPECES',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'ESPECES', NULL, N'Opérations sur espèces', 1), (N'ESPECES.MOUVEMENTS.CONSULTER', N'ESPECES', N'Consulter les apports et retraits de liquidités', 2), (N'ESPECES.MOUVEMENTS.CREER', N'ESPECES', N'Saisir, corriger et annuler un apport ou un retrait en attente', 3), (N'ESPECES.MOUVEMENTS.VALIDER', N'ESPECES', N'Valider ou rejeter un apport ou un retrait, au niveau de son rôle', 4), (N'ESPECES.MOUVEMENTS.FORCER', N'ESPECES', N'Forcer un retrait supérieur au disponible (motif obligatoire, RGM-004)', 5), (N'ESPECES.MOUVEMENTS.EXTOURNER', N'ESPECES', N'Extourner un apport ou un retrait validé (motif obligatoire, RGM-033)', 6)) AS v(code, parent, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE', N'ESPECES.MOUVEMENTS.CONSULTER'), (N'BACK_OFFICE', N'ESPECES.MOUVEMENTS.CREER'), (N'BACK_OFFICE', N'ESPECES.MOUVEMENTS.VALIDER'), (N'BACK_OFFICE', N'ESPECES.MOUVEMENTS.EXTOURNER'), (N'MIDDLE_OFFICE', N'ESPECES.MOUVEMENTS.CONSULTER'), (N'MIDDLE_OFFICE', N'ESPECES.MOUVEMENTS.VALIDER'), (N'DIRECTION', N'ESPECES.MOUVEMENTS.CONSULTER'), (N'DIRECTION', N'ESPECES.MOUVEMENTS.VALIDER'), (N'DIRECTION', N'ESPECES.MOUVEMENTS.FORCER'), (N'GERANT', N'ESPECES.MOUVEMENTS.CONSULTER'), (N'COMPTABILITE', N'ESPECES.MOUVEMENTS.CONSULTER'), (N'CONFORMITE', N'ESPECES.MOUVEMENTS.CONSULTER'), (N'AUDITEUR', N'ESPECES.MOUVEMENTS.CONSULTER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Comptabilité : chaque banque de la liste des sociétés est reliée à son compte de trésorerie (Q-41). Le back office
-- choisit la banque d'un règlement ; la comptabilité tient la correspondance.
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         N'COMPTA',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'COMPTA', NULL, N'Comptabilité', 1), (N'COMPTA.BANQUES.GERER', N'COMPTA', N'Relier chaque banque à son compte de trésorerie', 2),
                 (N'COMPTA.CONSULTER', N'COMPTA', N'Consulter les pièces comptables, le plan de comptes, les journaux, les schémas, les périodes, les exports et les contrôles', 2),
                 (N'COMPTA.SAISIR', N'COMPTA', N'Saisir, modifier ou supprimer ses pièces manuelles en brouillon, contre-passer une pièce manuelle, préparer ou annuler un lot d''export', 3),
                 (N'COMPTA.VALIDER', N'COMPTA', N'Valider une pièce manuelle ou un lot d''export préparés par un autre utilisateur', 4),
                 (N'COMPTA.PARAMETRER', N'COMPTA', N'Tenir le plan de comptes, les journaux et les schémas comptables ; ouvrir un exercice', 5),
                 (N'COMPTA.CLOTURER', N'COMPTA', N'Clôturer une période comptable ou rouvrir la dernière période clôturée', 6)) AS v(code, parent, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'COMPTABILITE', N'COMPTA.BANQUES.GERER'), (N'COMPTABILITE', N'COMPTA.CONSULTER'), (N'COMPTABILITE', N'COMPTA.SAISIR'),
               (N'COMPTABILITE', N'COMPTA.VALIDER'), (N'COMPTABILITE', N'COMPTA.PARAMETRER'), (N'COMPTABILITE', N'COMPTA.CLOTURER'),
               (N'DIRECTION', N'COMPTA.CONSULTER'), (N'AUDITEUR', N'COMPTA.CONSULTER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);

INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         N'CONFORMITE',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'CONFORMITE', NULL, N'Conformité', 1),
                 (N'CONFORMITE.ALERTES.CONSULTER', N'CONFORMITE', N'Consulter la corbeille d''alertes LAB-FT et le dossier d''analyse de chaque alerte', 2),
                 (N'CONFORMITE.ALERTES.TRAITER', N'CONFORMITE', N'Affecter, analyser, classer ou déclarer une alerte LAB-FT ; rouvrir une alerte close', 3),
                 (N'CONFORMITE.SURVEILLANCE.GERER', N'CONFORMITE', N'Placer un client sous surveillance, lui interdire d''opérer, lever la surveillance ou l''interdiction', 4),
                 (N'CONFORMITE.LISTES.GERER', N'CONFORMITE', N'Tenir les listes de sanctions, de PPE et la liste interne, les pays et fonctions à risque ; filtrer les clients', 5)) AS v(code, parent, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'CONFORMITE', N'CONFORMITE.ALERTES.CONSULTER'), (N'CONFORMITE', N'CONFORMITE.ALERTES.TRAITER'),
               (N'CONFORMITE', N'CONFORMITE.SURVEILLANCE.GERER'), (N'CONFORMITE', N'CONFORMITE.LISTES.GERER'),
               (N'DIRECTION', N'CONFORMITE.ALERTES.CONSULTER'), (N'AUDITEUR', N'CONFORMITE.ALERTES.CONSULTER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- État du compte (EXF-138, RGM-026, RGM-027) : suspension, levée de suspension et clôture se demandent avec un motif
-- et suivent le circuit de validation ; à la dernière validation, le compte change d'état et le changement est inscrit
-- dans tenue.compte_changement_statut. Aucun mouvement ni écriture : les frais de suspension ou de clôture (types
-- SUS et CLO) se prélèvent à part, par les autres mouvements (Q-49).
INSERT INTO referentiel.type_operation (
  code,
  libelle,
  famille,
  sens_especes,
  impact_titres,
  genere_ecriture,
  virement_bancaire,
  saisissable,
  cree_par
)
SELECT v.code,
       v.libelle,
       N'ETAT_COMPTE',
       NULL,
       NULL,
       0,
       0,
       1,
       N'ddl_v2'
FROM   (VALUES (N'CPT_SUSPENSION', N'Suspension de compte'), (N'CPT_LEVEE_SUSPENSION', N'Levée de suspension de compte'), (N'CPT_CLOTURE', N'Clôture de compte')) AS v(code, libelle)
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.type_operation AS t
                   WHERE  t.code = v.code);

-- Comme les autres opérations à l'ouverture (Q-19) : le back office demande, le middle office valide.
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
       N'ddl_v2'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code IN (N'CPT_SUSPENSION', N'CPT_LEVEE_SUSPENSION', N'CPT_CLOTURE')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.politique_validation AS pv
                       WHERE  pv.id_type_operation = t.id);

INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         N'COMPTE',
         v.libelle,
         N'COMPTE',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'COMPTE.ETAT.CREER', N'Demander la suspension, la levée de suspension ou la clôture d''un compte', 8), (N'COMPTE.ETAT.VALIDER', N'Valider ou rejeter un changement d''état de compte, au niveau de son rôle', 9)) AS v(code, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE', N'COMPTE.ETAT.CREER'), (N'BACK_OFFICE', N'COMPTE.ETAT.VALIDER'), (N'MIDDLE_OFFICE', N'COMPTE.ETAT.VALIDER'), (N'DIRECTION', N'COMPTE.ETAT.VALIDER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Ouverture de compte (EXF-120 à EXF-124, RGM-020 à RGM-022) : le back office saisit la demande et l'envoie,
-- la conformité l'étudie (dossier KYC), le middle office la valide ; le compte est numéroté à la validation (Q-50).
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         N'COMPTE',
         v.libelle,
         N'COMPTE',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'COMPTE.OUVERTURE.CREER', N'Saisir une demande d''ouverture de compte, la compléter et l''envoyer en validation', 10), (N'COMPTE.OUVERTURE.ETUDIER', N'Étudier une demande d''ouverture : avis favorable, ajournement ou rejet', 11), (N'COMPTE.OUVERTURE.VALIDER', N'Valider une demande étudiée : le compte est ouvert et numéroté', 12)) AS v(code, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE', N'COMPTE.OUVERTURE.CREER'), (N'CONFORMITE', N'COMPTE.OUVERTURE.ETUDIER'), (N'DIRECTION', N'COMPTE.OUVERTURE.ETUDIER'), (N'MIDDLE_OFFICE', N'COMPTE.OUVERTURE.VALIDER'), (N'DIRECTION', N'COMPTE.OUVERTURE.VALIDER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Pièces jointes (EXF-134, EXF-230, EXF-231, RGM-025) : consulter et télécharger, déposer, retirer avec un motif.
-- Un document ne se supprime jamais (referentiel.TR_document_archive).
INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         N'DOCUMENT',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'DOCUMENT', NULL, N'Pièces jointes et dossier client', 1), (N'DOCUMENT.PIECES.CONSULTER', N'DOCUMENT', N'Consulter et télécharger les pièces jointes des clients, comptes, demandes et opérations visibles', 2), (N'DOCUMENT.PIECES.DEPOSER', N'DOCUMENT', N'Joindre une pièce à un client, un compte, une demande d''ouverture ou une opération', 3), (N'DOCUMENT.PIECES.RETIRER', N'DOCUMENT', N'Retirer une pièce jointe, avec un motif ; elle reste consultable', 4)) AS v(code, parent, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE', N'DOCUMENT.PIECES.CONSULTER'), (N'MIDDLE_OFFICE', N'DOCUMENT.PIECES.CONSULTER'), (N'FRONT_OFFICE', N'DOCUMENT.PIECES.CONSULTER'), (N'GERANT', N'DOCUMENT.PIECES.CONSULTER'), (N'COMPTABILITE', N'DOCUMENT.PIECES.CONSULTER'), (N'CONFORMITE', N'DOCUMENT.PIECES.CONSULTER'), (N'DIRECTION', N'DOCUMENT.PIECES.CONSULTER'), (N'AUDITEUR', N'DOCUMENT.PIECES.CONSULTER'), (N'BACK_OFFICE', N'DOCUMENT.PIECES.DEPOSER'), (N'MIDDLE_OFFICE', N'DOCUMENT.PIECES.DEPOSER'), (N'COMPTABILITE', N'DOCUMENT.PIECES.DEPOSER'), (N'CONFORMITE', N'DOCUMENT.PIECES.DEPOSER'), (N'BACK_OFFICE', N'DOCUMENT.PIECES.RETIRER'), (N'CONFORMITE', N'DOCUMENT.PIECES.RETIRER'), (N'DIRECTION', N'DOCUMENT.PIECES.RETIRER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Blocages manuels (RGM-051, EXF-131) : opposition, saisie, garantie hors nantissement, décision interne. Une demande
-- motivée pose un blocage d'espèces ou de titres, ou lève un blocage manuel ; à la dernière validation, la ligne de
-- tenue.blocage_especes ou tenue.blocage_quantite est posée (type_origine BLOCAGE, id_origine = la demande de pose)
-- ou désactivée. Ni mouvement ni écriture. Les réservations des opérations (retraits, virements) se lèvent par elles.
INSERT INTO referentiel.type_operation (
  code,
  libelle,
  famille,
  sens_especes,
  impact_titres,
  genere_ecriture,
  virement_bancaire,
  saisissable,
  cree_par
)
SELECT v.code,
       v.libelle,
       N'BLOCAGE',
       NULL,
       NULL,
       0,
       0,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BLQ_ESPECES', N'Blocage d''espèces'), (N'BLQ_TITRES', N'Blocage de titres'), (N'BLQ_MAINLEVEE', N'Mainlevée de blocage')) AS v(code, libelle)
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.type_operation AS t
                   WHERE  t.code = v.code);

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
       N'ddl_v2'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code IN (N'BLQ_ESPECES', N'BLQ_TITRES', N'BLQ_MAINLEVEE')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.politique_validation AS pv
                       WHERE  pv.id_type_operation = t.id);

INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         N'COMPTE',
         v.libelle,
         N'COMPTE',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'COMPTE.BLOCAGE.CREER', N'Demander le blocage d''espèces ou de titres d''un compte, ou la mainlevée d''un blocage', 13), (N'COMPTE.BLOCAGE.VALIDER', N'Valider ou rejeter un blocage ou une mainlevée, au niveau de son rôle', 14)) AS v(code, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE', N'COMPTE.BLOCAGE.CREER'), (N'CONFORMITE', N'COMPTE.BLOCAGE.CREER'), (N'BACK_OFFICE', N'COMPTE.BLOCAGE.VALIDER'), (N'MIDDLE_OFFICE', N'COMPTE.BLOCAGE.VALIDER'), (N'DIRECTION', N'COMPTE.BLOCAGE.VALIDER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Intérêts créditeurs (Q-55) et échéances obligataires payées aux porteurs (EXF-180 à EXF-183). Le calcul d'un mois et
-- l'événement sont portés chacun par une opération sans compte (INT_CALCUL, EVT_ECHEANCE) qui suit le circuit ; à la
-- dernière validation, chaque compte reçoit une opération validée : INT_CRED pour les intérêts, REC ou PIN pour
-- l'échéance (types d'Atlantis, avec leurs schémas). Schéma de INT_CRED : etl/52_schemas_interets_coupons_beko.sql.
INSERT INTO referentiel.type_operation (
  code,
  libelle,
  famille,
  sens_especes,
  impact_titres,
  genere_ecriture,
  virement_bancaire,
  saisissable,
  cree_par
)
SELECT v.code,
       v.libelle,
       v.famille,
       v.sens,
       NULL,
       v.ecriture,
       0,
       0,
       N'ddl_v2'
FROM   (VALUES (N'EVT_ECHEANCE', N'Paiement d''échéance aux porteurs', N'EVENEMENT', NULL, 0), (N'INT_CALCUL', N'Calcul des intérêts créditeurs', N'INTERETS', NULL, 0), (N'INT_CRED', N'Intérêts créditeurs sur compte espèces', N'REVENUS', N'CREDIT', 1)) AS v(code, libelle, famille, sens, ecriture)
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.type_operation AS t
                   WHERE  t.code = v.code);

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
       N'ddl_v2'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code IN (N'EVT_ECHEANCE', N'INT_CALCUL')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.politique_validation AS pv
                       WHERE  pv.id_type_operation = t.id);

INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         v.module,
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'EVENEMENT', NULL, N'Événements sur valeurs', N'EVENEMENT', 1), (N'EVENEMENT.ECHEANCE.CONSULTER', N'EVENEMENT', N'Consulter les paiements d''échéance et leur détail par porteur', N'EVENEMENT', 2), (N'EVENEMENT.ECHEANCE.CREER', N'EVENEMENT', N'Préparer le paiement d''une échéance, corriger les quantités amorties, soumettre à nouveau ou annuler', N'EVENEMENT', 3), (N'EVENEMENT.ECHEANCE.VALIDER', N'EVENEMENT', N'Valider ou rejeter le paiement d''une échéance (jamais le sien)', N'EVENEMENT', 4), (N'ESPECES.INTERETS.CONSULTER', N'ESPECES', N'Consulter les taux et les calculs d''intérêts créditeurs', N'ESPECES', 7), (N'ESPECES.INTERETS.CALCULER', N'ESPECES', N'Calculer les intérêts créditeurs d''un mois, soumettre à nouveau ou annuler le calcul', N'ESPECES', 8), (N'ESPECES.INTERETS.VALIDER', N'ESPECES', N'Valider ou rejeter un calcul d''intérêts créditeurs (jamais le sien)', N'ESPECES', 9), (N'ESPECES.INTERETS.TAUX', N'ESPECES', N'Fixer le taux d''intérêt créditeur de la société et les taux propres aux comptes', N'ESPECES', 10)) AS v(code, parent, libelle, module, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE', N'EVENEMENT.ECHEANCE.CONSULTER'), (N'MIDDLE_OFFICE', N'EVENEMENT.ECHEANCE.CONSULTER'), (N'COMPTABILITE', N'EVENEMENT.ECHEANCE.CONSULTER'), (N'CONFORMITE', N'EVENEMENT.ECHEANCE.CONSULTER'), (N'DIRECTION', N'EVENEMENT.ECHEANCE.CONSULTER'), (N'AUDITEUR', N'EVENEMENT.ECHEANCE.CONSULTER'), (N'BACK_OFFICE', N'EVENEMENT.ECHEANCE.CREER'), (N'MIDDLE_OFFICE', N'EVENEMENT.ECHEANCE.VALIDER'), (N'DIRECTION', N'EVENEMENT.ECHEANCE.VALIDER'), (N'BACK_OFFICE', N'ESPECES.INTERETS.CONSULTER'), (N'MIDDLE_OFFICE', N'ESPECES.INTERETS.CONSULTER'), (N'COMPTABILITE', N'ESPECES.INTERETS.CONSULTER'), (N'DIRECTION', N'ESPECES.INTERETS.CONSULTER'), (N'AUDITEUR', N'ESPECES.INTERETS.CONSULTER'), (N'BACK_OFFICE', N'ESPECES.INTERETS.CALCULER'), (N'COMPTABILITE', N'ESPECES.INTERETS.CALCULER'), (N'MIDDLE_OFFICE', N'ESPECES.INTERETS.VALIDER'), (N'DIRECTION', N'ESPECES.INTERETS.VALIDER'), (N'DIRECTION', N'ESPECES.INTERETS.TAUX'), (N'COMPTABILITE', N'ESPECES.INTERETS.TAUX')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);


GO
-- Ordres de bourse et exécutions (EXF-160 à EXF-164, EXF-178, vague D). L'ordre se saisit, se valide à quatre yeux puis se
-- transmet ; chaque exécution crée une opération ACH ou VTT en attente, qui suit le circuit et qui, validée, passe les
-- mouvements et la pièce (schémas : etl/53_schemas_bourse_beko.sql). Les types ACH et VTT sont ceux d'Atlantis.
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
       N'ddl_v2'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code IN (N'ACH', N'VTT')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.politique_validation AS pv
                       WHERE  pv.id_type_operation = t.id);

INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         N'ORDRE',
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'ORDRE', NULL, N'Ordres de bourse', 1), (N'ORDRE.BOURSE.CONSULTER', N'ORDRE', N'Consulter le carnet d''ordres, l''historique d''un ordre, ses exécutions et ses transactions', 2), (N'ORDRE.BOURSE.CREER', N'ORDRE', N'Saisir un ordre de bourse, corriger le sien après rejet, l''annuler ou le révoquer', 3), (N'ORDRE.BOURSE.VALIDER', N'ORDRE', N'Valider ou rejeter un ordre avant transmission (jamais le sien)', 4), (N'ORDRE.BOURSE.TRANSMETTRE', N'ORDRE', N'Transmettre au marché un ordre validé', 5), (N'ORDRE.EXECUTION.SAISIR', N'ORDRE', N'Saisir ou importer les exécutions du marché ; annuler une exécution non validée', 6), (N'ORDRE.EXECUTION.VALIDER', N'ORDRE', N'Valider ou rejeter la transaction née d''une exécution (jamais la sienne) ; la validation dénoue l''achat ou la vente', 7)) AS v(code, parent, libelle, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE', N'ORDRE.BOURSE.CONSULTER'), (N'MIDDLE_OFFICE', N'ORDRE.BOURSE.CONSULTER'), (N'FRONT_OFFICE', N'ORDRE.BOURSE.CONSULTER'), (N'GERANT', N'ORDRE.BOURSE.CONSULTER'), (N'COMPTABILITE', N'ORDRE.BOURSE.CONSULTER'), (N'CONFORMITE', N'ORDRE.BOURSE.CONSULTER'), (N'DIRECTION', N'ORDRE.BOURSE.CONSULTER'), (N'AUDITEUR', N'ORDRE.BOURSE.CONSULTER'), (N'FRONT_OFFICE', N'ORDRE.BOURSE.CREER'), (N'BACK_OFFICE', N'ORDRE.BOURSE.CREER'), (N'MIDDLE_OFFICE', N'ORDRE.BOURSE.VALIDER'), (N'DIRECTION', N'ORDRE.BOURSE.VALIDER'), (N'FRONT_OFFICE', N'ORDRE.BOURSE.TRANSMETTRE'), (N'BACK_OFFICE', N'ORDRE.BOURSE.TRANSMETTRE'), (N'BACK_OFFICE', N'ORDRE.EXECUTION.SAISIR'), (N'MIDDLE_OFFICE', N'ORDRE.EXECUTION.VALIDER'), (N'DIRECTION', N'ORDRE.EXECUTION.VALIDER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);

-- Format provisoire du fichier d'exécutions de la BVMAC (FLX-001), en attendant la fiche officielle (Q-57) : CSV, une
-- ligne par exécution. Le modèle donne le séparateur, la forme des dates et des nombres et le nom de chaque colonne :
-- quand la fiche arrive, seul ce modèle change. Un modèle déjà adapté n'est pas écrasé.
UPDATE echange.format_fichier
SET    modele      = N'{"version":"provisoire-2026-12","separateur":";","entete":true,"formatDate":"AAAA-MM-JJ","separateurDecimal":".",' + N'"colonnes":{"referenceOrdre":"reference_ordre","referenceExecution":"reference_execution","dateExecution":"date_execution",' + N'"heure":"heure","sens":"sens","codeTitre":"code_titre","quantite":"quantite","cours":"cours","contrepartie":"contrepartie"}}',
       version     = N'provisoire',
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'ddl_v2'
WHERE  code = N'FLX-001'
       AND modele IS NULL;


GO
-- Fin de la vague D : marché primaire (EXF-150 à EXF-154), transferts et transactions sur dossier (EXF-170 à EXF-172),
-- gré à gré, titres privés et marché monétaire (EXF-173 à EXF-175), nantissement (EXF-176), succession (EXF-177),
-- rapprochement avec le dépositaire (EXF-222). Chaque opération naît en attente et suit le circuit ; la validation du
-- dernier niveau passe les mouvements et la pièce (schémas : etl/54_schemas_hors_bourse_beko.sql). Souscription,
-- transfert et succession : un niveau, middle office, comme l'achat et la vente ; le nantissement (FNT, FDT) l'a déjà.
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
       N'ddl_v2'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code IN (N'SOUS', N'TRT', N'SUCE_DEBIT', N'SUCE_CREDIT')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.politique_validation AS pv
                       WHERE  pv.id_type_operation = t.id);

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
       N'ddl_v2'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code IN (N'DAT_CAP', N'DAT_INT')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.politique_validation AS pv
                       WHERE  pv.id_type_operation = t.id);

INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         v.module,
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'SOUSCRIPTION', NULL, N'Marché primaire', N'SOUSCRIPTION', 1), (N'SOUSCRIPTION.CONSULTER', N'SOUSCRIPTION', N'Consulter les souscriptions, leurs lignes, les adjudications et les avis de souscription', N'SOUSCRIPTION', 2), (N'SOUSCRIPTION.GERER', N'SOUSCRIPTION', N'Ouvrir, clôturer ou annuler une souscription ; allouer une introduction ; conduire une adjudication', N'SOUSCRIPTION', 3), (N'SOUSCRIPTION.SAISIR', N'SOUSCRIPTION', N'Saisir, corriger, importer ou annuler la souscription d''un compte ; déposer une soumission', N'SOUSCRIPTION', 4), (N'SOUSCRIPTION.VALIDER', N'SOUSCRIPTION', N'Valider ou rejeter la souscription d''un compte (jamais la sienne) ; la validation la dénoue', N'SOUSCRIPTION', 5), (N'TRANSFERT', NULL, N'Transferts de titres', N'TRANSFERT', 1), (N'TRANSFERT.CONSULTER', N'TRANSFERT', N'Consulter les transferts de titres entrants, sortants et internes', N'TRANSFERT', 2), (N'TRANSFERT.SAISIR', N'TRANSFERT', N'Saisir, corriger ou annuler un transfert de titres ; intégrer des titres privés', N'TRANSFERT', 3), (N'TRANSFERT.VALIDER', N'TRANSFERT', N'Valider ou rejeter un transfert (jamais le sien) ; la validation déplace les titres', N'TRANSFERT', 4), (N'NEGOCIATION', NULL, N'Négociations hors bourse', N'NEGOCIATION', 1), (N'NEGOCIATION.CONSULTER', N'NEGOCIATION', N'Consulter les transactions sur dossier, de gré à gré, sur titres privés et du marché monétaire', N'NEGOCIATION', 2), (N'NEGOCIATION.SAISIR', N'NEGOCIATION', N'Saisir, corriger ou annuler une transaction hors bourse', N'NEGOCIATION', 3), (N'NEGOCIATION.VALIDER', N'NEGOCIATION', N'Valider ou rejeter une transaction hors bourse (jamais la sienne) ; la validation la dénoue', N'NEGOCIATION', 4), (N'NANTISSEMENT', NULL, N'Nantissements', N'NANTISSEMENT', 1), (N'NANTISSEMENT.CONSULTER', N'NANTISSEMENT', N'Consulter les nantissements et leurs mainlevées', N'NANTISSEMENT', 2), (N'NANTISSEMENT.SAISIR', N'NANTISSEMENT', N'Saisir un nantissement ou sa mainlevée, les corriger ou les annuler', N'NANTISSEMENT', 3), (N'NANTISSEMENT.VALIDER', N'NANTISSEMENT', N'Valider ou rejeter un nantissement ou une mainlevée (jamais les siens)', N'NANTISSEMENT', 4), (N'SUCCESSION', NULL, N'Successions', N'SUCCESSION', 1), (N'SUCCESSION.CONSULTER', N'SUCCESSION', N'Consulter les comptes en succession, les ayants droit et le partage', N'SUCCESSION', 2), (N'SUCCESSION.SAISIR', N'SUCCESSION', N'Déclarer un décès, désigner les ayants droit, préparer ou annuler le partage', N'SUCCESSION', 3), (N'SUCCESSION.VALIDER', N'SUCCESSION', N'Valider ou rejeter le partage d''une succession (jamais le sien)', N'SUCCESSION', 4), (N'PLACEMENT', NULL, N'Dépôts à terme', N'PLACEMENT', 1), (N'PLACEMENT.CONSULTER', N'PLACEMENT', N'Consulter les placements en dépôt à terme et leurs remboursements', N'PLACEMENT', 2), (N'PLACEMENT.SAISIR', N'PLACEMENT', N'Saisir un placement ou un remboursement, rejeter un placement en attente', N'PLACEMENT', 3), (N'PLACEMENT.VALIDER', N'PLACEMENT', N'Valider ou rejeter un placement ou un remboursement (jamais les siens)', N'PLACEMENT', 4), (N'COMPTE.RAPPROCHEMENT.TRAITER', N'COMPTE', N'Importer le relevé des positions du dépositaire et le rapprocher ; les écarts ouvrent des suspens', N'COMPTE', 30)) AS v(code, parent, libelle, module, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY CASE WHEN v.parent IS NULL THEN 0 ELSE 1 END, v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'SOUSCRIPTION'), (N'TRANSFERT'), (N'NEGOCIATION'), (N'NANTISSEMENT'), (N'SUCCESSION'), (N'PLACEMENT')) AS m(module)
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

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'FRONT_OFFICE', N'SOUSCRIPTION.SAISIR'), (N'FRONT_OFFICE', N'NEGOCIATION.SAISIR'), (N'BACK_OFFICE', N'SOUSCRIPTION.GERER'), (N'DIRECTION', N'SOUSCRIPTION.GERER'), (N'BACK_OFFICE', N'COMPTE.RAPPROCHEMENT.TRAITER'), (N'COMPTABILITE', N'COMPTE.RAPPROCHEMENT.TRAITER')) AS v(profil, fonctionnalite)
       INNER JOIN
       securite.profil AS p
       ON p.code = v.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = v.fonctionnalite
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);

-- Formats provisoires (Q-58), en attendant les fiches officielles : CSV séparé par des points-virgules, en-tête, point
-- décimal, dates AAAA-MM-JJ. Seul le modèle change quand la fiche arrive ; un modèle déjà adapté n'est pas écrasé.
UPDATE f
SET    modele      = v.modele,
       version     = N'provisoire',
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'ddl_v2'
FROM   echange.format_fichier AS f
       INNER JOIN
       (VALUES (N'FLX-018', N'{"version":"provisoire-2026-12","separateur":";","entete":true,"formatDate":"AAAA-MM-JJ","separateurDecimal":".",' + N'"colonnes":{"souscription":"souscription","compte":"compte","quantite":"quantite","prix":"prix","tauxDecote":"taux_decote",' + N'"tauxSurcote":"taux_surcote","tauxDecoteMarche":"taux_decote_marche","sansFlux":"sans_flux"},' + N'"facultatives":["prix","tauxDecote","tauxSurcote","tauxDecoteMarche","sansFlux"]}'), (N'FLX-008', N'{"version":"provisoire-2026-12","separateur":";","entete":true,"formatDate":"AAAA-MM-JJ","separateurDecimal":".",' + N'"colonnes":{"compte":"compte","quantiteServie":"quantite_servie","prixServi":"prix_servi"},"facultatives":["prixServi"]}'), (N'FLX-007', N'{"version":"provisoire-2026-12","separateur":";","entete":true,"formatDate":"AAAA-MM-JJ","separateurDecimal":".",' + N'"colonnes":{"codeTitre":"code_titre","coursOuverture":"cours_ouverture","coursHaut":"cours_haut","coursBas":"cours_bas",' + N'"coursCloture":"cours_cloture","coursPourcentage":"cours_pourcentage"},' + N'"facultatives":["coursOuverture","coursHaut","coursBas","coursCloture","coursPourcentage"]}'), (N'FLX-017', N'{"version":"provisoire-2026-12","separateur":";","entete":true,"formatDate":"AAAA-MM-JJ","separateurDecimal":".",' + N'"colonnes":{"compte":"compte","nomClient":"nom_client","typeMouvement":"type_mouvement","montant":"montant",' + N'"modeReglement":"mode_reglement","dateOperation":"date_operation","numeroPiece":"numero_piece","libelle":"libelle",' + N'"banque":"banque","numeroCheque":"numero_cheque","origineFonds":"origine_fonds"},' + N'"facultatives":["nomClient","dateOperation","numeroPiece","libelle","banque","numeroCheque","origineFonds"]}'), (N'FLX-010', N'{"version":"provisoire-2026-12","separateur":";","entete":true,"formatDate":"AAAA-MM-JJ","separateurDecimal":".",' + N'"colonnes":{"compte":"compte_depositaire","titulaire":"titulaire","codeIsin":"code_isin","symbole":"symbole",' + N'"libelleTitre":"libelle_titre","quantite":"quantite","quantiteDisponible":"quantite_disponible"},' + N'"facultatives":["titulaire","codeIsin","symbole","libelleTitre","quantiteDisponible"]}')) AS v(code, modele)
       ON v.code = f.code
WHERE  f.modele IS NULL;

-- Facturation des droits de garde (vague E, EXF-190) : campagne et règlement des factures, circuit, droits FACTURATION.*.
-- Les schémas comptables SC_FAC_REG et SC_FAC_AVO supposent le plan comptable de BEKO : ils sont posés par
-- etl/57_facturation_beko.sql et etl/69_avoirs_beko.sql.
INSERT INTO referentiel.type_operation (
  code,
  libelle,
  famille,
  sens_especes,
  impact_titres,
  genere_ecriture,
  virement_bancaire,
  saisissable,
  cree_par
)
SELECT v.code,
       v.libelle,
       N'FRAIS',
       v.sens,
       NULL,
       v.ecriture,
       0,
       0,
       N'ddl_v2'
FROM   (VALUES (N'FAC_CAMPAGNE', N'Campagne de facturation des droits de garde', NULL, 0), (N'FAC_REG', N'Règlement d''une facture de droits de garde', N'DEBIT', 1), (N'FAC_AVOIR', N'Remboursement d''une facture par avoir', N'CREDIT', 1)) AS v(code, libelle, sens, ecriture)
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.type_operation AS t
                   WHERE  t.code = v.code);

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
       N'ddl_v2'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code = N'FAC_CAMPAGNE'
       AND NOT EXISTS (SELECT 1
                       FROM   securite.politique_validation AS pv
                       WHERE  pv.id_type_operation = t.id);

INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT   v.code,
         v.parent,
         v.libelle,
         v.module,
         v.ordre,
         N'ddl_v2'
FROM     (VALUES (N'FACTURATION', NULL, N'Facturation des droits de garde', N'FACTURATION', 1), (N'FACTURATION.CONSULTER', N'FACTURATION', N'Consulter les droits de garde calculés, les campagnes, les factures et les exonérations', N'FACTURATION', 2), (N'FACTURATION.SAISIR', N'FACTURATION', N'Lancer une campagne, la recalculer ou l''annuler, écarter une facture, prélever une facture, saisir une exonération ou un avoir', N'FACTURATION', 3), (N'FACTURATION.VALIDER', N'FACTURATION', N'Valider ou rejeter une campagne, une exonération ou un avoir (jamais les siens)', N'FACTURATION', 4)) AS v(code, parent, libelle, module, ordre)
WHERE    NOT EXISTS (SELECT 1
                     FROM   securite.fonctionnalite AS f
                     WHERE  f.code = v.code)
ORDER BY CASE WHEN v.parent IS NULL THEN 0 ELSE 1 END, v.ordre;

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE', N'CONSULTER'), (N'MIDDLE_OFFICE', N'CONSULTER'), (N'GERANT', N'CONSULTER'), (N'COMPTABILITE', N'CONSULTER'), (N'CONFORMITE', N'CONSULTER'), (N'DIRECTION', N'CONSULTER'), (N'AUDITEUR', N'CONSULTER'), (N'BACK_OFFICE', N'SAISIR'), (N'COMPTABILITE', N'SAISIR'), (N'MIDDLE_OFFICE', N'VALIDER'), (N'DIRECTION', N'VALIDER')) AS d(profil, droit)
       INNER JOIN
       securite.profil AS p
       ON p.code = d.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'FACTURATION.' + d.droit
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);

-- Événements sur valeurs (vague E, EXF-180) : dividende, remboursement de bon, attribution gratuite, fractionnement.
-- L'événement est porté par une opération sans compte (EVT_*) qui suit le circuit ; à la dernière validation, chaque
-- porteur reçoit une opération validée (PDV, REB, ATG ou FRA). Schémas : etl/48 et etl/58_evenements_valeurs_beko.sql.
INSERT INTO referentiel.type_operation (
  code,
  libelle,
  famille,
  sens_especes,
  impact_titres,
  genere_ecriture,
  virement_bancaire,
  saisissable,
  cree_par
)
SELECT v.code,
       v.libelle,
       v.famille,
       v.sens,
       v.titres,
       v.ecriture,
       0,
       0,
       N'ddl_v2'
FROM   (VALUES (N'EVT_DIVIDENDE', N'Paiement de dividende aux porteurs', N'EVENEMENT', NULL, NULL, 0), (N'EVT_REMB_BON', N'Remboursement de bon aux porteurs', N'EVENEMENT', NULL, NULL, 0), (N'EVT_ATTRIBUTION', N'Attribution gratuite aux porteurs', N'EVENEMENT', NULL, NULL, 0), (N'EVT_FRACTIONNEMENT', N'Fractionnement d''un titre', N'EVENEMENT', NULL, NULL, 0), (N'ATG', N'Attribution gratuite de titres', N'TITRES', N'CREDIT', N'CREDIT', 1)) AS v(code, libelle, famille, sens, titres, ecriture)
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.type_operation AS t
                   WHERE  t.code = v.code);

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
       N'ddl_v2'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code IN (N'EVT_DIVIDENDE', N'EVT_REMB_BON', N'EVT_ATTRIBUTION', N'EVT_FRACTIONNEMENT')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.politique_validation AS pv
                       WHERE  pv.id_type_operation = t.id);

INSERT INTO securite.fonctionnalite (
  code,
  code_parent,
  libelle,
  module,
  ordre,
  cree_par
)
SELECT v.code,
       N'EVENEMENT',
       v.libelle,
       N'EVENEMENT',
       v.ordre,
       N'ddl_v2'
FROM   (VALUES (N'EVENEMENT.VALEUR.CONSULTER', N'Consulter les dividendes, remboursements de bons, attributions gratuites, fractionnements et leur détail par porteur', 5), (N'EVENEMENT.VALEUR.CREER', N'Préparer un dividende, un remboursement de bon, une attribution gratuite ou un fractionnement, le corriger ou l''annuler', 6), (N'EVENEMENT.VALEUR.VALIDER', N'Valider ou rejeter un événement sur valeur (jamais le sien)', 7)) AS v(code, libelle, ordre)
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.fonctionnalite AS f
                   WHERE  f.code = v.code);

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE', N'CONSULTER'), (N'MIDDLE_OFFICE', N'CONSULTER'), (N'COMPTABILITE', N'CONSULTER'), (N'CONFORMITE', N'CONSULTER'), (N'DIRECTION', N'CONSULTER'), (N'AUDITEUR', N'CONSULTER'), (N'BACK_OFFICE', N'CREER'), (N'MIDDLE_OFFICE', N'VALIDER'), (N'DIRECTION', N'VALIDER')) AS d(profil, droit)
       INNER JOIN
       securite.profil AS p
       ON p.code = d.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'EVENEMENT.VALEUR.' + d.droit
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);

-- Résumé de séance (vague E, EXF-102, RGM-013) : le back office génère, le middle office ou la direction valide
-- (jamais le résumé qu'il a généré) ou annule la validation. Consultation et édition : SEANCE.CONSULTER.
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
       N'ddl_v2'
FROM   (VALUES (N'SEANCE.RESUME.GENERER', N'Générer ou régénérer le résumé d''une séance', 6), (N'SEANCE.RESUME.VALIDER', N'Valider le résumé d''une séance clôturée (jamais celui qu''on a généré) ou annuler sa validation', 7)) AS v(code, libelle, ordre)
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.fonctionnalite AS f
                   WHERE  f.code = v.code);

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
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

-- Bibliothèque d'états (vague E, EXF-260, CNF-004) : consulter, éditer et archiver, activer un état.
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
       N'ddl_v2'
FROM   (VALUES (N'REPORTING', NULL, N'Reporting', 1), (N'REPORTING.CONSULTER', N'REPORTING', N'Consulter la bibliothèque d''états et ouvrir les éditions archivées', 2), (N'REPORTING.EDITER', N'REPORTING', N'Éditer un état, l''archiver et le rééditer', 3), (N'REPORTING.ADMINISTRER', N'REPORTING', N'Activer ou désactiver un état de la bibliothèque', 4)) AS v(code, parent, libelle, ordre)
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.fonctionnalite AS f
                   WHERE  f.code = v.code);

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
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

-- Mailing (vague E, EXF-270, EXF-271) : consulter, programmer un envoi, modifier les modèles (Q-77).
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
       N'MAILING',
       v.ordre,
       N'ddl_v2'
FROM   (VALUES (N'MAILING', NULL, N'Mailing', 1), (N'MAILING.CONSULTER', N'MAILING', N'Consulter la boîte d''envoi et les envois', 2), (N'MAILING.ENVOYER', N'MAILING', N'Programmer, annuler et relancer un envoi', 3), (N'MAILING.ADMINISTRER', N'MAILING', N'Modifier les modèles de courriel', 4)) AS v(code, parent, libelle, ordre)
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.fonctionnalite AS f
                   WHERE  f.code = v.code);

INSERT INTO securite.profil_fonctionnalite (
  id_profil,
  id_fonctionnalite,
  autorise,
  cree_par
)
SELECT p.id,
       f.id,
       1,
       N'ddl_v2'
FROM   (VALUES (N'BACK_OFFICE', N'CONSULTER'), (N'BACK_OFFICE', N'ENVOYER'), (N'MIDDLE_OFFICE', N'CONSULTER'), (N'MIDDLE_OFFICE', N'ENVOYER'), (N'MIDDLE_OFFICE', N'ADMINISTRER'), (N'DIRECTION', N'CONSULTER'), (N'DIRECTION', N'ADMINISTRER'), (N'CONFORMITE', N'CONSULTER'), (N'AUDITEUR', N'CONSULTER'), (N'ADMIN_SYSTEME', N'CONSULTER')) AS d(profil, droit)
       INNER JOIN
       securite.profil AS p
       ON p.code = d.profil
       INNER JOIN
       securite.fonctionnalite AS f
       ON f.code = N'MAILING.' + d.droit
WHERE  NOT EXISTS (SELECT 1
                   FROM   securite.profil_fonctionnalite AS x
                   WHERE  x.id_profil = p.id
                          AND x.id_fonctionnalite = f.id);

-- Le résumé de séance entre dans la bibliothèque (EXF-102), avec les états réglementaires (Q-75).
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
       N'ddl_v2'
WHERE  NOT EXISTS (SELECT 1
                   FROM   reporting.etat
                   WHERE  code = N'RESUME_SEANCE');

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
       N'ddl_v2'
FROM   reporting.etat AS e
WHERE  e.code = N'RESUME_SEANCE'
       AND NOT EXISTS (SELECT 1
                       FROM   reporting.etat_parametre AS p
                       WHERE  p.id_etat = e.id
                              AND p.nom = N'Date');