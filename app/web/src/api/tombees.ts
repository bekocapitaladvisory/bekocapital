import { appel, avecParametres } from './client';

export interface CriteresTombees {
  du: string;
  au: string;
  typeTitre?: string;
  typeMarche?: string;
  modeAmortissement?: string;
}

export interface Tombee {
  id: number;
  numero: number;
  dateEcheance: string;
  idTitre: number;
  titre: string;
  titreLibelle: string;
  typeTitre: string;
  typeMarche: string | null;
  modeAmortissement: string | null;
  modeAmortissementLibelle: string | null;
  periodicite: string | null;
  periodiciteLibelle: string | null;
  dureeMois: number | null;
  emetteur: string | null;
  nombreTitres: number;
  titresAmortis: number;
  valeurNominale: number;
  capitalActuel: number;
  interets: number;
  capitalRembourse: number;
  annuite: number;
  capitalRestant: number;
  /** Négatif pour une tombée passée. */
  joursRestants: number;
  rembourse: boolean;
}

export interface ListeTombees {
  criteres: CriteresTombees;
  aujourdhui: string;
  dateSeance: string | null;
  lignes: Tombee[];
  totaux: { nombre: number; interets: number; capitalRembourse: number; annuite: number };
}

export interface FiltresTombees {
  typesTitre: { code: string; libelle: string }[];
  modesAmortissement: { code: string; libelle: string }[];
  typesMarche: { code: string; libelle: string }[];
}

export interface BandeauTombees {
  aujourdhui: string;
  horizon: number;
  nombre: number;
  tombees: Pick<Tombee, 'id' | 'dateEcheance' | 'joursRestants' | 'titre' | 'titreLibelle' | 'interets' | 'capitalRembourse'>[];
}

export const listerTombees = (c: CriteresTombees) => appel<ListeTombees>(avecParametres('/tombees', { ...c }));
export const filtresTombees = () => appel<FiltresTombees>('/tombees/filtres');
export const bandeauTombees = () => appel<BandeauTombees>('/tombees/bandeau');
