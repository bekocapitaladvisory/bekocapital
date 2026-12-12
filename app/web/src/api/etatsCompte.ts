import { appel, avecParametres, type Page } from './client';

export const ACTIONS_ETAT = ['SUSPENSION', 'LEVEE', 'CLOTURE'] as const;
export type ActionEtat = (typeof ACTIONS_ETAT)[number];
export const ONGLETS_ETAT = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletEtat = (typeof ONGLETS_ETAT)[number];
export type EtatListe = 'SUSPENDU' | 'CLOTURE';

export interface DemandeEtat {
  id: number;
  numero: string;
  statut: OngletEtat;
  action: ActionEtat;
  type: string;
  typeLibelle: string;
  dateOperation: string;
  motif: string;
  saisiPar: string;
  saisiLe: string;
  idCompteTitre: number;
  compte: string;
  intitule: string | null;
  statutCompte: string;
  client: string | null;
  roleAttendu: string | null;
}

export interface AvoirsCompte {
  solde: number;
  disponible: number;
  bloque: number;
  especesNonSoldees: number;
  lignesTitres: number;
  operationsEnCours: number;
  suspensOuverts: number;
}

export interface SituationEtat {
  compte: {
    id: number; numero: string; intitule: string | null; statut: string; client: string | null; numeroClient: string | null;
    dateOuverture: string | null; dateSuspension: string | null; dateCloture: string | null;
  };
  avoirs: AvoirsCompte;
  demande: { id: number; numero: string; statut: OngletEtat; action: ActionEtat } | null;
  actions: ActionEtat[];
  obstaclesCloture: string[];
}

export interface FicheDemandeEtat {
  demande: DemandeEtat;
  avoirs: AvoirsCompte;
  obstaclesCloture: string[];
  etapes: {
    niveau: number; role: string; roleLibelle: string | null; statut: string; motif: string | null;
    le: string | null; login: string | null; nom: string | null;
  }[];
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
}

export interface CompteParEtat {
  id: number;
  numero: string;
  intitule: string | null;
  typeCompte: string | null;
  categorie: string;
  modeGestion: string | null;
  sensible: boolean;
  client: string | null;
  dateSuspension: string | null;
  dateCloture: string | null;
  solde: number;
  disponible: number;
  tauxCourtage: number | null;
  tauxDroitGarde: number | null;
  motif: string | null;
}

export interface AttestationCloture {
  numero: string;
  intitule: string | null;
  typeCompte: string | null;
  categorie: string;
  dateOuverture: string | null;
  dateCloture: string | null;
  client: string | null;
  numeroClient: string | null;
  adresse: string | null;
  motif: string | null;
  demande: string | null;
  validePar: string | null;
  reference: string;
  dateEdition: string;
  exemplaire: number;
  duplicata: boolean;
}

export const listerDemandesEtat = (onglet: OngletEtat, recherche?: string, pageNum = 1) =>
  appel<Page<DemandeEtat>>(avecParametres('/etats-compte', { page: pageNum, onglet, recherche }));

export const compteursEtats = () => appel<Record<OngletEtat | EtatListe, number>>('/etats-compte/compteurs');

export const listerComptesParEtat = (etat: EtatListe, recherche?: string, pageNum = 1) =>
  appel<Page<CompteParEtat>>(avecParametres('/etats-compte/comptes', { page: pageNum, etat, recherche }));

export const comptesCandidatsEtat = (recherche: string) =>
  appel<{ id: number; numero: string; intitule: string | null; statut: string; client: string | null }[]>(
    avecParametres('/etats-compte/candidats', { recherche }),
  );

export const situationEtatCompte = (idCompte: number) => appel<SituationEtat>(`/etats-compte/comptes/${idCompte}`);

export const demanderChangementEtat = (idCompteTitre: number, action: ActionEtat, motif: string) =>
  appel<{ id: number; numero: string }>('/etats-compte', { corps: { idCompteTitre, action, motif } });

export const ficheDemandeEtat = (id: number) => appel<FicheDemandeEtat>(`/etats-compte/${id}`);
export const validerDemandeEtat = (id: number) => appel(`/etats-compte/${id}/valider`, { methode: 'POST' });
export const rejeterDemandeEtat = (id: number, motif: string) => appel(`/etats-compte/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const soumettreDemandeEtat = (id: number, motif: string) =>
  appel(`/etats-compte/${id}/soumettre`, { methode: 'POST', corps: { motif } });
export const annulerDemandeEtat = (id: number) => appel(`/etats-compte/${id}/annuler`, { methode: 'POST' });

export const apercuAttestationCloture = (idCompte: number) => appel<AttestationCloture>(`/etats-compte/comptes/${idCompte}/attestation`);
export const tirerAttestationCloture = (idCompte: number) =>
  appel<AttestationCloture>(`/etats-compte/comptes/${idCompte}/attestation`, { methode: 'POST' });
