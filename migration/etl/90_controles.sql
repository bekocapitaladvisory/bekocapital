-- Reprise Atlantis → Beko : contrôles de fin de reprise.
-- Lecture seule sur les deux bases. Le script échoue (code de sortie non nul) si un contrôle bloquant est faux.
--
-- Contrôles bloquants
--   A. toutes les lignes Atlantis à rejouer sont dans Beko, une fois chacune ;
--   B. solde espèces recalculé depuis les mouvements Beko = Compte.SoldeApparent d'Atlantis, pour chaque compte ;
--   C. position titres recalculée depuis les mouvements Beko = position affichée par Atlantis (dernier report +
--      détail de l'année), pour chaque compte et chaque titre ;
--   D. tenue.position et tenue.solde_especes = somme des mouvements ;
--   E. chaque régularisation a un suspens ouvert, et rien d'autre n'utilise le type REGUL_REPRISE.
-- Les sorties ne contiennent ni nom de client ni numéro de compte.
USE Beko;
SET NOCOUNT ON;

DECLARE @an DATE = DATEFROMPARTS(YEAR((SELECT MAX(DateJournee) FROM AtlantisBeko.dbo.Journee)), 1, 1);
DECLARE @erreurs INT = 0;
-- Jour d'ouverture de la nouvelle application : le lendemain de la dernière journée d'Atlantis reprise
-- (43_bareme_beko.sql, 44_utilisateurs_beko.sql). Les rôles se lisent à cette date.
DECLARE @ouverture DATE = (SELECT DATEADD(DAY, 1, MAX(date_seance)) FROM tenue.seance WHERE est_seance_reprise = 0);

PRINT N'## 1. Volumes : Atlantis → Beko';
SELECT v.objet, v.atlantis, v.beko, CASE WHEN v.atlantis = v.beko THEN N'ok' ELSE N'voir etl/README.md' END AS lecture
FROM (VALUES
  (N'clients', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Client WHERE ISNULL(IsDeleted, 0) = 0), (SELECT COUNT(*) FROM referentiel.client)),
  (N'comptes numérotés → comptes titres', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Compte WHERE IsDeleted = 0 AND NULLIF(Numero, '') IS NOT NULL), (SELECT COUNT(*) FROM tenue.compte_titre)),
  (N'lignes Compte → demandes d''ouverture', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Compte WHERE IsDeleted = 0), (SELECT COUNT(*) FROM tenue.demande_ouverture_compte)),
  (N'titres non supprimés', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Titre WHERE ISNULL(IsDeleted, 0) = 0), (SELECT COUNT(*) FROM referentiel.titre)),
  (N'échéances des titres repris', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Echeance e JOIN AtlantisBeko.dbo.Obligation o ON o.IdObligation = e.IdObligation JOIN AtlantisBeko.dbo.Titre t ON t.IdTitre = o.IdTitre WHERE ISNULL(t.IsDeleted, 0) = 0 AND ISNULL(e.IsDeleted, 0) = 0), (SELECT COUNT(*) FROM referentiel.titre_echeancier)),
  (N'cours des titres repris, jours de séance', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Cour c JOIN AtlantisBeko.dbo.Titre t ON t.IdTitre = c.IdTitre JOIN AtlantisBeko.dbo.Journee j ON j.DateJournee = c.DateSeance WHERE ISNULL(t.IsDeleted, 0) = 0 AND c.IsDeleted = 0), (SELECT COUNT(*) FROM referentiel.cours_titre)),
  (N'séances', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Journee WHERE IsDeleted = 0), (SELECT COUNT(*) FROM tenue.seance WHERE est_seance_reprise = 0)),
  (N'utilisateurs', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Utilisateur), (SELECT COUNT(*) FROM securite.utilisateur WHERE legacy_id_atlantis IS NOT NULL)),
  (N'mouvements espèces à rejouer', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Mouvement WHERE IsDeleted = 0 AND ISNULL(Origine, '') NOT IN ('REPORT', 'SOUSCRIPTION')), (SELECT COUNT(*) FROM tenue.mouvement_especes WHERE legacy_id_atlantis IS NOT NULL)),
  (N'transactions titres à rejouer', (SELECT COUNT(*) FROM AtlantisBeko.dbo.[Transaction] WHERE IsDeleted = 0 AND Report = 0), (SELECT COUNT(*) FROM tenue.mouvement_titre WHERE legacy_id_atlantis IS NOT NULL)),
  (N'fonctionnalités actives, hors titrisation', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Fonctionnalite WHERE Activer = 'Oui' AND Code NOT LIKE 'SGI-Titrisation%'), (SELECT COUNT(*) FROM securite.fonctionnalite)),
  (N'droits par profil (couples distincts)', (SELECT COUNT(*) FROM (SELECT DISTINCT pf.IdProfil, pf.CodeFonctionnalite FROM AtlantisBeko.dbo.ProfilFonctionnalite pf) x), (SELECT COUNT(*) FROM securite.profil_fonctionnalite)),
  (N'paramètres', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Parametre WHERE ISNULL(IsDeleted, 0) = 0), (SELECT COUNT(*) FROM referentiel.parametre WHERE legacy_table_atlantis = N'Parametre')),
  (N'jours fériés', (SELECT COUNT(*) FROM AtlantisBeko.dbo.JourFerie WHERE ISNULL(IsDeleted, 0) = 0), (SELECT COUNT(*) FROM referentiel.jour_ferie)),
  (N'personnel', (SELECT COUNT(*) FROM AtlantisBeko.dbo.AdminStructurePersonnel WHERE IsDeleted = 0), (SELECT COUNT(*) FROM referentiel.personnel)),
  (N'photos et signatures', (SELECT COUNT(*) FROM AtlantisBeko.dbo.PersonnePhoto p CROSS APPLY (VALUES (p.Photo), (p.Signature)) x (texte) WHERE LEN(x.texte) > 0), (SELECT COUNT(*) FROM referentiel.document WHERE legacy_table_atlantis = N'PersonnePhoto')),
  (N'journal d''audit (hors historique des fiches)', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Trace), (SELECT COUNT(*) FROM securite.evenement_audit WHERE legacy_id_atlantis IS NOT NULL)),
  (N'simulations de souscription', (SELECT COUNT(*) FROM AtlantisBeko.dbo.SouscriptionSimulation WHERE ISNULL(IsDeleted, 0) = 0), (SELECT COUNT(*) FROM valorisation.simulation)),
  (N'virements de compte à compte', (SELECT COUNT(*) FROM AtlantisBeko.dbo.TransfertCompteACompte WHERE IsDeleted = 0), (SELECT COUNT(*) FROM tenue.virement_interne)),
  (N'souscriptions, hors annulées', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Souscription s WHERE ISNULL(s.IsDeleted, 0) = 0 AND s.Etat <> N'Annulé'), (SELECT COUNT(*) FROM marche.souscription)),
  (N'lignes de souscription validées et comptabilisées (transaction non annulée)',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.SouscriptionCompte c WHERE ISNULL(c.IsDeleted, 0) = 0 AND c.Etat = N'Validé'
        AND EXISTS (SELECT 1 FROM AtlantisBeko.dbo.[Transaction] x WHERE x.Origine = 'SOUSCRIPTION' AND x.IdOrigine = c.IdSouscriptionCompte AND x.IsDeleted = 0 AND x.Report = 0)),
     (SELECT COUNT(*) FROM marche.souscription_ligne WHERE statut = N'VALIDEE')),
  (N'ordres', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Ordre o WHERE o.IsDeleted = 0 AND o.Etat <> N'Annulé'), (SELECT COUNT(*) FROM marche.ordre)),
  (N'émissions d''actions validées', (SELECT COUNT(*) FROM AtlantisBeko.dbo.TitreEmission e WHERE ISNULL(e.IsDeleted, 0) = 0 AND e.Etat = 'Validé'), (SELECT COUNT(*) FROM referentiel.titre_emission)),
  (N'transferts de titres, hors annulés', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Transfert r WHERE r.IsDeleted = 0 AND r.EtatTransfert <> N'Annulé'), (SELECT COUNT(*) FROM marche.transfert_titre)),
  (N'transactions sur dossier', (SELECT COUNT(*) FROM AtlantisBeko.dbo.TransactionDossier d WHERE d.IsDeleted = 0 AND d.Etat <> N'Annulé'), (SELECT COUNT(*) FROM marche.transaction_dossier)),
  (N'événements sur valeurs, hors annulés', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Ost o WHERE o.IsDeleted = 0 AND o.EtatOst <> N'Annulé'), (SELECT COUNT(*) FROM tenue.evenement_valeur)),
  (N'lignes de porteur de ces événements, hors annulées',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.RemboursementEcheanceCompte d JOIN AtlantisBeko.dbo.RemboursementEcheance r ON r.IdRemboursementEcheance = d.IdRemboursementEcheance
        JOIN AtlantisBeko.dbo.Ost o ON o.IdOst = r.IdOst WHERE d.IsDeleted = 0 AND r.IsDeleted = 0 AND o.IsDeleted = 0 AND o.EtatOst <> N'Annulé')
     + (SELECT COUNT(*) FROM AtlantisBeko.dbo.RemboursementBonCompte d JOIN AtlantisBeko.dbo.RemboursementBon b ON b.IdRemboursementBon = d.IdRemboursementBon
        JOIN AtlantisBeko.dbo.Ost o ON o.IdOst = b.IdOst WHERE d.IsDeleted = 0 AND b.IsDeleted = 0 AND o.IsDeleted = 0 AND o.EtatOst <> N'Annulé')
     + (SELECT COUNT(*) FROM AtlantisBeko.dbo.DividendeCompte d JOIN AtlantisBeko.dbo.Dividendes v ON v.IdDividende = d.IdDividende
        JOIN AtlantisBeko.dbo.Ost o ON o.IdOst = v.IdOst WHERE ISNULL(d.IsDeleted, 0) = 0 AND v.IsDeleted = 0 AND o.IsDeleted = 0 AND o.EtatOst <> N'Annulé'),
     (SELECT COUNT(*) FROM tenue.evenement_valeur_detail)),
  (N'opérations de remboursement, d''intérêts et de dividende → lignes de porteur reliées',
     (SELECT COUNT(*) FROM tenue.operation o JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation WHERE ty.code IN (N'REC', N'REB', N'PIN', N'PDV')),
     (SELECT COUNT(*) FROM tenue.evenement_valeur_detail WHERE id_operation IS NOT NULL)),
  (N'résumés de séance des journées reprises',
     (SELECT COUNT(DISTINCT r.DateJournee) FROM AtlantisBeko.dbo.JourneeResume r WHERE EXISTS (SELECT 1 FROM AtlantisBeko.dbo.Journee j WHERE j.DateJournee = r.DateJournee)),
     (SELECT COUNT(*) FROM tenue.seance_resume)),
  (N'résumés de séance validés',
     (SELECT COUNT(DISTINCT r.DateJournee) FROM AtlantisBeko.dbo.JourneeResume r WHERE r.Etat = N'Validé' AND EXISTS (SELECT 1 FROM AtlantisBeko.dbo.Journee j WHERE j.DateJournee = r.DateJournee)),
     (SELECT COUNT(*) FROM tenue.seance_resume WHERE statut = N'VALIDE')),
  (N'lignes de résumé de séance',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.JourneeResume r WHERE EXISTS (SELECT 1 FROM AtlantisBeko.dbo.Journee j WHERE j.DateJournee = r.DateJournee)),
     (SELECT COUNT(*) FROM tenue.seance_resume_ligne)),
  (N'lignes de résumé : mêmes nombres, montants et nombres de clients',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.JourneeResume r WHERE EXISTS (SELECT 1 FROM AtlantisBeko.dbo.Journee j WHERE j.DateJournee = r.DateJournee)),
     (SELECT COUNT(*) FROM tenue.seance_resume_ligne l JOIN AtlantisBeko.dbo.JourneeResume r ON r.IdJourneeResume = l.legacy_id_atlantis
        JOIN tenue.seance_resume sr ON sr.id = l.id_seance_resume JOIN tenue.seance se ON se.id = sr.id_seance
      WHERE se.date_seance = r.DateJournee AND l.nombre = r.Valeur01 AND ISNULL(l.montant, -1) = ISNULL(r.Valeur02, -1)
        AND ISNULL(l.nombre_clients, -1) = ISNULL(TRY_CAST(r.Valeur03 AS INT), -1))),
  (N'états et messages de MailRapport → états ou modèles de courriel',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.MailRapport m WHERE m.CodeRapport <> 'MailDiffusion'),
     (SELECT COUNT(*) FROM (SELECT e.legacy_id_atlantis FROM reporting.etat e UNION SELECT mm.legacy_id_atlantis FROM reporting.mail_modele mm) x)),
  (N'paramètres d''état (couples état, nom distincts, états repris)',
     (SELECT COUNT(*) FROM (SELECT DISTINCT p.IdMailRapport, p.NomParametre FROM AtlantisBeko.dbo.MailRapportParametre p
                            JOIN AtlantisBeko.dbo.MailRapport m ON m.IdMailRapport = p.IdMailRapport
                            WHERE m.CodeRapport NOT IN ('MailDiffusion', 'MailExtranetInfos', 'MailExtranetCodeAcces', 'AnniversaireClient')) x),
     (SELECT COUNT(*) FROM reporting.etat_parametre)),
  (N'comptes du plan comptable', (SELECT COUNT(*) FROM AtlantisBeko.dbo.ComptaPlanComptable), (SELECT COUNT(*) FROM compta.compte_general WHERE legacy_table_atlantis = N'ComptaPlanComptable')),
  (N'comptes du plan comptable : même numéro, même type, même compte de rattachement',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.ComptaPlanComptable),
     (SELECT COUNT(*) FROM compta.compte_general c
        JOIN AtlantisBeko.dbo.ComptaPlanComptable p ON p.IdCompteGeneral = c.legacy_id_atlantis AND c.legacy_table_atlantis = N'ComptaPlanComptable'
        LEFT JOIN compta.compte_general r ON r.id = c.id_compte_rattache
      WHERE c.numero = LTRIM(RTRIM(p.NumeroCompte)) COLLATE DATABASE_DEFAULT
        AND c.type_compte = CASE p.TypeCompteGeneral WHEN 'Total' THEN N'TOTAL' ELSE N'DETAIL' END
        AND (ISNULL(r.legacy_id_atlantis, 0) = ISNULL(p.IdCompteRattache, 0) OR c.modifie_par = N'plan_comptable_beko_20261125'))),
  (N'alertes LAB-FT', (SELECT COUNT(*) FROM AtlantisBeko.dbo.LabFtAlerteEntite a WHERE ISNULL(a.IsDeleted, 0) = 0), (SELECT COUNT(*) FROM conformite.alerte WHERE legacy_id_atlantis IS NOT NULL)),
  (N'alertes LAB-FT : même client, objet retrouvé quand il n''est pas annulé dans Atlantis',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.LabFtAlerteEntite a WHERE ISNULL(a.IsDeleted, 0) = 0),
     (SELECT COUNT(*) FROM conformite.alerte b
        JOIN AtlantisBeko.dbo.LabFtAlerteEntite a ON a.IdLabFtAlerteEntite = b.legacy_id_atlantis
        JOIN referentiel.client c ON c.id = b.id_client AND c.legacy_id_atlantis = a.IdClient
        LEFT JOIN AtlantisBeko.dbo.Mouvement m ON a.Entite = 'Mouvement' AND m.IdMouvement = a.IdEntite
        LEFT JOIN AtlantisBeko.dbo.SouscriptionCompte sc ON a.Entite = 'Souscription' AND sc.IdSouscriptionCompte = a.IdEntite
        LEFT JOIN AtlantisBeko.dbo.Transfert t ON a.Entite = 'Transfert' AND t.IdTransfert = a.IdEntite
      WHERE IIF(b.id_entite IS NULL, 1, 0)
          = CASE a.Entite WHEN 'Mouvement' THEN IIF(m.IsDeleted = 1, 1, 0)
                          WHEN 'Souscription' THEN IIF(ISNULL(sc.IsDeleted, 0) = 1 OR sc.Etat = N'Annulé', 1, 0)
                          WHEN 'Transfert' THEN IIF(t.IsDeleted = 1 OR t.EtatTransfert = N'Annulé', 1, 0)
                          ELSE 0 END)),
  (N'comptes en gestion privée : même mode dans Beko',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.Compte c WHERE c.IsDeleted = 0 AND c.ModeGestion = '02' AND EXISTS (SELECT 1 FROM tenue.compte_titre ct WHERE ct.legacy_id_atlantis = c.IdCompte)),
     (SELECT COUNT(*) FROM tenue.compte_titre ct WHERE ct.mode_gestion = N'GESTION_PRIVEE')),
  (N'mandats de gestion repris d''Atlantis (aucun : Atlantis n''a pas de mandat)', 0, (SELECT COUNT(*) FROM gestion.mandat))
) v (objet, atlantis, beko);

-- A. Chaque ligne à rejouer est dans Beko, une seule fois, avec le même sens et le même montant ----------
DECLARE @a_especes INT = (
  SELECT COUNT(*)
  FROM AtlantisBeko.dbo.Mouvement m
  WHERE m.IsDeleted = 0 AND ISNULL(m.Origine, '') NOT IN ('REPORT', 'SOUSCRIPTION')
    AND (SELECT COUNT(*) FROM tenue.mouvement_especes b
         WHERE b.legacy_id_atlantis = m.IdMouvement
           AND b.montant = m.Montant AND b.sens = CASE m.Sens WHEN 'C' THEN N'CREDIT' ELSE N'DEBIT' END) <> 1);
DECLARE @a_titres INT = (
  SELECT COUNT(*)
  FROM AtlantisBeko.dbo.[Transaction] t
  WHERE t.IsDeleted = 0 AND t.Report = 0
    AND (SELECT COUNT(*) FROM tenue.mouvement_titre b
         WHERE b.legacy_id_atlantis = t.IdTransaction
           AND CASE b.sens WHEN N'CREDIT' THEN b.quantite ELSE -b.quantite END = ISNULL(t.QuantiteCreditee, 0) - ISNULL(t.QuantiteDebitee, 0)) <> 1);
DECLARE @a_trop INT =
    (SELECT COUNT(*) FROM tenue.mouvement_especes b WHERE b.legacy_id_atlantis IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM AtlantisBeko.dbo.Mouvement m WHERE m.IdMouvement = b.legacy_id_atlantis AND m.IsDeleted = 0 AND ISNULL(m.Origine, '') NOT IN ('REPORT', 'SOUSCRIPTION')))
  + (SELECT COUNT(*) FROM tenue.mouvement_titre b WHERE b.legacy_id_atlantis IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM AtlantisBeko.dbo.[Transaction] t WHERE t.IdTransaction = b.legacy_id_atlantis AND t.IsDeleted = 0 AND t.Report = 0));
DECLARE @a_sans_mouvement INT = (
  SELECT COUNT(*) FROM tenue.operation o
  WHERE o.statut = N'VALIDEE'
    AND NOT EXISTS (SELECT 1 FROM tenue.mouvement_especes m WHERE m.id_operation = o.id)
    AND NOT EXISTS (SELECT 1 FROM tenue.mouvement_titre m WHERE m.id_operation = o.id));

PRINT N'## A. Lignes rejouées (attendu : 0 partout)';
SELECT @a_especes AS mouvements_especes_absents_ou_differents, @a_titres AS transactions_titres_absentes_ou_differentes,
       @a_trop AS mouvements_beko_sans_ligne_atlantis, @a_sans_mouvement AS operations_sans_mouvement;
SET @erreurs += @a_especes + @a_titres + @a_trop + @a_sans_mouvement;

-- B. Soldes espèces -------------------------------------------------------------------------------------
SELECT c.IdCompte, ISNULL(c.SoldeApparent, 0) AS atlantis, ISNULL(c.SoldeDisponible, 0) AS atlantis_disponible,
       ISNULL((SELECT SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END)
               FROM tenue.compte_especes ce JOIN tenue.mouvement_especes m ON m.id_compte_especes = ce.id
               JOIN tenue.operation o ON o.id = m.id_operation
               JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
               WHERE ce.legacy_id_atlantis = c.IdCompte
                 -- La reprise seule : les mouvements saisis dans Beko depuis sont de l'exploitation.
                 AND (m.legacy_id_atlantis IS NOT NULL OR ty.code = N'REGUL_REPRISE')), 0) AS beko,
       ISNULL((SELECT SUM(k.montant_bloque) FROM tenue.compte_especes ce JOIN tenue.blocage_especes k ON k.id_compte_especes = ce.id AND k.actif = 1
               WHERE ce.legacy_id_atlantis = c.IdCompte), 0) AS beko_bloque
INTO #b
FROM AtlantisBeko.dbo.Compte c;

PRINT N'## B. Soldes espèces : mouvements Beko vs Compte.SoldeApparent (attendu : ecart = 0)';
SELECT COUNT(*) AS comptes_atlantis,
       SUM(CASE WHEN ABS(beko - atlantis) < 0.005 THEN 1 ELSE 0 END) AS egal,
       SUM(CASE WHEN ABS(beko - atlantis) >= 0.005 THEN 1 ELSE 0 END) AS ecart,
       CAST(SUM(atlantis) AS DECIMAL(20, 2)) AS total_atlantis, CAST(SUM(beko) AS DECIMAL(20, 2)) AS total_beko
FROM #b;
SET @erreurs += (SELECT COUNT(*) FROM #b WHERE ABS(beko - atlantis) >= 0.005);

-- Compte.SoldeDisponible n'est pas un contrôle : Atlantis le borne à zéro et le laisse parfois périmé
-- (disponible supérieur au solde). Beko calcule disponible = solde − blocages en attente.
PRINT N'## B bis. Disponible (information) : solde − blocages Beko vs Compte.SoldeDisponible';
SELECT COUNT(*) AS comptes_atlantis,
       SUM(CASE WHEN ABS(beko - beko_bloque - atlantis_disponible) < 0.005 THEN 1 ELSE 0 END) AS egal,
       SUM(CASE WHEN ABS(beko - beko_bloque - atlantis_disponible) >= 0.005 THEN 1 ELSE 0 END) AS ecart,
       SUM(CASE WHEN atlantis_disponible > atlantis + 0.005 THEN 1 ELSE 0 END) AS atlantis_disponible_superieur_au_solde,
       SUM(CASE WHEN beko_bloque > 0 THEN 1 ELSE 0 END) AS comptes_avec_blocage_beko
FROM #b;

-- C. Positions titres -----------------------------------------------------------------------------------
SELECT ISNULL(a.IdCompte, b.IdCompte) AS IdCompte, ISNULL(a.IdTitre, b.IdTitre) AS IdTitre, ISNULL(a.q, 0) AS atlantis, ISNULL(b.q, 0) AS beko
INTO #c
FROM (SELECT t.IdCompte, t.IdTitre, SUM(ISNULL(t.QuantiteCreditee, 0) - ISNULL(t.QuantiteDebitee, 0)) AS q
      FROM AtlantisBeko.dbo.[Transaction] t
      WHERE t.IsDeleted = 0 AND ((t.Report = 1 AND t.DateOperation = @an) OR (t.Report = 0 AND t.DateOperation >= @an))
      GROUP BY t.IdCompte, t.IdTitre) a
FULL JOIN (SELECT ct.legacy_id_atlantis AS IdCompte, ti.legacy_id_atlantis AS IdTitre, SUM(CASE m.sens WHEN N'CREDIT' THEN m.quantite ELSE -m.quantite END) AS q
           FROM tenue.mouvement_titre m
           JOIN tenue.compte_titre ct ON ct.id = m.id_compte_titre
           JOIN referentiel.titre ti ON ti.id = m.id_titre
           GROUP BY ct.legacy_id_atlantis, ti.legacy_id_atlantis) b ON b.IdCompte = a.IdCompte AND b.IdTitre = a.IdTitre;

PRINT N'## C. Positions titres : mouvements Beko vs position affichée par Atlantis (attendu : ecart = 0)';
SELECT COUNT(*) AS lignes_compte_titre,
       SUM(CASE WHEN atlantis <> 0 THEN 1 ELSE 0 END) AS lignes_non_nulles_atlantis,
       SUM(CASE WHEN beko = atlantis THEN 1 ELSE 0 END) AS egal,
       SUM(CASE WHEN beko <> atlantis THEN 1 ELSE 0 END) AS ecart,
       SUM(atlantis) AS total_atlantis, SUM(beko) AS total_beko
FROM #c;
SET @erreurs += (SELECT COUNT(*) FROM #c WHERE beko <> atlantis);

-- D. Tables de résultat = somme des mouvements ------------------------------------------------------------
DECLARE @d_position INT = (
  SELECT COUNT(*)
  FROM (SELECT m.id_compte_titre, m.id_titre, SUM(CASE m.sens WHEN N'CREDIT' THEN m.quantite ELSE -m.quantite END) AS q
        FROM tenue.mouvement_titre m GROUP BY m.id_compte_titre, m.id_titre) s
  FULL JOIN tenue.position p ON p.id_compte_titre = s.id_compte_titre AND p.id_titre = s.id_titre
  WHERE ISNULL(s.q, 0) <> ISNULL(p.quantite, 0) OR p.id IS NULL OR s.id_titre IS NULL);
DECLARE @d_solde INT = (
  SELECT COUNT(*)
  FROM tenue.compte_especes ce
  LEFT JOIN tenue.solde_especes s ON s.id_compte_especes = ce.id
  WHERE s.id IS NULL
     OR s.solde <> ISNULL((SELECT SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END) FROM tenue.mouvement_especes m WHERE m.id_compte_especes = ce.id), 0)
     OR s.montant_disponible <> s.solde - s.montant_bloque);

PRINT N'## D. tenue.position et tenue.solde_especes vs mouvements (attendu : 0)';
SELECT @d_position AS positions_differentes, @d_solde AS soldes_differents;
SET @erreurs += @d_position + @d_solde;

-- E. Régularisations et suspens ---------------------------------------------------------------------------
DECLARE @e INT = (
  SELECT COUNT(*)
  FROM tenue.operation o
  JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.code = N'REGUL_REPRISE'
  WHERE NOT EXISTS (SELECT 1 FROM tenue.rapprochement_suspens s
                    WHERE s.id_operation_regularisation = o.id AND s.origine = N'REPRISE_ATLANTIS'
                      -- ouvert, ou clos sur une décision de BEKO datée et motivée (42_decisions_beko.sql)
                      AND (s.statut = N'OUVERT'
                           OR (s.statut = N'CLOS' AND s.resolu_le IS NOT NULL AND s.modifie_par LIKE N'decision_beko%' AND s.commentaire LIKE N'%BEKO%')))
     OR o.id_seance <> (SELECT id FROM tenue.seance WHERE est_seance_reprise = 1));

PRINT N'## E. Régularisations de reprise';
SELECT COUNT(*) AS regularisations,
       SUM(CASE WHEN o.id_titre IS NULL THEN 1 ELSE 0 END) AS especes,
       SUM(CASE WHEN o.id_titre IS NOT NULL THEN 1 ELSE 0 END) AS titres,
       COUNT(DISTINCT o.id_compte_titre) AS comptes,
       (SELECT COUNT(*) FROM tenue.rapprochement_suspens WHERE statut = N'OUVERT') AS suspens_ouverts,
       (SELECT COUNT(*) FROM tenue.rapprochement_suspens WHERE statut = N'CLOS' AND modifie_par LIKE N'decision_beko%') AS suspens_clos_sur_decision_de_beko,
       @e AS regularisations_sans_suspens
FROM tenue.operation o
JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.code = N'REGUL_REPRISE';
SET @erreurs += @e;

-- Informations ------------------------------------------------------------------------------------------
PRINT N'## F. Séances (information)';
SELECT (SELECT COUNT(*) FROM tenue.operation o JOIN tenue.seance s ON s.id = o.id_seance WHERE s.est_seance_reprise = 0) AS operations_sur_leur_seance,
       (SELECT COUNT(*) FROM tenue.operation o JOIN tenue.seance s ON s.id = o.id_seance WHERE s.est_seance_reprise = 1 AND o.legacy_id_atlantis IS NOT NULL) AS operations_atlantis_sur_seance_de_reprise,
       (SELECT COUNT(*) FROM tenue.operation o JOIN tenue.seance s ON s.id = o.id_seance WHERE s.est_seance_reprise = 0 AND s.date_seance <> o.date_operation) AS date_operation_differente_de_la_seance,
       (SELECT COUNT(*) FROM tenue.mouvement_especes m JOIN tenue.operation o ON o.id = m.id_operation WHERE m.id_seance <> o.id_seance)
       + (SELECT COUNT(*) FROM tenue.mouvement_titre m JOIN tenue.operation o ON o.id = m.id_operation WHERE m.id_seance <> o.id_seance) AS mouvements_hors_seance_de_leur_operation;

PRINT N'## G. Points à faire revoir par BEKO (information)';
SELECT v.point, v.nombre
FROM (VALUES
  (N'comptes opérationnels portant une date de clôture', (SELECT COUNT(*) FROM tenue.compte_titre WHERE statut = N'OPERATIONNEL' AND date_cloture IS NOT NULL)),
  (N'comptes clôturés avec un solde espèces non nul', (SELECT COUNT(*) FROM tenue.compte_titre ct JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id JOIN tenue.solde_especes s ON s.id_compte_especes = ce.id WHERE ct.statut = N'CLOTURE' AND s.solde <> 0)),
  (N'comptes clôturés avec une position titres non nulle', (SELECT COUNT(DISTINCT ct.id) FROM tenue.compte_titre ct JOIN tenue.position p ON p.id_compte_titre = ct.id WHERE ct.statut = N'CLOTURE' AND p.quantite <> 0)),
  (N'comptes clôturés à la reprise sur décision de BEKO (42_decisions_beko.sql)', (SELECT COUNT(*) FROM tenue.compte_changement_statut WHERE cree_par LIKE N'decision_beko%')),
  (N'suspens de reprise clos sur décision de BEKO', (SELECT COUNT(*) FROM tenue.rapprochement_suspens WHERE statut = N'CLOS' AND modifie_par LIKE N'decision_beko%')),
  (N'suspens de reprise ouverts portant une réponse de BEKO, à trancher', (SELECT COUNT(*) FROM tenue.rapprochement_suspens WHERE statut = N'OUVERT' AND modifie_par LIKE N'decision_beko%')),
  (N'suspens de reprise ouverts sans réponse de BEKO', (SELECT COUNT(*) FROM tenue.rapprochement_suspens WHERE statut = N'OUVERT' AND modifie_par IS NULL)),
  (N'soldes espèces négatifs', (SELECT COUNT(*) FROM tenue.solde_especes WHERE solde < 0)),
  (N'comptes dont les blocages dépassent le solde (disponible négatif)', (SELECT COUNT(*) FROM tenue.solde_especes WHERE montant_disponible < 0 AND montant_bloque > 0)),
  (N'positions titres négatives', (SELECT COUNT(*) FROM tenue.position WHERE quantite < 0)),
  (N'demandes d''ouverture en cours, sans compte', (SELECT COUNT(*) FROM tenue.demande_ouverture_compte WHERE id_compte_titre IS NULL)),
  (N'attributions de profil reprises sans date de fin (dates Atlantis incohérentes)', (SELECT COUNT(*) FROM AtlantisBeko.dbo.UtilisateurProfil up WHERE up.IsDeleted = 0 AND ISNULL(up.DateFinIndeterminer, 0) = 0 AND up.DateValiditeFin < up.DateValiditeDebut)),
  (N'attributions de profil d''Atlantis fermées à la dernière journée d''Atlantis (44_utilisateurs_beko.sql)', (SELECT COUNT(*) FROM securite.utilisateur_profil WHERE legacy_id_atlantis IS NOT NULL AND modifie_par LIKE N'fiche_profils_beko%')),
  (N'utilisateurs portant un rôle du cahier des charges à l''ouverture (fiche de BEKO)', (SELECT COUNT(DISTINCT up.id_utilisateur) FROM securite.utilisateur_profil up JOIN securite.profil p ON p.id = up.id_profil JOIN securite.utilisateur u ON u.id = up.id_utilisateur WHERE p.legacy_id_atlantis IS NULL AND u.actif = 1 AND up.date_debut <= @ouverture AND (up.date_fin IS NULL OR up.date_fin >= @ouverture))),
  (N'utilisateurs de la fiche absents d''Atlantis, créés', (SELECT COUNT(*) FROM securite.utilisateur WHERE legacy_id_atlantis IS NULL AND cree_par LIKE N'fiche_profils_beko%')),
  (N'utilisateurs de la fiche inactifs dans Atlantis, réactivés', (SELECT COUNT(*) FROM securite.utilisateur WHERE legacy_id_atlantis IS NOT NULL AND actif = 1 AND modifie_par LIKE N'fiche_profils_beko%')),
  (N'utilisateurs actifs sans rôle à l''ouverture (absents de la fiche de BEKO : aucun droit)', (SELECT COUNT(*) FROM securite.utilisateur u WHERE u.actif = 1 AND NOT EXISTS (SELECT 1 FROM securite.utilisateur_profil up WHERE up.id_utilisateur = u.id AND up.date_debut <= @ouverture AND (up.date_fin IS NULL OR up.date_fin >= @ouverture)))),
  (N'rôles du cahier des charges sans aucun utilisateur à l''ouverture', (SELECT COUNT(*) FROM securite.profil p WHERE p.legacy_id_atlantis IS NULL AND p.extranet = 0 AND NOT EXISTS (SELECT 1 FROM securite.utilisateur_profil up JOIN securite.utilisateur u ON u.id = up.id_utilisateur WHERE up.id_profil = p.id AND u.actif = 1 AND up.date_debut <= @ouverture AND (up.date_fin IS NULL OR up.date_fin >= @ouverture)))),
  (N'utilisateurs portant à la fois un rôle de saisie (back office) et un rôle de validation (middle office)', (SELECT COUNT(*) FROM securite.utilisateur u WHERE u.actif = 1 AND (SELECT COUNT(DISTINCT p.code) FROM securite.utilisateur_profil up JOIN securite.profil p ON p.id = up.id_profil WHERE up.id_utilisateur = u.id AND p.code IN (N'BACK_OFFICE', N'MIDDLE_OFFICE') AND up.date_debut <= @ouverture AND (up.date_fin IS NULL OR up.date_fin >= @ouverture)) = 2)),
  (N'comptes non clôturés dont le gestionnaire n''a aucun rôle à l''ouverture', (SELECT COUNT(*) FROM tenue.compte_titre ct WHERE ct.statut <> N'CLOTURE' AND ct.id_gestionnaire IS NOT NULL AND NOT EXISTS (SELECT 1 FROM securite.utilisateur_profil up WHERE up.id_utilisateur = ct.id_gestionnaire AND up.date_debut <= @ouverture AND (up.date_fin IS NULL OR up.date_fin >= @ouverture)))),
  (N'lignes du barème de frais, grille de BEKO (43_bareme_beko.sql)', (SELECT COUNT(*) FROM referentiel.bareme_frais)),
  (N'lignes du barème dont la date d''effet n''est pas le jour d''ouverture', (SELECT COUNT(*) FROM referentiel.bareme_frais WHERE date_debut <> @ouverture)),
  (N'règles d''alerte paramétrables, annexe technique (attendu 144, 46_annexe_technique_beko.sql)', (SELECT COUNT(*) FROM referentiel.alerte_regle WHERE cree_par LIKE N'annexe_technique%')),
  (N'destinataires par règle d''alerte, annexe (attendu 247)', (SELECT COUNT(*) FROM referentiel.alerte_regle_destinataire d JOIN referentiel.alerte_regle r ON r.id = d.id_alerte_regle WHERE r.cree_par LIKE N'annexe_technique%')),
  (N'flux de fichiers catalogués, annexe (attendu 39)', (SELECT COUNT(*) FROM echange.flux_referentiel WHERE cree_par LIKE N'annexe_technique%')),
  (N'modes de détention, annexe (attendu 7)', (SELECT COUNT(*) FROM referentiel.mode_detention WHERE cree_par LIKE N'annexe_technique%')),
  (N'scénarios LAB-FT par défaut, annexe (attendu 4)', (SELECT COUNT(*) FROM conformite.scenario_alerte WHERE cree_par LIKE N'annexe_technique%')),
  (N'taux fiscaux chargés (TVA sur toute commission, IRCM sur les dividendes)', (SELECT COUNT(*) FROM referentiel.taux_fiscal)),
  (N'comptes non clôturés sans groupe de clients (le barème standard s''applique)', (SELECT COUNT(*) FROM tenue.compte_titre ct WHERE ct.statut <> N'CLOTURE' AND ct.id_groupe_client IS NULL)),
  (N'opérations validées par leur auteur (pas de quatre yeux dans Atlantis)', (SELECT COUNT(*) FROM tenue.operation o JOIN tenue.etape_validation e ON e.id_operation = o.id JOIN securite.utilisateur u ON u.id = e.valide_par WHERE u.login = o.cree_par)),
  (N'opérations dont l''auteur n''est pas un utilisateur connu', (SELECT COUNT(*) FROM tenue.operation WHERE cree_par LIKE N'atlantis:%')),
  (N'obligations dont la décote Atlantis n''est pas un nombre', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Obligation o JOIN referentiel.titre_obligataire ob ON ob.legacy_id_atlantis = o.IdObligation WHERE NULLIF(LTRIM(RTRIM(o.Decote)), '') IS NOT NULL AND ob.decote IS NULL)),
  (N'titres repris sans émetteur connu', (SELECT COUNT(*) FROM referentiel.titre WHERE id_emetteur IS NULL)),
  (N'obligations dont la valeur nominale amortie d''Atlantis est aberrante (mille milliards ou plus par titre) : non reprise',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.Obligation o JOIN referentiel.titre_obligataire ob ON ob.legacy_id_atlantis = o.IdObligation WHERE ABS(o.ValeurNominaleAmortie) >= 1000000000000)),
  (N'souscriptions dont le prix unitaire d''Atlantis est aberrant (mille milliards ou plus) : prix non repris',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.Souscription s JOIN marche.souscription so ON so.legacy_id_atlantis = s.IdSouscription WHERE ABS(s.Cours) >= 1000000000000)),
  (N'lignes de souscription restées « validées » dans Atlantis alors que leur transaction est annulée : non reprises',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.SouscriptionCompte c JOIN AtlantisBeko.dbo.Souscription s ON s.IdSouscription = c.IdSouscription
      WHERE ISNULL(c.IsDeleted, 0) = 0 AND c.Etat = N'Validé' AND ISNULL(s.IsDeleted, 0) = 0 AND s.Etat <> N'Annulé'
        AND NOT EXISTS (SELECT 1 FROM AtlantisBeko.dbo.[Transaction] x WHERE x.Origine = 'SOUSCRIPTION' AND x.IdOrigine = c.IdSouscriptionCompte AND x.IsDeleted = 0 AND x.Report = 0))),
  (N'types d''opération Atlantis portant le code d''un autre type (repris une seule fois)',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.TypeMouvement t WHERE EXISTS (SELECT 1 FROM AtlantisBeko.dbo.TypeMouvement d WHERE LTRIM(RTRIM(d.Code)) = LTRIM(RTRIM(t.Code)) AND d.IdTypeMouvement < t.IdTypeMouvement))),
  (N'types d''opération repris qu''aucune opération n''utilise',
     (SELECT COUNT(*) FROM referentiel.type_operation ty WHERE ty.legacy_table_atlantis = N'TypeMouvement' AND NOT EXISTS (SELECT 1 FROM tenue.operation o WHERE o.id_type_operation = ty.id))),
  (N'émissions d''actions en attente dans Atlantis (TitreEmission) : non reprises, la table Beko n''a pas d''état',
     (SELECT COUNT(*) FROM AtlantisBeko.dbo.TitreEmission e WHERE ISNULL(e.IsDeleted, 0) = 0 AND e.Etat NOT IN ('Validé', 'Annulé'))),
  (N'émissions d''actions reprises sans leur numéro, leur libellé ni leur validation (pas de colonne dans Beko)',
     (SELECT COUNT(*) FROM referentiel.titre_emission)),
  (N'comptes avec une banque mais sans numéro de compte bancaire (banque non reprise)', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Compte c JOIN tenue.compte_titre ct ON ct.legacy_id_atlantis = c.IdCompte WHERE c.IdBanque > 0 AND NOT EXISTS (SELECT 1 FROM tenue.compte_bancaire_client b WHERE b.id_compte_titre = ct.id))),
  (N'positions non nulles sans prix de revient (entrées par régularisation, sans prix)', (SELECT COUNT(*) FROM tenue.position WHERE quantite > 0 AND cmp IS NULL)),
  (N'profils repris d''Atlantis sans aucun droit', (SELECT COUNT(*) FROM securite.profil p WHERE p.legacy_id_atlantis IS NOT NULL AND NOT EXISTS (SELECT 1 FROM securite.profil_fonctionnalite pf WHERE pf.id_profil = p.id))),
  (N'rôles du cahier des charges sans droit : la matrice des droits est à produire en conception (EXF-022)', (SELECT COUNT(*) FROM securite.profil p WHERE p.legacy_id_atlantis IS NULL AND NOT EXISTS (SELECT 1 FROM securite.profil_fonctionnalite pf WHERE pf.id_profil = p.id))),
  (N'droits Atlantis sur une fonctionnalité qui n''existe plus (écartés)', (SELECT COUNT(*) FROM AtlantisBeko.dbo.ProfilFonctionnalite pf WHERE NOT EXISTS (SELECT 1 FROM AtlantisBeko.dbo.Fonctionnalite f WHERE f.Code = pf.CodeFonctionnalite))),
  (N'contrôles à quatre yeux désactivés dans les paramètres Atlantis', (SELECT COUNT(*) FROM referentiel.parametre WHERE code LIKE N'VALIDATION_4_YEUX%' AND valeur = N'NON')),
  (N'paramètres d''alerte adressés à une messagerie Gmail', (SELECT COUNT(*) FROM referentiel.parametre WHERE valeur LIKE N'%@gmail.com')),
  (N'plages d''adresses autorisées reprises (réseau local actuel, à confirmer)', (SELECT COUNT(*) FROM securite.plage_adresse_autorisee WHERE actif = 1)),
  (N'allocations de profil d''investissement écartées (profil inexistant)', (SELECT COUNT(*) FROM AtlantisBeko.par.ProfilDinvestissementParametre a WHERE a.IsDeleted = 0) - (SELECT COUNT(*) FROM referentiel.profil_investissement_allocation)),
  (N'alertes LAB-FT jamais traitées dans Atlantis, reprises « nouvelles »', (SELECT COUNT(*) FROM conformite.alerte WHERE statut = N'NOUVELLE' AND legacy_id_atlantis IS NOT NULL)),
  (N'alertes « opération occasionnelle » nées d''une simple modification de la fiche client', (SELECT COUNT(*) FROM conformite.alerte WHERE type_alerte = N'OPERATION_OCCASIONNELLE' AND type_entite = N'CLIENT' AND libelle = N'Modification du client')),
  (N'alertes LAB-FT dont l''objet est annulé dans Atlantis (gardées sans objet)', (SELECT COUNT(*) FROM conformite.alerte WHERE id_entite IS NULL AND legacy_id_atlantis IS NOT NULL)),
  (N'types d''opération qui doivent produire une écriture et n''ont pas de schéma comptable', (SELECT COUNT(*) FROM compta.v_type_operation_sans_schema)),
  (N'comptes du plan de BEKO (Sage), actifs', (SELECT COUNT(*) FROM compta.compte_general WHERE actif = 1)),
  (N'comptes de l''essai d''Atlantis absents du plan de BEKO, désactivés', (SELECT COUNT(*) FROM compta.compte_general WHERE legacy_table_atlantis = N'ComptaPlanComptable' AND actif = 0)),
  (N'journaux sans compte de contrepartie, à désigner par la comptabilité', (SELECT COUNT(*) FROM compta.journal WHERE type_journal IN (N'CAISSE', N'BANQUE') AND id_compte_general_contrepartie IS NULL)),
  (N'comptes en gestion privée, repris sans mandat (réponse de BEKO à Q-27 : ce n''est pas la gestion sous mandat)', (SELECT COUNT(*) FROM tenue.compte_titre ct WHERE ct.mode_gestion = N'GESTION_PRIVEE')),
  (N'comptes en gestion privée sans gestionnaire désigné', (SELECT COUNT(*) FROM tenue.compte_titre ct WHERE ct.mode_gestion = N'GESTION_PRIVEE' AND ct.id_gestionnaire IS NULL)),
  (N'comptes en gestion privée non marqués « compte sensible »', (SELECT COUNT(*) FROM tenue.compte_titre ct WHERE ct.mode_gestion = N'GESTION_PRIVEE' AND ct.compte_sensible = 0)),
  (N'comptes portant un taux de gestion sous mandat dans Atlantis : à classer par BEKO dans l''un des trois modes', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Compte c JOIN tenue.compte_titre ct ON ct.legacy_id_atlantis = c.IdCompte WHERE ISNULL(c.TauxGestionSousMandat, 0) <> 0)),
  (N'comptes en gestion libre portant un taux de gestion sous mandat dans Atlantis', (SELECT COUNT(*) FROM AtlantisBeko.dbo.Compte c JOIN tenue.compte_titre ct ON ct.legacy_id_atlantis = c.IdCompte WHERE c.ModeGestion = '01' AND ISNULL(c.TauxGestionSousMandat, 0) <> 0)),
  (N'fonds repris comme instruments, sans ordre, sans cours ni valeur liquidative ; aucun n''est inscrit comme fonds géré',
     (SELECT COUNT(*) FROM referentiel.titre_opcvm o WHERE o.id_opcvm IS NULL
        AND NOT EXISTS (SELECT 1 FROM tenue.mouvement_titre m WHERE m.id_titre = o.id_titre)
        AND NOT EXISTS (SELECT 1 FROM referentiel.valeur_liquidative v WHERE v.id_titre = o.id_titre))),
  (N'simulations dont le compte n''est pas repris', (SELECT COUNT(*) FROM valorisation.simulation WHERE id_compte_titre IS NULL)),
  (N'historique des fiches : changements repris (valeur avant / après)', (SELECT COUNT(*) FROM securite.historique_modification)),
  (N'historique des fiches : enregistrements Atlantis portant au moins un changement', (SELECT COUNT(*) FROM securite.evenement_audit WHERE legacy_id_atlantis IS NULL AND detail LIKE N'%reprise de l''historique Atlantis%')),
  (N'historique des fiches : valeurs d''un ancien référentiel, gardées entre crochets', (SELECT COUNT(*) FROM securite.historique_modification WHERE valeur_avant LIKE N'[[]Atlantis : %' OR valeur_apres LIKE N'[[]Atlantis : %')),
  (N'historique des fiches : changements rattachés à la fiche, faute de ligne Beko', (SELECT COUNT(*) FROM securite.historique_modification WHERE colonne LIKE N'%.%')),
  (N'historique des fiches : enregistrements sans utilisateur connu', (SELECT COUNT(*) FROM securite.evenement_audit WHERE legacy_id_atlantis IS NULL AND detail LIKE N'%reprise de l''historique Atlantis%' AND id_utilisateur IS NULL))
) v (point, nombre);

IF @erreurs > 0
BEGIN
  RAISERROR(N'REPRISE NON CONFORME : %d écart(s) sur les contrôles bloquants A à E.', 16, 1, @erreurs);
  RETURN;
END;

PRINT N'REPRISE CONFORME : contrôles A à E sans écart.';
