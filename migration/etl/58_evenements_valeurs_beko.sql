-- Événements sur valeurs (vague E, EXF-180, RGM-060 à RGM-063) : dividendes, remboursements de bons, attributions
-- gratuites et fractionnements. Types d'opération, circuit, fonctionnalités EVENEMENT.VALEUR.* et schémas comptables
-- provisoires (Q-73) :
--   - SC_PDV reçoit une ligne IRCM : le dividende brut entre en banque, le client reçoit le net, la retenue va à l'État ;
--   - SC_ATG : rompus d'une attribution gratuite payés au client.
-- Rejouable (WHERE NOT EXISTS). Suppose 45_plan_comptable_beko et 48_schemas_autres_mouvements_beko passés.
USE Beko;


GO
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
       N'etl_58'
FROM   (VALUES (N'EVT_DIVIDENDE', N'Paiement de dividende aux porteurs', N'EVENEMENT', NULL, NULL, 0), (N'EVT_REMB_BON', N'Remboursement de bon aux porteurs', N'EVENEMENT', NULL, NULL, 0), (N'EVT_ATTRIBUTION', N'Attribution gratuite aux porteurs', N'EVENEMENT', NULL, NULL, 0), (N'EVT_FRACTIONNEMENT', N'Fractionnement d''un titre', N'EVENEMENT', NULL, NULL, 0), (N'ATG', N'Attribution gratuite de titres', N'TITRES', N'CREDIT', N'CREDIT', 1)) AS v(code, libelle, famille, sens, titres, ecriture)
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.type_operation AS t
                   WHERE  t.code = v.code);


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
       N'etl_58'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code IN (N'EVT_DIVIDENDE', N'EVT_REMB_BON', N'EVT_ATTRIBUTION', N'EVT_FRACTIONNEMENT')
       AND NOT EXISTS (SELECT 1
                       FROM   securite.politique_validation AS pv
                       WHERE  pv.id_type_operation = t.id);


GO
INSERT INTO compta.schema_comptable (
  code,
  libelle,
  id_type_operation,
  id_journal,
  date_debut,
  cree_par
)
SELECT N'SC_ATG',
       N'Rompus d''attribution gratuite payés au client (projet, à valider par la comptabilité)',
       ty.id,
       j.id,
       '2026-01-01',
       N'etl_58'
FROM   referentiel.type_operation AS ty
       INNER JOIN
       compta.journal AS j
       ON j.code = N'CAI'
WHERE  ty.code = N'ATG'
       AND NOT EXISTS (SELECT 1
                       FROM   compta.schema_comptable AS s
                       WHERE  s.code = N'SC_ATG');

-- SC_PDV : TRESORERIE porte le dividende brut, PRINCIPAL le net versé au client, IRCM la retenue due à l'État.
INSERT INTO compta.schema_comptable_ligne (
  id_schema,
  ordre,
  id_compte_general,
  sens,
  composante,
  libelle,
  cree_par
)
SELECT s.id,
       v.ordre,
       cg.id,
       v.sens,
       v.composante,
       v.libelle,
       N'etl_58'
FROM   (VALUES (N'SC_PDV', 3, N'44780000', N'CREDIT', N'IRCM', N'IRCM retenu sur dividende, dû à l''État'), (N'SC_ATG', 1, N'57110000', N'DEBIT', N'TRESORERIE', N'Rompus reçus pour le client'), (N'SC_ATG', 2, N'47310000', N'CREDIT', N'PRINCIPAL', N'Rompus versés au client')) AS v(schema_code, ordre, compte, sens, composante, libelle)
       INNER JOIN
       compta.schema_comptable AS s
       ON s.code = v.schema_code
       INNER JOIN
       compta.compte_general AS cg
       ON cg.numero = v.compte
WHERE  NOT EXISTS (SELECT 1
                   FROM   compta.schema_comptable_ligne AS l
                   WHERE  l.id_schema = s.id
                          AND l.ordre = v.ordre);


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
       N'EVENEMENT',
       v.libelle,
       N'EVENEMENT',
       v.ordre,
       N'etl_58'
FROM   (VALUES (N'EVENEMENT.VALEUR.CONSULTER', N'Consulter les dividendes, remboursements de bons, attributions gratuites, fractionnements et leur détail par porteur', 5), (N'EVENEMENT.VALEUR.CREER', N'Préparer un dividende, un remboursement de bon, une attribution gratuite ou un fractionnement, le corriger ou l''annuler', 6), (N'EVENEMENT.VALEUR.VALIDER', N'Valider ou rejeter un événement sur valeur (jamais le sien)', 7)) AS v(code, libelle, ordre)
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
       N'etl_58'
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
