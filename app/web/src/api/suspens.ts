import { appel, avecParametres, type Page } from './client';

export type SuspensResume = {
  id: number;
  origine: string;
  statut: 'OUVERT' | 'CLOS';
  ecartMontant: number | null;
  ecartQuantite: number | null;
  idCompteTitre: number;
  numeroCompte: string;
  codeTitre: string | null;
  libelleTitre: string | null;
  idOperationReprise: number | null;
  operationReprise: string | null;
  creeLe: string;
};

export type ContrePassationAttente = {
  id: number;
  numero: string;
  statut: string;
  libelle: string | null;
  creePar: string;
};

export type FicheSuspens = SuspensResume & {
  referenceSource: string | null;
  commentaire: string | null;
  resoluLe: string | null;
  resoluPar: string | null;
  idClient: number | null;
  numeroClient: string | null;
  client: string | null;
  statutReprise: string | null;
  contrePassation: ContrePassationAttente | null;
};

export const listerSuspens = (params: { page?: number; statut?: string; origine?: string; recherche?: string }) =>
  appel<Page<SuspensResume> & { ouverts?: number }>(avecParametres('/suspens', params));

export const compteurSuspens = () => appel<{ ouverts: number }>('/suspens/compteur');

export const ficheSuspens = (id: number) => appel<FicheSuspens>(`/suspens/${id}`);

export const cloturerSuspens = (id: number, commentaire: string) =>
  appel<FicheSuspens>(`/suspens/${id}/cloture`, { corps: { commentaire } });

export const contrePasserSuspens = (id: number, motif: string) =>
  appel<{ suspens: FicheSuspens; operation: { id: number; numero: string; statut: string } }>(`/suspens/${id}/contre-passation`, {
    corps: { motif },
  });

export const validerRegularisation = (idOperation: number) =>
  appel<{ id: number; numero: string; statut: string }>(`/regularisations/${idOperation}/valider`, { corps: {} });