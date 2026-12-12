import { ErreurMetier } from '../erreurs.js';

/**
 * Tableau d'amortissement d'une obligation : règles RGM-131 à RGM-145 de la spécification « Tableau d'amortissement
 * des obligations » (complément du cahier des charges, 5.19.6 et 6.14). Notations de RGM-131 : N montant émis,
 * VN valeur nominale, Q = N / VN titres, τ taux brut, k périodes par an, i = τ / k, n échéances, d différés, m = n − d.
 */
export type ModeAmortissement = 'IFN' | 'CCA' | 'CTI' | 'ACS';
export type BaseCalcul = '30_360' | 'EXACT_365' | 'EXACT_366' | 'EXACT_360';
export type TypeDiffere = 'PARTIEL' | 'TOTAL';
export type Repartition = 'NOMINAL' | 'QUANTITE';
export type TypePeriode = 'DIFFERE_PARTIEL' | 'DIFFERE_TOTAL' | 'NORMALE';

/** Périodes par an (k) : annuelle, semestrielle, trimestrielle, mensuelle. */
const PERIODES_PAR_AN: Record<string, number> = { ANN: 1, SEM: 2, TRI: 4, MEN: 12 };
const BASES: Record<BaseCalcul, number | null> = { '30_360': null, EXACT_365: 365, EXACT_366: 366, EXACT_360: 360 };

export interface Caracteristiques {
  modeAmortissement: string;
  periodicite: string;
  baseCalcul: string;
  nombrePeriodes: number;
  nombreDifferes: number;
  typeDiffere?: string | null;
  repartition?: string | null;
  tauxBrut: number;
  dateJouissance: string;
  /** Date de fin du titre : la dernière échéance doit y tomber (RGM-132). */
  dateFin?: string | null;
  montantEmis: number;
  valeurNominale: number;
  /** Zéro-coupon : intérêts précomptés, aucun intérêt à l'échéance. */
  typeCoupon?: string | null;
}

export interface LigneEcheancier {
  numero: number;
  dateEcheance: string;
  typePeriode: TypePeriode;
  nombreTitres: number;
  titresAmortis: number;
  valeurNominale: number;
  capitalDebut: number;
  interets: number;
  interetsCapitalises: number;
  capitalRembourse: number;
  annuite: number;
  capitalRestant: number;
  /** Capital remboursé par titre en circulation (RGM-140). */
  amortissement: number;
}

/** XAF : montants sans décimale (RGM-141). */
const arrondi = (x: number) => Math.round(Number(x.toFixed(6)));
const arrondi6 = (x: number) => Math.round(x * 1e6) / 1e6;

const enDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const jourDe = (d: Date) => Math.round(d.getTime() / 86_400_000);

/** Date + n mois ; un jour absent du mois d'arrivée devient le dernier jour du mois. */
export function ajouterMois(depart: string, mois: number) {
  const d = enDate(depart);
  const cible = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + mois, 1));
  const dernier = new Date(Date.UTC(cible.getUTCFullYear(), cible.getUTCMonth() + 1, 0)).getUTCDate();
  cible.setUTCDate(Math.min(d.getUTCDate(), dernier));
  return iso(cible);
}

/** Fraction d'année f_t (RGM-134) : 30/360 → 1 / k ; Exact/b → jours réels / b. */
function fraction(base: BaseCalcul, debut: string, fin: string, k: number): [number, number] {
  const b = BASES[base];
  if (b === null) return [1, k];
  return [jourDe(enDate(fin)) - jourDe(enDate(debut)), b];
}

export const echeanceFinale = (c: Pick<Caracteristiques, 'dateJouissance' | 'nombrePeriodes' | 'periodicite'>) =>
  ajouterMois(c.dateJouissance, c.nombrePeriodes * (12 / PERIODES_PAR_AN[c.periodicite]!));

export function controlerCaracteristiques(c: Partial<Caracteristiques>): asserts c is Caracteristiques {
  const manquants = (
    [
      ['modeAmortissement', 'mode d’amortissement'], ['periodicite', 'périodicité'], ['baseCalcul', 'base de calcul des intérêts'],
      ['nombrePeriodes', 'nombre d’échéances'], ['nombreDifferes', 'nombre de différés'], ['tauxBrut', 'taux brut'],
      ['dateJouissance', 'date de jouissance'], ['montantEmis', 'montant émis'], ['valeurNominale', 'valeur nominale'],
    ] as const
  ).filter(([k]) => c[k] === null || c[k] === undefined || c[k] === '').map(([, l]) => l);
  if (manquants.length) {
    throw new ErreurMetier(400, 'CARACTERISTIQUES_INCOMPLETES', 'Caractéristiques manquantes pour générer le tableau :', [manquants.join(', ')]);
  }
  if (!['IFN', 'CCA', 'CTI', 'ACS'].includes(c.modeAmortissement!)) {
    throw new ErreurMetier(400, 'MODE_INCONNU', `Mode d’amortissement non géré : ${c.modeAmortissement}.`);
  }
  if (!PERIODES_PAR_AN[c.periodicite!]) {
    throw new ErreurMetier(400, 'PERIODICITE_NON_GEREE', 'Périodicité d’une obligation : annuelle, semestrielle, trimestrielle ou mensuelle.');
  }
  if (!(c.baseCalcul! in BASES)) throw new ErreurMetier(400, 'BASE_INCONNUE', `Base de calcul inconnue : ${c.baseCalcul}.`);
  const n = c.nombrePeriodes!;
  const d = c.nombreDifferes!;
  if (!Number.isInteger(n) || n < 1 || !Number.isInteger(d) || d < 0 || (c.modeAmortissement !== 'IFN' && d >= n)) {
    throw new ErreurMetier(400, 'PERIODES_INCOHERENTES', 'Il faut au moins une échéance, et 0 ≤ nombre de différés < nombre d’échéances (RGM-142).');
  }
  if (c.modeAmortissement === 'IFN' && d > 0 && c.typeDiffere === 'TOTAL') {
    throw new ErreurMetier(400, 'DIFFERE_TOTAL_IN_FINE', 'Le différé total n’est pas admis pour une obligation in fine (RGM-143, QO-15).');
  }
  if (c.typeDiffere && !['PARTIEL', 'TOTAL'].includes(c.typeDiffere)) {
    throw new ErreurMetier(400, 'TYPE_DIFFERE_INCONNU', `Type de différé inconnu : ${c.typeDiffere}.`);
  }
  if (c.montantEmis! <= 0 || c.valeurNominale! <= 0 || c.tauxBrut! < 0) {
    throw new ErreurMetier(400, 'MONTANTS_INCOHERENTS', 'Le montant émis et la valeur nominale doivent être positifs, le taux positif ou nul.');
  }
  const titres = arrondi6(c.montantEmis! / c.valeurNominale!);
  if (!Number.isInteger(titres)) {
    throw new ErreurMetier(400, 'NOMBRE_TITRES_NON_ENTIER', `Le montant émis n’est pas un multiple de la valeur nominale (${titres} titres).`);
  }
  if (c.dateFin) {
    const finale = echeanceFinale(c as Caracteristiques);
    if (finale !== c.dateFin) {
      throw new ErreurMetier(400, 'DATE_FIN_INCOHERENTE',
        `La dernière échéance calculée (${finale}) doit être égale à la date de fin du titre (${c.dateFin}) (RGM-132).`);
    }
  }
}

/**
 * Échéancier complet (RGM-132 à RGM-141). Pendant les d premières échéances : différé partiel, intérêts seuls ;
 * différé total, intérêts capitalisés et valeur nominale de référence relevée d'autant. Ensuite :
 *   IFN  capital remboursé en totalité à la dernière échéance (pas de différé : champ forcé à 0) ;
 *   CCA  K = C(d+1) / m ; la valeur nominale baisse, le nombre de titres reste ;
 *   CTI  partie entière de Q / m titres amortis à la valeur nominale, reliquat à la dernière échéance ;
 *   ACS  annuité a = C(d+1) × i / (1 − (1 + i)^−m), K = a − I, réparti sur la valeur nominale ou la quantité.
 * La dernière échéance solde exactement le capital restant.
 */
export function calculerEcheancier(c: Caracteristiques): LigneEcheancier[] {
  controlerCaracteristiques(c);
  const k = PERIODES_PAR_AN[c.periodicite]!;
  const mois = 12 / k;
  const n = c.nombrePeriodes;
  const d = c.modeAmortissement === 'IFN' ? 0 : c.nombreDifferes;
  const m = n - d;
  const total = c.typeDiffere === 'TOTAL';
  const quantite = c.modeAmortissement === 'CTI' || (c.modeAmortissement === 'ACS' && c.repartition === 'QUANTITE');
  const base = c.baseCalcul as BaseCalcul;
  const i = c.tauxBrut / 100 / k;
  const Q = Math.round(c.montantEmis / c.valeurNominale);

  const lignes: LigneEcheancier[] = [];
  let capital = c.montantEmis;
  let titres = Q;
  let debut = c.dateJouissance;
  let capitalApresDiffere = c.montantEmis;
  let annuite = 0;
  let quotaCapital = 0;
  let reliquat = 0;
  const quotaTitres = Math.floor(Q / m);

  for (let t = 1; t <= n; t++) {
    const fin = ajouterMois(c.dateJouissance, t * mois);
    const [num, den] = fraction(base, debut, fin, k);
    const interets = c.typeCoupon === 'ZERO_COUPON' ? 0 : arrondi((capital * c.tauxBrut * num) / (100 * den));
    const nominalTitre = arrondi6(capital / titres);
    const derniere = t === n;

    if (t === d + 1) {
      capitalApresDiffere = capital;
      quotaCapital = arrondi(capitalApresDiffere / m);
      annuite = i === 0 ? quotaCapital : arrondi((capitalApresDiffere * i) / (1 - (1 + i) ** -m));
    }

    let typePeriode: TypePeriode = 'NORMALE';
    let interetsCapitalises = 0;
    let capitalRembourse = 0;
    let titresAmortis = 0;
    if (t <= d) {
      typePeriode = total ? 'DIFFERE_TOTAL' : 'DIFFERE_PARTIEL';
      interetsCapitalises = total ? interets : 0;
    } else if (derniere) {
      capitalRembourse = capital;
      titresAmortis = titres;
    } else {
      switch (c.modeAmortissement as ModeAmortissement) {
        case 'IFN':
          break;
        case 'CCA':
          capitalRembourse = Math.min(quotaCapital, capital);
          break;
        case 'CTI':
          titresAmortis = Math.min(quotaTitres, titres);
          capitalRembourse = arrondi(titresAmortis * nominalTitre);
          break;
        case 'ACS': {
          const cible = Math.max(0, annuite - interets) + reliquat;
          if (quantite) {
            titresAmortis = Math.min(titres, Math.round(cible / nominalTitre));
            capitalRembourse = arrondi(titresAmortis * nominalTitre);
            reliquat = cible - capitalRembourse;
          } else {
            capitalRembourse = Math.min(capital, arrondi(cible));
          }
          break;
        }
      }
    }

    const interetsPayes = interets - interetsCapitalises;
    lignes.push({
      numero: t,
      dateEcheance: fin,
      typePeriode,
      nombreTitres: titres,
      titresAmortis,
      valeurNominale: nominalTitre,
      capitalDebut: capital,
      interets,
      interetsCapitalises,
      capitalRembourse,
      annuite: interetsPayes + capitalRembourse,
      capitalRestant: capital + interetsCapitalises - capitalRembourse,
      amortissement: arrondi6(capitalRembourse / titres),
    });
    capital += interetsCapitalises - capitalRembourse;
    if (quantite) titres -= titresAmortis;
    debut = fin;
  }
  return lignes;
}

/** Champs d'une échéance corrigeables avant l'enregistrement (EXF-298). */
export interface CorrectionEcheance {
  dateEcheance: string;
  interets: number;
  interetsCapitalises: number;
  capitalRembourse: number;
  titresAmortis: number;
  valeurNominale: number;
  /** Repris du calcul pour la même échéance ; une échéance à intérêts capitalisés est toujours en différé total. */
  typePeriode?: TypePeriode;
}

/**
 * Recalcule les colonnes dépendantes d'un échéancier corrigé (titres et capital en début de période, annuité, capital
 * restant, amortissement par titre) et applique les contrôles bloquants de RGM-142, avec l'échéance en cause.
 */
export function reconstituer(
  c: Pick<Caracteristiques, 'dateJouissance' | 'montantEmis' | 'valeurNominale' | 'dateFin'> & { quantite: boolean },
  saisies: CorrectionEcheance[],
) {
  if (!saisies.length) throw new ErreurMetier(400, 'TABLEAU_VIDE', 'Le tableau ne contient aucune échéance.');
  const erreurs: string[] = [];
  const Q = Math.round(c.montantEmis / c.valeurNominale);
  let capital = c.montantEmis;
  let titres = Q;
  let precedente = c.dateJouissance;
  const lignes: LigneEcheancier[] = saisies.map((s, i) => {
    const n = i + 1;
    if (!(s.dateEcheance > precedente)) erreurs.push(`Échéance ${n} : la date doit suivre ${i ? 'la précédente' : 'la date de jouissance'}.`);
    for (const [champ, v] of [
      ['intérêts', s.interets], ['intérêts capitalisés', s.interetsCapitalises], ['capital remboursé', s.capitalRembourse],
      ['titres amortis', s.titresAmortis], ['valeur nominale', s.valeurNominale],
    ] as const) {
      if (!Number.isFinite(v) || v < 0) erreurs.push(`Échéance ${n} : ${champ} invalide.`);
    }
    if (s.interetsCapitalises > s.interets) erreurs.push(`Échéance ${n} : les intérêts capitalisés dépassent les intérêts.`);
    const restant = capital + s.interetsCapitalises - s.capitalRembourse;
    if (restant < 0) erreurs.push(`Échéance ${n} : le capital restant devient négatif.`);
    if (s.titresAmortis > titres) erreurs.push(`Échéance ${n} : les titres amortis dépassent les titres en circulation.`);
    const ligne: LigneEcheancier = {
      numero: n,
      dateEcheance: s.dateEcheance,
      typePeriode: s.interetsCapitalises > 0 ? 'DIFFERE_TOTAL' : (s.typePeriode ?? 'NORMALE'),
      nombreTitres: titres,
      titresAmortis: s.titresAmortis,
      valeurNominale: s.valeurNominale,
      capitalDebut: capital,
      interets: s.interets,
      interetsCapitalises: s.interetsCapitalises,
      capitalRembourse: s.capitalRembourse,
      annuite: s.interets - s.interetsCapitalises + s.capitalRembourse,
      capitalRestant: restant,
      amortissement: titres ? arrondi6(s.capitalRembourse / titres) : 0,
    };
    capital = restant;
    if (c.quantite || n === saisies.length) titres -= s.titresAmortis;
    precedente = s.dateEcheance;
    return ligne;
  });
  const derniere = lignes.at(-1)!;
  if (capital !== 0) erreurs.push(`Échéance ${derniere.numero} : le capital restant doit être nul à la dernière échéance (il reste ${capital}).`);
  if (titres !== 0) erreurs.push(`Les titres amortis doivent totaliser les ${Q} titres émis (il en reste ${titres}).`);
  if (c.dateFin && derniere.dateEcheance !== c.dateFin) {
    erreurs.push(`Échéance ${derniere.numero} : la dernière date doit être la date de fin du titre (${c.dateFin}).`);
  }
  if (erreurs.length) throw new ErreurMetier(400, 'TABLEAU_INCOHERENT', 'Le tableau est incohérent (RGM-142) :', erreurs);
  return lignes;
}
