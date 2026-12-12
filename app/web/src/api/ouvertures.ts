import { appel, avecParametres, type Page } from './client';
import type { PieceExigee, TypeDocument } from './documents';

export const ONGLETS_OUVERTURE = ['EN_ATTENTE', 'EN_VALIDATION', 'ETUDIEE', 'AJOURNEE', 'REJETEE', 'ACCEPTEE', 'ANNULEE'] as const;
export type OngletOuverture = (typeof ONGLETS_OUVERTURE)[number];
export type ModeOuverture = 'PP' | 'PM' | 'EXISTANT';
export type AvisOuverture = 'FAVORABLE' | 'AJOURNE' | 'DEFAVORABLE';

export interface SaisieOuverture {
  mode: ModeOuverture;
  idClient: number | null;
  client: {
    idTypeClient: number | null;
    categorieClient: string | null;
    physique: {
      civilite: string | null; nom: string; prenom: string | null; dateNaissance: string | null; lieuNaissance: string | null;
      nationalite: string | null; situationMatrimoniale: string | null; niu: string | null;
    } | null;
    morale: {
      raisonSociale: string; formeJuridique: string | null; rccm: string | null; numeroContribuable: string | null; niu: string | null;
      dateCreation: string | null; nationalite: string | null;
    } | null;
    adresse: string | null;
    idPays: number | null;
    telephone: string | null;
    email: string | null;
    piece: { type: string | null; numero: string | null; dateDelivrance: string | null; dateExpiration: string | null; etabliePar: string | null } | null;
    ppe: boolean;
    fonctionPpe: string | null;
    prochePpe: boolean;
    origineFonds: string | null;
    trancheRevenu: string | null;
    typeProfession: string | null;
    profession: string | null;
    employeur: string | null;
    secteurActivite: string | null;
  } | null;
  compte: {
    intitule: string | null; typeCompte: string | null; idCategorieCompte: number | null; idAgence: number | null;
    idGroupeClient: number | null; modeGestion: string | null; idGestionnaire: number | null; idApporteur: number | null;
    comptePersonnel: boolean; compteSensible: boolean; numeroConvention: string | null; modeEnvoiAvis: string | null;
    langueCorrespondance: string | null; origineFonds: string | null; montantOuverture: number | null; observation: string | null;
  };
  comptesBancaires: { idBanque: number; agence: string | null; numeroCompte: string; iban: string | null }[];
  profil: {
    niveauConnaissance: string | null; horizonPlacement: string | null; aversionRisque: string | null;
    objectifInvestissement: string | null; tranchePatrimoine: string | null; typesPlacement: string[]; profilResultat: string | null;
  };
  bareme: TauxOuverture;
}

export interface TauxOuverture {
  tauxCourtage: number | null;
  tauxDroitGarde: number | null;
  tauxGestion: number | null;
}

export interface DemandeOuverture {
  id: number;
  numero: string;
  dateDemande: string;
  statut: OngletOuverture;
  mode: ModeOuverture | null;
  idClient: number;
  numeroClient: string;
  client: string;
  typePersonne: 'PP' | 'PM';
  typeClient: string | null;
  typeCompte: string | null;
  intitule: string | null;
  tauxCourtage: number | null;
  tauxDroitGarde: number | null;
  tauxGestion: number | null;
  modeGestion: string | null;
  telephone: string | null;
  email: string | null;
  compte: string | null;
  idCompteTitre: number | null;
  saisiPar: string;
  atlantis: boolean;
  dernierAvis: string | null;
}

export interface FicheOuverture {
  demande: {
    id: number; numero: string; dateDemande: string; statut: OngletOuverture; mode: ModeOuverture | null; idClient: number;
    numeroClient: string; nomClient: string; typePersonne: 'PP' | 'PM'; statutClient: string; saisiPar: string; saisiLe: string;
    envoyePar: string | null; envoyeLe: string | null; validePar: string | null; valideLe: string | null;
    idCompteTitre: number | null; compte: string | null; atlantis: boolean;
  };
  saisie: SaisieOuverture;
  avis: { niveau: number; avis: AvisOuverture; observation: string | null; par: string; nomPar: string; le: string }[];
  manquants: string[];
  /** Pièces exigées (RGM-025) et leur état. */
  pieces: PieceExigee[];
  refus: { etude: string | null; validation: string | null };
}

type Option = { id: number; code?: string; libelle: string };

export interface OptionsOuverture {
  typesClient: (Option & { code: string; typePersonne: 'PP' | 'PM' })[];
  categoriesCompte: (Option & { code: string; prefixe: string | null })[];
  groupes: Option[];
  agences: Option[];
  gestionnaires: (Option & { login: string })[];
  apporteurs: Option[];
  banques: Option[];
  pays: (Option & { code: string })[];
  listes: Record<string, { code: string; libelle: string }[]>;
  tauxApplicables: { standard: TauxOuverture; groupes: Record<string, TauxOuverture> };
  typesDocument: TypeDocument[];
  /** Pièces obligatoires (RGM-025) : pour toutes les personnes ou tous les comptes quand le type est nul. */
  piecesExigees: { idTypeDocument: number; typeDocument: string; typePersonne: 'PP' | 'PM' | null; typeCompte: string | null }[];
}

export const listerOuvertures = (onglet: OngletOuverture, recherche?: string, pageNum = 1) =>
  appel<Page<DemandeOuverture>>(avecParametres('/ouvertures', { page: pageNum, onglet, recherche }));
export const compteursOuvertures = () => appel<Record<OngletOuverture, number>>('/ouvertures/compteurs');
export const optionsOuverture = () => appel<OptionsOuverture>('/ouvertures/options');
export const clientsOuverture = (recherche: string) =>
  appel<{ id: number; numero: string; nom: string; typePersonne: 'PP' | 'PM'; statut: string; comptes: number }[]>(
    avecParametres('/ouvertures/clients', { recherche }),
  );
export const ficheOuverture = (id: number) => appel<FicheOuverture>(`/ouvertures/${id}`);

type Resultat = { id: number; numero: string };
export const creerOuverture = (s: SaisieOuverture) => appel<Resultat>('/ouvertures', { corps: s });
export const modifierOuverture = (id: number, s: SaisieOuverture) => appel<Resultat>(`/ouvertures/${id}`, { methode: 'PUT', corps: s });
export const envoyerOuverture = (id: number) => appel<Resultat>(`/ouvertures/${id}/envoyer`, { methode: 'POST' });
export const envoyerToutesOuvertures = () =>
  appel<{ envoyees: string[]; incompletes: { numero: string; manquants: string[] }[] }>('/ouvertures/envoyer-tout', { methode: 'POST' });
export const avisOuverture = (id: number, avis: AvisOuverture, observation: string | null) =>
  appel<Resultat>(`/ouvertures/${id}/avis`, { corps: { avis, observation } });
export const validerOuverture = (id: number) =>
  appel<Resultat & { compte: string; idCompteTitre: number }>(`/ouvertures/${id}/valider`, { methode: 'POST' });
export const annulerOuverture = (id: number) => appel<Resultat>(`/ouvertures/${id}/annuler`, { methode: 'POST' });
