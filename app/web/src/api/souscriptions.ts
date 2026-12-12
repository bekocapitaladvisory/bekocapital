import type { FraisLu, OngletCircuit, PieceLue, Resultat, ValidationLue } from './circuit';
import { appel, avecParametres, type Page } from './client';
import type { EtapeValidation } from './echeances';
import type { BilanFichier, FichierEnvoye, FormatFichier, LotFichier } from './imports';
import type { SituationCompte } from './mouvementsEspeces';

export const ONGLETS_SOUSCRIPTION = ['OUVERTE', 'CLOTUREE', 'ANNULEE'] as const;
export type OngletSouscription = (typeof ONGLETS_SOUSCRIPTION)[number];
export const ONGLETS_ADJUDICATION = ['OUVERTE', 'SOUMISE', 'RESULTATS', 'SERVIE', 'ANNULEE'] as const;
export type OngletAdjudication = (typeof ONGLETS_ADJUDICATION)[number];

export interface TitreSouscriptible {
  id: number; code: string; libelle: string; typeTitre: 'ACT' | 'OBL' | 'BON'; valeurNominale: number | null; coursSouscription: number | null;
  echeance: string | null; tauxBon: number | null; tauxNet: number | null; ouverte: string | null;
}

export interface Souscription {
  id: number; numero: string; statut: string; dateOperation: string; dateValeur: string | null; prixUnitaire: number | null;
  libelle: string | null; creePar: string; idTitre: number; titre: string; titreLibelle: string; typeTitre: string;
  valeurNominale: number | null; lignes: number; enCours: number; quantite: number; net: number; repris: boolean;
}

export interface LigneSouscription {
  id: number; numero: string | null; statut: OngletCircuit; idSouscription: number; souscription: string; dateOperation: string | null;
  dateValeur: string | null; quantite: number; prix: number | null; brut: number | null; tauxDecote: number | null; decote: number | null;
  tauxSurcote: number | null; surcote: number | null; tauxPrecompte: number | null; precompte: number | null; interets: number;
  tauxDecoteMarche: number | null; decoteMarche: number | null; netMarche: number | null; tauxMarge: number | null; marge: number | null;
  frais: number | null; net: number | null; sansFluxFinancier: boolean; saisiPar: string; repris: boolean; valideLe: string | null;
  idCompteTitre: number; compte: string; client: string | null; idTitre: number; titre: string; titreLibelle: string; typeTitre: string;
  idOperation: number | null; operation: string | null; motifAnnulation: string | null; niveaux: number; niveauxValides: number;
  roleAttendu: string | null;
}

export interface FicheSouscription {
  souscription: Souscription;
  lignes: LigneSouscription[];
  actions: { saisir: boolean; cloturer: boolean; annuler: boolean; allouer: boolean };
}

export interface FicheLigneSouscription {
  ligne: LigneSouscription;
  frais: FraisLu[];
  etapes: EtapeValidation[];
  validation: ValidationLue;
  piece: PieceLue | null;
  actions: { corriger: boolean; annuler: boolean; avis: boolean };
}

export interface SaisieLigneSouscription {
  idCompteTitre: number; quantite: number; prix: number | null; tauxDecote: number | null; tauxSurcote: number | null;
  tauxPrecompte: number | null; tauxDecoteMarche: number | null; interetsCourus: number | null; sansFluxFinancier: boolean;
}

export interface CalculSouscription {
  prix: number; brut: number; tauxDecote: number; decote: number; tauxSurcote: number; surcote: number; tauxPrecompte: number; jours: number;
  precompte: number; interets: number; montantSouscription: number;
  frais: { lignes: FraisLu[]; commission: number; commissionMarche: number; tva: number; total: number };
  net: number; tauxDecoteMarche: number; decoteMarche: number; netMarche: number; marge: number; tauxMarge: number; dateValeur: string;
  provision: number; provisionSuffisante: boolean;
}

export interface Adjudication {
  id: number; statut: OngletAdjudication; dateAdjudication: string; montantAnnonce: number | null; idTitre: number; titre: string;
  titreLibelle: string; typeTitre: string; creePar: string; soumissions: number; montantSoumis: number;
}

export interface Soumission {
  id: number; idCompteTitre: number; compte: string; client: string | null; montantSoumis: number; prixSoumis: number | null;
  quantiteServie: number | null; prixServi: number | null; idLigne: number | null; ligne: string | null; statutLigne: string | null; saisiPar: string;
}

export interface FicheAdjudication {
  adjudication: Adjudication;
  soumissions: Soumission[];
  actions: { soumettre: boolean; transmettre: boolean; resultats: boolean; servir: boolean; annuler: boolean };
}

export interface AvisSouscription {
  ligne: LigneSouscription;
  compte: { intitule: string | null; agence: string | null } | null;
  frais: FraisLu[];
  piece: PieceLue | null;
}

const motif = (m: string) => ({ methode: 'POST' as const, corps: { motif: m } });

export const compteursSouscriptions = () =>
  appel<{ souscriptions: Record<OngletSouscription, number>; lignes: Record<OngletCircuit, number> }>('/souscriptions/compteurs');
export const listerSouscriptions = (onglet: OngletSouscription, recherche?: string, pageNum = 1) =>
  appel<Page<Souscription>>(avecParametres('/souscriptions', { page: pageNum, onglet, recherche }));
export const titresSouscriptibles = (recherche?: string) => appel<TitreSouscriptible[]>(avecParametres('/souscriptions/titres', { recherche }));
export const comptesSouscription = (recherche?: string) => appel<SituationCompte[]>(avecParametres('/souscriptions/comptes', { recherche }));
export const ouvrirSouscription = (corps: { idTitre: number; prixUnitaire: number; dateValeur: string; libelle: string | null }) =>
  appel<{ id: number; numero: string }>('/souscriptions', { methode: 'POST', corps });
export const ficheSouscription = (id: number) => appel<FicheSouscription>(`/souscriptions/${id}`);
export const cloturerSouscription = (id: number) => appel<Resultat>(`/souscriptions/${id}/cloturer`, { methode: 'POST' });
export const annulerSouscription = (id: number, m: string) => appel<Resultat>(`/souscriptions/${id}/annuler`, motif(m));
export const allouerSouscription = (id: number, quantiteOfferte: number) =>
  appel<{ demande: number; offerte: number; taux: number; servies: number; annulees: number }>(
    `/souscriptions/${id}/allouer`, { methode: 'POST', corps: { quantiteOfferte } });
export const estimerSouscription = (id: number, corps: SaisieLigneSouscription) =>
  appel<CalculSouscription>(`/souscriptions/${id}/estimation`, { methode: 'POST', corps });
export const saisirLigneSouscription = (id: number, corps: SaisieLigneSouscription) =>
  appel<{ id: number; numero: string; net: number }>(`/souscriptions/${id}/lignes`, { methode: 'POST', corps });

export const listerLignesSouscription = (onglet: OngletCircuit, recherche?: string, pageNum = 1) =>
  appel<Page<LigneSouscription>>(avecParametres('/souscriptions/lignes', { page: pageNum, onglet, recherche }));
export const ficheLigneSouscription = (id: number) => appel<FicheLigneSouscription>(`/souscriptions/lignes/${id}`);
export const avisSouscription = (id: number) => appel<AvisSouscription>(`/souscriptions/lignes/${id}/avis`);
export const corrigerLigneSouscription = (id: number, corps: SaisieLigneSouscription) =>
  appel(`/souscriptions/lignes/${id}`, { methode: 'PUT', corps });
export const validerLigneSouscription = (id: number) => appel<Resultat>(`/souscriptions/lignes/${id}/valider`, { methode: 'POST' });
export const rejeterLigneSouscription = (id: number, m: string) => appel<Resultat>(`/souscriptions/lignes/${id}/rejeter`, motif(m));
export const annulerLigneSouscription = (id: number, m: string) => appel<Resultat>(`/souscriptions/lignes/${id}/annuler`, motif(m));

export const formatImportSouscriptions = () => appel<FormatFichier>('/souscriptions/imports/format');
export const lotsSouscriptions = (pageNum = 1) => appel<Page<LotFichier>>(avecParametres('/souscriptions/imports', { page: pageNum }));
export const importerSouscriptions = (f: FichierEnvoye) => appel<BilanFichier>('/souscriptions/imports', { methode: 'POST', corps: f });

export const compteursAdjudications = () => appel<Record<OngletAdjudication, number>>('/souscriptions/adjudications/compteurs');
export const listerAdjudications = (onglet: OngletAdjudication, recherche?: string, pageNum = 1) =>
  appel<Page<Adjudication>>(avecParametres('/souscriptions/adjudications', { page: pageNum, onglet, recherche }));
export const formatResultatsAdjudication = () => appel<FormatFichier>('/souscriptions/adjudications/format');
export const creerAdjudication = (corps: { idTitre: number; dateAdjudication: string; montantAnnonce: number | null }) =>
  appel<{ id: number }>('/souscriptions/adjudications', { methode: 'POST', corps });
export const ficheAdjudication = (id: number) => appel<FicheAdjudication>(`/souscriptions/adjudications/${id}`);
export const fichierSoumissions = (id: number) =>
  appel<{ nomFichier: string; contenu: string }>(`/souscriptions/adjudications/${id}/fichier`);
export const soumettreAdjudication = (id: number, corps: { idCompteTitre: number; montantSoumis: number; prixSoumis: number | null }) =>
  appel(`/souscriptions/adjudications/${id}/soumissions`, { methode: 'POST', corps });
export const retirerSoumission = (id: number, idSoumission: number) =>
  appel(`/souscriptions/adjudications/${id}/soumissions/${idSoumission}`, { methode: 'DELETE' });
export const transmettreAdjudication = (id: number) => appel(`/souscriptions/adjudications/${id}/transmettre`, { methode: 'POST' });
export const saisirResultatSoumission = (id: number, idSoumission: number, corps: { quantiteServie: number; prixServi: number | null }) =>
  appel(`/souscriptions/adjudications/${id}/soumissions/${idSoumission}/resultat`, { methode: 'PUT', corps });
export const importerResultatsAdjudication = (id: number, f: FichierEnvoye) =>
  appel<BilanFichier>(`/souscriptions/adjudications/${id}/resultats`, { methode: 'POST', corps: f });
export const servirAdjudication = (id: number, dateValeur: string) =>
  appel(`/souscriptions/adjudications/${id}/servir`, { methode: 'POST', corps: { dateValeur } });
export const annulerAdjudication = (id: number, m: string) => appel(`/souscriptions/adjudications/${id}/annuler`, motif(m));
