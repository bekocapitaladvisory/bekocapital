import { appel, avecParametres, type Page } from './client';

export const NATURES_BLOCAGE = ['ESPECES', 'TITRES', 'MAINLEVEE'] as const;
export type NatureBlocage = (typeof NATURES_BLOCAGE)[number];
export const ONGLETS_BLOCAGE = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletBlocage = (typeof ONGLETS_BLOCAGE)[number];

export interface DemandeBlocage {
  id: number;
  numero: string;
  statut: OngletBlocage;
  nature: NatureBlocage;
  type: string;
  dateOperation: string;
  motif: string;
  saisiPar: string;
  saisiLe: string;
  montant: number | null;
  quantite: number | null;
  idTitre: number | null;
  titre: string | null;
  titreLibelle: string | null;
  idPose: number | null;
  pose: string | null;
  idCompteTitre: number;
  compte: string;
  intitule: string | null;
  statutCompte: string;
  client: string | null;
  roleAttendu: string | null;
}

export interface EspecesBlocage { id: number; numero: string; solde: number; disponible: number; bloque: number }
export interface PositionBlocage { idTitre: number; code: string; libelle: string; quantite: number; disponible: number }

export interface BlocageActifCompte {
  nature: 'ESPECES' | 'TITRES';
  id: number;
  montant: number | null;
  quantite: number | null;
  idTitre: number | null;
  titre: string | null;
  motif: string | null;
  origine: string | null;
  idPose: number | null;
  poseLe: string;
  demande: string | null;
  mainleveeEnCours: string | null;
  manuel: boolean;
}

export interface SituationBlocages {
  compte: { id: number; numero: string; intitule: string | null; statut: string; client: string | null };
  especes: EspecesBlocage | null;
  positions: PositionBlocage[];
  blocages: BlocageActifCompte[];
}

export interface BlocageActif {
  nature: 'ESPECES' | 'TITRES';
  id: number;
  idCompteTitre: number;
  compte: string;
  intitule: string | null;
  client: string | null;
  montant: number | null;
  quantite: number | null;
  titre: string | null;
  motif: string | null;
  manuel: boolean;
  idPose: number | null;
  demande: string | null;
  poseLe: string;
}

export interface FicheDemandeBlocage {
  demande: DemandeBlocage & { leve: boolean };
  especes: EspecesBlocage | null;
  positions: PositionBlocage[];
  etapes: {
    niveau: number; role: string; roleLibelle: string | null; statut: string; motif: string | null;
    le: string | null; login: string | null; nom: string | null;
  }[];
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
}

export type SaisieBlocage =
  | { nature: 'ESPECES'; idCompteTitre: number; montant: number; motif: string }
  | { nature: 'TITRES'; idCompteTitre: number; idTitre: number; quantite: number; motif: string }
  | { nature: 'MAINLEVEE'; idPose: number; motif: string };

export const listerDemandesBlocage = (onglet: OngletBlocage, recherche?: string, pageNum = 1) =>
  appel<Page<DemandeBlocage>>(avecParametres('/blocages', { page: pageNum, onglet, recherche }));

export const listerBlocagesActifs = (recherche?: string, pageNum = 1) =>
  appel<Page<BlocageActif>>(avecParametres('/blocages/actifs', { page: pageNum, recherche }));

export const compteursBlocages = () => appel<Record<OngletBlocage | 'ACTIFS', number>>('/blocages/compteurs');

export const comptesCandidatsBlocage = (recherche: string) =>
  appel<{ id: number; numero: string; intitule: string | null; statut: string; client: string | null }[]>(
    avecParametres('/blocages/candidats', { recherche }),
  );

export const situationBlocages = (idCompte: number) => appel<SituationBlocages>(`/blocages/comptes/${idCompte}`);

export const demanderBlocage = (s: SaisieBlocage) => appel<{ id: number; numero: string }>('/blocages', { corps: s });

export const ficheDemandeBlocage = (id: number) => appel<FicheDemandeBlocage>(`/blocages/${id}`);
export const validerDemandeBlocage = (id: number) => appel(`/blocages/${id}/valider`, { methode: 'POST' });
export const rejeterDemandeBlocage = (id: number, motif: string) => appel(`/blocages/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const soumettreDemandeBlocage = (id: number, motif: string) =>
  appel(`/blocages/${id}/soumettre`, { methode: 'POST', corps: { motif } });
export const annulerDemandeBlocage = (id: number) => appel(`/blocages/${id}/annuler`, { methode: 'POST' });
