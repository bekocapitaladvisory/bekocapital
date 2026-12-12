import { appel, avecParametres, type Page } from './client';
import type { SituationCompte } from './mouvementsEspeces';

export const ONGLETS_VIREMENT = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletVirement = (typeof ONGLETS_VIREMENT)[number];

export interface LigneVirementSaisie {
  idCompteTitre: number;
  idSociete: number | null;
  montant: number;
  frais: number | null;
}

export interface SaisieVirement {
  idCompteTitreEmetteur: number;
  idSocieteEmetteur: number | null;
  libelle: string;
  dateValeur: string;
  numeroPiece: string | null;
  lignes: LigneVirementSaisie[];
}

export const optionsVirementsInternes = () => appel<{
  seance: { id: number; dateSeance: string } | null;
  banques: { id: number; libelle: string }[];
  schema: boolean;
}>('/virements-internes/options');

export const compteursVirementsInternes = () => appel<Record<OngletVirement, number>>('/virements-internes/compteurs');

export const listerVirementsInternes = (onglet: OngletVirement, recherche?: string, pageNum = 1) =>
  appel<Page<Record<string, unknown>>>(avecParametres('/virements-internes', { page: pageNum, onglet, recherche }));

export interface FicheVirementInterne {
  virement: {
    id: number;
    montant: number;
    legacy: boolean;
    statut: OngletVirement;
    numero: string;
    numeroOperation: string;
    compteEmetteur: string;
    clientEmetteur: string | null;
    banqueEmetteur: string | null;
    libelle: string | null;
    dateOperation: string;
    dateValeur: string;
    saisiPar: string;
    idOperation: number;
  };
  emetteur: { solde: number; disponible: number; bloque: number };
  lignes: { id: number; montant: number; frais: number | null; compte: string; client: string | null; banque: string | null }[];
  etapes: {
    niveau: number; role: string; roleLibelle: string | null; statut: string; motif: string | null;
    le: string | null; login: string | null; nom: string | null;
  }[];
  piece: {
    numero: string;
    journal: string;
    dateEcriture: string;
    statut: string;
    lignes: { compte: string; compteLibelle: string; tiers: string | null; libelle: string | null; debit: number; credit: number }[];
  } | null;
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
}

export const ficheVirementInterne = (id: number) => appel<FicheVirementInterne>(`/virements-internes/${id}`);

export const saisirVirementInterne = (corps: SaisieVirement) =>
  appel<{ id: number; numero: string }>('/virements-internes', { methode: 'POST', corps });

export const validerVirementInterne = (id: number) =>
  appel(`/virements-internes/${id}/valider`, { methode: 'POST' });

export const rejeterVirementInterne = (id: number, motif: string) =>
  appel(`/virements-internes/${id}/rejeter`, { methode: 'POST', corps: { motif } });

export const annulerVirementInterne = (id: number) =>
  appel(`/virements-internes/${id}/annuler`, { methode: 'POST' });

export const comptesVirementInterne = (recherche?: string) =>
  appel<SituationCompte[]>(avecParametres('/virements-internes/comptes', { recherche }));