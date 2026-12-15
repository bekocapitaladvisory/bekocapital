import { appel, avecParametres } from './client';

/** Pricing et courbe des taux (EXF-213, FON-10). Taux, écarts d'émetteur et écarts au marché en fractions. */

export type MethodeCourbe = 'NELSON_SIEGEL' | 'SVENSSON';
export type StatutCourbe = 'CALCULEE' | 'VALIDEE' | 'REJETEE';

export interface ParametresCourbe {
  methode: MethodeCourbe;
  beta0: number;
  beta1: number;
  beta2: number;
  tau: number;
  beta3: number | null;
  tau2: number | null;
}

export interface Courbe extends ParametresCourbe {
  id: number;
  dateCourbe: string;
  typeCourbe: string;
  ecartTypeResidus: number | null;
  converge: boolean | null;
  source: string | null;
  statut: StatutCourbe;
  calculePar: string | null;
  validePar: string | null;
  valideLe: string | null;
  creeLe: string;
}

export interface Anomalie {
  parametre: 'beta0' | 'beta1' | 'beta2' | 'tau' | 'beta3' | 'tau2';
  valeur: number;
  precedente: number;
  variation: number;
  seuil: number;
}

export interface DetailCourbe {
  courbe: Courbe;
  observes: { maturite: number; taux: number; idTitre: number; code: string; libelle: string; poids: number | null; tauxModele: number | null }[];
  modele: { maturite: number; taux: number }[];
  controle: { reference: (ParametresCourbe & { id: number; dateCourbe: string }) | null; anomalies: Anomalie[] };
}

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

export interface PointsProposes {
  seance: { id: number; date: string; statut: string };
  points: PointPropose[];
  nonCotes: number;
  sansEcheancier: string[];
  echeancierIncomplet: string[];
}

export interface PrixTheorique {
  id: number;
  idTitre: number;
  code: string;
  isin: string | null;
  libelle: string;
  emetteur: string | null;
  dateEcheance: string | null;
  source: 'MODELE' | 'MANUEL' | 'COTATION' | 'ADJUDICATION';
  idCourbe: number | null;
  prix: number;
  prixPiedCoupon: number | null;
  couponCouru: number | null;
  tauxActuariel: number | null;
  duration: number | null;
  sensibilite: number | null;
  convexite: number | null;
  spread: number | null;
  prixMarche: number | null;
  ecartMarche: number | null;
  statut: 'CALCULE' | 'VALIDE';
  calculePar: string | null;
  validePar: string | null;
  prixValide: number | null;
}

export interface EcartEmetteur {
  id: number;
  idEmetteur: number;
  emetteur: string | null;
  spread: number;
  dateDebut: string;
  dateFin: string | null;
  par: string | null;
  enVigueur: boolean;
}

export const typesCourbe = () => appel<{ code: string; libelle: string }[]>('/pricing/types-courbe');

export const proposerPoints = (idSeance: number) => appel<PointsProposes>(`/pricing/seances/${idSeance}/points`);

export const listerCourbes = (typeCourbe?: string) => appel<Courbe[]>(avecParametres('/pricing/courbes', { typeCourbe }));

export const detailCourbe = (id: number) => appel<DetailCourbe>(`/pricing/courbes/${id}`);

export interface SaisieCourbe {
  idSeance: number; typeCourbe: string; methode: MethodeCourbe; points: { idTitre: number; poids: number; taux?: number | null }[];
}

export interface ApercuCourbe {
  courbe: ParametresCourbe & { dateCourbe: string; typeCourbe: string; ecartTypeResidus: number; converge: boolean };
  residus: { idTitre: number; tauxModele: number }[];
  controle: DetailCourbe['controle'];
}

/** Calibrage des points en cours de saisie, sans enregistrement. */
export const apercuCourbe = (s: SaisieCourbe) => appel<ApercuCourbe>('/pricing/courbes/apercu', { methode: 'POST', corps: s });

export const calculerCourbe = (s: SaisieCourbe) => appel<{ id: number; converge: boolean; ecartTypeResidus: number; anomalies: Anomalie[] }>('/pricing/courbes', { methode: 'POST', corps: s });

export const validerCourbe = (id: number, confirmerAnomalies = false) =>
  appel<{ id: number; statut: StatutCourbe }>(`/pricing/courbes/${id}/validation`, { methode: 'POST', corps: { confirmerAnomalies } });

export const rejeterCourbe = (id: number, motif: string) =>
  appel<{ id: number; statut: StatutCourbe }>(`/pricing/courbes/${id}/rejet`, { methode: 'POST', corps: { motif } });

export const listerPrix = (idSeance: number) => appel<PrixTheorique[]>(`/pricing/seances/${idSeance}/prix`);

export const calculerPrix = (idSeance: number, typeCourbe: string) =>
  appel<{ idCourbe: number; dateCourbe: string; calcules: number; ecarts: number; sansEcheancier: string[];
    echeancierIncomplet: string[] }>(
    `/pricing/seances/${idSeance}/prix/calcul`, { methode: 'POST', corps: { typeCourbe } });

export const saisirPrix = (idSeance: number, idTitre: number, prixPiedCoupon: number) =>
  appel<{ id: number; prix: number; tauxActuariel: number | null }>(`/pricing/seances/${idSeance}/prix`, { methode: 'POST', corps: { idTitre, prixPiedCoupon } });

export const validerPrix = (idSeance: number, ids: number[]) =>
  appel<{ valides: number; remplaces: number }>(`/pricing/seances/${idSeance}/prix/validation`, { methode: 'POST', corps: { ids } });

export const rejeterPrix = (idSeance: number, ids: number[], motif: string) =>
  appel<{ rejetes: number }>(`/pricing/seances/${idSeance}/prix/rejet`, { methode: 'POST', corps: { ids, motif } });

export const listerEcartsEmetteur = (historique: boolean) =>
  appel<EcartEmetteur[]>(avecParametres('/pricing/ecarts-emetteur', { historique: historique ? 1 : 0 }));

export const emetteursObligataires = () => appel<{ id: number; libelle: string | null }[]>('/pricing/emetteurs');

export const enregistrerEcartEmetteur = (s: { idEmetteur: number; spread: number; dateDebut: string }) =>
  appel<{ id: number; inchange: boolean }>('/pricing/ecarts-emetteur', { methode: 'POST', corps: s });

/** Taux du modèle à la maturité m (années), même formule que le service de calcul. */
export function tauxCourbe(p: ParametresCourbe, m: number) {
  const pente = (tau: number) => (m / tau < 1e-12 ? 1 : (1 - Math.exp(-m / tau)) / (m / tau));
  const bosse = (tau: number) => pente(tau) - Math.exp(-m / tau);
  const svensson = p.methode === 'SVENSSON' && p.beta3 != null && p.tau2 != null ? p.beta3 * bosse(p.tau2) : 0;
  return p.beta0 + p.beta1 * pente(p.tau) + p.beta2 * bosse(p.tau) + svensson;
}
