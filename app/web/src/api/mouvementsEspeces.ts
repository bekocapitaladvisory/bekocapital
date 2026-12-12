import { appel, avecParametres, type Page } from './client';

/** Apports, retraits, autres mouvements (frais et revenus) ; ANC et AND sont les extournes d'un crédit et d'un débit. */
export type CategorieMouvement = 'APL' | 'RTL' | 'AUTRES';
export type StatutMouvement = 'EN_ATTENTE' | 'REJETEE' | 'VALIDEE' | 'ANNULEE';
export type OngletMouvements = 'EN_ATTENTE' | 'REJETEE' | 'VALIDEE' | 'EXTOURNE' | 'ANNULEE';

export interface TypeSaisi {
  code: string;
  libelle: string;
  famille: string;
  sens: 'DEBIT' | 'CREDIT';
  genereEcriture: boolean;
  /** Schéma comptable en vigueur : sans lui, un type qui produit une écriture n'est pas saisissable. */
  schema: boolean;
}

export interface OperationEspeces {
  id: number;
  numero: string;
  type: string;
  famille: string;
  typeOrigineLibelle: string | null;
  extourne: boolean;
  idExtourneDe: number | null;
  extourneDe: string | null;
  idExtournePar: number | null;
  extournePar: string | null;
  extourneStatut: StatutMouvement | null;
  typeLibelle: string;
  statut: StatutMouvement;
  dateOperation: string;
  dateValeur: string;
  compte: string;
  client: string | null;
  libelle: string | null;
  numeroPiece: string | null;
  montant: number;
  sens: 'DEBIT' | 'CREDIT';
  modeReglement: string | null;
  modeReglementLibelle: string | null;
  banque: string | null;
  origineFonds: string | null;
  origineFondsLibelle: string | null;
  force: boolean;
  saisiPar: string;
  repris: boolean;
  niveaux: number;
  niveauxValides: number;
  roleAttendu: string | null;
}

export interface SituationCompte {
  idCompteTitre: number;
  numero: string;
  intitule: string;
  client: string | null;
  solde: number;
  bloque: number;
  disponible: number;
  decouvertAutorise: boolean;
  montantDecouvert: number;
  provision: number;
}

export interface OptionsSaisie {
  types: TypeSaisi[];
  modesReglement: { code: string; libelle: string }[];
  originesFonds: { code: string; libelle: string }[];
  /** Banques de la liste des sociétés, avec le compte de trésorerie que la comptabilité leur a relié (Q-41). */
  banques: { id: number; libelle: string; sigle: string | null; compteGeneral: string | null; libelleCompte: string | null }[];
  seuilOrigineFonds: number | null;
  seance: { id: number; dateSeance: string } | null;
}

export interface SaisieMouvement {
  type: string;
  idCompteTitre: number;
  montant: number;
  modeReglement: string;
  numeroCheque: string | null;
  idBanque: number | null;
  origineFonds: string | null;
  numeroPiece: string | null;
  libelle: string;
  dateValeur: string;
}

export interface FicheMouvement {
  mouvement: OperationEspeces;
  reglement: { modeReglement: string | null; numeroCheque: string | null; idBanque: number | null; origineFonds: string | null };
  forcage: { motif: string } | null;
  compte: SituationCompte;
  etapes: { niveau: number; role: string | null; roleLibelle: string | null; statut: string; motif: string | null; le: string | null; login: string | null; nom: string | null }[];
  piece: {
    numero: string;
    journal: string;
    dateEcriture: string;
    statut: string;
    lignes: { compte: string; compteLibelle: string; tiers: string | null; libelle: string | null; debit: number; credit: number }[];
  } | null;
  historique: { le: string; action: string; login: string | null; detail: Record<string, unknown> | null }[];
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
  /** Ordre de virement bancaire qui règle ce retrait (RGM-034) : le retrait se traite depuis l'ordre. */
  ordreVirement: { id: number; numero: string } | null;
}

type Resultat = { id: number; numero: string; statut: StatutMouvement };

export const listerMouvementsEspeces = (p: { onglet: OngletMouvements; categorie?: CategorieMouvement; recherche?: string; page?: number }) =>
  appel<Page<OperationEspeces>>(avecParametres('/mouvements-especes', p));

export const compteursMouvementsEspeces = () => appel<Record<OngletMouvements, number>>('/mouvements-especes/compteurs');

export const optionsMouvementsEspeces = () => appel<OptionsSaisie>('/mouvements-especes/options');

export const comptesMouvementsEspeces = (recherche: string) =>
  appel<SituationCompte[]>(avecParametres('/mouvements-especes/comptes', { recherche }));

export const ficheMouvementEspeces = (id: number) => appel<FicheMouvement>(`/mouvements-especes/${id}`);

export const saisirMouvementEspeces = (s: SaisieMouvement, forcage: string | null) =>
  appel<Resultat & { niveaux: number }>('/mouvements-especes', { corps: { ...s, forcage } });

/** Tout ou rien ; un refus désigne sa ligne (« Ligne 2 : … »). */
export const saisirLotMouvementsEspeces = (lignes: SaisieMouvement[], forcage: string | null) =>
  appel<{ mouvements: (Resultat & { niveaux: number; force: boolean })[] }>('/mouvements-especes/lot', { corps: { lignes, forcage } });

export const corrigerMouvementEspeces = (id: number, s: SaisieMouvement) =>
  appel<Resultat & { niveaux: number }>(`/mouvements-especes/${id}`, { methode: 'PUT', corps: s });

export const validerMouvementEspeces = (id: number) =>
  appel<Resultat & { niveau: number; piece: string | null }>(`/mouvements-especes/${id}/validation`, { corps: {} });

export const rejeterMouvementEspeces = (id: number, motif: string) =>
  appel<Resultat>(`/mouvements-especes/${id}/rejet`, { corps: { motif } });

export const annulerMouvementEspeces = (id: number, motif: string) =>
  appel<Resultat>(`/mouvements-especes/${id}/annulation`, { corps: { motif } });

export const forcerMouvementEspeces = (id: number, motif: string) =>
  appel<Resultat>(`/mouvements-especes/${id}/forcage`, { corps: { motif } });

export const extournerMouvementEspeces = (id: number, motif: string, forcage: string | null) =>
  appel<Resultat & { niveaux: number; extourne: string }>(`/mouvements-especes/${id}/extourne`, { corps: { motif, forcage } });
