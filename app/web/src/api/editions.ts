import { appel, avecParametres, telecharger } from './client';
import type { CategorieMouvement } from './mouvementsEspeces';

/** En-tête commun des éditions (EXF-265) : société, agrément, coordonnées ; le logo est servi par `URL_LOGO`. */
export interface EnteteEdition {
  raisonSociale: string;
  formeJuridique: string | null;
  capitalSocial: number | null;
  rccm: string | null;
  numeroAgrement: string | null;
  dateAgrement: string | null;
  codeDepositaire: string | null;
  marche: string | null;
  adresse: string | null;
  adressePostale: string | null;
  ville: string | null;
  telephones: string | null;
  email: string | null;
  siteWeb: string | null;
  devise: string;
  logo: boolean;
}

export const URL_LOGO = '/api/editions/logo';
export const enteteEdition = () => appel<EnteteEdition>('/editions/entete');

/** Ligne commune aux éditions des mouvements espèces ; une extourne porte le mouvement qu'elle contre-passe. */
export interface LigneEditionEspeces {
  id: number;
  numero: string;
  type: string;
  typeLibelle: string;
  sens: 'DEBIT' | 'CREDIT';
  typeOrigine: string | null;
  typeOrigineLibelle: string | null;
  extourneDe: string | null;
  extourne: boolean;
  dateOperation: string;
  dateValeur: string;
  compte: string;
  client: string | null;
  typeClient: string | null;
  libelle: string | null;
  numeroPiece: string | null;
  montant: number;
  modeReglement: string | null;
  modeReglementLibelle: string | null;
  numeroCheque: string | null;
  banque: string | null;
}

export interface CriteresJournal {
  du: string;
  au: string;
  categorie?: CategorieMouvement;
}

export interface JournalMouvements {
  criteres: CriteresJournal;
  lignes: (LigneEditionEspeces & { pieceComptable: string | null; journal: string | null })[];
  totaux: { nombre: number; debit: number; credit: number };
}

export type VueSituation = 'DETAIL' | 'COMPTE';
export interface TotauxSituation {
  nombre: number;
  versements: number;
  retraits: number;
  net: number;
}
export type LigneSituation = LigneEditionEspeces & { categorie: 'APL' | 'RTL'; montantSigne: number };
export type SituationVersementsRetraits =
  | { vue: 'DETAIL'; criteres: { du: string; au: string }; versements: LigneSituation[]; retraits: LigneSituation[]; totaux: TotauxSituation }
  | {
      vue: 'COMPTE';
      criteres: { du: string; au: string };
      comptes: { compte: string; client: string | null; typeClient: string | null; versements: number; retraits: number; net: number; nombre: number }[];
      totaux: TotauxSituation;
    };

export interface RecuMouvement extends LigneEditionEspeces {
  intitule: string;
  adresse: string | null;
  telephone: string | null;
  pieceComptable: string | null;
  validePar: string | null;
  valideLe: string | null;
  montantEnLettres: string;
  exemplaire: number;
  duplicata: boolean;
}

const JOURNAL = '/mouvements-especes/editions/journal';
const SITUATION = '/mouvements-especes/editions/situation';

export const journalMouvementsEspeces = (c: CriteresJournal) => appel<JournalMouvements>(avecParametres(JOURNAL, { ...c }));
export const exporterJournalMouvementsEspeces = (c: CriteresJournal) => telecharger(avecParametres(JOURNAL, { ...c, format: 'CSV' }));

export const situationVersementsRetraits = (du: string, au: string, vue: VueSituation) =>
  appel<SituationVersementsRetraits>(avecParametres(SITUATION, { du, au, vue }));
export const exporterSituationVersementsRetraits = (du: string, au: string, vue: VueSituation) =>
  telecharger(avecParametres(SITUATION, { du, au, vue, format: 'CSV' }));

/** Documents édités depuis le dossier du compte (EXF-135). */
export type ModeleDocumentCompte = 'AVIS_OUVERTURE' | 'CONVENTION_COMPTE' | 'CONVENTION_MANDAT' | 'ATTESTATION_COMPTE';

/** Modes de gestion où la société décide des opérations : la convention de mandat s'y applique. */
export const MODES_MANDAT = ['GESTION_SOUS_MANDAT', 'GESTION_PRIVEE'];

export interface TarifCompte {
  code: string;
  libelle: string;
  niveau: 'COMPTE' | 'GROUPE' | 'STANDARD';
  periodicite: string | null;
  tranches: { montantMin: number | null; montantMax: number | null; taux: number | null; frais: number | null; fraisMin: number | null; fraisMax: number | null }[];
}

export interface DocumentCompte {
  modele: ModeleDocumentCompte;
  reference: string;
  dateEdition: string;
  exemplaire: number;
  duplicata: boolean;
  compte: {
    id: number;
    numero: string;
    intitule: string | null;
    statut: string;
    typeCompte: string | null;
    categorie: string;
    modeGestion: string | null;
    modeGestionLibelle: string | null;
    modeDetention: string | null;
    numeroConvention: string | null;
    devise: string;
    comptePersonnel: boolean;
    modeEnvoiAvis: string | null;
    dateOuverture: string | null;
    dateCloture: string | null;
    compteEspeces: string | null;
    agence: string | null;
    demande: string | null;
  };
  gestionnaire: { nom: string; fonction: string | null; email: string | null; telephone: string | null } | null;
  titulaire: {
    numeroClient: string | null;
    typePersonne: 'PP' | 'PM' | null;
    nom: string | null;
    civilite: string | null;
    prenom: string | null;
    nomFamille: string | null;
    dateNaissance: string | null;
    lieuNaissance: string | null;
    nationalite: string | null;
    niu: string | null;
    formeJuridique: string | null;
    rccm: string | null;
    adresses: { type: string; lignes: string[] }[];
    telephone: string | null;
    email: string | null;
    piece: { type: string | null; numero: string | null; dateDelivrance: string | null; dateExpiration: string | null; etabliePar: string | null } | null;
  };
  intervenants: { role: string; nom: string; pourcentage: number | null; pouvoir: string | null }[];
  bancaires: { banque: string | null; agence: string | null; numero: string | null; iban: string | null }[];
  profil: {
    dateEvaluation: string | null;
    profil: string | null;
    horizon: string | null;
    aversionRisque: string | null;
    objectif: string | null;
    connaissance: string | null;
    placements: string | null;
  } | null;
  mandat: { convention: string | null; debut: string | null; profil: string | null };
  tarifs: TarifCompte[];
  positions: { code: string; isin: string | null; libelle: string; typeTitre: string | null; nominal: number | null; quantite: number; nantie: number }[];
}

const documentCompte = (idCompte: number, modele: ModeleDocumentCompte) => `/comptes/${idCompte}/editions/${modele}`;
/** Aperçu : annonce l'exemplaire du prochain tirage, sans le compter. */
export const apercuDocumentCompte = (idCompte: number, modele: ModeleDocumentCompte) => appel<DocumentCompte>(documentCompte(idCompte, modele));
/** Tirage tracé à l'historique du compte : le premier est l'original, les suivants des duplicatas. */
export const tirerDocumentCompte = (idCompte: number, modele: ModeleDocumentCompte) =>
  appel<DocumentCompte>(documentCompte(idCompte, modele), { methode: 'POST' });

/** Aperçu du reçu : annonce l'exemplaire du prochain tirage, sans le compter. */
export const apercuRecuMouvementEspeces = (id: number) => appel<RecuMouvement>(`/mouvements-especes/${id}/recu`);
/** Tirage du reçu, tracé à l'historique : le premier est l'original, les suivants des duplicatas. */
export const tirerRecuMouvementEspeces = (id: number) => appel<RecuMouvement>(`/mouvements-especes/${id}/recu`, { methode: 'POST' });
