import { appel, avecParametres, type Page } from './client';
import type { EtapeValidation } from './echeances';

export const TYPES_EVENEMENT = ['DIVIDENDE', 'REMBOURSEMENT_BON', 'ATTRIBUTION_GRATUITE', 'FRACTIONNEMENT'] as const;
export type TypeEvenement = (typeof TYPES_EVENEMENT)[number];

export const ONGLETS_EVENEMENT = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletEvenement = (typeof ONGLETS_EVENEMENT)[number];

export interface TitreCandidat {
  id: number;
  code: string;
  libelle: string;
  typeTitre: string;
  valeurNominale: number | null;
  dateFin: string | null;
  porteurs: number;
  quantite: number;
  aVenir: boolean;
}

export const candidatsEvenement = (type: TypeEvenement) => appel<{
  seance: string;
  titres: TitreCandidat[];
  banques: { id: number; libelle: string; sigle: string | null; compteGeneral: string | null }[];
}>(avecParametres('/evenements/candidats', { type }));

export const compteursEvenements = () => appel<Record<TypeEvenement, Record<OngletEvenement, number>>>('/evenements/compteurs');

export const listerEvenements = (type: TypeEvenement, onglet: OngletEvenement, recherche?: string, pageNum = 1) =>
  appel<Page<Record<string, unknown>>>(avecParametres('/evenements', { page: pageNum, type, onglet, recherche }));

export interface FicheEvenement {
  evenement: {
    id: number; numero: string; type: TypeEvenement; statut: OngletEvenement; idTitre: number; titre: string; titreLibelle: string;
    typeTitre: string; dateOperation: string; dateReference: string | null; dateValeur: string | null; libelle: string | null;
    exercice: string | null; dividendeUnitaire: number | null; valeurNominale: number | null; quantiteBase: number | null;
    quantiteAttribuee: number | null; coefficient: number | null; prixRompu: number | null; paiementRompus: boolean | null;
    montantAttendu: number | null; montantRecu: number | null; motifAnnulation: string | null; idBanque: number | null;
    banque: string | null; porteurs: number; saisiPar: string; idOperation: number | null; repris: boolean;
  };
  lignes: {
    id: number; idCompteTitre: number; compte: string | null; client: string | null; quantiteAvant: number;
    quantiteAttribuee: number | null; quantiteAmortie: number | null; quantiteApres: number | null; rompu: number | null;
    montantRompu: number | null; brut: number; retenue: number; net: number; cmpAvant: number | null; cmpApres: number | null;
    statut: string; operation: string | null;
  }[];
  totaux: { quantiteAvant: number; quantiteAttribuee: number; quantiteApres: number; rompu: number; brut: number; retenue: number; net: number };
  ecart: number;
  etapes: EtapeValidation[];
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
}

export const ficheEvenement = (id: number) => appel<FicheEvenement>(`/evenements/${id}`);

export interface ParametresEvenement {
  dateReference: string | null;
  dateValeur: string;
  libelle: string | null;
  exercice: string | null;
  dividendeUnitaire: number | null;
  quantiteAttribuee: number | null;
  quantiteBase: number | null;
  prixRompu: number | null;
  paiementRompus: boolean;
  coefficient: number | null;
  montantRecu: number | null;
  idBanque: number | null;
}

export const preparerEvenement = (corps: ParametresEvenement & { type: TypeEvenement; idTitre: number }) =>
  appel<{ id: number; numero: string; porteurs: number }>('/evenements', { methode: 'POST', corps });

export const corrigerEvenement = (id: number, corps: ParametresEvenement) => appel(`/evenements/${id}`, { methode: 'PUT', corps });

export const validerEvenement = (id: number) => appel(`/evenements/${id}/valider`, { methode: 'POST' });

export const rejeterEvenement = (id: number, motif: string) =>
  appel(`/evenements/${id}/rejeter`, { methode: 'POST', corps: { motif } });

export const annulerEvenement = (id: number, motif: string) =>
  appel(`/evenements/${id}/annuler`, { methode: 'POST', corps: { motif } });
