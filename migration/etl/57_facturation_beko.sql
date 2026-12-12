-- Facturation des droits de garde (vague E, EXF-190, RGM-064, RGM-065, RGM-120) : types d'opération, schéma comptable
-- provisoire du règlement (Q-72), circuit de la campagne, fonctionnalités FACTURATION.* et attribution aux profils.
-- Rejouable (WHERE NOT EXISTS). Suppose 45_plan_comptable_beko passé.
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
       N'FRAIS',
       v.sens,
       NULL,
       v.ecriture,
       0,
       0,
       N'etl_57'
FROM   (VALUES (N'FAC_CAMPAGNE', N'Campagne de facturation des droits de garde', NULL, 0), (N'FAC_REG', N'Règlement d''une facture de droits de garde', N'DEBIT', 1)) AS v(code, libelle, sens, ecriture)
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
       N'etl_57'
FROM   referentiel.type_operation AS t
       INNER JOIN
       securite.profil AS p
       ON p.code = N'MIDDLE_OFFICE'
WHERE  t.code = N'FAC_CAMPAGNE'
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
SELECT N'SC_FAC_REG',
       N'Règlement d''une facture de droits de garde (projet)',
       ty.id,
       j.id,
       '2026-01-01',
       N'etl_57'
FROM   referentiel.type_operation AS ty
       INNER JOIN
       compta.journal AS j
       ON j.code = N'OD'
WHERE  ty.code = N'FAC_REG'
       AND NOT EXISTS (SELECT 1
                       FROM   compta.schema_comptable AS s
                       WHERE  s.code = N'SC_FAC_REG');

-- PRINCIPAL : TTC prélevé ; COMMISSION : droits de garde ; REVENU : gestion sous mandat ; COMMISSION_MARCHE : ComVal et
-- commission sur actifs, reversées au dépositaire central ; TVA collectée.
INSERT INTO compta.schema_comptable_ligne (
  id_schema,
  ordre,
  id_compte_general,
  id_compte_general_non_resident,
  sens,
  composante,
  libelle,
  cree_par
)
SELECT s.id,
       v.ordre,
       cg.id,
       nr.id,
       v.sens,
       v.composante,
       v.libelle,
       N'etl_57'
FROM   (VALUES (1, N'47310000', NULL, N'DEBIT', N'PRINCIPAL', N'Facture de droits de garde payée par le client'), (2, N'70610030', N'70620030', N'CREDIT', N'COMMISSION', N'Droits de garde'), (3, N'70610010', N'70620010', N'CREDIT', N'REVENU', N'Frais de gestion sous mandat'), (4, N'52111000', NULL, N'CREDIT', N'COMMISSION_MARCHE', N'Commissions du dépositaire central à reverser'), (5, N'44320000', NULL, N'CREDIT', N'TVA', N'TVA sur commissions')) AS v(ordre, compte, compte_nr, sens, composante, libelle)
       INNER JOIN
       compta.schema_comptable AS s
       ON s.code = N'SC_FAC_REG'
       INNER JOIN
       compta.compte_general AS cg
       ON cg.numero = v.compte
       LEFT OUTER JOIN
       compta.compte_general AS nr
       ON nr.numero = v.compte_nr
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
       v.parent,
       v.libelle,
       v.module,
       v.ordre,
       N'etl_57'
FROM   (VALUES (N'FACTURATION', NULL, N'Facturation des droits de garde', N'FACTURATION', 1), (N'FACTURATION.CONSULTER', N'FACTURATION', N'Consulter les droits de garde calculés, les campagnes, les factures et les exonérations', N'FACTURATION', 2), (N'FACTURATION.SAISIR', N'FACTURATION', N'Lancer une campagne, la recalculer ou l''annuler, écarter une facture, prélever une facture, saisir une exonération', N'FACTURATION', 3), (N'FACTURATION.VALIDER', N'FACTURATION', N'Valider ou rejeter une campagne ou une exonération (jamais les siennes)', N'FACTURATION', 4)) AS v(code, parent, libelle, module, ordre)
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
       N'etl_57'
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
