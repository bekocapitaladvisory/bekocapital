-- Lot 1 — gestion documentaire (EXF-134, EXF-230, EXF-231, EXD-016, RGM-025) : pièces jointes aux clients, comptes,
-- demandes d'ouverture et opérations. Le fichier est hors de la base, sous la racine du dépôt (DOCUMENTS_RACINE de
-- l'API) ; la ligne garde son chemin relatif, sa taille et son empreinte SHA-256.
-- Un document déposé ne se supprime ni ne se modifie : il se retire, avec un motif, et reste consultable (EXF-231).
-- Rejouable : chaque ajout est conditionné.
USE Beko;


GO
SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
IF COL_LENGTH('referentiel.document', 'type_mime') IS NULL
  ALTER TABLE referentiel.document ADD
    type_mime     NVARCHAR (128) NULL,
    retire_le     DATETIME2 (3)  NULL,
    retire_par    BIGINT         NULL CONSTRAINT FK_document_retire_par REFERENCES securite.utilisateur (id),
    motif_retrait NVARCHAR (500) NULL;
GO

-- Remplacement (EXF-231) : la version corrigée désigne celle qu'elle remplace, retirée dans la même transaction.
IF COL_LENGTH('referentiel.document', 'id_document_precedent') IS NULL
  ALTER TABLE referentiel.document ADD
    id_document_precedent BIGINT NULL CONSTRAINT FK_document_precedent REFERENCES referentiel.document (id);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_document_precedent')
  CREATE UNIQUE INDEX UX_document_precedent ON referentiel.document(id_document_precedent) WHERE id_document_precedent IS NOT NULL;
GO

-- Entités auxquelles un document se rattache ; la liste s'étend avec les écrans (EXF-230). SUCCESSION : pièces
-- légales du partage (RGM-058). ETAT : fichier d'une édition archivée (reporting.edition, CNF-004).
-- EXPORT_COMPTABLE : fichier d'un lot d'écritures remis au logiciel comptable (compta.export_ecriture).
-- Une contrainte d'une version antérieure, sans la dernière entité, est remplacée.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_document_type_entite' AND definition NOT LIKE N'%N''EXPORT_COMPTABLE''%')
  ALTER TABLE referentiel.document DROP CONSTRAINT CK_document_type_entite;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_document_type_entite')
  ALTER TABLE referentiel.document
    ADD CONSTRAINT CK_document_type_entite CHECK (type_entite IN (N'TIERS', N'CLIENT', N'COMPTE_TITRE', N'DEMANDE_OUVERTURE',
                                                                  N'OPERATION', N'VIREMENT_INTERNE', N'SUCCESSION', N'ETAT',
                                                                  N'EXPORT_COMPTABLE'));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_document_retrait')
  ALTER TABLE referentiel.document
    ADD CONSTRAINT CK_document_retrait CHECK ((retire_le IS NULL AND retire_par IS NULL AND motif_retrait IS NULL)
                                              OR (retire_le IS NOT NULL AND retire_par IS NOT NULL AND LEN(motif_retrait) >= 10));
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_document_entite')
  CREATE INDEX IX_document_entite ON referentiel.document(type_entite, id_entite) INCLUDE (id_type_document, retire_le);
GO

-- Archivage non modifiable (EXF-231) : pas de suppression ; seul le retrait (une fois) modifie la ligne.
CREATE OR ALTER TRIGGER referentiel.TR_document_archive
  ON referentiel.document
  AFTER UPDATE, DELETE
  AS BEGIN
       SET NOCOUNT ON;
       IF NOT EXISTS (SELECT 1 FROM deleted)
         RETURN;
       IF NOT EXISTS (SELECT 1 FROM inserted)
         THROW 51000, N'referentiel.document ne se supprime pas : retirer le document, avec un motif (EXF-231).', 1;
       IF EXISTS (SELECT 1
                  FROM   inserted AS i
                         INNER JOIN deleted AS d ON d.id = i.id
                  WHERE  d.retire_le IS NOT NULL
                         OR i.type_entite IS DISTINCT FROM d.type_entite
                         OR i.id_entite IS DISTINCT FROM d.id_entite
                         OR i.id_type_document IS DISTINCT FROM d.id_type_document
                         OR i.nom_fichier IS DISTINCT FROM d.nom_fichier
                         OR i.chemin_fichier IS DISTINCT FROM d.chemin_fichier
                         OR i.taille IS DISTINCT FROM d.taille
                         OR i.empreinte IS DISTINCT FROM d.empreinte
                         OR i.type_mime IS DISTINCT FROM d.type_mime
                         OR i.date_document IS DISTINCT FROM d.date_document
                         OR i.date_fin_validite IS DISTINCT FROM d.date_fin_validite
                         OR i.reference_piece IS DISTINCT FROM d.reference_piece
                         OR i.date_reception IS DISTINCT FROM d.date_reception
                         OR i.depose_par IS DISTINCT FROM d.depose_par
                         OR i.observations IS DISTINCT FROM d.observations
                         OR i.id_document_precedent IS DISTINCT FROM d.id_document_precedent
                         OR i.cree_le IS DISTINCT FROM d.cree_le
                         OR i.cree_par IS DISTINCT FROM d.cree_par)
         THROW 51000, N'Un document déposé ne se modifie pas : le retirer et en déposer un autre (EXF-231).', 1;
     END
GO
