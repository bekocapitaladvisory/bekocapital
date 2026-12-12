-- Mailing (vague E, EXF-270, EXF-271, EXD-017, RGM-076, RGM-077).
-- Droits MAILING.* ; messages des modèles des états disponibles réécrits avec des champs à remplacer ({Titulaire},
-- {NumeroCompte}, paramètres de l'état) : ceux d'Atlantis s'arrêtent sur « au » et attendaient une date ajoutée par
-- le logiciel. Les deux messages de l'extranet citent une autre société et un portail qui n'existe pas : désactivés
-- jusqu'à l'ouverture de l'extranet (vague G). Un modèle déjà modifié dans l'application n'est pas touché (Q-77).
-- Rejouable.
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
       N'MAILING',
       v.ordre,
       N'etl_62'
FROM   (VALUES (N'MAILING', NULL, N'Mailing', 1), (N'MAILING.CONSULTER', N'MAILING', N'Consulter la boîte d''envoi et les envois', 2), (N'MAILING.ENVOYER', N'MAILING', N'Programmer, annuler et relancer un envoi', 3), (N'MAILING.ADMINISTRER', N'MAILING', N'Modifier les modèles de courriel', 4)) AS v(code, parent, libelle, ordre)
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
       N'etl_62'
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


GO
UPDATE m
SET    objet       = v.objet,
       message     = v.message,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_62'
FROM   reporting.mail_modele AS m
       INNER JOIN
       (VALUES (N'PORTEFEUILLE_TITRE_RELEVE', N'Relevé de portefeuille', N'Veuillez trouver ci-joint le relevé de votre portefeuille {NumeroCompte} du {DateDebut} au {DateFin}.'), (N'PORTEFEUILLE_TITRE_RELEVE_SANS_CMP', N'Relevé de portefeuille', N'Veuillez trouver ci-joint le relevé de votre portefeuille {NumeroCompte} du {DateDebut} au {DateFin}.'), (N'PORTEFEUILLE_TITRE_SITUATION', N'Situation de portefeuille', N'Veuillez trouver ci-joint la situation de votre portefeuille {NumeroCompte} au {Date}.'), (N'PORTEFEUILLE_TITRE_SITUATION_SANS_CMP', N'Situation de portefeuille', N'Veuillez trouver ci-joint la situation de votre portefeuille {NumeroCompte} au {Date}.'), (N'RELEVE_COMPTE_ESPECES', N'Relevé de compte espèces', N'Veuillez trouver ci-joint le relevé de votre compte espèces {NumeroCompte} du {DateDebut} au {DateFin}.'), (N'RELEVE_COMPTE_ESPECES_SOLDE', N'Relevé de compte espèces', N'Veuillez trouver ci-joint le relevé de votre compte espèces {NumeroCompte} du {DateDebut} au {DateFin}.'), (N'DROIT_DE_GARDE_FACTURE_CLIENT', N'Facture de droits de garde {Numero}', N'Veuillez trouver ci-joint votre facture de droits de garde n° {Numero}. Elle est prélevée sur votre compte espèces.')) AS v(code, objet, message)
       ON v.code = m.code
WHERE  m.modifie_par IS NULL;


GO
UPDATE reporting.mail_modele
SET    actif       = 0,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_62'
WHERE  code IN (N'MAIL_EXTRANET_CODE_ACCES', N'MAIL_EXTRANET_INFOS')
       AND modifie_par IS NULL;
