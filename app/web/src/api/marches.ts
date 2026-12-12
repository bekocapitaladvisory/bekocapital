import { appel } from './client';

export interface Marche {
  id: number;
  code: string;
  libelle: string;
  zone: string | null;
  codeDevise: string;
  idCalendrier: number | null;
  calendrier: string | null;
  actif: boolean;
  titres: number;
  titresActifs: number;
}

export interface SaisieMarche {
  code: string;
  libelle: string;
  zone: string | null;
  codeDevise: string;
  idCalendrier: number | null;
}

export interface OptionsMarche {
  devises: { code: string; libelle: string }[];
  calendriers: { id: number; code: string; libelle: string }[];
}

/** Lecture du référentiel : l'administration, et quiconque consulte les instruments qui y sont rattachés. */
export const DROITS_MARCHES = ['ADMIN.REFERENTIELS.CONSULTER', 'REFERENTIEL.TITRES.CONSULTER'];

export const listerMarches = () => appel<Marche[]>('/marches');
export const optionsMarche = () => appel<OptionsMarche>('/marches/options');
export const creerMarche = (s: SaisieMarche) => appel<{ id: number }>('/marches', { corps: s });
export const modifierMarche = (id: number, s: SaisieMarche & { actif: boolean }) =>
  appel(`/marches/${id}`, { methode: 'PUT', corps: s });
