import { appel, avecParametres } from './client';

export interface Societe {
  id: number;
  code: string;
  raisonSociale: string;
  sigle: string | null;
  codeBanque: string | null;
  formeJuridique: string | null;
  secteurActivite: string | null;
  representant: string | null;
  fonctionRepresentant: string | null;
  adresse: string | null;
  telephones: string | null;
  email: string | null;
  siteWeb: string | null;
  idPays: number | null;
  numeroAgrement: string | null;
  dateAgrement: string | null;
  actif: boolean;
  pays: string | null;
  secteur: string | null;
  roles: string[];
  apporteurs: number;
}

export type SaisieSociete = Omit<Societe, 'id' | 'actif' | 'pays' | 'secteur' | 'apporteurs'>;

interface ValeurListe {
  code: string;
  libelle: string;
  actif: boolean;
}

export interface OptionsSocietes {
  roles: (ValeurListe & { societes: number })[];
  secteurs: ValeurListe[];
  formesJuridiques: ValeurListe[];
  pays: { id: number; libelle: string }[];
}

export interface Apporteur {
  id: number;
  nom: string;
  prenom: string | null;
  idSociete: number | null;
  idGroupeClient: number | null;
  adresse: string | null;
  telephones: string | null;
  email: string | null;
  actif: boolean;
  societe: string | null;
  groupe: string | null;
  comptes: number;
}

export type SaisieApporteur = Omit<Apporteur, 'id' | 'actif' | 'societe' | 'groupe' | 'comptes'>;

export interface OptionsApporteurs {
  societes: { id: number; code: string; libelle: string; actif: boolean }[];
  groupes: { id: number; code: string; libelle: string }[];
}

export const listerSocietes = (f: { role?: string; recherche?: string }) => appel<Societe[]>(avecParametres('/societes', f));
export const optionsSocietes = () => appel<OptionsSocietes>('/societes/options');
export const creerSociete = (s: SaisieSociete) => appel<Societe>('/societes', { corps: s });
export const modifierSociete = (id: number, s: SaisieSociete & { actif: boolean }) =>
  appel<Societe>(`/societes/${id}`, { methode: 'PUT', corps: s });

export const listerApporteurs = () => appel<Apporteur[]>('/apporteurs');
export const optionsApporteurs = () => appel<OptionsApporteurs>('/apporteurs/options');
export const creerApporteur = (s: SaisieApporteur) => appel<Apporteur>('/apporteurs', { corps: s });
export const modifierApporteur = (id: number, s: SaisieApporteur & { actif: boolean }) =>
  appel<Apporteur>(`/apporteurs/${id}`, { methode: 'PUT', corps: s });
