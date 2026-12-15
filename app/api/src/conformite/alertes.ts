import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { deposerConfidentiel, type Depot } from '../documents/documents.js';
import { ErreurMetier } from '../erreurs.js';
import { exigerUtilisateur } from '../marche/operations.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore, notifier } from '../noyau/notifications.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';

/**
 * Corbeille d'alertes LAB-FT (EXF-242, Q-16) : chaque alerte passe de NOUVELLE à AFFECTEE (une personne en est
 * chargée), EN_ANALYSE (notes versées au dossier), puis CLASSEE (sans suite) ou DECLAREE (déclaration de soupçon).
 * Une alerte close se rouvre en analyse. Chaque geste s'inscrit au dossier (`conformite.alerte_traitement`, en ajout
 * seul) et au journal d'audit. Les alertes reprises d'Atlantis sans objet se classent en une fois, avec un motif.
 */

export const STATUTS = ['NOUVELLE', 'AFFECTEE', 'EN_ANALYSE', 'CLASSEE', 'DECLAREE'] as const;
export type StatutAlerte = (typeof STATUTS)[number];
export const DECISIONS = ['CLASSEMENT', 'DECLARATION'] as const;
export const DROIT_TRAITER = 'CONFORMITE.ALERTES.TRAITER';
export const CLASSEMENT_MAX = 1000;

const OUVERTES = `a.statut IN (N'NOUVELLE', N'AFFECTEE', N'EN_ANALYSE')`;

export interface FiltreAlertes {
  page: number;
  statut?: StatutAlerte | 'OUVERTES';
  type?: string;
  recherche?: string;
  du?: string;
  au?: string;
  aMoi?: boolean;
  sansObjet?: boolean;
  reprises?: boolean;
}

/** Libellé de l'objet qui a levé l'alerte : numéro de l'opération, de la ligne de souscription ou du transfert. */
const OBJET = `
  CASE a.type_entite
    WHEN N'OPERATION' THEN (SELECT o.numero FROM tenue.operation o WHERE o.id = a.id_entite)
    WHEN N'SOUSCRIPTION_LIGNE' THEN (SELECT sl.numero FROM marche.souscription_ligne sl WHERE sl.id = a.id_entite)
    WHEN N'TRANSFERT_TITRE' THEN (SELECT tt.numero FROM marche.transfert_titre tt WHERE tt.id = a.id_entite)
    WHEN N'CLIENT' THEN t.code
  END`;

const COLONNES = `
  CAST(a.id AS INT) AS id, CONVERT(CHAR(19), a.date_alerte, 126) + 'Z' AS date, a.type_alerte AS type,
  ISNULL(lv.libelle, a.type_alerte) AS typeLibelle, a.libelle, a.statut, a.type_entite AS typeObjet,
  CAST(a.id_entite AS INT) AS idObjet, ${OBJET} AS objet,
  CAST(cl.id AS INT) AS idClient, t.code AS codeClient,
  CASE WHEN cl.id IS NULL THEN NULL WHEN ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END AS nomClient,
  CAST(a.affecte_a AS INT) AS idAffecte, LTRIM(CONCAT(u.prenom, N' ', u.nom)) AS affecteA,
  CAST(CASE WHEN a.affecte_a = @lecteur THEN 1 ELSE 0 END AS BIT) AS aMoi,
  CONVERT(CHAR(19), a.cloturee_le, 126) + 'Z' AS clotureeLe,
  CAST(CASE WHEN a.legacy_id_atlantis IS NULL THEN 0 ELSE 1 END AS BIT) AS reprise,
  s.code AS scenario`;

const DEPUIS = `
  FROM conformite.alerte a
  LEFT JOIN referentiel.client cl ON cl.id = a.id_client
  LEFT JOIN referentiel.tiers t ON t.id = cl.id_tiers
  LEFT JOIN securite.utilisateur u ON u.id = a.affecte_a
  LEFT JOIN conformite.scenario_alerte s ON s.id = a.id_scenario_alerte
  LEFT JOIN referentiel.liste_valeur lv ON lv.code_domaine = N'TYPE_ALERTE_LABFT' AND lv.code = a.type_alerte`;

const FILTRE = `
  (@statut IS NULL OR (@statut = N'OUVERTES' AND ${OUVERTES}) OR a.statut = @statut)
  AND (@type IS NULL OR a.type_alerte = @type)
  AND (@du IS NULL OR a.date_alerte >= @du)
  AND (@au IS NULL OR a.date_alerte < DATEADD(DAY, 1, @au))
  AND (@aMoi = 0 OR a.affecte_a = @lecteur)
  AND (@sansObjet = 0 OR (a.type_entite <> N'CLIENT' AND a.id_entite IS NULL))
  AND (@reprises IS NULL OR (@reprises = 1 AND a.legacy_id_atlantis IS NOT NULL) OR (@reprises = 0 AND a.legacy_id_atlantis IS NULL))
  AND (@motif IS NULL OR t.code LIKE @motif ESCAPE N'\\' OR a.libelle LIKE @motif ESCAPE N'\\'
       OR (${clientVisible('cl')} AND t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\')
       OR (a.type_entite = N'OPERATION' AND EXISTS (SELECT 1 FROM tenue.operation o WHERE o.id = a.id_entite AND o.numero LIKE @motif ESCAPE N'\\')))`;

const avecFiltre = (r: sql.Request, l: Lecteur, f: Omit<FiltreAlertes, 'page'>) => avecLecteur(r, l)
  .input('statut', sql.NVarChar(32), f.statut ?? null)
  .input('type', sql.NVarChar(64), f.type ?? null)
  .input('du', sql.Date, f.du ?? null)
  .input('au', sql.Date, f.au ?? null)
  .input('aMoi', sql.Bit, Boolean(f.aMoi))
  .input('sansObjet', sql.Bit, Boolean(f.sansObjet))
  .input('reprises', sql.Bit, f.reprises ?? null)
  .input('motif', sql.NVarChar(200), contient(f.recherche));

export async function compteurs(ex: Executant, idUtilisateur: number) {
  const r = await requete(ex).input('u', sql.BigInt, idUtilisateur).query(`
    SELECT a.statut, COUNT(*) AS n, SUM(CASE WHEN a.affecte_a = @u THEN 1 ELSE 0 END) AS aMoi
    FROM conformite.alerte a GROUP BY a.statut;
    SELECT COUNT(*) AS n FROM conformite.alerte a WHERE ${OUVERTES} AND a.type_entite <> N'CLIENT' AND a.id_entite IS NULL;`);
  const [parStatut, sansObjet] = r.recordsets as unknown as Record<string, unknown>[][];
  const statuts = Object.fromEntries(STATUTS.map((s) => [s, 0])) as Record<StatutAlerte, number>;
  let aMoi = 0;
  for (const l of parStatut!) {
    statuts[l.statut as StatutAlerte] = Number(l.n);
    if (l.statut !== 'CLASSEE' && l.statut !== 'DECLAREE') aMoi += Number(l.aMoi);
  }
  return {
    statuts, ouvertes: statuts.NOUVELLE + statuts.AFFECTEE + statuts.EN_ANALYSE, aMoi, sansObjet: Number(sansObjet![0]!.n),
  };
}

export async function options(ex: Executant) {
  const r = await requete(ex).input('droit', sql.NVarChar(128), DROIT_TRAITER).query(`
    SELECT code, libelle FROM referentiel.liste_valeur WHERE code_domaine = N'TYPE_ALERTE_LABFT' ORDER BY COALESCE(ordre, 2147483647), libelle;
    SELECT DISTINCT CAST(u.id AS INT) AS id, u.login, LTRIM(CONCAT(u.prenom, N' ', u.nom)) AS nom
    FROM securite.utilisateur u
    JOIN securite.utilisateur_profil up ON up.id_utilisateur = u.id
      AND up.date_debut <= CAST(GETDATE() AS DATE) AND (up.date_fin IS NULL OR up.date_fin >= CAST(GETDATE() AS DATE))
    JOIN securite.profil_fonctionnalite pf ON pf.id_profil = up.id_profil AND pf.autorise = 1
    JOIN securite.fonctionnalite f ON f.id = pf.id_fonctionnalite AND f.code = @droit
    WHERE u.actif = 1 AND (u.date_fin_validite IS NULL OR u.date_fin_validite >= CAST(GETDATE() AS DATE))
    ORDER BY nom;`);
  const [types, traiteurs] = r.recordsets as unknown as Record<string, unknown>[][];
  return { types: types as { code: string; libelle: string }[], traiteurs: traiteurs as { id: number; login: string; nom: string }[] };
}

export async function lister(ex: Executant, l: Lecteur, f: FiltreAlertes) {
  const r = await avecFiltre(requete(ex), l, f)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT ${COLONNES} ${DEPUIS}
      WHERE ${FILTRE}
      ORDER BY a.date_alerte DESC, a.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY;
      SELECT COUNT(*) AS total ${DEPUIS} WHERE ${FILTRE};`);
  const [lignes, total] = r.recordsets as unknown as Record<string, unknown>[][];
  return { ...decouper(lignes!.map((x) => ({ ...x, reprise: Boolean(x.reprise), aMoi: Boolean(x.aMoi) }))), total: Number(total![0]!.total) };
}

/** Alertes ouvertes du filtre, pour le classement en une fois (au plus CLASSEMENT_MAX). */
export async function ouvertesDuFiltre(ex: Executant, l: Lecteur, f: Omit<FiltreAlertes, 'page'>) {
  const r = await avecFiltre(requete(ex), l, f).input('max', sql.Int, CLASSEMENT_MAX + 1).query(`
    SELECT TOP (@max) CAST(a.id AS INT) AS id ${DEPUIS} WHERE ${FILTRE} AND ${OUVERTES} ORDER BY a.id`);
  const ids = (r.recordset as { id: number }[]).map((x) => x.id);
  return { ids: ids.slice(0, CLASSEMENT_MAX), tronque: ids.length > CLASSEMENT_MAX };
}

export async function fiche(ex: Executant, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT ${COLONNES}, a.description, CAST(a.id_seance AS INT) AS idSeance,
           (SELECT ${jour('se.date_seance', 'x')} FROM tenue.seance se WHERE se.id = a.id_seance) AS dateSeance,
           s.libelle AS libelleScenario, s.montant_seuil AS seuil, s.periode_jours AS periodeJours, s.nombre_operations AS nombreOperations,
           CAST(CASE WHEN cl.id IS NULL THEN 1 WHEN ${clientVisible('cl')} THEN 1 ELSE 0 END AS BIT) AS clientVisible,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM referentiel.client_kyc k WHERE k.id_client = cl.id AND (k.ppe = 1 OR k.proche_ppe = 1)) THEN 1 ELSE 0 END AS BIT) AS ppe
    ${DEPUIS} WHERE a.id = @id;
    SELECT CAST(tr.id AS INT) AS id, tr.action, tr.commentaire, tr.decision, CAST(tr.id_document AS INT) AS idDocument,
           doc.nom_fichier AS nomDocument, CAST(doc.taille AS INT) AS tailleDocument,
           CONVERT(CHAR(19), tr.date_traitement, 126) + 'Z' AS le, ut.login, LTRIM(CONCAT(ut.prenom, N' ', ut.nom)) AS nom
    FROM conformite.alerte_traitement tr JOIN securite.utilisateur ut ON ut.id = tr.utilisateur
    LEFT JOIN referentiel.document doc ON doc.id = tr.id_document
    WHERE tr.id_alerte = @id ORDER BY tr.date_traitement, tr.id;
    SELECT o.numero, ty.code AS type, ty.libelle AS libelleType, ty.sens_especes AS sens, o.montant_net AS montant, ce.code_devise AS devise,
           ${jour('o.date_operation', 'dateOperation')}, o.statut, o.libelle, ct.numero AS compte, rg.mode_reglement AS modeReglement,
           rg.origine_fonds AS origineFonds
    FROM conformite.alerte a
    JOIN tenue.operation o ON a.type_entite = N'OPERATION' AND o.id = a.id_entite
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    LEFT JOIN tenue.compte_especes ce ON ce.id = o.id_compte_especes
    LEFT JOIN tenue.operation_reglement rg ON rg.id_operation = o.id
    WHERE a.id = @id;
    SELECT TOP (10) CAST(b.id AS INT) AS id, CONVERT(CHAR(19), b.date_alerte, 126) + 'Z' AS date, ISNULL(lv.libelle, b.type_alerte) AS typeLibelle, b.statut
    FROM conformite.alerte a JOIN conformite.alerte b ON b.id_client = a.id_client AND b.id <> a.id
    LEFT JOIN referentiel.liste_valeur lv ON lv.code_domaine = N'TYPE_ALERTE_LABFT' AND lv.code = b.type_alerte
    WHERE a.id = @id ORDER BY b.date_alerte DESC;
    SELECT COUNT(*) AS n FROM conformite.alerte a JOIN conformite.alerte b ON b.id_client = a.id_client WHERE a.id = @id;
    SELECT TOP (1) CAST(d.id AS INT) AS id, d.reference, d.statut, CONVERT(CHAR(10), d.date_declaration, 23) AS dateDeclaration
    FROM conformite.declaration_soupcon d WHERE d.id_alerte = @id ORDER BY CASE WHEN d.statut = N'ANNULEE' THEN 1 ELSE 0 END, d.id DESC;`);
  const [entete, dossier, operation, autres, total, declaration] = r.recordsets as unknown as Record<string, unknown>[][];
  const a = entete![0];
  if (!a) throw new ErreurMetier(404, 'ALERTE_INCONNUE', 'Alerte introuvable.');
  const op = operation![0];
  return {
    alerte: {
      ...a, reprise: Boolean(a.reprise), aMoi: Boolean(a.aMoi), clientVisible: Boolean(a.clientVisible), ppe: Boolean(a.ppe),
      seuil: a.seuil == null ? null : Number(a.seuil),
    },
    operation: op ? { ...op, montant: Number(op.montant) } : null,
    dossier: dossier!,
    autresAlertes: { lignes: autres!, total: Math.max(0, Number(total![0]!.n) - 1) },
    declaration: (declaration![0] ?? null) as { id: number; reference: string; statut: string; dateDeclaration: string | null } | null,
  };
}

interface EtatAlerte { id: number; statut: StatutAlerte; affecteA: number | null; type: string }

async function lireVerrou(tx: sql.Transaction, id: number): Promise<EtatAlerte> {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT CAST(id AS INT) AS id, statut, CAST(affecte_a AS INT) AS affecteA, type_alerte AS type
    FROM conformite.alerte WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  const a = r.recordset[0] as EtatAlerte | undefined;
  if (!a) throw new ErreurMetier(404, 'ALERTE_INCONNUE', 'Alerte introuvable.');
  return a;
}

const close = (s: StatutAlerte) => s === 'CLASSEE' || s === 'DECLAREE';

async function tracer(
  tx: sql.Transaction, auteur: Auteur, idAlerte: number, action: string, commentaire: string | null, decision: string | null = null,
  idDocument: number | null = null,
) {
  await requete(tx).input('a', sql.BigInt, idAlerte).input('action', sql.NVarChar(32), action)
    .input('commentaire', sql.NVarChar(sql.MAX), commentaire).input('decision', sql.NVarChar(32), decision)
    .input('doc', sql.BigInt, idDocument).input('u', sql.BigInt, exigerUtilisateur(auteur)).query(`
      INSERT INTO conformite.alerte_traitement (id_alerte, action, commentaire, decision, id_document, utilisateur)
      VALUES (@a, @action, @commentaire, @decision, @doc, @u)`);
}

async function poser(tx: sql.Transaction, auteur: Auteur, id: number, statut: StatutAlerte, affecteA: number | null) {
  await requete(tx).input('id', sql.BigInt, id).input('statut', sql.NVarChar(32), statut).input('u', sql.BigInt, affecteA)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE conformite.alerte
      SET statut = @statut,
          affecte_a = @u,
          affecte_le = CASE WHEN @u IS NULL THEN NULL WHEN affecte_a = @u THEN affecte_le ELSE SYSUTCDATETIME() END,
          cloturee_le = CASE WHEN @statut IN (N'CLASSEE', N'DECLAREE') THEN SYSUTCDATETIME() ELSE NULL END,
          modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
}

async function journaliser(tx: sql.Transaction, auteur: Auteur, id: number, action: string, detail: Record<string, unknown>) {
  await auditer(tx, { idUtilisateur: auteur.id, action, entite: 'conformite.alerte', idEntite: id, idConnexion: auteur.idConnexion, detail });
}

async function exigerTraiteur(tx: sql.Transaction, idUtilisateur: number) {
  const r = await requete(tx).input('u', sql.BigInt, idUtilisateur).input('droit', sql.NVarChar(128), DROIT_TRAITER).query(`
    SELECT TOP (1) LTRIM(CONCAT(u.prenom, N' ', u.nom)) AS nom, u.login FROM securite.utilisateur u
    WHERE u.id = @u AND u.actif = 1 AND EXISTS (
      SELECT 1 FROM securite.utilisateur_profil up
      JOIN securite.profil_fonctionnalite pf ON pf.id_profil = up.id_profil AND pf.autorise = 1
      JOIN securite.fonctionnalite f ON f.id = pf.id_fonctionnalite AND f.code = @droit
      WHERE up.id_utilisateur = u.id AND up.date_debut <= CAST(GETDATE() AS DATE) AND (up.date_fin IS NULL OR up.date_fin >= CAST(GETDATE() AS DATE)))`);
  const u = r.recordset[0] as { nom: string; login: string } | undefined;
  if (!u) throw new ErreurMetier(400, 'AFFECTATION_IMPOSSIBLE', 'Cette personne ne traite pas les alertes LAB-FT : elle n’a pas le droit de les traiter.');
  return u;
}

/** Confie l'alerte à une personne qui traite les alertes ; elle la reçoit dans sa cloche. */
export async function affecter(tx: sql.Transaction, auteur: Auteur, id: number, idUtilisateur: number, commentaire: string | null) {
  exigerUtilisateur(auteur);
  const a = await lireVerrou(tx, id);
  if (close(a.statut)) throw new ErreurMetier(409, 'ALERTE_CLOSE', 'L’alerte est close : rouvrez-la avant de la confier.');
  if (a.affecteA === idUtilisateur) throw new ErreurMetier(409, 'DEJA_AFFECTEE', 'L’alerte est déjà confiée à cette personne.');
  const u = await exigerTraiteur(tx, idUtilisateur);
  await poser(tx, auteur, id, a.statut === 'EN_ANALYSE' ? 'EN_ANALYSE' : 'AFFECTEE', idUtilisateur);
  await tracer(tx, auteur, id, 'AFFECTATION', [`Confiée à ${u.nom || u.login}`, commentaire].filter(Boolean).join(' : '));
  if (idUtilisateur !== auteur.id) {
    await notifier(tx, { idUtilisateur }, {
      objet: 'ALERTE_LABFT', id, nature: 'A_TRAITER', titre: 'Alerte LAB-FT à analyser', message: commentaire,
    }, {}, auteur.login);
  }
  await journaliser(tx, auteur, id, 'ALERTE_LABFT_AFFECTEE', { a: u.login, ...(commentaire ? { commentaire } : {}) });
  return { id, statut: a.statut === 'EN_ANALYSE' ? 'EN_ANALYSE' : 'AFFECTEE' };
}

/** Note d'analyse versée au dossier. Une alerte nouvelle est d'abord prise en charge par son auteur. */
export async function analyser(tx: sql.Transaction, auteur: Auteur, id: number, note: string) {
  const moi = exigerUtilisateur(auteur);
  const a = await lireVerrou(tx, id);
  if (close(a.statut)) throw new ErreurMetier(409, 'ALERTE_CLOSE', 'L’alerte est close : rouvrez-la pour compléter son dossier.');
  if (a.affecteA !== null && a.affecteA !== moi) {
    throw new ErreurMetier(403, 'ALERTE_AFFECTEE_AILLEURS', 'L’alerte est confiée à une autre personne : elle seule l’analyse, sauf à vous la confier.');
  }
  if (a.affecteA === null) await tracer(tx, auteur, id, 'AFFECTATION', 'Prise en charge');
  await poser(tx, auteur, id, 'EN_ANALYSE', moi);
  await tracer(tx, auteur, id, 'ANALYSE', note);
  await journaliser(tx, auteur, id, 'ALERTE_LABFT_ANALYSEE', {});
  return { id, statut: 'EN_ANALYSE' as const };
}

/** Pièce versée au dossier (relevé, justificatif, échange avec le client…), aux mêmes conditions qu'une note d'analyse. */
export async function verserPiece(
  tx: sql.Transaction, auteur: Auteur, depot: Depot, id: number, m: { nomFichier: string; observations: string | null }, contenu: Buffer,
) {
  const moi = exigerUtilisateur(auteur);
  const a = await lireVerrou(tx, id);
  if (close(a.statut)) throw new ErreurMetier(409, 'ALERTE_CLOSE', 'L’alerte est close : rouvrez-la pour compléter son dossier.');
  if (a.affecteA !== null && a.affecteA !== moi) {
    throw new ErreurMetier(403, 'ALERTE_AFFECTEE_AILLEURS', 'L’alerte est confiée à une autre personne : elle seule complète son dossier, sauf à vous la confier.');
  }
  const p = await deposerConfidentiel(tx, auteur, depot, { typeEntite: 'ALERTE_LABFT', idEntite: id, ...m }, contenu);
  if (a.affecteA === null) await tracer(tx, auteur, id, 'AFFECTATION', 'Prise en charge');
  await poser(tx, auteur, id, 'EN_ANALYSE', moi);
  await tracer(tx, auteur, id, 'PIECE', m.observations ?? p.nom, null, p.id);
  await journaliser(tx, auteur, id, 'ALERTE_LABFT_PIECE', { document: p.id, nom: p.nom });
  return { id, idDocument: p.id, nom: p.nom, statut: 'EN_ANALYSE' as const };
}

/** Classement sans suite ou déclaration de soupçon : la décision clôt l'alerte. */
export async function decider(tx: sql.Transaction, auteur: Auteur, id: number, decision: (typeof DECISIONS)[number], motif: string) {
  const moi = exigerUtilisateur(auteur);
  const a = await lireVerrou(tx, id);
  if (close(a.statut)) throw new ErreurMetier(409, 'ALERTE_CLOSE', 'L’alerte est déjà close.');
  if (a.affecteA !== null && a.affecteA !== moi) {
    throw new ErreurMetier(403, 'ALERTE_AFFECTEE_AILLEURS', 'L’alerte est confiée à une autre personne : elle seule décide, sauf à vous la confier.');
  }
  if (a.affecteA === null) await tracer(tx, auteur, id, 'AFFECTATION', 'Prise en charge');
  const statut: StatutAlerte = decision === 'DECLARATION' ? 'DECLAREE' : 'CLASSEE';
  await poser(tx, auteur, id, statut, moi);
  await tracer(tx, auteur, id, 'DECISION', motif, decision);
  await clore(tx, 'ALERTE_LABFT', id);
  await journaliser(tx, auteur, id, decision === 'DECLARATION' ? 'ALERTE_LABFT_DECLAREE' : 'ALERTE_LABFT_CLASSEE', { motif });
  return { id, statut };
}

/** Une alerte close repart en analyse, chez la personne qui la rouvre. */
export async function rouvrir(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const moi = exigerUtilisateur(auteur);
  const a = await lireVerrou(tx, id);
  if (!close(a.statut)) throw new ErreurMetier(409, 'ALERTE_OUVERTE', 'L’alerte n’est pas close.');
  await poser(tx, auteur, id, 'EN_ANALYSE', moi);
  await tracer(tx, auteur, id, 'REOUVERTURE', motif);
  await journaliser(tx, auteur, id, 'ALERTE_LABFT_ROUVERTE', { motif, statutPrecedent: a.statut });
  return { id, statut: 'EN_ANALYSE' as const };
}

/**
 * Classement en une fois (Q-16) : alertes ouvertes que personne d'autre n'a prises en charge. Si l'une d'elles a été
 * close ou confiée ailleurs depuis que l'écran l'a montrée, rien n'est classé.
 */
export async function classerEnMasse(tx: sql.Transaction, auteur: Auteur, ids: number[], motif: string) {
  const moi = exigerUtilisateur(auteur);
  const uniques = [...new Set(ids)];
  if (!uniques.length) throw new ErreurMetier(400, 'AUCUNE_ALERTE', 'Aucune alerte à classer.');
  if (uniques.length > CLASSEMENT_MAX) throw new ErreurMetier(400, 'TROP_D_ALERTES', `Au plus ${CLASSEMENT_MAX} alertes à la fois.`);
  const r = await requete(tx).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(uniques)).input('moi', sql.BigInt, moi).query(`
    SELECT CAST(a.id AS INT) AS id, a.statut, CAST(a.affecte_a AS INT) AS affecteA
    FROM conformite.alerte a WITH (UPDLOCK, HOLDLOCK)
    WHERE a.id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
  const lues = r.recordset as { id: number; statut: StatutAlerte; affecteA: number | null }[];
  const refus = [
    ...uniques.filter((id) => !lues.some((x) => x.id === id)).map((id) => `n° ${id} introuvable`),
    ...lues.filter((x) => close(x.statut)).map((x) => `n° ${x.id} déjà close`),
    ...lues.filter((x) => !close(x.statut) && x.affecteA !== null && x.affecteA !== moi).map((x) => `n° ${x.id} confiée à une autre personne`),
  ];
  if (refus.length) {
    throw new ErreurMetier(409, 'CLASSEMENT_IMPOSSIBLE', `Classement refusé : ${refus.slice(0, 5).join(', ')}${refus.length > 5 ? '…' : ''}. La corbeille a changé : actualisez-la.`);
  }
  await requete(tx).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(uniques)).input('moi', sql.BigInt, moi)
    .input('motif', sql.NVarChar(sql.MAX), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @cibles TABLE (id BIGINT PRIMARY KEY, nouvelle BIT);
      INSERT INTO @cibles SELECT a.id, CASE WHEN a.affecte_a IS NULL THEN 1 ELSE 0 END
      FROM conformite.alerte a WHERE a.id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids));
      INSERT INTO conformite.alerte_traitement (id_alerte, action, commentaire, decision, utilisateur)
      SELECT id, N'AFFECTATION', N'Prise en charge pour un classement groupé', NULL, @moi FROM @cibles WHERE nouvelle = 1;
      INSERT INTO conformite.alerte_traitement (id_alerte, action, commentaire, decision, utilisateur)
      SELECT id, N'DECISION', @motif, N'CLASSEMENT', @moi FROM @cibles;
      UPDATE a SET statut = N'CLASSEE', affecte_a = @moi, affecte_le = COALESCE(a.affecte_le, SYSUTCDATETIME()),
                   cloturee_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      FROM conformite.alerte a JOIN @cibles c ON c.id = a.id;
      UPDATE n SET traitee_le = SYSUTCDATETIME()
      FROM securite.notification n JOIN @cibles c ON c.id = n.id_entite
      WHERE n.type_entite = N'ALERTE_LABFT' AND n.nature = N'A_TRAITER' AND n.traitee_le IS NULL;`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'ALERTES_LABFT_CLASSEES', entite: 'conformite.alerte', idConnexion: auteur.idConnexion,
    detail: { nombre: uniques.length, motif, ids: uniques.length <= 200 ? uniques : undefined, premier: Math.min(...uniques), dernier: Math.max(...uniques) },
  });
  return { classees: uniques.length };
}
