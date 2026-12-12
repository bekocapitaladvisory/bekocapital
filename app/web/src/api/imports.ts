import { appel, avecParametres, type Page } from './client';

/** Format d'un fichier d'échange (référentiel echange.format_fichier) : colonnes dans l'ordre du fichier. */
export interface FormatFichier {
  code: string;
  version: string | null;
  separateur: string;
  entete: boolean;
  colonnes: { cle: string; nom: string; obligatoire: boolean }[];
}

export interface LotFichier {
  id: number; reference: string; nomFichier: string | null; statut: string; acceptees: number; rejetees: number; le: string; par: string | null;
  details: { ligne: number; statut: string; motif: string | null }[];
}

export interface BilanFichier {
  idLot: number; reference: string; statut: string; lignes: number; acceptees: number; rejetees: number; doublons: number;
  rejets: { ligne: number; statut: string; motif: string }[];
}

export interface FichierEnvoye { nomFichier: string; contenu: string }

// Cours (FLX-007, EXF-212)
export const formatImportCours = () => appel<FormatFichier>('/imports/cours/format');
export const lotsCours = (pageNum = 1) => appel<Page<LotFichier>>(avecParametres('/imports/cours', { page: pageNum }));
export const importerCours = (f: FichierEnvoye) =>
  appel<BilanFichier & { anormaux: { titre: string; variation: number }[] }>('/imports/cours', { methode: 'POST', corps: f });

// Mouvements d'espèces (FLX-017, EXF-144)
export const formatImportEspeces = () => appel<FormatFichier>('/imports/especes/format');
export const lotsEspeces = (pageNum = 1) => appel<Page<LotFichier>>(avecParametres('/imports/especes', { page: pageNum }));
export const importerEspeces = (f: FichierEnvoye) => appel<BilanFichier>('/imports/especes', { methode: 'POST', corps: f });

// Relevé du dépositaire (FLX-010, EXF-222)
export interface Releve {
  id: number; reference: string; statut: 'RECU' | 'RAPPROCHE' | 'ANNULE'; dateReleve: string; libelle: string | null; depositaire: string;
  lot: string | null; nomFichier: string | null; par: string; rapprocheLe: string | null; lignes: number; ecarts: number; nonIdentifies: number;
}

export interface LigneReleve {
  id: number; ligne: number; referenceCompte: string; titulaire: string | null; codeIsin: string | null; symbole: string | null;
  libelleTitre: string | null; quantite: number | null; quantiteDisponible: number | null; quantiteInterne: number | null; ecart: number | null;
  statut: 'CONCORDANT' | 'ECART' | 'NON_IDENTIFIE'; compte: string | null; compteDepositaire: string | null; titre: string | null;
  idSuspens: number | null;
}

export interface FicheReleve {
  releve: Omit<Releve, 'lignes' | 'ecarts' | 'nonIdentifies' | 'nomFichier' | 'par'>;
  lignes: LigneReleve[];
  concordants: number; ecarts: number; nonIdentifies: number;
}

export interface SocieteExterne { id: number; code: string; raisonSociale: string; sigle: string | null }

export const formatReleve = () => appel<FormatFichier>('/rapprochements/format');
export const depositairesReleve = () => appel<SocieteExterne[]>('/rapprochements/depositaires');
export const listerReleves = (pageNum = 1) => appel<Page<Releve>>(avecParametres('/rapprochements', { page: pageNum }));
export const ficheReleve = (id: number) => appel<FicheReleve>(`/rapprochements/${id}`);
export const importerReleve = (corps: { fichier: FichierEnvoye; idSociete: number; dateReleve: string; libelle: string | null }) =>
  appel<BilanFichier & { idReleve: number; referenceReleve: string; concordants: number; ecarts: number; nonIdentifies: number }>(
    '/rapprochements', { methode: 'POST', corps });
export const rapprocherReleve = (id: number) =>
  appel<{ id: number; reference: string; suspens: number; concordants: number; ecarts: number; nonIdentifies: number }>(
    `/rapprochements/${id}/rapprocher`, { methode: 'POST', corps: {} });
