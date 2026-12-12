import { appel, avecParametres, type Page } from './client';

export const ONGLETS_ECHEANCE = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletEcheance = (typeof ONGLETS_ECHEANCE)[number];

export interface EtapeValidation {
  niveau: number; role: string; roleLibelle: string | null; statut: string; motif: string | null;
  le: string | null; login: string | null; nom: string | null;
}

export interface EcheanceAPayer {
  id: number;
  numero: number;
  idTitre: number;
  titre: string;
  titreLibelle: string;
  dateEcheance: string;
  nombreTitres: number;
  titresAmortis: number;
  valeurNominale: number;
  interets: number;
  capitalRembourse: number;
  porteurs: number;
  quantite: number;
  couponUnitaire: number;
  anterieureReprise: boolean;
  aVenir: boolean;
}

export const echeancesAPayer = () => appel<{
  seance: string;
  echeances: EcheanceAPayer[];
  banques: { id: number; libelle: string; sigle: string | null; compteGeneral: string | null }[];
}>('/echeances/a-payer');

export const compteursEcheances = () => appel<Record<OngletEcheance, number>>('/echeances/compteurs');

export const listerEcheances = (onglet: OngletEcheance, recherche?: string, pageNum = 1) =>
  appel<Page<Record<string, unknown>>>(avecParametres('/echeances', { page: pageNum, onglet, recherche }));

export interface FicheEcheance {
  evenement: {
    id: number; numero: string; statut: OngletEcheance; titre: string; titreLibelle: string; numeroEcheance: number | null;
    dateEcheance: string | null; dateOperation: string; dateValeur: string | null; libelle: string | null;
    couponUnitaire: number | null; valeurNominale: number | null; quantiteBase: number | null;
    capitalAttendu: number | null; capitalRecu: number | null; interetAttendu: number | null; interetRecu: number | null;
    motifAnnulation: string | null; idBanque: number | null; banque: string | null; porteurs: number; saisiPar: string;
    idOperation: number | null; repris: boolean;
  };
  lignes: {
    id: number; idCompteTitre: number; compte: string | null; client: string | null; visible: boolean; quantiteAvant: number;
    quantiteAAmortir: number | null; quantiteAmortie: number | null; quantiteApres: number | null; capitalAttendu: number | null;
    capital: number; interet: number; net: number; cmpAvant: number | null; cmpApres: number | null;
    statut: string; operation: string | null;
  }[];
  totaux: { quantiteAvant: number; quantiteAmortie: number; capital: number; interet: number; net: number };
  ecarts: { capital: number; interet: number };
  etapes: EtapeValidation[];
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
}

export const ficheEcheance = (id: number) => appel<FicheEcheance>(`/echeances/${id}`);

export interface PreparationEcheance {
  idEcheance: number;
  dateValeur: string;
  libelle: string | null;
  capitalRecu: number | null;
  interetRecu: number | null;
  idBanque: number | null;
}

export const preparerEcheance = (corps: PreparationEcheance) =>
  appel<{ id: number; numero: string; porteurs: number }>('/echeances', { methode: 'POST', corps });

export interface CorrectionPaiementEcheance {
  dateValeur: string;
  libelle: string | null;
  capitalRecu: number;
  interetRecu: number;
  idBanque: number | null;
  lignes: { id: number; quantiteAmortie: number }[];
}

export const corrigerEcheance = (id: number, corps: CorrectionPaiementEcheance) =>
  appel(`/echeances/${id}`, { methode: 'PUT', corps });

export const validerEcheance = (id: number) => appel(`/echeances/${id}/valider`, { methode: 'POST' });

export const rejeterEcheance = (id: number, motif: string) =>
  appel(`/echeances/${id}/rejeter`, { methode: 'POST', corps: { motif } });

export const annulerEcheance = (id: number, motif: string) =>
  appel(`/echeances/${id}/annuler`, { methode: 'POST', corps: { motif } });
