import { appel, avecParametres, ErreurApi } from './client';

export interface ParametreEtat {
  nom: string;
  libelle: string;
  type: 'DATE' | 'NOMBRE' | 'TEXTE';
}

export interface EtatBibliotheque {
  id: number;
  code: string;
  nom: string;
  domaine: string | null;
  description: string | null;
  envoyable: boolean;
  reglementaire: boolean;
  actif: boolean;
  /** L'application sait produire cet état ; les autres arrivent avec leur domaine. */
  disponible: boolean;
  parametres: ParametreEtat[];
  editions: number;
  derniereEdition: string | null;
}

export interface Bibliotheque {
  domaines: { code: string; libelle: string }[];
  etats: EtatBibliotheque[];
}

export interface EditionArchivee {
  id: number;
  code: string;
  etat: string;
  dateArrete: string | null;
  parametres: Record<string, string | number>;
  empreinte: string;
  nomFichier: string;
  taille: number;
  generePar: string | null;
  genereLe: string;
  /** Rendu à l'édition : l'état ne lit que des données figées. */
  fige?: boolean;
}

export interface Reedition {
  edition: EditionArchivee;
  origine: number;
  identique: boolean;
  fige: boolean;
}

export const bibliotheque = () => appel<Bibliotheque>('/reporting/etats');

export const activerEtat = (code: string, actif: boolean) =>
  appel<void>(`/reporting/etats/${encodeURIComponent(code)}/actif`, { methode: 'PUT', corps: { actif } });

export const editerEtat = (code: string, parametres: Record<string, string>) =>
  appel<EditionArchivee>(`/reporting/etats/${encodeURIComponent(code)}/editions`, { corps: { parametres } });

export const editionsArchivees = (code?: string, critere?: { nom: 'Numero' | 'NumeroCompte'; valeur: string }) =>
  appel<EditionArchivee[]>(avecParametres('/reporting/editions', { code, critere: critere?.nom, valeur: critere?.valeur }));

export const reediter = (id: number) => appel<Reedition>(`/reporting/editions/${id}/reedition`, { corps: {} });

async function enBlob(reponse: Response) {
  if (!reponse.ok) {
    const contenu = await reponse.json().catch(() => ({}));
    throw new ErreurApi(reponse.status, contenu.code ?? 'ERREUR', contenu.message ?? 'Erreur inattendue.', contenu.details, contenu);
  }
  return URL.createObjectURL(await reponse.blob());
}

/** Aperçu sans archive (visionneuse) : adresse locale du PDF, à libérer avec URL.revokeObjectURL. */
export const apercuEtat = async (code: string, parametres: Record<string, string>) =>
  enBlob(await fetch(`/api/reporting/etats/${encodeURIComponent(code)}/apercu`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parametres }),
  }));

/** Fichier d'une édition archivée, vérifié par le serveur contre son empreinte. */
export const fichierEdition = async (id: number) =>
  enBlob(await fetch(`/api/reporting/editions/${id}/fichier?apercu=1`, { credentials: 'same-origin' }));

const poster = (chemin: string, corps: unknown) => fetch(`/api${chemin}`, {
  method: 'POST',
  credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(corps),
});

/** Export Excel ou CSV d'un état (EXF-262) : le fichier est téléchargé. */
export async function exporterEtat(code: string, parametres: Record<string, string>, format: 'xlsx' | 'csv') {
  const reponse = await poster(`/reporting/etats/${encodeURIComponent(code)}/export`, { parametres, format });
  const url = await enBlob(reponse);
  const nom = /filename\*=UTF-8''([^;]+)/.exec(reponse.headers.get('Content-Disposition') ?? '')?.[1];
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nom ? decodeURIComponent(nom) : `${code.toLowerCase()}.${format}`;
  lien.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type CibleMasse = { comptes: string[] } | { tous: true; gestion?: 'MANDAT' | 'LIBRE' | null };

export interface EditionEnMasse {
  editees: { compte: string; id: number }[];
  ecartes: { compte: string; code: string; message: string }[];
}

export const editerEnMasse = (code: string, parametres: Record<string, string>, cible: CibleMasse) =>
  appel<EditionEnMasse>(`/reporting/etats/${encodeURIComponent(code)}/masse`, { corps: { parametres, cible } });

/** Éditions archivées réunies en un PDF à imprimer. */
export const assemblerEditions = async (ids: number[]) => enBlob(await poster('/reporting/editions/assemblage', { ids }));

export const seanceAu = (date: string) =>
  appel<{ seance: { date: string; statut: string } | null }>(avecParametres('/reporting/seance-au', { date }));
