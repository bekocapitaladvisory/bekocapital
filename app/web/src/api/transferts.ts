import type { FraisLu, OngletCircuit, PieceLue, Resultat, ValidationLue } from './circuit';
import { appel, avecParametres, type Page } from './client';
import type { EtapeValidation } from './echeances';
import type { SocieteExterne } from './imports';
import type { SituationCompte } from './mouvementsEspeces';

export const TYPES_TRANSFERT = ['ENTRANT', 'SORTANT', 'INTERNE'] as const;
export type TypeTransfert = (typeof TYPES_TRANSFERT)[number];

export interface Transfert {
  id: number; numero: string; statut: OngletCircuit; type: TypeTransfert; dateOperation: string; dateValidation: string | null;
  libelle: string | null; reference: string | null; saisiPar: string;
  idCompteSource: number | null; compteSource: string | null; clientSource: string | null;
  idCompteDestination: number | null; compteDestination: string | null; clientDestination: string | null;
  idSocieteSource: number | null; societeSource: string | null; idSocieteDestination: number | null; societeDestination: string | null;
  lignes: number; quantite: number; valorisation: number; frais: number; repris: boolean;
}

export interface LigneTransfertLue {
  id: number; idTitre: number; titre: string; titreLibelle: string; quantite: number; cours: number | null; fraisSdb: number;
  fraisDepositaire: number; referenceDepositaire: string | null; operation: string | null; operationDestination: string | null;
}

export interface FicheTransfert {
  transfert: Transfert;
  lignes: LigneTransfertLue[];
  frais: FraisLu[];
  etapes: EtapeValidation[];
  validation: ValidationLue;
  pieces: PieceLue[];
  actions: { annuler: boolean };
}

export interface PositionCompte {
  idTitre: number; code: string; libelle: string; typeTitre: string; cote: boolean; quantite: number; disponible: number; nantie: number;
  cmp: number | null; cours: number | null;
}

export interface TitreReferentiel { id: number; code: string; libelle: string; typeTitre: string; cote: boolean; nominal: number | null }

export interface SaisieTransfert {
  type: TypeTransfert; libelle: string; reference: string | null; idCompteSource: number | null; idCompteDestination: number | null;
  idSocieteExterne: number | null;
  lignes: { idTitre: number; quantite: number; cours: number | null; fraisSdb: number; fraisDepositaire: number; referenceDepositaire: string | null }[];
}

export const compteursTransferts = () => appel<Record<OngletCircuit, number>>('/transferts/compteurs');
export const listerTransferts = (onglet: OngletCircuit, type?: TypeTransfert, recherche?: string, pageNum = 1) =>
  appel<Page<Transfert>>(avecParametres('/transferts', { page: pageNum, onglet, type, recherche }));
export const comptesTransfert = (recherche?: string) => appel<SituationCompte[]>(avecParametres('/transferts/comptes', { recherche }));
export const positionsTransfert = (idCompteTitre: number) => appel<PositionCompte[]>(`/transferts/comptes/${idCompteTitre}/positions`);
export const titresTransfert = (recherche?: string, nonCotes = false) =>
  appel<TitreReferentiel[]>(avecParametres('/transferts/titres', { recherche, nonCotes: nonCotes ? 'true' : undefined }));
export const societesExternes = (recherche?: string) => appel<SocieteExterne[]>(avecParametres('/transferts/societes', { recherche }));
export const saisirTransfert = (corps: SaisieTransfert) =>
  appel<{ id: number; numero: string; frais: number }>('/transferts', { methode: 'POST', corps });
export const integrerTitresPrives = (corps: {
  idCompteTitre: number; idTitre: number; quantite: number; cours: number; libelle: string | null; reference: string | null;
}) => appel<{ id: number; numero: string }>('/transferts/integrations', { methode: 'POST', corps });
export const ficheTransfert = (id: number) => appel<FicheTransfert>(`/transferts/${id}`);
export const validerTransfert = (id: number) => appel<Resultat>(`/transferts/${id}/valider`, { methode: 'POST' });
export const rejeterTransfert = (id: number, motif: string) => appel<Resultat>(`/transferts/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const annulerTransfert = (id: number, motif: string) => appel<Resultat>(`/transferts/${id}/annuler`, { methode: 'POST', corps: { motif } });
