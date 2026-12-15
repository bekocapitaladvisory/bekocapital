import { appel, avecParametres, telecharger } from './client';

export type SegmentTableau = 'RETAIL' | 'INSTITUTIONNEL';

export interface FiltreTableau {
  date?: string;
  idClient?: number;
  idCompteTitre?: number;
  segment?: SegmentTableau;
  devise?: string;
}

export interface AlerteTableau {
  code: 'OPERATIONS_EN_ATTENTE' | 'SUSPENS' | 'CONFORMITE' | 'SOLDES_DEBITEURS';
  libelle: string;
  nombre: number;
  lien: string | null;
  detail: string | null;
}

export interface TableauDeBord {
  arrete: string;
  seance: { date: string; ouverte: boolean } | null;
  devise: string;
  filtres: { client: string | null; compte: string | null; segment: string | null };
  indicateurs: { especes: number; titres: number; globale: number; comptesTitres: number; comptesEspeces: number };
  repartition: { code: string; libelle: string; valeur: number; pourcentage: number }[];
  soldesDebiteurs: { idCompteTitre: number; compte: string; titulaire: string | null; solde: number }[];
  alertes: AlerteTableau[];
}

export interface EvolutionTableau {
  debut: string;
  fin: string;
  devise: string;
  portefeuille: { date: string; especes: number; titres: number; globale: number }[];
  frais: { mois: string; courtage: number; operations: number }[];
}

export interface CibleTableau {
  type: 'CLIENT' | 'COMPTE';
  id: number;
  libelle: string;
}

export interface TitreCote {
  id: number;
  code: string;
  libelle: string;
  typeTitre: string;
  seances: number;
  dernierCours: number;
}

const parametres = (f: FiltreTableau) => ({ ...f }) as Record<string, string | number | undefined>;

export const lireTableauDeBord = (f: FiltreTableau) => appel<TableauDeBord>(avecParametres('/tableau-de-bord', parametres(f)));

export const lireEvolution = (f: FiltreTableau & { debut?: string; fin?: string }) =>
  appel<EvolutionTableau>(avecParametres('/tableau-de-bord/evolution', parametres(f)));

export const chercherCiblesTableau = (recherche: string) =>
  appel<CibleTableau[]>(avecParametres('/tableau-de-bord/cibles', { recherche }));

export const devisesTableau = () => appel<string[]>('/tableau-de-bord/devises');

export const titresCotes = () => appel<TitreCote[]>('/tableau-de-bord/titres');

export const coursTitre = (idTitre: number, debut: string, fin: string) =>
  appel<{ date: string; cours: number }[]>(avecParametres('/tableau-de-bord/cours', { idTitre, debut, fin }));

export const exporterTableauDeBord = (f: FiltreTableau, format: 'pdf' | 'xlsx') =>
  telecharger(avecParametres('/tableau-de-bord/export', { ...parametres(f), format }));
