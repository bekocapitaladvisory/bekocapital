import { appel, avecParametres, type Page } from './client';
import type { EtapeValidation } from './echeances';

export const ONGLETS_INTERETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletInterets = (typeof ONGLETS_INTERETS)[number];

export interface TauxInteret {
  id: number; taux: number; dateDebut: string; dateFin: string | null; motif: string | null; saisiPar: string;
}

export const tauxInterets = () => appel<{
  societe: TauxInteret[];
  comptes: (TauxInteret & { idCompteTitre: number; compte: string | null; intitule: string | null; client: string | null })[];
  calculeJusquAu: string | null;
}>('/interets/taux');

export const fixerTauxInteret = (corps: { idCompteTitre: number | null; taux: number | null; dateDebut: string; motif: string }) =>
  appel('/interets/taux', { methode: 'POST', corps });

export interface LigneInterets {
  idCompteTitre: number; compte: string | null; client: string | null; statut: string; soldeDebut: number; soldeFin: number;
  nombres: number; jours: number; tauxMin: number; tauxMax: number; brut: number;
  operation?: string | null;
}

export const apercuInterets = (mois: string) => appel<{
  debut: string; fin: string; lignes: LigneInterets[]; totaux: { comptes: number; brut: number };
}>(avecParametres('/interets/apercu', { mois }));

export const calculerInterets = (mois: string) =>
  appel<{ id: number; numero: string; comptes: number; brut: number }>('/interets', { methode: 'POST', corps: { mois } });

export const compteursInterets = () => appel<Record<OngletInterets, number>>('/interets/compteurs');

export const listerInterets = (onglet: OngletInterets, recherche?: string, pageNum = 1) =>
  appel<Page<Record<string, unknown>>>(avecParametres('/interets', { page: pageNum, onglet, recherche }));

export interface FicheInterets {
  calcul: {
    id: number; numero: string; statut: OngletInterets; dateDebut: string; dateFin: string; comptes: number; brut: number;
    dateOperation: string; saisiPar: string; motifAnnulation: string | null;
  };
  lignes: LigneInterets[];
  etapes: EtapeValidation[];
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
}

export const ficheInterets = (id: number) => appel<FicheInterets>(`/interets/${id}`);

export const recalculerInterets = (id: number) => appel(`/interets/${id}/recalculer`, { methode: 'POST' });
export const validerInterets = (id: number) => appel(`/interets/${id}/valider`, { methode: 'POST' });
export const rejeterInterets = (id: number, motif: string) => appel(`/interets/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const annulerInterets = (id: number, motif: string) => appel(`/interets/${id}/annuler`, { methode: 'POST', corps: { motif } });
