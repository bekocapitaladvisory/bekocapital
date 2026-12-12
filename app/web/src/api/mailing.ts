import { appel, avecParametres, type Page } from './client';

export const ONGLETS_MAILING = ['BOITE', 'ENVOYE', 'NON_ENVOYE', 'ANNULE'] as const;
export type OngletMailing = (typeof ONGLETS_MAILING)[number];
export type TypeEnvoi = 'PUBLIC' | 'PRIVE' | 'DIFFUSION';

export interface ParametresMailing {
  actif: boolean;
  /** « fichier » : les courriels sont écrits sur le serveur, aucun ne part. */
  transport: 'smtp' | 'fichier';
  redirection: string | null;
  tentativesMax: number;
}

export interface EnvoiMail {
  id: number;
  numero: string;
  type: TypeEnvoi;
  codeEtat: string | null;
  etat: string | null;
  objet: string;
  statut: 'EN_ATTENTE' | 'EN_COURS' | 'ENVOYE' | 'NON_ENVOYE' | 'ANNULE';
  dateEnvoi: string | null;
  heureEnvoi: string | null;
  creeLe: string;
  modifieLe: string | null;
  expediteur: string | null;
  destinataires: number;
  envoyes: number;
  echecs: number;
}

export interface DestinataireMail {
  id: number;
  /** null : compte que vous ne voyez pas. */
  compte: string | null;
  titulaire: string | null;
  email: string | null;
  copie: string | null;
  statut: 'EN_ATTENTE' | 'ENVOYE' | 'ECHEC' | 'ANNULE';
  tentatives: number;
  envoyeLe: string | null;
  idEdition: number | null;
  erreur: string | null;
}

export interface FicheMail extends Omit<EnvoiMail, 'destinataires'> {
  message: string | null;
  parametres: Record<string, string> | null;
  destinataires: DestinataireMail[];
}

export type Cible =
  | { comptes: string[] }
  | { tous: true; categorie?: string | null; gestion?: 'MANDAT' | 'LIBRE' | null }
  /** Porteurs d'un événement sur valeur validé, par son numéro. */
  | { evenement: string };

export interface SaisieEnvoi {
  type: TypeEnvoi;
  codeEtat?: string | null;
  parametres?: Record<string, string>;
  objet: string;
  message?: string | null;
  cible: Cible;
  dateEnvoi?: string | null;
  heureEnvoi?: string | null;
}

export interface ApercuDestinataires {
  retenus: number;
  apercu: { numero: string; titulaire: string; email: string; copie: string | null }[];
  sansAdresse: { numero: string; titulaire: string }[];
  /** Comptes dont le mode d'envoi des avis n'est pas le courriel : écartés d'un envoi avec état joint (RGM-077). */
  autreMode: { numero: string; titulaire: string; mode: string }[];
  inconnus: string[];
}

export interface ModeleMail {
  code: string;
  libelle: string;
  codeEtat: string | null;
  etat: string | null;
  etatActif: boolean | null;
  objet: string | null;
  message: string | null;
  actif: boolean;
  /** L'application sait produire l'état joint. */
  disponible: boolean;
  modifiePar: string | null;
  modifieLe: string;
}

export const parametresMailing = () => appel<ParametresMailing>('/mailing/parametres');
export const compteursMailing = () => appel<Record<OngletMailing, number>>('/mailing/compteurs');
export const envoisMail = (f: { onglet: OngletMailing; recherche?: string; page: number }) =>
  appel<Page<EnvoiMail>>(avecParametres('/mailing/envois', f));
export const ficheMail = (id: number) => appel<FicheMail>(`/mailing/envois/${id}`);
export const apercuDestinataires = (cible: Cible, avecEtat = false) =>
  appel<ApercuDestinataires>('/mailing/destinataires', { corps: { ...cible, avecEtat } });
export const programmerEnvoi = (s: SaisieEnvoi) =>
  appel<{
    id: number; numero: string; destinataires: number; sansAdresse: { numero: string; titulaire: string }[];
    autreMode: { numero: string; titulaire: string; mode: string }[];
  }>('/mailing/envois', { corps: s });
export const annulerEnvoi = (id: number, motif: string) => appel<unknown>(`/mailing/envois/${id}/annulation`, { corps: { motif } });
export const relancerEnvoi = (id: number) => appel<{ relances: number }>(`/mailing/envois/${id}/relance`, { corps: {} });
export const modelesMail = () => appel<ModeleMail[]>('/mailing/modeles');
export const modifierModeleMail = (code: string, m: { objet: string | null; message: string | null; actif: boolean }) =>
  appel<void>(`/mailing/modeles/${encodeURIComponent(code)}`, { methode: 'PUT', corps: m });
