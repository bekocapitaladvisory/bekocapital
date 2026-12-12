-- Avis du marché (vague E, EXF-263) : avis d'opéré, avis d'opéré FCP, avis de souscription, de transfert et de nantissement.
-- Atlantis les demandait par compte et date de séance ; ils prennent aussi le numéro de la pièce, comme l'avis de débit
-- ou crédit. L'avis de souscription se demande par le numéro de souscription, plus par l'identifiant interne d'Atlantis.
-- Les avis de transfert et de nantissement, inactifs dans Atlantis, sont activés. Un état modifié dans l'application
-- n'est pas touché. Rejouable.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
UPDATE p
SET    nom         = N'Numero',
       libelle     = N'N° Souscription',
       type_valeur = N'TEXTE',
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_67'
FROM   reporting.etat_parametre AS p
       INNER JOIN
       reporting.etat AS e
       ON e.id = p.id_etat
WHERE  e.code = N'SOUSCRIPTION_CLIENT'
       AND p.nom = N'IdSouscription'
       AND (p.modifie_par IS NULL
            OR p.modifie_par LIKE N'etl[_]%');


GO
UPDATE p
SET    ordre       = 3,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_67'
FROM   reporting.etat_parametre AS p
       INNER JOIN
       reporting.etat AS e
       ON e.id = p.id_etat
WHERE  e.code IN (N'AVIS_OPERER', N'FCP_AVIS_OPERER', N'AVIS_TRANSFERT_TITRE', N'AVIS_NANTISSEMENT')
       AND p.nom = N'Date'
       AND p.ordre <> 3
       AND (p.modifie_par IS NULL
            OR p.modifie_par LIKE N'etl[_]%');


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
       N'Numero',
       v.libelle,
       N'TEXTE',
       2,
       N'etl_67'
FROM   reporting.etat AS e
       INNER JOIN
       (VALUES (N'AVIS_OPERER', N'N° Opération'), (N'FCP_AVIS_OPERER', N'N° Ordre'), (N'AVIS_TRANSFERT_TITRE', N'N° Transfert'), (N'AVIS_NANTISSEMENT', N'N° Instruction')) AS v(code, libelle)
       ON v.code = e.code
WHERE  NOT EXISTS (SELECT 1
                   FROM   reporting.etat_parametre AS p
                   WHERE  p.id_etat = e.id
                          AND p.nom = N'Numero');


GO
UPDATE e
SET    description = v.description,
       actif       = 1,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_67'
FROM   reporting.etat AS e
       INNER JOIN
       (VALUES (N'AVIS_OPERER', N'Avis au client d''une transaction sur titres dénouée (bourse, gré à gré, titre privé, monétaire), ou de celles d''une séance (EXF-263).'), (N'FCP_AVIS_OPERER', N'Avis au client d''un ordre de souscription ou de rachat de parts de fonds validé, ou de ceux d''une séance (EXF-263).'), (N'SOUSCRIPTION_CLIENT', N'Avis au client d''une souscription validée sur le marché primaire (EXF-151, EXF-263).'), (N'AVIS_TRANSFERT_TITRE', N'Avis au client d''un transfert de titres validé, entrant, sortant ou interne, ou de ceux d''une séance (EXF-263).'), (N'AVIS_NANTISSEMENT', N'Avis au client d''un nantissement constitué sur son compte, ou de ceux d''une séance (EXF-263).')) AS v(code, description)
       ON v.code = e.code
WHERE  e.modifie_par IS NULL
       OR e.modifie_par LIKE N'etl[_]%';


GO
UPDATE m
SET    actif       = 1,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_67'
FROM   reporting.mail_modele AS m
WHERE  m.code IN (N'AVIS_TRANSFERT_TITRE', N'AVIS_NANTISSEMENT')
       AND m.actif = 0
       AND (m.modifie_par IS NULL
            OR m.modifie_par LIKE N'etl[_]%');
