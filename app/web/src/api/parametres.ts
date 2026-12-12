import { appel, avecParametres } from './client';

export interface DomaineListe {
  code: string;
  libelle: string;
  theme: string;
  /** Codes interprétés par l'application : renommer et réordonner seulement. */
  verrouille: boolean;
  valeurs: number;
  actives: number;
}

export interface SaisieValeur {
  libelle: string;
  ordre: number | null;
  typePersonne: 'PP' | 'PM' | null;
  valeurNumerique: number | null;
  codeRegulateur: string | null;
  dateDebut: string | null;
  dateFin: string | null;
}

export interface ValeurListe extends SaisieValeur {
  id: number;
  code: string;
  actif: boolean;
  atlantis: boolean;
}

export interface Calendrier {
  id: number;
  code: string;
  libelle: string;
  idPays: number | null;
  pays: string | null;
  marches: string | null;
  jours: number;
  prochain: string | null;
}

export interface JourFerie {
  id: number;
  date: string;
  libelle: string | null;
  atlantis: boolean;
}

export interface CoursChange {
  devise: string;
  libelle: string;
  symbole: string | null;
  taux: number | null;
  source: string | null;
  saisiPar: string | null;
  tauxPrecedent: number | null;
  datePrecedente: string | null;
}

export interface TableauChange {
  seance: { id: number; dateSeance: string; statut: string } | null;
  deviseSysteme: string;
  cours: CoursChange[];
}

export interface ChampReference {
  cle: string;
  libelle: string;
  type: 'texte' | 'entier' | 'booleen' | 'personne' | 'choix' | 'pays' | 'localite';
  max?: number;
  min?: number;
  requis?: boolean;
  fige?: boolean;
  lecture?: boolean;
  unique?: boolean;
  majuscules?: boolean;
  motif?: string;
  choix?: { valeur: string; libelle: string }[];
  aide?: string;
}

export interface TableReference {
  code: string;
  libelle: string;
  groupe: string;
  description: string;
  champs: ChampReference[];
  avecActif: boolean;
  libelleUsages: string | null;
}

export interface CatalogueReferences {
  tables: TableReference[];
  options: { pays: { id: number; libelle: string }[]; localites: { id: number; libelle: string }[] };
}

export type LigneReference = { id: number; usages: number | null; atlantis: boolean } & Record<string, unknown>;

export const catalogueReferences = () => appel<CatalogueReferences>('/tables-reference');
export const listerReferences = (table: string) => appel<LigneReference[]>(`/tables-reference/${table}`);
export const creerReference = (table: string, s: Record<string, unknown>) => appel<{ id: number }>(`/tables-reference/${table}`, { corps: s });
export const modifierReference = (table: string, id: number, s: Record<string, unknown>) =>
  appel(`/tables-reference/${table}/${id}`, { methode: 'PUT', corps: s });

export const listerDomaines = () => appel<DomaineListe[]>('/listes');
export const listerValeurs = (domaine: string) => appel<ValeurListe[]>(`/listes/${encodeURIComponent(domaine)}`);
export const creerValeur = (domaine: string, s: SaisieValeur & { code: string }) =>
  appel<{ id: number }>(`/listes/${encodeURIComponent(domaine)}`, { corps: s });
export const modifierValeur = (id: number, s: SaisieValeur & { actif: boolean }) =>
  appel(`/listes/valeurs/${id}`, { methode: 'PUT', corps: s });

export const listerCalendriers = () => appel<{ calendriers: Calendrier[]; dateFigee: string | null }>('/calendriers');
export const creerCalendrier = (s: { code: string; libelle: string; idPays: number | null }) => appel<{ id: number }>('/calendriers', { corps: s });
export const modifierCalendrier = (id: number, s: { libelle: string; idPays: number | null }) =>
  appel(`/calendriers/${id}`, { methode: 'PUT', corps: s });
export const listerJoursFeries = (id: number, annee: number) =>
  appel<{ jours: JourFerie[]; annees: number[] }>(avecParametres(`/calendriers/${id}/jours`, { annee }));
export const ajouterJourFerie = (id: number, date: string, libelle: string) =>
  appel<{ id: number }>(`/calendriers/${id}/jours`, { corps: { date, libelle } });
export const retirerJourFerie = (id: number) => appel(`/jours-feries/${id}`, { methode: 'DELETE' });

export const listerCoursChange = (seance?: number) => appel<TableauChange>(avecParametres('/cours-change', { seance }));
export const saisirCoursChange = (idSeance: number, lignes: { devise: string; taux: number; source: string | null }[]) =>
  appel<{ modifies: number }>(`/seances/${idSeance}/cours-change`, { methode: 'PUT', corps: { lignes } });
