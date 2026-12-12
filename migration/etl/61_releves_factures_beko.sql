-- Relevés et facture PDF (vague E, EXF-262, EXF-371, CNF-004).
-- Atlantis désignait la facture de droits de garde par sa campagne (IdFacturation) et le compte ; une facture émise
-- porte désormais un numéro unique (FAC-AAAA-NNNNNN) : il devient le seul critère de l'état (Q-76).
-- Rejouable.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
DELETE p
FROM   reporting.etat_parametre AS p
       INNER JOIN
       reporting.etat AS e
       ON e.id = p.id_etat
WHERE  e.code = N'DROIT_DE_GARDE_FACTURE_CLIENT'
       AND p.nom IN (N'IdFacturation', N'NumeroCompte');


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
       N'N° Facture',
       N'TEXTE',
       1,
       N'etl_61'
FROM   reporting.etat AS e
WHERE  e.code = N'DROIT_DE_GARDE_FACTURE_CLIENT'
       AND NOT EXISTS (SELECT 1
                       FROM   reporting.etat_parametre AS p
                       WHERE  p.id_etat = e.id
                              AND p.nom = N'Numero');


GO
UPDATE reporting.etat
SET    description = N'Facture émise d''une campagne de droits de garde : rubriques garde, conservation et gestion sous mandat, TVA, net à payer (EXF-371).',
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_61'
WHERE  code = N'DROIT_DE_GARDE_FACTURE_CLIENT'
       AND (description IS NULL
            OR description NOT LIKE N'Facture émise%');
