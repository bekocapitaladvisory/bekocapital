import { appel, avecParametres, type Page } from './client';

export type TypeTitre = 'OBL' | 'ACT' | 'BON' | 'OPC' | 'DRO' | 'DAT';
export type StatutTitre = 'ACTIF' | 'SUSPENDU' | 'ECHU' | 'INACTIF';
export type Vue = 'ACTIFS' | 'ECHUS' | 'INACTIFS' | 'TOUS';
type Valeur = string | number | boolean | null;

export interface TitreResume {
  id: number;
  code: string;
  codeIsin: string | null;
  libelle: string;
  typeTitre: TypeTitre;
  statut: StatutTitre;
  estCote: boolean;
  emetteur: string | null;
  marche: string | null;
  typeMarche: string | null;
  tauxBrut: number | null;
  echeance: string | null;
  detenteurs: number;
}

export interface ChampsTitre {
  code: string;
  codeIsin: string | null;
  codeInterne: string | null;
  libelle: string;
  categorieTitre: string | null;
  idEmetteur: number | null;
  idMarche: number | null;
  idSocieteDepositaire: number | null;
  codeDevise: string;
  valeurNominale: number | null;
  coursSouscription: number | null;
  estCote: boolean;
  estFacture: boolean;
  conserveDepositaire: boolean;
  titrePrive: boolean;
  dateEmission: string | null;
  dateInsertion: string | null;
  dateCotation: string | null;
  dateFin: string | null;
}

export type ChampsObligation = Record<
  | 'typeMarche' | 'modeAmortissement' | 'typeCoupon' | 'tauxBrut' | 'tauxIrcm' | 'baseCalculInterets' | 'periodicite'
  | 'nombrePeriodes' | 'nombreDifferes' | 'typeDiffere' | 'repartitionAmortissement' | 'montantEmis' | 'dateJouissance'
  | 'dateEcheance' | 'dateLimiteSouscription'
  | 'baseGenerationTableau' | 'decote' | 'volumeMin' | 'volumeMax',
  Valeur
>;
export type ChampsBon = Record<
  'montantEmis' | 'dureeJours' | 'tauxInteret' | 'conventionTaux' | 'dateDebut' | 'dateFin' | 'baseCalculInterets',
  Valeur
>;

export interface FicheTitre extends ChampsTitre {
  id: number;
  typeTitre: TypeTitre;
  statut: StatutTitre;
  emetteur: string | null;
  marche: string | null;
  depositaire: string | null;
  detenteurs: number;
  quantiteTotale: number | null;
  obligation: (ChampsObligation & { tauxNet: number | null }) | null;
  bon: ChampsBon | null;
  dernierCours: { dateSeance: string; cours: number | null; coursPourcentage: number | null } | null;
  tableauAmortissement: { version: number; statut: string; echeances: number } | null;
  creeLe: string;
  creePar: string | null;
  modifieLe: string | null;
  modifiePar: string | null;
  reprisAtlantis: boolean;
}

export interface SaisieTitre {
  titre: ChampsTitre;
  obligation?: ChampsObligation;
  bon?: ChampsBon;
}

export interface OptionCode {
  code: string;
  libelle: string;
  actif: boolean;
}
export interface OptionId {
  id: number;
  code?: string;
  libelle: string;
  actif?: boolean;
}

export interface OptionsTitres {
  emetteurs: OptionId[];
  marches: OptionId[];
  depositaires: OptionId[];
  devises: { code: string; libelle: string }[];
  pays: OptionId[];
  categories: OptionCode[];
  modesAmortissement: OptionCode[];
  periodicites: OptionCode[];
  secteurs: OptionCode[];
  formesJuridiques: OptionCode[];
}

export interface Emetteur {
  id: number;
  idSociete: number;
  code: string;
  raisonSociale: string;
  sigle: string | null;
  formeJuridique: string | null;
  secteurActivite: string | null;
  representant: string | null;
  fonctionRepresentant: string | null;
  adresse: string | null;
  telephones: string | null;
  email: string | null;
  siteWeb: string | null;
  idPays: number | null;
  actif: boolean;
  pays: string | null;
  secteur: string | null;
  titres: number;
  titresActifs: number;
}

export type SaisieEmetteur = Omit<Emetteur, 'id' | 'idSociete' | 'actif' | 'pays' | 'secteur' | 'titres' | 'titresActifs'>;

export const optionsTitres = () => appel<OptionsTitres>('/titres/options');
export const compteursTitres = () => appel<{ type: string; typeMarche: string | null; statut: string; n: number }[]>('/titres/compteurs');
export const listerTitres = (p: { type: TypeTitre; vue: Vue; typeMarche?: string; recherche?: string; page: number }) =>
  appel<Page<TitreResume>>(avecParametres('/titres', p));
export const ficheTitre = (id: number) => appel<FicheTitre>(`/titres/${id}`);
export const creerTitre = (type: TypeTitre, s: SaisieTitre) => appel<FicheTitre>('/titres', { corps: { type, ...s } });
export const modifierTitre = (id: number, s: SaisieTitre) => appel<FicheTitre>(`/titres/${id}`, { methode: 'PUT', corps: s });
export const changerStatutTitre = (id: number, statut: StatutTitre, motif: string) =>
  appel<FicheTitre>(`/titres/${id}/statut`, { corps: { statut, motif } });

export interface Echeance {
  numero: number;
  dateEcheance: string;
  typePeriode: 'DIFFERE_PARTIEL' | 'DIFFERE_TOTAL' | 'NORMALE';
  nombreTitres: number;
  titresAmortis: number;
  valeurNominale: number;
  capitalDebut: number;
  interets: number;
  interetsCapitalises: number;
  capitalRembourse: number;
  annuite: number;
  capitalRestant: number;
  /** Capital remboursé par titre en circulation. */
  amortissement: number;
  rembourse?: boolean;
  utilisee?: boolean;
}
export type CorrectionEcheance = Pick<
  Echeance,
  'dateEcheance' | 'interets' | 'interetsCapitalises' | 'capitalRembourse' | 'titresAmortis' | 'valeurNominale'
>;
/** Point de départ d'une génération : calcul depuis la fiche, ou révision du tableau validé si des échéances sont traitées. */
export interface CalculTableau {
  mode: 'GENERATION' | 'REVISION';
  versionSource: number | null;
  lignes: Echeance[];
  figees: number[];
  alertes: string[];
}
export interface TableauAmortissement {
  id: number;
  version: number;
  statut: 'BROUILLON' | 'VALIDE' | 'REMPLACE';
  modeAmortissement: string | null;
  baseGeneration: string | null;
  motif: string | null;
  generePar: string | null;
  validePar: string | null;
  valideLe: string | null;
  creeLe: string;
  creePar: string | null;
  modifieLe: string | null;
  modifiePar: string | null;
  echeances: Echeance[];
}

export const listerTableaux = (idTitre: number) => appel<TableauAmortissement[]>(`/titres/${idTitre}/tableaux`);
export const calculerTableau = (idTitre: number) =>
  appel<CalculTableau>(`/titres/${idTitre}/tableaux/calcul`, { methode: 'POST' });
export const enregistrerBrouillonTableau = (idTitre: number, lignes: CorrectionEcheance[], motif: string | null) =>
  appel<TableauAmortissement[]>(`/titres/${idTitre}/tableaux/brouillon`, { methode: 'PUT', corps: { lignes, motif } });
export const validerTableau = (idTitre: number, idTableau: number) =>
  appel<TableauAmortissement[]>(`/titres/${idTitre}/tableaux/${idTableau}/validation`, { methode: 'POST' });
export const abandonnerTableau = (idTitre: number, idTableau: number) =>
  appel<TableauAmortissement[]>(`/titres/${idTitre}/tableaux/${idTableau}/abandon`, { methode: 'POST' });

export const listerEmetteurs = (recherche?: string) => appel<Emetteur[]>(avecParametres('/emetteurs', { recherche }));
export const creerEmetteur = (s: SaisieEmetteur) => appel<Emetteur>('/emetteurs', { corps: s });
export const modifierEmetteur = (id: number, s: SaisieEmetteur & { actif: boolean }) =>
  appel<Emetteur>(`/emetteurs/${id}`, { methode: 'PUT', corps: s });
