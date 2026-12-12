import type { FraisLu, OngletCircuit, PieceLue, Resultat, ValidationLue } from './circuit';
import { appel, avecParametres, type Page } from './client';
import type { EtapeValidation } from './echeances';
import type { SocieteExterne } from './imports';
import type { SituationCompte } from './mouvementsEspeces';
import type { PositionCompte } from './transferts';

// Transactions sur dossier (EXF-171, EXF-172)

export interface Dossier {
  id: number; numero: string; statut: OngletCircuit; dateOperation: string; dateAutorisation: string | null; saisiPar: string; valideLe: string | null;
  idCompteCedant: number; compteCedant: string; cedant: string | null; idCompteAcquereur: number; compteAcquereur: string; acquereur: string | null;
  lignes: number; negocie: number; totalCedant: number; totalAcquereur: number; repris: boolean;
}

export interface LigneDossierLue {
  id: number; idTitre: number; titre: string; titreLibelle: string; quantite: number; prixUnitaire: number; cours: number; negocie: number;
  brut: number; totalCedant: number; totalAcquereur: number; operationCedant: string | null; operationAcquereur: string | null;
}

export interface FicheDossier {
  dossier: Dossier;
  lignes: LigneDossierLue[];
  frais: (FraisLu & { partie: 'CEDANT' | 'ACQUEREUR'; titre: string })[];
  etapes: EtapeValidation[];
  validation: ValidationLue;
  pieces: PieceLue[];
  actions: { annuler: boolean };
}

export interface SaisieDossier {
  idCompteCedant: number; idCompteAcquereur: number; dateAutorisation: string | null; tauxSdb: number | null; tauxBvmac: number; tauxDcu: number;
  lignes: { idTitre: number; quantite: number; prixUnitaire: number; cours: number }[];
}

/** Taux par défaut relevés dans les dossiers d'Atlantis (RGM-117, Q-62), en pourcentage. */
export const TAUX_BVMAC_DOSSIER = 0.2;
export const TAUX_DCU_DOSSIER = 0.1;

export const comptesNegociation = (recherche?: string) => appel<SituationCompte[]>(avecParametres('/negociations/comptes', { recherche }));
export const positionsNegociation = (idCompteTitre: number) => appel<PositionCompte[]>(`/negociations/comptes/${idCompteTitre}/positions`);
export const contrepartiesNegociation = (recherche?: string) => appel<SocieteExterne[]>(avecParametres('/negociations/societes', { recherche }));
export const compteursDossiers = () => appel<Record<OngletCircuit, number>>('/negociations/dossiers/compteurs');
export const listerDossiers = (onglet: OngletCircuit, recherche?: string, pageNum = 1) =>
  appel<Page<Dossier>>(avecParametres('/negociations/dossiers', { page: pageNum, onglet, recherche }));
export const saisirDossier = (corps: SaisieDossier) =>
  appel<{ id: number; numero: string; totalCedant: number; totalAcquereur: number }>('/negociations/dossiers', { methode: 'POST', corps });
export const ficheDossier = (id: number) => appel<FicheDossier>(`/negociations/dossiers/${id}`);
export const validerDossier = (id: number) => appel<Resultat>(`/negociations/dossiers/${id}/valider`, { methode: 'POST' });
export const rejeterDossier = (id: number, motif: string) =>
  appel<Resultat>(`/negociations/dossiers/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const annulerDossier = (id: number, motif: string) =>
  appel<Resultat>(`/negociations/dossiers/${id}/annuler`, { methode: 'POST', corps: { motif } });

// Gré à gré, titres privés, marché monétaire (EXF-173 à EXF-175)

export const MARCHES_HORS_BOURSE = ['GRE_A_GRE', 'TITRE_PRIVE', 'MONETAIRE'] as const;
export type MarcheHorsBourse = (typeof MARCHES_HORS_BOURSE)[number];

export interface NegociationHorsBourse {
  id: number; numero: string; statut: OngletCircuit; type: 'ACH' | 'VTT'; marche: MarcheHorsBourse; sens: 'ACHAT' | 'VENTE';
  dateOperation: string; dateValeur: string; libelle: string; quantite: number; cours: number; brut: number; interets: number; frais: number;
  net: number; saisiPar: string; motifAnnulation: string | null; idCompteTitre: number; compte: string; client: string | null; idTitre: number;
  titre: string; titreLibelle: string; typeTitre: string; tauxClient: number | null; tauxSdb: number | null; prixSdb: number | null;
  marge: number | null; referenceDepositaire: string | null; contrepartie: string | null; repris: boolean;
}

export interface FicheNegociation {
  negociation: NegociationHorsBourse;
  frais: FraisLu[];
  etapes: EtapeValidation[];
  validation: ValidationLue;
  piece: PieceLue | null;
  actions: { annuler: boolean };
}

export interface SaisieHorsBourse {
  marche: MarcheHorsBourse; sens: 'ACHAT' | 'VENTE'; idCompteTitre: number; idTitre: number; quantite: number; cours: number; interets: number;
  dateValeur: string | null; idSocieteContrepartie: number | null; referenceDepositaire: string | null;
  tauxClient: number | null; tauxSdb: number | null; prixSdb: number | null;
}

export interface EstimationHorsBourse { brut: number; interets: number; frais: FraisLu[]; totalFrais: number; net: number; marge: number | null }

export interface TitreHorsBourse { id: number; code: string; libelle: string; typeTitre: string; cote: boolean; nominal: number | null; cours: number | null }

export const compteursNegociations = (marche?: MarcheHorsBourse) =>
  appel<Record<OngletCircuit, number>>(avecParametres('/negociations/compteurs', { marche }));
export const listerNegociations = (onglet: OngletCircuit, marche?: MarcheHorsBourse, recherche?: string, pageNum = 1) =>
  appel<Page<NegociationHorsBourse>>(avecParametres('/negociations', { page: pageNum, onglet, marche, recherche }));
export const titresHorsBourse = (marche: MarcheHorsBourse, recherche?: string) =>
  appel<TitreHorsBourse[]>(avecParametres('/negociations/titres', { marche, recherche }));
export const estimerHorsBourse = (corps: SaisieHorsBourse) => appel<EstimationHorsBourse>('/negociations/estimation', { methode: 'POST', corps });
export const saisirHorsBourse = (corps: SaisieHorsBourse) =>
  appel<{ id: number; numero: string; net: number; marge: number | null }>('/negociations', { methode: 'POST', corps });
export const ficheNegociation = (id: number) => appel<FicheNegociation>(`/negociations/${id}`);
export const validerNegociation = (id: number) => appel<Resultat>(`/negociations/${id}/valider`, { methode: 'POST' });
export const validerNegociations = (ids: number[]) =>
  appel<{ resultats: (Resultat | { id: number; erreur: string; code: string })[] }>('/negociations/valider', { methode: 'POST', corps: { ids } });
export const rejeterNegociation = (id: number, motif: string) =>
  appel<Resultat>(`/negociations/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const annulerNegociation = (id: number, motif: string) =>
  appel<Resultat>(`/negociations/${id}/annuler`, { methode: 'POST', corps: { motif } });
