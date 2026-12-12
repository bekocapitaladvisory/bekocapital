/**
 * Valorisation d'une obligation à une date, règles d'Atlantis (fn_GetValeurNominaleAmortie,
 * sgi_GetCouponCourusObligation) pour que le portefeuille repris se valorise à l'identique.
 */

/** Délai de règlement des titres du marché financier, en jours ouvrés (T d'Atlantis). */
export const JOURS_REGLEMENT = 3;

const PERIODES_PAR_AN: Record<string, number> = { ANN: 1, SEM: 2, TRI: 4, MEN: 12 };

export interface Obligation {
  valeurNominale: number;
  modeAmortissement: string | null;
  typeMarche: string | null;
  periodicite: string | null;
  tauxNet: number | null;
  tauxIrcm: number | null;
  dateJouissance: string | null;
  /** Échéances du tableau validé, triées par date. */
  echeances: { date: string; nominal: number }[];
}

const jours = (de: string, a: string) => Math.round((Date.parse(a) - Date.parse(de)) / 86_400_000);

/**
 * Nominal restant d'un titre : seuls les amortissements in fine et à capital constant le réduisent, comme dans Atlantis ;
 * le jour d'une échéance, `apres` donne déjà le nominal suivant.
 */
export function nominalAmorti(o: Obligation, jour: string, apres = false): number {
  if (o.modeAmortissement !== 'CCA' && o.modeAmortissement !== 'IFN') return o.valeurNominale;
  const e = o.echeances.find((x) => (apres ? x.date > jour : x.date >= jour));
  return e?.nominal ?? o.valeurNominale;
}

/**
 * Coupon couru net d'impôt pour un titre, arrondi à six décimales. Le marché financier compte les jours jusqu'à la
 * date de règlement ; la période court de la dernière échéance (ou de la jouissance) à la suivante.
 */
export function couponCouru(o: Obligation, jour: string, dateReglement: string): number {
  const base = PERIODES_PAR_AN[o.periodicite ?? ''];
  if (!base || o.tauxNet == null || !o.echeances.length) return 0;
  const debut = o.echeances[0]!.date >= jour ? o.dateJouissance : o.echeances.filter((e) => e.date < jour).at(-1)!.date;
  if (!debut) return 0;
  const fin = o.echeances.find((e) => e.date > debut)?.date;
  if (!fin) return 0;
  const compteJusquA = o.typeMarche === 'MARCHE_FINANCIER' && jour !== o.dateJouissance ? dateReglement : jour;
  const periode = jours(debut, fin);
  const ecoules = Math.min(jours(debut, compteJusquA), periode);
  const brut = (((nominalAmorti(o, jour, true) * o.tauxNet * 0.01) / base) * ecoules) / periode;
  const net = brut - (brut * (o.tauxIrcm ?? 0)) / 100;
  return Math.max(0, Math.round(net * 1e6) / 1e6);
}
