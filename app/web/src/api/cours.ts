import { appel, avecParametres } from './client';

export type CategorieCours = 'ACTION' | 'OBLIGATION';

export interface LigneCours {
  idTitre: number;
  code: string;
  libelle: string;
  typeTitre: string;
  estCote: boolean;
  idCours: number | null;
  coursOuverture: number | null;
  coursCloture: number | null;
  coursCloturePourcentage: number | null;
  coursHaut: number | null;
  coursBas: number | null;
  variation: number | null;
  source: string | null;
  saisiPar: string | null;
  saisiLe: string | null;
  valide: boolean;
  validePar: string | null;
  valideLe: string | null;
  coursPrecedent: number | null;
  coursPrecedentPourcentage: number | null;
}

export interface Cotation {
  seance: { id: number; dateSeance: string; statut: string };
  lignes: LigneCours[];
  attendus: number;
  saisis: number;
  valides: number;
}

export interface SaisieCours {
  idTitre: number;
  coursOuverture: number | null;
  coursCloture: number | null;
  coursCloturePourcentage: number | null;
  coursHaut: number | null;
  coursBas: number | null;
}

export const listerCours = (idSeance: number, categorie: CategorieCours, tous: boolean) =>
  appel<Cotation>(avecParametres(`/seances/${idSeance}/cours`, { categorie, tous: tous ? '1' : '0' }));

export const saisirCours = (idSeance: number, lignes: SaisieCours[]) =>
  appel<{ crees: number; modifies: number; devalides: number }>(`/seances/${idSeance}/cours`, { methode: 'PUT', corps: { lignes } });

export const validerCours = (idSeance: number, ids: number[]) =>
  appel<{ valides: number }>(`/seances/${idSeance}/cours/validation`, { corps: { ids } });

export const annulerValidationCours = (idSeance: number, ids: number[], motif: string) =>
  appel<{ annules: number }>(`/seances/${idSeance}/cours/annulation-validation`, { corps: { ids, motif } });
