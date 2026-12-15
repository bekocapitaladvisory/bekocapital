import { ErreurMetier } from '../erreurs.js';

/**
 * Appels au service de calcul Python (`app/simulation`, SIMULATION_URL). Il calcule et n'écrit rien : l'API enregistre
 * les résultats. Taux en fractions, maturités et dates de flux en années.
 */

export type Methode = 'NELSON_SIEGEL' | 'SVENSSON';

export interface ParametresCourbe {
  methode: Methode;
  beta0: number;
  beta1: number;
  beta2: number;
  tau: number;
  beta3: number | null;
  tau2: number | null;
}

export interface Ajustement extends ParametresCourbe {
  converge: boolean;
  ecartTypeResidus: number;
  tauxModele: number[];
  grille: { maturite: number; taux: number }[];
  iterations: number;
}

export interface Flux {
  t: number;
  montant: number;
}

export interface Indicateurs {
  id: number;
  prix: number;
  rendement: number | null;
  duration: number | null;
  sensibilite: number | null;
  convexite: number | null;
  converge: boolean;
}

async function appeler<T>(url: string, chemin: string, corps: unknown): Promise<T> {
  let reponse: Response;
  try {
    reponse = await fetch(new URL(chemin, url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(corps),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ErreurMetier(503, 'SIMULATION_INDISPONIBLE', 'Le service de calcul ne répond pas : réessayez, ou prévenez l’équipe informatique.');
  }
  if (reponse.status === 422) {
    const detail = ((await reponse.json().catch(() => null)) as { detail?: unknown } | null)?.detail;
    throw new ErreurMetier(400, 'CALCUL_IMPOSSIBLE', typeof detail === 'string' ? detail : 'Données refusées par le service de calcul.');
  }
  if (!reponse.ok) throw new ErreurMetier(502, 'SIMULATION_EN_ERREUR', `Le service de calcul a répondu ${reponse.status}.`);
  return (await reponse.json()) as T;
}

/** Taux du modèle à la maturité m, même formule que le service (pour les écarts à la veille et l'affichage). */
export function tauxModele(p: ParametresCourbe, m: number) {
  const pente = (tau: number) => (m / tau < 1e-12 ? 1 : (1 - Math.exp(-m / tau)) / (m / tau));
  const bosse = (tau: number) => pente(tau) - Math.exp(-m / tau);
  const svensson = p.methode === 'SVENSSON' && p.beta3 != null && p.tau2 != null ? p.beta3 * bosse(p.tau2) : 0;
  return p.beta0 + p.beta1 * pente(p.tau) + p.beta2 * bosse(p.tau) + svensson;
}

export const ajusterCourbe = (url: string, methode: Methode, points: { maturite: number; taux: number; poids: number }[], grille: number[]) =>
  appeler<Ajustement>(url, '/courbe/ajuster', { methode, points, grille });

export const rendements = (url: string, titres: { id: number; flux: Flux[]; prix: number }[]) =>
  titres.length ? appeler<Indicateurs[]>(url, '/obligations/rendements', { titres }) : Promise.resolve([]);

export const prixModele = (url: string, courbe: ParametresCourbe, titres: { id: number; flux: Flux[]; spread: number }[]) =>
  titres.length ? appeler<Indicateurs[]>(url, '/obligations/prix', { courbe, titres }) : Promise.resolve([]);
