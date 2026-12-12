-- Avis de débit ou crédit et avis de mouvement de titres (vague E, EXF-262, EXF-270).
-- Atlantis gardait l'avis de mouvement inactif et sans critère ; il prend les critères de l'avis de débit ou crédit
-- (compte, n° de mouvement ou date de séance) et devient l'avis des entrées et sorties de titres (Q-80).
-- Rejouable.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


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
       v.nom,
       v.libelle,
       v.type_valeur,
       v.ordre,
       N'etl_64'
FROM   reporting.etat AS e
       CROSS JOIN
       (VALUES (N'NumeroCompte', N'N° Compte', N'TEXTE', 1), (N'Numero', N'N° Mouvement', N'TEXTE', 2), (N'Date', N'Date Séance', N'DATE', 3)) AS v(nom, libelle, type_valeur, ordre)
WHERE  e.code = N'AVIS_MOUVEMENT'
       AND NOT EXISTS (SELECT 1
                       FROM   reporting.etat_parametre AS p
                       WHERE  p.id_etat = e.id
                              AND p.nom = v.nom);


GO
UPDATE e
SET    nom         = v.nom,
       description = v.description,
       actif       = 1,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_64'
FROM   reporting.etat AS e
       INNER JOIN
       (VALUES (N'AVIS_DEBIT_CREDIT', N'Avis de Débit ou Crédit', N'Avis au client d''une opération validée sur son compte espèces (détail, net en lettres), ou des opérations d''une séance (EXF-262).'), (N'AVIS_MOUVEMENT', N'Avis de Mouvement de Titres', N'Avis au client des entrées et sorties de titres d''une opération validée, ou d''une séance (EXF-262).')) AS v(code, nom, description)
       ON v.code = e.code
WHERE  e.modifie_par IS NULL
       OR e.modifie_par LIKE N'etl[_]%';


GO
UPDATE m
SET    libelle     = v.libelle,
       objet       = v.objet,
       message     = v.message,
       actif       = 1,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_64'
FROM   reporting.mail_modele AS m
       INNER JOIN
       (VALUES (N'AVIS_DEBIT_CREDIT', N'Avis de Débit ou Crédit', N'Avis de débit ou crédit - compte {NumeroCompte}', N'Veuillez trouver ci-joint l''avis de débit ou crédit de votre compte {NumeroCompte}.'), (N'AVIS_MOUVEMENT', N'Avis de Mouvement de Titres', N'Avis de mouvement de titres - compte {NumeroCompte}', N'Veuillez trouver ci-joint l''avis de mouvement de titres de votre compte {NumeroCompte}.')) AS v(code, libelle, objet, message)
       ON v.code = m.code
WHERE  m.modifie_par IS NULL
       OR m.modifie_par LIKE N'etl[_]%';
