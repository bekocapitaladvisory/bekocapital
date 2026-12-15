import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { declencher } from '../noyau/alertes.js';
import { jourDe, jourPrecedent } from '../noyau/calendrier.js';
import { jour } from '../portefeuille/lecture.js';
import { echeancesObligations } from '../portefeuille/sdb.js';
import { couponCouru, type Obligation } from '../portefeuille/valorisation.js';
import { auditer, historiser } from '../securite/depot.js';
import * as simulation from './simulation.js';
import type { Flux, Methode, ParametresCourbe } from './simulation.js';

/**
 * Pricing des obligations (EXF-213, FON-10, RGM-123 à RGM-128 ; Q-97). Chaque jour de séance :
 *  1. les points de la courbe sont proposés à partir des cours de clôture : rendement actuariel de chaque obligation
 *     vivante au prix plein (cours pied de coupon + coupon couru), maturité résiduelle en années ; l'utilisateur en
 *     écarte (poids nul), en pondère, ou corrige un taux (résultat d'adjudication, saisie) ;
 *  2. le service de calcul ajuste la courbe (Nelson-Siegel, Svensson en option) ; la courbe est enregistrée
 *     CALCULEE, avec ses points et les taux du modèle sur une grille ; échec de convergence : ALR-083 ; paramètre qui
 *     varie de plus de deux écarts-types de ses variations passées : ALR-082 ;
 *  3. une autre personne la valide (une seule courbe validée par date et par type) ;
 *  4. les prix théoriques de la séance se calculent sur la dernière courbe validée à cette date, plus l'écart de
 *     l'émetteur : chaque flux de l'échéancier validé actualisé au taux de sa maturité ; écart au cours de clôture
 *     au-delà du seuil d'ALR-081 (3 %) : alerte ; une autre personne valide les prix retenus (RGM-073).
 * Taux, écarts et écarts au marché sont des fractions (0,065 pour 6,5 %) ; prix par titre, dans la devise du titre.
 */

export const GRILLE = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20];
/** Maturité en deçà de laquelle un point proposé part écarté : le rendement d'un titre presque échu est instable. */
export const MATURITE_MIN_PROPOSEE = 0.25;
/** Rendements proposés écartés d'office, hors de cette plage (cours manifestement faux ou périmé). */
export const TAUX_PLAUSIBLES = [0, 0.25] as const;
const SEUIL_ECART_DEFAUT = 0.03;
/** Variations jugées anormales tant que l'historique compte moins de cinq variations (τ : en proportion). */
const VARIATIONS_DEFAUT: Record<string, number> = { beta0: 0.005, beta1: 0.01, beta2: 0.01, beta3: 0.01, tau: 0.5, tau2: 0.5 };
const HISTORIQUE_MIN = 5;
/** Part du nominal que l'échéancier peut ne pas rembourser (arrondis de la reprise) sans que le titre soit écarté. */
const TOLERANCE_REMBOURSEMENT = 0.01;

const COURBE = 'valorisation.courbe';
const PRIX = 'valorisation.prix_theorique';
const SPREAD = 'valorisation.spread_emetteur';

const jours = (de: string, a: string) => Math.round((Date.parse(a) - Date.parse(de)) / 86_400_000);
const annees = (de: string, a: string) => jours(de, a) / 365;
const fr = (d: string) => d.split('-').reverse().join('/');
const decimal = (x: number, n: number) => x.toFixed(n);

async function seance(ex: Executant, idSeance: number) {
  const r = await requete(ex).input('s', sql.BigInt, idSeance).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'date')}, statut FROM tenue.seance WHERE id = @s`);
  const s = r.recordset[0] as { id: number; date: string; statut: string } | undefined;
  if (!s) throw new ErreurMetier(404, 'SEANCE_INCONNUE', 'Séance introuvable.');
  return s;
}

async function exigerTypeCourbe(ex: Executant, type: string) {
  const r = await requete(ex).input('t', sql.NVarChar(64), type).query(`
    SELECT 1 AS ok FROM referentiel.liste_valeur WHERE code_domaine = N'TYPE_COURBE' AND code = @t AND actif = 1`);
  if (!r.recordset.length) throw new ErreurMetier(400, 'TYPE_COURBE_INCONNU', `« ${type} » n’est pas un type de courbe (liste TYPE_COURBE).`);
}

export async function typesCourbe(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT code, libelle FROM referentiel.liste_valeur WHERE code_domaine = N'TYPE_COURBE' AND actif = 1 ORDER BY ordre, libelle`);
  return r.recordset as { code: string; libelle: string }[];
}

// --- Obligations vivantes et leurs flux ---------------------------------------------------------------------------

interface TitreVivant {
  id: number;
  code: string;
  isin: string | null;
  libelle: string;
  idEmetteur: number | null;
  emetteur: string | null;
  dateEcheance: string;
  /** Cours de clôture par titre, pour le nominal restant à la séance (EOBDE amorti à 40 % : cours 4 000). */
  coursCloture: number | null;
  coursValide: boolean;
  obligation: Obligation;
  flux: Flux[];
  maturite: number;
}

/**
 * Obligations actives non échues à la date, avec leurs flux futurs par titre (intérêts et capital de l'échéancier
 * validé, divisés par le nombre de titres) et le cours de clôture de la séance. Ne se pricent pas, et sont comptés à
 * part : les titres sans échéancier validé, et ceux dont l'échéancier ne rembourse pas le nominal (plusieurs
 * échéanciers repris d'Atlantis s'arrêtent avant le remboursement du capital).
 */
async function titresVivants(ex: Executant, idSeance: number, date: string, ids?: number[]) {
  const r = await requete(ex).input('s', sql.BigInt, idSeance).input('d', sql.Date, date)
    .input('ids', sql.NVarChar(sql.MAX), ids ? JSON.stringify(ids) : null).query(`
      SELECT CAST(t.id AS INT) AS id, t.code, t.code_isin AS isin, t.libelle, CAST(t.id_emetteur AS INT) AS idEmetteur,
             so.raison_sociale AS emetteur, t.valeur_nominale AS valeurNominale, ob.mode_amortissement AS modeAmortissement,
             ob.type_marche AS typeMarche, ob.periodicite, ob.taux_brut AS tauxBrut, ${jour('ob.date_jouissance', 'dateJouissance')},
             ${jour('ob.date_echeance', 'dateEcheance')}, c.cours_cloture AS coursCloture, CAST(ISNULL(c.valide, 0) AS BIT) AS coursValide
      FROM referentiel.titre t
      JOIN referentiel.titre_obligataire ob ON ob.id_titre = t.id
      LEFT JOIN referentiel.emetteur em ON em.id = t.id_emetteur
      LEFT JOIN referentiel.societe so ON so.id = em.id_societe
      LEFT JOIN referentiel.cours_titre c ON c.id_titre = t.id AND c.id_seance = @s AND c.cours_cloture > 0
      WHERE t.type_titre = N'OBL' AND t.statut = N'ACTIF' AND ob.echue = 0 AND ob.date_echeance > @d
        AND (@ids IS NULL OR t.id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids)))
      ORDER BY ob.date_echeance, t.code`);
  const lignes = r.recordset as Record<string, unknown>[];
  const tous = lignes.map((l) => l.id as number);
  const flux = new Map<number, Flux[]>();
  const rembourse = new Map<number, number>();
  if (tous.length) {
    const f = await requete(ex).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(tous)).query(`
      SELECT CAST(a.id_titre AS INT) AS idTitre, ${jour('e.date_echeance', 'date')},
             (ISNULL(e.interets, 0) + ISNULL(e.capital_rembourse, 0)) / e.nombre_titres AS montant,
             ISNULL(e.capital_rembourse, 0) / e.nombre_titres AS capital
      FROM referentiel.titre_tableau_amortissement a
      JOIN referentiel.titre_echeancier e ON e.id_tableau_amortissement = a.id
      WHERE a.statut = N'VALIDE' AND e.nombre_titres > 0
        AND a.id_titre IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))
      ORDER BY a.id_titre, e.date_echeance`);
    for (const x of f.recordset as { idTitre: number; date: string; montant: number; capital: number }[]) {
      rembourse.set(x.idTitre, (rembourse.get(x.idTitre) ?? 0) + Number(x.capital));
      if (x.date > date && Number(x.montant) > 0) {
        flux.set(x.idTitre, [...(flux.get(x.idTitre) ?? []), { t: annees(date, x.date), montant: Number(x.montant) }]);
      }
    }
  }
  const echeances = await echeancesObligations(ex, tous);
  const titres: TitreVivant[] = [];
  const sansEcheancier: string[] = [];
  const echeancierIncomplet: string[] = [];
  for (const l of lignes) {
    const id = l.id as number;
    const f = flux.get(id);
    if (!f?.length) {
      sansEcheancier.push(l.code as string);
      continue;
    }
    if ((rembourse.get(id) ?? 0) < Number(l.valeurNominale ?? 0) * (1 - TOLERANCE_REMBOURSEMENT)) {
      echeancierIncomplet.push(l.code as string);
      continue;
    }
    titres.push({
      id, code: l.code as string, isin: (l.isin as string | null) ?? null, libelle: l.libelle as string,
      idEmetteur: (l.idEmetteur as number | null) ?? null, emetteur: (l.emetteur as string | null) ?? null,
      dateEcheance: l.dateEcheance as string, coursCloture: l.coursCloture == null ? null : Number(l.coursCloture),
      coursValide: Boolean(l.coursValide),
      // Coupon couru brut : les flux actualisés sont bruts d'impôt.
      obligation: {
        valeurNominale: Number(l.valeurNominale ?? 0), modeAmortissement: (l.modeAmortissement as string | null) ?? null,
        typeMarche: (l.typeMarche as string | null) ?? null, periodicite: (l.periodicite as string | null) ?? null,
        tauxNet: l.tauxBrut == null ? null : Number(l.tauxBrut), tauxIrcm: 0, dateJouissance: (l.dateJouissance as string | null) ?? null,
        echeances: echeances.get(id) ?? [],
      },
      flux: f,
      maturite: f.at(-1)!.t,
    });
  }
  return { titres, sansEcheancier, echeancierIncomplet };
}

const couru = (t: TitreVivant, date: string) => couponCouru(t.obligation, date, date);

// --- Points de la courbe --------------------------------------------------------------------------------------------

export interface PointPropose {
  idTitre: number;
  code: string;
  isin: string | null;
  libelle: string;
  emetteur: string | null;
  dateEcheance: string;
  maturite: number;
  cours: number;
  coursValide: boolean;
  couponCouru: number;
  taux: number;
  poids: number;
}

/** Rendement actuariel de chaque obligation cotée à la séance, au prix plein : les points proposés pour la courbe. */
export async function proposerPoints(ex: Executant, url: string, idSeance: number) {
  const s = await seance(ex, idSeance);
  const { titres, sansEcheancier, echeancierIncomplet } = await titresVivants(ex, idSeance, s.date);
  const cotes = titres.filter((t) => t.coursCloture != null);
  const calcul = await simulation.rendements(url, cotes.map((t) => ({ id: t.id, flux: t.flux, prix: t.coursCloture! + couru(t, s.date) })));
  const parId = new Map(calcul.map((c) => [c.id, c]));
  const points: PointPropose[] = [];
  for (const t of cotes) {
    const c = parId.get(t.id);
    if (!c?.converge || c.rendement == null) continue;
    points.push({
      idTitre: t.id, code: t.code, isin: t.isin, libelle: t.libelle, emetteur: t.emetteur, dateEcheance: t.dateEcheance,
      maturite: t.maturite, cours: t.coursCloture!, coursValide: t.coursValide, couponCouru: couru(t, s.date), taux: c.rendement,
      poids: t.maturite < MATURITE_MIN_PROPOSEE || c.rendement < TAUX_PLAUSIBLES[0] || c.rendement > TAUX_PLAUSIBLES[1] ? 0 : 1,
    });
  }
  return { seance: s, points, nonCotes: titres.length - cotes.length, sansEcheancier, echeancierIncomplet };
}

// --- Courbes ---------------------------------------------------------------------------------------------------------

const PARAMETRES = ['beta0', 'beta1', 'beta2', 'tau', 'beta3', 'tau2'] as const;
type Parametre = (typeof PARAMETRES)[number];

const COLONNES_COURBE = `
  CAST(c.id AS INT) AS id, ${jour('c.date_courbe', 'dateCourbe')}, c.type_courbe AS typeCourbe, c.methode,
  c.beta0, c.beta1, c.beta2, c.tau, c.beta3, c.tau2, c.ecart_type_residus AS ecartTypeResidus, c.converge, c.source, c.statut,
  uc.login AS calculePar, uv.login AS validePar, CONVERT(VARCHAR(19), c.valide_le, 126) AS valideLe,
  CONVERT(VARCHAR(19), c.cree_le, 126) AS creeLe`;
const JOINTURES_COURBE = `
  LEFT JOIN securite.utilisateur uc ON uc.id = c.calcule_par
  LEFT JOIN securite.utilisateur uv ON uv.id = c.valide_par`;

export interface Courbe extends ParametresCourbe {
  id: number;
  dateCourbe: string;
  typeCourbe: string;
  ecartTypeResidus: number | null;
  converge: boolean | null;
  source: string | null;
  statut: 'CALCULEE' | 'VALIDEE' | 'REJETEE';
  calculePar: string | null;
  validePar: string | null;
  valideLe: string | null;
  creeLe: string;
}

const versCourbe = (x: Record<string, unknown>): Courbe => ({
  ...(x as unknown as Courbe),
  beta0: Number(x.beta0), beta1: Number(x.beta1), beta2: Number(x.beta2), tau: Number(x.tau),
  beta3: x.beta3 == null ? null : Number(x.beta3), tau2: x.tau2 == null ? null : Number(x.tau2),
  ecartTypeResidus: x.ecartTypeResidus == null ? null : Number(x.ecartTypeResidus),
  converge: x.converge == null ? null : Boolean(x.converge),
});

export async function listerCourbes(ex: Executant, f: { typeCourbe?: string; limite?: number }) {
  const r = await requete(ex).input('t', sql.NVarChar(64), f.typeCourbe ?? null).input('n', sql.Int, f.limite ?? 60).query(`
    SELECT TOP (@n) ${COLONNES_COURBE} FROM valorisation.courbe c ${JOINTURES_COURBE}
    WHERE @t IS NULL OR c.type_courbe = @t
    ORDER BY c.date_courbe DESC, c.id DESC`);
  return r.recordset.map(versCourbe);
}

async function lireCourbe(ex: Executant, id: number, verrou = false) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT ${COLONNES_COURBE}, CAST(c.calcule_par AS INT) AS idCalculePar
    FROM valorisation.courbe c ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} ${JOINTURES_COURBE} WHERE c.id = @id`);
  const x = r.recordset[0] as Record<string, unknown> | undefined;
  if (!x) throw new ErreurMetier(404, 'COURBE_INCONNUE', 'Courbe introuvable.');
  return { ...versCourbe(x), idCalculePar: (x.idCalculePar as number | null) ?? null };
}

/** Dernière courbe validée du type à la date (au plus tard), celle sur laquelle se calculent les prix. */
export async function courbeValidee(ex: Executant, typeCourbe: string, date: string) {
  const r = await requete(ex).input('t', sql.NVarChar(64), typeCourbe).input('d', sql.Date, date).query(`
    SELECT TOP (1) ${COLONNES_COURBE} FROM valorisation.courbe c ${JOINTURES_COURBE}
    WHERE c.type_courbe = @t AND c.statut = N'VALIDEE' AND c.date_courbe <= @d ORDER BY c.date_courbe DESC`);
  return r.recordset[0] ? versCourbe(r.recordset[0]) : null;
}

export interface Anomalie {
  parametre: Parametre;
  valeur: number;
  precedente: number;
  variation: number;
  seuil: number;
}

/**
 * Contrôle RGM-128 : variation de chaque paramètre par rapport à la dernière courbe validée antérieure de même type et
 * de même méthode, comparée à deux écarts-types de ses variations passées (trente dernières courbes validées) ; tant
 * que l'historique compte moins de cinq variations, à des seuils fixes (50 points de base pour β0, 100 pour β1 à β3,
 * moitié de la valeur précédente pour τ).
 */
export async function anomalies(ex: Executant, c: Pick<Courbe, 'typeCourbe' | 'dateCourbe' | 'methode'> & ParametresCourbe) {
  const r = await requete(ex).input('t', sql.NVarChar(64), c.typeCourbe).input('d', sql.Date, c.dateCourbe).input('m', sql.NVarChar(32), c.methode).query(`
    SELECT TOP (31) ${COLONNES_COURBE} FROM valorisation.courbe c ${JOINTURES_COURBE}
    WHERE c.type_courbe = @t AND c.methode = @m AND c.statut = N'VALIDEE' AND c.date_courbe < @d
    ORDER BY c.date_courbe DESC`);
  const historique = r.recordset.map(versCourbe);
  const reference = historique[0];
  if (!reference) return { reference: null, anomalies: [] as Anomalie[] };
  const liste: Anomalie[] = [];
  for (const p of PARAMETRES) {
    const valeur = c[p];
    const precedente = reference[p];
    if (valeur == null || precedente == null) continue;
    const variations = historique.slice(0, -1).map((h, i) => (h[p] ?? 0) - (historique[i + 1]![p] ?? 0));
    let seuil: number;
    if (variations.length >= HISTORIQUE_MIN) {
      const moyenne = variations.reduce((a, b) => a + b, 0) / variations.length;
      const ecartType = Math.sqrt(variations.reduce((a, b) => a + (b - moyenne) ** 2, 0) / (variations.length - 1));
      seuil = 2 * ecartType;
    } else {
      seuil = p === 'tau' || p === 'tau2' ? VARIATIONS_DEFAUT[p]! * Math.abs(precedente) : VARIATIONS_DEFAUT[p]!;
    }
    const variation = valeur - precedente;
    if (seuil > 0 && Math.abs(variation) > seuil) liste.push({ parametre: p, valeur, precedente, variation, seuil });
  }
  return { reference: { id: reference.id, dateCourbe: reference.dateCourbe, methode: reference.methode, beta0: reference.beta0, beta1: reference.beta1,
    beta2: reference.beta2, tau: reference.tau, beta3: reference.beta3, tau2: reference.tau2 }, anomalies: liste };
}

export async function detailCourbe(ex: Executant, id: number) {
  const c = await lireCourbe(ex, id);
  const p = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT p.maturite, p.taux, CAST(p.id_titre AS INT) AS idTitre, t.code, t.libelle, p.poids, p.taux_modele AS tauxModele
    FROM valorisation.courbe_point p LEFT JOIN referentiel.titre t ON t.id = p.id_titre
    WHERE p.id_courbe = @id ORDER BY CASE WHEN p.id_titre IS NULL THEN 1 ELSE 0 END, p.maturite`);
  const points = (p.recordset as Record<string, unknown>[]).map((x) => ({
    maturite: Number(x.maturite), taux: Number(x.taux), idTitre: (x.idTitre as number | null) ?? null, code: (x.code as string | null) ?? null,
    libelle: (x.libelle as string | null) ?? null, poids: x.poids == null ? null : Number(x.poids),
    tauxModele: x.tauxModele == null ? null : Number(x.tauxModele),
  }));
  const { idCalculePar: _, ...courbe } = c;
  return {
    courbe,
    observes: points.filter((x) => x.idTitre != null),
    modele: points.filter((x) => x.idTitre == null).map((x) => ({ maturite: x.maturite, taux: x.taux })),
    controle: await anomalies(ex, c),
  };
}

export interface SaisieCourbe {
  idSeance: number;
  typeCourbe: string;
  methode: Methode;
  /** Points retenus : poids (0 : écarté) et, s'il y a lieu, taux corrigé (adjudication, saisie). */
  points: { idTitre: number; poids: number; taux?: number | null }[];
}

/** Points de la saisie, avec leur maturité et leur taux (observé, ou corrigé par l'utilisateur). */
async function pointsRetenus(ex: Executant, url: string, s: SaisieCourbe) {
  await exigerTypeCourbe(ex, s.typeCourbe);
  const { seance: se, points: proposes } = await proposerPoints(ex, url, s.idSeance);
  const { titres } = await titresVivants(ex, s.idSeance, se.date, s.points.map((p) => p.idTitre));
  const parTitre = new Map(titres.map((t) => [t.id, t]));
  const parPropose = new Map(proposes.map((p) => [p.idTitre, p]));
  const retenus: { idTitre: number; maturite: number; taux: number; poids: number; saisi: boolean }[] = [];
  for (const p of s.points) {
    const t = parTitre.get(p.idTitre);
    if (!t) throw new ErreurMetier(400, 'TITRE_NON_PRICABLE', 'Un point désigne un titre qui n’est pas une obligation vivante avec un échéancier validé.');
    const observe = parPropose.get(p.idTitre)?.taux;
    const taux = p.taux ?? observe;
    if (taux == null) throw new ErreurMetier(400, 'TAUX_MANQUANT', `${t.code} n’a pas de cours à la séance : saisissez son taux.`);
    retenus.push({ idTitre: t.id, maturite: t.maturite, taux, poids: p.poids, saisi: p.taux != null && p.taux !== observe });
  }
  if (new Set(retenus.map((p) => p.idTitre)).size !== retenus.length) throw new ErreurMetier(400, 'POINT_EN_DOUBLE', 'Un titre figure deux fois dans les points.');
  return { se, retenus, parPropose };
}

const ajuster = (url: string, methode: Methode, retenus: { maturite: number; taux: number; poids: number }[]) =>
  simulation.ajusterCourbe(url, methode, retenus.map(({ maturite, taux, poids }) => ({ maturite, taux, poids })), GRILLE);

/**
 * Aperçu de la courbe sur les points en cours de saisie : calibrage et contrôles, sans rien enregistrer ni alerter.
 * Permet de voir la courbe avant de l'enregistrer, et à qui ne calcule pas de la voir quand aucune n'est enregistrée.
 */
export async function apercuCourbe(ex: Executant, url: string, s: SaisieCourbe) {
  const { se, retenus } = await pointsRetenus(ex, url, s);
  const a = await ajuster(url, s.methode, retenus);
  const controle = await anomalies(ex, { typeCourbe: s.typeCourbe, dateCourbe: se.date, ...a });
  return {
    courbe: {
      dateCourbe: se.date, typeCourbe: s.typeCourbe, methode: s.methode, beta0: a.beta0, beta1: a.beta1, beta2: a.beta2, tau: a.tau,
      beta3: a.beta3, tau2: a.tau2, ecartTypeResidus: a.ecartTypeResidus, converge: a.converge,
    },
    residus: retenus.map((p, i) => ({ idTitre: p.idTitre, tauxModele: a.tauxModele[i]! })),
    controle,
  };
}

/** Calibre la courbe de la séance sur les points retenus et l'enregistre CALCULEE, avec ses contrôles. */
export async function calculerCourbe(tx: sql.Transaction, auteur: Auteur, url: string, s: SaisieCourbe) {
  const { se, retenus, parPropose } = await pointsRetenus(tx, url, s);
  const a = await ajuster(url, s.methode, retenus);
  const saisis = retenus.filter((p) => p.saisi);
  const ins = await requete(tx).input('d', sql.Date, se.date).input('t', sql.NVarChar(64), s.typeCourbe).input('m', sql.NVarChar(32), s.methode)
    .input('b0', sql.Decimal(18, 10), a.beta0).input('b1', sql.Decimal(18, 10), a.beta1).input('b2', sql.Decimal(18, 10), a.beta2)
    .input('tau', sql.Decimal(18, 10), a.tau).input('b3', sql.Decimal(18, 10), a.beta3).input('tau2', sql.Decimal(18, 10), a.tau2)
    .input('e', sql.Decimal(18, 10), a.ecartTypeResidus).input('cv', sql.Bit, a.converge)
    .input('src', sql.NVarChar(64), saisis.length ? 'COTATIONS_ET_SAISIES' : 'COTATIONS')
    .input('u', sql.BigInt, auteur.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO valorisation.courbe (date_courbe, type_courbe, methode, beta0, beta1, beta2, tau, beta3, tau2, ecart_type_residus,
                                       converge, source, calcule_par, cree_par)
      OUTPUT CAST(INSERTED.id AS INT) AS id
      VALUES (@d, @t, @m, @b0, @b1, @b2, @tau, @b3, @tau2, @e, @cv, @src, @u, @auteur)`);
  const id = Number(ins.recordset[0]!.id);
  const lignes = [
    ...retenus.map((p, i) => ({ maturite: decimal(p.maturite, 4), taux: decimal(p.taux, 10), idTitre: p.idTitre, poids: decimal(p.poids, 6), tauxModele: decimal(a.tauxModele[i]!, 10) })),
    ...a.grille.map((g) => ({ maturite: decimal(g.maturite, 4), taux: decimal(g.taux, 10), idTitre: null, poids: null, tauxModele: decimal(g.taux, 10) })),
  ];
  await requete(tx).input('c', sql.BigInt, id).input('j', sql.NVarChar(sql.MAX), JSON.stringify(lignes)).input('auteur', sql.NVarChar(128), auteur.login).query(`
    INSERT INTO valorisation.courbe_point (id_courbe, maturite, taux, id_titre, poids, taux_modele, cree_par)
    SELECT @c, CAST(j.maturite AS DECIMAL(9, 4)), CAST(j.taux AS DECIMAL(18, 10)), j.idTitre, CAST(j.poids AS DECIMAL(12, 6)),
           CAST(j.tauxModele AS DECIMAL(18, 10)), @auteur
    FROM OPENJSON(@j) WITH (maturite VARCHAR(32), taux VARCHAR(32), idTitre BIGINT, poids VARCHAR(32), tauxModele VARCHAR(32)) j`);

  const controle = await anomalies(tx, { typeCourbe: s.typeCourbe, dateCourbe: se.date, ...a });
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'COURBE_CALCULEE', entite: COURBE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: {
      date: se.date, type: s.typeCourbe, methode: s.methode, converge: a.converge, ecartTypeResidus: a.ecartTypeResidus,
      points: retenus.filter((p) => p.poids > 0).length, ecartes: retenus.filter((p) => p.poids === 0).length,
      tauxSaisis: saisis.map((p) => ({ idTitre: p.idTitre, taux: p.taux, observe: parPropose.get(p.idTitre)?.taux ?? null })),
      anomalies: controle.anomalies.map((x) => x.parametre),
    },
  });
  const objet = { type: 'COURBE' as const, id };
  if (!a.converge) {
    await declencher(tx, 'ALR-083', {
      idUtilisateur: auteur.id, idConnexion: auteur.idConnexion, diffusion: 'DESTINATAIRES', objet, refus: 'CALIBRAGE_NON_CONVERGENT',
      message: `Courbe ${s.typeCourbe} du ${fr(se.date)} : le calibrage n’a pas convergé ; la dernière courbe validée reste en vigueur.`,
    });
  }
  if (controle.anomalies.length) {
    await declencher(tx, 'ALR-082', {
      idUtilisateur: auteur.id, idConnexion: auteur.idConnexion, diffusion: 'DESTINATAIRES', objet, refus: 'VARIATION_ANORMALE',
      message: `Courbe ${s.typeCourbe} du ${fr(se.date)} : variation anormale de ${controle.anomalies.map((x) => x.parametre).join(', ')} par rapport `
        + `au ${fr(controle.reference!.dateCourbe)}. Vérifiez les taux saisis avant de valider.`,
      contexte: { anomalies: controle.anomalies },
    });
  }
  return { id, converge: a.converge, ecartTypeResidus: a.ecartTypeResidus, anomalies: controle.anomalies };
}

/**
 * Validation par une autre personne que celle qui a calculé la courbe. Refusée si le calibrage n'a pas convergé,
 * si une courbe est déjà validée pour la date et le type, et, quand un paramètre varie anormalement, sans confirmation.
 */
export async function validerCourbe(tx: sql.Transaction, auteur: Auteur, id: number, confirmerAnomalies: boolean) {
  const c = await lireCourbe(tx, id, true);
  if (c.statut !== 'CALCULEE') throw new ErreurMetier(409, 'COURBE_DEJA_TRAITEE', 'Cette courbe a déjà été validée ou rejetée.');
  if (!c.converge) throw new ErreurMetier(409, 'COURBE_NON_CONVERGENTE', 'Le calibrage n’a pas convergé : la courbe ne peut pas être validée.');
  if (c.idCalculePar != null && c.idCalculePar === auteur.id) {
    throw new ErreurMetier(403, 'VALIDATION_INTERDITE', 'Vous avez calculé cette courbe : une autre personne doit la valider.');
  }
  const deja = await requete(tx).input('d', sql.Date, c.dateCourbe).input('t', sql.NVarChar(64), c.typeCourbe).query(`
    SELECT CAST(id AS INT) AS id FROM valorisation.courbe WITH (UPDLOCK, HOLDLOCK)
    WHERE date_courbe = @d AND type_courbe = @t AND statut = N'VALIDEE'`);
  if (deja.recordset.length) {
    throw new ErreurMetier(409, 'COURBE_DEJA_VALIDEE', `Une courbe ${c.typeCourbe} est déjà validée pour le ${fr(c.dateCourbe)} : rejetez-la d’abord.`);
  }
  const controle = await anomalies(tx, c);
  if (controle.anomalies.length && !confirmerAnomalies) {
    throw new ErreurMetier(409, 'VARIATION_ANORMALE',
      `Variation anormale de ${controle.anomalies.map((x) => x.parametre).join(', ')} par rapport au ${fr(controle.reference!.dateCourbe)} : `
      + 'vérifiez les points, puis confirmez la validation.');
  }
  await requete(tx).input('id', sql.BigInt, id).input('u', sql.BigInt, auteur.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE valorisation.courbe SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(),
           modifie_par = @auteur WHERE id = @id`);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'COURBE_VALIDEE', entite: COURBE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { date: c.dateCourbe, type: c.typeCourbe, anomaliesConfirmees: controle.anomalies.map((x) => x.parametre) },
  });
  await historiser(tx, idEv, COURBE, id, { statut: 'CALCULEE' }, { statut: 'VALIDEE' });
  return { id, statut: 'VALIDEE' as const };
}

/** Rejet d'une courbe calculée, ou d'une courbe validée sur laquelle aucun prix validé ne repose. */
export async function rejeterCourbe(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const c = await lireCourbe(tx, id, true);
  if (c.statut === 'REJETEE') throw new ErreurMetier(409, 'COURBE_DEJA_TRAITEE', 'Cette courbe est déjà rejetée.');
  if (c.statut === 'VALIDEE') {
    const prix = await requete(tx).input('id', sql.BigInt, id).query(`
      SELECT COUNT(*) AS n FROM valorisation.prix_theorique WHERE id_courbe = @id AND statut = N'VALIDE'`);
    if (Number(prix.recordset[0]!.n) > 0) {
      throw new ErreurMetier(409, 'COURBE_UTILISEE', 'Des prix validés reposent sur cette courbe : rejetez-les d’abord.');
    }
  }
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE valorisation.courbe SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'COURBE_REJETEE', entite: COURBE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { date: c.dateCourbe, type: c.typeCourbe, statutPrecedent: c.statut, motif },
  });
  await historiser(tx, idEv, COURBE, id, { statut: c.statut }, { statut: 'REJETEE' });
  return { id, statut: 'REJETEE' as const };
}

// --- Écarts d'émetteur -----------------------------------------------------------------------------------------------

/** Écart en vigueur par émetteur à la date (0 sans écart). */
async function spreadsEnVigueur(ex: Executant, date: string) {
  const r = await requete(ex).input('d', sql.Date, date).query(`
    SELECT CAST(id_emetteur AS INT) AS idEmetteur, spread FROM valorisation.spread_emetteur
    WHERE date_debut <= @d AND (date_fin IS NULL OR date_fin >= @d)`);
  return new Map((r.recordset as { idEmetteur: number; spread: number }[]).map((x) => [x.idEmetteur, Number(x.spread)]));
}

export async function listerSpreads(ex: Executant, historique: boolean) {
  const r = await requete(ex).input('h', sql.Bit, historique).query(`
    DECLARE @jour DATE = ISNULL((SELECT TOP (1) date_seance FROM tenue.seance WHERE statut = N'OUVERTE'), CAST(SYSUTCDATETIME() AS DATE));
    SELECT CAST(sp.id AS INT) AS id, CAST(sp.id_emetteur AS INT) AS idEmetteur, so.raison_sociale AS emetteur, sp.spread,
           ${jour('sp.date_debut', 'dateDebut')}, ${jour('sp.date_fin', 'dateFin')}, ISNULL(sp.modifie_par, sp.cree_par) AS par,
           CAST(CASE WHEN sp.date_debut <= @jour AND (sp.date_fin IS NULL OR sp.date_fin >= @jour) THEN 1 ELSE 0 END AS BIT) AS enVigueur
    FROM valorisation.spread_emetteur sp
    JOIN referentiel.emetteur em ON em.id = sp.id_emetteur
    LEFT JOIN referentiel.societe so ON so.id = em.id_societe
    WHERE @h = 1 OR sp.date_fin IS NULL OR sp.date_fin >= @jour
    ORDER BY so.raison_sociale, sp.date_debut DESC`);
  return r.recordset.map((x) => ({ ...x, spread: Number(x.spread), enVigueur: Boolean(x.enVigueur) })) as {
    id: number; idEmetteur: number; emetteur: string | null; spread: number; dateDebut: string; dateFin: string | null; par: string | null; enVigueur: boolean;
  }[];
}

/** Émetteurs d'obligations, pour la saisie des écarts. */
export async function emetteursObligataires(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT DISTINCT CAST(em.id AS INT) AS id, so.raison_sociale AS libelle
    FROM referentiel.titre t JOIN referentiel.emetteur em ON em.id = t.id_emetteur LEFT JOIN referentiel.societe so ON so.id = em.id_societe
    WHERE t.type_titre = N'OBL' AND t.statut = N'ACTIF' ORDER BY so.raison_sociale`);
  return r.recordset as { id: number; libelle: string | null }[];
}

async function jourCourant(ex: Executant) {
  const s = await requete(ex).query(`SELECT CONVERT(CHAR(10), date_seance, 23) AS d FROM tenue.seance WHERE statut = N'OUVERTE'`);
  return (s.recordset[0]?.d as string | undefined) ?? jourDe(new Date());
}

/**
 * Écart d'un émetteur à compter d'une date, au plus tôt la séance ouverte : les prix passés gardent leur écart.
 * L'écart en vigueur est clos la veille, ou remplacé s'il part du même jour.
 */
export async function enregistrerSpread(tx: sql.Transaction, auteur: Auteur, s: { idEmetteur: number; spread: number; dateDebut: string }) {
  const premier = await jourCourant(tx);
  if (s.dateDebut < premier) throw new ErreurMetier(409, 'DATE_PASSEE', `Un écart s’applique au plus tôt le ${fr(premier)}, jour des opérations en cours.`);
  const em = await requete(tx).input('e', sql.BigInt, s.idEmetteur).query(`SELECT 1 AS ok FROM referentiel.emetteur WHERE id = @e`);
  if (!em.recordset.length) throw new ErreurMetier(404, 'EMETTEUR_INCONNU', 'Émetteur introuvable.');
  const r = await requete(tx).input('e', sql.BigInt, s.idEmetteur).input('d', sql.Date, s.dateDebut).query(`
    SELECT CAST(id AS INT) AS id, spread, ${jour('date_debut', 'debut')} FROM valorisation.spread_emetteur WITH (UPDLOCK, HOLDLOCK)
    WHERE id_emetteur = @e AND (date_fin IS NULL OR date_fin >= @d) ORDER BY date_debut`);
  const suivants = r.recordset as { id: number; spread: number; debut: string }[];
  const apres = suivants.find((x) => x.debut > s.dateDebut);
  if (apres) throw new ErreurMetier(409, 'ECART_POSTERIEUR', `Un écart de cet émetteur commence le ${fr(apres.debut)} : modifiez-le, ou choisissez une date ultérieure.`);
  const actuel = suivants.find((x) => x.debut <= s.dateDebut);
  const valeur = decimal(s.spread, 6);
  if (actuel && decimal(Number(actuel.spread), 6) === valeur) return { id: actuel.id, inchange: true };
  let id: number;
  if (actuel?.debut === s.dateDebut) {
    id = actuel.id;
    await requete(tx).input('id', sql.BigInt, id).input('v', sql.Decimal(12, 6), s.spread).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE valorisation.spread_emetteur SET spread = @v, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  } else {
    if (actuel) {
      await requete(tx).input('id', sql.BigInt, actuel.id).input('f', sql.Date, jourPrecedent(s.dateDebut)).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE valorisation.spread_emetteur SET date_fin = @f, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    }
    const ins = await requete(tx).input('e', sql.BigInt, s.idEmetteur).input('d', sql.Date, s.dateDebut).input('v', sql.Decimal(12, 6), s.spread)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO valorisation.spread_emetteur (id_emetteur, date_debut, spread, cree_par)
        OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@e, @d, @v, @auteur)`);
    id = Number(ins.recordset[0]!.id);
  }
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'ECART_EMETTEUR', entite: SPREAD, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { idEmetteur: s.idEmetteur, avant: actuel ? Number(actuel.spread) : null, apres: s.spread, depuis: s.dateDebut },
  });
  await historiser(tx, idEv, SPREAD, id, { spread: actuel ? Number(actuel.spread) : null }, { spread: s.spread });
  return { id, inchange: false };
}

// --- Prix théoriques -------------------------------------------------------------------------------------------------

async function seuilEcart(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT TOP (1) TRY_CAST(JSON_VALUE(parametres, '$.seuil') AS FLOAT) AS seuil FROM referentiel.alerte_regle
    WHERE code = N'ALR-081' AND actif = 1 ORDER BY version DESC`);
  const s = r.recordset[0]?.seuil as number | null | undefined;
  return s != null && s > 0 ? s : SEUIL_ECART_DEFAUT;
}

const arrondi6 = (x: number) => Math.round(x * 1e6) / 1e6;

interface LignePrix {
  idTitre: number;
  prixPiedCoupon: number;
  couponCouru: number;
  rendement: number | null;
  duration: number | null;
  sensibilite: number | null;
  convexite: number | null;
  spread: number | null;
  prixMarche: number | null;
}

/** Prix plein = pied de coupon + coupon couru, au millionième, comme l'exige la contrainte de la table. */
function ligneDePrix(l: LignePrix) {
  const pied = arrondi6(l.prixPiedCoupon);
  const cc = arrondi6(l.couponCouru);
  const ecart = l.prixMarche != null && pied > 0 ? (l.prixMarche - pied) / pied : null;
  return {
    idTitre: l.idTitre, prix: decimal(pied + cc, 6), pied: decimal(pied, 6), couru: decimal(cc, 6),
    taux: l.rendement == null ? null : decimal(l.rendement, 10), duration: l.duration == null ? null : decimal(l.duration, 6),
    sensibilite: l.sensibilite == null ? null : decimal(l.sensibilite, 6), convexite: l.convexite == null ? null : decimal(l.convexite, 6),
    spread: l.spread == null ? null : decimal(l.spread, 6), marche: l.prixMarche == null ? null : decimal(l.prixMarche, 6),
    ecart: ecart == null ? null : decimal(ecart, 6), ecartBrut: ecart,
  };
}

async function inserer(tx: sql.Transaction, auteur: Auteur, idSeance: number, idCourbe: number | null, source: 'MODELE' | 'MANUEL', lignes: ReturnType<typeof ligneDePrix>[]) {
  const r = await requete(tx).input('s', sql.BigInt, idSeance).input('c', sql.BigInt, idCourbe).input('src', sql.NVarChar(32), source)
    .input('u', sql.BigInt, source === 'MANUEL' ? auteur.id : null).input('auteur', sql.NVarChar(128), auteur.login)
    .input('j', sql.NVarChar(sql.MAX), JSON.stringify(lignes)).query(`
      INSERT INTO valorisation.prix_theorique (id_titre, id_seance, id_courbe, source_prix, prix, prix_pied_coupon, coupon_couru, taux_actuariel,
                                               duration, sensibilite, convexite, spread, prix_marche, ecart_marche, saisi_par, cree_par)
      OUTPUT CAST(INSERTED.id AS INT) AS id
      SELECT j.idTitre, @s, @c, @src, CAST(j.prix AS DECIMAL(18, 6)), CAST(j.pied AS DECIMAL(18, 6)), CAST(j.couru AS DECIMAL(18, 6)),
             CAST(j.taux AS DECIMAL(18, 10)), CAST(j.duration AS DECIMAL(18, 6)), CAST(j.sensibilite AS DECIMAL(18, 6)),
             CAST(j.convexite AS DECIMAL(18, 6)), CAST(j.spread AS DECIMAL(12, 6)), CAST(j.marche AS DECIMAL(18, 6)),
             CAST(j.ecart AS DECIMAL(18, 6)), @u, @auteur
      FROM OPENJSON(@j) WITH (idTitre BIGINT, prix VARCHAR(32), pied VARCHAR(32), couru VARCHAR(32), taux VARCHAR(32), duration VARCHAR(32),
                             sensibilite VARCHAR(32), convexite VARCHAR(32), spread VARCHAR(32), marche VARCHAR(32), ecart VARCHAR(32)) j`);
  return (r.recordset as { id: number }[]).map((x) => x.id);
}

async function alerterEcarts(tx: sql.Transaction, auteur: Auteur, date: string, lignes: ReturnType<typeof ligneDePrix>[], codes: Map<number, string>) {
  const seuil = await seuilEcart(tx);
  const hors = lignes.filter((l) => l.ecartBrut != null && Math.abs(l.ecartBrut) > seuil);
  if (hors.length) {
    const liste = hors.slice(0, 10).map((l) => `${codes.get(l.idTitre)} (${(l.ecartBrut! * 100).toFixed(2).replace('.', ',')} %)`).join(', ');
    await declencher(tx, 'ALR-081', {
      idUtilisateur: auteur.id, idConnexion: auteur.idConnexion, diffusion: 'DESTINATAIRES', refus: 'ECART_PRIX_THEORIQUE',
      message: `Séance du ${fr(date)} : ${hors.length} titre(s) dont le cours s’écarte de plus de ${(seuil * 100).toFixed(0)} % du prix théorique : `
        + `${liste}${hors.length > 10 ? '…' : ''}.`,
      contexte: { seuil, titres: hors.map((l) => l.idTitre) },
    });
  }
  return hors.length;
}

/** Prix théoriques de la séance pour toutes les obligations vivantes, sur la dernière courbe validée du type. */
export async function calculerPrix(tx: sql.Transaction, auteur: Auteur, url: string, idSeance: number, typeCourbe: string) {
  await exigerTypeCourbe(tx, typeCourbe);
  const s = await seance(tx, idSeance);
  const c = await courbeValidee(tx, typeCourbe, s.date);
  if (!c) throw new ErreurMetier(409, 'PAS_DE_COURBE_VALIDEE', `Aucune courbe ${typeCourbe} n’est validée au ${fr(s.date)} : calculez et faites valider la courbe d’abord.`);
  const { titres, sansEcheancier, echeancierIncomplet } = await titresVivants(tx, idSeance, s.date);
  const spreads = await spreadsEnVigueur(tx, s.date);
  const calcul = await simulation.prixModele(url, c, titres.map((t) => ({ id: t.id, flux: t.flux, spread: spreads.get(t.idEmetteur ?? 0) ?? 0 })));
  const parId = new Map(calcul.map((x) => [x.id, x]));
  const lignes = titres.flatMap((t) => {
    const x = parId.get(t.id);
    if (!x || !(x.prix > 0)) return [];
    const cc = couru(t, s.date);
    return [ligneDePrix({
      idTitre: t.id, prixPiedCoupon: x.prix - cc, couponCouru: cc, rendement: x.rendement, duration: x.duration, sensibilite: x.sensibilite,
      convexite: x.convexite, spread: spreads.get(t.idEmetteur ?? 0) ?? 0, prixMarche: t.coursCloture,
    })];
  }).filter((l) => Number(l.pied) > 0);
  const ids = lignes.length ? await inserer(tx, auteur, idSeance, c.id, 'MODELE', lignes) : [];
  const ecarts = await alerterEcarts(tx, auteur, s.date, lignes, new Map(titres.map((t) => [t.id, t.code])));
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'PRIX_THEORIQUES_CALCULES', entite: PRIX, idConnexion: auteur.idConnexion,
    detail: { seance: s.date, courbe: c.id, dateCourbe: c.dateCourbe, calcules: ids.length, ecarts, sansEcheancier: sansEcheancier.length,
      echeancierIncomplet: echeancierIncomplet.length },
  });
  return { idCourbe: c.id, dateCourbe: c.dateCourbe, calcules: ids.length, ecarts, sansEcheancier, echeancierIncomplet };
}

/** Prix saisi (pied de coupon), soumis à validation : rendement et indicateurs recalculés au prix plein. */
export async function saisirPrix(tx: sql.Transaction, auteur: Auteur, url: string, s: { idSeance: number; idTitre: number; prixPiedCoupon: number }) {
  const se = await seance(tx, s.idSeance);
  const { titres } = await titresVivants(tx, s.idSeance, se.date, [s.idTitre]);
  const t = titres[0];
  if (!t) throw new ErreurMetier(400, 'TITRE_NON_PRICABLE', 'Ce titre n’est pas une obligation vivante dont l’échéancier validé rembourse le nominal.');
  const cc = couru(t, se.date);
  const [x] = await simulation.rendements(url, [{ id: t.id, flux: t.flux, prix: s.prixPiedCoupon + cc }]);
  const ligne = ligneDePrix({
    idTitre: t.id, prixPiedCoupon: s.prixPiedCoupon, couponCouru: cc, rendement: x?.rendement ?? null, duration: x?.duration ?? null,
    sensibilite: x?.sensibilite ?? null, convexite: x?.convexite ?? null, spread: null, prixMarche: t.coursCloture,
  });
  const [id] = await inserer(tx, auteur, s.idSeance, null, 'MANUEL', [ligne]);
  await alerterEcarts(tx, auteur, se.date, [ligne], new Map([[t.id, t.code]]));
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'PRIX_THEORIQUE_SAISI', entite: PRIX, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { seance: se.date, titre: t.code, prixPiedCoupon: s.prixPiedCoupon, couponCouru: cc },
  });
  return { id: id!, prix: Number(ligne.prix), tauxActuariel: x?.rendement ?? null };
}

/** Prix de la séance : par titre, le plus récent non rejeté, et le prix validé s'il y en a un. */
export async function listerPrix(ex: Executant, idSeance: number) {
  const r = await requete(ex).input('s', sql.BigInt, idSeance).query(`
    WITH d AS (
      SELECT p.*, ROW_NUMBER() OVER (PARTITION BY p.id_titre ORDER BY p.id DESC) AS rang
      FROM valorisation.prix_theorique p WHERE p.id_seance = @s AND p.statut <> N'REJETE')
    SELECT CAST(d.id AS INT) AS id, CAST(d.id_titre AS INT) AS idTitre, t.code, t.code_isin AS isin, t.libelle, so.raison_sociale AS emetteur,
           ${jour('ob.date_echeance', 'dateEcheance')}, d.source_prix AS source, CAST(d.id_courbe AS INT) AS idCourbe, d.prix,
           d.prix_pied_coupon AS prixPiedCoupon, d.coupon_couru AS couponCouru, d.taux_actuariel AS tauxActuariel, d.duration,
           d.sensibilite, d.convexite, d.spread, d.prix_marche AS prixMarche, d.ecart_marche AS ecartMarche, d.statut,
           ISNULL(us.login, d.cree_par) AS calculePar, uv.login AS validePar,
           (SELECT TOP (1) v.prix_pied_coupon FROM valorisation.prix_theorique v
            WHERE v.id_titre = d.id_titre AND v.id_seance = d.id_seance AND v.statut = N'VALIDE') AS prixValide
    FROM d
    JOIN referentiel.titre t ON t.id = d.id_titre
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = t.id
    LEFT JOIN referentiel.emetteur em ON em.id = t.id_emetteur
    LEFT JOIN referentiel.societe so ON so.id = em.id_societe
    LEFT JOIN securite.utilisateur us ON us.id = d.saisi_par
    LEFT JOIN securite.utilisateur uv ON uv.id = d.valide_par
    WHERE d.rang = 1
    ORDER BY ob.date_echeance, t.code`);
  const n = (v: unknown) => (v == null ? null : Number(v));
  return (r.recordset as Record<string, unknown>[]).map((x) => ({
    ...x, prix: Number(x.prix), prixPiedCoupon: n(x.prixPiedCoupon), couponCouru: n(x.couponCouru), tauxActuariel: n(x.tauxActuariel),
    duration: n(x.duration), sensibilite: n(x.sensibilite), convexite: n(x.convexite), spread: n(x.spread), prixMarche: n(x.prixMarche),
    ecartMarche: n(x.ecartMarche), prixValide: n(x.prixValide),
  })) as {
    id: number; idTitre: number; code: string; isin: string | null; libelle: string; emetteur: string | null; dateEcheance: string | null;
    source: 'MODELE' | 'MANUEL' | 'COTATION' | 'ADJUDICATION'; idCourbe: number | null; prix: number; prixPiedCoupon: number | null;
    couponCouru: number | null; tauxActuariel: number | null; duration: number | null; sensibilite: number | null; convexite: number | null;
    spread: number | null; prixMarche: number | null; ecartMarche: number | null; statut: 'CALCULE' | 'VALIDE'; calculePar: string | null;
    validePar: string | null; prixValide: number | null;
  }[];
}

/**
 * Validation des prix retenus pour la séance (RGM-073), par une autre personne que celle qui les a calculés ou saisis.
 * Le prix validé auparavant pour le même titre et la même séance est rejeté.
 */
export async function validerPrix(tx: sql.Transaction, auteur: Auteur, idSeance: number, ids: number[]) {
  const r = await requete(tx).input('s', sql.BigInt, idSeance).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
    SELECT CAST(p.id AS INT) AS id, CAST(p.id_titre AS INT) AS idTitre, t.code, p.statut, p.cree_par AS creePar, CAST(p.saisi_par AS INT) AS saisiPar
    FROM valorisation.prix_theorique p WITH (UPDLOCK, HOLDLOCK) JOIN referentiel.titre t ON t.id = p.id_titre
    WHERE p.id_seance = @s AND p.id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
  const lignes = r.recordset as { id: number; idTitre: number; code: string; statut: string; creePar: string | null; saisiPar: number | null }[];
  if (lignes.length !== new Set(ids).size) throw new ErreurMetier(404, 'PRIX_INCONNU', 'Un prix demandé n’existe pas pour cette séance.');
  const traites = lignes.filter((l) => l.statut !== 'CALCULE');
  if (traites.length) throw new ErreurMetier(409, 'PRIX_DEJA_TRAITE', `Prix déjà validé ou rejeté : ${traites.map((l) => l.code).join(', ')}.`);
  if (new Set(lignes.map((l) => l.idTitre)).size !== lignes.length) throw new ErreurMetier(400, 'PRIX_EN_DOUBLE', 'Un seul prix par titre et par séance.');
  const siens = lignes.filter((l) => (l.saisiPar != null && l.saisiPar === auteur.id) || l.creePar === auteur.login);
  if (siens.length) {
    throw new ErreurMetier(403, 'VALIDATION_INTERDITE', `Vous avez calculé ou saisi ces prix : une autre personne doit les valider (${siens.map((l) => l.code).join(', ')}).`);
  }
  const json = JSON.stringify(lignes.map((l) => l.id));
  const remplaces = await requete(tx).input('s', sql.BigInt, idSeance).input('ids', sql.NVarChar(sql.MAX), json).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE v SET statut = N'REJETE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    OUTPUT CAST(INSERTED.id AS INT) AS id
    FROM valorisation.prix_theorique v
    WHERE v.id_seance = @s AND v.statut = N'VALIDE'
      AND v.id_titre IN (SELECT p.id_titre FROM valorisation.prix_theorique p WHERE p.id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids)))`);
  await requete(tx).input('ids', sql.NVarChar(sql.MAX), json).input('u', sql.BigInt, auteur.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE valorisation.prix_theorique SET statut = N'VALIDE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(),
           modifie_par = @auteur
    WHERE id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'PRIX_THEORIQUES_VALIDES', entite: PRIX, idConnexion: auteur.idConnexion,
    detail: { seance: idSeance, prix: lignes.map((l) => l.id), titres: lignes.map((l) => l.code), remplaces: (remplaces.recordset as { id: number }[]).map((x) => x.id) },
  });
  return { valides: lignes.length, remplaces: remplaces.recordset.length };
}

export async function rejeterPrix(tx: sql.Transaction, auteur: Auteur, idSeance: number, ids: number[], motif: string) {
  const json = JSON.stringify(ids);
  const r = await requete(tx).input('s', sql.BigInt, idSeance).input('ids', sql.NVarChar(sql.MAX), json).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE valorisation.prix_theorique SET statut = N'REJETE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    OUTPUT CAST(INSERTED.id AS INT) AS id, DELETED.statut AS avant
    WHERE id_seance = @s AND statut <> N'REJETE' AND id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
  if (r.recordset.length !== new Set(ids).size) throw new ErreurMetier(409, 'PRIX_DEJA_TRAITE', 'Un prix demandé n’existe pas pour cette séance ou est déjà rejeté.');
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'PRIX_THEORIQUES_REJETES', entite: PRIX, idConnexion: auteur.idConnexion,
    detail: { seance: idSeance, prix: ids, avant: (r.recordset as { avant: string }[]).map((x) => x.avant), motif },
  });
  return { rejetes: r.recordset.length };
}
