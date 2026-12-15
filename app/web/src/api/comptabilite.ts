import { appel, avecParametres, telecharger, type Page } from './client';

export const STATUTS_PIECE = ['BROUILLON', 'VALIDEE', 'EXPORTEE'] as const;
export type StatutPiece = (typeof STATUTS_PIECE)[number];
export type OriginePiece = 'OPERATION' | 'MANUELLE';
export const TYPES_JOURNAL = ['ACHAT', 'VENTE', 'BANQUE', 'CAISSE', 'OPERATIONS_DIVERSES', 'PAIE', 'A_NOUVEAUX'] as const;
export type TypeJournal = (typeof TYPES_JOURNAL)[number];
export const STATUTS_LOT = ['EN_ATTENTE', 'VALIDE', 'ANNULE'] as const;
export type StatutLot = (typeof STATUTS_LOT)[number];
export type Sens = 'DEBIT' | 'CREDIT';

export const LIBELLES_TYPE_JOURNAL: Record<TypeJournal, string> = {
  ACHAT: 'Achat', VENTE: 'Vente', BANQUE: 'Banque', CAISSE: 'Caisse', OPERATIONS_DIVERSES: 'Opérations diverses', PAIE: 'Paie',
  A_NOUVEAUX: 'À-nouveaux (jamais exporté vers Sage)',
};

/** Aperçu de la reprise des soldes de Sage en pièce d'à-nouveaux (Q-88). */
export interface ApercuANouveaux {
  dateEcriture: string;
  exercice: number | null;
  journal: { code: string; libelle: string } | null;
  fichier: { nom: string; empreinte: string; lignes: number };
  comptes: { numero: string; libelle: string; classe: string | null; debit: number; credit: number }[];
  classes: { classe: string; debit: number; credit: number }[];
  clients: { compte: string; sage: number; total: number; ecart: number; lignes: { code: string; nom: string; visible: boolean; solde: number }[] } | null;
  erreurs: { ligne: number; motif: string }[];
  ignorees: { ligne: number; motif: string }[];
  existante: { id: number; numero: string; statut: StatutPiece } | null;
  anterieures: number;
  piece: { lignes: number; debit: number; credit: number };
  bloquants: string[];
  pret: boolean;
}
export interface RepriseSoldes { dateEcriture: string; ventiler: boolean; fichier: { nomFichier: string; contenu: string } }

/** Part de l'opération que porte une ligne de schéma (compta/ecritures.ts). */
export const LIBELLES_COMPOSANTE: Record<string, string> = {
  PRINCIPAL: 'Montant net du client',
  TRESORERIE: 'Trésorerie',
  COMMISSION: 'Commission',
  COMMISSION_MARCHE: 'Commission du marché',
  TVA: 'TVA',
  IRCM: 'IRCM retenu',
  CHARGE: 'Charge de la société',
  MARGE: 'Marge de la société',
  REVENU: 'Revenu',
};

export interface CompteursCompta {
  brouillons: number; aExporter: number; lotsEnAttente: number; desequilibrees: number; operationsSansEcriture: number;
}

export interface CompteOption { id: number; numero: string; libelle: string; classe?: string }

export interface OptionsCompta {
  journaux: { id: number; code: string; libelle: string; typeJournal: TypeJournal | null }[];
  natures: { code: string; libelle: string }[];
  comptes: CompteOption[];
  comptesTotal: CompteOption[];
  typesOperation: { id: number; code: string; libelle: string }[];
  exercices: number[];
  composantes: string[];
}

export interface CompteGeneral {
  id: number; numero: string; libelle: string; abrege: string | null; natureCompte: string | null; typeCompte: 'DETAIL' | 'TOTAL';
  classe: string | null; actif: boolean; idCompteRattache: number | null; rattache: string | null; debit: number; credit: number;
  lignes: number; lignesSchema: number;
}

export interface Journal {
  id: number; code: string; libelle: string; typeJournal: TypeJournal | null; idCompteContrepartie: number | null;
  contrepartie: string | null; contrepartieLibelle: string | null; pieces: number; schemas: number;
}

export interface PeriodeComptable {
  id: number; exercice: number; periode: number; debut: string; fin: string; statut: 'OUVERTE' | 'CLOTUREE';
  modifiePar: string | null; modifieLe: string | null; pieces: number; brouillons: number; aExporter: number; debit: number;
}

export interface LigneSchema {
  ordre: number; idCompteGeneral: number; compte: string; compteLibelle: string; idCompteNonResident: number | null;
  compteNonResident: string | null; sens: Sens; composante: string; libelle: string | null;
}

export interface Schema {
  id: number; code: string; libelle: string; idTypeOperation: number; typeOperation: string; typeLibelle: string; idJournal: number;
  journal: string; dateDebut: string; dateFin: string | null; enVigueur: boolean; creePar: string | null; modifiePar: string | null;
  lignes: LigneSchema[];
}

/** `saisissable` : proposé au formulaire des autres mouvements, où sa validation serait refusée. */
export interface TypeSansSchema { id: number; code: string; libelle: string; saisissable: boolean; operations: number; enAttente: number }

export interface Piece {
  id: number; numero: string; origine: OriginePiece; statut: StatutPiece; dateEcriture: string; idJournal: number; journal: string;
  journalLibelle: string; libelle: string | null; numeroPiece: string | null; reference: string | null; idOperation: number | null;
  operation: string | null; typeOperation: string | null; typeOperationLibelle: string | null; debit: number; credit: number; ecart: number;
  lignes: number; idContrepassee: number | null; contrepassee: string | null; contrepasseePar: string | null; idExport: number | null;
  export: string | null; saisiPar: string | null; validePar: string | null; valideLe: string | null; creePar: string | null;
  statutPeriode: string;
}

export interface LignePiece {
  id: number; idCompteGeneral: number; compte: string; compteLibelle: string; idTiers: number | null; tiers: string | null;
  tiersCode: string | null; debit: number; credit: number; libelle: string | null;
}

export interface SaisiePiece {
  idJournal: number; dateEcriture: string; libelle: string; numeroPiece: string | null; reference: string | null;
  lignes: { idCompteGeneral: number; debit: number; credit: number; libelle: string | null }[];
}

export interface LotExport {
  id: number; numero: string; libelle: string | null; debut: string; fin: string; statut: StatutLot; creePar: string; creeLe: string;
  validePar: string | null; valideLe: string | null; annulePar: string | null; annuleLe: string | null; idDocument: number | null;
  fichier: string | null; pieces?: number; motifAnnulation?: string | null;
}

export interface ApercuExport {
  debut: string; fin: string; pieces: number; debit: number; credit: number; desequilibrees: string[]; brouillons: number;
  sansEcriture: number; periodesOuvertes: number;
}

export interface ControlesCompta {
  desequilibrees: { id: number; numero: string; origine: string; statut: string; lignes: number; debit: number; credit: number; ecart: number }[];
  operationsSansEcriture: { idOperation: number; numero: string; typeOperation: string; typeLibelle: string; dateOperation: string; exemption: string | null }[];
  brouillons: { id: number; numero: string; dateEcriture: string; libelle: string | null; saisiPar: string | null; creeLe: string }[];
  periodesEchuesOuvertes: { id: number; exercice: number; periode: number; fin: string }[];
  typesSansSchema: TypeSansSchema[];
}

export interface FiltrePieces {
  statut?: StatutPiece; origine?: OriginePiece; idJournal?: number; debut?: string; fin?: string; compte?: string; recherche?: string;
}

export const compteursCompta = () => appel<CompteursCompta>('/compta/compteurs');
export const optionsCompta = () => appel<OptionsCompta>('/compta/options');
export const controlesCompta = () => appel<ControlesCompta>('/compta/controles');

export const listerComptesGeneraux = (f: { recherche?: string; classe?: string; type?: 'DETAIL' | 'TOTAL'; inactifs?: boolean }, pageNum = 1) =>
  appel<Page<CompteGeneral>>(avecParametres('/compta/comptes', { page: pageNum, ...f, inactifs: f.inactifs ? '1' : undefined }));
export type SaisieCompteGeneral = Pick<CompteGeneral, 'numero' | 'libelle' | 'abrege' | 'idCompteRattache' | 'natureCompte' | 'typeCompte' | 'actif'>;
export const enregistrerCompteGeneral = (id: number | null, corps: SaisieCompteGeneral) =>
  appel<{ id: number; numero: string }>(id ? `/compta/comptes/${id}` : '/compta/comptes', { methode: id ? 'PUT' : 'POST', corps });

export const listerJournaux = () => appel<Journal[]>('/compta/journaux');
export const enregistrerJournal = (id: number | null, corps: { code: string; libelle: string; typeJournal: TypeJournal; idCompteContrepartie: number | null }) =>
  appel<{ id: number; code: string }>(id ? `/compta/journaux/${id}` : '/compta/journaux', { methode: id ? 'PUT' : 'POST', corps });

export const apercuANouveaux = (corps: RepriseSoldes) => appel<ApercuANouveaux>('/compta/a-nouveaux/apercu', { methode: 'POST', corps });
export const creerANouveaux = (corps: RepriseSoldes) =>
  appel<{ id: number; numero: string; lignes: number; debit: number }>('/compta/a-nouveaux', { methode: 'POST', corps });

export const listerPeriodes = (exercice: number) => appel<PeriodeComptable[]>(avecParametres('/compta/periodes', { exercice }));
export const ouvrirExercice = (exercice: number) => appel<{ exercice: number; periodes: number }>('/compta/exercices', { methode: 'POST', corps: { exercice } });
export const cloturerPeriode = (id: number) => appel<{ periode: string }>(`/compta/periodes/${id}/cloturer`, { methode: 'POST', corps: {} });
export const rouvrirPeriode = (id: number, motif: string) =>
  appel<{ periode: string }>(`/compta/periodes/${id}/rouvrir`, { methode: 'POST', corps: { motif } });

export const listerSchemas = (recherche?: string, historique = false) =>
  appel<Schema[]>(avecParametres('/compta/schemas', { recherche, historique: historique ? '1' : undefined }));
export const typesSansSchema = () => appel<TypeSansSchema[]>('/compta/schemas/manquants');
export const exporterSchemas = () => telecharger('/compta/schemas/export');
export const importerSchemas = (f: { nomFichier: string; contenu: string }) =>
  appel<{ versions: { type: string; code: string; dateDebut: string; remplacee: boolean; lignes: number }[] }>('/compta/schemas/import', { methode: 'POST', corps: f });

export type AxeAffectation = 'SOCIETE' | 'CATEGORIE_TITRE' | 'TYPE_TITRE' | 'TYPE_PERSONNE';
export const AXES_AFFECTATION: { code: AxeAffectation; libelle: string }[] = [
  { code: 'TYPE_PERSONNE', libelle: 'Type de personne' },
  { code: 'TYPE_TITRE', libelle: 'Type de titre' },
  { code: 'CATEGORIE_TITRE', libelle: 'Catégorie comptable de titre' },
  { code: 'SOCIETE', libelle: 'Société émettrice' },
];
export const COMPOSANTES_AFFECTABLES = ['PRINCIPAL', 'COMMISSION', 'COMMISSION_MARCHE', 'TVA', 'IRCM', 'CHARGE', 'MARGE', 'REVENU'] as const;
export interface Affectation {
  id: number;
  axe: AxeAffectation;
  valeur: string;
  libelleValeur: string | null;
  resident: boolean | null;
  composante: (typeof COMPOSANTES_AFFECTABLES)[number];
  idCompteGeneral: number;
  compte: string;
  libelleCompte: string;
  dateDebut: string;
  dateFin: string | null;
  enVigueur: boolean;
  par: string | null;
}
export interface SaisieAffectation {
  axe: AxeAffectation;
  valeur: string;
  resident: boolean | null;
  composante: (typeof COMPOSANTES_AFFECTABLES)[number];
  idCompteGeneral: number;
  dateDebut: string;
}
export const listerAffectations = (historique: boolean, axe?: AxeAffectation) =>
  appel<Affectation[]>(avecParametres('/compta/affectations', { historique: historique ? '1' : undefined, axe }));
export const valeursAxes = () => appel<Record<AxeAffectation, { code: string; libelle: string }[]>>('/compta/affectations/valeurs');
export const enregistrerAffectation = (s: SaisieAffectation) =>
  appel<{ id: number; inchange: boolean }>('/compta/affectations', { methode: 'POST', corps: s });
export const terminerAffectation = (id: number, dateFin: string) =>
  appel<{ id: number; dateFin: string }>(`/compta/affectations/${id}/terminer`, { methode: 'POST', corps: { dateFin } });
export const enregistrerVersionSchema = (corps: {
  idTypeOperation: number; libelle: string; idJournal: number; dateDebut: string;
  lignes: { idCompteGeneral: number; idCompteNonResident: number | null; sens: Sens; composante: string; libelle: string | null }[];
}) => appel<{ id: number; code: string; dateDebut: string; remplacee: boolean }>('/compta/schemas', { methode: 'POST', corps });

export const listerPieces = (f: FiltrePieces, pageNum = 1) =>
  appel<Page<Piece>>(avecParametres('/compta/pieces', { page: pageNum, ...f }));
export const fichePiece = (id: number) => appel<{ piece: Piece; lignes: LignePiece[] }>(`/compta/pieces/${id}`);
type ResultatSaisie = { id: number; numero: string; debit: number; credit: number; equilibree: boolean };
export const creerPiece = (corps: SaisiePiece) => appel<ResultatSaisie>('/compta/pieces', { methode: 'POST', corps });
export const modifierPiece = (id: number, corps: SaisiePiece) => appel<ResultatSaisie>(`/compta/pieces/${id}`, { methode: 'PUT', corps });
export const supprimerPiece = (id: number) => appel<{ numero: string }>(`/compta/pieces/${id}`, { methode: 'DELETE' });
export const validerPiece = (id: number) => appel<{ numero: string; brouillon: string }>(`/compta/pieces/${id}/valider`, { methode: 'POST', corps: {} });
export const contrePasserPiece = (id: number, corps: { dateEcriture: string; motif: string }) =>
  appel<ResultatSaisie>(`/compta/pieces/${id}/contrepasser`, { methode: 'POST', corps });

export const listerLots = (statut: StatutLot, pageNum = 1) => appel<Page<LotExport>>(avecParametres('/compta/exports', { page: pageNum, statut }));
export const apercuExport = (debut: string, fin: string) => appel<ApercuExport>(avecParametres('/compta/exports/apercu', { debut, fin }));
export const ficheLot = (id: number) =>
  appel<{ lot: LotExport; pieces: Piece[]; totaux: { pieces: number; debit: number; credit: number } }>(`/compta/exports/${id}`);
export const creerLot = (corps: { debut: string; fin: string; libelle: string | null }) =>
  appel<{ id: number; numero: string; pieces: number; debit: number }>('/compta/exports', { methode: 'POST', corps });
export const validerLot = (id: number) =>
  appel<{ numero: string; pieces: number; lignes: number; fichier: string }>(`/compta/exports/${id}/valider`, { methode: 'POST', corps: {} });
export const annulerLot = (id: number, motif: string) =>
  appel<{ numero: string; liberees: number }>(`/compta/exports/${id}/annuler`, { methode: 'POST', corps: { motif } });
export const telechargerLot = (id: number) => telecharger(`/compta/exports/${id}/fichier`);

// États comptables : à l'écran ici, en PDF et Excel par la bibliothèque (codes ci-dessous).

export const ETATS_COMPTABLES = {
  balance: { code: 'COMPTA_BALANCE_GENERALE', libelle: 'Balance générale' },
  'grand-livre': { code: 'COMPTA_GRAND_LIVRE', libelle: 'Grand livre' },
  'balance-tiers': { code: 'COMPTA_BALANCE_TIERS', libelle: 'Balance des tiers' },
  journal: { code: 'COMPTA_JOURNAL', libelle: 'Journal et centralisation' },
} as const;
export type EtatComptable = keyof typeof ETATS_COMPTABLES;

export interface CritereEtatComptable { debut: string; fin: string; compte?: string; idJournal?: number; regroupement?: number }

export interface MontantsBalance {
  reportDebit: number; reportCredit: number; mouvementDebit: number; mouvementCredit: number; soldeDebit: number; soldeCredit: number;
}

export interface BalanceGenerale {
  debut: string; fin: string; regroupement: number;
  lignes: (MontantsBalance & { numero: string; libelle: string; classe: string })[];
  classes: (MontantsBalance & { classe: string; libelle: string })[];
  total: MontantsBalance;
  equilibree: boolean;
}

export interface GrandLivre {
  debut: string; fin: string;
  comptes: {
    numero: string; libelle: string; report: number; debit: number; credit: number; solde: number;
    lignes: { idPiece: number; piece: string; date: string; journal: string; libelle: string | null; tiers: string | null; debit: number; credit: number; solde: number }[];
  }[];
  total: { debit: number; credit: number; lignes: number };
}

export interface BalanceTiers {
  debut: string; fin: string;
  lignes: (MontantsBalance & { code: string | null; tiers: string; compte: string; compteLibelle: string; visible: boolean })[];
  comptes: (MontantsBalance & { compte: string; compteLibelle: string; tiers: number })[];
  total: MontantsBalance;
}

export interface JournalComptable {
  debut: string; fin: string;
  pieces: {
    idPiece: number; piece: string; date: string; journal: string; journalLibelle: string; libelle: string | null; reference: string | null;
    debit: number; credit: number;
    lignes: { compte: string; compteLibelle: string; tiers: string | null; libelle: string | null; debit: number; credit: number }[];
  }[];
  centralisation: { journal: string; journalLibelle: string; mois: string; pieces: number; debit: number; credit: number }[];
  total: { pieces: number; debit: number; credit: number };
}

export const balanceGenerale = (c: CritereEtatComptable) => appel<BalanceGenerale>(avecParametres('/compta/etats/balance', { ...c }));
export const grandLivre = (c: CritereEtatComptable) => appel<GrandLivre>(avecParametres('/compta/etats/grand-livre', { ...c }));
export const balanceTiers = (c: CritereEtatComptable) => appel<BalanceTiers>(avecParametres('/compta/etats/balance-tiers', { ...c }));
export const journalComptable = (c: CritereEtatComptable) => appel<JournalComptable>(avecParametres('/compta/etats/journal', { ...c }));
