import { appel } from './client';

export type Complexite = 'Libre' | 'AlphaNum' | 'AlphaNumLetMaj' | 'AlphaNumCarSpec' | 'AlphaNumLetMajCarSpec';

export const COMPLEXITES: { code: Complexite; libelle: string; exemple: string }[] = [
  { code: 'Libre', libelle: 'Libre', exemple: 'Aucune règle de composition' },
  { code: 'AlphaNum', libelle: 'Lettres et chiffres', exemple: 'beko2026' },
  { code: 'AlphaNumLetMaj', libelle: 'Lettres, chiffres et une majuscule', exemple: 'Beko2026' },
  { code: 'AlphaNumCarSpec', libelle: 'Lettres, chiffres et un caractère spécial', exemple: 'beko-2026' },
  { code: 'AlphaNumLetMajCarSpec', libelle: 'Lettres, chiffres, majuscule et caractère spécial', exemple: 'Beko-2026' },
];

export interface SaisiePolitique {
  libelle: string;
  longueurMin: number;
  complexite: Complexite;
  dureeVieJours: number | null;
  tentativesAvantVerrouillage: number | null;
  historique: number | null;
}

export interface Politique extends SaisiePolitique {
  id: number;
  actif: boolean;
  reprise: boolean;
  modifieLe: string | null;
  modifiePar: string | null;
  ecarts: string[];
}

export interface PlageAdresse {
  id: number;
  debut: string;
  fin: string;
  actif: boolean;
  adresses: number;
  reprise: boolean;
  modifieLe: string | null;
  modifiePar: string | null;
}

export interface Plancher {
  longueurMin: number;
  dureeVieMax: number;
  tentativesMax: number;
  historiqueMin: number;
}

export interface EtatSecuriteAcces {
  politiques: Politique[];
  plages: PlageAdresse[];
  plancher: Plancher;
  controlePlages: boolean;
  adresseCourante: string;
  adresseCouranteAutorisee: boolean;
  comptes: { actifs: number; expires: number; aChanger: number; verrouillageDefinitif: number };
}

/** Même règle que le serveur, pour guider la saisie ; le serveur reste juge. */
export function ecartsPlancher(p: Omit<SaisiePolitique, 'libelle'>, plancher: Plancher): string[] {
  const ecarts: string[] = [];
  if (p.longueurMin < plancher.longueurMin) ecarts.push(`Au moins ${plancher.longueurMin} caractères`);
  if (p.complexite === 'Libre') ecarts.push('Lettres et chiffres au minimum');
  if (p.dureeVieJours == null || p.dureeVieJours > plancher.dureeVieMax) ecarts.push(`Expiration à ${plancher.dureeVieMax} jours au plus`);
  if (p.tentativesAvantVerrouillage == null || p.tentativesAvantVerrouillage > plancher.tentativesMax) {
    ecarts.push(`Verrouillage après ${plancher.tentativesMax} échecs au plus`);
  }
  if (p.historique == null || p.historique < plancher.historiqueMin) ecarts.push(`${plancher.historiqueMin} anciens mots de passe refusés au moins`);
  return ecarts;
}

export const lireSecuriteAcces = () => appel<EtatSecuriteAcces>('/securite-acces');

export const enregistrerPolitique = (id: number | null, p: SaisiePolitique) =>
  id == null
    ? appel<{ id: number }>('/securite-acces/politiques', { methode: 'POST', corps: p })
    : appel(`/securite-acces/politiques/${id}`, { methode: 'PUT', corps: p });

export const activerPolitique = (id: number, forcerChangement: boolean) =>
  appel<{ comptesForces: number }>(`/securite-acces/politiques/${id}/activation`, { methode: 'POST', corps: { forcerChangement } });

export const enregistrerPlage = (id: number | null, p: { debut: string; fin: string; actif: boolean }) =>
  id == null
    ? appel<{ id: number }>('/securite-acces/plages', { methode: 'POST', corps: p })
    : appel(`/securite-acces/plages/${id}`, { methode: 'PUT', corps: p });
