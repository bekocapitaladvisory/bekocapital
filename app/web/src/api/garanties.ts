import type { FraisLu, PieceLue, Resultat, ValidationLue } from './circuit';
import { appel, avecParametres, type Page } from './client';
import type { EtapeValidation } from './echeances';
import type { SocieteExterne } from './imports';
import type { SituationCompte } from './mouvementsEspeces';
import type { PositionCompte } from './transferts';

// Nantissements et mainlevées (EXF-176)

export const ONGLETS_NANTISSEMENT = ['EN_ATTENTE', 'ACTIF', 'MAINLEVEE_EN_ATTENTE', 'LEVE', 'REJETE', 'ANNULE'] as const;
export type OngletNantissement = (typeof ONGLETS_NANTISSEMENT)[number];

export interface Nantissement {
  id: number; numero: string; statut: OngletNantissement; dateOperation: string; dateFin: string | null; dateMainlevee: string | null;
  motif: string | null; referenceDepositaire: string | null; saisiPar: string; idCompteTitre: number; compte: string; client: string | null;
  idCompteNantissement: number | null; compteNantissement: string | null; idSocieteBeneficiaire: number | null; beneficiaire: string | null;
  alerte: 'ALR-035' | 'ALR-036' | null; lignes: number; valorisation: number; repris: boolean;
}

export interface FicheNantissement {
  nantissement: Nantissement;
  lignes: { id: number; idTitre: number; titre: string; titreLibelle: string; quantite: number; cours: number | null; valorisation: number }[];
  frais: FraisLu[];
  fraisMainlevee: FraisLu[];
  etapes: EtapeValidation[];
  validation: ValidationLue;
  pieces: PieceLue[];
  actions: { annuler: boolean; mainlevee: boolean };
}

export interface SaisieNantissement {
  idCompteTitre: number; idCompteNantissement: number | null; idSocieteBeneficiaire: number; dateFin: string | null; motif: string;
  referenceDepositaire: string | null; fraisDepositaire: number;
  lignes: { idTitre: number; quantite: number; cours: number | null }[];
}

export const compteursNantissements = () => appel<Record<OngletNantissement, number>>('/nantissements/compteurs');
export const listerNantissements = (onglet: OngletNantissement, recherche?: string, pageNum = 1) =>
  appel<Page<Nantissement>>(avecParametres('/nantissements', { page: pageNum, onglet, recherche }));
export const comptesNantissement = (recherche?: string) => appel<SituationCompte[]>(avecParametres('/nantissements/comptes', { recherche }));
export const positionsNantissement = (idCompteTitre: number) => appel<PositionCompte[]>(`/nantissements/comptes/${idCompteTitre}/positions`);
export const beneficiairesNantissement = (recherche?: string) => appel<SocieteExterne[]>(avecParametres('/nantissements/societes', { recherche }));
export const saisirNantissement = (corps: SaisieNantissement) =>
  appel<{ id: number; numero: string; valorisation: number; frais: number }>('/nantissements', { methode: 'POST', corps });
export const ficheNantissement = (id: number) => appel<FicheNantissement>(`/nantissements/${id}`);
export const validerNantissement = (id: number) => appel<Resultat>(`/nantissements/${id}/valider`, { methode: 'POST' });
export const rejeterNantissement = (id: number, motif: string) =>
  appel<Resultat>(`/nantissements/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const annulerNantissement = (id: number, motif: string) =>
  appel<Resultat>(`/nantissements/${id}/annuler`, { methode: 'POST', corps: { motif } });
export const demanderMainlevee = (id: number, corps: { fraisSdb: number; fraisDepositaire: number }) =>
  appel<{ id: number; numero: string; operation: string; frais: number }>(`/nantissements/${id}/mainlevee`, { methode: 'POST', corps });

// Successions (EXF-177)

export const ONGLETS_SUCCESSION = ['EN_ATTENTE', 'PARTAGE_EN_ATTENTE', 'PARTAGE', 'ANNULE'] as const;
export type OngletSuccession = (typeof ONGLETS_SUCCESSION)[number];

export interface Succession {
  id: number; numero: string; statut: OngletSuccession; dateDeces: string; dateDeclaration: string; datePartage: string | null;
  observation: string | null; saisiPar: string; idCompteTitre: number; compte: string; statutCompte: string; defunt: string | null;
  ayantsDroit: number; totalQuotesParts: number; documents: number;
}

export interface AyantDroit {
  id: number; idTiers: number; nom: string; lienParente: string | null; quotePart: number; idCompteTitreDestination: number | null;
  compteDestination: string | null; idTransfert: number | null; transfert: string | null;
}

export interface FicheSuccession {
  succession: Succession;
  ayantsDroit: AyantDroit[];
  positions: { idTitre: number; code: string; libelle: string; quantite: number; disponible: number; nantie: number; cmp: number | null }[];
  partage: { idAyantDroit: number; idTransfert: number; transfert: string; idTitre: number; titre: string; quantite: number; cours: number | null }[];
  etapes: EtapeValidation[];
  validation: ValidationLue;
  actions: { modifier: boolean; partager: boolean; annuler: boolean };
}

export interface TiersAyantDroit { id: number; nom: string; compte: string | null; idCompteTitre: number | null }

export interface SaisieAyantDroit { idTiers: number; lienParente: string | null; quotePart: number; idCompteTitreDestination: number | null }

export const compteursSuccessions = () => appel<Record<OngletSuccession, number>>('/successions/compteurs');
export const listerSuccessions = (onglet: OngletSuccession, recherche?: string, pageNum = 1) =>
  appel<Page<Succession>>(avecParametres('/successions', { page: pageNum, onglet, recherche }));
export const comptesSuccession = (recherche?: string) => appel<SituationCompte[]>(avecParametres('/successions/comptes', { recherche }));
export const tiersSuccession = (recherche?: string) => appel<TiersAyantDroit[]>(avecParametres('/successions/tiers', { recherche }));
export const declarerSuccession = (corps: { idCompteTitre: number; dateDeces: string; observation: string | null }) =>
  appel<{ id: number; numero: string }>('/successions', { methode: 'POST', corps });
export const ficheSuccession = (id: number) => appel<FicheSuccession>(`/successions/${id}`);
export const enregistrerAyantsDroit = (id: number, ayantsDroit: SaisieAyantDroit[]) =>
  appel(`/successions/${id}/ayants-droit`, { methode: 'PUT', corps: { ayantsDroit } });
export const partagerSuccession = (id: number) => appel<{ id: number; numero: string; operations: number }>(`/successions/${id}/partager`, { methode: 'POST' });
export const validerSuccession = (id: number) => appel<Resultat>(`/successions/${id}/valider`, { methode: 'POST' });
export const rejeterSuccession = (id: number, motif: string) =>
  appel<Resultat>(`/successions/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const annulerSuccession = (id: number, motif: string) =>
  appel<Resultat>(`/successions/${id}/annuler`, { methode: 'POST', corps: { motif } });
