import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { archiverFichier, contenuVerifie, type Depot } from '../documents/documents.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { versXlsx, type CelluleXlsx } from '../noyau/xlsx.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { inserer, mettreAJour, tracerModification } from '../referentiel/ecriture.js';
import { auditer, historiser } from '../securite/depot.js';
import { AUTRE } from '../tenue/mouvementsEspeces.js';
import { TYPE_VCC } from '../tenue/virementsInternes.js';
import { COMPOSANTES } from './ecritures.js';

/**
 * Module comptable (EXF-250, EXF-251, RGM-075 ; Q-14, Q-15, Q-87). Les pièces des opérations naissent validées avec
 * elles (ecritures.ts) ; ce module les présente, ajoute les pièces manuelles de la comptabilité (brouillon, validation
 * par un second utilisateur, contre-passation), tient le plan de comptes, les journaux, les schémas datés et les
 * périodes, et remet à Sage Saari des lots d'écritures validées en fichier Excel. Une pièce exportée est figée.
 */

export const STATUTS_PIECE = ['BROUILLON', 'VALIDEE', 'EXPORTEE'] as const;
export const ORIGINES = ['OPERATION', 'MANUELLE'] as const;
export const TYPES_JOURNAL = ['ACHAT', 'VENTE', 'BANQUE', 'CAISSE', 'OPERATIONS_DIVERSES', 'PAIE', 'A_NOUVEAUX'] as const;
/** Journal des à-nouveaux (Q-88) : ses pièces reprennent des soldes que Sage tient déjà, elles ne lui sont pas remises. */
export const JOURNAL_A_NOUVEAUX = 'A_NOUVEAUX';
const EXPORTABLE = (e: string) =>
  `NOT EXISTS (SELECT 1 FROM compta.journal jx WHERE jx.id = ${e}.id_journal AND jx.type_journal = N'${JOURNAL_A_NOUVEAUX}')`;
export const STATUTS_LOT = ['EN_ATTENTE', 'VALIDE', 'ANNULE'] as const;
export const TYPES_COMPTE = ['DETAIL', 'TOTAL'] as const;
export { COMPOSANTES };

const PREFIXE_PIECE = 'ECR';
const PREFIXE_BROUILLON = 'BRO';
const PREFIXE_LOT = 'EXP';
/** Longueurs des champs de Sage 100 Comptabilité : code journal, n° de pièce, référence, libellé d'écriture. */
const SAGE = { journal: 6, piece: 13, reference: 17, libelle: 35 } as const;

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

const veille = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const arrondi = (v: number) => Math.round(v * 10_000) / 10_000;

// ---------------------------------------------------------------------------------------------------------------
// Tableau de bord

export async function compteurs(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT (SELECT COUNT(*) FROM compta.ecriture_entete WHERE statut = N'BROUILLON') AS brouillons,
           (SELECT COUNT(*) FROM compta.ecriture_entete e WHERE e.statut = N'VALIDEE' AND ${EXPORTABLE('e')}) AS aExporter,
           (SELECT COUNT(*) FROM compta.export_ecriture WHERE statut = N'EN_ATTENTE') AS lotsEnAttente,
           (SELECT COUNT(*) FROM compta.v_ecriture_equilibre WHERE ecart <> 0 AND statut <> N'BROUILLON') AS desequilibrees,
           (SELECT COUNT(*) FROM compta.v_operation_sans_ecriture v
            WHERE NOT EXISTS (${EXEMPTION_SOUSCRIPTION('v')})) AS operationsSansEcriture`);
  return r.recordset[0] as { brouillons: number; aExporter: number; lotsEnAttente: number; desequilibrees: number; operationsSansEcriture: number };
}

/** Listes des formulaires : journaux, natures, comptes de détail actifs, types d'opération, exercices. */
export async function options(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(j.id AS INT) AS id, j.code, j.libelle, j.type_journal AS typeJournal FROM compta.journal j ORDER BY j.code;
    SELECT code, libelle FROM referentiel.liste_valeur WHERE code_domaine = N'NATURE_COMPTE_GENERAL' ORDER BY ordre, libelle;
    SELECT CAST(id AS INT) AS id, numero, libelle, classe FROM compta.compte_general WHERE type_compte = N'DETAIL' AND actif = 1 ORDER BY numero;
    SELECT CAST(id AS INT) AS id, numero, libelle FROM compta.compte_general WHERE type_compte = N'TOTAL' AND actif = 1 ORDER BY numero;
    SELECT CAST(id AS INT) AS id, code, libelle FROM referentiel.type_operation WHERE genere_ecriture = 1 AND actif = 1 ORDER BY code;
    SELECT DISTINCT exercice FROM compta.periode_comptable ORDER BY exercice`);
  const [journaux, natures, comptes, totaux, types, exercices] = r.recordsets as unknown as Record<string, unknown>[][];
  return {
    journaux: journaux!, natures: natures!, comptes: comptes!, comptesTotal: totaux!, typesOperation: types!,
    exercices: exercices!.map((x) => Number(x.exercice)), composantes: COMPOSANTES,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Plan de comptes

export interface SaisieCompte {
  numero: string;
  libelle: string;
  abrege: string | null;
  idCompteRattache: number | null;
  natureCompte: string | null;
  typeCompte: (typeof TYPES_COMPTE)[number];
  actif: boolean;
}

export async function listerComptes(ex: Executant, f: {
  recherche?: string; classe?: string; type?: (typeof TYPES_COMPTE)[number]; inactifs: boolean; page: number;
}) {
  const r = await requete(ex)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('debut', sql.NVarChar(40), f.recherche ? `${f.recherche.replace(/[\\%_[]/g, (c) => `\\${c}`)}%` : null)
    .input('classe', sql.NVarChar(8), f.classe ?? null)
    .input('type', sql.NVarChar(8), f.type ?? null)
    .input('inactifs', sql.Bit, f.inactifs)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(c.id AS INT) AS id, c.numero, c.libelle, c.abrege, c.nature_compte AS natureCompte, c.type_compte AS typeCompte,
             c.classe, c.actif, CAST(c.id_compte_rattache AS INT) AS idCompteRattache, r.numero AS rattache,
             ISNULL(m.debit, 0) AS debit, ISNULL(m.credit, 0) AS credit, ISNULL(m.lignes, 0) AS lignes,
             (SELECT COUNT(*) FROM compta.schema_comptable_ligne sl
              WHERE sl.id_compte_general = c.id OR sl.id_compte_general_non_resident = c.id) AS lignesSchema
      FROM compta.compte_general c
      LEFT JOIN compta.compte_general r ON r.id = c.id_compte_rattache
      OUTER APPLY (SELECT SUM(l.debit) AS debit, SUM(l.credit) AS credit, COUNT(*) AS lignes
                   FROM compta.ecriture_ligne l JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
                   WHERE l.id_compte_general = c.id AND e.statut <> N'BROUILLON') m
      WHERE (@motif IS NULL OR c.numero LIKE @debut ESCAPE N'\\' OR c.libelle LIKE @motif ESCAPE N'\\')
        AND (@classe IS NULL OR c.classe = @classe) AND (@type IS NULL OR c.type_compte = @type)
        AND (@inactifs = 1 OR c.actif = 1)
      ORDER BY c.numero
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({ ...x, debit: Number(x.debit), credit: Number(x.credit) })));
}

const COLONNES_COMPTE = {
  numero: 'numero', libelle: 'libelle', abrege: 'abrege', idCompteRattache: 'id_compte_rattache', natureCompte: 'nature_compte',
  typeCompte: 'type_compte', actif: 'actif',
} as const;

async function controlerCompte(tx: sql.Transaction, id: number | null, s: SaisieCompte) {
  if (s.natureCompte) {
    const n = await requete(tx).input('c', sql.NVarChar(64), s.natureCompte)
      .query(`SELECT 1 AS ok FROM referentiel.liste_valeur WHERE code_domaine = N'NATURE_COMPTE_GENERAL' AND code = @c`);
    if (!n.recordset.length) throw new ErreurMetier(400, 'NATURE_INCONNUE', `Nature « ${s.natureCompte} » inconnue.`);
  }
  if (s.idCompteRattache != null) {
    if (s.idCompteRattache === id) throw new ErreurMetier(400, 'RATTACHEMENT_INVALIDE', 'Un compte ne se rattache pas à lui-même.');
    const p = await requete(tx).input('p', sql.BigInt, s.idCompteRattache)
      .query(`SELECT numero, type_compte AS typeCompte FROM compta.compte_general WHERE id = @p`);
    const parent = p.recordset[0] as { numero: string; typeCompte: string } | undefined;
    if (!parent || parent.typeCompte !== 'TOTAL') {
      throw new ErreurMetier(400, 'RATTACHEMENT_INVALIDE', 'Le compte de rattachement doit être un compte de total.');
    }
    if (!s.numero.startsWith(parent.numero.replace(/0+$/, ''))) {
      throw new ErreurMetier(400, 'RATTACHEMENT_INVALIDE', `Le numéro ${s.numero} ne commence pas comme son compte de total ${parent.numero}.`);
    }
  }
  const doublon = await requete(tx).input('n', sql.NVarChar(32), s.numero).input('id', sql.BigInt, id)
    .query(`SELECT 1 AS ok FROM compta.compte_general WHERE numero = @n AND (@id IS NULL OR id <> @id)`);
  if (doublon.recordset.length) throw new ErreurMetier(409, 'COMPTE_EXISTANT', `Le compte ${s.numero} existe déjà.`);
}

/** Crée ou modifie un compte général. Un compte mouvementé ou utilisé par un schéma garde son numéro et son type. */
export async function enregistrerCompte(tx: sql.Transaction, auteur: Auteur, id: number | null, s: SaisieCompte) {
  exigerUtilisateur(auteur);
  await controlerCompte(tx, id, s);
  const valeurs = { ...Object.fromEntries(Object.entries(COLONNES_COMPTE).map(([k, c]) => [c, s[k as keyof SaisieCompte]])), classe: s.numero.slice(0, 1) };
  if (id == null) {
    const nouveau = await inserer(tx, 'compta.compte_general', valeurs, auteur);
    const ev = await auditer(tx, {
      idUtilisateur: auteur.id, action: 'COMPTE_GENERAL_CREE', entite: 'compta.compte_general', idEntite: nouveau,
      idConnexion: auteur.idConnexion, detail: { numero: s.numero },
    });
    await historiser(tx, ev, 'compta.compte_general', nouveau, {}, valeurs);
    return { id: nouveau, numero: s.numero };
  }
  const usage = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT c.numero, c.type_compte AS typeCompte, c.actif,
           (SELECT COUNT(*) FROM compta.ecriture_ligne l WHERE l.id_compte_general = c.id) AS lignes,
           (SELECT COUNT(*) FROM compta.schema_comptable_ligne sl JOIN compta.schema_comptable sc ON sc.id = sl.id_schema
            WHERE (sl.id_compte_general = c.id OR sl.id_compte_general_non_resident = c.id)
              AND (sc.date_fin IS NULL OR sc.date_fin >= CAST(SYSUTCDATETIME() AS DATE))) AS schemas,
           (SELECT COUNT(*) FROM compta.journal j WHERE j.id_compte_general_contrepartie = c.id) AS journaux,
           (SELECT COUNT(*) FROM compta.compte_general f WHERE f.id_compte_rattache = c.id AND f.actif = 1) AS enfants
    FROM compta.compte_general c WHERE c.id = @id`);
  const u = usage.recordset[0] as { numero: string; typeCompte: string; actif: boolean; lignes: number; schemas: number; journaux: number; enfants: number } | undefined;
  if (!u) throw new ErreurMetier(404, 'COMPTE_INCONNU', 'Compte général introuvable.');
  const utilise = u.lignes + u.schemas > 0;
  if (utilise && (u.numero !== s.numero || u.typeCompte !== s.typeCompte)) {
    throw new ErreurMetier(409, 'COMPTE_UTILISE', `Le compte ${u.numero} est mouvementé ou utilisé par un schéma : son numéro et son type ne changent plus.`);
  }
  if (u.typeCompte === 'TOTAL' && s.typeCompte === 'DETAIL' && u.enfants > 0) {
    throw new ErreurMetier(409, 'COMPTE_UTILISE', `Des comptes sont rattachés au compte ${u.numero} : il reste un compte de total.`);
  }
  if (u.actif && !s.actif && (u.schemas > 0 || u.journaux > 0 || u.enfants > 0)) {
    throw new ErreurMetier(409, 'COMPTE_UTILISE',
      `Le compte ${u.numero} est utilisé par un schéma en vigueur, un journal ou des comptes rattachés : il ne peut pas être désactivé.`);
  }
  const m = await mettreAJour(tx, 'compta.compte_general', 'id', id, valeurs, auteur);
  await tracerModification(tx, auteur, 'COMPTE_GENERAL_MODIFIE', 'compta.compte_general', id,
    [{ table: 'compta.compte_general', id, avant: m!.avant, apres: valeurs, changees: m!.changees }], { numero: s.numero });
  return { id, numero: s.numero };
}

// ---------------------------------------------------------------------------------------------------------------
// Journaux

export interface SaisieJournal {
  code: string;
  libelle: string;
  typeJournal: (typeof TYPES_JOURNAL)[number];
  idCompteContrepartie: number | null;
}

export async function listerJournaux(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(j.id AS INT) AS id, j.code, j.libelle, j.type_journal AS typeJournal,
           CAST(j.id_compte_general_contrepartie AS INT) AS idCompteContrepartie, c.numero AS contrepartie, c.libelle AS contrepartieLibelle,
           (SELECT COUNT(*) FROM compta.ecriture_entete e WHERE e.id_journal = j.id) AS pieces,
           (SELECT COUNT(*) FROM compta.schema_comptable s WHERE s.id_journal = j.id AND (s.date_fin IS NULL OR s.date_fin >= CAST(SYSUTCDATETIME() AS DATE))) AS schemas
    FROM compta.journal j LEFT JOIN compta.compte_general c ON c.id = j.id_compte_general_contrepartie
    ORDER BY j.code`);
  return r.recordset;
}

export async function enregistrerJournal(tx: sql.Transaction, auteur: Auteur, id: number | null, s: SaisieJournal) {
  exigerUtilisateur(auteur);
  if (s.code.length > SAGE.journal) throw new ErreurMetier(400, 'CODE_TROP_LONG', `Le code d’un journal a ${SAGE.journal} caractères au plus dans Sage.`);
  const tresorerie = s.typeJournal === 'BANQUE' || s.typeJournal === 'CAISSE';
  if (s.idCompteContrepartie != null) {
    if (!tresorerie) throw new ErreurMetier(400, 'CONTREPARTIE_INVALIDE', 'Seul un journal de banque ou de caisse porte un compte de trésorerie.');
    const c = await requete(tx).input('c', sql.BigInt, s.idCompteContrepartie).input('id', sql.BigInt, id).query(`
      SELECT c.numero, c.classe, c.type_compte AS typeCompte, c.actif,
             (SELECT TOP 1 j.code FROM compta.journal j WHERE j.id_compte_general_contrepartie = c.id AND (@id IS NULL OR j.id <> @id)) AS autre
      FROM compta.compte_general c WHERE c.id = @c`);
    const x = c.recordset[0] as { numero: string; classe: string; typeCompte: string; actif: boolean; autre: string | null } | undefined;
    if (!x || x.typeCompte !== 'DETAIL' || !x.actif || x.classe !== '5') {
      throw new ErreurMetier(400, 'CONTREPARTIE_INVALIDE', 'Le compte de trésorerie doit être un compte de détail actif de la classe 5.');
    }
    if (x.autre) throw new ErreurMetier(409, 'CONTREPARTIE_PRISE', `Le compte ${x.numero} est déjà celui du journal ${x.autre}.`);
  }
  const doublon = await requete(tx).input('code', sql.NVarChar(32), s.code).input('id', sql.BigInt, id)
    .query(`SELECT 1 AS ok FROM compta.journal WHERE code = @code AND (@id IS NULL OR id <> @id)`);
  if (doublon.recordset.length) throw new ErreurMetier(409, 'JOURNAL_EXISTANT', `Le journal ${s.code} existe déjà.`);
  const valeurs = { code: s.code, libelle: s.libelle, type_journal: s.typeJournal, id_compte_general_contrepartie: s.idCompteContrepartie };
  if (id == null) {
    const nouveau = await inserer(tx, 'compta.journal', valeurs, auteur);
    const ev = await auditer(tx, {
      idUtilisateur: auteur.id, action: 'JOURNAL_CREE', entite: 'compta.journal', idEntite: nouveau, idConnexion: auteur.idConnexion, detail: { code: s.code },
    });
    await historiser(tx, ev, 'compta.journal', nouveau, {}, valeurs);
    return { id: nouveau, code: s.code };
  }
  const avant = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT j.code, (SELECT COUNT(*) FROM compta.ecriture_entete e WHERE e.id_journal = j.id) AS pieces FROM compta.journal j WHERE j.id = @id`);
  const a = avant.recordset[0] as { code: string; pieces: number } | undefined;
  if (!a) throw new ErreurMetier(404, 'JOURNAL_INCONNU', 'Journal introuvable.');
  if (a.pieces > 0 && a.code !== s.code) {
    throw new ErreurMetier(409, 'JOURNAL_UTILISE', `Le journal ${a.code} porte des pièces : son code, repris par Sage, ne change plus.`);
  }
  const m = await mettreAJour(tx, 'compta.journal', 'id', id, valeurs, auteur);
  await tracerModification(tx, auteur, 'JOURNAL_MODIFIE', 'compta.journal', id,
    [{ table: 'compta.journal', id, avant: m!.avant, apres: valeurs, changees: m!.changees }], { code: s.code });
  return { id, code: s.code };
}

// ---------------------------------------------------------------------------------------------------------------
// Périodes

export async function listerPeriodes(ex: Executant, exercice: number) {
  const r = await requete(ex).input('ex', sql.SmallInt, exercice).query(`
    SELECT CAST(p.id AS INT) AS id, p.exercice, p.periode, ${jour('p.date_debut', 'debut')}, ${jour('p.date_fin', 'fin')}, p.statut,
           p.modifie_par AS modifiePar, p.modifie_le AS modifieLe,
           (SELECT COUNT(*) FROM compta.ecriture_entete e WHERE e.id_periode_comptable = p.id) AS pieces,
           (SELECT COUNT(*) FROM compta.ecriture_entete e WHERE e.id_periode_comptable = p.id AND e.statut = N'BROUILLON') AS brouillons,
           (SELECT COUNT(*) FROM compta.ecriture_entete e WHERE e.id_periode_comptable = p.id AND e.statut = N'VALIDEE' AND ${EXPORTABLE('e')}) AS aExporter,
           (SELECT ISNULL(SUM(l.debit), 0) FROM compta.ecriture_ligne l JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
            WHERE e.id_periode_comptable = p.id AND e.statut <> N'BROUILLON') AS debit
    FROM compta.periode_comptable p WHERE p.exercice = @ex ORDER BY p.periode`);
  return r.recordset.map((x) => ({ ...x, debit: Number(x.debit) }));
}

/** Ouvre un exercice : douze périodes mensuelles, à la suite du dernier exercice. */
export async function ouvrirExercice(tx: sql.Transaction, auteur: Auteur, exercice: number) {
  exigerUtilisateur(auteur);
  const r = await requete(tx).query(`SELECT MAX(exercice) AS dernier FROM compta.periode_comptable WITH (UPDLOCK, HOLDLOCK)`);
  const dernier = r.recordset[0]?.dernier as number | null;
  if (dernier != null && exercice !== dernier + 1) {
    throw new ErreurMetier(409, 'EXERCICE_NON_CONSECUTIF', `Le prochain exercice à ouvrir est ${dernier + 1}.`);
  }
  for (let m = 1; m <= 12; m++) {
    const debut = `${exercice}-${String(m).padStart(2, '0')}-01`;
    const fin = new Date(Date.UTC(exercice, m, 0)).toISOString().slice(0, 10);
    await requete(tx).input('ex', sql.SmallInt, exercice).input('p', sql.TinyInt, m).input('d', sql.Date, debut).input('f', sql.Date, fin)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO compta.periode_comptable (exercice, periode, date_debut, date_fin, statut, cree_par)
        VALUES (@ex, @p, @d, @f, N'OUVERTE', @auteur)`);
  }
  await auditer(tx, { idUtilisateur: auteur.id, action: 'EXERCICE_OUVERT', entite: 'compta.periode_comptable', idConnexion: auteur.idConnexion, detail: { exercice } });
  return { exercice, periodes: 12 };
}

async function lirePeriode(tx: sql.Transaction, id: number) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT CAST(id AS INT) AS id, exercice, periode, ${jour('date_debut', 'debut')}, ${jour('date_fin', 'fin')}, statut
    FROM compta.periode_comptable WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  const p = r.recordset[0] as { id: number; exercice: number; periode: number; debut: string; fin: string; statut: string } | undefined;
  if (!p) throw new ErreurMetier(404, 'PERIODE_INCONNUE', 'Période comptable introuvable.');
  return p;
}

const nomPeriode = (p: { exercice: number; periode: number }) => `${String(p.periode).padStart(2, '0')}/${p.exercice}`;

/**
 * Clôture une période : dans l'ordre, sans brouillon ni pièce déséquilibrée, sans opération validée qui attende son
 * écriture, et sans séance ouverte à une date de la période (ses opérations n'auraient plus de période pour leur pièce).
 */
export async function cloturerPeriode(tx: sql.Transaction, auteur: Auteur, id: number) {
  exigerUtilisateur(auteur);
  const p = await lirePeriode(tx, id);
  if (p.statut !== 'OUVERTE') throw new ErreurMetier(409, 'PERIODE_CLOTUREE', `La période ${nomPeriode(p)} est déjà clôturée.`);
  const c = await requete(tx).input('id', sql.BigInt, id).input('d', sql.Date, p.debut).input('f', sql.Date, p.fin).query(`
    SELECT (SELECT COUNT(*) FROM compta.periode_comptable x WHERE x.statut = N'OUVERTE' AND x.date_fin < @d) AS anterieures,
           (SELECT COUNT(*) FROM compta.ecriture_entete e WHERE e.id_periode_comptable = @id AND e.statut = N'BROUILLON') AS brouillons,
           (SELECT COUNT(*) FROM compta.v_ecriture_equilibre v JOIN compta.ecriture_entete e ON e.id = v.id_ecriture_entete
            WHERE e.id_periode_comptable = @id AND v.ecart <> 0) AS desequilibrees,
           (SELECT COUNT(*) FROM compta.v_operation_sans_ecriture v
            WHERE v.date_operation BETWEEN @d AND @f AND NOT EXISTS (${EXEMPTION_SOUSCRIPTION('v')})) AS sansEcriture,
           (SELECT TOP 1 CONVERT(CHAR(10), s.date_seance, 23) FROM tenue.seance s WHERE s.statut = N'OUVERTE' AND s.date_seance <= @f) AS seance`);
  const x = c.recordset[0] as { anterieures: number; brouillons: number; desequilibrees: number; sansEcriture: number; seance: string | null };
  const motifs = [
    x.anterieures ? `${x.anterieures} période(s) antérieure(s) encore ouverte(s) : les périodes se clôturent dans l’ordre` : null,
    x.brouillons ? `${x.brouillons} pièce(s) manuelle(s) en brouillon à valider ou supprimer` : null,
    x.desequilibrees ? `${x.desequilibrees} pièce(s) déséquilibrée(s)` : null,
    x.sansEcriture ? `${x.sansEcriture} opération(s) validée(s) sans écriture` : null,
    x.seance ? `la séance du ${x.seance.split('-').reverse().join('/')} est ouverte : ses opérations seraient sans période` : null,
  ].filter((m): m is string => m !== null);
  if (motifs.length) {
    throw new ErreurMetier(409, 'CLOTURE_IMPOSSIBLE', `La période ${nomPeriode(p)} ne peut pas être clôturée.`, motifs);
  }
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE compta.periode_comptable SET statut = N'CLOTUREE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'PERIODE_COMPTABLE_CLOTUREE', entite: 'compta.periode_comptable', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { periode: nomPeriode(p) },
  });
  return { id, periode: nomPeriode(p), statut: 'CLOTUREE' as const };
}

/** Rouvre la dernière période clôturée, avec un motif ; ses pièces exportées restent figées. */
export async function rouvrirPeriode(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  exigerUtilisateur(auteur);
  const p = await lirePeriode(tx, id);
  if (p.statut !== 'CLOTUREE') throw new ErreurMetier(409, 'PERIODE_OUVERTE', `La période ${nomPeriode(p)} est déjà ouverte.`);
  const suivantes = await requete(tx).input('f', sql.Date, p.fin)
    .query(`SELECT COUNT(*) AS n FROM compta.periode_comptable WHERE statut = N'CLOTUREE' AND date_debut > @f`);
  if (Number(suivantes.recordset[0]!.n) > 0) {
    throw new ErreurMetier(409, 'REOUVERTURE_IMPOSSIBLE', 'Seule la dernière période clôturée peut être rouverte : rouvrez d’abord les suivantes.');
  }
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE compta.periode_comptable SET statut = N'OUVERTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'PERIODE_COMPTABLE_ROUVERTE', entite: 'compta.periode_comptable', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { periode: nomPeriode(p), motif },
  });
  return { id, periode: nomPeriode(p), statut: 'OUVERTE' as const };
}

// ---------------------------------------------------------------------------------------------------------------
// Schémas comptables

export interface LigneSchema {
  idCompteGeneral: number;
  idCompteNonResident: number | null;
  sens: 'DEBIT' | 'CREDIT';
  composante: (typeof COMPOSANTES)[number];
  libelle: string | null;
}

export interface VersionSchema {
  idTypeOperation: number;
  libelle: string;
  idJournal: number;
  dateDebut: string;
  lignes: LigneSchema[];
}

export async function listerSchemas(ex: Executant, f: { recherche?: string; historique: boolean }) {
  const r = await requete(ex).input('motif', sql.NVarChar(200), contient(f.recherche)).input('historique', sql.Bit, f.historique).query(`
    SELECT CAST(s.id AS INT) AS id, s.code, s.libelle, CAST(t.id AS INT) AS idTypeOperation, t.code AS typeOperation,
           t.libelle AS typeLibelle, CAST(j.id AS INT) AS idJournal, j.code AS journal, ${jour('s.date_debut', 'dateDebut')},
           ${jour('s.date_fin', 'dateFin')}, s.modifie_par AS modifiePar, s.cree_par AS creePar,
           CASE WHEN s.date_debut <= CAST(SYSUTCDATETIME() AS DATE) AND (s.date_fin IS NULL OR s.date_fin >= CAST(SYSUTCDATETIME() AS DATE))
                THEN 1 ELSE 0 END AS enVigueur
    FROM compta.schema_comptable s
    JOIN referentiel.type_operation t ON t.id = s.id_type_operation
    JOIN compta.journal j ON j.id = s.id_journal
    WHERE (@historique = 1 OR s.date_fin IS NULL OR s.date_fin >= CAST(SYSUTCDATETIME() AS DATE))
      AND (@motif IS NULL OR s.code LIKE @motif ESCAPE N'\\' OR s.libelle LIKE @motif ESCAPE N'\\'
           OR t.code LIKE @motif ESCAPE N'\\' OR t.libelle LIKE @motif ESCAPE N'\\')
    ORDER BY t.code, s.date_debut DESC`);
  const schemas = r.recordset as ({
    id: number; code: string; idTypeOperation: number; typeOperation: string; dateDebut: string; dateFin: string | null; enVigueur: number;
  } & Record<string, unknown>)[];
  const lignes = await lignesDesSchemas(ex, schemas.map((s) => s.id));
  return schemas.map((s) => ({ ...s, enVigueur: Boolean(s.enVigueur), lignes: lignes.get(s.id) ?? [] }));
}

async function lignesDesSchemas(ex: Executant, ids: number[]) {
  const parSchema = new Map<number, unknown[]>();
  if (!ids.length) return parSchema;
  const r = await requete(ex).query(`
    SELECT CAST(l.id_schema AS INT) AS idSchema, l.ordre, CAST(l.id_compte_general AS INT) AS idCompteGeneral, c.numero AS compte,
           c.libelle AS compteLibelle, CAST(l.id_compte_general_non_resident AS INT) AS idCompteNonResident, nr.numero AS compteNonResident,
           l.sens, l.composante, l.libelle
    FROM compta.schema_comptable_ligne l
    JOIN compta.compte_general c ON c.id = l.id_compte_general
    LEFT JOIN compta.compte_general nr ON nr.id = l.id_compte_general_non_resident
    WHERE l.id_schema IN (${ids.map(Number).join(', ')})
    ORDER BY l.id_schema, l.ordre`);
  for (const x of r.recordset as { idSchema: number }[]) {
    const liste = parSchema.get(x.idSchema) ?? [];
    liste.push(x);
    parSchema.set(x.idSchema, liste);
  }
  return parSchema;
}

/** Types d'opération qui doivent produire une écriture et n'ont pas de schéma en vigueur, les plus utilisés d'abord. */
/**
 * Types qui doivent produire une écriture sans schéma en vigueur. Le virement interne (VCC) construit sa pièce sans
 * schéma ; `saisissable` : le type est proposé au formulaire des autres mouvements, sa validation y serait refusée.
 */
export async function typesSansSchema(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(v.id_type_operation AS INT) AS id, v.code, v.libelle,
           CAST(CASE WHEN ${AUTRE('t')} THEN 1 ELSE 0 END AS BIT) AS saisissable,
           (SELECT COUNT(*) FROM tenue.operation o WHERE o.id_type_operation = v.id_type_operation AND o.legacy_id_atlantis IS NULL) AS operations,
           (SELECT COUNT(*) FROM tenue.operation o WHERE o.id_type_operation = v.id_type_operation AND o.legacy_id_atlantis IS NULL
              AND o.statut = N'EN_ATTENTE') AS enAttente
    FROM compta.v_type_operation_sans_schema v
    JOIN referentiel.type_operation t ON t.id = v.id_type_operation
    WHERE v.code <> N'${TYPE_VCC}'
    ORDER BY enAttente DESC, operations DESC, saisissable DESC, v.code`);
  return r.recordset as { id: number; code: string; libelle: string; saisissable: boolean; operations: number; enAttente: number }[];
}

/**
 * Nouvelle version du schéma d'un type d'opération, en vigueur à sa date de début : la version précédente s'arrête la
 * veille. Une version qui n'a encore produit aucune pièce se remplace à la même date. Une pièce déjà écrite reste
 * conforme à la version qui l'a produite : la nouvelle version commence après la dernière pièce du type.
 */
export async function enregistrerVersionSchema(tx: sql.Transaction, auteur: Auteur, v: VersionSchema) {
  exigerUtilisateur(auteur);
  if (!v.lignes.some((l) => l.sens === 'DEBIT') || !v.lignes.some((l) => l.sens === 'CREDIT')) {
    throw new ErreurMetier(400, 'SCHEMA_INCOMPLET', 'Un schéma porte au moins une ligne au débit et une ligne au crédit.');
  }
  const type = await requete(tx).input('t', sql.BigInt, v.idTypeOperation).query(`
    SELECT code, libelle, genere_ecriture AS genere FROM referentiel.type_operation WHERE id = @t`);
  const t = type.recordset[0] as { code: string; libelle: string; genere: boolean } | undefined;
  if (!t) throw new ErreurMetier(404, 'TYPE_OPERATION_INCONNU', 'Type d’opération introuvable.');
  if (!t.genere) throw new ErreurMetier(409, 'TYPE_SANS_ECRITURE', `Le type ${t.code} ne produit pas d’écriture.`);
  const journal = await requete(tx).input('j', sql.BigInt, v.idJournal).query(`SELECT 1 AS ok FROM compta.journal WHERE id = @j`);
  if (!journal.recordset.length) throw new ErreurMetier(400, 'JOURNAL_INCONNU', 'Journal introuvable.');

  const comptes = [...new Set(v.lignes.flatMap((l) => [l.idCompteGeneral, l.idCompteNonResident].filter((c): c is number => c != null)))];
  const c = await requete(tx).query(`
    SELECT CAST(id AS INT) AS id, numero FROM compta.compte_general
    WHERE id IN (${comptes.map(Number).join(', ')}) AND type_compte = N'DETAIL' AND actif = 1`);
  if (c.recordset.length !== comptes.length) {
    throw new ErreurMetier(400, 'COMPTE_INVALIDE', 'Chaque ligne désigne un compte de détail actif du plan.');
  }

  const periode = await requete(tx).input('d', sql.Date, v.dateDebut).query(`
    SELECT statut FROM compta.periode_comptable WHERE date_debut <= @d AND date_fin >= @d`);
  if (periode.recordset[0]?.statut !== 'OUVERTE') {
    throw new ErreurMetier(409, 'PERIODE_COMPTABLE_FERMEE', 'La version doit commencer dans une période comptable ouverte.');
  }
  const derniere = await requete(tx).input('t', sql.BigInt, v.idTypeOperation).query(`
    SELECT CONVERT(CHAR(10), MAX(e.date_ecriture), 23) AS d FROM compta.ecriture_entete e
    JOIN tenue.operation o ON o.id = e.id_operation WHERE o.id_type_operation = @t AND e.origine = N'OPERATION'`);
  const dernierePiece = derniere.recordset[0]?.d as string | null;
  if (dernierePiece && v.dateDebut <= dernierePiece) {
    throw new ErreurMetier(409, 'SCHEMA_DEJA_UTILISE',
      `Le type ${t.code} a produit une pièce le ${dernierePiece.split('-').reverse().join('/')} : la nouvelle version commence après cette date.`);
  }

  const versions = await requete(tx).input('t', sql.BigInt, v.idTypeOperation).query(`
    SELECT CAST(id AS INT) AS id, code, ${jour('date_debut', 'debut')}, ${jour('date_fin', 'fin')}
    FROM compta.schema_comptable WITH (UPDLOCK, HOLDLOCK) WHERE id_type_operation = @t ORDER BY date_debut DESC`);
  const liste = versions.recordset as { id: number; code: string; debut: string; fin: string | null }[];
  const courante = liste[0];
  if (courante && v.dateDebut < courante.debut) {
    throw new ErreurMetier(409, 'VERSION_ANTERIEURE', `La dernière version commence le ${courante.debut.split('-').reverse().join('/')} : une nouvelle version commence au plus tôt ce jour-là.`);
  }
  const code = courante?.code ?? `SC_${t.code}`.slice(0, 32);
  const valeurs = { code, libelle: v.libelle, id_type_operation: v.idTypeOperation, id_journal: v.idJournal, date_debut: v.dateDebut, date_fin: null };

  let idSchema: number;
  let remplacee = false;
  if (courante && courante.debut === v.dateDebut) {
    idSchema = courante.id;
    remplacee = true;
    await requete(tx).input('s', sql.BigInt, idSchema).query(`DELETE FROM compta.schema_comptable_ligne WHERE id_schema = @s`);
    await mettreAJour(tx, 'compta.schema_comptable', 'id', idSchema, valeurs, auteur);
  } else {
    if (courante && (courante.fin == null || courante.fin >= v.dateDebut)) {
      await requete(tx).input('s', sql.BigInt, courante.id).input('f', sql.Date, veille(v.dateDebut)).input('auteur', sql.NVarChar(128), auteur.login)
        .query(`UPDATE compta.schema_comptable SET date_fin = @f, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @s`);
    }
    idSchema = await inserer(tx, 'compta.schema_comptable', valeurs, auteur);
  }
  for (const [i, l] of v.lignes.entries()) {
    await inserer(tx, 'compta.schema_comptable_ligne', {
      id_schema: idSchema, ordre: i + 1, id_compte_general: l.idCompteGeneral, id_compte_general_non_resident: l.idCompteNonResident,
      sens: l.sens, composante: l.composante, libelle: l.libelle,
    }, auteur);
  }
  const numeros = new Map((c.recordset as { id: number; numero: string }[]).map((x) => [x.id, x.numero]));
  await auditer(tx, {
    idUtilisateur: auteur.id, action: remplacee ? 'SCHEMA_COMPTABLE_REMPLACE' : 'SCHEMA_COMPTABLE_VERSION', entite: 'compta.schema_comptable',
    idEntite: idSchema, idConnexion: auteur.idConnexion,
    detail: {
      code, type: t.code, dateDebut: v.dateDebut, precedente: remplacee ? null : courante?.id ?? null,
      lignes: v.lignes.map((l) => `${l.sens} ${numeros.get(l.idCompteGeneral)} ${l.composante}`),
    },
  });
  return { id: idSchema, code, dateDebut: v.dateDebut, remplacee };
}

// ---------------------------------------------------------------------------------------------------------------
// Pièces

/** Souscription réglée hors de la société (Q-59) : seuls les titres bougent, aucune pièce n'est attendue. */
const EXEMPTION_SOUSCRIPTION = (alias: string) => `
  SELECT 1 FROM marche.souscription_ligne sl WHERE sl.id_operation = ${alias}.id_operation AND sl.sans_flux_financier = 1`;

export interface FiltrePieces {
  statut?: (typeof STATUTS_PIECE)[number];
  origine?: (typeof ORIGINES)[number];
  idJournal?: number;
  debut?: string;
  fin?: string;
  compte?: string;
  recherche?: string;
  page: number;
}

const COLONNES_PIECE = `
  CAST(e.id AS INT) AS id, e.numero, e.origine, e.statut, ${jour('e.date_ecriture', 'dateEcriture')}, CAST(e.id_journal AS INT) AS idJournal,
  j.code AS journal, j.libelle AS journalLibelle, e.libelle, e.numero_piece AS numeroPiece, e.reference,
  CAST(e.id_operation AS INT) AS idOperation, o.numero AS operation, t.code AS typeOperation, t.libelle AS typeOperationLibelle,
  ISNULL(eq.total_debit, 0) AS debit, ISNULL(eq.total_credit, 0) AS credit, ISNULL(eq.lignes, 0) AS lignes,
  CAST(e.id_ecriture_contrepassee AS INT) AS idContrepassee, cp.numero AS contrepassee,
  (SELECT TOP 1 x.numero FROM compta.ecriture_entete x WHERE x.id_ecriture_contrepassee = e.id ORDER BY x.id) AS contrepasseePar,
  CAST(e.id_export_ecriture AS INT) AS idExport, ex.numero AS export, us.login AS saisiPar, uv.login AS validePar, e.valide_le AS valideLe,
  e.cree_par AS creePar, p.statut AS statutPeriode`;

const DEPUIS_PIECE = `
  FROM compta.ecriture_entete e
  JOIN compta.journal j ON j.id = e.id_journal
  JOIN compta.periode_comptable p ON p.id = e.id_periode_comptable
  JOIN compta.v_ecriture_equilibre eq ON eq.id_ecriture_entete = e.id
  LEFT JOIN tenue.operation o ON o.id = e.id_operation
  LEFT JOIN referentiel.type_operation t ON t.id = o.id_type_operation
  LEFT JOIN compta.ecriture_entete cp ON cp.id = e.id_ecriture_contrepassee
  LEFT JOIN compta.export_ecriture ex ON ex.id = e.id_export_ecriture
  LEFT JOIN securite.utilisateur us ON us.id = e.saisi_par
  LEFT JOIN securite.utilisateur uv ON uv.id = e.valide_par`;

type LignePiece = Record<string, unknown> & { numero: string; debit: number; credit: number };
const versPiece = (x: Record<string, unknown>): LignePiece & { ecart: number } => ({
  ...x, numero: x.numero as string, debit: Number(x.debit), credit: Number(x.credit), ecart: arrondi(Number(x.debit) - Number(x.credit)),
});

export async function listerPieces(ex: Executant, f: FiltrePieces) {
  const r = await requete(ex)
    .input('statut', sql.NVarChar(32), f.statut ?? null)
    .input('origine', sql.NVarChar(16), f.origine ?? null)
    .input('journal', sql.BigInt, f.idJournal ?? null)
    .input('debut', sql.Date, f.debut ?? null)
    .input('fin', sql.Date, f.fin ?? null)
    .input('compte', sql.NVarChar(40), f.compte ? `${f.compte.replace(/[\\%_[]/g, (c) => `\\${c}`)}%` : null)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT ${COLONNES_PIECE} ${DEPUIS_PIECE}
      WHERE (@statut IS NULL OR e.statut = @statut) AND (@origine IS NULL OR e.origine = @origine)
        AND (@journal IS NULL OR e.id_journal = @journal)
        AND (@debut IS NULL OR e.date_ecriture >= @debut) AND (@fin IS NULL OR e.date_ecriture <= @fin)
        AND (@compte IS NULL OR EXISTS (SELECT 1 FROM compta.ecriture_ligne l JOIN compta.compte_general c ON c.id = l.id_compte_general
                                        WHERE l.id_ecriture_entete = e.id AND c.numero LIKE @compte ESCAPE N'\\'))
        AND (@motif IS NULL OR e.numero LIKE @motif ESCAPE N'\\' OR e.libelle LIKE @motif ESCAPE N'\\'
             OR e.numero_piece LIKE @motif ESCAPE N'\\' OR e.reference LIKE @motif ESCAPE N'\\' OR o.numero LIKE @motif ESCAPE N'\\')
      ORDER BY e.date_ecriture DESC, e.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versPiece));
}

export async function fichePiece(ex: Executant, l: Lecteur, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`SELECT ${COLONNES_PIECE} ${DEPUIS_PIECE} WHERE e.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'PIECE_INCONNUE', 'Pièce comptable introuvable.');
  const lignes = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(l.id AS INT) AS id, CAST(l.id_compte_general AS INT) AS idCompteGeneral, c.numero AS compte, c.libelle AS compteLibelle,
           CAST(l.id_tiers AS INT) AS idTiers,
           CASE WHEN cl.id IS NULL OR ${clientVisible('cl')} THEN t.nom_ou_raison_sociale END AS tiers,
           CASE WHEN cl.id IS NULL OR ${clientVisible('cl')} THEN t.code END AS tiersCode,
           l.debit, l.credit, l.libelle
    FROM compta.ecriture_ligne l
    JOIN compta.compte_general c ON c.id = l.id_compte_general
    LEFT JOIN referentiel.tiers t ON t.id = l.id_tiers
    LEFT JOIN referentiel.client cl ON cl.id_tiers = t.id
    WHERE l.id_ecriture_entete = @id ORDER BY l.id`);
  return {
    piece: versPiece(r.recordset[0]!),
    lignes: lignes.recordset.map((x) => ({ ...x, debit: Number(x.debit), credit: Number(x.credit) })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Pièces manuelles (Q-15)

export interface LigneManuelle {
  idCompteGeneral: number;
  debit: number;
  credit: number;
  libelle: string | null;
  /** Tiers de la ligne : posé par les à-nouveaux et repris par la contre-passation, pas par la saisie à l'écran. */
  idTiers?: number | null;
}

export interface SaisiePiece {
  idJournal: number;
  dateEcriture: string;
  libelle: string;
  numeroPiece: string | null;
  reference: string | null;
  lignes: LigneManuelle[];
}

async function controlerSaisie(tx: sql.Transaction, s: SaisiePiece) {
  for (const l of s.lignes) {
    if (l.debit < 0 || l.credit < 0 || (l.debit > 0) === (l.credit > 0)) {
      throw new ErreurMetier(400, 'LIGNE_INVALIDE', 'Chaque ligne porte un montant au débit ou au crédit, pas les deux.');
    }
  }
  const comptes = [...new Set(s.lignes.map((l) => l.idCompteGeneral))];
  const c = await requete(tx).query(`
    SELECT COUNT(*) AS n FROM compta.compte_general WHERE id IN (${comptes.map(Number).join(', ')}) AND type_compte = N'DETAIL' AND actif = 1`);
  if (Number(c.recordset[0]!.n) !== comptes.length) {
    throw new ErreurMetier(400, 'COMPTE_INVALIDE', 'Chaque ligne désigne un compte de détail actif du plan.');
  }
  const j = await requete(tx).input('j', sql.BigInt, s.idJournal).query(`SELECT 1 AS ok FROM compta.journal WHERE id = @j`);
  if (!j.recordset.length) throw new ErreurMetier(400, 'JOURNAL_INCONNU', 'Journal introuvable.');
  const p = await requete(tx).input('d', sql.Date, s.dateEcriture).query(`
    SELECT CAST(id AS INT) AS id FROM compta.periode_comptable WHERE statut = N'OUVERTE' AND date_debut <= @d AND date_fin >= @d`);
  const idPeriode = p.recordset[0]?.id as number | undefined;
  if (idPeriode === undefined) {
    throw new ErreurMetier(409, 'PERIODE_COMPTABLE_FERMEE', `Aucune période comptable ouverte au ${s.dateEcriture.split('-').reverse().join('/')}.`);
  }
  return idPeriode;
}

async function ecrireLignes(tx: sql.Transaction, auteur: Auteur, idPiece: number, s: SaisiePiece) {
  for (const l of s.lignes) {
    await requete(tx).input('e', sql.BigInt, idPiece).input('c', sql.BigInt, l.idCompteGeneral)
      .input('d', sql.Decimal(18, 4), l.debit).input('k', sql.Decimal(18, 4), l.credit).input('t', sql.BigInt, l.idTiers ?? null)
      .input('libelle', sql.NVarChar(255), (l.libelle || s.libelle).slice(0, 255))
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO compta.ecriture_ligne (id_ecriture_entete, id_compte_general, id_tiers, debit, credit, libelle, cree_par)
        VALUES (@e, @c, @t, @d, @k, @libelle, @auteur)`);
  }
}

const totaux = (lignes: LigneManuelle[]) => ({
  debit: arrondi(lignes.reduce((t, l) => t + l.debit, 0)), credit: arrondi(lignes.reduce((t, l) => t + l.credit, 0)),
});

/**
 * Pièce manuelle saisie par la comptabilité : elle naît en brouillon, sous un numéro provisoire BRO-, et ne reçoit
 * son numéro ECR- qu'à la validation, pour que la suite des pièces validées reste sans trou.
 */
export async function creerPiece(tx: sql.Transaction, auteur: Auteur, s: SaisiePiece, idContrepassee: number | null = null) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const idPeriode = await controlerSaisie(tx, s);
  const numero = await prochainNumero(tx, PREFIXE_BROUILLON, Number(s.dateEcriture.slice(0, 4)), auteur.login);
  const r = await requete(tx)
    .input('numero', sql.NVarChar(64), numero).input('journal', sql.BigInt, s.idJournal).input('periode', sql.BigInt, idPeriode)
    .input('date', sql.Date, s.dateEcriture).input('piece', sql.NVarChar(64), s.numeroPiece).input('reference', sql.NVarChar(64), s.reference)
    .input('libelle', sql.NVarChar(255), s.libelle).input('u', sql.BigInt, idUtilisateur).input('cp', sql.BigInt, idContrepassee)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO compta.ecriture_entete (numero, origine, id_journal, id_periode_comptable, date_ecriture, numero_piece, reference, libelle,
                                          statut, saisi_par, id_ecriture_contrepassee, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, N'MANUELLE', @journal, @periode, @date, @piece, @reference, @libelle, N'BROUILLON', @u, @cp, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(r.recordset[0]!.id);
  await ecrireLignes(tx, auteur, id, s);
  const t = totaux(s.lignes);
  await auditer(tx, {
    idUtilisateur, action: idContrepassee ? 'PIECE_CONTREPASSATION_SAISIE' : 'PIECE_MANUELLE_SAISIE', entite: 'compta.ecriture_entete',
    idEntite: id, idConnexion: auteur.idConnexion, detail: { numero, date: s.dateEcriture, lignes: s.lignes.length, ...t },
  });
  return { id, numero, ...t, equilibree: t.debit === t.credit && t.debit > 0 && s.lignes.length >= 2 };
}

async function lireBrouillon(tx: sql.Transaction, auteur: Auteur, id: number, action: string) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT CAST(e.id AS INT) AS id, e.numero, e.statut, e.origine, CAST(e.saisi_par AS INT) AS saisiPar, ${jour('e.date_ecriture', 'dateEcriture')},
           CAST(e.id_ecriture_contrepassee AS INT) AS idContrepassee
    FROM compta.ecriture_entete e WITH (UPDLOCK, HOLDLOCK) WHERE e.id = @id`);
  const p = r.recordset[0] as { id: number; numero: string; statut: string; origine: string; saisiPar: number | null; dateEcriture: string; idContrepassee: number | null } | undefined;
  if (!p) throw new ErreurMetier(404, 'PIECE_INCONNUE', 'Pièce comptable introuvable.');
  if (p.statut !== 'BROUILLON') throw new ErreurMetier(409, 'PIECE_VALIDEE', `La pièce ${p.numero} est validée : elle ne se ${action} plus.`);
  if (action !== 'valide' && p.saisiPar !== auteur.id) {
    throw new ErreurMetier(403, 'PIECE_D_UN_AUTRE', `Seule la personne qui a saisi la pièce ${p.numero} peut la ${action === 'modifie' ? 'modifier' : 'supprimer'}.`);
  }
  return p;
}

export async function modifierPiece(tx: sql.Transaction, auteur: Auteur, id: number, s: SaisiePiece) {
  const p = await lireBrouillon(tx, auteur, id, 'modifie');
  const tiers = await requete(tx).input('id', sql.BigInt, id)
    .query(`SELECT TOP 1 1 AS oui FROM compta.ecriture_ligne WHERE id_ecriture_entete = @id AND id_tiers IS NOT NULL`);
  if (tiers.recordset.length) {
    throw new ErreurMetier(409, 'PIECE_AVEC_TIERS',
      `La pièce ${p.numero} porte des lignes au nom de clients : elle ne se modifie pas à l’écran. Supprimez-la et refaites la reprise.`);
  }
  const idPeriode = await controlerSaisie(tx, s);
  await requete(tx).input('id', sql.BigInt, id).query(`DELETE FROM compta.ecriture_ligne WHERE id_ecriture_entete = @id`);
  await requete(tx).input('id', sql.BigInt, id).input('journal', sql.BigInt, s.idJournal).input('periode', sql.BigInt, idPeriode)
    .input('date', sql.Date, s.dateEcriture).input('piece', sql.NVarChar(64), s.numeroPiece).input('reference', sql.NVarChar(64), s.reference)
    .input('libelle', sql.NVarChar(255), s.libelle).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE compta.ecriture_entete
      SET id_journal = @journal, id_periode_comptable = @periode, date_ecriture = @date, numero_piece = @piece, reference = @reference,
          libelle = @libelle, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  await ecrireLignes(tx, auteur, id, s);
  const t = totaux(s.lignes);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'PIECE_MANUELLE_MODIFIEE', entite: 'compta.ecriture_entete', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: p.numero, date: s.dateEcriture, lignes: s.lignes.length, ...t },
  });
  return { id, numero: p.numero, ...t, equilibree: t.debit === t.credit && t.debit > 0 && s.lignes.length >= 2 };
}

export async function supprimerPiece(tx: sql.Transaction, auteur: Auteur, id: number) {
  const p = await lireBrouillon(tx, auteur, id, 'supprime');
  await requete(tx).input('id', sql.BigInt, id).query(`
    DELETE FROM compta.ecriture_ligne WHERE id_ecriture_entete = @id;
    DELETE FROM compta.ecriture_entete WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'PIECE_MANUELLE_SUPPRIMEE', entite: 'compta.ecriture_entete', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: p.numero },
  });
  return { id, numero: p.numero };
}

/** Validation par un autre utilisateur que l'auteur (RGM-001) ; le schéma exige au moins deux lignes équilibrées. */
export async function validerPiece(tx: sql.Transaction, auteur: Auteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const p = await lireBrouillon(tx, auteur, id, 'valide');
  if (p.saisiPar === idUtilisateur) {
    throw new ErreurMetier(403, 'VALIDEUR_AUTEUR', 'Une pièce manuelle est validée par une autre personne que celle qui l’a saisie.');
  }
  const eq = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT lignes, total_debit AS debit, total_credit AS credit FROM compta.v_ecriture_equilibre WHERE id_ecriture_entete = @id`);
  const e = eq.recordset[0] as { lignes: number; debit: number; credit: number };
  if (e.lignes < 2 || Number(e.debit) !== Number(e.credit) || Number(e.debit) <= 0) {
    throw new ErreurMetier(409, 'PIECE_DESEQUILIBREE',
      `La pièce ${p.numero} n’est pas équilibrée (débit ${Number(e.debit)}, crédit ${Number(e.credit)}) : elle ne peut pas être validée.`);
  }
  const numero = await prochainNumero(tx, PREFIXE_PIECE, Number(p.dateEcriture.slice(0, 4)), auteur.login);
  await requete(tx).input('id', sql.BigInt, id).input('numero', sql.NVarChar(64), numero).input('u', sql.BigInt, idUtilisateur)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE compta.ecriture_entete
      SET numero = @numero, statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur, action: 'PIECE_MANUELLE_VALIDEE', entite: 'compta.ecriture_entete', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { brouillon: p.numero, numero, debit: Number(e.debit) },
  });
  return { id, numero, brouillon: p.numero };
}

/**
 * Contre-passation d'une pièce manuelle validée : une pièce manuelle aux lignes inversées, en brouillon, qui désigne la
 * pièce corrigée et suit la même validation. La pièce d'une opération se corrige en contre-passant l'opération (RGM-033).
 */
export async function contrePasserPiece(tx: sql.Transaction, auteur: Auteur, id: number, c: { dateEcriture: string; motif: string }) {
  exigerUtilisateur(auteur);
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT e.numero, e.origine, e.statut, CAST(e.id_journal AS INT) AS idJournal, e.numero_piece AS numeroPiece,
           (SELECT TOP 1 x.numero FROM compta.ecriture_entete x WHERE x.id_ecriture_contrepassee = e.id) AS deja
    FROM compta.ecriture_entete e WITH (UPDLOCK, HOLDLOCK) WHERE e.id = @id`);
  const p = r.recordset[0] as { numero: string; origine: string; statut: string; idJournal: number; numeroPiece: string | null; deja: string | null } | undefined;
  if (!p) throw new ErreurMetier(404, 'PIECE_INCONNUE', 'Pièce comptable introuvable.');
  if (p.origine !== 'MANUELLE') {
    throw new ErreurMetier(409, 'PIECE_D_OPERATION', `La pièce ${p.numero} est née d’une opération : elle se corrige en contre-passant l’opération.`);
  }
  if (p.statut === 'BROUILLON') throw new ErreurMetier(409, 'PIECE_BROUILLON', `La pièce ${p.numero} est en brouillon : elle se modifie ou se supprime.`);
  if (p.deja) throw new ErreurMetier(409, 'DEJA_CONTREPASSEE', `La pièce ${p.numero} est déjà contre-passée par ${p.deja}.`);
  const l = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT CAST(id_compte_general AS INT) AS idCompteGeneral, CAST(id_tiers AS INT) AS idTiers, debit, credit, libelle
    FROM compta.ecriture_ligne WHERE id_ecriture_entete = @id ORDER BY id`);
  const lignes = (l.recordset as { idCompteGeneral: number; idTiers: number | null; debit: number; credit: number; libelle: string | null }[])
    .map((x) => ({ idCompteGeneral: x.idCompteGeneral, idTiers: x.idTiers, debit: Number(x.credit), credit: Number(x.debit), libelle: x.libelle }));
  return creerPiece(tx, auteur, {
    idJournal: p.idJournal, dateEcriture: c.dateEcriture, libelle: `Contre-passation ${p.numero} : ${c.motif}`.slice(0, 255),
    numeroPiece: p.numeroPiece, reference: p.numero, lignes,
  }, id);
}

// ---------------------------------------------------------------------------------------------------------------
// Export vers Sage Saari (EXF-250, Q-14, Q-87)

const DEPUIS_LOT = `
  FROM compta.export_ecriture x
  LEFT JOIN securite.utilisateur uv ON uv.id = x.valide_par
  LEFT JOIN securite.utilisateur ua ON ua.id = x.annule_par
  LEFT JOIN referentiel.document d ON d.id = x.id_document`;

const COLONNES_LOT = `
  CAST(x.id AS INT) AS id, x.numero, x.libelle, ${jour('x.date_debut', 'debut')}, ${jour('x.date_fin', 'fin')}, x.statut,
  x.cree_par AS creePar, x.cree_le AS creeLe, uv.login AS validePar, x.valide_le AS valideLe, ua.login AS annulePar, x.annule_le AS annuleLe,
  CAST(x.id_document AS INT) AS idDocument, d.nom_fichier AS fichier`;

/** Pièces d'un lot : celles qu'il a exportées, ou, en attente, les pièces validées de sa période, hors à-nouveaux. */
async function piecesDuLot(ex: Executant, lot: { id: number; statut: string; debut: string; fin: string }) {
  const r = await requete(ex).input('lot', sql.BigInt, lot.id).input('d', sql.Date, lot.debut).input('f', sql.Date, lot.fin).query(`
    SELECT ${COLONNES_PIECE} ${DEPUIS_PIECE}
    WHERE ${lot.statut === 'EN_ATTENTE' ? `e.statut = N'VALIDEE' AND e.date_ecriture BETWEEN @d AND @f AND ${EXPORTABLE('e')}` : 'e.id_export_ecriture = @lot'}
    ORDER BY e.date_ecriture, j.code, e.numero`);
  return r.recordset.map(versPiece);
}

/** Ce qu'un lot reprendrait sur une période, et ce qui la rend incomplète. */
export async function apercuExport(ex: Executant, debut: string, fin: string) {
  if (fin < debut) throw new ErreurMetier(400, 'PERIODE_INVALIDE', 'La fin précède le début.');
  const pieces = await piecesDuLot(ex, { id: 0, statut: 'EN_ATTENTE', debut, fin });
  const r = await requete(ex).input('d', sql.Date, debut).input('f', sql.Date, fin).query(`
    SELECT (SELECT COUNT(*) FROM compta.ecriture_entete WHERE statut = N'BROUILLON' AND date_ecriture BETWEEN @d AND @f) AS brouillons,
           (SELECT COUNT(*) FROM compta.v_operation_sans_ecriture v
            WHERE v.date_operation BETWEEN @d AND @f AND NOT EXISTS (${EXEMPTION_SOUSCRIPTION('v')})) AS sansEcriture,
           (SELECT COUNT(*) FROM compta.periode_comptable WHERE statut = N'OUVERTE' AND date_debut <= @f AND date_fin >= @d) AS periodesOuvertes`);
  const a = r.recordset[0] as { brouillons: number; sansEcriture: number; periodesOuvertes: number };
  return {
    debut, fin, pieces: pieces.length,
    debit: arrondi(pieces.reduce((t, p) => t + p.debit, 0)), credit: arrondi(pieces.reduce((t, p) => t + p.credit, 0)),
    desequilibrees: pieces.filter((p) => p.ecart !== 0).map((p) => p.numero as string),
    ...a,
  };
}

export async function listerLots(ex: Executant, f: { statut: (typeof STATUTS_LOT)[number]; page: number }) {
  const r = await requete(ex).input('statut', sql.NVarChar(32), f.statut)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT ${COLONNES_LOT},
             (SELECT COUNT(*) FROM compta.ecriture_entete e WHERE e.id_export_ecriture = x.id) AS pieces
      ${DEPUIS_LOT} WHERE x.statut = @statut
      ORDER BY x.cree_le DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset);
}

async function lireLot(ex: Executant, id: number, verrou = false) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT ${COLONNES_LOT}, d.chemin_fichier AS chemin, d.empreinte
    FROM compta.export_ecriture x ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
    LEFT JOIN securite.utilisateur uv ON uv.id = x.valide_par
    LEFT JOIN securite.utilisateur ua ON ua.id = x.annule_par
    LEFT JOIN referentiel.document d ON d.id = x.id_document
    WHERE x.id = @id`);
  const lot = r.recordset[0] as {
    id: number; numero: string; statut: string; debut: string; fin: string; creePar: string; chemin: string | null; empreinte: string | null;
    fichier: string | null;
  } & Record<string, unknown> | undefined;
  if (!lot) throw new ErreurMetier(404, 'LOT_INCONNU', 'Lot d’export introuvable.');
  return lot;
}

export async function ficheLot(ex: Executant, id: number) {
  const { chemin: _c, empreinte: _e, ...lot } = await lireLot(ex, id);
  const pieces = await piecesDuLot(ex, lot);
  const motif = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT TOP 1 JSON_VALUE(detail, '$.motif') AS motif FROM securite.evenement_audit
    WHERE entite = N'compta.export_ecriture' AND id_entite = @id AND action = N'EXPORT_COMPTABLE_ANNULE' ORDER BY id DESC`);
  return {
    lot: { ...lot, motifAnnulation: (motif.recordset[0]?.motif as string | undefined) ?? null },
    pieces,
    totaux: { pieces: pieces.length, debit: arrondi(pieces.reduce((t, p) => t + p.debit, 0)), credit: arrondi(pieces.reduce((t, p) => t + p.credit, 0)) },
  };
}

/** Prépare un lot sur une période ; il ne fige rien tant qu'un second utilisateur ne l'a pas validé. */
export async function creerLot(tx: sql.Transaction, auteur: Auteur, s: { debut: string; fin: string; libelle: string | null }) {
  exigerUtilisateur(auteur);
  const attente = await requete(tx).query(`SELECT TOP 1 numero FROM compta.export_ecriture WITH (UPDLOCK, HOLDLOCK) WHERE statut = N'EN_ATTENTE'`);
  if (attente.recordset.length) {
    throw new ErreurMetier(409, 'LOT_EN_ATTENTE', `Le lot ${attente.recordset[0]!.numero} attend sa validation : un seul lot se prépare à la fois.`);
  }
  const a = await apercuExport(tx, s.debut, s.fin);
  if (!a.pieces) throw new ErreurMetier(409, 'LOT_VIDE', 'Aucune pièce validée à exporter sur cette période.');
  const numero = await prochainNumero(tx, PREFIXE_LOT, Number(s.fin.slice(0, 4)), auteur.login);
  const r = await requete(tx).input('numero', sql.NVarChar(64), numero).input('libelle', sql.NVarChar(255), s.libelle)
    .input('d', sql.Date, s.debut).input('f', sql.Date, s.fin).input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO compta.export_ecriture (numero, libelle, date_debut, date_fin, statut, cree_par)
      OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@numero, @libelle, @d, @f, N'EN_ATTENTE', @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'EXPORT_COMPTABLE_PREPARE', entite: 'compta.export_ecriture', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero, debut: s.debut, fin: s.fin, pieces: a.pieces, debit: a.debit },
  });
  return { id, numero, pieces: a.pieces, debit: a.debit };
}

/** Lignes du fichier remis à Sage : une ligne d'écriture par ligne de pièce, champs aux longueurs de Sage. */
async function fichierSage(ex: Executant, idLot: number, numero: string) {
  const r = await requete(ex).input('lot', sql.BigInt, idLot).query(`
    SELECT j.code AS journal, ${jour('e.date_ecriture', 'date')}, e.numero, COALESCE(e.numero_piece, e.reference) AS reference,
           c.numero AS compte, l.libelle, e.libelle AS libellePiece, l.debit, l.credit, t.code AS tiersCode, t.nom_ou_raison_sociale AS tiers
    FROM compta.ecriture_ligne l
    JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
    JOIN compta.journal j ON j.id = e.id_journal
    JOIN compta.compte_general c ON c.id = l.id_compte_general
    LEFT JOIN referentiel.tiers t ON t.id = l.id_tiers
    WHERE e.id_export_ecriture = @lot
    ORDER BY e.date_ecriture, j.code, e.numero, l.id`);
  const lignes: CelluleXlsx[][] = [
    ['Code journal', 'Date', 'N° pièce', 'Référence', 'N° compte général', 'N° compte tiers', 'Libellé écriture', 'Débit', 'Crédit', 'Tiers BEKO', 'Pièce BEKO'],
    ...r.recordset.map((x) => [
      x.journal, { date: x.date as string }, (x.numero as string).replace(/-/g, '').slice(0, SAGE.piece),
      ((x.reference as string | null) ?? '').slice(0, SAGE.reference), x.compte, null,
      ((x.libelle as string | null) ?? (x.libellePiece as string | null) ?? '').slice(0, SAGE.libelle),
      Number(x.debit) || null, Number(x.credit) || null,
      x.tiersCode ? `${x.tiersCode} ${x.tiers}` : null, x.numero,
    ]),
  ];
  return { contenu: versXlsx({ nom: 'Ecritures', lignes, grasses: new Set([0]), largeurs: [8, 11, 15, 18, 12, 10, 36, 14, 14, 30, 16] }), lignes: r.recordset.length, nom: `${numero}.xlsx` };
}

/**
 * Validation du lot par un autre utilisateur que celui qui l'a préparé : les pièces validées de la période passent à
 * « exportée » (lignes figées par le schéma), le fichier Excel est produit et archivé avec son empreinte.
 */
export async function validerLot(tx: sql.Transaction, auteur: Auteur, depot: Depot, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const lot = await lireLot(tx, id, true);
  if (lot.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'LOT_TRAITE', `Le lot ${lot.numero} n’est plus en attente.`);
  if (lot.creePar === auteur.login) {
    throw new ErreurMetier(403, 'VALIDEUR_AUTEUR', 'Le lot est validé par une autre personne que celle qui l’a préparé.');
  }
  const a = await apercuExport(tx, lot.debut, lot.fin);
  if (!a.pieces) throw new ErreurMetier(409, 'LOT_VIDE', 'Aucune pièce validée à exporter sur cette période.');
  if (a.desequilibrees.length) {
    throw new ErreurMetier(409, 'PIECE_DESEQUILIBREE', `Pièces déséquilibrées : ${a.desequilibrees.join(', ')}. Le lot ne peut pas partir.`);
  }
  await requete(tx).input('lot', sql.BigInt, id).input('d', sql.Date, lot.debut).input('f', sql.Date, lot.fin)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE e SET statut = N'EXPORTEE', id_export_ecriture = @lot, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      FROM compta.ecriture_entete e
      WHERE e.statut = N'VALIDEE' AND e.date_ecriture BETWEEN @d AND @f AND ${EXPORTABLE('e')}`);
  const f = await fichierSage(tx, id, lot.numero);
  const doc = await archiverFichier(tx, auteur, depot, {
    typeEntite: 'EXPORT_COMPTABLE', idEntite: id, nomFichier: f.nom, dateDocument: lot.fin, reference: lot.numero,
  }, f.contenu);
  await requete(tx).input('id', sql.BigInt, id).input('u', sql.BigInt, idUtilisateur).input('doc', sql.BigInt, doc.id)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE compta.export_ecriture SET statut = N'VALIDE', valide_par = @u, valide_le = SYSUTCDATETIME(), id_document = @doc,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur, action: 'EXPORT_COMPTABLE_VALIDE', entite: 'compta.export_ecriture', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: lot.numero, pieces: a.pieces, lignes: f.lignes, debit: a.debit, empreinte: doc.empreinte },
  });
  return { id, numero: lot.numero, pieces: a.pieces, lignes: f.lignes, fichier: f.nom };
}

/**
 * Annule un lot. En attente, rien n'a bougé. Validé, ses pièces redeviennent exportables : à ne faire que si Sage a
 * refusé le fichier, ce que le motif doit dire ; le fichier reste archivé.
 */
export async function annulerLot(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const lot = await lireLot(tx, id, true);
  if (lot.statut === 'ANNULE') throw new ErreurMetier(409, 'LOT_TRAITE', `Le lot ${lot.numero} est déjà annulé.`);
  let liberees = 0;
  if (lot.statut === 'VALIDE') {
    const r = await requete(tx).input('lot', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE compta.ecriture_entete SET statut = N'VALIDEE', id_export_ecriture = NULL, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_export_ecriture = @lot`);
    liberees = r.rowsAffected[0] ?? 0;
  }
  await requete(tx).input('id', sql.BigInt, id).input('u', sql.BigInt, idUtilisateur).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE compta.export_ecriture SET statut = N'ANNULE', annule_par = @u, annule_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur, action: 'EXPORT_COMPTABLE_ANNULE', entite: 'compta.export_ecriture', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: lot.numero, statut: lot.statut, liberees, motif },
  });
  return { id, numero: lot.numero, liberees };
}

/** Fichier d'un lot validé, vérifié contre son empreinte ; chaque téléchargement est tracé. */
export async function fichierLot(ex: Executant, auteur: Auteur, depot: Depot, id: number) {
  const lot = await lireLot(ex, id);
  if (!lot.chemin || !lot.fichier) throw new ErreurMetier(404, 'FICHIER_ABSENT', `Le lot ${lot.numero} n’a pas encore de fichier : il est produit à la validation.`);
  const contenu = await contenuVerifie(depot, lot.chemin, lot.empreinte);
  await auditer(ex, {
    idUtilisateur: auteur.id, action: 'EXPORT_COMPTABLE_TELECHARGE', entite: 'compta.export_ecriture', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: lot.numero },
  });
  return { nom: lot.fichier, contenu };
}

// ---------------------------------------------------------------------------------------------------------------
// Contrôles

export async function controles(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(v.id_ecriture_entete AS INT) AS id, v.numero, v.origine, v.statut, v.lignes, v.total_debit AS debit, v.total_credit AS credit, v.ecart
    FROM compta.v_ecriture_equilibre v WHERE v.ecart <> 0 AND v.statut <> N'BROUILLON' ORDER BY v.numero;

    SELECT CAST(v.id_operation AS INT) AS idOperation, v.numero, v.type_operation AS typeOperation, t.libelle AS typeLibelle,
           ${jour('v.date_operation', 'dateOperation')},
           CASE WHEN EXISTS (${EXEMPTION_SOUSCRIPTION('v')}) THEN N'Souscription réglée hors de la société : seuls les titres bougent (Q-59)' END AS exemption
    FROM compta.v_operation_sans_ecriture v JOIN referentiel.type_operation t ON t.code = v.type_operation
    ORDER BY v.date_operation DESC, v.numero;

    SELECT CAST(e.id AS INT) AS id, e.numero, ${jour('e.date_ecriture', 'dateEcriture')}, e.libelle, us.login AS saisiPar, e.cree_le AS creeLe
    FROM compta.ecriture_entete e LEFT JOIN securite.utilisateur us ON us.id = e.saisi_par
    WHERE e.statut = N'BROUILLON' ORDER BY e.cree_le;

    SELECT CAST(p.id AS INT) AS id, p.exercice, p.periode, ${jour('p.date_fin', 'fin')}
    FROM compta.periode_comptable p
    WHERE p.statut = N'OUVERTE' AND p.date_fin < DATEFROMPARTS(YEAR(SYSUTCDATETIME()), MONTH(SYSUTCDATETIME()), 1)
    ORDER BY p.date_debut`);
  const [desequilibrees, sansEcriture, brouillons, periodes] = r.recordsets as unknown as Record<string, unknown>[][];
  return {
    desequilibrees: desequilibrees!.map((x) => ({ ...x, debit: Number(x.debit), credit: Number(x.credit), ecart: Number(x.ecart) })),
    operationsSansEcriture: sansEcriture,
    brouillons,
    periodesEchuesOuvertes: periodes,
    typesSansSchema: await typesSansSchema(ex),
  };
}