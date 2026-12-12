import { appel, avecParametres, type Page } from './client';
import type { EtapeValidation } from './echeances';

export const ONGLETS_PLACEMENT = ['EN_ATTENTE', 'VALIDE', 'REMBOURSE', 'ANNULE'] as const;
export type OngletPlacement = (typeof ONGLETS_PLACEMENT)[number];

export interface Placement {
  id: number; numero: string; statut: OngletPlacement; dateOperation: string; dateDebut: string; dateFin: string;
  montant: number; tauxClient: number; compte: string; client: string | null; titre: string; banque: string;
  capitalRembourse: number; capitalRestant: number | null;
}

export interface FichePlacement {
  placement: Placement & { libelle: string | null; saisiPar: string };
  remboursements: { id: number; numero: string; statut: string; dateOperation: string; capitalRembourse: number; interetsPayes: number; montantIrcm: number | null }[];
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
  etapes: EtapeValidation[];
}

export interface SaisiePlacement {
  idCompteTitre: number; idTitre: number; idSociete: number; montant: number; tauxClient: number;
  dateDebut: string; dateFin: string; libelle: string | null; reconductionTacite?: boolean;
}

export const listerPlacements = (onglet: OngletPlacement, recherche?: string, pageNum = 1) =>
  appel<Page<Placement>>(avecParametres('/placements', { onglet, page: pageNum, recherche }));

export const optionsPlacements = () =>
  appel<{ titres: { id: number; code: string; libelle: string }[]; banques: { id: number; code: string; libelle: string }[]; seance: { id: number; dateSeance: string } | null }>('/placements/options');

export const fichePlacement = (id: number) => appel<FichePlacement>(`/placements/${id}`);

export const saisirPlacement = (corps: SaisiePlacement) =>
  appel<{ id: number; numero: string }>('/placements', { corps });

export const validerPlacement = (id: number) => appel(`/placements/${id}/valider`, { methode: 'POST' });

export const rejeterPlacement = (id: number, motif: string) =>
  appel(`/placements/${id}/rejeter`, { methode: 'POST', corps: { motif } });

export const saisirRemboursementPlacement = (id: number, corps: { capitalRembourse: number; interetsPayes: number; montantIrcm?: number | null; dateOperation?: string | null }) =>
  appel<{ id: number; numero: string }>(`/placements/${id}/remboursements`, { corps });

export const validerRemboursementPlacement = (idRemboursement: number) =>
  appel(`/placements/remboursements/${idRemboursement}/valider`, { methode: 'POST' });