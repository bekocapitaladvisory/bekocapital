-- Essais des règles portées par le schéma (DDL v2, lots 0 à 6).
-- Chaque essai crée un jeu de données dans une transaction, tente une écriture, puis annule tout :
-- rien n'est conservé dans la base. Rejouable à tout moment, y compris sur une base chargée.
-- Lancement : ./test.sh   (code de sortie non nul si un essai échoue)
USE Beko;


GO
SET NOCOUNT ON;

SET QUOTED_IDENTIFIER ON;

SET ANSI_NULLS ON;


GO
CREATE TABLE #resultat (
  ordre   INT            IDENTITY (1, 1) NOT NULL,
  essai   NVARCHAR (200) NOT NULL,
  attendu NVARCHAR (8)   NOT NULL,
  obtenu  NVARCHAR (8)   NOT NULL,
  verdict NVARCHAR (8)   NOT NULL,
  message NVARCHAR (300) NULL
);


GO
-- Jeu de données : un utilisateur, une séance close et une séance ouverte, un compte titres et son compte
-- espèces, un titre, une opération avec un mouvement titres et un mouvement espèces, un événement d'audit.
CREATE PROCEDURE #jeu
AS
BEGIN
  SET NOCOUNT ON;
  DECLARE @u AS BIGINT, @s AS BIGINT, @cat AS BIGINT, @ct AS BIGINT, @ce AS BIGINT, @t AS BIGINT, @op AS BIGINT, @ev AS BIGINT;
  DECLARE @type AS BIGINT = (SELECT id
                             FROM   referentiel.type_operation
                             WHERE  code = N'REGUL_REPRISE');
  INSERT  securite.utilisateur (
    login,
    nom
  )
  VALUES                       (N'essai.ddl', N'Essai');
  SET @u = SCOPE_IDENTITY();
  UPDATE tenue.seance
  SET    statut = N'CLOTUREE'
  WHERE  statut = N'OUVERTE'; -- annulé avec le reste
  INSERT  tenue.seance (
    date_seance,
    statut
  )
  VALUES               ('1900-01-02', N'CLOTUREE');
  INSERT  tenue.seance (
    date_seance,
    statut
  )
  VALUES               ('1900-01-03', N'OUVERTE');
  SET @s = SCOPE_IDENTITY();
  INSERT  referentiel.categorie_compte (
    code,
    libelle
  )
  VALUES                               (N'ESSAI', N'Essai');
  SET @cat = SCOPE_IDENTITY();
  INSERT  tenue.compte_titre (
    numero,
    id_categorie_compte,
    statut
  )
  VALUES                     (N'ESSAI-CT', @cat, N'ACTIF');
  SET @ct = SCOPE_IDENTITY();
  INSERT  tenue.compte_especes (
    numero,
    id_compte_titre,
    statut
  )
  VALUES                       (N'ESSAI-CE', @ct, N'ACTIF');
  SET @ce = SCOPE_IDENTITY();
  INSERT  referentiel.titre (
    code,
    libelle,
    type_titre
  )
  VALUES                    (N'ESSAI-T', N'Essai', N'ACTION');
  SET @t = SCOPE_IDENTITY();
  INSERT  tenue.operation (
    numero,
    id_type_operation,
    id_seance,
    date_operation,
    statut,
    id_compte_titre,
    id_compte_especes,
    id_titre,
    cle_idempotence
  )
  VALUES                  (N'ESSAI-OP', @type, @s, '1900-01-03', N'VALIDEE', @ct, @ce, @t, N'ESSAI-CLE');
  SET @op = SCOPE_IDENTITY();
  INSERT  tenue.mouvement_titre (
    id_operation,
    id_seance,
    id_compte_titre,
    id_titre,
    sens,
    quantite,
    date_valeur
  )
  VALUES                        (@op, @s, @ct, @t, N'CREDIT', 10, '1900-01-03');
  INSERT  tenue.mouvement_especes (
    id_operation,
    id_seance,
    id_compte_especes,
    sens,
    montant,
    date_valeur
  )
  VALUES                          (@op, @s, @ce, N'DEBIT', 1000, '1900-01-03');
  INSERT  securite.evenement_audit (
    id_utilisateur,
    action,
    entite,
    id_entite
  )
  VALUES                           (@u, N'ESSAI', N'tenue.operation', @op);
  SET @ev = SCOPE_IDENTITY();
  INSERT  securite.historique_modification (
    id_evenement_audit,
    table_cible,
    id_ligne,
    colonne,
    valeur_avant,
    valeur_apres
  )
  VALUES                                   (@ev, N'ESSAI', @op, N'statut', N'SAISIE', N'VALIDEE');
END


GO
-- @refus = 1 : l'écriture doit être refusée ; 0 : elle doit passer.
CREATE PROCEDURE #essai
@essai NVARCHAR (200), @sql NVARCHAR (MAX), @refus BIT=1
AS
BEGIN
  SET NOCOUNT ON;
  DECLARE @obtenu AS NVARCHAR (8) = N'accepté', @message AS NVARCHAR (300) = NULL, @jeu_ok AS BIT = 0;
  BEGIN TRANSACTION;
  BEGIN TRY
    EXECUTE #jeu ;
    SET @jeu_ok = 1;
    EXECUTE sys.sp_executesql @sql;
  END TRY
  BEGIN CATCH
    SET @obtenu = CASE WHEN @jeu_ok = 1 THEN N'refusé' ELSE N'jeu KO' END;
    SET @message = LEFT(ERROR_MESSAGE(), 300);
  END CATCH
  IF @@TRANCOUNT > 0
    ROLLBACK;
  INSERT  #resultat (
    essai,
    attendu,
    obtenu,
    verdict,
    message
  )
  VALUES            (@essai, IIF (@refus = 1, N'refusé', N'accepté'), @obtenu, IIF (@obtenu = IIF (@refus = 1, N'refusé', N'accepté'), N'OK', N'ECHEC'), @message);
END


GO
DECLARE @op AS NVARCHAR (200) = N'(SELECT id FROM tenue.operation WHERE numero = N''ESSAI-OP'')';

DECLARE @nouvelle_op AS NVARCHAR (MAX) = N'INSERT tenue.operation (numero, id_type_operation, id_seance, date_operation, statut';

DECLARE @valeurs_op AS NVARCHAR (MAX) = N', (SELECT id FROM referentiel.type_operation WHERE code = N''REGUL_REPRISE''), (SELECT id FROM tenue.seance WHERE statut = N''OUVERTE''), ''1900-01-03'', N''VALIDEE''';

DECLARE @sql AS NVARCHAR (MAX);

EXECUTE #essai N'Jeu de données : une séance close et une séance ouverte, une opération et ses mouvements', N'SELECT 1 WHERE 1 = 0;', 0;

-- Séance (RGM-010)
EXECUTE #essai N'Séance : une deuxième séance ouverte', N'INSERT tenue.seance (date_seance, statut) VALUES (''1900-01-04'', N''OUVERTE'');';

EXECUTE #essai N'Séance : deux séances à la même date', N'INSERT tenue.seance (date_seance, statut) VALUES (''1900-01-02'', N''CLOTUREE'');';

EXECUTE #essai N'Séance : un statut hors domaine', N'INSERT tenue.seance (date_seance, statut) VALUES (''1900-01-04'', N''SUSPENDUE'');';

-- Mouvements en ajout seul (RGM-033)
SET @sql = N'UPDATE tenue.mouvement_titre SET quantite = 11 WHERE id_operation = ' + @op + N';';

EXECUTE #essai N'Mouvement titres : modification', @sql;

SET @sql = N'DELETE tenue.mouvement_titre WHERE id_operation = ' + @op + N';';

EXECUTE #essai N'Mouvement titres : suppression', @sql;

SET @sql = N'UPDATE tenue.mouvement_especes SET montant = 1 WHERE id_operation = ' + @op + N';';

EXECUTE #essai N'Mouvement espèces : modification', @sql;

SET @sql = N'DELETE tenue.mouvement_especes WHERE id_operation = ' + @op + N';';

EXECUTE #essai N'Mouvement espèces : suppression', @sql;

SET @sql = N'INSERT tenue.mouvement_titre (id_operation, id_seance, id_compte_titre, id_titre, sens, quantite, date_valeur)
  SELECT id_operation, id_seance, id_compte_titre, id_titre, N''DEBIT'', 0, date_valeur FROM tenue.mouvement_titre WHERE id_operation = ' + @op + N';';

EXECUTE #essai N'Mouvement titres : quantité nulle', @sql;

SET @sql = N'INSERT tenue.mouvement_titre (id_operation, id_seance, id_compte_titre, id_titre, sens, quantite, date_valeur)
  SELECT id_operation, id_seance, id_compte_titre, id_titre, N''DEBIT'', 10, date_valeur FROM tenue.mouvement_titre WHERE id_operation = ' + @op + N';';

EXECUTE #essai N'Mouvement titres : ajout d''un mouvement de sens inverse', @sql, 0;

-- Audit en ajout seul (EXD-034)
EXECUTE #essai N'Audit : modification d''un événement', N'UPDATE securite.evenement_audit SET detail = N''x'' WHERE action = N''ESSAI'';';

EXECUTE #essai N'Audit : suppression d''un événement', N'INSERT securite.evenement_audit (action) VALUES (N''ESSAI-2''); DELETE securite.evenement_audit WHERE action = N''ESSAI-2'';';

EXECUTE #essai N'Audit : modification de l''historique', N'UPDATE securite.historique_modification SET valeur_apres = N''x'' WHERE table_cible = N''ESSAI'';';

EXECUTE #essai N'Audit : suppression de l''historique', N'DELETE securite.historique_modification WHERE table_cible = N''ESSAI'';';

-- Régularisation manuelle : motif et validation par un autre utilisateur que l'auteur (décision du 25 novembre 2026)
DECLARE @regul AS NVARCHAR (MAX) = N'INSERT tenue.operation (numero, id_type_operation, id_seance, date_operation, statut, libelle, cree_par)
  VALUES (N''ESSAI-RM'', (SELECT id FROM referentiel.type_operation WHERE code = N''REGUL_MANUELLE''), (SELECT id FROM tenue.seance WHERE statut = N''OUVERTE''), ''1900-01-03'', N''EN_ATTENTE'', #MOTIF#, N''essai.ddl'');';

DECLARE @etape AS NVARCHAR (MAX) = N' INSERT tenue.etape_validation (id_operation, niveau, statut, valide_par, valide_le)
  SELECT o.id, 1, N''VALIDEE'', u.id, SYSUTCDATETIME() FROM tenue.operation o, securite.utilisateur u WHERE o.numero = N''ESSAI-RM'' AND u.login = #VALIDEUR#;';

DECLARE @valider AS NVARCHAR (MAX) = N' UPDATE tenue.operation SET statut = N''VALIDEE'' WHERE numero = N''ESSAI-RM'';';

DECLARE @second AS NVARCHAR (MAX) = N' INSERT securite.utilisateur (login, nom) VALUES (N''essai.ddl2'', N''Essai'');';

SET @sql = REPLACE(@regul, N'#MOTIF#', N'N''Correction''') + @valider;

EXECUTE #essai N'Régularisation manuelle : validée sans étape de validation', @sql;

SET @sql = REPLACE(@regul, N'#MOTIF#', N'N''Correction''') + REPLACE(@etape, N'#VALIDEUR#', N'N''essai.ddl''') + @valider;

EXECUTE #essai N'Régularisation manuelle : validée par son auteur', @sql;

SET @sql = @second + REPLACE(@regul, N'#MOTIF#', N'NULL') + REPLACE(@etape, N'#VALIDEUR#', N'N''essai.ddl2''') + @valider;

EXECUTE #essai N'Régularisation manuelle : validée sans motif', @sql;

SET @sql = @second + REPLACE(@regul, N'#MOTIF#', N'N''Correction''') + REPLACE(@etape, N'#VALIDEUR#', N'N''essai.ddl2''') + @valider;

EXECUTE #essai N'Régularisation manuelle : validée par un second utilisateur, avec motif', @sql, 0;

SET @sql = REPLACE(REPLACE(@regul, N'#MOTIF#', N'N''Correction'''), N'N''EN_ATTENTE''', N'N''VALIDEE''');

EXECUTE #essai N'Régularisation manuelle : saisie directement validée', @sql;

-- Opérations
SET @sql = @nouvelle_op + N', id_operation_contrepassee) VALUES (N''ESSAI-CP1''' + @valeurs_op + N', ' + @op + N');';

EXECUTE #essai N'Opération : une contre-passation', @sql, 0;

SET @sql = @sql + @nouvelle_op + N', id_operation_contrepassee) VALUES (N''ESSAI-CP2''' + @valeurs_op + N', ' + @op + N');';

EXECUTE #essai N'Opération : deux contre-passations de la même opération', @sql;

SET @sql = @nouvelle_op + N', cle_idempotence) VALUES (N''ESSAI-OP2''' + @valeurs_op + N', N''ESSAI-CLE'');';

EXECUTE #essai N'Opération : clé d''idempotence déjà utilisée', @sql;

SET @sql = @nouvelle_op + N') VALUES (N''ESSAI-OP''' + @valeurs_op + N');';

EXECUTE #essai N'Opération : numéro déjà utilisé', @sql;

SET @sql = @nouvelle_op + N', force) VALUES (N''ESSAI-OP2''' + @valeurs_op + N', 1);';

EXECUTE #essai N'Opération : forçage sans auteur', @sql;

SET @sql = @nouvelle_op + N', code_devise) VALUES (N''ESSAI-OP2''' + @valeurs_op + N', N''ZZZ'');';

EXECUTE #essai N'Opération : devise inconnue', @sql;

SET @sql = @nouvelle_op + N') VALUES (N''ESSAI-OP2'', (SELECT id FROM referentiel.type_operation WHERE code = N''REGUL_REPRISE''), -1, ''1900-01-03'', N''VALIDEE'');';

EXECUTE #essai N'Opération : séance inexistante', @sql;

SET @sql = N'INSERT tenue.operation_frais (id_operation, nature_frais, montant) VALUES (' + @op + N', N''COURTAGE'', 100), (' + @op + N', N''TVA'', 19);';

EXECUTE #essai N'Frais : une ligne par nature', @sql, 0;

SET @sql = N'INSERT tenue.operation_frais (id_operation, nature_frais, montant) VALUES (' + @op + N', N''TVA'', 19), (' + @op + N', N''TVA'', 1);';

EXECUTE #essai N'Frais : deux lignes de même nature sur une opération', @sql;

SET @sql = N'INSERT tenue.etape_validation (id_operation, niveau, statut) VALUES (' + @op + N', 1, N''VALIDEE''), (' + @op + N', 1, N''VALIDEE'');';

EXECUTE #essai N'Validation : deux étapes de même niveau sur une opération', @sql;

-- Comptes, devise, titres
EXECUTE #essai N'Compte espèces : un deuxième compte dans la même devise', N'INSERT tenue.compte_especes (numero, id_compte_titre, statut) SELECT N''ESSAI-CE2'', id, N''ACTIF'' FROM tenue.compte_titre WHERE numero = N''ESSAI-CT'';';

EXECUTE #essai N'Devise : une deuxième devise système (DEC-11)', N'INSERT referentiel.devise (code_iso, libelle, devise_systeme) VALUES (N''ZZZ'', N''Essai'', 1);';

EXECUTE #essai N'Tableau d''amortissement : une version validée et un brouillon', N'INSERT referentiel.titre_tableau_amortissement (id_titre, version, statut) SELECT id, v, s FROM referentiel.titre CROSS JOIN (VALUES (1, N''VALIDE''), (2, N''BROUILLON'')) x (v, s) WHERE code = N''ESSAI-T'';', 0;

EXECUTE #essai N'Tableau d''amortissement : deux versions validées pour un titre', N'INSERT referentiel.titre_tableau_amortissement (id_titre, version, statut) SELECT id, v, N''VALIDE'' FROM referentiel.titre CROSS JOIN (VALUES (1), (2)) x (v) WHERE code = N''ESSAI-T'';';

-- Suspens de reprise (docs/RAPPROCHEMENT_ATLANTIS.md §6)
SET @sql = N'INSERT tenue.rapprochement_suspens (origine, id_compte_especes, ecart_montant, id_operation_regularisation)
  SELECT N''REPRISE_ATLANTIS'', id_compte_especes, 1000, id FROM tenue.operation WHERE numero = N''ESSAI-OP'';';

EXECUTE #essai N'Suspens : un écart de reprise ouvert, lié à sa régularisation', @sql, 0;

EXECUTE #essai N'Suspens : une origine hors domaine', N'INSERT tenue.rapprochement_suspens (origine, id_compte_especes, ecart_montant) SELECT N''AUTRE'', id, 1 FROM tenue.compte_especes WHERE numero = N''ESSAI-CE'';';

EXECUTE #essai N'Suspens : ni compte titres ni compte espèces', N'INSERT tenue.rapprochement_suspens (origine, ecart_montant) VALUES (N''REPRISE_ATLANTIS'', 1);';

EXECUTE #essai N'Suspens : ni quantité ni montant', N'INSERT tenue.rapprochement_suspens (origine, id_compte_especes) SELECT N''REPRISE_ATLANTIS'', id FROM tenue.compte_especes WHERE numero = N''ESSAI-CE'';';

-- Écritures comptables (RGM-075)
DECLARE @piece AS NVARCHAR (MAX) = N'
  INSERT compta.compte_general (numero, libelle) VALUES (N''ESSAI-CG'', N''Essai'');
  INSERT compta.journal (code, libelle) VALUES (N''ESSAI-J'', N''Essai'');
  INSERT compta.periode_comptable (exercice, periode, date_debut, date_fin, statut) VALUES (1900, 1, ''1900-01-01'', ''1900-01-31'', N''OUVERTE'');
  INSERT compta.ecriture_entete (numero, id_operation, id_journal, id_periode_comptable, date_ecriture, statut)
  SELECT N''ESSAI-E'', o.id, j.id, p.id, ''1900-01-03'', N''VALIDEE''
  FROM tenue.operation o, compta.journal j, compta.periode_comptable p
  WHERE o.numero = N''ESSAI-OP'' AND j.code = N''ESSAI-J'' AND p.exercice = 1900 AND p.periode = 1;
  INSERT compta.ecriture_ligne (id_ecriture_entete, id_compte_general, debit, credit)
  SELECT e.id, c.id, x.d, x.c FROM compta.ecriture_entete e, compta.compte_general c, (VALUES ';

DECLARE @fin_piece AS NVARCHAR (MAX) = N') x (d, c) WHERE e.numero = N''ESSAI-E'' AND c.numero = N''ESSAI-CG'';';

SET @sql = @piece + N'(1000, 0), (0, 1000)' + @fin_piece;

EXECUTE #essai N'Écriture : une ligne au débit et une ligne au crédit', @sql, 0;

SET @sql = @piece + N'(1000, 1000)' + @fin_piece;

EXECUTE #essai N'Écriture : débit et crédit sur la même ligne', @sql;

SET @sql = @piece + N'(-1000, 0)' + @fin_piece;

EXECUTE #essai N'Écriture : montant négatif', @sql;


GO
-- Lot 2 — marché ------------------------------------------------------------------------------------------
DECLARE @sql AS NVARCHAR (MAX);

DECLARE @jeu AS NVARCHAR (400) = N' FROM tenue.seance s, tenue.compte_titre c, referentiel.titre t WHERE s.statut = N''OUVERTE'' AND c.numero = N''ESSAI-CT'' AND t.code = N''ESSAI-T'';';

DECLARE @op AS NVARCHAR (200) = N'(SELECT id FROM tenue.operation WHERE numero = N''ESSAI-OP'')';

DECLARE @ordre AS NVARCHAR (MAX) = N'INSERT marche.ordre (numero, id_seance, id_compte_titre, id_titre, sens, type_ordre, quantite, quantite_executee, statut)
  SELECT N''ESSAI-ORD'', s.id, c.id, t.id, N''ACHAT'', N''COURS_LIMITE'', 10, 4, N''SAISI''' + @jeu;

DECLARE @id_ordre AS NVARCHAR (200) = N'(SELECT id FROM marche.ordre WHERE numero = N''ESSAI-ORD'')';

-- Ordres (RGM-050 à RGM-054)
SET @sql = @ordre + N' IF (SELECT quantite_restante FROM marche.ordre WHERE numero = N''ESSAI-ORD'') <> 6 THROW 51000, N''quantité restante fausse'', 1;';

EXECUTE #essai N'Ordre : 10 titres dont 4 exécutés, quantité restante calculée à 6', @sql, 0;

SET @sql = REPLACE(@ordre, N'10, 4, N''SAISI''', N'10, 11, N''SAISI''');

EXECUTE #essai N'Ordre : quantité exécutée supérieure à la quantité de l''ordre', @sql;

SET @sql = REPLACE(@ordre, N'10, 4, N''SAISI''', N'0, 0, N''SAISI''');

EXECUTE #essai N'Ordre : quantité nulle', @sql;

SET @sql = @ordre + N' UPDATE marche.ordre SET force = 1 WHERE numero = N''ESSAI-ORD'';';

EXECUTE #essai N'Ordre : forçage sans auteur', @sql;

SET @sql = @ordre + N' UPDATE marche.ordre SET quantite_executee = 12 WHERE numero = N''ESSAI-ORD'';';

EXECUTE #essai N'Ordre : exécution portée au-delà de la quantité de l''ordre', @sql;

DECLARE @evenement AS NVARCHAR (MAX) = @ordre + N' INSERT marche.ordre_evenement (id_ordre, type_evenement, statut_apres) VALUES (' + @id_ordre + N', N''SAISIE'', N''SAISI'');';

EXECUTE #essai N'Historique d''un ordre : ajout', @evenement, 0;

SET @sql = @evenement + N' UPDATE marche.ordre_evenement SET statut_apres = N''VALIDE'' WHERE id_ordre = ' + @id_ordre + N';';

EXECUTE #essai N'Historique d''un ordre : modification', @sql;

SET @sql = @evenement + N' DELETE marche.ordre_evenement WHERE id_ordre = ' + @id_ordre + N';';

EXECUTE #essai N'Historique d''un ordre : suppression', @sql;

-- Exécutions (RGM-054, EXI-012)
DECLARE @execution AS NVARCHAR (MAX) = N' INSERT marche.execution (id_ordre, date_execution, quantite, cours, reference_marche) VALUES (' + @id_ordre + N', ''1900-01-03'', 2, 1000, N''ESSAI-REF'');';

SET @sql = @ordre + @execution + REPLACE(@execution, N'N''ESSAI-REF''', N'N''ESSAI-REF-2''');

EXECUTE #essai N'Exécution : deux exécutions d''un même ordre sous deux références', @sql, 0;

SET @sql = @ordre + @execution + @execution;

EXECUTE #essai N'Exécution : la même référence de marché deux fois sur un ordre', @sql;

SET @sql = @ordre + REPLACE(@execution, N'2, 1000,', N'2, 0,');

EXECUTE #essai N'Exécution : cours nul', @sql;

-- Transactions : un seul objet métier par opération
DECLARE @transaction AS NVARCHAR (MAX) = N' INSERT marche.transaction_titre (id_operation, type_transaction, sens, id_titre, quantite)
  SELECT o.id, N''BOURSE'', N''ACHAT'', o.id_titre, 10 FROM tenue.operation o WHERE o.numero = N''ESSAI-OP'';';

EXECUTE #essai N'Transaction : un achat relié à son opération', @transaction, 0;

SET @sql = @transaction + @transaction;

EXECUTE #essai N'Transaction : deux transactions pour la même opération', @sql;

SET @sql = REPLACE(@transaction, N'N''ACHAT''', N'N''CREDIT''');

EXECUTE #essai N'Transaction : un sens hors domaine', @sql;

-- Souscriptions (RGM-040 à RGM-042)
DECLARE @souscription AS NVARCHAR (MAX) = N'INSERT marche.souscription (numero, id_titre, id_seance, date_operation, statut)
  SELECT N''ESSAI-SOU'', t.id, s.id, ''1900-01-03'', N''EN_ATTENTE''' + @jeu;

DECLARE @ligne AS NVARCHAR (MAX) = N' INSERT marche.souscription_ligne (id_souscription, id_compte_titre, id_operation, quantite, statut)
  SELECT so.id, c.id, #OP#, 10, N''EN_ATTENTE'' FROM marche.souscription so, tenue.compte_titre c WHERE so.numero = N''ESSAI-SOU'' AND c.numero = N''ESSAI-CT'';';

SET @sql = @souscription + REPLACE(@ligne, N'#OP#', N'NULL') + REPLACE(@ligne, N'#OP#', N'NULL');

EXECUTE #essai N'Souscription : deux lignes en attente, sans opération', @sql, 0;

SET @sql = @souscription + REPLACE(@ligne, N'#OP#', @op) + REPLACE(@ligne, N'#OP#', @op);

EXECUTE #essai N'Souscription : deux lignes comptabilisées par la même opération', @sql;

SET @sql = @souscription + REPLACE(REPLACE(@ligne, N'#OP#', N'NULL'), N'10, N''EN_ATTENTE''', N'0, N''EN_ATTENTE''');

EXECUTE #essai N'Souscription : une ligne de quantité nulle', @sql;

-- Transferts de titres (EXF-170)
DECLARE @transfert AS NVARCHAR (MAX) = N'INSERT marche.transfert_titre (numero, id_seance, date_operation, type_transfert, id_compte_source, id_compte_destination, statut)
  SELECT N''ESSAI-TRF'', s.id, ''1900-01-03'', #TYPE#, #SOURCE#, #DESTINATION#, N''SAISI''' + @jeu;

SET @sql = REPLACE(REPLACE(REPLACE(@transfert, N'#TYPE#', N'N''SORTANT'''), N'#SOURCE#', N'c.id'), N'#DESTINATION#', N'NULL');

EXECUTE #essai N'Transfert : sortant, depuis un compte de la société', @sql, 0;

SET @sql = REPLACE(REPLACE(REPLACE(@transfert, N'#TYPE#', N'N''SORTANT'''), N'#SOURCE#', N'NULL'), N'#DESTINATION#', N'NULL');

EXECUTE #essai N'Transfert : sortant sans compte source', @sql;

SET @sql = REPLACE(REPLACE(REPLACE(@transfert, N'#TYPE#', N'N''INTERNE'''), N'#SOURCE#', N'c.id'), N'#DESTINATION#', N'NULL');

EXECUTE #essai N'Transfert : interne sans compte de destination', @sql;

SET @sql = REPLACE(REPLACE(REPLACE(@transfert, N'#TYPE#', N'N''INTERNE'''), N'#SOURCE#', N'c.id'), N'#DESTINATION#', N'c.id');

EXECUTE #essai N'Transfert : interne d''un compte vers lui-même', @sql;

SET @sql = REPLACE(REPLACE(REPLACE(@transfert, N'#TYPE#', N'N''AUTRE'''), N'#SOURCE#', N'c.id'), N'#DESTINATION#', N'NULL');

EXECUTE #essai N'Transfert : un type hors domaine', @sql;

-- Transactions sur dossier et nantissements
SET @sql = N'INSERT marche.transaction_dossier (numero, id_seance, date_operation, id_compte_cedant, id_compte_acquereur, statut)
  SELECT N''ESSAI-TSD'', s.id, ''1900-01-03'', c.id, c.id, N''SAISI''' + @jeu;

EXECUTE #essai N'Transaction sur dossier : le cédant est aussi l''acquéreur', @sql;

SET @sql = N'INSERT marche.nantissement (numero_instruction, id_seance, date_operation, id_compte_titre, statut, date_mainlevee)
  SELECT N''ESSAI-NAN'', s.id, ''1900-01-03'', c.id, N''LEVE'', ''1900-01-02''' + @jeu;

EXECUTE #essai N'Nantissement : mainlevée antérieure au nantissement', @sql;

-- La simulation du lot 1 désigne une ligne de souscription existante
SET @sql = N'UPDATE valorisation.simulation SET id_souscription_ligne = -1 WHERE id = (SELECT MIN(id) FROM valorisation.simulation);
  IF @@ROWCOUNT = 0 THROW 51000, N''aucune simulation : essai sans objet sur une base vide'', 1;';

IF EXISTS (SELECT 1
           FROM   valorisation.simulation)
  EXECUTE #essai N'Simulation : souscription issue de la simulation inconnue', @sql;


GO
-- Lot 3 — événements sur valeurs, succession, facturation ---------------------------------------------------
-- @l3 complète le jeu : deux autres comptes, un échéancier d'une échéance, deux tiers, un client, un type de commission.
DECLARE @sql AS NVARCHAR (MAX);

DECLARE @l3 AS NVARCHAR (MAX) = N'
  DECLARE @s BIGINT = (SELECT id FROM tenue.seance WHERE statut = N''OUVERTE''), @c BIGINT = (SELECT id FROM tenue.compte_titre WHERE numero = N''ESSAI-CT''),
          @t BIGINT = (SELECT id FROM referentiel.titre WHERE code = N''ESSAI-T''), @op BIGINT = (SELECT id FROM tenue.operation WHERE numero = N''ESSAI-OP'');
  DECLARE @c2 BIGINT, @c3 BIGINT, @ta BIGINT, @e BIGINT, @ti BIGINT, @ti2 BIGINT, @cl BIGINT, @tc BIGINT, @ev BIGINT, @su BIGINT, @ca BIGINT, @f BIGINT;
  INSERT tenue.compte_titre (numero, id_categorie_compte, statut) SELECT N''ESSAI-CT2'', id_categorie_compte, N''ACTIF'' FROM tenue.compte_titre WHERE id = @c;
  SET @c2 = SCOPE_IDENTITY();
  INSERT tenue.compte_titre (numero, id_categorie_compte, statut) SELECT N''ESSAI-CT3'', id_categorie_compte, N''ACTIF'' FROM tenue.compte_titre WHERE id = @c;
  SET @c3 = SCOPE_IDENTITY();
  INSERT referentiel.titre_tableau_amortissement (id_titre, version) VALUES (@t, 1);
  SET @ta = SCOPE_IDENTITY();
  INSERT referentiel.titre_echeancier (id_tableau_amortissement, numero, date_echeance) VALUES (@ta, 1, ''1900-01-03'');
  SET @e = SCOPE_IDENTITY();
  INSERT referentiel.tiers (code, type_tiers, nom_ou_raison_sociale) VALUES (N''ESSAI-TIERS'', N''PP'', N''Essai'');
  SET @ti = SCOPE_IDENTITY();
  INSERT referentiel.tiers (code, type_tiers, nom_ou_raison_sociale) VALUES (N''ESSAI-TIERS2'', N''PP'', N''Essai'');
  SET @ti2 = SCOPE_IDENTITY();
  INSERT referentiel.client (id_tiers, numero_client) VALUES (@ti, N''ESSAI-CL'');
  SET @cl = SCOPE_IDENTITY();
  INSERT referentiel.type_commission (code, libelle, mode_calcul) VALUES (N''ESSAI-COM'', N''Essai'', N''TAUX'');
  SET @tc = SCOPE_IDENTITY();';

-- Événements sur valeurs (EXF-180 à EXF-183, RGM-060 à RGM-063, RGM-121, RGM-122).
-- Jeu de référence ACC-006 : 45 410 titres de nominal 10 000, coupon 550, trois porteurs (30 000 ; 10 256 ; 5 154).
DECLARE @evt AS NVARCHAR (MAX) = N'
  INSERT tenue.evenement_valeur (numero, type_evenement, id_titre, id_echeance, id_seance, date_operation, coupon_unitaire, valeur_nominale, quantite_base,
                                 capital_attendu, interet_attendu, capital_recu, interet_recu, statut)
  VALUES (N''ESSAI-EVT'', N''REMBOURSEMENT_ECHEANCE'', @t, @e, @s, ''1900-01-03'', 550, 10000, 45410, 454100000, 24975500, 454100000, 24975500, N''EN_ATTENTE'');
  SET @ev = SCOPE_IDENTITY();';

DECLARE @lignes AS NVARCHAR (MAX) = N'
  INSERT tenue.evenement_valeur_detail (id_evenement_valeur, id_compte_titre, quantite_avant, quantite_amortie, quantite_apres, capital, interet, montant_brut, montant_net, statut)
  VALUES (@ev, @c, 30000, 30000, 0, 300000000, 16500000, 316500000, 316500000, N''EN_ATTENTE''),
         (@ev, @c2, 10256, 10256, 0, 102560000, 5640800, 108200800, 108200800, N''EN_ATTENTE''),
         (@ev, @c3, 5154, 5154, 0, 51540000, 2834700, 54374700, 54374700, N''EN_ATTENTE'');';

DECLARE @egalite AS NVARCHAR (MAX) = N'
  IF EXISTS (SELECT 1 FROM tenue.v_evenement_valeur_egalite WHERE id_evenement_valeur = @ev AND (lignes <> 3 OR ecart_capital <> 0 OR ecart_interet <> 0 OR ecart_total <> 0))
    THROW 51000, N''la somme des lignes diffère de l''''en-tête'', 1;';

DECLARE @ligne AS NVARCHAR (MAX) = N'
  INSERT tenue.evenement_valeur_detail (id_evenement_valeur, id_compte_titre, id_operation, quantite_avant, quantite_apres, statut) VALUES (@ev, #COMPTE#, #OP#, 10, #APRES#, #STATUT#);';

SET @sql = @l3 + @evt + @lignes + @egalite;

EXECUTE #essai N'Événement : remboursement d''échéance sur trois porteurs, somme des lignes égale à l''en-tête (ACC-006)', @sql, 0;

SET @sql = @l3 + @evt + @lignes + N' UPDATE tenue.evenement_valeur_detail SET interet = interet - 1, montant_brut = montant_brut - 1 WHERE id_evenement_valeur = @ev AND id_compte_titre = @c3;' + @egalite;

EXECUTE #essai N'Événement : un franc d''écart sur une ligne, signalé par le contrôle d''égalité', @sql;

SET @sql = @l3 + REPLACE(@evt, N'@t, @e, @s', N'@t, NULL, @s');

EXECUTE #essai N'Événement : remboursement d''échéance sans échéance', @sql;

SET @sql = @l3 + REPLACE(@evt, N'N''REMBOURSEMENT_ECHEANCE''', N'N''DIVIDENDE''');

EXECUTE #essai N'Événement : dividende désignant une échéance', @sql;

SET @sql = @l3 + REPLACE(REPLACE(@evt, N'N''REMBOURSEMENT_ECHEANCE''', N'N''COUPON'''), N'@t, @e, @s', N'@t, NULL, @s');

EXECUTE #essai N'Événement : une nature hors domaine', @sql;

SET @sql = @l3 + @evt + REPLACE(@evt, N'ESSAI-EVT', N'ESSAI-EVT2');

EXECUTE #essai N'Événement : la même échéance réglée deux fois', @sql;

SET @sql = @l3 + @evt + N' UPDATE tenue.evenement_valeur SET statut = N''ANNULE'' WHERE id = @ev;' + REPLACE(@evt, N'ESSAI-EVT', N'ESSAI-EVT2');

EXECUTE #essai N'Événement : échéance réglée de nouveau après annulation du premier événement', @sql, 0;

SET @sql = @l3 + N' INSERT tenue.evenement_valeur (numero, type_evenement, id_titre, id_seance, date_operation, coefficient, statut)
  VALUES (N''ESSAI-FRA'', N''FRACTIONNEMENT'', @t, @s, ''1900-01-03'', #COEFFICIENT#, N''EN_ATTENTE'');';

DECLARE @fractionnement AS NVARCHAR (MAX) = @sql;

SET @sql = REPLACE(@fractionnement, N'#COEFFICIENT#', N'10');

EXECUTE #essai N'Événement : fractionnement de coefficient 10', @sql, 0;

SET @sql = REPLACE(@fractionnement, N'#COEFFICIENT#', N'NULL');

EXECUTE #essai N'Événement : fractionnement sans coefficient', @sql;

SET @sql = @l3 + @evt + @lignes + REPLACE(REPLACE(REPLACE(REPLACE(@ligne, N'#COMPTE#', N'@c'), N'#OP#', N'NULL'), N'#APRES#', N'10'), N'#STATUT#', N'N''EN_ATTENTE''');

EXECUTE #essai N'Ligne de porteur : deux lignes du même compte pour un événement', @sql;

SET @sql = @l3 + @evt + REPLACE(REPLACE(REPLACE(REPLACE(@ligne, N'#COMPTE#', N'@c'), N'#OP#', N'@op'), N'#APRES#', N'10'), N'#STATUT#', N'N''VALIDE''');

EXECUTE #essai N'Ligne de porteur : une ligne validée reliée à son opération', @sql, 0;

SET @sql = @sql + REPLACE(REPLACE(REPLACE(REPLACE(@ligne, N'#COMPTE#', N'@c2'), N'#OP#', N'@op'), N'#APRES#', N'10'), N'#STATUT#', N'N''VALIDE''');

EXECUTE #essai N'Ligne de porteur : deux lignes comptabilisées par la même opération', @sql;

SET @sql = @l3 + @evt + REPLACE(REPLACE(REPLACE(REPLACE(@ligne, N'#COMPTE#', N'@c'), N'#OP#', N'@op'), N'#APRES#', N'10'), N'#STATUT#', N'N''EN_ATTENTE''');

EXECUTE #essai N'Ligne de porteur : une ligne en attente déjà comptabilisée', @sql;

SET @sql = @l3 + @evt + REPLACE(REPLACE(REPLACE(REPLACE(@ligne, N'#COMPTE#', N'@c'), N'#OP#', N'NULL'), N'#APRES#', N'-1'), N'#STATUT#', N'N''EN_ATTENTE''');

EXECUTE #essai N'Ligne de porteur : quantité après négative', @sql;

-- Succession (EXF-177)
DECLARE @succession AS NVARCHAR (MAX) = N'
  INSERT marche.succession (numero, id_compte_titre, id_seance, date_deces, date_declaration, statut_partage)
  VALUES (N''ESSAI-SUC'', @c, @s, ''1900-01-01'', ''1900-01-03'', N''EN_ATTENTE'');
  SET @su = SCOPE_IDENTITY();';

DECLARE @ayants_droit AS NVARCHAR (MAX) = N' INSERT marche.succession_ayant_droit (id_succession, id_tiers, quote_part) VALUES (@su, @ti, 60), (@su, @ti2, #PART#);';

SET @sql = @l3 + @succession + REPLACE(@succession, N'ESSAI-SUC', N'ESSAI-SUC2');

EXECUTE #essai N'Succession : deux dossiers ouverts sur le même compte', @sql;

SET @sql = @l3 + REPLACE(@succession, N'N''EN_ATTENTE''', N'N''PARTAGE''');

EXECUTE #essai N'Succession : partage prononcé sans date de partage', @sql;

SET @sql = @l3 + REPLACE(@succession, N'''1900-01-01'', ''1900-01-03''', N'''1900-01-04'', ''1900-01-03''');

EXECUTE #essai N'Succession : décès postérieur à sa déclaration', @sql;

SET @sql = @l3 + @succession + REPLACE(@ayants_droit, N'#PART#', N'40');

EXECUTE #essai N'Succession : deux ayants droit, 60 % et 40 %', @sql, 0;

SET @sql = @l3 + @succession + REPLACE(@ayants_droit, N'#PART#', N'50');

EXECUTE #essai N'Succession : quotes-parts dont la somme dépasse 100 %', @sql;

SET @sql = @l3 + @succession + REPLACE(@ayants_droit, N'#PART#', N'30') + N' UPDATE marche.succession_ayant_droit SET quote_part = 45 WHERE id_succession = @su AND id_tiers = @ti2;';

EXECUTE #essai N'Succession : quote-part portée au-delà de 100 % par une modification', @sql;

-- Facturation (EXF-190, EXF-370, RGM-064, RGM-065, RGM-120)
DECLARE @campagne AS NVARCHAR (MAX) = N'
  INSERT compta.campagne_facturation (numero, type_facturation, id_seance, date_facturation, periode_debut, periode_fin, statut)
  VALUES (N''ESSAI-CAM'', N''DROIT_GARDE'', @s, ''1900-01-03'', ''1899-01-01'', ''1899-12-31'', N''EN_ATTENTE'');
  SET @ca = SCOPE_IDENTITY();';

DECLARE @facture AS NVARCHAR (MAX) = N'
  INSERT compta.facture (numero, type_piece, id_campagne_facturation, id_client, id_compte_titre, date_facture, montant_ht, montant_tva, montant_ttc, statut)
  VALUES (N''ESSAI-FAC'', N''FACTURE'', @ca, @cl, @c, ''1900-01-03'', 1000, 192.5, 1192.5, N''VALIDEE'');
  SET @f = SCOPE_IDENTITY();';

DECLARE @avoir AS NVARCHAR (MAX) = N'
  INSERT compta.facture (numero, type_piece, id_client, id_compte_titre, date_facture, montant_ht, montant_tva, montant_ttc, statut, id_facture_origine)
  VALUES (N''ESSAI-AVO'', N''AVOIR'', @cl, @c, ''1900-01-03'', 1000, 192.5, 1192.5, N''VALIDEE'', #ORIGINE#);';

DECLARE @droit AS NVARCHAR (MAX) = N'
  INSERT compta.droit_garde_journalier (id_seance, id_compte_titre, id_titre, quantite, valorisation, droit_garde, comval, tva, montant_total)
  VALUES (@s, @c, @t, 10, 100000, 0.273973, 0.136986, 0.079110, 0.490069);';

SET @sql = @l3 + REPLACE(@campagne, N'''1899-01-01'', ''1899-12-31''', N'''1899-12-31'', ''1899-01-01''');

EXECUTE #essai N'Campagne de facturation : période dont la fin précède le début', @sql;

SET @sql = @l3 + REPLACE(@campagne, N'N''DROIT_GARDE''', N'N''AUTRES_FRAIS''');

EXECUTE #essai N'Campagne de facturation : autres frais sans type de commission', @sql;

SET @sql = @l3 + @campagne + @facture + REPLACE(@avoir, N'#ORIGINE#', N'@f');

EXECUTE #essai N'Facture : une facture, puis l''avoir qui la corrige', @sql, 0;

SET @sql = @l3 + @campagne + @facture + REPLACE(@avoir, N'#ORIGINE#', N'NULL');

EXECUTE #essai N'Facture : un avoir sans facture d''origine', @sql;

SET @sql = @l3 + @campagne + REPLACE(@facture, N'1000, 192.5, 1192.5', N'1000, 192.5, 1200');

EXECUTE #essai N'Facture : montant TTC différent de HT + TVA', @sql;

SET @sql = @l3 + @campagne + @facture + REPLACE(@facture, N'ESSAI-FAC', N'ESSAI-FAC2');

EXECUTE #essai N'Facture : le même compte facturé deux fois par une campagne', @sql;

SET @sql = @l3 + @campagne + @facture + REPLACE(REPLACE(@facture, N'ESSAI-FAC', N'ESSAI-FAC2'), N'@cl, @c,', N'@cl, @c2,') + N' UPDATE compta.facture SET id_operation_reglement = @op WHERE numero = N''ESSAI-FAC'';';

EXECUTE #essai N'Facture : deux comptes facturés, une facture réglée par une opération', @sql, 0;

SET @sql = @sql + N' UPDATE compta.facture SET id_operation_reglement = @op WHERE numero = N''ESSAI-FAC2'';';

EXECUTE #essai N'Facture : deux factures réglées par la même opération', @sql;

SET @sql = @l3 + @campagne + @facture + N' INSERT compta.facture_ligne (id_facture, id_type_commission, montant_ht) VALUES (@f, @tc, 600), (@f, @tc, 400);';

EXECUTE #essai N'Facture : la même rubrique deux fois sur une facture', @sql;

SET @sql = @l3 + @campagne + @facture + @droit + N' UPDATE compta.droit_garde_journalier SET id_facture = @f WHERE id_seance = @s AND id_compte_titre = @c;
  IF NOT EXISTS (SELECT 1 FROM compta.droit_garde_journalier WHERE id_seance = @s AND id_compte_titre = @c AND facture = 1) THROW 51000, N''indicateur facturé faux'', 1;';

EXECUTE #essai N'Droits de garde : une ligne quotidienne reprise par une facture devient facturée', @sql, 0;

SET @sql = @l3 + @droit + @droit;

EXECUTE #essai N'Droits de garde : deux calculs pour la même séance, le même compte et le même titre', @sql;

SET @sql = @l3 + REPLACE(@droit, N'0.490069', N'0.5');

EXECUTE #essai N'Droits de garde : total différent de la somme des rubriques', @sql;

SET @sql = @l3 + N' INSERT compta.exoneration_facturation (type_cible, id_titre, date_debut, statut) VALUES (#CIBLE#, @t, ''1900-01-01'', N''VALIDEE'');';

DECLARE @exoneration AS NVARCHAR (MAX) = @sql;

SET @sql = REPLACE(@exoneration, N'#CIBLE#', N'N''TITRE''');

EXECUTE #essai N'Exonération : un titre exonéré', @sql, 0;

SET @sql = REPLACE(@exoneration, N'#CIBLE#', N'N''COMPTE''');

EXECUTE #essai N'Exonération : cible « compte » sans compte désigné', @sql;


GO
-- Lot 4 — résumé de séance, bibliothèque d'états, éditions archivées, envois par courriel ----------------------
-- @l4 complète le jeu : un résumé de deux lignes sur la séance close, un état, deux documents déposés.
DECLARE @sql AS NVARCHAR (MAX);

DECLARE @l4 AS NVARCHAR (MAX) = N'
  DECLARE @s BIGINT = (SELECT id FROM tenue.seance WHERE statut = N''OUVERTE''), @sc BIGINT = (SELECT id FROM tenue.seance WHERE date_seance = ''1900-01-02''),
          @u BIGINT = (SELECT id FROM securite.utilisateur WHERE login = N''essai.ddl''), @c BIGINT = (SELECT id FROM tenue.compte_titre WHERE numero = N''ESSAI-CT'');
  DECLARE @r BIGINT, @et BIGINT, @d BIGINT, @d2 BIGINT, @m BIGINT;
  INSERT tenue.seance_resume (id_seance, genere_par) VALUES (@sc, @u);
  SET @r = SCOPE_IDENTITY();
  INSERT tenue.seance_resume_ligne (id_seance_resume, rubrique, code_ligne, libelle, nombre, montant, nombre_clients)
  VALUES (@r, N''COURTAGE'', N''TRANSACTION'', N''Transactions'', 3, 1500000, 2), (@r, N''ORDRE'', N''ORDRE_EXECUTE'', N''Ordres exécutés'', 2, NULL, 2);
  INSERT reporting.etat (code, nom, envoyable, reglementaire) VALUES (N''ESSAI-ETAT'', N''Essai'', 1, 1);
  SET @et = SCOPE_IDENTITY();
  INSERT referentiel.document (type_entite, id_entite, nom_fichier, empreinte) VALUES (N''reporting.edition'', 0, N''essai-1.pdf'', N''EMPREINTE-ESSAI'');
  SET @d = SCOPE_IDENTITY();
  INSERT referentiel.document (type_entite, id_entite, nom_fichier, empreinte) VALUES (N''reporting.edition'', 0, N''essai-2.pdf'', N''EMPREINTE-ESSAI'');
  SET @d2 = SCOPE_IDENTITY();';

-- Résumé de séance (EXF-102, RGM-013).
DECLARE @valide AS NVARCHAR (MAX) = N' UPDATE tenue.seance_resume SET statut = N''VALIDE'', valide_par = @u, valide_le = SYSUTCDATETIME() WHERE id = @r;';

SET @sql = @l4 + @valide;

EXECUTE #essai N'Résumé de séance : généré, puis validé', @sql, 0;

SET @sql = @l4 + N' INSERT tenue.seance_resume (id_seance, genere_par) VALUES (@sc, @u);';

EXECUTE #essai N'Résumé de séance : deux résumés pour la même séance', @sql;

SET @sql = @l4 + N' UPDATE tenue.seance_resume SET statut = N''VALIDE'', valide_par = @u WHERE id = @r;';

EXECUTE #essai N'Résumé de séance : validé sans date de validation', @sql;

SET @sql = @l4 + N' UPDATE tenue.seance_resume SET valide_par = @u, valide_le = SYSUTCDATETIME() WHERE id = @r;';

EXECUTE #essai N'Résumé de séance : généré portant une validation', @sql;

SET @sql = @l4 + N' INSERT tenue.seance_resume_ligne (id_seance_resume, rubrique, code_ligne, libelle, nombre) VALUES (@r, N''COURTAGE'', N''TRANSACTION'', N''Transactions'', 1);';

EXECUTE #essai N'Résumé de séance : la même ligne deux fois', @sql;

SET @sql = @l4 + N' UPDATE tenue.seance_resume_ligne SET nombre = -1 WHERE id_seance_resume = @r AND code_ligne = N''TRANSACTION'';';

EXECUTE #essai N'Résumé de séance : nombre négatif', @sql;

SET @sql = @l4 + N' UPDATE tenue.seance_resume_ligne SET nombre = 4 WHERE id_seance_resume = @r AND code_ligne = N''TRANSACTION'';';

EXECUTE #essai N'Résumé de séance : régénération d''une ligne tant que le résumé n''est pas validé', @sql, 0;

SET @sql = @l4 + @valide + N' UPDATE tenue.seance_resume_ligne SET nombre = 4 WHERE id_seance_resume = @r AND code_ligne = N''TRANSACTION'';';

EXECUTE #essai N'Résumé de séance : modification d''une ligne d''un résumé validé (RGM-013)', @sql;

SET @sql = @l4 + @valide + N' INSERT tenue.seance_resume_ligne (id_seance_resume, rubrique, code_ligne, libelle, nombre) VALUES (@r, N''COMPTE'', N''COMPTE_OUVERT'', N''Compte ouvert'', 1);';

EXECUTE #essai N'Résumé de séance : ajout d''une ligne à un résumé validé', @sql;

SET @sql = @l4 + @valide + N' DELETE tenue.seance_resume_ligne WHERE id_seance_resume = @r AND code_ligne = N''TRANSACTION'';';

EXECUTE #essai N'Résumé de séance : suppression d''une ligne d''un résumé validé', @sql;

SET @sql = @l4 + @valide + N' UPDATE tenue.seance_resume SET statut = N''GENERE'', valide_par = NULL, valide_le = NULL WHERE id = @r;
  UPDATE tenue.seance_resume_ligne SET nombre = 4 WHERE id_seance_resume = @r AND code_ligne = N''TRANSACTION'';';

EXECUTE #essai N'Résumé de séance : annulation de la validation, puis régénération', @sql, 0;

-- Bibliothèque d'états (EXF-260).
SET @sql = @l4 + N' INSERT reporting.etat (code, nom) VALUES (N''ESSAI-ETAT'', N''Autre'');';

EXECUTE #essai N'État : deux états de même code', @sql;

SET @sql = @l4 + N' INSERT reporting.etat_parametre (id_etat, nom, type_valeur) VALUES (@et, N''Date'', N''DATE''), (@et, N''NumeroCompte'', N''TEXTE'');';

EXECUTE #essai N'État : deux paramètres', @sql, 0;

SET @sql = @l4 + N' INSERT reporting.etat_parametre (id_etat, nom, type_valeur) VALUES (@et, N''Date'', N''DATE''), (@et, N''Date'', N''DATE'');';

EXECUTE #essai N'État : le même paramètre deux fois', @sql;

SET @sql = @l4 + N' INSERT reporting.etat_parametre (id_etat, nom, type_valeur) VALUES (@et, N''Date'', N''HEURE'');';

EXECUTE #essai N'État : paramètre d''un type hors domaine', @sql;

-- Éditions archivées (CNF-004, EXD-036) : la réédition d'un état à une date passée s'ajoute à l'archive,
-- et son empreinte se compare à celle de la première édition.
DECLARE @edition AS NVARCHAR (MAX) = N'
  INSERT reporting.edition (id_etat, id_seance, date_arrete, parametres, empreinte, id_document, genere_par)
  VALUES (@et, @sc, ''1900-01-02'', N''{"date_arrete":"1900-01-02"}'', N''EMPREINTE-ESSAI'', @d, @u);';

SET @sql = @l4 + @edition + REPLACE(@edition, N'@d,', N'@d2,') + N'
  IF (SELECT COUNT(DISTINCT empreinte) FROM reporting.edition WHERE id_etat = @et AND date_arrete = ''1900-01-02'') <> 1 OR (SELECT COUNT(*) FROM reporting.edition WHERE id_etat = @et) <> 2
    THROW 51000, N''la réédition n''''est pas identique à la première édition'', 1;';

EXECUTE #essai N'Édition : état réglementaire réédité à une date passée, empreinte identique (CNF-004)', @sql, 0;

SET @sql = @l4 + @edition + N' UPDATE reporting.edition SET empreinte = N''AUTRE'' WHERE id_etat = @et;';

EXECUTE #essai N'Édition : modification d''une édition archivée (EXD-036)', @sql;

SET @sql = @l4 + @edition + N' DELETE reporting.edition WHERE id_etat = @et;';

EXECUTE #essai N'Édition : suppression d''une édition archivée', @sql;

SET @sql = @l4 + @edition + @edition;

EXECUTE #essai N'Édition : deux éditions pour le même fichier', @sql;

SET @sql = @l4 + REPLACE(@edition, N'N''{"date_arrete":"1900-01-02"}''', N'N''date_arrete=1900-01-02''');

EXECUTE #essai N'Édition : critères qui ne sont pas du JSON', @sql;

SET @sql = @l4 + REPLACE(@edition, N'@d, @u', N'@d, NULL');

EXECUTE #essai N'Édition : sans auteur', @sql;

-- Modèles de courriel et envois (EXF-270, EXD-017, RGM-076, RGM-077).
SET @sql = @l4 + N' INSERT reporting.mail_modele (code, libelle, id_etat, objet) VALUES (N''ESSAI-M1'', N''Essai'', @et, N''Objet''), (N''ESSAI-M2'', N''Essai'', @et, N''Objet'');';

EXECUTE #essai N'Modèle de courriel : deux modèles pour le même état', @sql;

SET @sql = @l4 + N' INSERT reporting.mail_modele (code, libelle, id_etat, objet) VALUES (N''ESSAI-M1'', N''Essai'', @et, N''Objet''), (N''ESSAI-M2'', N''Essai'', NULL, N''Objet''), (N''ESSAI-M3'', N''Essai'', NULL, N''Objet'');';

EXECUTE #essai N'Modèle de courriel : un modèle d''état et deux messages sans état joint', @sql, 0;

SET @sql = @l4 + N' INSERT reporting.mail_modele (code, libelle, id_etat) VALUES (N''ESSAI-M1'', N''Essai'', @et);';

EXECUTE #essai N'Modèle de courriel : ni objet ni message', @sql;

DECLARE @mail AS NVARCHAR (MAX) = N'
  INSERT reporting.mail (numero, id_seance, id_etat, objet, type_envoi, statut, expediteur) VALUES (N''ESSAI-MAIL'', @s, @et, N''Objet'', #TYPE#, #STATUT#, @u);
  SET @m = SCOPE_IDENTITY();';

DECLARE @envoi AS NVARCHAR (MAX) = REPLACE(REPLACE(@mail, N'#TYPE#', N'N''PRIVE'''), N'#STATUT#', N'N''EN_ATTENTE''');

SET @sql = @l4 + @envoi + N' INSERT reporting.mail_destinataire (id_mail, id_compte_titre, email) VALUES (@m, @c, N''essai@exemple.invalid'');
  UPDATE reporting.mail_destinataire SET statut = N''ECHEC'', tentatives = 1, erreur = N''boîte pleine'' WHERE id_mail = @m;
  UPDATE reporting.mail_destinataire SET statut = N''ENVOYE'', tentatives = 2, envoye_le = SYSUTCDATETIME(), erreur = NULL WHERE id_mail = @m;
  UPDATE reporting.mail SET statut = N''ENVOYE'' WHERE id = @m;';

EXECUTE #essai N'Envoi : un destinataire en échec, relancé, puis envoyé (RGM-077)', @sql, 0;

SET @sql = @l4 + REPLACE(REPLACE(@mail, N'#TYPE#', N'N''CIRCULAIRE'''), N'#STATUT#', N'N''EN_ATTENTE''');

EXECUTE #essai N'Envoi : type d''envoi hors domaine', @sql;

SET @sql = @l4 + REPLACE(REPLACE(@mail, N'#TYPE#', N'N''PUBLIC'''), N'#STATUT#', N'N''PERDU''');

EXECUTE #essai N'Envoi : statut hors domaine', @sql;

SET @sql = @l4 + @envoi + @envoi;

EXECUTE #essai N'Envoi : numéro déjà utilisé', @sql;

SET @sql = @l4 + @envoi + N' INSERT reporting.mail_destinataire (id_mail, id_compte_titre, email) VALUES (@m, @c, N''essai@exemple.invalid''), (@m, @c, N''essai2@exemple.invalid'');';

EXECUTE #essai N'Envoi : le même compte deux fois destinataire', @sql;

SET @sql = @l4 + @envoi + N' INSERT reporting.mail_destinataire (id_mail, email) VALUES (@m, N''essai@exemple.invalid''), (@m, N''essai2@exemple.invalid'');';

EXECUTE #essai N'Envoi : diffusion à deux destinataires sans compte', @sql, 0;

SET @sql = @l4 + @envoi + N' INSERT reporting.mail_destinataire (id_mail, id_compte_titre, email, statut) VALUES (@m, @c, N''essai@exemple.invalid'', N''ENVOYE'');';

EXECUTE #essai N'Envoi : destinataire envoyé sans date d''envoi', @sql;

SET @sql = @l4 + @envoi + N' INSERT reporting.mail_destinataire (id_mail, id_compte_titre, email, statut, envoye_le) VALUES (@m, @c, N''essai@exemple.invalid'', N''ECHEC'', SYSUTCDATETIME());';

EXECUTE #essai N'Envoi : destinataire en échec portant une date d''envoi', @sql;


GO
-- Lot 5 — comptabilité, conformité (LAB-FT), pricing ------------------------------------------------------------
-- @l5 complète le jeu : un compte général, un journal, une période ouverte, un type d'opération qui produit
-- une écriture, un tiers et son client, un pays, un document, une société émettrice.
DECLARE @sql AS NVARCHAR (MAX);

DECLARE @l5 AS NVARCHAR (MAX) = N'
  DECLARE @s BIGINT = (SELECT id FROM tenue.seance WHERE statut = N''OUVERTE''), @u BIGINT = (SELECT id FROM securite.utilisateur WHERE login = N''essai.ddl''),
          @c BIGINT = (SELECT id FROM tenue.compte_titre WHERE numero = N''ESSAI-CT''), @t BIGINT = (SELECT id FROM referentiel.titre WHERE code = N''ESSAI-T''),
          @op BIGINT = (SELECT id FROM tenue.operation WHERE numero = N''ESSAI-OP'');
  DECLARE @cg BIGINT, @j BIGINT, @p BIGINT, @e BIGINT, @x BIGINT, @ty BIGINT, @op2 BIGINT, @sch BIGINT, @ti BIGINT, @cl BIGINT, @pa BIGINT, @d BIGINT,
          @al BIGINT, @ls BIGINT, @en BIGINT, @fi BIGINT, @co BIGINT, @so BIGINT, @em BIGINT;
  INSERT compta.compte_general (numero, libelle) VALUES (N''ESSAI-CG'', N''Essai'');
  SET @cg = SCOPE_IDENTITY();
  INSERT compta.journal (code, libelle) VALUES (N''ESSAI-J'', N''Essai'');
  SET @j = SCOPE_IDENTITY();
  INSERT compta.periode_comptable (exercice, periode, date_debut, date_fin, statut) VALUES (1900, 1, ''1900-01-01'', ''1900-01-31'', N''OUVERTE'');
  SET @p = SCOPE_IDENTITY();
  INSERT referentiel.type_operation (code, libelle, famille, sens_especes, impact_titres, genere_ecriture, virement_bancaire, saisissable)
  VALUES (N''ESSAI-TY'', N''Essai'', N''ESSAI'', N''VARIABLE'', N''VARIABLE'', 1, 0, 1);
  SET @ty = SCOPE_IDENTITY();
  INSERT referentiel.tiers (code, type_tiers, nom_ou_raison_sociale) VALUES (N''ESSAI-TIERS'', N''PP'', N''Essai'');
  SET @ti = SCOPE_IDENTITY();
  INSERT referentiel.client (id_tiers, numero_client) VALUES (@ti, N''ESSAI-CL'');
  SET @cl = SCOPE_IDENTITY();
  INSERT referentiel.pays (code_alpha2, libelle) VALUES (N''Q9'', N''Essai'');
  SET @pa = SCOPE_IDENTITY();
  INSERT referentiel.document (type_entite, id_entite, nom_fichier) VALUES (N''conformite.alerte'', 0, N''essai.pdf'');
  SET @d = SCOPE_IDENTITY();
  INSERT referentiel.societe (code, raison_sociale) VALUES (N''ESSAI-SOC'', N''Essai'');
  SET @so = SCOPE_IDENTITY();
  INSERT referentiel.emetteur (id_societe) VALUES (@so);
  SET @em = SCOPE_IDENTITY();';

-- Comptabilité (EXF-250, RGM-075).
DECLARE @piece5 AS NVARCHAR (MAX) = N'
  INSERT compta.ecriture_entete (numero, id_operation, id_journal, id_periode_comptable, date_ecriture, statut) VALUES (N''ESSAI-E'', @op, @j, @p, #DATE#, #STATUT#);
  SET @e = SCOPE_IDENTITY();
  INSERT compta.ecriture_ligne (id_ecriture_entete, id_compte_general, debit, credit) VALUES (@e, @cg, 1000, 0), (@e, @cg, 0, #CREDIT#);';

DECLARE @piece_ok AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(@piece5, N'#DATE#', N'''1900-01-03'''), N'#STATUT#', N'N''VALIDEE'''), N'#CREDIT#', N'1000');

DECLARE @export AS NVARCHAR (MAX) = N'
  INSERT compta.export_ecriture (numero, date_debut, date_fin, statut, valide_par, valide_le) VALUES (N''ESSAI-X'', ''1900-01-01'', ''1900-01-31'', N''VALIDE'', @u, SYSUTCDATETIME());
  SET @x = SCOPE_IDENTITY();
  UPDATE compta.ecriture_entete SET statut = N''EXPORTEE'', id_export_ecriture = @x WHERE id = @e;';

SET @sql = @l5 + N' UPDATE compta.periode_comptable SET statut = N''CLOTUREE'' WHERE id = @p;' + @piece_ok;

EXECUTE #essai N'Écriture : pièce écrite dans une période clôturée', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(@piece5, N'#DATE#', N'''1900-02-01'''), N'#STATUT#', N'N''VALIDEE'''), N'#CREDIT#', N'1000');

EXECUTE #essai N'Écriture : pièce datée hors de sa période', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(@piece5, N'#DATE#', N'''1900-01-03'''), N'#STATUT#', N'N''BROUILLON'''), N'#CREDIT#', N'1000');

EXECUTE #essai N'Écriture : statut hors domaine', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(@piece5, N'#DATE#', N'''1900-01-03'''), N'#STATUT#', N'N''EXPORTEE'''), N'#CREDIT#', N'1000');

EXECUTE #essai N'Écriture : pièce exportée sans lot d''export', @sql;

SET @sql = @l5 + @piece_ok + N' UPDATE compta.periode_comptable SET statut = N''CLOTUREE'' WHERE id = @p;' + @export;

EXECUTE #essai N'Écriture : pièce validée, période clôturée, puis pièce exportée par un lot validé', @sql, 0;

SET @sql = @l5 + @piece_ok + @export + N' UPDATE compta.ecriture_ligne SET debit = 2000 WHERE id_ecriture_entete = @e AND debit > 0;';

EXECUTE #essai N'Écriture : modification d''une ligne d''une pièce exportée', @sql;

SET @sql = @l5 + @piece_ok + @export + N' INSERT compta.ecriture_ligne (id_ecriture_entete, id_compte_general, debit, credit) VALUES (@e, @cg, 10, 0);';

EXECUTE #essai N'Écriture : ajout d''une ligne à une pièce exportée', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(@piece5, N'#DATE#', N'''1900-01-03'''), N'#STATUT#', N'N''VALIDEE'''), N'#CREDIT#', N'500') + N'
  IF NOT EXISTS (SELECT 1 FROM compta.v_ecriture_equilibre WHERE id_ecriture_entete = @e AND lignes = 2 AND ecart = 500) THROW 51000, N''pièce déséquilibrée non signalée'', 1;';

EXECUTE #essai N'Écriture : une pièce déséquilibrée est signalée par la vue d''équilibre', @sql, 0;

SET @sql = @l5 + N' INSERT tenue.operation (numero, id_type_operation, id_seance, date_operation, statut, id_compte_titre, cle_idempotence)
  VALUES (N''ESSAI-OP2'', @ty, @s, ''1900-01-03'', N''VALIDEE'', @c, N''ESSAI-CLE2'');
  SET @op2 = SCOPE_IDENTITY();
  IF NOT EXISTS (SELECT 1 FROM compta.v_operation_sans_ecriture WHERE id_operation = @op2) THROW 51000, N''opération sans écriture non signalée'', 1;
  INSERT compta.ecriture_entete (numero, id_operation, id_journal, id_periode_comptable, date_ecriture, statut) VALUES (N''ESSAI-E2'', @op2, @j, @p, ''1900-01-03'', N''VALIDEE'');
  IF EXISTS (SELECT 1 FROM compta.v_operation_sans_ecriture WHERE id_operation = @op2) THROW 51000, N''opération encore signalée après son écriture'', 1;';

EXECUTE #essai N'Écriture : une opération validée sans écriture est signalée, puis ne l''est plus (RGM-075)', @sql, 0;

SET @sql = @l5 + N' IF NOT EXISTS (SELECT 1 FROM compta.v_type_operation_sans_schema WHERE id_type_operation = @ty) THROW 51000, N''type sans schéma non signalé'', 1;
  INSERT compta.schema_comptable (code, libelle, id_type_operation, id_journal, date_debut) VALUES (N''ESSAI-S'', N''Essai'', @ty, @j, ''1900-01-01'');
  SET @sch = SCOPE_IDENTITY();
  INSERT compta.schema_comptable_ligne (id_schema, ordre, id_compte_general, sens, composante) VALUES (@sch, 1, @cg, N''DEBIT'', N''PRINCIPAL'');
  IF NOT EXISTS (SELECT 1 FROM compta.v_type_operation_sans_schema WHERE id_type_operation = @ty) THROW 51000, N''schéma d''''une seule ligne non signalé'', 1;
  INSERT compta.schema_comptable_ligne (id_schema, ordre, id_compte_general, sens, composante) VALUES (@sch, 2, @cg, N''CREDIT'', N''PRINCIPAL'');
  IF EXISTS (SELECT 1 FROM compta.v_type_operation_sans_schema WHERE id_type_operation = @ty) THROW 51000, N''type encore signalé avec un schéma complet'', 1;';

EXECUTE #essai N'Schéma : un type sans schéma, ou avec un schéma d''une seule ligne, est signalé', @sql, 0;

-- Écriture manuelle (réponse de BEKO à Q-15) : brouillon saisi par un utilisateur, validé par un autre.
DECLARE @manuelle AS NVARCHAR (MAX) = N'
  DECLARE @u2 BIGINT;
  INSERT securite.utilisateur (login, nom) VALUES (N''essai.ddl2'', N''Essai 2'');
  SET @u2 = SCOPE_IDENTITY();
  INSERT compta.ecriture_entete (numero, origine, id_journal, id_periode_comptable, date_ecriture, libelle, statut, saisi_par)
  VALUES (N''ESSAI-M'', N''MANUELLE'', @j, @p, ''1900-01-03'', N''Essai'', N''BROUILLON'', @u);
  SET @e = SCOPE_IDENTITY();
  INSERT compta.ecriture_ligne (id_ecriture_entete, id_compte_general, debit, credit) VALUES (@e, @cg, 1000, 0), (@e, @cg, 0, #CREDIT#);';

DECLARE @manuelle_ok AS NVARCHAR (MAX) = REPLACE(@manuelle, N'#CREDIT#', N'1000');

DECLARE @valider AS NVARCHAR (MAX) = N' UPDATE compta.ecriture_entete SET statut = N''VALIDEE'', valide_par = @u2, valide_le = SYSUTCDATETIME() WHERE id = @e;';

SET @sql = @l5 + @manuelle_ok + @valider;

EXECUTE #essai N'Écriture manuelle : brouillon équilibré, validé par un second utilisateur', @sql, 0;

SET @sql = @l5 + @manuelle_ok + N' UPDATE compta.ecriture_ligne SET debit = 2000, credit = 0 WHERE id_ecriture_entete = @e AND debit > 0;
  DELETE compta.ecriture_ligne WHERE id_ecriture_entete = @e; DELETE compta.ecriture_entete WHERE id = @e;';

EXECUTE #essai N'Écriture manuelle : un brouillon se modifie et se supprime', @sql, 0;

SET @sql = @l5 + @manuelle_ok + N' UPDATE compta.ecriture_entete SET statut = N''VALIDEE'', valide_par = @u, valide_le = SYSUTCDATETIME() WHERE id = @e;';

EXECUTE #essai N'Écriture manuelle : validée par celui qui l''a saisie', @sql;

SET @sql = @l5 + @manuelle_ok + N' UPDATE compta.ecriture_entete SET statut = N''VALIDEE'' WHERE id = @e;';

EXECUTE #essai N'Écriture manuelle : validée sans valideur', @sql;

SET @sql = @l5 + REPLACE(@manuelle, N'#CREDIT#', N'500') + @valider;

EXECUTE #essai N'Écriture manuelle : validation d''une pièce déséquilibrée', @sql;

SET @sql = @l5 + N' DECLARE @u2 BIGINT;
  INSERT securite.utilisateur (login, nom) VALUES (N''essai.ddl2'', N''Essai 2'');
  SET @u2 = SCOPE_IDENTITY();
  INSERT compta.ecriture_entete (numero, origine, id_journal, id_periode_comptable, date_ecriture, libelle, statut, saisi_par, valide_par, valide_le)
  VALUES (N''ESSAI-M'', N''MANUELLE'', @j, @p, ''1900-01-03'', N''Essai'', N''VALIDEE'', @u, @u2, SYSUTCDATETIME());';

EXECUTE #essai N'Écriture manuelle : créée validée, sans passer par le brouillon', @sql;

SET @sql = @l5 + @manuelle_ok + @valider + N' UPDATE compta.ecriture_ligne SET debit = 2000 WHERE id_ecriture_entete = @e AND debit > 0;';

EXECUTE #essai N'Écriture manuelle : modification d''une ligne après validation', @sql;

SET @sql = @l5 + @manuelle_ok + @valider + N' UPDATE compta.ecriture_entete SET statut = N''BROUILLON'', valide_par = NULL, valide_le = NULL WHERE id = @e;';

EXECUTE #essai N'Écriture manuelle : retour en brouillon d''une pièce validée', @sql;

SET @sql = @l5 + N' INSERT compta.ecriture_entete (numero, origine, id_journal, id_periode_comptable, date_ecriture, libelle, statut)
  VALUES (N''ESSAI-M'', N''MANUELLE'', @j, @p, ''1900-01-03'', N''Essai'', N''BROUILLON'');';

EXECUTE #essai N'Écriture manuelle : sans utilisateur de saisie', @sql;

SET @sql = @l5 + N' INSERT compta.ecriture_entete (numero, origine, id_journal, id_periode_comptable, date_ecriture, statut, saisi_par)
  VALUES (N''ESSAI-M'', N''MANUELLE'', @j, @p, ''1900-01-03'', N''BROUILLON'', @u);';

EXECUTE #essai N'Écriture manuelle : sans libellé', @sql;

SET @sql = @l5 + N' INSERT compta.ecriture_entete (numero, origine, id_operation, id_journal, id_periode_comptable, date_ecriture, libelle, statut, saisi_par)
  VALUES (N''ESSAI-M'', N''MANUELLE'', @op, @j, @p, ''1900-01-03'', N''Essai'', N''BROUILLON'', @u);';

EXECUTE #essai N'Écriture manuelle : rattachée à une opération', @sql;

SET @sql = @l5 + N' INSERT compta.ecriture_entete (numero, id_journal, id_periode_comptable, date_ecriture, statut) VALUES (N''ESSAI-E'', @j, @p, ''1900-01-03'', N''VALIDEE'');';

EXECUTE #essai N'Écriture : pièce d''opération sans opération', @sql;

SET @sql = @l5 + @manuelle_ok + N' UPDATE compta.periode_comptable SET statut = N''CLOTUREE'' WHERE id = @p;
  INSERT compta.ecriture_entete (numero, origine, id_journal, id_periode_comptable, date_ecriture, libelle, statut, saisi_par)
  VALUES (N''ESSAI-M2'', N''MANUELLE'', @j, @p, ''1900-01-03'', N''Essai'', N''BROUILLON'', @u);';

EXECUTE #essai N'Écriture manuelle : brouillon saisi dans une période clôturée', @sql;

SET @sql = @l5 + @manuelle_ok + @valider + N'
  INSERT compta.ecriture_entete (numero, origine, id_journal, id_periode_comptable, date_ecriture, libelle, statut, saisi_par, id_ecriture_contrepassee)
  VALUES (N''ESSAI-M2'', N''MANUELLE'', @j, @p, ''1900-01-04'', N''Contre-passation'', N''BROUILLON'', @u, @e);
  DECLARE @e2 BIGINT = SCOPE_IDENTITY();
  INSERT compta.ecriture_ligne (id_ecriture_entete, id_compte_general, debit, credit) VALUES (@e2, @cg, 0, 1000), (@e2, @cg, 1000, 0);
  UPDATE compta.ecriture_entete SET statut = N''VALIDEE'', valide_par = @u2, valide_le = SYSUTCDATETIME() WHERE id = @e2;';

EXECUTE #essai N'Écriture manuelle : une pièce validée se corrige par une pièce de contre-passation', @sql, 0;

-- Barème de frais (RGM-080).
DECLARE @bareme AS NVARCHAR (MAX) = N'
  DECLARE @tc BIGINT;
  INSERT referentiel.type_commission (code, libelle, mode_calcul) VALUES (N''ESSAI-TC'', N''Essai'', N''TAUX'');
  SET @tc = SCOPE_IDENTITY();';

SET @sql = @bareme + N' INSERT referentiel.bareme_frais (niveau, id_type_commission, montant_min, montant_max, taux, periodicite, date_debut)
  VALUES (N''STANDARD'', @tc, 0, 1000, 0.2, N''A_L_EXECUTION'', ''1900-01-01''), (N''STANDARD'', @tc, 1000, NULL, 0.1, N''ANNUELLE'', ''1900-01-01'');';

EXECUTE #essai N'Barème : deux tranches, la dernière sans plafond', @sql, 0;

SET @sql = @bareme + N' INSERT referentiel.bareme_frais (niveau, id_type_commission, taux, periodicite, date_debut) VALUES (N''STANDARD'', @tc, 0.2, N''ANN'', ''1900-01-01'');';

EXECUTE #essai N'Barème : périodicité hors domaine', @sql;

SET @sql = @bareme + N' INSERT referentiel.bareme_frais (niveau, id_type_commission, montant_min, montant_max, taux, date_debut) VALUES (N''STANDARD'', @tc, 1000, 1000, 0.2, ''1900-01-01'');';

EXECUTE #essai N'Barème : tranche dont le plafond ne dépasse pas le plancher', @sql;

SET @sql = @bareme + N' INSERT referentiel.bareme_frais (niveau, id_type_commission, taux, date_debut) VALUES (N''GROUPE'', @tc, 0, ''1900-01-01'');';

EXECUTE #essai N'Barème : ligne de groupe sans groupe', @sql;

-- Questionnaire de profil et virement interne (Q-32, propositions retenues le 23 novembre 2026).
SET @sql = N'INSERT tenue.compte_profil_investissement (id_compte_titre, date_evaluation, peut_epargner, activite_notions_financieres, montant_epargne)
  VALUES ((SELECT id FROM tenue.compte_titre WHERE numero = N''ESSAI-CT''), ''1900-01-03'', 1, 0, 0);';

EXECUTE #essai N'Profil d''investissement : réponses Oui / Non et montant épargné nul', @sql, 0;

SET @sql = N'INSERT tenue.compte_profil_investissement (id_compte_titre, date_evaluation, montant_epargne)
  VALUES ((SELECT id FROM tenue.compte_titre WHERE numero = N''ESSAI-CT''), ''1900-01-03'', -1);';

EXECUTE #essai N'Profil d''investissement : montant épargné négatif', @sql;

DECLARE @virement AS NVARCHAR (MAX) = N'INSERT tenue.virement_interne (id_operation, numero, id_compte_especes_emetteur, montant_total, statut, valide_par, valide_le)
  VALUES ((SELECT id FROM tenue.operation WHERE numero = N''ESSAI-OP''), N''ESSAI-V'', (SELECT id FROM tenue.compte_especes WHERE numero = N''ESSAI-CE''), 1000, N''VALIDEE'', ';

SET @sql = @virement + N'(SELECT id FROM securite.utilisateur WHERE login = N''essai.ddl''), SYSUTCDATETIME());';

EXECUTE #essai N'Virement interne : validé, avec son valideur et la date de validation', @sql, 0;

SET @sql = @virement + N'(SELECT id FROM securite.utilisateur WHERE login = N''essai.ddl''), NULL);';

EXECUTE #essai N'Virement interne : valideur sans date de validation', @sql;

SET @sql = @virement + N'NULL, SYSUTCDATETIME());';

EXECUTE #essai N'Virement interne : date de validation sans valideur', @sql;

SET @sql = @l5 + N' UPDATE compta.periode_comptable SET statut = N''VERROUILLEE'' WHERE id = @p;';

EXECUTE #essai N'Période comptable : statut hors domaine', @sql;

SET @sql = @l5 + N' INSERT compta.export_ecriture (numero, date_debut, date_fin, statut) VALUES (N''ESSAI-X'', ''1900-01-01'', ''1900-01-31'', N''VALIDE'');';

EXECUTE #essai N'Export d''écritures : validé sans valideur', @sql;

SET @sql = @l5 + N' INSERT compta.export_ecriture (numero, date_debut, date_fin) VALUES (N''ESSAI-X'', ''1900-01-31'', ''1900-01-01'');';

EXECUTE #essai N'Export d''écritures : fin de période avant le début', @sql;

SET @sql = @l5 + N' INSERT compta.affectation_comptable (axe, valeur_axe, id_compte_general, date_debut) VALUES (N''DEVISE'', N''XAF'', @cg, ''1900-01-01'');';

EXECUTE #essai N'Affectation comptable : axe hors domaine', @sql;

SET @sql = @l5 + N' INSERT compta.affectation_comptable (axe, valeur_axe, resident, composante, id_compte_general, date_debut) VALUES (N''TYPE_PERSONNE'', N''PP'', 1, N''PRINCIPAL'', @cg, ''1900-01-01''), (N''TYPE_PERSONNE'', N''PP'', 0, N''PRINCIPAL'', @cg, ''1900-01-01''), (N''TYPE_PERSONNE'', N''PP'', 1, N''COMMISSION'', @cg, ''1900-01-01'');';

EXECUTE #essai N'Affectation comptable : un compte pour les résidents, un autre pour les non-résidents, un par composante', @sql, 0;

SET @sql = @l5 + N' INSERT compta.affectation_comptable (axe, valeur_axe, id_compte_general, date_debut) VALUES (N''TYPE_TITRE'', N''ACT'', @cg, ''1900-01-01'');';

EXECUTE #essai N'Affectation comptable : axe autre que BANQUE sans composante', @sql;

SET @sql = @l5 + N' INSERT compta.affectation_comptable (axe, valeur_axe, composante, id_compte_general, date_debut) VALUES (N''BANQUE'', N''BGFI'', N''PRINCIPAL'', @cg, ''1900-01-01'');';

EXECUTE #essai N'Affectation comptable : banque avec une composante', @sql;

SET @sql = @l5 + N' INSERT compta.affectation_comptable (axe, valeur_axe, resident, composante, id_compte_general, date_debut) VALUES (N''TYPE_PERSONNE'', N''PP'', 1, N''PRINCIPAL'', @cg, ''1900-01-01''), (N''TYPE_PERSONNE'', N''PP'', 1, N''PRINCIPAL'', @cg, ''1900-01-01'');';

EXECUTE #essai N'Affectation comptable : deux comptes pour le même axe, la même valeur et la même date', @sql;

-- Conformité : alertes et leur dossier (EXF-242).
DECLARE @alerte AS NVARCHAR (MAX) = N'
  INSERT conformite.alerte (id_client, type_alerte, libelle, type_entite, id_entite, id_seance) VALUES (@cl, N''OPERATION_OCCASIONNELLE'', N''Essai'', N''OPERATION'', @op, @s);
  SET @al = SCOPE_IDENTITY();';

DECLARE @dossier AS NVARCHAR (MAX) = N'
  UPDATE conformite.alerte SET statut = N''AFFECTEE'', affecte_a = @u, affecte_le = SYSUTCDATETIME() WHERE id = @al;
  INSERT conformite.alerte_traitement (id_alerte, action, utilisateur) VALUES (@al, N''AFFECTATION'', @u);
  UPDATE conformite.alerte SET statut = N''EN_ANALYSE'' WHERE id = @al;
  INSERT conformite.alerte_traitement (id_alerte, action, commentaire, utilisateur) VALUES (@al, N''ANALYSE'', N''Essai'', @u);
  INSERT conformite.alerte_traitement (id_alerte, action, id_document, utilisateur) VALUES (@al, N''PIECE'', @d, @u);';

SET @sql = @l5 + @alerte + @dossier + N' INSERT conformite.alerte_traitement (id_alerte, action, decision, utilisateur) VALUES (@al, N''DECISION'', N''CLASSEMENT'', @u);
  UPDATE conformite.alerte SET statut = N''CLASSEE'', cloturee_le = SYSUTCDATETIME() WHERE id = @al;';

EXECUTE #essai N'Alerte : nouvelle, affectée, analysée avec une pièce, puis classée', @sql, 0;

SET @sql = @l5 + @alerte + N' UPDATE conformite.alerte SET statut = N''AFFECTEE'' WHERE id = @al;';

EXECUTE #essai N'Alerte : affectée sans destinataire', @sql;

SET @sql = @l5 + @alerte + N' UPDATE conformite.alerte SET statut = N''CLASSEE'', affecte_a = @u WHERE id = @al;';

EXECUTE #essai N'Alerte : classée sans date de clôture', @sql;

SET @sql = @l5 + @alerte + N' UPDATE conformite.alerte SET statut = N''IGNOREE'' WHERE id = @al;';

EXECUTE #essai N'Alerte : statut hors domaine', @sql;

SET @sql = @l5 + N' INSERT conformite.alerte (id_client, type_alerte, id_entite) VALUES (@cl, N''OPERATION_OCCASIONNELLE'', @op);';

EXECUTE #essai N'Alerte : objet désigné sans dire de quelle nature il est', @sql;

SET @sql = @l5 + N' INSERT conformite.alerte (id_client, type_alerte, type_entite, description) VALUES (@cl, N''OPERATION_OCCASIONNELLE'', N''OPERATION'', N''Objet annulé, non repris.'');';

EXECUTE #essai N'Alerte : alerte gardée sans objet, sa nature étant connue', @sql, 0;

SET @sql = @l5 + @alerte + @dossier + N' UPDATE conformite.alerte_traitement SET commentaire = N''Réécrit'' WHERE id_alerte = @al AND action = N''ANALYSE'';';

EXECUTE #essai N'Dossier d''alerte : modification d''une analyse', @sql;

SET @sql = @l5 + @alerte + @dossier + N' DELETE conformite.alerte_traitement WHERE id_alerte = @al AND action = N''PIECE'';';

EXECUTE #essai N'Dossier d''alerte : suppression d''une pièce', @sql;

SET @sql = @l5 + @alerte + N' INSERT conformite.alerte_traitement (id_alerte, action, utilisateur) VALUES (@al, N''DECISION'', @u);';

EXECUTE #essai N'Dossier d''alerte : décision sans dire laquelle', @sql;

SET @sql = @l5 + @alerte + N' INSERT conformite.alerte_traitement (id_alerte, action, utilisateur) VALUES (@al, N''PIECE'', @u);';

EXECUTE #essai N'Dossier d''alerte : pièce sans document', @sql;

SET @sql = @l5 + @alerte + N' INSERT conformite.declaration_soupcon (id_alerte, id_client, reference, autorite, statut) VALUES (@al, @cl, N''ESSAI-DS'', N''ANIF'', N''TRANSMISE'');';

EXECUTE #essai N'Déclaration de soupçon : transmise sans date ni déclarant', @sql;

-- Conformité : listes, filtrage, risque, surveillance, interdictions, initiés (EXF-240).
DECLARE @liste AS NVARCHAR (MAX) = N'
  INSERT conformite.liste_sanction (code, libelle, type_liste, date_version) VALUES (N''ESSAI-L'', N''Essai'', N''SANCTION'', ''1900-01-01'');
  SET @ls = SCOPE_IDENTITY();
  INSERT conformite.liste_sanction_entree (id_liste_sanction, type_personne, nom_ou_raison_sociale, id_pays) VALUES (@ls, N''PP'', N''Essai'', @pa);
  SET @en = SCOPE_IDENTITY();
  INSERT conformite.filtrage (id_tiers, declencheur, resultat) VALUES (@ti, N''ENTREE_RELATION'', N''CORRESPONDANCE'');
  SET @fi = SCOPE_IDENTITY();';

SET @sql = @l5 + @liste + N' INSERT conformite.filtrage_resultat (id_filtrage, id_liste_sanction_entree, score) VALUES (@fi, @en, 87.5);
  UPDATE conformite.filtrage_resultat SET decision = N''ECARTEE'', decide_par = @u, decide_le = SYSUTCDATETIME(), commentaire = N''Homonyme'' WHERE id_filtrage = @fi;';

EXECUTE #essai N'Filtrage : une correspondance trouvée, puis écartée comme homonyme', @sql, 0;

SET @sql = @l5 + @liste + N' INSERT conformite.filtrage_resultat (id_filtrage, id_liste_sanction_entree, decision) VALUES (@fi, @en, N''CONFIRMEE'');';

EXECUTE #essai N'Filtrage : correspondance confirmée sans auteur', @sql;

SET @sql = @l5 + @liste + N' INSERT conformite.filtrage_resultat (id_filtrage, id_liste_sanction_entree) VALUES (@fi, @en), (@fi, @en);';

EXECUTE #essai N'Filtrage : la même personne inscrite deux fois pour un filtrage', @sql;

SET @sql = @l5 + @liste + N' INSERT conformite.liste_sanction (code, libelle, type_liste, date_version) VALUES (N''ESSAI-L'', N''Essai'', N''SANCTION'', ''1900-01-01'');';

EXECUTE #essai N'Liste de sanctions : la même version reçue deux fois', @sql;

SET @sql = @l5 + @liste + N' INSERT conformite.liste_sanction (code, libelle, type_liste, date_version) VALUES (N''ESSAI-L'', N''Essai'', N''SANCTION'', ''1900-02-01'');';

EXECUTE #essai N'Liste de sanctions : une nouvelle version de la même liste', @sql, 0;

SET @sql = @l5 + N' INSERT conformite.element_risque (type_element, valeur, date_debut) VALUES (N''PAYS'', N''Q9'', ''1900-01-01'');';

EXECUTE #essai N'Élément de risque : pays désigné sans sa fiche', @sql;

SET @sql = @l5 + N' INSERT conformite.element_risque (type_element, id_pays, date_debut) VALUES (N''FONCTION'', @pa, ''1900-01-01'');';

EXECUTE #essai N'Élément de risque : fonction désignée par un pays', @sql;

SET @sql = @l5 + N' INSERT conformite.element_risque (type_element, id_pays, cause, date_debut) VALUES (N''PAYS'', @pa, N''Essai'', ''1900-01-01''), (N''PAYS'', @pa, N''Essai'', ''1900-01-01'');';

EXECUTE #essai N'Élément de risque : le même pays deux fois à la même date', @sql;

SET @sql = @l5 + N' INSERT conformite.element_risque (type_element, id_pays, date_debut) VALUES (N''PAYS'', @pa, ''1900-01-01'');
  INSERT conformite.element_risque (type_element, valeur, date_debut) VALUES (N''FONCTION'', N''ESSAI'', ''1900-01-01''), (N''SECTEUR_ACTIVITE'', N''ESSAI'', ''1900-01-01'');';

EXECUTE #essai N'Élément de risque : un pays, une fonction et un secteur à risque', @sql, 0;

SET @sql = @l5 + N' INSERT conformite.client_surveillance (id_client, date_debut) VALUES (@cl, ''1900-01-01''), (@cl, ''1900-01-02'');';

EXECUTE #essai N'Surveillance : deux surveillances en cours pour un client', @sql;

SET @sql = @l5 + N' INSERT conformite.client_surveillance (id_client, date_debut, date_fin) VALUES (@cl, ''1900-01-01'', ''1900-01-02'');
  INSERT conformite.client_surveillance (id_client, date_debut) VALUES (@cl, ''1900-01-03'');';

EXECUTE #essai N'Surveillance : une surveillance levée, puis une nouvelle', @sql, 0;

SET @sql = @l5 + N' INSERT conformite.interdiction_operation (id_client, id_type_operation, date_debut, date_fin) VALUES (@cl, @ty, ''1900-01-03'', ''1900-01-02'');';

EXECUTE #essai N'Interdiction d''opérer : fin avant le début', @sql;

SET @sql = @l5 + N' INSERT conformite.interdiction_operation (id_client, id_type_operation, date_debut) VALUES (@cl, @ty, ''1900-01-01''), (@cl, @ty, ''1900-01-01'');';

EXECUTE #essai N'Interdiction d''opérer : le même type interdit deux fois à la même date', @sql;

SET @sql = @l5 + N' INSERT conformite.interdiction_operation (id_client, id_type_operation, date_debut) VALUES (@cl, @ty, ''1900-01-01''), (@cl, NULL, ''1900-01-01'');';

EXECUTE #essai N'Interdiction d''opérer : un type interdit, et toutes les opérations interdites', @sql, 0;

SET @sql = @l5 + N' INSERT conformite.evaluation_risque (id_client, date_evaluation, niveau_risque) VALUES (@cl, ''1900-01-03'', N''CRITIQUE'');';

EXECUTE #essai N'Évaluation du risque : niveau hors domaine', @sql;

SET @sql = @l5 + N' INSERT conformite.evaluation_risque (id_client, date_evaluation, niveau_risque) VALUES (@cl, ''1900-01-03'', N''FAIBLE''), (@cl, ''1900-01-03'', N''ELEVE'');';

EXECUTE #essai N'Évaluation du risque : deux évaluations d''un client le même jour', @sql;

SET @sql = @l5 + N' INSERT conformite.initie (id_tiers, id_titre, fonction, date_debut) VALUES (@ti, @t, N''Administrateur'', ''1900-01-01''), (@ti, @t, N''Administrateur'', ''1900-01-01'');';

EXECUTE #essai N'Initié : la même personne inscrite deux fois pour un titre à la même date', @sql;

SET @sql = @l5 + N' INSERT conformite.scenario_alerte (code, libelle, type_scenario, montant_seuil, date_debut) VALUES (N''ESSAI-SC'', N''Essai'', N''MONTANT_INHABITUEL'', -1, ''1900-01-01'');';

EXECUTE #essai N'Scénario d''alerte : seuil négatif', @sql;

-- Pricing (EXF-213, RGM-073, RGM-123 à RGM-128).
DECLARE @courbe AS NVARCHAR (MAX) = N'
  INSERT valorisation.courbe (date_courbe, type_courbe, methode, beta0, beta1, beta2, tau, beta3, tau2, statut, valide_par, valide_le)
  VALUES (''1900-01-03'', N''SOUVERAIN'', #METHODE#, 0.065, -0.02, 0.01, #TAU#, #BETA3#, #TAU2#, #STATUT#, #PAR#, #LE#);
  SET @co = SCOPE_IDENTITY();';

DECLARE @ns AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(REPLACE(@courbe, N'#METHODE#', N'N''NELSON_SIEGEL'''), N'#TAU#', N'2.5'), N'#BETA3#', N'NULL'), N'#TAU2#', N'NULL');

DECLARE @ns_calculee AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(@ns, N'#STATUT#', N'N''CALCULEE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

DECLARE @ns_validee AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(@ns, N'#STATUT#', N'N''VALIDEE'''), N'#PAR#', N'@u'), N'#LE#', N'SYSUTCDATETIME()');

SET @sql = @l5 + @ns_calculee + @ns_calculee + N' UPDATE valorisation.courbe SET statut = N''VALIDEE'', valide_par = @u, valide_le = SYSUTCDATETIME() WHERE id = @co;';

EXECUTE #essai N'Courbe : deux estimations le même jour, la seconde validée', @sql, 0;

SET @sql = @l5 + @ns_validee + @ns_validee;

EXECUTE #essai N'Courbe : deux courbes validées pour la même date et le même type', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(@ns, N'#STATUT#', N'N''VALIDEE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Courbe : validée sans valideur', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@courbe, N'#METHODE#', N'N''SVENSSON'''), N'#TAU#', N'2.5'), N'#BETA3#', N'NULL'), N'#TAU2#', N'NULL'), N'#STATUT#', N'N''CALCULEE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Courbe : Svensson sans ses deux paramètres supplémentaires', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@courbe, N'#METHODE#', N'N''SVENSSON'''), N'#TAU#', N'2.5'), N'#BETA3#', N'0.005'), N'#TAU2#', N'7'), N'#STATUT#', N'N''CALCULEE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Courbe : Svensson avec ses six paramètres', @sql, 0;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@courbe, N'#METHODE#', N'N''NELSON_SIEGEL'''), N'#TAU#', N'2.5'), N'#BETA3#', N'0.005'), N'#TAU2#', N'7'), N'#STATUT#', N'N''CALCULEE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Courbe : Nelson-Siegel portant des paramètres de Svensson', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@courbe, N'#METHODE#', N'N''NELSON_SIEGEL'''), N'#TAU#', N'0'), N'#BETA3#', N'NULL'), N'#TAU2#', N'NULL'), N'#STATUT#', N'N''CALCULEE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Courbe : paramètre d''échelle nul', @sql;

SET @sql = @l5 + @ns_calculee + N' INSERT valorisation.courbe_point (id_courbe, maturite, taux, id_titre, poids) VALUES (@co, 3.25, 0.0612, @t, 1);
  INSERT valorisation.courbe_point (id_courbe, maturite, taux) VALUES (@co, 1, 0.052), (@co, 3.25, 0.0608), (@co, 10, 0.064);';

EXECUTE #essai N'Courbe : un rendement observé et trois points du modèle, dont un à la même maturité', @sql, 0;

SET @sql = @l5 + @ns_calculee + N' INSERT valorisation.courbe_point (id_courbe, maturite, taux) VALUES (@co, 5, 0.06), (@co, 5, 0.061);';

EXECUTE #essai N'Courbe : deux points du modèle à la même maturité', @sql;

SET @sql = @l5 + @ns_calculee + N' INSERT valorisation.courbe_point (id_courbe, maturite, taux, id_titre) VALUES (@co, 3, 0.06, @t), (@co, 3.1, 0.061, @t);';

EXECUTE #essai N'Courbe : le même titre observé deux fois', @sql;

SET @sql = @l5 + @ns_calculee + N' INSERT valorisation.courbe_point (id_courbe, maturite, taux) VALUES (@co, 0, 0.05);';

EXECUTE #essai N'Courbe : point à maturité nulle', @sql;

DECLARE @prix AS NVARCHAR (MAX) = N'
  INSERT valorisation.prix_theorique (id_titre, id_seance, id_courbe, source_prix, prix, prix_pied_coupon, coupon_couru, taux_actuariel, duration, sensibilite, convexite, saisi_par, statut, valide_par, valide_le)
  VALUES (@t, @s, #COURBE#, #SOURCE#, #PRIX#, 9850.25, 137.5, 0.0612345678, 3.412, 3.215, 14.87, #SAISI#, #STATUT#, #PAR#, #LE#);';

DECLARE @prix_modele AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(REPLACE(@prix, N'#COURBE#', N'@co'), N'#SOURCE#', N'N''MODELE'''), N'#PRIX#', N'9987.75'), N'#SAISI#', N'NULL');

DECLARE @prix_valide AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(@prix_modele, N'#STATUT#', N'N''VALIDE'''), N'#PAR#', N'@u'), N'#LE#', N'SYSUTCDATETIME()');

DECLARE @prix_calcule AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(@prix_modele, N'#STATUT#', N'N''CALCULE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

SET @sql = @l5 + @ns_calculee + @prix_calcule + @prix_valide + N'
  IF (SELECT COUNT(*) FROM valorisation.prix_theorique WHERE id_titre = @t AND id_seance = @s AND prix = prix_pied_coupon + coupon_couru) <> 2 THROW 51000, N''prix plein différent du pied de coupon plus le coupon couru'', 1;';

EXECUTE #essai N'Prix théorique : un calcul, puis un prix validé ; prix plein = pied de coupon + coupon couru (RGM-123)', @sql, 0;

SET @sql = @l5 + @ns_calculee + @prix_valide + @prix_valide;

EXECUTE #essai N'Prix théorique : deux prix validés pour un titre à la même séance (RGM-073)', @sql;

SET @sql = @l5 + @ns_calculee + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@prix, N'#COURBE#', N'@co'), N'#SOURCE#', N'N''MODELE'''), N'#PRIX#', N'9990'), N'#SAISI#', N'NULL'), N'#STATUT#', N'N''CALCULE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Prix théorique : prix plein différent du pied de coupon plus le coupon couru', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@prix, N'#COURBE#', N'NULL'), N'#SOURCE#', N'N''MODELE'''), N'#PRIX#', N'9987.75'), N'#SAISI#', N'NULL'), N'#STATUT#', N'N''CALCULE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Prix théorique : prix de modèle sans courbe', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@prix, N'#COURBE#', N'NULL'), N'#SOURCE#', N'N''MANUEL'''), N'#PRIX#', N'9987.75'), N'#SAISI#', N'NULL'), N'#STATUT#', N'N''CALCULE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Prix théorique : prix saisi à la main sans auteur', @sql;

SET @sql = @l5 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@prix, N'#COURBE#', N'NULL'), N'#SOURCE#', N'N''MANUEL'''), N'#PRIX#', N'9987.75'), N'#SAISI#', N'@u'), N'#STATUT#', N'N''VALIDE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Prix théorique : prix saisi à la main, validé sans valideur', @sql;

SET @sql = @l5 + N' INSERT valorisation.spread_emetteur (id_emetteur, date_debut, spread) VALUES (@em, ''1900-01-01'', 0.0125), (@em, ''1900-01-01'', 0.015);';

EXECUTE #essai N'Spread émetteur : deux écarts pour un émetteur à la même date', @sql;

SET @sql = @l5 + N' INSERT valorisation.spread_emetteur (id_emetteur, date_debut, date_fin, spread) VALUES (@em, ''1900-01-01'', ''1900-01-31'', 0.0125), (@em, ''1900-02-01'', NULL, 0.015);';

EXECUTE #essai N'Spread émetteur : un écart, puis sa révision', @sql, 0;


GO
-- Lot 6 — relevés externes et rapprochement, dépôts à terme, messages sortants, extranet, OPCVM et mandats -------
-- @l6 complète le jeu : une seconde opération, une société (dépositaire ou banque), un tiers et son client, un
-- document, un profil extranet et un profil du back office, la fiche d'un dépôt à terme, la fiche d'un fonds,
-- un second compte titres, un type d'alerte.
DECLARE @sql AS NVARCHAR (MAX);

DECLARE @l6 AS NVARCHAR (MAX) = N'
  DECLARE @s BIGINT = (SELECT id FROM tenue.seance WHERE statut = N''OUVERTE''), @u BIGINT = (SELECT id FROM securite.utilisateur WHERE login = N''essai.ddl''),
          @c BIGINT = (SELECT id FROM tenue.compte_titre WHERE numero = N''ESSAI-CT''), @ce BIGINT = (SELECT id FROM tenue.compte_especes WHERE numero = N''ESSAI-CE''),
          @t BIGINT = (SELECT id FROM referentiel.titre WHERE code = N''ESSAI-T''), @op BIGINT = (SELECT id FROM tenue.operation WHERE numero = N''ESSAI-OP''),
          @ty BIGINT = (SELECT id FROM referentiel.type_operation WHERE code = N''REGUL_REPRISE'');
  DECLARE @op2 BIGINT, @so BIGINT, @ti BIGINT, @cl BIGINT, @d BIGINT, @px BIGINT, @pb BIGINT, @td BIGINT, @tf BIGINT, @c2 BIGINT,
          @r BIGINT, @r2 BIGINT, @rl BIGINT, @pl BIGINT, @a BIGINT, @dm BIGINT, @o BIGINT, @f BIGINT, @cv BIGINT, @m BIGINT;
  INSERT tenue.operation (numero, id_type_operation, id_seance, date_operation, statut, id_compte_titre, cle_idempotence)
  VALUES (N''ESSAI-OP2'', @ty, @s, ''1900-01-03'', N''VALIDEE'', @c, N''ESSAI-CLE2'');
  SET @op2 = SCOPE_IDENTITY();
  INSERT referentiel.societe (code, raison_sociale) VALUES (N''ESSAI-SOC'', N''Essai'');
  SET @so = SCOPE_IDENTITY();
  INSERT referentiel.tiers (code, type_tiers, nom_ou_raison_sociale) VALUES (N''ESSAI-TIERS'', N''PP'', N''Essai'');
  SET @ti = SCOPE_IDENTITY();
  INSERT referentiel.client (id_tiers, numero_client) VALUES (@ti, N''ESSAI-CL'');
  SET @cl = SCOPE_IDENTITY();
  INSERT referentiel.document (type_entite, id_entite, nom_fichier) VALUES (N''gestion.mandat'', 0, N''essai.pdf'');
  SET @d = SCOPE_IDENTITY();
  INSERT securite.profil (code, intitule, extranet) VALUES (N''ESSAI-PX'', N''Essai portail'', 1);
  SET @px = SCOPE_IDENTITY();
  INSERT securite.profil (code, intitule, extranet) VALUES (N''ESSAI-PB'', N''Essai back office'', 0);
  SET @pb = SCOPE_IDENTITY();
  INSERT referentiel.titre (code, libelle, type_titre) VALUES (N''ESSAI-DAT'', N''Essai'', N''DAT'');
  SET @td = SCOPE_IDENTITY();
  INSERT referentiel.titre_dat (id_titre) VALUES (@td);
  INSERT referentiel.titre (code, libelle, type_titre) VALUES (N''ESSAI-FCP'', N''Essai'', N''OPC'');
  SET @tf = SCOPE_IDENTITY();
  INSERT referentiel.titre_opcvm (id_titre) VALUES (@tf);
  INSERT tenue.compte_titre (numero, id_categorie_compte, statut) SELECT N''ESSAI-CT2'', id_categorie_compte, N''ACTIF'' FROM tenue.compte_titre WHERE id = @c;
  SET @c2 = SCOPE_IDENTITY();
  INSERT referentiel.configuration_alerte (type_alerte) VALUES (N''ESSAI-ALERTE'');';

-- Relevés externes et rapprochement (EXF-222, EXF-223).
DECLARE @releve AS NVARCHAR (MAX) = N'
  INSERT tenue.releve_externe (reference, source, id_societe, date_releve, id_seance) VALUES (N''ESSAI-R'', N''DEPOSITAIRE'', @so, ''1900-01-03'', @s);
  SET @r = SCOPE_IDENTITY();
  INSERT tenue.releve_externe_ligne (id_releve_externe, numero_ligne, reference_compte, code_isin, quantite, id_compte_titre, id_titre, quantite_interne, statut)
  VALUES (@r, 1, N''ESSAI-CT'', N''ESSAI'', 10, @c, @t, 10, N''CONCORDANT''), (@r, 2, N''ESSAI-CT'', N''ESSAI2'', 12, @c, NULL, 10, N''ECART'');
  SET @rl = (SELECT id FROM tenue.releve_externe_ligne WHERE id_releve_externe = @r AND numero_ligne = 2);';

DECLARE @rapproche AS NVARCHAR (MAX) = N' UPDATE tenue.releve_externe SET statut = N''RAPPROCHE'', rapproche_par = @u, rapproche_le = SYSUTCDATETIME() WHERE id = @r;';

SET @sql = @l6 + @releve + N'
  IF (SELECT ecart_quantite FROM tenue.releve_externe_ligne WHERE id = @rl) <> 2 THROW 51000, N''écart de la ligne faux'', 1;' + @rapproche;

EXECUTE #essai N'Relevé : relevé du dépositaire, une ligne concordante et une ligne en écart, puis rapproché', @sql, 0;

SET @sql = @l6 + @releve + N' UPDATE tenue.releve_externe SET statut = N''RAPPROCHE'' WHERE id = @r;';

EXECUTE #essai N'Relevé : rapproché sans dire par qui', @sql;

SET @sql = @l6 + N' INSERT tenue.releve_externe (reference, source, id_societe, date_releve, id_seance) VALUES (N''ESSAI-R'', N''COURTIER'', @so, ''1900-01-03'', @s);';

EXECUTE #essai N'Relevé : source hors domaine', @sql;

SET @sql = @l6 + @releve + N' INSERT tenue.releve_externe (reference, source, id_societe, date_releve, id_seance) VALUES (N''ESSAI-R'', N''DEPOSITAIRE'', @so, ''1900-01-03'', @s);';

EXECUTE #essai N'Relevé : même référence deux fois pour une société et une date', @sql;

SET @sql = @l6 + N' DECLARE @ff BIGINT, @li BIGINT;
  INSERT echange.format_fichier (code, type_flux, sens) VALUES (N''ESSAI-FF'', N''RELEVE_DEPOSITAIRE'', N''IMPORT'');
  SET @ff = SCOPE_IDENTITY();
  INSERT echange.lot_import (reference, id_format_fichier, id_seance, statut) VALUES (N''ESSAI-LOT'', @ff, @s, N''VALIDE'');
  SET @li = SCOPE_IDENTITY();
  INSERT tenue.releve_externe (reference, source, id_societe, date_releve, id_seance, id_lot_import) VALUES (N''ESSAI-R3'', N''DEPOSITAIRE'', @so, ''1900-01-03'', @s, @li);
  #SUITE#';

DECLARE @sql_ok AS NVARCHAR (MAX) = REPLACE(@sql, N'#SUITE#', N'');

EXECUTE #essai N'Relevé : un fichier importé donne un relevé', @sql_ok, 0;

SET @sql = REPLACE(@sql, N'#SUITE#', N'INSERT tenue.releve_externe (reference, source, id_societe, date_releve, id_seance, id_lot_import) VALUES (N''ESSAI-R4'', N''DEPOSITAIRE'', @so, ''1900-01-03'', @s, @li);');

EXECUTE #essai N'Relevé : un même fichier importé donnant deux relevés (EXI-012)', @sql;

SET @sql = @l6 + @releve + N' INSERT tenue.releve_externe_ligne (id_releve_externe, numero_ligne, reference_compte) VALUES (@r, 3, N''ESSAI-CT'');';

EXECUTE #essai N'Ligne de relevé : ni quantité ni montant', @sql;

SET @sql = @l6 + @releve + N' INSERT tenue.releve_externe_ligne (id_releve_externe, numero_ligne, quantite, quantite_interne, statut) VALUES (@r, 3, 12, 10, N''CONCORDANT'');';

EXECUTE #essai N'Ligne de relevé : dite concordante alors que les chiffres diffèrent', @sql;

SET @sql = @l6 + @releve + N' INSERT tenue.releve_externe_ligne (id_releve_externe, numero_ligne, montant, montant_interne, statut) VALUES (@r, 3, 5000, 5000, N''ECART'');';

EXECUTE #essai N'Ligne de relevé : dite en écart alors que les chiffres sont égaux', @sql;

SET @sql = @l6 + @releve + N' INSERT tenue.releve_externe_ligne (id_releve_externe, numero_ligne, quantite) VALUES (@r, 2, 5);';

EXECUTE #essai N'Ligne de relevé : même numéro de ligne deux fois', @sql;

SET @sql = @l6 + @releve + N' UPDATE tenue.releve_externe_ligne SET observation = N''Vu avec le dépositaire'' WHERE id = @rl;';

EXECUTE #essai N'Ligne de relevé : annotation tant que le relevé n''est pas rapproché', @sql, 0;

SET @sql = @l6 + @releve + @rapproche + N' UPDATE tenue.releve_externe_ligne SET quantite = 10, statut = N''CONCORDANT'' WHERE id = @rl;';

EXECUTE #essai N'Ligne de relevé : modification après le rapprochement', @sql;

SET @sql = @l6 + @releve + @rapproche + N' INSERT tenue.releve_externe_ligne (id_releve_externe, numero_ligne, quantite) VALUES (@r, 3, 5);';

EXECUTE #essai N'Ligne de relevé : ajout à un relevé rapproché', @sql;

SET @sql = @l6 + @releve + N' UPDATE tenue.releve_externe SET statut = N''ANNULE'' WHERE id = @r; DELETE tenue.releve_externe_ligne WHERE id = @rl;';

EXECUTE #essai N'Ligne de relevé : suppression dans un relevé annulé', @sql;

SET @sql = @l6 + @releve + N' INSERT tenue.rapprochement_suspens (origine, id_compte_titre, id_titre, ecart_quantite) VALUES (N''RELEVE_EXTERNE'', @c, @t, 2);';

EXECUTE #essai N'Suspens : né d''un relevé, sans désigner le relevé', @sql;

SET @sql = @l6 + @releve + N' INSERT tenue.rapprochement_suspens (origine, id_releve_externe, id_compte_titre, id_titre, ecart_quantite) VALUES (N''REPRISE_ATLANTIS'', @r, @c, @t, 2);';

EXECUTE #essai N'Suspens : écart de reprise désignant un relevé', @sql;

SET @sql = @l6 + @releve + N' INSERT tenue.releve_externe (reference, source, id_societe, date_releve, id_seance) VALUES (N''ESSAI-R2'', N''DEPOSITAIRE'', @so, ''1900-01-03'', @s);
  SET @r2 = SCOPE_IDENTITY();
  INSERT tenue.rapprochement_suspens (origine, id_releve_externe, id_releve_externe_ligne, id_compte_titre, ecart_quantite) VALUES (N''RELEVE_EXTERNE'', @r2, @rl, @c, 2);';

EXECUTE #essai N'Suspens : désigne la ligne d''un autre relevé', @sql;

SET @sql = @l6 + @releve + N'
  INSERT tenue.rapprochement_suspens (origine, id_releve_externe, id_releve_externe_ligne, id_compte_titre, ecart_quantite) VALUES (N''RELEVE_EXTERNE'', @r, @rl, @c, 2);
  INSERT tenue.rapprochement_suspens (origine, id_releve_externe, id_compte_titre, id_titre, ecart_quantite) VALUES (N''RELEVE_EXTERNE'', @r, @c, @t, -10);
  IF (SELECT COUNT(*) FROM tenue.v_rapprochement_suspens_anciennete WHERE id_releve_externe = @r AND source = N''DEPOSITAIRE'' AND date_origine = ''1900-01-03'' AND anciennete_jours > 40000) <> 2
    THROW 51000, N''ancienneté des suspens fausse'', 1;';

EXECUTE #essai N'Suspens : deux écarts d''un relevé, l''un sur une ligne, l''autre sans ligne ; ancienneté depuis la date du relevé', @sql, 0;

-- Dépôts à terme (EXF-292).
DECLARE @dat AS NVARCHAR (MAX) = N'
  INSERT marche.placement_dat (numero, id_seance, date_operation, id_compte_titre, id_titre, id_societe, montant, taux_client, date_debut, date_fin, statut, valide_par, valide_le, id_operation)
  VALUES (N''ESSAI-PL'', @s, ''1900-01-03'', @c, #TITRE#, @so, 1000000, 5.5, ''1900-01-03'', #FIN#, #STATUT#, #PAR#, #LE#, #OP#);
  SET @pl = SCOPE_IDENTITY();';

DECLARE @dat_attente AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@dat, N'#TITRE#', N'@td'), N'#FIN#', N'''1901-01-03'''), N'#STATUT#', N'N''EN_ATTENTE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL'), N'#OP#', N'NULL');

DECLARE @dat_valide AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@dat, N'#TITRE#', N'@td'), N'#FIN#', N'''1901-01-03'''), N'#STATUT#', N'N''VALIDE'''), N'#PAR#', N'@u'), N'#LE#', N'SYSUTCDATETIME()'), N'#OP#', N'@op');

DECLARE @remb AS NVARCHAR (MAX) = N'
  INSERT marche.placement_dat_remboursement (id_placement_dat, numero, id_seance, date_operation, capital_rembourse, interets_payes, statut, valide_par, valide_le, annule_le, id_operation)
  VALUES (@pl, #NUMERO#, @s, ''1900-01-03'', #CAPITAL#, #INTERETS#, #STATUT#, #PAR#, #LE#, #ANNULE#, #OP#);';

DECLARE @remb_attente AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@remb, N'#STATUT#', N'N''EN_ATTENTE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL'), N'#ANNULE#', N'NULL'), N'#OP#', N'NULL');

SET @sql = @l6 + @dat_attente;

EXECUTE #essai N'Placement DAT : placement en attente', @sql, 0;

SET @sql = @l6 + @dat_valide;

EXECUTE #essai N'Placement DAT : placement validé, avec son opération et son valideur', @sql, 0;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@dat, N'#TITRE#', N'@td'), N'#FIN#', N'''1901-01-03'''), N'#STATUT#', N'N''VALIDE'''), N'#PAR#', N'@u'), N'#LE#', N'SYSUTCDATETIME()'), N'#OP#', N'NULL');

EXECUTE #essai N'Placement DAT : validé sans opération', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@dat, N'#TITRE#', N'@td'), N'#FIN#', N'''1901-01-03'''), N'#STATUT#', N'N''VALIDE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL'), N'#OP#', N'@op');

EXECUTE #essai N'Placement DAT : validé sans valideur', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@dat, N'#TITRE#', N'@td'), N'#FIN#', N'''1901-01-03'''), N'#STATUT#', N'N''EN_ATTENTE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL'), N'#OP#', N'@op');

EXECUTE #essai N'Placement DAT : en attente et portant déjà une opération', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@dat, N'#TITRE#', N'@t'), N'#FIN#', N'''1901-01-03'''), N'#STATUT#', N'N''EN_ATTENTE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL'), N'#OP#', N'NULL');

EXECUTE #essai N'Placement DAT : sur un titre qui n''est pas un dépôt à terme', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@dat, N'#TITRE#', N'@td'), N'#FIN#', N'''1900-01-02'''), N'#STATUT#', N'N''EN_ATTENTE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL'), N'#OP#', N'NULL');

EXECUTE #essai N'Placement DAT : échéance avant le début', @sql;

SET @sql = @l6 + @dat_attente + N' UPDATE marche.placement_dat SET statut = N''ANNULE'' WHERE id = @pl;';

EXECUTE #essai N'Placement DAT : annulé sans date d''annulation', @sql;

SET @sql = @l6 + @dat_valide + REPLACE(REPLACE(@dat_valide, N'ESSAI-PL', N'ESSAI-PL2'), N'@pl = SCOPE_IDENTITY()', N'@m = SCOPE_IDENTITY()');

EXECUTE #essai N'Placement DAT : deux placements pour une même opération', @sql;

SET @sql = @l6 + @dat_attente + N' UPDATE marche.placement_dat SET id_placement_reconduit = id WHERE id = @pl;';

EXECUTE #essai N'Placement DAT : placement qui se reconduit lui-même', @sql;

SET @sql = @l6 + @dat_attente + N'
  INSERT marche.placement_dat (numero, id_seance, date_operation, id_compte_titre, id_titre, id_societe, montant, taux_client, date_debut, date_fin, id_placement_reconduit)
  VALUES (N''ESSAI-PL2'', @s, ''1901-01-03'', @c, @td, @so, 1000000, 5.5, ''1901-01-03'', ''1902-01-03'', @pl), (N''ESSAI-PL3'', @s, ''1901-01-03'', @c, @td, @so, 1000000, 5.5, ''1901-01-03'', ''1902-01-03'', @pl);';

EXECUTE #essai N'Placement DAT : deux placements prolongeant le même placement', @sql;

SET @sql = @l6 + @dat_attente + REPLACE(REPLACE(REPLACE(@remb_attente, N'#NUMERO#', N'N''ESSAI-RB1'''), N'#CAPITAL#', N'0'), N'#INTERETS#', N'55000');

EXECUTE #essai N'Remboursement DAT : sur un placement qui n''est pas validé', @sql;

SET @sql = @l6 + @dat_valide + REPLACE(REPLACE(REPLACE(@remb_attente, N'#NUMERO#', N'N''ESSAI-RB1'''), N'#CAPITAL#', N'600000'), N'#INTERETS#', N'0') + REPLACE(REPLACE(REPLACE(@remb_attente, N'#NUMERO#', N'N''ESSAI-RB2'''), N'#CAPITAL#', N'500000'), N'#INTERETS#', N'0');

EXECUTE #essai N'Remboursement DAT : capital remboursé au-delà du montant placé', @sql;

SET @sql = @l6 + @dat_valide + REPLACE(REPLACE(REPLACE(@remb_attente, N'#NUMERO#', N'N''ESSAI-RB1'''), N'#CAPITAL#', N'0'), N'#INTERETS#', N'0');

EXECUTE #essai N'Remboursement DAT : ni capital ni intérêts', @sql;

SET @sql = @l6 + @dat_valide + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@remb, N'#NUMERO#', N'N''ESSAI-RB1'''), N'#CAPITAL#', N'400000'), N'#INTERETS#', N'55000'), N'#STATUT#', N'N''VALIDE'''), N'#PAR#', N'@u'), N'#LE#', N'SYSUTCDATETIME()'), N'#ANNULE#', N'NULL'), N'#OP#', N'NULL');

EXECUTE #essai N'Remboursement DAT : validé sans opération', @sql;

SET @sql = @l6 + @dat_valide + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@remb, N'#NUMERO#', N'N''ESSAI-RB1'''), N'#CAPITAL#', N'400000'), N'#INTERETS#', N'55000'), N'#STATUT#', N'N''VALIDE'''), N'#PAR#', N'@u'), N'#LE#', N'SYSUTCDATETIME()'), N'#ANNULE#', N'NULL'), N'#OP#', N'@op2') + REPLACE(REPLACE(REPLACE(@remb_attente, N'#NUMERO#', N'N''ESSAI-RB2'''), N'#CAPITAL#', N'600000'), N'#INTERETS#', N'0') + N'
  IF NOT EXISTS (SELECT 1 FROM marche.v_placement_dat_encours WHERE id_placement_dat = @pl AND capital_rembourse = 400000 AND interets_payes = 55000 AND capital_restant = 600000)
    THROW 51000, N''encours du placement faux'', 1;';

EXECUTE #essai N'Remboursement DAT : un remboursement validé et un en attente ; l''encours ne compte que le validé', @sql, 0;

SET @sql = @l6 + @dat_valide + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@remb, N'#NUMERO#', N'N''ESSAI-RB1'''), N'#CAPITAL#', N'600000'), N'#INTERETS#', N'0'), N'#STATUT#', N'N''ANNULE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL'), N'#ANNULE#', N'SYSUTCDATETIME()'), N'#OP#', N'NULL') + REPLACE(REPLACE(REPLACE(@remb_attente, N'#NUMERO#', N'N''ESSAI-RB2'''), N'#CAPITAL#', N'1000000'), N'#INTERETS#', N'0');

EXECUTE #essai N'Remboursement DAT : un remboursement annulé ne compte pas dans le capital remboursé', @sql, 0;

-- Messages sortants (EXI-011, EXT-036).
DECLARE @msg AS NVARCHAR (MAX) = N'
  INSERT echange.message_sortant (reference, type_flux, canal, destinataire, contenu, cle_idempotence, statut, emis_le, acquitte_le)
  VALUES (#REF#, N''VIREMENT_BANQUE'', #CANAL#, N''Banque'', #CONTENU#, #CLE#, #STATUT#, #EMIS#, #ACQUITTE#);';

DECLARE @msg_ok AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@msg, N'#REF#', N'N''ESSAI-M1'''), N'#CANAL#', N'N''FICHIER'''), N'#CONTENU#', N'N''contenu'''), N'#CLE#', N'N''ESSAI-CLE-M'''), N'#STATUT#', N'N''A_EMETTRE'''), N'#EMIS#', N'NULL'), N'#ACQUITTE#', N'NULL');

SET @sql = @msg_ok + N'
  UPDATE echange.message_sortant SET statut = N''EMIS'', tentatives = 1, emis_le = SYSUTCDATETIME() WHERE reference = N''ESSAI-M1'';
  UPDATE echange.message_sortant SET statut = N''ACQUITTE'', acquitte_le = SYSUTCDATETIME(), reference_externe = N''ACK-1'' WHERE reference = N''ESSAI-M1'';';

EXECUTE #essai N'Message sortant : à émettre, émis, puis acquitté', @sql, 0;

SET @sql = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@msg, N'#REF#', N'N''ESSAI-M1'''), N'#CANAL#', N'N''FICHIER'''), N'#CONTENU#', N'NULL'), N'#CLE#', N'NULL'), N'#STATUT#', N'N''A_EMETTRE'''), N'#EMIS#', N'NULL'), N'#ACQUITTE#', N'NULL');

EXECUTE #essai N'Message sortant : ni contenu ni document', @sql;

SET @sql = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@msg, N'#REF#', N'N''ESSAI-M1'''), N'#CANAL#', N'N''FICHIER'''), N'#CONTENU#', N'N''contenu'''), N'#CLE#', N'NULL'), N'#STATUT#', N'N''EMIS'''), N'#EMIS#', N'NULL'), N'#ACQUITTE#', N'NULL');

EXECUTE #essai N'Message sortant : émis sans date d''émission', @sql;

SET @sql = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@msg, N'#REF#', N'N''ESSAI-M1'''), N'#CANAL#', N'N''FICHIER'''), N'#CONTENU#', N'N''contenu'''), N'#CLE#', N'NULL'), N'#STATUT#', N'N''A_EMETTRE'''), N'#EMIS#', N'SYSUTCDATETIME()'), N'#ACQUITTE#', N'NULL');

EXECUTE #essai N'Message sortant : à émettre et portant déjà une date d''émission', @sql;

SET @sql = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@msg, N'#REF#', N'N''ESSAI-M1'''), N'#CANAL#', N'N''FICHIER'''), N'#CONTENU#', N'N''contenu'''), N'#CLE#', N'NULL'), N'#STATUT#', N'N''ACQUITTE'''), N'#EMIS#', N'SYSUTCDATETIME()'), N'#ACQUITTE#', N'NULL');

EXECUTE #essai N'Message sortant : acquitté sans date d''acquittement', @sql;

SET @sql = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@msg, N'#REF#', N'N''ESSAI-M1'''), N'#CANAL#', N'N''PIGEON'''), N'#CONTENU#', N'N''contenu'''), N'#CLE#', N'NULL'), N'#STATUT#', N'N''A_EMETTRE'''), N'#EMIS#', N'NULL'), N'#ACQUITTE#', N'NULL');

EXECUTE #essai N'Message sortant : canal hors domaine', @sql;

SET @sql = @msg_ok + REPLACE(@msg_ok, N'ESSAI-M1', N'ESSAI-M2');

EXECUTE #essai N'Message sortant : message rejoué avec la même clé d''idempotence (EXI-012)', @sql;

SET @sql = REPLACE(REPLACE(@msg_ok, N'N''ESSAI-CLE-M''', N'NULL'), N'ESSAI-M1', N'ESSAI-M2') + REPLACE(REPLACE(@msg_ok, N'N''ESSAI-CLE-M''', N'NULL'), N'ESSAI-M1', N'ESSAI-M3');

EXECUTE #essai N'Message sortant : deux messages sans clé d''idempotence', @sql, 0;

SET @sql = @msg_ok + N' UPDATE echange.message_sortant SET id_entite = 1 WHERE reference = N''ESSAI-M1'';';

EXECUTE #essai N'Message sortant : objet d''origine sans dire de quelle table', @sql;

-- Extranet : accès et droits (EXF-280, EXF-283, EXN-020).
DECLARE @acces AS NVARCHAR (MAX) = N'
  INSERT extranet.compte_acces (id_client, login, email, telephone, double_authentification, mode_double_authentification, statut, ouvert_par, ouvert_le)
  VALUES (@cl, N''essai.portail'', #EMAIL#, #TEL#, #2FA#, #MODE#, #STATUT#, #PAR#, #LE#);
  SET @a = SCOPE_IDENTITY();';

DECLARE @acces_ok AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@acces, N'#EMAIL#', N'N''essai@exemple.test'''), N'#TEL#', N'N''+237600000000'''), N'#2FA#', N'1'), N'#MODE#', N'N''SMS'''), N'#STATUT#', N'N''ACTIF'''), N'#PAR#', N'@u'), N'#LE#', N'SYSUTCDATETIME()') + N'
  INSERT extranet.acces_compte (id_compte_acces, id_compte_titre, id_profil) VALUES (@a, @c, @px);';

SET @sql = @l6 + @acces_ok;

EXECUTE #essai N'Accès au portail : accès actif à double authentification, sur un compte, avec un profil extranet', @sql, 0;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@acces, N'#EMAIL#', N'NULL'), N'#TEL#', N'NULL'), N'#2FA#', N'1'), N'#MODE#', N'NULL'), N'#STATUT#', N'N''EN_ATTENTE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Accès au portail : accès en attente, pas encore ouvert', @sql, 0;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@acces, N'#EMAIL#', N'NULL'), N'#TEL#', N'N''+237600000000'''), N'#2FA#', N'0'), N'#MODE#', N'N''SMS'''), N'#STATUT#', N'N''ACTIF'''), N'#PAR#', N'@u'), N'#LE#', N'SYSUTCDATETIME()');

EXECUTE #essai N'Accès au portail : actif sans double authentification (EXN-020)', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@acces, N'#EMAIL#', N'NULL'), N'#TEL#', N'N''+237600000000'''), N'#2FA#', N'1'), N'#MODE#', N'NULL'), N'#STATUT#', N'N''ACTIF'''), N'#PAR#', N'@u'), N'#LE#', N'SYSUTCDATETIME()');

EXECUTE #essai N'Accès au portail : actif sans mode de double authentification', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@acces, N'#EMAIL#', N'NULL'), N'#TEL#', N'N''+237600000000'''), N'#2FA#', N'1'), N'#MODE#', N'N''SMS'''), N'#STATUT#', N'N''ACTIF'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Accès au portail : actif sans avoir été ouvert par le back office (EXF-283)', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@acces, N'#EMAIL#', N'N''essai@exemple.test'''), N'#TEL#', N'NULL'), N'#2FA#', N'1'), N'#MODE#', N'N''SMS'''), N'#STATUT#', N'N''EN_ATTENTE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Accès au portail : code par SMS sans numéro de téléphone', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@acces, N'#EMAIL#', N'NULL'), N'#TEL#', N'N''+237600000000'''), N'#2FA#', N'1'), N'#MODE#', N'N''COURRIEL'''), N'#STATUT#', N'N''EN_ATTENTE'''), N'#PAR#', N'NULL'), N'#LE#', N'NULL');

EXECUTE #essai N'Accès au portail : code par courriel sans adresse', @sql;

SET @sql = @l6 + @acces_ok + N' INSERT extranet.compte_acces (id_client, login) VALUES (@cl, N''essai.portail'');';

EXECUTE #essai N'Accès au portail : deux accès de même identifiant', @sql;

SET @sql = @l6 + @acces_ok + N' UPDATE extranet.compte_acces SET statut = N''FERME'' WHERE id = @a;';

EXECUTE #essai N'Accès au portail : fermé sans date de fermeture', @sql;

SET @sql = @l6 + @acces_ok + N' INSERT extranet.acces_compte (id_compte_acces, id_compte_titre, id_profil) VALUES (@a, @c2, @pb);';

EXECUTE #essai N'Droit du portail : profil du back office donné à un accès client', @sql;

SET @sql = @l6 + @acces_ok + N' UPDATE extranet.acces_compte SET id_profil = @pb WHERE id_compte_acces = @a;';

EXECUTE #essai N'Droit du portail : profil extranet remplacé par un profil du back office', @sql;

SET @sql = @l6 + @acces_ok + N' INSERT extranet.acces_compte (id_compte_acces, id_compte_titre, id_profil) VALUES (@a, @c, @px);';

EXECUTE #essai N'Droit du portail : même compte donné deux fois à un accès', @sql;

-- Extranet : demandes en ligne (EXF-281, RGM-078, EXT-036).
DECLARE @demande AS NVARCHAR (MAX) = N'
  INSERT extranet.demande_client (numero, id_compte_acces, id_compte_titre, type_demande, contenu, cle_idempotence)
  VALUES (N''ESSAI-D'', @a, #COMPTE#, #TYPE#, #CONTENU#, N''ESSAI-CLE-D'');
  SET @dm = SCOPE_IDENTITY();';

DECLARE @demande_ok AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(@demande, N'#COMPTE#', N'@c'), N'#TYPE#', N'N''ORDRE_BOURSE'''), N'#CONTENU#', N'N''{"titre":"ESSAI-T","sens":"ACHAT","quantite":10}''');

DECLARE @ordre6 AS NVARCHAR (MAX) = N'
  INSERT marche.ordre (numero, id_seance, id_compte_titre, id_titre, sens, type_ordre, quantite, statut, id_demande_client)
  VALUES (N''ESSAI-ORD6'', @s, @c, @t, N''ACHAT'', N''COURS_LIMITE'', 10, N''SAISI'', @dm);
  SET @o = SCOPE_IDENTITY();';

DECLARE @integre AS NVARCHAR (MAX) = N'
  UPDATE extranet.demande_client SET statut = N''INTEGREE'', traitee_par = @u, traitee_le = SYSUTCDATETIME(), type_entite = N''marche.ordre'', id_entite = @o WHERE id = @dm;';

SET @sql = @l6 + @acces_ok + @demande_ok;

EXECUTE #essai N'Demande en ligne : ordre de bourse reçu du portail', @sql, 0;

SET @sql = @l6 + @acces_ok + REPLACE(REPLACE(REPLACE(@demande, N'#COMPTE#', N'@c2'), N'#TYPE#', N'N''ORDRE_BOURSE'''), N'#CONTENU#', N'N''{"quantite":10}''');

EXECUTE #essai N'Demande en ligne : sur un compte que l''accès n''a pas le droit de voir', @sql;

SET @sql = @l6 + @acces_ok + REPLACE(REPLACE(REPLACE(@demande, N'#COMPTE#', N'@c'), N'#TYPE#', N'N''ORDRE_BOURSE'''), N'#CONTENU#', N'N''acheter dix titres''');

EXECUTE #essai N'Demande en ligne : contenu qui n''est pas du JSON', @sql;

SET @sql = @l6 + @acces_ok + REPLACE(REPLACE(REPLACE(@demande, N'#COMPTE#', N'@c'), N'#TYPE#', N'N''CHEQUIER'''), N'#CONTENU#', N'N''{"quantite":10}''');

EXECUTE #essai N'Demande en ligne : type hors domaine', @sql;

SET @sql = @l6 + @acces_ok + @demande_ok + REPLACE(@demande_ok, N'N''ESSAI-D''', N'N''ESSAI-D2''');

EXECUTE #essai N'Demande en ligne : demande rejouée après une coupure, même clé d''idempotence (EXT-036)', @sql;

SET @sql = @l6 + @acces_ok + @demande_ok + @ordre6 + N'
  UPDATE extranet.demande_client SET statut = N''INTEGREE'', type_entite = N''marche.ordre'', id_entite = @o WHERE id = @dm;';

EXECUTE #essai N'Demande en ligne : intégrée sans utilisateur du back office (RGM-078)', @sql;

SET @sql = @l6 + @acces_ok + @demande_ok + N'
  UPDATE extranet.demande_client SET statut = N''INTEGREE'', traitee_par = @u, traitee_le = SYSUTCDATETIME() WHERE id = @dm;';

EXECUTE #essai N'Demande en ligne : intégrée sans dire quel objet elle a créé', @sql;

SET @sql = @l6 + @acces_ok + @demande_ok + @ordre6 + N'
  UPDATE extranet.demande_client SET type_entite = N''marche.ordre'', id_entite = @o WHERE id = @dm;';

EXECUTE #essai N'Demande en ligne : reçue, pas encore traitée, et désignant déjà un objet', @sql;

SET @sql = @l6 + @acces_ok + @demande_ok + N'
  UPDATE extranet.demande_client SET statut = N''REJETEE'', traitee_par = @u, traitee_le = SYSUTCDATETIME() WHERE id = @dm;';

EXECUTE #essai N'Demande en ligne : rejetée sans motif', @sql;

SET @sql = @l6 + @acces_ok + @demande_ok + N'
  UPDATE extranet.demande_client SET statut = N''REJETEE'', traitee_par = @u, traitee_le = SYSUTCDATETIME(), motif_rejet = N''Provision insuffisante'' WHERE id = @dm;';

EXECUTE #essai N'Demande en ligne : rejetée par le back office, avec son motif', @sql, 0;

SET @sql = @l6 + @acces_ok + REPLACE(REPLACE(REPLACE(@demande, N'#COMPTE#', N'@c'), N'#TYPE#', N'N''ANNULATION_ORDRE'''), N'#CONTENU#', N'N''{"ordre":"ESSAI-ORD6"}''');

EXECUTE #essai N'Demande en ligne : annulation d''ordre sans la demande d''origine', @sql;

SET @sql = @l6 + @acces_ok + @demande_ok + @ordre6 + @integre + N'
  IF EXISTS (SELECT 1 FROM extranet.v_ordre_sans_validation WHERE id_ordre = @o) THROW 51000, N''ordre validé signalé à tort'', 1;';

EXECUTE #essai N'Ordre en ligne : ordre créé à l''intégration de la demande par le back office ; le contrôle RGM-078 ne signale rien', @sql, 0;

SET @sql = @l6 + @acces_ok + @demande_ok + @ordre6 + N'
  IF NOT EXISTS (SELECT 1 FROM extranet.v_ordre_sans_validation WHERE id_ordre = @o AND statut_demande = N''RECUE'') THROW 51000, N''ordre sans validation non signalé'', 1;';

EXECUTE #essai N'Ordre en ligne : un ordre dont la demande n''est pas intégrée est signalé par le contrôle RGM-078', @sql, 0;

SET @sql = @l6 + @acces_ok + N' INSERT extranet.acces_compte (id_compte_acces, id_compte_titre, id_profil) VALUES (@a, @c2, @px);' + REPLACE(REPLACE(REPLACE(@demande, N'#COMPTE#', N'@c2'), N'#TYPE#', N'N''ORDRE_BOURSE'''), N'#CONTENU#', N'N''{"quantite":10}''') + @ordre6 + @integre + N'
  IF NOT EXISTS (SELECT 1 FROM extranet.v_ordre_sans_validation WHERE id_ordre = @o AND id_compte_titre_demande = @c2) THROW 51000, N''ordre sur un autre compte non signalé'', 1;';

EXECUTE #essai N'Ordre en ligne : un ordre passé sur un autre compte que celui de la demande est signalé', @sql, 0;

SET @sql = @l6 + @acces_ok + @demande_ok + @ordre6 + REPLACE(@ordre6, N'ESSAI-ORD6', N'ESSAI-ORD7');

EXECUTE #essai N'Ordre en ligne : deux ordres pour une même demande', @sql;

SET @sql = @l6 + N' SET @dm = -1;' + @ordre6;

EXECUTE #essai N'Ordre en ligne : ordre désignant une demande qui n''existe pas', @sql;

-- Extranet : alertes, foire aux questions, lexique, messagerie (EXF-281, EXF-283).
SET @sql = @l6 + @acces_ok + N'
  INSERT extranet.abonnement_alerte (id_compte_acces, id_compte_titre, type_alerte, id_titre, valeur_min, valeur_max, canal)
  VALUES (@a, @c, N''ESSAI-ALERTE'', @t, 9000, 11000, N''SMS''), (@a, @c, N''ESSAI-ALERTE'', @tf, NULL, 12000, N''COURRIEL''), (@a, @c, N''ESSAI-ALERTE'', NULL, NULL, NULL, NULL);';

EXECUTE #essai N'Alerte client : une alerte sur deux titres, et la même sans titre', @sql, 0;

SET @sql = @l6 + @acces_ok + N' INSERT extranet.abonnement_alerte (id_compte_acces, id_compte_titre, type_alerte) VALUES (@a, @c, N''ESSAI-INCONNUE'');';

EXECUTE #essai N'Alerte client : type d''alerte qui n''existe pas', @sql;

SET @sql = @l6 + @acces_ok + N' INSERT extranet.abonnement_alerte (id_compte_acces, id_compte_titre, type_alerte, valeur_min, valeur_max) VALUES (@a, @c, N''ESSAI-ALERTE'', 11000, 9000);';

EXECUTE #essai N'Alerte client : seuil bas au-dessus du seuil haut', @sql;

SET @sql = @l6 + @acces_ok + N' INSERT extranet.abonnement_alerte (id_compte_acces, id_compte_titre, type_alerte) VALUES (@a, @c, N''ESSAI-ALERTE''), (@a, @c, N''ESSAI-ALERTE'');';

EXECUTE #essai N'Alerte client : la même alerte deux fois sur un compte', @sql;

SET @sql = @l6 + @acces_ok + N' INSERT extranet.abonnement_alerte (id_compte_acces, id_compte_titre, type_alerte) VALUES (@a, @c2, N''ESSAI-ALERTE'');';

EXECUTE #essai N'Alerte client : sur un compte que l''accès n''a pas le droit de voir', @sql;

SET @sql = N' INSERT extranet.faq (question, reponse, langue) VALUES (N''Essai : comment passer un ordre ?'', N''Réponse'', N''FR''), (N''Essai : comment passer un ordre ?'', N''Answer'', N''EN'');';

EXECUTE #essai N'Foire aux questions : une question en français et en anglais (EXF-282)', @sql, 0;

SET @sql = N' INSERT extranet.faq (question, reponse) VALUES (N''Essai : comment passer un ordre ?'', N''Réponse''), (N''Essai : comment passer un ordre ?'', N''Autre réponse'');';

EXECUTE #essai N'Foire aux questions : la même question deux fois dans une langue', @sql;

SET @sql = N' INSERT extranet.faq (question, reponse, langue) VALUES (N''Essai : comment passer un ordre ?'', N''Respuesta'', N''ES'');';

EXECUTE #essai N'Foire aux questions : langue hors domaine', @sql;

SET @sql = N' INSERT extranet.lexique (expression, definition) VALUES (N''Essai : nominal'', N''Définition''), (N''Essai : nominal'', N''Autre définition'');';

EXECUTE #essai N'Lexique : la même expression deux fois dans une langue', @sql;

DECLARE @message AS NVARCHAR (MAX) = N'
  INSERT extranet.message (id_compte_acces, sens, objet, contenu) VALUES (@a, N''CLIENT'', N''Essai'', N''Question du client'');
  SET @m = SCOPE_IDENTITY();';

SET @sql = @l6 + @acces_ok + @message + N'
  INSERT extranet.message (id_compte_acces, sens, contenu, id_message_parent, id_utilisateur) VALUES (@a, N''BACK_OFFICE'', N''Réponse'', @m, @u);
  UPDATE extranet.message SET lu_le = SYSUTCDATETIME() WHERE id = @m;';

EXECUTE #essai N'Messagerie : message du client, réponse du back office, puis lecture', @sql, 0;

SET @sql = @l6 + @acces_ok + N' INSERT extranet.message (id_compte_acces, sens, contenu) VALUES (@a, N''BACK_OFFICE'', N''Réponse'');';

EXECUTE #essai N'Messagerie : message du back office sans auteur', @sql;

SET @sql = @l6 + @acces_ok + N' INSERT extranet.message (id_compte_acces, sens, contenu, id_utilisateur) VALUES (@a, N''CLIENT'', N''Question'', @u);';

EXECUTE #essai N'Messagerie : message du client attribué à un utilisateur du back office', @sql;

SET @sql = @l6 + @acces_ok + @message + N' UPDATE extranet.message SET contenu = N''Autre question'' WHERE id = @m;';

EXECUTE #essai N'Messagerie : modification d''un message envoyé', @sql;

SET @sql = @l6 + @acces_ok + @message + N' DELETE extranet.message WHERE id = @m;';

EXECUTE #essai N'Messagerie : suppression d''un message envoyé', @sql;

-- OPCVM (EXF-200, EXD-015, RGM-070, EXF-202).
DECLARE @fonds AS NVARCHAR (MAX) = N'
  INSERT gestion.opcvm (code, libelle, type_fonds, id_compte_titre, taux_frais_gestion) VALUES (N''ESSAI-F'', N''Essai'', N''FCP'', @c, 1.5);
  SET @f = SCOPE_IDENTITY();
  UPDATE referentiel.titre_opcvm SET id_opcvm = @f WHERE id_titre = @tf;';

SET @sql = @l6 + @fonds;

EXECUTE #essai N'Fonds géré : fonds inscrit et rattaché à sa fiche d''instrument', @sql, 0;

SET @sql = @l6 + @fonds + N' UPDATE gestion.opcvm SET statut = N''LIQUIDE'' WHERE id = @f;';

EXECUTE #essai N'Fonds géré : liquidé sans date de liquidation', @sql;

SET @sql = @l6 + @fonds + N' UPDATE gestion.opcvm SET taux_commission_performance = -1 WHERE id = @f;';

EXECUTE #essai N'Fonds géré : taux de commission négatif', @sql;

SET @sql = @l6 + N' UPDATE referentiel.titre_opcvm SET id_opcvm = -1 WHERE id_titre = @tf;';

EXECUTE #essai N'Fonds géré : fiche d''instrument désignant un fonds qui n''existe pas', @sql;

DECLARE @osr AS NVARCHAR (MAX) = N'
  INSERT gestion.ordre_souscription_rachat (numero, id_seance, date_operation, id_compte_titre, id_titre, sens, type_valeur_saisie, valeur_saisie)
  VALUES (N''ESSAI-SR'', @s, ''1900-01-03'', @c, #TITRE#, N''SOUSCRIPTION'', #SAISIE#, #VALEUR#);
  SET @o = SCOPE_IDENTITY();';

DECLARE @osr_ok AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(@osr, N'#TITRE#', N'@tf'), N'#SAISIE#', N'N''MONTANT'''), N'#VALEUR#', N'100000');

DECLARE @osr_valide AS NVARCHAR (MAX) = N'
  UPDATE gestion.ordre_souscription_rachat SET statut = N''VALIDE'', nombre_parts = #PARTS#, vl_appliquee = #VL#, date_vl = #DATEVL#, montant_brut = 100000,
         valide_par = #PAR#, valide_le = SYSUTCDATETIME(), id_operation = #OP# WHERE id = @o;';

DECLARE @osr_valide_ok AS NVARCHAR (MAX) = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@osr_valide, N'#PARTS#', N'10'), N'#VL#', N'10000'), N'#DATEVL#', N'''1900-01-03'''), N'#PAR#', N'@u'), N'#OP#', N'@op');

SET @sql = @l6 + @osr_ok + @osr_valide_ok;

EXECUTE #essai N'Ordre de souscription : saisi en montant, puis validé avec ses parts, sa valeur liquidative et son opération', @sql, 0;

SET @sql = @l6 + @osr_ok + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@osr_valide, N'#PARTS#', N'10'), N'#VL#', N'10000'), N'#DATEVL#', N'''1900-01-03'''), N'#PAR#', N'@u'), N'#OP#', N'NULL');

EXECUTE #essai N'Ordre de souscription : validé sans opération', @sql;

SET @sql = @l6 + @osr_ok + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@osr_valide, N'#PARTS#', N'NULL'), N'#VL#', N'10000'), N'#DATEVL#', N'''1900-01-03'''), N'#PAR#', N'@u'), N'#OP#', N'@op');

EXECUTE #essai N'Ordre de souscription : validé sans nombre de parts (RGM-070)', @sql;

SET @sql = @l6 + @osr_ok + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@osr_valide, N'#PARTS#', N'10'), N'#VL#', N'NULL'), N'#DATEVL#', N'''1900-01-03'''), N'#PAR#', N'@u'), N'#OP#', N'@op');

EXECUTE #essai N'Ordre de souscription : validé sans valeur liquidative', @sql;

SET @sql = @l6 + @osr_ok + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@osr_valide, N'#PARTS#', N'10'), N'#VL#', N'10000'), N'#DATEVL#', N'NULL'), N'#PAR#', N'@u'), N'#OP#', N'@op');

EXECUTE #essai N'Ordre de souscription : validé sans date de la valeur liquidative', @sql;

SET @sql = @l6 + @osr_ok + REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@osr_valide, N'#PARTS#', N'10'), N'#VL#', N'10000'), N'#DATEVL#', N'''1900-01-03'''), N'#PAR#', N'NULL'), N'#OP#', N'@op');

EXECUTE #essai N'Ordre de souscription : validé sans valideur', @sql;

SET @sql = @l6 + @osr_ok + N' UPDATE gestion.ordre_souscription_rachat SET id_operation = @op WHERE id = @o;';

EXECUTE #essai N'Ordre de souscription : en attente et portant déjà une opération', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(@osr, N'#TITRE#', N'@t'), N'#SAISIE#', N'N''MONTANT'''), N'#VALEUR#', N'100000');

EXECUTE #essai N'Ordre de souscription : sur un titre qui n''est pas un fonds', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(@osr, N'#TITRE#', N'@tf'), N'#SAISIE#', N'N''MONTANT'''), N'#VALEUR#', N'0');

EXECUTE #essai N'Ordre de souscription : valeur saisie nulle', @sql;

SET @sql = @l6 + REPLACE(REPLACE(REPLACE(@osr, N'#TITRE#', N'@tf'), N'#SAISIE#', N'N''POURCENTAGE'''), N'#VALEUR#', N'10');

EXECUTE #essai N'Ordre de souscription : saisie ni en montant ni en parts', @sql;

SET @sql = @l6 + @osr_ok + N' UPDATE gestion.ordre_souscription_rachat SET statut = N''ANNULE'' WHERE id = @o;';

EXECUTE #essai N'Ordre de souscription : annulé sans date d''annulation', @sql;

SET @sql = @l6 + @osr_ok + N' UPDATE gestion.ordre_souscription_rachat SET force = 1 WHERE id = @o;';

EXECUTE #essai N'Ordre de souscription : forcé sans dire par qui', @sql;

SET @sql = @l6 + @osr_ok + @osr_valide_ok + REPLACE(@osr_ok, N'ESSAI-SR', N'ESSAI-SR2') + @osr_valide_ok;

EXECUTE #essai N'Ordre de souscription : deux ordres validés sur une même opération', @sql;

SET @sql = @l6 + N'
  INSERT gestion.ordre_souscription_rachat (numero, id_seance, date_operation, id_compte_titre, id_titre, sens, type_valeur_saisie, valeur_saisie)
  VALUES (N''ESSAI-SR'', @s, ''1900-01-03'', @c, @tf, N''RACHAT'', N''PARTS'', 4);';

EXECUTE #essai N'Ordre de rachat : saisi en nombre de parts', @sql, 0;

DECLARE @calcul AS NVARCHAR (MAX) = N'
  INSERT gestion.calcul_vl (id_opcvm, id_seance, actif_brut, frais_provisionnes, actif_net, nombre_parts, valeur_liquidative, calcule_par) VALUES (@f, @s, 1010000, 10000, #NET#, 100, 10000, @u);
  SET @cv = SCOPE_IDENTITY();
  INSERT gestion.calcul_vl_ligne (id_calcul_vl, nature, id_titre, libelle, quantite, cours, valorisation)
  VALUES (@cv, N''TITRE'', @t, NULL, 100, 10000, 1000000), (@cv, N''LIQUIDITES'', NULL, N''Banque'', NULL, NULL, #LIQUIDITES#);';

DECLARE @calcul_ok AS NVARCHAR (MAX) = REPLACE(REPLACE(@calcul, N'#NET#', N'1000000'), N'#LIQUIDITES#', N'10000');

DECLARE @calcul_valide AS NVARCHAR (MAX) = N' UPDATE gestion.calcul_vl SET statut = N''VALIDE'', valide_par = @u, valide_le = SYSUTCDATETIME() WHERE id = @cv;';

SET @sql = @l6 + @fonds + @calcul_ok + N'
  IF NOT EXISTS (SELECT 1 FROM gestion.v_calcul_vl_controle WHERE id_calcul_vl = @cv AND lignes = 2 AND ecart_inventaire = 0 AND ecart_valeur_liquidative = 0)
    THROW 51000, N''contrôle du calcul faux'', 1;' + @calcul_valide;

EXECUTE #essai N'Valeur liquidative : calcul avec son inventaire, contrôlé sans écart, puis validé', @sql, 0;

SET @sql = @l6 + @fonds + REPLACE(REPLACE(@calcul, N'#NET#', N'1005000'), N'#LIQUIDITES#', N'10000');

EXECUTE #essai N'Valeur liquidative : actif net différent de l''actif brut moins les frais', @sql;

SET @sql = @l6 + @fonds + @calcul_ok + N' UPDATE gestion.calcul_vl SET statut = N''VALIDE'' WHERE id = @cv;';

EXECUTE #essai N'Valeur liquidative : calcul validé sans valideur', @sql;

SET @sql = @l6 + @fonds + @calcul_ok + @calcul_valide + @calcul_ok + @calcul_valide;

EXECUTE #essai N'Valeur liquidative : deux calculs validés pour un fonds à la même séance', @sql;

SET @sql = @l6 + @fonds + @calcul_ok + N' UPDATE gestion.calcul_vl SET statut = N''REJETE'' WHERE id = @cv;' + @calcul_ok + @calcul_valide;

EXECUTE #essai N'Valeur liquidative : un calcul rejeté, puis un autre validé à la même séance', @sql, 0;

SET @sql = @l6 + @fonds + @calcul_ok + @calcul_valide + N' UPDATE gestion.calcul_vl_ligne SET valorisation = 20000 WHERE id_calcul_vl = @cv AND nature = N''LIQUIDITES'';';

EXECUTE #essai N'Valeur liquidative : inventaire modifié après la validation', @sql;

SET @sql = @l6 + @fonds + @calcul_ok + @calcul_valide + N' INSERT gestion.calcul_vl_ligne (id_calcul_vl, nature, libelle, valorisation) VALUES (@cv, N''AUTRE'', N''Coupons à recevoir'', 500);';

EXECUTE #essai N'Valeur liquidative : ligne ajoutée à l''inventaire après la validation', @sql;

SET @sql = @l6 + @fonds + @calcul_ok + N' INSERT gestion.calcul_vl_ligne (id_calcul_vl, nature, quantite, cours, valorisation) VALUES (@cv, N''TITRE'', 5, 100, 500);';

EXECUTE #essai N'Valeur liquidative : ligne de titre sans titre', @sql;

SET @sql = @l6 + @fonds + @calcul_ok + N' INSERT gestion.calcul_vl_ligne (id_calcul_vl, nature, id_titre, quantite, cours, valorisation) VALUES (@cv, N''TITRE'', @t, 5, 100, 500);';

EXECUTE #essai N'Valeur liquidative : même titre deux fois dans un inventaire', @sql;

SET @sql = @l6 + @fonds + REPLACE(REPLACE(@calcul, N'#NET#', N'1000000'), N'#LIQUIDITES#', N'4000') + N'
  IF NOT EXISTS (SELECT 1 FROM gestion.v_calcul_vl_controle WHERE id_calcul_vl = @cv AND ecart_inventaire = -6000) THROW 51000, N''écart d''''inventaire non signalé'', 1;';

EXECUTE #essai N'Valeur liquidative : un inventaire qui ne fait pas l''actif brut est signalé par le contrôle', @sql, 0;

-- Mandats de gestion (EXF-136, RGM-023).
DECLARE @mandat AS NVARCHAR (MAX) = N'
  INSERT gestion.mandat (id_compte_titre, numero_convention, profil_investissement, date_debut, date_fin, id_gestionnaire, id_document, statut)
  VALUES (@c, N''ESSAI-CONV'', N''PRUDENT'', ''1900-01-03'', #FIN#, @u, @d, #STATUT#);';

DECLARE @mandat_ok AS NVARCHAR (MAX) = REPLACE(REPLACE(@mandat, N'#FIN#', N'NULL'), N'#STATUT#', N'N''ACTIF''');

SET @sql = @l6 + @mandat_ok;

EXECUTE #essai N'Mandat : mandat actif, avec sa convention et son gestionnaire', @sql, 0;

SET @sql = @l6 + @mandat_ok + REPLACE(REPLACE(@mandat, N'#FIN#', N'NULL'), N'#STATUT#', N'N''SUSPENDU''');

EXECUTE #essai N'Mandat : deux mandats en cours sur un même compte', @sql;

SET @sql = @l6 + REPLACE(REPLACE(@mandat, N'#FIN#', N'NULL'), N'#STATUT#', N'N''RESILIE''');

EXECUTE #essai N'Mandat : résilié sans date de fin', @sql;

SET @sql = @l6 + REPLACE(REPLACE(@mandat, N'#FIN#', N'''1900-01-02'''), N'#STATUT#', N'N''RESILIE''');

EXECUTE #essai N'Mandat : fin avant le début', @sql;

SET @sql = @l6 + REPLACE(REPLACE(@mandat, N'#FIN#', N'NULL'), N'#STATUT#', N'N''EXPIRE''');

EXECUTE #essai N'Mandat : statut hors domaine', @sql;

SET @sql = @l6 + REPLACE(REPLACE(@mandat, N'#FIN#', N'''1900-06-30'''), N'#STATUT#', N'N''RESILIE''') + @mandat_ok;

EXECUTE #essai N'Mandat : un mandat résilié, puis un nouveau mandat sur le même compte', @sql, 0;


GO
SELECT   ordre,
         verdict,
         attendu,
         obtenu,
         essai
FROM     #resultat
ORDER BY ordre;

DECLARE @echecs AS INT = (SELECT COUNT(*)
                          FROM   #resultat
                          WHERE  verdict <> N'OK');

DECLARE @total AS INT = (SELECT COUNT(*)
                         FROM   #resultat);

IF @echecs > 0
  BEGIN
    SELECT   ordre,
             essai,
             message
    FROM     #resultat
    WHERE    verdict <> N'OK'
    ORDER BY ordre;
    RAISERROR (N'%d essai(s) en échec sur %d.', 16, 1, @echecs, @total);
  END
ELSE
  PRINT CONCAT(@total, N' essais, tous conformes. Aucune donnée conservée.');