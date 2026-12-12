import { appel, avecParametres } from './client';

export interface Identification {
  id: number;
  raisonSociale: string;
  formeJuridique: string | null;
  numeroAgrement: string | null;
  dateAgrement: string | null;
  codeDepositaire: string | null;
  codeSociete: string | null;
  rccm: string | null;
  capitalSocial: number | null;
  adresse: string | null;
  adressePostale: string | null;
  ville: string | null;
  telephones: string | null;
  email: string | null;
  siteWeb: string | null;
  idMarche: number | null;
  deviseSysteme: string;
  libelleDevise: string;
}

export type SaisieIdentification = Omit<Identification, 'id' | 'deviseSysteme' | 'libelleDevise'>;

export interface OptionsSdb {
  marches: { id: number; code: string; libelle: string; actif: boolean }[];
  formesJuridiques: { code: string; libelle: string }[];
  banques: { id: number; code: string; libelle: string }[];
  devises: { code: string; libelle: string }[];
  comptesGeneraux: { id: number; numero: string; libelle: string }[];
  utilisateurs: { id: number; login: string; nom: string }[];
  modesGestion: { code: string; libelle: string }[];
}

/** Banque de la liste des sociétés et son compte de trésorerie en vigueur (Q-41). */
export interface BanqueTresorerie {
  id: number;
  code: string;
  libelle: string;
  sigle: string | null;
  actif: boolean;
  idCompteGeneral: number | null;
  compteGeneral: string | null;
  libelleCompte: string | null;
  depuis: string | null;
}

export interface Personne {
  id: number;
  nom: string;
  prenom: string | null;
  fonction: string | null;
  idUtilisateur: number | null;
  login: string | null;
  actif: boolean;
}
export type SaisiePersonne = Pick<Personne, 'nom' | 'prenom' | 'fonction' | 'idUtilisateur'>;

export interface GroupeClient {
  id: number;
  code: string;
  libelle: string;
  modeGestion: string | null;
  typePersonne: 'PP' | 'PM' | null;
  actif: boolean;
  clients: number;
  comptes: number;
  apporteurs: number;
}
export type SaisieGroupe = Pick<GroupeClient, 'libelle' | 'modeGestion' | 'typePersonne'>;

export type Periodicite = 'A_L_EXECUTION' | 'MENSUELLE' | 'TRIMESTRIELLE' | 'SEMESTRIELLE' | 'ANNUELLE';
export const PERIODICITES: { code: Periodicite; libelle: string }[] = [
  { code: 'A_L_EXECUTION', libelle: 'À l’exécution' },
  { code: 'MENSUELLE', libelle: 'Mensuelle' },
  { code: 'TRIMESTRIELLE', libelle: 'Trimestrielle' },
  { code: 'SEMESTRIELLE', libelle: 'Semestrielle' },
  { code: 'ANNUELLE', libelle: 'Annuelle' },
];

export interface Tranche {
  montantMin: number | null;
  montantMax: number | null;
  taux: number | null;
  frais: number | null;
  fraisMin: number | null;
  fraisMax: number | null;
}

export interface VersionBareme {
  dateDebut: string;
  dateFin: string | null;
  periodicite: Periodicite | null;
  tranches: Tranche[];
}

export interface CommissionBareme {
  id: number;
  code: string;
  libelle: string;
  modeCalcul: 'TAUX' | 'FRAIS' | 'TAUX_OU_FRAIS';
  actif: boolean;
  enVigueur: VersionBareme | null;
  aVenir: VersionBareme[];
  passees: VersionBareme[];
  standard: VersionBareme | null;
}

export const optionsSdb = () => appel<OptionsSdb>('/sdb/options');
export const lireIdentification = () => appel<Identification>('/sdb/identification');
export const modifierIdentification = (s: SaisieIdentification) => appel('/sdb/identification', { methode: 'PUT', corps: s });

export const listerBanquesTresorerie = () => appel<BanqueTresorerie[]>('/sdb/banques');
export const affecterCompteBanque = (idBanque: number, idCompteGeneral: number) =>
  appel(`/sdb/banques/${idBanque}`, { methode: 'PUT', corps: { idCompteGeneral } });

export const listerPersonnel = () => appel<Personne[]>('/sdb/personnel');
export const creerPersonne = (s: SaisiePersonne) => appel<{ id: number }>('/sdb/personnel', { corps: s });
export const modifierPersonne = (id: number, s: SaisiePersonne & { actif: boolean }) => appel(`/sdb/personnel/${id}`, { methode: 'PUT', corps: s });

export const listerGroupes = () => appel<GroupeClient[]>('/sdb/groupes');
export const creerGroupe = (s: SaisieGroupe & { code: string }) => appel<{ id: number }>('/sdb/groupes', { corps: s });
export const modifierGroupe = (id: number, s: SaisieGroupe & { actif: boolean }) => appel(`/sdb/groupes/${id}`, { methode: 'PUT', corps: s });

export const listerBaremes = (groupe?: number) =>
  appel<{ aujourdhui: string; commissions: CommissionBareme[] }>(avecParametres('/sdb/baremes', { groupe }));
export const programmerBareme = (s: {
  idGroupe: number | null;
  idTypeCommission: number;
  dateDebut: string;
  periodicite: Periodicite;
  tranches: Tranche[];
}) => appel('/sdb/baremes', { corps: s });
export const annulerProgrammation = (s: { idGroupe: number | null; idTypeCommission: number; dateEffet: string }) =>
  appel('/sdb/baremes/annulation', { corps: s });
