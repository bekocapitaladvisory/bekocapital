-- Avoirs sur factures de droits de garde (vague E, EXD-014, RGM-064, Q-84). Un avoir porte son motif ; il est saisi
-- puis validé par une autre personne. Sur une facture réglée, il rembourse le compte espèces (opération FAC_AVOIR,
-- schéma comptable provisoire SC_FAC_AVO, contre-passation de SC_FAC_REG) ; sur une facture à régler, il en réduit
-- le montant dû. Rejouable. Suppose 57_facturation_beko passé.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
IF COL_LENGTH(N'compta.facture', N'motif') IS NULL
  ALTER TABLE compta.facture ADD motif NVARCHAR (500) NULL;


GO
IF NOT EXISTS (SELECT 1
               FROM   sys.check_constraints
               WHERE  name = N'CK_facture_avoir_motif')
  ALTER TABLE compta.facture
    ADD CONSTRAINT CK_facture_avoir_motif CHECK (type_piece = N'FACTURE'
                                                 OR motif IS NOT NULL);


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
SELECT N'FAC_AVOIR',
       N'Remboursement d''une facture par avoir',
       N'FRAIS',
       N'CREDIT',
       NULL,
       1,
       0,
       0,
       N'etl_69'
WHERE  NOT EXISTS (SELECT 1
                   FROM   referentiel.type_operation AS t
                   WHERE  t.code = N'FAC_AVOIR');


GO
INSERT INTO compta.schema_comptable (
  code,
  libelle,
  id_type_operation,
  id_journal,
  date_debut,
  cree_par
)
SELECT N'SC_FAC_AVO',
       N'Remboursement d''une facture par avoir (projet)',
       ty.id,
       j.id,
       '2026-01-01',
       N'etl_69'
FROM   referentiel.type_operation AS ty
       INNER JOIN
       compta.journal AS j
       ON j.code = N'OD'
WHERE  ty.code = N'FAC_AVOIR'
       AND NOT EXISTS (SELECT 1
                       FROM   compta.schema_comptable AS s
                       WHERE  s.code = N'SC_FAC_AVO');

-- Contre-passation du règlement : produits, sommes à reverser au dépositaire et TVA collectée débités ; compte client
-- crédité du TTC remboursé.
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
       N'etl_69'
FROM   (VALUES (1, N'70610030', N'70620030', N'DEBIT', N'COMMISSION', N'Droits de garde remboursés'), (2, N'70610010', N'70620010', N'DEBIT', N'REVENU', N'Frais de gestion sous mandat remboursés'), (3, N'52111000', NULL, N'DEBIT', N'COMMISSION_MARCHE', N'Commissions du dépositaire central remboursées'), (4, N'44320000', NULL, N'DEBIT', N'TVA', N'TVA sur commissions remboursées'), (5, N'47310000', NULL, N'CREDIT', N'PRINCIPAL', N'Avoir remboursé au client')) AS v(ordre, compte, compte_nr, sens, composante, libelle)
       INNER JOIN
       compta.schema_comptable AS s
       ON s.code = N'SC_FAC_AVO'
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
UPDATE securite.fonctionnalite
SET    libelle     = v.libelle,
       modifie_le  = SYSUTCDATETIME(),
       modifie_par = N'etl_69'
FROM   securite.fonctionnalite
       INNER JOIN
       (VALUES (N'FACTURATION.SAISIR', N'Lancer une campagne, la recalculer ou l''annuler, écarter une facture, prélever une facture, saisir une exonération ou un avoir'), (N'FACTURATION.VALIDER', N'Valider ou rejeter une campagne, une exonération ou un avoir (jamais les siens)')) AS v(code, libelle)
       ON v.code = securite.fonctionnalite.code
WHERE  securite.fonctionnalite.libelle <> v.libelle
       AND (securite.fonctionnalite.modifie_par IS NULL
            OR securite.fonctionnalite.modifie_par LIKE N'etl[_]%');
