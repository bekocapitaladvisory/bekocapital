import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe, joursOuvresEntre } from '../noyau/calendrier.js';
import { montantEnLettres } from '../noyau/lettres.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import {
  annulerMouvement, rejeterMouvement, saisirMouvement, validationPossible, validerMouvement,
} from './mouvementsEspeces.js';
import { joursFeries } from './seance.js';

/**
 * Ordres de virement bancaire (EXF-146, RGM-034) : la société vire, depuis l'un de ses comptes bancaires, des fonds de
 * clients vers leur compte bancaire (RIB), par exemple les dividendes et intérêts encaissés pour eux.
 * Chaque ligne de l'ordre est un retrait par virement (RTL), saisi et réservé avec l'ordre : l'ordre se valide, se
 * rejette ou s'annule d'un bloc, ses retraits avec lui ; à la dernière validation, chaque compte est débité et sa pièce
 * passée par le circuit des retraits. Validé, l'ordre s'édite pour la banque, puis se déclare exécuté.
 * ALR-026 : un ordre validé non exécuté au-delà de deux jours ouvrés est signalé.
 */
export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'EXECUTEE', 'ANNULEE'] as const;
export type OngletOrdre = (typeof ONGLETS)[number];

const PREFIXE = 'OVB';
const TYPE_RETRAIT = 'RTL';
const MODE_VIREMENT = 'VIR';
/** ALR-026 : délai d'exécution bancaire, en jours ouvrés. */
export const DELAI_EXECUTION = 2;

export interface LigneOrdre {
  idCompteTitre: number;
  idCompteBancaireClient: number;
  montant: number;
}

export interface SaisieOrdre {
  idCompteBancaireEtablissement: number;
  libelle: string;
  dateValeur: string;
  periodeDebut: string | null;
  periodeFin: string | null;
  lignes: LigneOrdre[];
}

export interface FiltreOrdres {
  onglet: OngletOrdre;
  recherche?: string;
  page: number;
}

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

// ---------------------------------------------------------------------------------------------------------------
// Lecture

/** Séance ouverte et comptes bancaires de la société utilisables : actifs, en francs CFA, avec compte général. */
export async function optionsSaisie(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE';
    SELECT CAST(b.id AS INT) AS id, b.numero_compte AS numeroCompte, b.iban, COALESCE(s.sigle, s.raison_sociale) AS banque,
           cg.numero AS compteGeneral
    FROM referentiel.compte_bancaire_etablissement b
    JOIN referentiel.societe s ON s.id = b.id_societe
    LEFT JOIN compta.compte_general cg ON cg.id = b.id_compte_general
    WHERE b.actif = 1 AND b.code_devise = N'XAF'
    ORDER BY banque, b.numero_compte;`);
  const [seance, comptes] = r.recordsets as unknown as [
    { id: number; dateSeance: string }[],
    { id: number; numeroCompte: string; iban: string | null; banque: string; compteGeneral: string | null }[],
  ];
  return { seance: seance[0] ?? null, comptesBancaires: comptes };
}

/** Comptes bancaires (RIB) actifs du client, pour une ligne d'ordre. */
export async function ribsDuCompte(ex: Executant, l: Lecteur, idCompteTitre: number) {
  const r = await avecLecteur(requete(ex), l).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT CAST(b.id AS INT) AS id, COALESCE(s.sigle, s.raison_sociale) AS banque, b.agence_bancaire AS agence,
           b.numero_compte AS numeroCompte, b.iban, b.usage
    FROM tenue.compte_bancaire_client b
    JOIN tenue.compte_titre ct ON ct.id = b.id_compte_titre
    LEFT JOIN referentiel.societe s ON s.id = b.id_societe
    WHERE b.id_compte_titre = @ct AND b.actif = 1 AND ${compteVisible('ct')}
    ORDER BY CASE WHEN b.usage IS NULL THEN 0 ELSE 1 END, b.id`);
  return r.recordset as { id: number; banque: string | null; agence: string | null; numeroCompte: string; iban: string | null; usage: string | null }[];
}

/** Visible si le lecteur voit tous les comptes de l'ordre. */
const ORDRE_VISIBLE = `NOT EXISTS (
  SELECT 1 FROM tenue.ordre_virement_bancaire_ligne lv
  JOIN tenue.operation ov ON ov.id = lv.id_operation
  JOIN tenue.compte_titre ctv ON ctv.id = ov.id_compte_titre
  WHERE lv.id_ordre_virement_bancaire = o.id AND NOT ${compteVisible('ctv')})`;

const LISTE = `
  SELECT CAST(o.id AS INT) AS id, o.numero, o.statut, ${jour('o.date_operation', 'dateOperation')},
         ${jour('o.periode_debut', 'periodeDebut')}, ${jour('o.periode_fin', 'periodeFin')},
         o.montant_total AS montant, o.cree_par AS saisiPar,
         CONVERT(CHAR(19), o.valide_le, 126) AS valideLe, CONCAT(uv.prenom, N' ', uv.nom) AS validePar,
         CAST(b.id AS INT) AS idCompteBancaire, COALESCE(sb.sigle, sb.raison_sociale) AS banque, sb.raison_sociale AS banqueRaison,
         b.numero_compte AS compteBancaire, b.iban AS ibanBancaire,
         (SELECT TOP 1 op.libelle FROM tenue.ordre_virement_bancaire_ligne l JOIN tenue.operation op ON op.id = l.id_operation
          WHERE l.id_ordre_virement_bancaire = o.id ORDER BY l.id) AS libelleLigne,
         (SELECT COUNT(*) FROM tenue.ordre_virement_bancaire_ligne l WHERE l.id_ordre_virement_bancaire = o.id) AS lignes
  FROM tenue.ordre_virement_bancaire o
  JOIN referentiel.compte_bancaire_etablissement b ON b.id = o.id_compte_bancaire_etablissement
  JOIN referentiel.societe sb ON sb.id = b.id_societe
  LEFT JOIN securite.utilisateur uv ON uv.id = o.valide_par`;

/** Le libellé de l'ordre est celui de ses retraits, préfixe retiré. */
const libelleOrdre = (libelleLigne: string | null, numero: string) =>
  (libelleLigne ?? '').replace(new RegExp(`\\s*\\(ordre ${numero}\\)$`), '') || null;

/** valide_le est en UTC : le jour de validation se lit dans le fuseau de la société, comme « aujourd'hui ». */
const jourValidation = (utc: string) => jourDe(new Date(`${utc}Z`));

async function enAttenteExecution(ex: Executant, lignes: Record<string, unknown>[]) {
  const validees = lignes.filter((x) => x.statut === 'VALIDEE' && x.valideLe);
  if (!validees.length) return () => null;
  const plusAncien = validees.map((x) => jourValidation(x.valideLe as string)).sort()[0]!;
  const feries = new Set((await joursFeries(ex, plusAncien)).keys());
  const aujourdhui = jourDe(new Date());
  return (x: Record<string, unknown>) =>
    x.statut === 'VALIDEE' && x.valideLe ? joursOuvresEntre(jourValidation(x.valideLe as string), aujourdhui, feries) : null;
}

const versLigne = (x: Record<string, unknown>, attente: (x: Record<string, unknown>) => number | null) => {
  const jours = attente(x);
  return {
    ...x,
    montant: Number(x.montant),
    lignes: Number(x.lignes),
    libelle: libelleOrdre(x.libelleLigne as string | null, x.numero as string),
    libelleLigne: undefined,
    validePar: (x.validePar as string | null)?.trim() || null,
    joursAttente: jours,
    alerteExecution: jours != null && jours > DELAI_EXECUTION,
  };
};

export async function listerOrdres(ex: Executant, l: Lecteur, f: FiltreOrdres) {
  const r = await avecLecteur(requete(ex), l)
    .input('onglet', sql.NVarChar(32), f.onglet)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
      WHERE o.statut = @onglet AND ${ORDRE_VISIBLE}
        AND (@motif IS NULL OR o.numero LIKE @motif ESCAPE N'\\' OR b.numero_compte LIKE @motif ESCAPE N'\\'
             OR sb.sigle LIKE @motif ESCAPE N'\\' OR sb.raison_sociale LIKE @motif ESCAPE N'\\'
             OR EXISTS (SELECT 1 FROM tenue.ordre_virement_bancaire_ligne l
                        JOIN tenue.operation op ON op.id = l.id_operation
                        JOIN tenue.compte_titre ct ON ct.id = op.id_compte_titre
                        LEFT JOIN referentiel.client c ON c.id = ct.id_client
                        LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
                        WHERE l.id_ordre_virement_bancaire = o.id
                          AND (ct.numero LIKE @motif ESCAPE N'\\' OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
                               OR op.libelle LIKE @motif ESCAPE N'\\')))
      ORDER BY o.date_operation DESC, o.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  const attente = await enAttenteExecution(ex, r.recordset);
  return decouper(r.recordset.map((x) => versLigne(x, attente)));
}

export async function compteursOrdres(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT o.statut AS onglet, COUNT(*) AS n FROM tenue.ordre_virement_bancaire o WHERE ${ORDRE_VISIBLE} GROUP BY o.statut;
    SELECT CONVERT(CHAR(19), o.valide_le, 126) AS le FROM tenue.ordre_virement_bancaire o
    WHERE o.statut = N'VALIDEE' AND o.valide_le IS NOT NULL AND ${ORDRE_VISIBLE};`);
  const [compte, validees] = r.recordsets as unknown as [{ onglet: string; n: number }[], { le: string }[]];
  const n = Object.fromEntries(compte.map((x) => [x.onglet, Number(x.n)]));
  let enRetard = 0;
  if (validees.length) {
    const jours = validees.map((x) => jourValidation(x.le));
    const feries = new Set((await joursFeries(ex, [...jours].sort()[0]!)).keys());
    const aujourdhui = jourDe(new Date());
    enRetard = jours.filter((j) => joursOuvresEntre(j, aujourdhui, feries) > DELAI_EXECUTION).length;
  }
  return { ...(Object.fromEntries(ONGLETS.map((s) => [s, n[s] ?? 0])) as Record<OngletOrdre, number>), enRetard };
}

async function lignesDeLOrdre(ex: Executant, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CAST(l.id AS INT) AS id, CAST(op.id AS INT) AS idOperation, op.numero AS numeroOperation, op.statut,
           op.cree_par AS saisiPar, l.montant,
           CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, t.nom_ou_raison_sociale AS client,
           CAST(cbc.id AS INT) AS idCompteBancaireClient, COALESCE(sc.sigle, sc.raison_sociale) AS banque,
           sc.raison_sociale AS banqueRaison, cbc.agence_bancaire AS agence, cbc.numero_compte AS rib, cbc.iban,
           (SELECT COUNT(*) FROM tenue.etape_validation e WHERE e.id_operation = op.id AND e.statut <> N'SANS_OBJET') AS niveaux,
           (SELECT COUNT(*) FROM tenue.etape_validation e WHERE e.id_operation = op.id AND e.statut = N'VALIDEE') AS niveauxValides,
           (SELECT TOP 1 e.motif FROM tenue.etape_validation e WHERE e.id_operation = op.id AND e.statut = N'REJETEE'
            ORDER BY e.niveau DESC) AS motifRejet,
           (SELECT TOP 1 en.numero FROM compta.ecriture_entete en WHERE en.id_operation = op.id ORDER BY en.id) AS piece
    FROM tenue.ordre_virement_bancaire_ligne l
    JOIN tenue.operation op ON op.id = l.id_operation
    JOIN tenue.compte_titre ct ON ct.id = op.id_compte_titre
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    LEFT JOIN tenue.compte_bancaire_client cbc ON cbc.id = l.id_compte_bancaire_client
    LEFT JOIN referentiel.societe sc ON sc.id = cbc.id_societe
    WHERE l.id_ordre_virement_bancaire = @id
    ORDER BY l.id`);
  return r.recordset.map((x) => ({
    ...x, montant: Number(x.montant), niveaux: Number(x.niveaux), niveauxValides: Number(x.niveauxValides),
  })) as {
    id: number; idOperation: number; numeroOperation: string; statut: string; saisiPar: string; montant: number;
    idCompteTitre: number; compte: string; client: string | null; idCompteBancaireClient: number | null;
    banque: string | null; banqueRaison: string | null; agence: string | null; rib: string | null; iban: string | null;
    niveaux: number; niveauxValides: number; motifRejet: string | null; piece: string | null;
  }[];
}

async function lireOrdre(ex: Executant, l: Lecteur, id: number, verrou = false) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    ${LISTE.replace('FROM tenue.ordre_virement_bancaire o', `FROM tenue.ordre_virement_bancaire o ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}`)}
    WHERE o.id = @id AND ${ORDRE_VISIBLE}`);
  const x = r.recordset[0];
  if (!x) throw new ErreurMetier(404, 'ORDRE_INCONNU', 'Ordre de virement introuvable.');
  return versLigne(x, await enAttenteExecution(ex, [x])) as ReturnType<typeof versLigne> & {
    id: number; numero: string; statut: OngletOrdre; saisiPar: string; dateOperation: string; montant: number;
  };
}

/** Fiche : en-tête, lignes et leurs retraits, historique, et ce que le lecteur peut faire. */
export async function ficheOrdre(ex: Executant, l: Lecteur, id: number) {
  const ordre = await lireOrdre(ex, l, id);
  const lignes = await lignesDeLOrdre(ex, id);
  const h = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CONVERT(CHAR(19), j.survenu_le, 126) AS le, j.action, u.login, CONCAT(u.prenom, N' ', u.nom) AS nom, j.detail
    FROM securite.evenement_audit j LEFT JOIN securite.utilisateur u ON u.id = j.id_utilisateur
    WHERE j.entite = N'tenue.ordre_virement_bancaire' AND j.id_entite = @id ORDER BY j.id`);
  const enAttente = lignes.find((x) => x.statut === 'EN_ATTENTE');
  const validation = ordre.statut === 'EN_ATTENTE' && enAttente
    ? await validationPossible(ex, l, enAttente.idOperation)
    : { possible: null, refus: null };
  return {
    ordre: { ...ordre, montantEnLettres: montantEnLettres(ordre.montant) },
    lignes,
    historique: h.recordset.map((x) => ({
      ...x, nom: (x.nom as string | null)?.trim() || null, detail: x.detail ? JSON.parse(x.detail as string) : null,
    })),
    validation,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Saisie

async function controlerCompteBancaire(ex: Executant, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT actif, code_devise AS devise, id_compte_general AS compteGeneral, CAST(id_societe AS INT) AS idSociete
    FROM referentiel.compte_bancaire_etablissement WHERE id = @id`);
  const b = r.recordset[0] as { actif: boolean; devise: string; compteGeneral: number | null; idSociete: number } | undefined;
  if (!b || !b.actif) throw new ErreurMetier(400, 'BANQUE_INCONNUE', 'Compte bancaire de la société inconnu ou désactivé.');
  if (b.devise !== 'XAF') throw new ErreurMetier(400, 'DEVISE_INCOMPATIBLE', 'Le compte bancaire doit être en francs CFA.');
  if (b.compteGeneral == null) {
    throw new ErreurMetier(409, 'BANQUE_SANS_COMPTE_GENERAL',
      'Ce compte bancaire n’a pas de compte général : la comptabilité doit le renseigner (Paramètres SDB).');
  }
  return b.idSociete;
}

async function controlerRib(ex: Executant, ligne: LigneOrdre) {
  const r = await requete(ex).input('id', sql.BigInt, ligne.idCompteBancaireClient).input('ct', sql.BigInt, ligne.idCompteTitre)
    .query(`SELECT 1 FROM tenue.compte_bancaire_client WHERE id = @id AND id_compte_titre = @ct AND actif = 1`);
  if (!r.recordset.length) {
    throw new ErreurMetier(400, 'RIB_INCONNU', 'Le compte bancaire du bénéficiaire n’appartient pas à ce compte client, ou il est désactivé.');
  }
}

export async function saisirOrdre(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieOrdre) {
  const idUtilisateur = exigerUtilisateur(auteur);
  if (s.periodeDebut && s.periodeFin && s.periodeDebut > s.periodeFin) {
    throw new ErreurMetier(400, 'PERIODE_INVALIDE', 'La période commence après sa fin.');
  }
  const idBanque = await controlerCompteBancaire(tx, s.idCompteBancaireEtablissement);
  const seance = await requete(tx).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const ouverte = seance.recordset[0] as { id: number; dateSeance: string } | undefined;
  if (!ouverte) throw new ErreurMetier(409, 'SEANCE_FERMEE', 'Aucune séance ouverte : aucune saisie n’est possible (RGM-015).');

  const numero = await prochainNumero(tx, PREFIXE, Number(ouverte.dateSeance.slice(0, 4)), auteur.login);
  const libelle = `${s.libelle} (ordre ${numero})`.slice(0, 255);
  const retraits: { idOperation: number; ligne: LigneOrdre }[] = [];
  for (const [i, ligne] of s.lignes.entries()) {
    try {
      await controlerRib(tx, ligne);
      const m = await saisirMouvement(tx, auteur, l, {
        type: TYPE_RETRAIT, idCompteTitre: ligne.idCompteTitre, montant: ligne.montant, modeReglement: MODE_VIREMENT,
        numeroCheque: null, idBanque, origineFonds: null,
        numeroPiece: numero, libelle, dateValeur: s.dateValeur,
      }, null);
      await requete(tx).input('op', sql.BigInt, m.id).input('rib', sql.BigInt, ligne.idCompteBancaireClient)
        .input('auteur', sql.NVarChar(128), auteur.login).query(`
          UPDATE tenue.operation_reglement SET id_compte_bancaire_client = @rib, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
          WHERE id_operation = @op`);
      retraits.push({ idOperation: m.id, ligne });
    } catch (e) {
      if (e instanceof ErreurMetier) throw new ErreurMetier(e.statut, e.code, `Ligne ${i + 1} : ${e.message}`, e.details);
      throw e;
    }
  }
  const total = s.lignes.reduce((t, x) => t + x.montant, 0);

  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('dop', sql.Date, ouverte.dateSeance)
    .input('cbe', sql.BigInt, s.idCompteBancaireEtablissement)
    .input('du', sql.Date, s.periodeDebut)
    .input('au', sql.Date, s.periodeFin)
    .input('m', sql.Decimal(18, 4), total)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.ordre_virement_bancaire (numero, date_operation, id_compte_bancaire_etablissement, periode_debut,
                                                 periode_fin, montant_total, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, @dop, @cbe, @du, @au, @m, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  for (const r of retraits) {
    await requete(tx).input('ordre', sql.BigInt, id).input('op', sql.BigInt, r.idOperation)
      .input('rib', sql.BigInt, r.ligne.idCompteBancaireClient).input('m', sql.Decimal(18, 4), r.ligne.montant)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.ordre_virement_bancaire_ligne (id_ordre_virement_bancaire, id_operation, id_compte_bancaire_client, montant, cree_par)
        VALUES (@ordre, @op, @rib, @m, @auteur)`);
  }
  await auditer(tx, {
    idUtilisateur, action: 'ORDRE_VIREMENT_SAISI', entite: 'tenue.ordre_virement_bancaire', idEntite: id, idSeance: ouverte.id,
    idConnexion: auteur.idConnexion, detail: { numero, montant: total, lignes: s.lignes.length },
  });
  return { id, numero, statut: 'EN_ATTENTE' as const };
}

// ---------------------------------------------------------------------------------------------------------------
// Circuit

const surChaqueLigne = async <T>(lignes: { numeroOperation: string }[], action: (i: number) => Promise<T>) => {
  const r: T[] = [];
  for (const [i, ligne] of lignes.entries()) {
    try {
      r.push(await action(i));
    } catch (e) {
      if (e instanceof ErreurMetier) throw new ErreurMetier(e.statut, e.code, `${ligne.numeroOperation} : ${e.message}`, e.details);
      throw e;
    }
  }
  return r;
};

async function majStatut(tx: sql.Transaction, id: number, statut: OngletOrdre, auteur: Auteur, valide = false) {
  await requete(tx).input('id', sql.BigInt, id).input('statut', sql.NVarChar(32), statut).input('u', sql.BigInt, auteur.id)
    .input('valide', sql.Bit, valide).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.ordre_virement_bancaire
      SET statut = @statut, valide_par = CASE WHEN @valide = 1 THEN @u ELSE valide_par END,
          valide_le = CASE WHEN @valide = 1 THEN SYSUTCDATETIME() ELSE valide_le END,
          modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
}

/** Valide le niveau en attente de chaque retrait de l'ordre ; l'ordre est validé quand tous le sont. */
export async function validerOrdre(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const ordre = await lireOrdre(tx, l, id, true);
  if (ordre.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'ORDRE_NON_MODIFIABLE', 'L’ordre n’est pas en attente de validation.');
  const enAttente = (await lignesDeLOrdre(tx, id)).filter((x) => x.statut === 'EN_ATTENTE');
  const resultats = await surChaqueLigne(enAttente, (i) => validerMouvement(tx, auteur, l, enAttente[i]!.idOperation, true));
  const valide = (await lignesDeLOrdre(tx, id)).every((x) => x.statut === 'VALIDEE');
  if (valide) await majStatut(tx, id, 'VALIDEE', auteur, true);
  await auditer(tx, {
    idUtilisateur, action: valide ? 'ORDRE_VIREMENT_VALIDE' : 'ORDRE_VIREMENT_NIVEAU_VALIDE', entite: 'tenue.ordre_virement_bancaire',
    idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: ordre.numero, niveau: resultats[0]?.niveau ?? null, pieces: resultats.map((x) => x.piece).filter(Boolean) },
  });
  return { id, numero: ordre.numero, statut: valide ? ('VALIDEE' as const) : ('EN_ATTENTE' as const) };
}

/** Rejet motivé : chaque retrait revient à l'auteur et libère sa réservation. Impossible dès qu'un retrait est passé. */
export async function rejeterOrdre(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const ordre = await lireOrdre(tx, l, id, true);
  if (ordre.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'ORDRE_NON_MODIFIABLE', 'L’ordre n’est pas en attente de validation.');
  const lignes = await lignesDeLOrdre(tx, id);
  if (lignes.some((x) => x.statut === 'VALIDEE')) {
    throw new ErreurMetier(409, 'ORDRE_ENTAME', 'Une partie des retraits est déjà passée au compte : l’ordre ne se rejette plus.');
  }
  const enAttente = lignes.filter((x) => x.statut === 'EN_ATTENTE');
  await surChaqueLigne(enAttente, (i) => rejeterMouvement(tx, auteur, l, enAttente[i]!.idOperation, motif, true));
  await majStatut(tx, id, 'REJETEE', auteur);
  await auditer(tx, {
    idUtilisateur, action: 'ORDRE_VIREMENT_REJETE', entite: 'tenue.ordre_virement_bancaire', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: ordre.numero, motif },
  });
  return { id, numero: ordre.numero, statut: 'REJETEE' as const };
}

/** Annulation par l'auteur d'un ordre rejeté, ou en attente sans aucune validation : ses retraits sont annulés. */
export async function annulerOrdre(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const ordre = await lireOrdre(tx, l, id, true);
  if (ordre.saisiPar !== auteur.login) throw new ErreurMetier(403, 'ANNULATION_INTERDITE', 'Seul l’auteur de l’ordre l’annule.');
  const lignes = await lignesDeLOrdre(tx, id);
  const entame = lignes.some((x) => x.niveauxValides > 0 && x.statut !== 'REJETEE');
  if (ordre.statut !== 'REJETEE' && !(ordre.statut === 'EN_ATTENTE' && !entame)) {
    throw new ErreurMetier(409, 'ORDRE_NON_MODIFIABLE', 'Seul un ordre rejeté, ou en attente sans aucune validation, s’annule.');
  }
  const aAnnuler = lignes.filter((x) => x.statut !== 'ANNULEE');
  await surChaqueLigne(aAnnuler, (i) =>
    annulerMouvement(tx, auteur, l, aAnnuler[i]!.idOperation, `Annulation de l’ordre de virement ${ordre.numero} : ${motif}`.slice(0, 500), true));
  await majStatut(tx, id, 'ANNULEE', auteur);
  await auditer(tx, {
    idUtilisateur, action: 'ORDRE_VIREMENT_ANNULE', entite: 'tenue.ordre_virement_bancaire', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: ordre.numero, motif },
  });
  return { id, numero: ordre.numero, statut: 'ANNULEE' as const };
}

/** La banque a exécuté l'ordre validé : date d'exécution et référence de la banque, tracées. */
export async function executerOrdre(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, e: { dateExecution: string; reference: string | null },
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const ordre = await lireOrdre(tx, l, id, true);
  if (ordre.statut !== 'VALIDEE') throw new ErreurMetier(409, 'ORDRE_NON_MODIFIABLE', 'Seul un ordre validé se déclare exécuté.');
  if (e.dateExecution < ordre.dateOperation) {
    throw new ErreurMetier(400, 'DATE_EXECUTION_INVALIDE', 'La date d’exécution précède la date de l’ordre.');
  }
  if (e.dateExecution > jourDe(new Date())) throw new ErreurMetier(400, 'DATE_EXECUTION_INVALIDE', 'La date d’exécution est dans le futur.');
  await majStatut(tx, id, 'EXECUTEE', auteur);
  await auditer(tx, {
    idUtilisateur, action: 'ORDRE_VIREMENT_EXECUTE', entite: 'tenue.ordre_virement_bancaire', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: ordre.numero, dateExecution: e.dateExecution, reference: e.reference },
  });
  return { id, numero: ordre.numero, statut: 'EXECUTEE' as const };
}

/** Tirage de l'ordre pour la banque, tracé : seul un ordre validé ou exécuté s'édite. */
export async function editerOrdre(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const ordre = await lireOrdre(tx, l, id);
  if (ordre.statut !== 'VALIDEE' && ordre.statut !== 'EXECUTEE') {
    throw new ErreurMetier(409, 'ORDRE_NON_VALIDE', 'Seul un ordre validé s’édite pour la banque.');
  }
  await auditer(tx, {
    idUtilisateur, action: 'ORDRE_VIREMENT_EDITE', entite: 'tenue.ordre_virement_bancaire', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: ordre.numero },
  });
  return { id, numero: ordre.numero };
}
