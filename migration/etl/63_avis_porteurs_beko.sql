-- Avis aux porteurs (vague E, EXF-181, EXF-270).
-- Atlantis désignait l'événement par son identifiant interne (IdOst) ; l'événement porte désormais un numéro
-- (DIV-…, ECH-…, BON-…) : il devient le critère « Evenement » des avis. Un avis d'opération sur titre couvre les
-- événements sans avis dans Atlantis : remboursement de bon, attribution gratuite, fractionnement (Q-78).
-- Rejouable.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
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
SELECT N'AVIS_OPERATION_TITRE',
       N'Avis d''Opération sur Titre',
       N'EVENEMENTS_VALEURS',
       N'Avis au porteur d''un remboursement de bon, d''une attribution gratuite ou d''un fractionnement : titres avant et après, montant crédité (EXF-181).',
       N'AvisOperationTitre',
       1,
       0,
       9,
       1,
       N'etl_63'
WHERE  NOT EXISTS (SELECT 1
                   FROM   reporting.etat
                   WHERE  code = N'AVIS_OPERATION_TITRE');


GO
DELETE p
FROM   reporting.etat_parametre AS p
       INNER JOIN
       reporting.etat AS e
       ON e.id = p.id_etat
WHERE  e.code IN (N'DIVIDENDE_CLIENT', N'REMBOURSEMENT_ECHEANCE_AVIS')
       AND p.nom = N'IdOst';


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
       N'TEXTE',
       v.ordre,
       N'etl_63'
FROM   reporting.etat AS e
       CROSS JOIN
       (VALUES (N'Evenement', N'N° Événement', 1), (N'NumeroCompte', N'N° Compte', 2)) AS v(nom, libelle, ordre)
WHERE  e.code IN (N'DIVIDENDE_CLIENT', N'REMBOURSEMENT_ECHEANCE_AVIS', N'AVIS_OPERATION_TITRE')
       AND NOT EXISTS (SELECT 1
                       FROM   reporting.etat_parametre AS p
                       WHERE  p.id_etat = e.id
                              AND p.nom = v.nom);


GO
UPDATE e
SET    nom         = v.nom,
       description = v.description,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_63'
FROM   reporting.etat AS e
       INNER JOIN
       (VALUES (N'DIVIDENDE_CLIENT', N'Avis de Paiement de Dividendes', N'Avis au porteur d''un dividende validé : titres détenus, dividende unitaire, brut, IRCM retenu, net crédité (EXF-181).'), (N'REMBOURSEMENT_ECHEANCE_AVIS', N'Avis de Paiement d''Échéance', N'Avis au porteur d''une échéance obligataire validée : coupon, capital amorti, retenue, net crédité (EXF-181).')) AS v(code, nom, description)
       ON v.code = e.code
WHERE  e.modifie_par IS NULL
       OR e.modifie_par LIKE N'etl[_]%';


GO
INSERT INTO reporting.mail_modele (
  code,
  libelle,
  id_etat,
  objet,
  message,
  actif,
  cree_par
)
SELECT N'AVIS_OPERATION_TITRE',
       N'Avis d''Opération sur Titre',
       e.id,
       N'Avis d''opération sur titre {Evenement}',
       N'Veuillez trouver ci-joint l''avis de l''opération {Evenement} sur votre compte {NumeroCompte}.',
       1,
       N'etl_63'
FROM   reporting.etat AS e
WHERE  e.code = N'AVIS_OPERATION_TITRE'
       AND NOT EXISTS (SELECT 1
                       FROM   reporting.mail_modele
                       WHERE  code = N'AVIS_OPERATION_TITRE');


GO
UPDATE m
SET    libelle     = v.libelle,
       objet       = v.objet,
       message     = v.message,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_63'
FROM   reporting.mail_modele AS m
       INNER JOIN
       (VALUES (N'DIVIDENDE_CLIENT', N'Avis de Paiement de Dividendes', N'Avis de paiement de dividende {Evenement}', N'Veuillez trouver ci-joint l''avis de paiement du dividende {Evenement} sur votre compte {NumeroCompte}. Le montant net est crédité sur votre compte espèces.'), (N'REMBOURSEMENT_ECHEANCE_AVIS', N'Avis de Paiement d''Échéance', N'Avis de paiement d''échéance {Evenement}', N'Veuillez trouver ci-joint l''avis de paiement de l''échéance {Evenement} sur votre compte {NumeroCompte}. Le montant net est crédité sur votre compte espèces.')) AS v(code, libelle, objet, message)
       ON v.code = m.code
WHERE  m.modifie_par IS NULL;
