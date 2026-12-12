-- Apports et retraits de liquidités : schémas comptables, périodes comptables 2026–2027, règles de validation.
-- Ne lit pas Atlantis.
--
-- Projet rédigé par l'équipe projet le 29 novembre 2026 à partir du plan de comptes de BEKO (45_plan_comptable_beko),
-- à corriger par la comptabilité (Q-14 et Q-40 de docs/QUESTIONS_OUVERTES_BEKO.md) :
--   - Apport (APL) : débit trésorerie, crédit 47310000 « Principal MANDATS » au tiers du client ;
--   - Retrait (RTL) : l'inverse.
-- Fonds des clients et fonds propres séparés (CNF-002) : le compte du client n'est jamais un compte de BEKO.
-- La composante TRESORERIE porte le compte de caisse 57110000 ; quand l'opération passe par un compte bancaire de
-- la société, le compte général de ce compte bancaire le remplace (paramétré dans Paramètres SDB).
-- Journal du schéma : caisse (CAI) ; l'API prend le journal dont la contrepartie est le compte de trésorerie
-- quand il y en a un (AFG, UBA).
--
-- Périodes : une par mois, ouvertes, pour 2026 et 2027. La comptabilité les clôture.
--
-- Validation : un niveau, par le middle office, quel que soit le montant (réponse de BEKO à Q-19 : à l'ouverture,
-- la personne du back office saisit, l'autre personne du middle office valide). BEKO passe à deux niveaux en
-- fermant cette règle et en en créant une autre dans l'écran des règles de validation.
USE Beko;
SET NOCOUNT ON;
SET XACT_ABORT ON;

DECLARE @auteur NVARCHAR(128) = N'schemas_especes_beko_20261129';

BEGIN TRANSACTION;

INSERT INTO compta.periode_comptable (exercice, periode, date_debut, date_fin, statut, cree_par)
SELECT a.exercice, m.mois, DATEFROMPARTS(a.exercice, m.mois, 1), EOMONTH(DATEFROMPARTS(a.exercice, m.mois, 1)), N'OUVERTE', @auteur
FROM (VALUES (2026), (2027)) a (exercice)
CROSS JOIN (VALUES (1), (2), (3), (4), (5), (6), (7), (8), (9), (10), (11), (12)) m (mois)
WHERE NOT EXISTS (SELECT 1 FROM compta.periode_comptable p WHERE p.exercice = a.exercice AND p.periode = m.mois);

INSERT INTO compta.schema_comptable (code, libelle, id_type_operation, id_journal, date_debut, cree_par)
SELECT v.code, v.libelle, ty.id, j.id, '2026-01-01', @auteur
FROM (VALUES
  (N'SC_APL', N'Apport de liquidités (projet, à valider par la comptabilité)', N'APL'),
  (N'SC_RTL', N'Retrait de liquidités (projet, à valider par la comptabilité)', N'RTL')
) v (code, libelle, type_operation)
JOIN referentiel.type_operation ty ON ty.code = v.type_operation
JOIN compta.journal j ON j.code = N'CAI'
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable s WHERE s.code = v.code);

INSERT INTO compta.schema_comptable_ligne (id_schema, ordre, id_compte_general, sens, composante, libelle, cree_par)
SELECT s.id, v.ordre, cg.id, v.sens, v.composante, v.libelle, @auteur
FROM (VALUES
  (N'SC_APL', 1, N'57110000', N'DEBIT', N'TRESORERIE', N'Fonds reçus du client'),
  (N'SC_APL', 2, N'47310000', N'CREDIT', N'PRINCIPAL', N'Fonds du client sous mandat'),
  (N'SC_RTL', 1, N'47310000', N'DEBIT', N'PRINCIPAL', N'Fonds du client sous mandat'),
  (N'SC_RTL', 2, N'57110000', N'CREDIT', N'TRESORERIE', N'Fonds remis au client')
) v (schema_code, ordre, compte, sens, composante, libelle)
JOIN compta.schema_comptable s ON s.code = v.schema_code
JOIN compta.compte_general cg ON cg.numero = v.compte
WHERE NOT EXISTS (SELECT 1 FROM compta.schema_comptable_ligne l WHERE l.id_schema = s.id AND l.ordre = v.ordre);

IF (SELECT COUNT(*) FROM compta.schema_comptable_ligne l JOIN compta.schema_comptable s ON s.id = l.id_schema
    WHERE s.code IN (N'SC_APL', N'SC_RTL')) <> 4
  THROW 51000, N'47_schemas_especes_beko : un compte du projet de schéma manque au plan de comptes.', 1;

INSERT INTO securite.politique_validation (id_type_operation, montant_seuil, nombre_niveaux, id_profil_requis, date_debut, cree_par)
SELECT ty.id, 0, 1, p.id, '2026-01-01', @auteur
FROM referentiel.type_operation ty
JOIN securite.profil p ON p.code = N'MIDDLE_OFFICE'
WHERE ty.code IN (N'APL', N'RTL')
  AND NOT EXISTS (SELECT 1 FROM securite.politique_validation pv WHERE pv.id_type_operation = ty.id);

COMMIT;

SELECT N'Périodes comptables' AS objet, COUNT(*) AS nombre FROM compta.periode_comptable
UNION ALL SELECT N'Schémas comptables', COUNT(*) FROM compta.schema_comptable
UNION ALL SELECT N'Règles de validation des apports et retraits', COUNT(*)
FROM securite.politique_validation pv JOIN referentiel.type_operation ty ON ty.id = pv.id_type_operation
WHERE ty.code IN (N'APL', N'RTL');
