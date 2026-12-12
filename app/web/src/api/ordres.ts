import { appel, avecParametres, telecharger, type Page } from './client';
import type { EtapeValidation } from './echeances';
import type { SituationCompte } from './mouvementsEspeces';

export const ONGLETS_ORDRE_BOURSE = ['A_VALIDER', 'A_TRANSMETTRE', 'AU_MARCHE', 'TERMINES'] as const;
export type OngletOrdreBourse = (typeof ONGLETS_ORDRE_BOURSE)[number];

export const ONGLETS_TRANSACTION = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletTransaction = (typeof ONGLETS_TRANSACTION)[number];

export type Sens = 'ACHAT' | 'VENTE';

export interface Code { code: string; libelle: string }

export interface TitreNegociable {
  id: number; code: string; libelle: string; typeTitre: 'ACT' | 'OBL'; marche: string | null; dernierCours: number | null; dateCours: string | null;
}

export interface OptionsOrdres {
  typesOrdre: Code[];
  validites: Code[];
  canaux: Code[];
  modesTransmission: Code[];
  avecLimite: string[];
  titres: TitreNegociable[];
  seance: { id: number; dateSeance: string } | null;
}

export interface LigneFrais { nature: 'COURTAGE' | 'COURTAGE_BVMAC' | 'TVA'; libelle: string; base: number; taux: number | null; montant: number }

export interface Estimation {
  titre: { id: number; code: string; libelle: string; typeTitre: string; marche: string | null };
  coursReference: number | null; dateCours: string | null; cours: number;
  brut: number; couponCouru: number; interets: number;
  frais: { lignes: LigneFrais[]; commission: number; commissionMarche: number; tva: number; total: number };
  net: number; dateReglement: string; provision: number; titresDisponibles: number; suffisant: boolean;
}

export interface DemandeEstimation {
  idCompteTitre: number; idTitre: number; sens: Sens; typeOrdre: string; quantite: number; coursLimite: number | null;
}

export interface SaisieOrdreBourse extends DemandeEstimation {
  validite: string; dateValidite: string | null; canalReception: string; heureReception: string | null;
  reference: string | null; observation: string | null;
}

export interface Ordre {
  id: number; numero: string; reference: string | null; statut: string; sens: Sens; typeOrdre: string; typeOrdreLibelle: string | null;
  validite: string | null; dateValidite: string | null; quantite: number; quantiteExecutee: number; quantiteRestante: number;
  coursLimite: number | null; coursReference: number | null; montantEstime: number | null; dateReception: string | null;
  heureReception: string | null; canal: string | null; canalLibelle: string | null; modeTransmission: string | null;
  referenceMarche: string | null; transmisLe: string | null; observation: string | null; saisiPar: string; saisiLe: string;
  idCompteTitre: number; compte: string; client: string | null; idTitre: number; titre: string; titreLibelle: string; typeTitre: string;
  repris: boolean; executionsEnCours: number;
}

export interface FicheOrdre {
  ordre: Ordre;
  evenements: {
    id: number; type: string; libelle: string; avant: string | null; apres: string | null; detail: Record<string, unknown> | null;
    le: string; login: string | null; nom: string | null;
  }[];
  executions: {
    id: number; dateExecution: string; heure: string | null; quantite: number; cours: number; referenceMarche: string | null;
    contrepartie: string | null; idOperation: number | null; operation: string | null; statut: string | null;
    brut: number | null; interets: number | null; frais: number | null; net: number | null; dateValeur: string | null;
    lot: string | null; etapes: EtapeValidation[];
  }[];
  reservation: { montant: number; quantite: number };
  actions: { corriger: boolean; valider: boolean; transmettre: boolean; executer: boolean; annuler: boolean };
}

export const optionsOrdres = () => appel<OptionsOrdres>('/ordres/options');
export const comptesOrdres = (recherche?: string) => appel<SituationCompte[]>(avecParametres('/ordres/comptes', { recherche }));
export const estimerOrdre = (corps: DemandeEstimation) => appel<Estimation>('/ordres/estimation', { methode: 'POST', corps });
export const compteursOrdres = () => appel<Record<OngletOrdreBourse, number>>('/ordres/compteurs');
export const listerOrdres = (onglet: OngletOrdreBourse, recherche?: string, pageNum = 1, idCompte?: number) =>
  appel<Page<Ordre>>(avecParametres('/ordres', { page: pageNum, onglet, recherche, idCompte }));
export const ficheOrdre = (id: number) => appel<FicheOrdre>(`/ordres/${id}`);
export const saisirOrdre = (corps: SaisieOrdreBourse) =>
  appel<{ id: number; numero: string; statut: string; montantEstime: number }>('/ordres', { methode: 'POST', corps });
export const corrigerOrdre = (id: number, corps: SaisieOrdreBourse) => appel(`/ordres/${id}`, { methode: 'PUT', corps });
export const validerOrdre = (id: number) => appel(`/ordres/${id}/valider`, { methode: 'POST' });
export const rejeterOrdre = (id: number, motif: string) => appel(`/ordres/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const transmettreOrdre = (id: number, corps: { modeTransmission: string; referenceMarche: string | null }) =>
  appel(`/ordres/${id}/transmettre`, { methode: 'POST', corps });
export const annulerOrdre = (id: number, motif: string) => appel(`/ordres/${id}/annuler`, { methode: 'POST', corps: { motif } });

export interface SaisieExecution {
  dateExecution: string | null; heure: string | null; quantite: number; cours: number; referenceMarche: string; contrepartie: string | null;
}

export const saisirExecution = (idOrdre: number, corps: SaisieExecution) =>
  appel<{ idOperation: number; numero: string; statutOrdre: string; net: number }>(`/ordres/${idOrdre}/executions`, { methode: 'POST', corps });

export interface Transaction {
  id: number; numero: string; statut: OngletTransaction; type: 'ACH' | 'VTT'; dateOperation: string; dateValeur: string;
  dateExecution: string; libelle: string; quantite: number; cours: number; brut: number; interets: number; frais: number; net: number;
  saisiPar: string; motifAnnulation: string | null; compte: string; client: string | null; titre: string; titreLibelle: string;
  referenceMarche: string | null; contrepartie: string | null; idOrdre: number | null; ordre: string | null; sens: Sens; lot: string | null;
  niveaux: number; niveauxValides: number; roleAttendu: string | null;
}

export interface FicheTransaction {
  transaction: Transaction;
  frais: { nature: string; libelle: string; base: number | null; taux: number | null; montant: number }[];
  etapes: EtapeValidation[];
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
  piece: { numero: string; journal: string | null } | null;
}

export const compteursTransactions = () => appel<Record<OngletTransaction, number>>('/ordres/transactions/compteurs');
export const listerTransactions = (onglet: OngletTransaction, recherche?: string, pageNum = 1, idCompte?: number) =>
  appel<Page<Transaction>>(avecParametres('/ordres/transactions', { page: pageNum, onglet, recherche, idCompte }));
export const ficheTransaction = (id: number) => appel<FicheTransaction>(`/ordres/transactions/${id}`);
export const validerTransaction = (id: number) => appel(`/ordres/transactions/${id}/valider`, { methode: 'POST' });
export const rejeterTransaction = (id: number, motif: string) =>
  appel(`/ordres/transactions/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const annulerExecution = (id: number, motif: string) =>
  appel(`/ordres/transactions/${id}/annuler`, { methode: 'POST', corps: { motif } });

export interface LotExecutions {
  id: number; reference: string; nomFichier: string | null; statut: string; acceptees: number; rejetees: number; le: string; par: string | null;
  details: { ligne: number; statut: string; motif: string | null }[];
}

export interface BilanImport {
  idLot: number; reference: string; statut: string; lignes: number; acceptees: number; rejetees: number; doublons: number;
  rejets: { ligne: number; statut: string; motif: string }[];
}

export const formatImportExecutions = () =>
  appel<{ code: string; version: string | null; separateur: string; entete: boolean; colonnes: string[] }>('/ordres/imports/format');
export const listerLotsExecutions = (pageNum = 1) => appel<Page<LotExecutions>>(avecParametres('/ordres/imports', { page: pageNum }));
export const importerExecutions = (nomFichier: string, contenu: string) =>
  appel<BilanImport>('/ordres/imports', { methode: 'POST', corps: { nomFichier, contenu } });

// Éditions (EXF-160, EXF-164) : aperçu sans trace (GET), tirage tracé (POST) ; listes à l'écran ou en CSV.

interface Titulaire {
  client: string | null; numeroClient: string | null; compte: string; intitule: string | null; agence: string | null;
  compteEspeces: string | null; adresse: string | null; telephone: string | null;
}

export type ModeleDocumentTransaction = 'AVIS_OPERE' | 'BORDEREAU_RL';

export interface DocumentTransaction {
  modele: ModeleDocumentTransaction;
  exemplaire: number;
  duplicata: boolean;
  transaction: {
    id: number; numero: string; sens: Sens; libelle: string | null; dateOperation: string; dateExecution: string; heureExecution: string | null;
    dateReglementTitres: string; dateReglementEspeces: string; quantite: number; cours: number; coursPourcentage: number | null;
    couponCouru: number | null; brut: number; interets: number; frais: number; net: number; montantReglement: number; netEnLettres: string;
    referenceExecution: string | null; contrepartie: string | null; validePar: string | null; valideLe: string | null; repris: boolean;
  };
  ordre: {
    numero: string; reference: string | null; referenceMarche: string | null; typeOrdre: string | null; coursLimite: number | null;
    quantite: number | null; dateReception: string | null; heureReception: string | null;
  } | null;
  titulaire: Titulaire & { compteDepositaire: string | null; referenceDepositaire: string | null };
  titre: { code: string; isin: string | null; libelle: string; typeTitre: string; nominal: number | null; marche: string | null; depositaireCentral: string | null };
  frais: FicheTransaction['frais'];
  piece: { numero: string; journal: string | null } | null;
}

export interface FicheDemandeOrdre {
  exemplaire: number;
  duplicata: boolean;
  ordre: {
    id: number; numero: string; reference: string | null; statut: string; sens: Sens; typeOrdre: string; validite: string | null;
    codeValidite: string | null; dateValidite: string | null; toutOuRien: boolean; quantite: number; quantiteMin: number | null;
    coursLimite: number | null; coursReference: number | null; tauxCourtage: number | null; montantEstime: number | null;
    dateReception: string; heureReception: string | null; canal: string | null; observation: string | null; saisiPar: string; repris: boolean;
  };
  titulaire: Titulaire;
  titre: { code: string; isin: string | null; libelle: string; typeTitre: string; marche: string | null };
}

const CHEMIN_DOCUMENT: Record<ModeleDocumentTransaction, string> = { AVIS_OPERE: 'avis', BORDEREAU_RL: 'bordereau' };
export const apercuDocumentTransaction = (id: number, modele: ModeleDocumentTransaction) =>
  appel<DocumentTransaction>(`/ordres/transactions/${id}/${CHEMIN_DOCUMENT[modele]}`);
export const tirerDocumentTransaction = (id: number, modele: ModeleDocumentTransaction) =>
  appel<DocumentTransaction>(`/ordres/transactions/${id}/${CHEMIN_DOCUMENT[modele]}`, { methode: 'POST' });
export const apercuFicheDemandeOrdre = (id: number) => appel<FicheDemandeOrdre>(`/ordres/${id}/fiche-demande`);
export const tirerFicheDemandeOrdre = (id: number) => appel<FicheDemandeOrdre>(`/ordres/${id}/fiche-demande`, { methode: 'POST' });

export type EtatCarnet = 'EN_COURS' | 'TOUS';
export interface CriteresCarnet { du: string; au: string; etat: EtatCarnet; nominatif: boolean }

export interface LigneCarnet {
  id: number; numero: string; statut: string; statutMarche: string | null; sens: Sens; typeOrdre: string; validite: string | null;
  dateValidite: string | null; dateReception: string; heureReception: string | null; quantite: number; quantiteExecutee: number;
  quantiteRestante: number; coursLimite: number | null; montantEstime: number | null; canal: string | null; modeTransmission: string | null;
  titre: string; titreLibelle: string; compte?: string; client?: string | null;
}

export interface CarnetOrdres {
  criteres: CriteresCarnet;
  lignes: LigneCarnet[];
  totaux: { nombre: number; titres: number; quantiteAchat: number; quantiteVente: number };
}

export interface LigneOrdreExecute {
  id: number; dateExecution: string; heure: string | null; referenceExecution: string | null; contrepartie: string | null; ordre: string;
  sens: Sens; compte: string; client: string | null; titre: string; quantite: number; cours: number; transaction: string | null;
  statutTransaction: string | null; dateReglement: string | null; brut: number | null; interets: number; frais: number; net: number | null;
}

export interface OrdresExecutes {
  criteres: { du: string; au: string };
  lignes: LigneOrdreExecute[];
  totaux: {
    nombre: number; frais: number;
    achats: { nombre: number; brut: number; net: number };
    ventes: { nombre: number; brut: number; net: number };
  };
}

const CARNET = '/ordres/editions/carnet';
const EXECUTES = '/ordres/editions/executes';
export const carnetOrdres = (c: CriteresCarnet) => appel<CarnetOrdres>(avecParametres(CARNET, { ...c, nominatif: String(c.nominatif) }));
export const exporterCarnetOrdres = (c: CriteresCarnet) =>
  telecharger(avecParametres(CARNET, { ...c, nominatif: String(c.nominatif), format: 'CSV' }));
export const ordresExecutes = (du: string, au: string) => appel<OrdresExecutes>(avecParametres(EXECUTES, { du, au }));
export const exporterOrdresExecutes = (du: string, au: string) => telecharger(avecParametres(EXECUTES, { du, au, format: 'CSV' }));

// Ordres groupés (EXF-160)

export interface OrdreGroupeResume {
  id: number; numero: string; libelle: string | null; statut: string; sens: Sens; dateSeance: string;
  idTitre: number; titre: string; titreLibelle: string; groupeClient: string | null; modeGestion: string | null;
  profilInvestissement: string | null; typeClient: string | null; saisiPar: string; saisiLe: string;
  ordres: number; ordresASaisir: number;
}

export interface FicheOrdreGroupe {
  groupe: OrdreGroupeResume;
  ordres: { id: number; numero: string; statut: string; quantite: number; montantEstime: number | null; compte: string; client: string | null }[];
  actions: { valider: boolean; transmettre: boolean; annuler: boolean };
}

export interface CompteEligibleGroupe {
  idCompteTitre: number; compte: string; client: string; groupeClient: string | null; modeGestion: string | null; profilInvestissement: string | null;
}

export const listerOrdresGroupes = (recherche?: string, pageNum = 1) =>
  appel<Page<OrdreGroupeResume>>(avecParametres('/ordres/groupes', { page: pageNum, recherche }));

export const previewOrdresGroupes = (criteres: { idGroupeClient?: number | null; modeGestion?: string | null; profilInvestissement?: string | null; idTypeClient?: number | null }) =>
  appel<CompteEligibleGroupe[]>('/ordres/groupes/preview', { corps: criteres });

export const ficheOrdreGroupe = (id: number) => appel<FicheOrdreGroupe>(`/ordres/groupes/${id}`);

export const saisirOrdreGroupe = (corps: {
  libelle: string | null;
  idGroupeClient?: number | null;
  modeGestion?: string | null;
  profilInvestissement?: string | null;
  idTypeClient?: number | null;
  ordre: Omit<SaisieOrdreBourse, 'idCompteTitre'>;
  lignes?: { idCompteTitre: number; quantite: number }[];
}) => appel<{ id: number; numero: string; ordres: { id: number; numero: string }[] }>('/ordres/groupes', { corps });

export const validerOrdreGroupe = (id: number) => appel(`/ordres/groupes/${id}/valider`, { methode: 'POST' });
export const transmettreOrdreGroupe = (id: number, corps: { modeTransmission: string; referenceMarche: string | null }) =>
  appel(`/ordres/groupes/${id}/transmettre`, { methode: 'POST', corps });
export const annulerOrdreGroupe = (id: number, motif: string) =>
  appel(`/ordres/groupes/${id}/annuler`, { methode: 'POST', corps: { motif } });

// Suspens de règlement-livraison (EXF-164)

export interface SuspensReglement {
  idOperation: number; numero: string; type: string; sens: Sens; dateOperation: string; dateReglement: string; net: number;
  idCompteTitre: number; compte: string; client: string | null; idTitre: number; titre: string; titreLibelle: string; quantite: number;
  referenceDepositaire: string | null; dateDepositaire: string | null; idOrdre: number | null; ordre: string | null; joursRetard: number;
}

export const listerSuspensReglement = (recherche?: string, pageNum = 1) =>
  appel<Page<SuspensReglement>>(avecParametres('/ordres/suspens-reglement', { page: pageNum, recherche }));

export const compteurSuspensReglement = () => appel<{ total: number; plusAncien: string | null }>('/ordres/suspens-reglement/compteur');

export const confirmerSuspensReglement = (idOperation: number, corps: { dateExecution: string; referenceDepositaire: string | null }) =>
  appel(`/ordres/suspens-reglement/${idOperation}/confirmer`, { methode: 'POST', corps });
