import { appel } from './client';

export interface Seance {
  id: number;
  dateSeance: string;
  statut: 'OUVERTE' | 'CLOTUREE';
  ouverteLe: string | null;
  ouvertePar: string | null;
  clotureeLe: string | null;
  clotureePar: string | null;
  estSeanceReprise: boolean;
}

export interface SeanceCourante {
  ouverte: Seance | null;
  derniere: Seance | null;
}

export interface Condition {
  code: string;
  libelle: string;
  remplie: boolean;
  restants: number;
  detail: string;
  /** Règle du catalogue ALR levée tant que la condition n'est pas remplie. */
  alerte: string;
}

export interface EvaluationCloture {
  autorisee: boolean;
  conditions: Condition[];
}

/** Condition conservée à la dernière tentative de clôture ; la synthèse n'a pas d'alerte. */
export interface ControleConserve {
  code: string;
  libelle: string;
  alerte: string | null;
  remplie: boolean;
  detail: string | null;
  le: string;
  par: string | null;
}

export interface LigneResume {
  rubrique: string;
  code: string;
  libelle: string;
  ordre: number;
  nombre: number;
  montant: number | null;
  nombreClients: number;
}

export interface ResumeSeance {
  idSeance: number;
  dateSeance: string;
  statutSeance: 'OUVERTE' | 'CLOTUREE';
  clotureeLe: string | null;
  statut: 'ABSENT' | 'GENERE' | 'VALIDE';
  genereLe: string | null;
  generePar: string | null;
  valideLe: string | null;
  validePar: string | null;
  /** Repris d'Atlantis : se valide tel quel, ne se régénère pas. */
  repris: boolean;
  /** Généré après la clôture : peut être validé. */
  aJour: boolean;
  /** Édition archivée du résumé validé (bibliothèque d'états). */
  idEdition: number | null;
  rubriques: { code: string; libelle: string; lignes: LigneResume[] }[];
}

export const controlesSeance = (id: number) => appel<ControleConserve[]>(`/seances/${id}/controles`);
export const resumeSeance = (id: number) => appel<ResumeSeance>(`/seances/${id}/resume`);
export const genererResumeSeance = (id: number) => appel<ResumeSeance>(`/seances/${id}/resume`, { corps: {} });
export const validerResumeSeance = (id: number) => appel<ResumeSeance>(`/seances/${id}/resume/validation`, { corps: {} });
export const annulerValidationResume = (id: number, motif: string) =>
  appel<ResumeSeance>(`/seances/${id}/resume/annulation-validation`, { corps: { motif } });
export const tracerEditionResume = (id: number) => appel<unknown>(`/seances/${id}/resume/edition`, { corps: {} });
