import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import { jour } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, type Lecteur } from '../portefeuille/visibilite.js';

/**
 * États comptables (EXF-250) : balance générale, grand livre, balance des tiers, journal et sa centralisation. Ils ne
 * lisent que les pièces validées ou exportées. Le report à nouveau suit la règle OHADA : les comptes de bilan
 * (classes 1 à 5) reprennent tout ce qui précède la période ; les comptes de gestion (classes 6 à 8) repartent du
 * début de l'exercice. BEKO n'écrit que ses propres pièces : les soldes d'ouverture tenus dans Sage n'y figurent pas.
 */

export const CLASSES_OHADA: Record<string, string> = {
  '1': 'Comptes de ressources durables',
  '2': 'Comptes d’actif immobilisé',
  '3': 'Comptes de stocks',
  '4': 'Comptes de tiers',
  '5': 'Comptes de trésorerie',
  '6': 'Comptes de charges des activités ordinaires',
  '7': 'Comptes de produits des activités ordinaires',
  '8': 'Comptes des autres charges et des autres produits',
  '9': 'Comptes des engagements hors bilan et de la comptabilité analytique',
};

/** Au-delà, le grand livre et le journal demandent de restreindre la période ou le compte. */
export const LIGNES_MAX = 5000;

export interface CritereEtat {
  debut: string;
  fin: string;
  /** Début du numéro de compte (706, 4731…). */
  compte?: string;
  idJournal?: number;
  /** Nombre de chiffres du regroupement de la balance ; 0 ou absent : comptes de détail. */
  regroupement?: number;
}

export interface Montants {
  reportDebit: number;
  reportCredit: number;
  mouvementDebit: number;
  mouvementCredit: number;
  soldeDebit: number;
  soldeCredit: number;
}

const arrondi = (v: number) => Math.round(v * 10_000) / 10_000;
const COMPTABILISEES = `e.statut IN (N'VALIDEE', N'EXPORTEE')`;
const motifCompte = (c?: string) => (c?.trim() ? `${c.trim().replace(/[\\%_[]/g, (x) => `\\${x}`)}%` : null);

function controler(c: CritereEtat) {
  if (!c.debut || !c.fin) throw new ErreurMetier(400, 'PARAMETRE_REQUIS', 'Renseignez le début et la fin de la période.');
  if (c.debut > c.fin) throw new ErreurMetier(400, 'PARAMETRE_INVALIDE', 'La date de début suit la date de fin.');
}

/** Début de l'exercice qui contient une date ; à défaut d'exercice ouvert, le 1er janvier. */
const DEBUT_EXERCICE = `
  DECLARE @exercice DATE = COALESCE(
    (SELECT MIN(p2.date_debut) FROM compta.periode_comptable p
     JOIN compta.periode_comptable p2 ON p2.exercice = p.exercice
     WHERE @d BETWEEN p.date_debut AND p.date_fin),
    DATEFROMPARTS(YEAR(@d), 1, 1));`;

/** Une ligne entre au report si elle précède la période, et, pour un compte de gestion, suit le début de l'exercice. */
const AU_REPORT = `(e.date_ecriture < @d AND (c.classe IN (N'1', N'2', N'3', N'4', N'5') OR e.date_ecriture >= @exercice))`;
const DANS_PERIODE = `e.date_ecriture BETWEEN @d AND @f`;

function montants(avD: number, avC: number, mvD: number, mvC: number): Montants {
  const report = arrondi(avD - avC);
  const solde = arrondi(report + mvD - mvC);
  return {
    reportDebit: Math.max(report, 0), reportCredit: Math.max(-report, 0),
    mouvementDebit: arrondi(mvD), mouvementCredit: arrondi(mvC),
    soldeDebit: Math.max(solde, 0), soldeCredit: Math.max(-solde, 0),
  };
}

const ZERO: Montants = { reportDebit: 0, reportCredit: 0, mouvementDebit: 0, mouvementCredit: 0, soldeDebit: 0, soldeCredit: 0 };
const ajouter = (a: Montants, b: Montants): Montants => ({
  reportDebit: arrondi(a.reportDebit + b.reportDebit), reportCredit: arrondi(a.reportCredit + b.reportCredit),
  mouvementDebit: arrondi(a.mouvementDebit + b.mouvementDebit), mouvementCredit: arrondi(a.mouvementCredit + b.mouvementCredit),
  soldeDebit: arrondi(a.soldeDebit + b.soldeDebit), soldeCredit: arrondi(a.soldeCredit + b.soldeCredit),
});

// ---------------------------------------------------------------------------------------------------------------
// Balance générale

export interface LigneBalance extends Montants { numero: string; libelle: string; classe: string }

export async function balanceGenerale(ex: Executant, c: CritereEtat) {
  controler(c);
  const r = await requete(ex).input('d', sql.Date, c.debut).input('f', sql.Date, c.fin).input('compte', sql.NVarChar(40), motifCompte(c.compte))
    .query(`${DEBUT_EXERCICE}
      SELECT c.numero, c.libelle, c.classe,
             SUM(CASE WHEN ${AU_REPORT} THEN l.debit ELSE 0 END) AS avD, SUM(CASE WHEN ${AU_REPORT} THEN l.credit ELSE 0 END) AS avC,
             SUM(CASE WHEN ${DANS_PERIODE} THEN l.debit ELSE 0 END) AS mvD, SUM(CASE WHEN ${DANS_PERIODE} THEN l.credit ELSE 0 END) AS mvC
      FROM compta.ecriture_ligne l
      JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
      JOIN compta.compte_general c ON c.id = l.id_compte_general
      WHERE ${COMPTABILISEES} AND e.date_ecriture <= @f AND (@compte IS NULL OR c.numero LIKE @compte ESCAPE N'\\')
      GROUP BY c.numero, c.libelle, c.classe
      ORDER BY c.numero`);
  let lignes: LigneBalance[] = r.recordset
    .map((x) => ({ numero: x.numero as string, libelle: x.libelle as string, classe: (x.classe as string) ?? (x.numero as string).slice(0, 1),
      ...montants(Number(x.avD), Number(x.avC), Number(x.mvD), Number(x.mvC)) }))
    .filter((x) => x.reportDebit || x.reportCredit || x.mouvementDebit || x.mouvementCredit);

  const k = c.regroupement ?? 0;
  if (k > 0) {
    const groupes = new Map<string, LigneBalance>();
    for (const x of lignes) {
      const cle = x.numero.slice(0, k);
      const g = groupes.get(cle) ?? { numero: cle, libelle: '', classe: x.classe, ...ZERO };
      // Le solde d'un regroupement est celui de ses comptes compensés entre eux.
      const net = arrondi(g.soldeDebit - g.soldeCredit + x.soldeDebit - x.soldeCredit);
      const report = arrondi(g.reportDebit - g.reportCredit + x.reportDebit - x.reportCredit);
      groupes.set(cle, {
        ...g,
        reportDebit: Math.max(report, 0), reportCredit: Math.max(-report, 0),
        mouvementDebit: arrondi(g.mouvementDebit + x.mouvementDebit), mouvementCredit: arrondi(g.mouvementCredit + x.mouvementCredit),
        soldeDebit: Math.max(net, 0), soldeCredit: Math.max(-net, 0),
      });
    }
    const libelles = await requete(ex).query(`
      SELECT numero, libelle FROM compta.compte_general WHERE type_compte = N'TOTAL' AND LEN(numero) = ${Number(k)}`);
    const nomDe = new Map(libelles.recordset.map((x) => [x.numero as string, x.libelle as string]));
    lignes = [...groupes.values()].map((g) => ({ ...g, libelle: nomDe.get(g.numero) ?? '' }));
  }

  const classes = new Map<string, Montants>();
  for (const x of lignes) classes.set(x.classe, ajouter(classes.get(x.classe) ?? ZERO, x));
  const total = lignes.reduce<Montants>((t, x) => ajouter(t, x), ZERO);
  return {
    debut: c.debut, fin: c.fin, regroupement: k,
    lignes,
    classes: [...classes.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([classe, m]) => ({ classe, libelle: CLASSES_OHADA[classe] ?? `Classe ${classe}`, ...m })),
    total,
    equilibree: total.mouvementDebit === total.mouvementCredit && arrondi(total.soldeDebit - total.soldeCredit) === arrondi(total.reportDebit - total.reportCredit),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Grand livre

export interface MouvementGrandLivre {
  idPiece: number; piece: string; date: string; journal: string; libelle: string | null; tiers: string | null;
  debit: number; credit: number; solde: number;
}

export async function grandLivre(ex: Executant, l: Lecteur, c: CritereEtat) {
  controler(c);
  const base = () => avecLecteur(requete(ex), l).input('d', sql.Date, c.debut).input('f', sql.Date, c.fin)
    .input('compte', sql.NVarChar(40), motifCompte(c.compte)).input('journal', sql.BigInt, c.idJournal ?? null);
  const n = await base().query(`
    SELECT COUNT(*) AS n FROM compta.ecriture_ligne l
    JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
    JOIN compta.compte_general c ON c.id = l.id_compte_general
    WHERE ${COMPTABILISEES} AND ${DANS_PERIODE} AND (@compte IS NULL OR c.numero LIKE @compte ESCAPE N'\\')
      AND (@journal IS NULL OR e.id_journal = @journal)`);
  if (Number(n.recordset[0]!.n) > LIGNES_MAX) {
    throw new ErreurMetier(400, 'TROP_DE_LIGNES',
      `${Number(n.recordset[0]!.n)} lignes : le grand livre en affiche ${LIGNES_MAX} au plus. Restreignez la période ou le compte.`);
  }
  const r = await base().query(`${DEBUT_EXERCICE}
    SELECT c.numero, c.libelle,
           SUM(CASE WHEN ${AU_REPORT} THEN l.debit - l.credit ELSE 0 END) AS report
    FROM compta.ecriture_ligne l
    JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
    JOIN compta.compte_general c ON c.id = l.id_compte_general
    WHERE ${COMPTABILISEES} AND e.date_ecriture <= @f AND (@compte IS NULL OR c.numero LIKE @compte ESCAPE N'\\')
    GROUP BY c.numero, c.libelle;

    SELECT c.numero, CAST(e.id AS INT) AS idPiece, e.numero AS piece, ${jour('e.date_ecriture', 'date')}, j.code AS journal,
           COALESCE(l.libelle, e.libelle) AS libelle,
           CASE WHEN t.id IS NULL THEN NULL WHEN cl.id IS NULL OR ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END AS tiers,
           l.debit, l.credit
    FROM compta.ecriture_ligne l
    JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
    JOIN compta.journal j ON j.id = e.id_journal
    JOIN compta.compte_general c ON c.id = l.id_compte_general
    LEFT JOIN referentiel.tiers t ON t.id = l.id_tiers
    LEFT JOIN referentiel.client cl ON cl.id_tiers = t.id
    WHERE ${COMPTABILISEES} AND ${DANS_PERIODE} AND (@compte IS NULL OR c.numero LIKE @compte ESCAPE N'\\')
      AND (@journal IS NULL OR e.id_journal = @journal)
    ORDER BY c.numero, e.date_ecriture, e.numero, l.id`);
  const [reports, mouvements] = r.recordsets as unknown as Record<string, unknown>[][];
  const parCompte = new Map<string, { numero: string; libelle: string; report: number; lignes: MouvementGrandLivre[] }>();
  for (const x of reports!) {
    parCompte.set(x.numero as string, { numero: x.numero as string, libelle: x.libelle as string, report: arrondi(Number(x.report)), lignes: [] });
  }
  for (const x of mouvements!) parCompte.get(x.numero as string)?.lignes.push({
    idPiece: Number(x.idPiece), piece: x.piece as string, date: x.date as string, journal: x.journal as string,
    libelle: (x.libelle as string) ?? null, tiers: (x.tiers as string) ?? null, debit: Number(x.debit), credit: Number(x.credit), solde: 0,
  });
  const comptes = [...parCompte.values()]
    // Filtré par journal, le grand livre ne montre que les comptes mouvementés par ce journal.
    .filter((x) => x.lignes.length || (!c.idJournal && x.report !== 0))
    .sort((a, b) => a.numero.localeCompare(b.numero))
    .map((x) => {
      let solde = x.report;
      for (const m of x.lignes) m.solde = solde = arrondi(solde + m.debit - m.credit);
      const debit = arrondi(x.lignes.reduce((t, m) => t + m.debit, 0));
      const credit = arrondi(x.lignes.reduce((t, m) => t + m.credit, 0));
      return { ...x, debit, credit, solde };
    });
  return {
    debut: c.debut, fin: c.fin, comptes,
    total: {
      debit: arrondi(comptes.reduce((t, x) => t + x.debit, 0)), credit: arrondi(comptes.reduce((t, x) => t + x.credit, 0)),
      lignes: comptes.reduce((t, x) => t + x.lignes.length, 0),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Balance des tiers

export interface LigneBalanceTiers extends Montants { code: string | null; tiers: string; compte: string; compteLibelle: string; visible: boolean }

/**
 * Soldes par tiers et par compte. Un client que le lecteur ne voit pas (compte sensible, autre agence) est regroupé,
 * sans nom, avec les autres tiers non visibles du même compte : le total reste celui de la balance générale.
 */
export async function balanceTiers(ex: Executant, l: Lecteur, c: CritereEtat) {
  controler(c);
  const r = await avecLecteur(requete(ex), l).input('d', sql.Date, c.debut).input('f', sql.Date, c.fin)
    .input('compte', sql.NVarChar(40), motifCompte(c.compte)).query(`${DEBUT_EXERCICE}
      SELECT t.code, t.nom_ou_raison_sociale AS tiers, c.numero AS compte, c.libelle AS compteLibelle, v.visible,
             SUM(CASE WHEN ${AU_REPORT} THEN l.debit ELSE 0 END) AS avD, SUM(CASE WHEN ${AU_REPORT} THEN l.credit ELSE 0 END) AS avC,
             SUM(CASE WHEN ${DANS_PERIODE} THEN l.debit ELSE 0 END) AS mvD, SUM(CASE WHEN ${DANS_PERIODE} THEN l.credit ELSE 0 END) AS mvC
      FROM compta.ecriture_ligne l
      JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
      JOIN compta.compte_general c ON c.id = l.id_compte_general
      JOIN referentiel.tiers t ON t.id = l.id_tiers
      LEFT JOIN referentiel.client cl ON cl.id_tiers = t.id
      OUTER APPLY (SELECT CAST(CASE WHEN cl.id IS NULL OR ${clientVisible('cl')} THEN 1 ELSE 0 END AS BIT) AS visible) v
      WHERE ${COMPTABILISEES} AND e.date_ecriture <= @f AND (@compte IS NULL OR c.numero LIKE @compte ESCAPE N'\\')
      GROUP BY t.code, t.nom_ou_raison_sociale, c.numero, c.libelle, v.visible
      ORDER BY c.numero, t.nom_ou_raison_sociale`);
  const lignes = new Map<string, LigneBalanceTiers>();
  for (const x of r.recordset) {
    const visible = Boolean(x.visible);
    const m = montants(Number(x.avD), Number(x.avC), Number(x.mvD), Number(x.mvC));
    if (!m.reportDebit && !m.reportCredit && !m.mouvementDebit && !m.mouvementCredit) continue;
    const cle = visible ? `${x.compte}|${x.code}` : `${x.compte}|~`;
    const avant = lignes.get(cle);
    if (avant) {
      const report = arrondi(avant.reportDebit - avant.reportCredit + m.reportDebit - m.reportCredit);
      const solde = arrondi(avant.soldeDebit - avant.soldeCredit + m.soldeDebit - m.soldeCredit);
      lignes.set(cle, {
        ...avant, reportDebit: Math.max(report, 0), reportCredit: Math.max(-report, 0),
        mouvementDebit: arrondi(avant.mouvementDebit + m.mouvementDebit), mouvementCredit: arrondi(avant.mouvementCredit + m.mouvementCredit),
        soldeDebit: Math.max(solde, 0), soldeCredit: Math.max(-solde, 0),
      });
    } else {
      lignes.set(cle, {
        code: visible ? (x.code as string) : null, tiers: visible ? (x.tiers as string) : 'Tiers non visibles',
        compte: x.compte as string, compteLibelle: x.compteLibelle as string, visible, ...m,
      });
    }
  }
  const liste = [...lignes.values()].sort((a, b) => a.compte.localeCompare(b.compte) || Number(b.visible) - Number(a.visible) || a.tiers.localeCompare(b.tiers));
  const comptes = new Map<string, Montants & { compte: string; compteLibelle: string; tiers: number }>();
  for (const x of liste) {
    const g = comptes.get(x.compte) ?? { compte: x.compte, compteLibelle: x.compteLibelle, tiers: 0, ...ZERO };
    comptes.set(x.compte, { ...g, ...ajouter(g, x), tiers: g.tiers + 1 });
  }
  return {
    debut: c.debut, fin: c.fin, lignes: liste, comptes: [...comptes.values()],
    total: liste.reduce<Montants>((t, x) => ajouter(t, x), ZERO),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Journal et centralisation

export async function journal(ex: Executant, l: Lecteur, c: CritereEtat) {
  controler(c);
  const base = () => avecLecteur(requete(ex), l).input('d', sql.Date, c.debut).input('f', sql.Date, c.fin)
    .input('journal', sql.BigInt, c.idJournal ?? null);
  const n = await base().query(`
    SELECT COUNT(*) AS n FROM compta.ecriture_ligne l JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
    WHERE ${COMPTABILISEES} AND ${DANS_PERIODE} AND (@journal IS NULL OR e.id_journal = @journal)`);
  if (Number(n.recordset[0]!.n) > LIGNES_MAX) {
    throw new ErreurMetier(400, 'TROP_DE_LIGNES',
      `${Number(n.recordset[0]!.n)} lignes : le journal en affiche ${LIGNES_MAX} au plus. Restreignez la période ou choisissez un journal.`);
  }
  const r = await base().query(`
    SELECT CAST(e.id AS INT) AS idPiece, e.numero AS piece, ${jour('e.date_ecriture', 'date')}, j.code AS journal, j.libelle AS journalLibelle,
           e.libelle AS libellePiece, e.reference, c.numero AS compte, c.libelle AS compteLibelle,
           CASE WHEN t.id IS NULL THEN NULL WHEN cl.id IS NULL OR ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END AS tiers,
           l.libelle, l.debit, l.credit
    FROM compta.ecriture_ligne l
    JOIN compta.ecriture_entete e ON e.id = l.id_ecriture_entete
    JOIN compta.journal j ON j.id = e.id_journal
    JOIN compta.compte_general c ON c.id = l.id_compte_general
    LEFT JOIN referentiel.tiers t ON t.id = l.id_tiers
    LEFT JOIN referentiel.client cl ON cl.id_tiers = t.id
    WHERE ${COMPTABILISEES} AND ${DANS_PERIODE} AND (@journal IS NULL OR e.id_journal = @journal)
    ORDER BY j.code, e.date_ecriture, e.numero, l.id`);
  type Piece = {
    idPiece: number; piece: string; date: string; journal: string; journalLibelle: string; libelle: string | null; reference: string | null;
    debit: number; credit: number;
    lignes: { compte: string; compteLibelle: string; tiers: string | null; libelle: string | null; debit: number; credit: number }[];
  };
  const pieces = new Map<number, Piece>();
  const centralisation = new Map<string, { journal: string; journalLibelle: string; mois: string; pieces: Set<number>; debit: number; credit: number }>();
  for (const x of r.recordset) {
    const id = Number(x.idPiece);
    const p: Piece = pieces.get(id) ?? {
      idPiece: id, piece: x.piece, date: x.date, journal: x.journal, journalLibelle: x.journalLibelle,
      libelle: x.libellePiece ?? null, reference: x.reference ?? null, debit: 0, credit: 0, lignes: [],
    };
    const debit = Number(x.debit);
    const credit = Number(x.credit);
    p.lignes.push({ compte: x.compte, compteLibelle: x.compteLibelle, tiers: x.tiers ?? null, libelle: x.libelle ?? null, debit, credit });
    p.debit = arrondi(p.debit + debit);
    p.credit = arrondi(p.credit + credit);
    pieces.set(id, p);
    const cle = `${x.journal}|${(x.date as string).slice(0, 7)}`;
    const g = centralisation.get(cle) ?? { journal: x.journal, journalLibelle: x.journalLibelle, mois: (x.date as string).slice(0, 7), pieces: new Set<number>(), debit: 0, credit: 0 };
    g.pieces.add(id);
    g.debit = arrondi(g.debit + debit);
    g.credit = arrondi(g.credit + credit);
    centralisation.set(cle, g);
  }
  const liste = [...pieces.values()];
  return {
    debut: c.debut, fin: c.fin,
    pieces: liste,
    centralisation: [...centralisation.values()].map(({ pieces: p, ...g }) => ({ ...g, pieces: p.size })),
    total: {
      pieces: liste.length, debit: arrondi(liste.reduce((t, p) => t + p.debit, 0)), credit: arrondi(liste.reduce((t, p) => t + p.credit, 0)),
    },
  };
}
