-- Avis d'ouverture de compte dans la bibliothèque (vague E, EXF-135, EXF-262) : la lettre de la fiche du compte, datée
-- du jour demandé. Le paramètre « Date Séance » d'Atlantis devient la date de l'avis ; le modèle de courriel, sans
-- message dans Atlantis, en reçoit un. Un état ou un modèle modifié dans l'application n'est pas touché. Rejouable.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
UPDATE p
SET    libelle     = N'Date de l''avis',
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_68'
FROM   reporting.etat_parametre AS p
       INNER JOIN
       reporting.etat AS e
       ON e.id = p.id_etat
WHERE  e.code = N'AVIS_OUVERTURE_COMPTE'
       AND p.nom = N'Date'
       AND p.libelle <> N'Date de l''avis'
       AND (p.modifie_par IS NULL
            OR p.modifie_par LIKE N'etl[_]%');


GO
UPDATE e
SET    nom         = N'Avis d''ouverture de compte',
       description = N'Lettre au titulaire confirmant l''ouverture de son compte titres, avec ses conditions tarifaires à la date de l''avis (EXF-135, EXF-262).',
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_68'
FROM   reporting.etat AS e
WHERE  e.code = N'AVIS_OUVERTURE_COMPTE'
       AND (e.description IS NULL
            OR e.nom <> N'Avis d''ouverture de compte')
       AND (e.modifie_par IS NULL
            OR e.modifie_par LIKE N'etl[_]%');


GO
UPDATE m
SET    objet       = N'Ouverture de votre compte titres {NumeroCompte}',
       message     = N'Veuillez trouver ci-joint l''avis d''ouverture de votre compte titres {NumeroCompte}, avec vos conditions tarifaires.',
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_68'
FROM   reporting.mail_modele AS m
WHERE  m.code = N'AVIS_OUVERTURE_COMPTE'
       AND m.message IS NULL
       AND (m.modifie_par IS NULL
            OR m.modifie_par LIKE N'etl[_]%');
