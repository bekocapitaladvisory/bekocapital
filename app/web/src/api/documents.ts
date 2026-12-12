import { appel, avecParametres, ErreurApi } from './client';

export type EntiteDocument = 'TIERS' | 'CLIENT' | 'COMPTE_TITRE' | 'DEMANDE_OUVERTURE' | 'OPERATION' | 'VIREMENT_INTERNE' | 'SUCCESSION';

export interface DocumentJoint {
  id: number;
  typeEntite: EntiteDocument;
  idEntite: number;
  idTypeDocument: number | null;
  typeDocument: string | null;
  nom: string | null;
  typeMime: string | null;
  taille: number | null;
  dateDocument: string | null;
  dateFinValidite: string | null;
  reference: string | null;
  dateReception: string | null;
  observations: string | null;
  deposePar: string | null;
  deposeLe: string;
  retireLe: string | null;
  retirePar: string | null;
  motifRetrait: string | null;
  expire: boolean;
  atlantis: boolean;
  loginDeposePar: string | null;
  /** Version corrigée : le document qu'elle remplace. */
  idPrecedent: number | null;
  /** Dossier client : compte ou demande d'ouverture qui porte la pièce. */
  rattachement?: string | null;
}

export interface TypeDocument {
  id: number;
  code: string;
  libelle: string;
  typePersonne: 'PP' | 'PM' | null;
  procuration: boolean;
}

export interface TypesDocument {
  types: TypeDocument[];
  extensions: string[];
  tailleMax: number;
}

export interface PieceExigee {
  idTypeDocument: number;
  libelle: string;
  etat: 'PRESENTE' | 'EXPIREE' | 'MANQUANTE';
  finValidite: string | null;
  idDocument: number | null;
}

export interface DossierClient {
  idTiers: number;
  manquants: string[];
  pieces: PieceExigee[];
  /** Null sans le droit de consulter les pièces. */
  documents: DocumentJoint[] | null;
  comptesBancaires: { id: number; compte: string; banque: string | null; agence: string | null; numero: string; iban: string | null; actif: boolean }[];
}

export interface ExigenceDocument {
  id: number;
  idTypeDocument: number;
  typeDocument: string;
  typeActif: boolean;
  typePersonne: 'PP' | 'PM' | null;
  typeCompte: string | null;
  obligatoire: boolean;
}

export interface MetaDocument {
  typeEntite: EntiteDocument;
  idEntite: number;
  idTypeDocument?: number;
  dateDocument?: string;
  dateFinValidite?: string;
  referencePiece?: string;
  observations?: string;
}

export const documents = (typeEntite: EntiteDocument, idEntite: number) =>
  appel<DocumentJoint[]>(avecParametres('/documents', { typeEntite, idEntite }));

export const typesDocument = () => appel<TypesDocument>('/documents/types');

const erreurDe = async (reponse: Response) => {
  const contenu = await reponse.json().catch(() => ({}));
  return new ErreurApi(reponse.status, contenu.code ?? 'ERREUR', contenu.message ?? 'Erreur inattendue.', contenu.details, contenu);
};

/** Le fichier part tel quel ; ses métadonnées passent dans l'adresse. */
export async function deposerDocument(meta: MetaDocument, fichier: File): Promise<{ id: number; nom: string }> {
  const parametres: Record<string, string | number | undefined> = { ...meta, nomFichier: fichier.name };
  const reponse = await fetch(`/api${avecParametres('/documents', parametres)}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: fichier,
  });
  if (!reponse.ok) throw await erreurDe(reponse);
  return reponse.json();
}

export const urlApercu = (id: number) => `/api/documents/${id}/fichier?apercu=1`;

export async function telechargerDocument(id: number, nom: string | null): Promise<void> {
  const reponse = await fetch(`/api/documents/${id}/fichier`, { credentials: 'same-origin' });
  if (!reponse.ok) throw await erreurDe(reponse);
  const encode = /filename\*=UTF-8''([^;]+)/.exec(reponse.headers.get('Content-Disposition') ?? '')?.[1];
  const url = URL.createObjectURL(await reponse.blob());
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = encode ? decodeURIComponent(encode) : nom ?? `document-${id}`;
  lien.click();
  URL.revokeObjectURL(url);
}

export interface Correction {
  idTypeDocument?: number;
  dateDocument?: string;
  dateFinValidite?: string;
  referencePiece?: string;
  observations?: string;
  motif: string;
}

/** Nouvelle version d'une pièce ; sans fichier, elle reprend celui déposé. La précédente est retirée. */
export async function corrigerDocument(id: number, c: Correction, fichier: File | null): Promise<{ id: number }> {
  const parametres: Record<string, string | number | undefined> = { ...c, nomFichier: fichier?.name };
  const reponse = await fetch(`/api${avecParametres(`/documents/${id}/remplacement`, parametres)}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: fichier ? { 'Content-Type': 'application/octet-stream' } : undefined,
    body: fichier ?? undefined,
  });
  if (!reponse.ok) throw await erreurDe(reponse);
  return reponse.json();
}

export const retirerDocument = (id: number, motif: string) => appel<{ id: number }>(`/documents/${id}/retrait`, { corps: { motif } });

export const dossierClient = (idClient: number) => appel<DossierClient>(`/clients/${idClient}/dossier`);

export interface ExigencesDocument {
  exigences: ExigenceDocument[];
  types: TypeDocument[];
  typesCompte: { code: string; libelle: string }[];
}

export const exigencesDocument = () => appel<ExigencesDocument>('/documents/exigences');
export const ajouterExigenceDocument = (s: { idTypeDocument: number; typePersonne: 'PP' | 'PM' | null; typeCompte: string | null }) =>
  appel<{ id: number }>('/documents/exigences', { corps: s });
export const changerExigenceDocument = (id: number, obligatoire: boolean) =>
  appel<{ id: number }>(`/documents/exigences/${id}`, { methode: 'PUT', corps: { obligatoire } });
