import { appel, avecParametres, type Page } from './client';

export const ONGLETS_ORDRE = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'EXECUTEE', 'ANNULEE'] as const;
export type OngletOrdre = (typeof ONGLETS_ORDRE)[number];

export interface CompteBancaireSociete { id: number; numeroCompte: string; iban: string | null; banque: string; compteGeneral: string | null }
export interface RibClient { id: number; banque: string | null; agence: string | null; numeroCompte: string; iban: string | null; usage: string | null }

export interface SaisieOrdre {
  idCompteBancaireEtablissement: number;
  libelle: string;
  dateValeur: string;
  periodeDebut: string | null;
  periodeFin: string | null;
  lignes: { idCompteTitre: number; idCompteBancaireClient: number; montant: number }[];
}

export interface OrdreVirement {
  id: number;
  numero: string;
  statut: OngletOrdre;
  dateOperation: string;
  periodeDebut: string | null;
  periodeFin: string | null;
  montant: number;
  saisiPar: string;
  valideLe: string | null;
  validePar: string | null;
  idCompteBancaire: number;
  banque: string;
  banqueRaison: string;
  compteBancaire: string;
  ibanBancaire: string | null;
  libelle: string | null;
  lignes: number;
  joursAttente: number | null;
  alerteExecution: boolean;
}

export interface LigneOrdreVirement {
  id: number;
  idOperation: number;
  numeroOperation: string;
  statut: string;
  montant: number;
  idCompteTitre: number;
  compte: string;
  client: string | null;
  banque: string | null;
  banqueRaison: string | null;
  agence: string | null;
  rib: string | null;
  iban: string | null;
  niveaux: number;
  niveauxValides: number;
  motifRejet: string | null;
  piece: string | null;
}

export interface FicheOrdreVirement {
  ordre: OrdreVirement & { montantEnLettres: string };
  lignes: LigneOrdreVirement[];
  historique: { le: string; action: string; login: string | null; nom: string | null; detail: Record<string, unknown> | null }[];
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
}

export const optionsOrdresVirement = () =>
  appel<{ seance: { id: number; dateSeance: string } | null; comptesBancaires: CompteBancaireSociete[] }>('/ordres-virement/options');

export const ribsCompteClient = (idCompteTitre: number) =>
  appel<RibClient[]>(avecParametres('/ordres-virement/ribs', { idCompteTitre }));

export const compteursOrdresVirement = () => appel<Record<OngletOrdre, number> & { enRetard: number }>('/ordres-virement/compteurs');

export const listerOrdresVirement = (onglet: OngletOrdre, recherche?: string, pageNum = 1) =>
  appel<Page<OrdreVirement>>(avecParametres('/ordres-virement', { page: pageNum, onglet, recherche }));

export const ficheOrdreVirement = (id: number) => appel<FicheOrdreVirement>(`/ordres-virement/${id}`);

export const saisirOrdreVirement = (corps: SaisieOrdre) =>
  appel<{ id: number; numero: string }>('/ordres-virement', { methode: 'POST', corps });

export const validerOrdreVirement = (id: number) => appel(`/ordres-virement/${id}/validation`, { methode: 'POST' });

export const rejeterOrdreVirement = (id: number, motif: string) =>
  appel(`/ordres-virement/${id}/rejet`, { methode: 'POST', corps: { motif } });

export const annulerOrdreVirement = (id: number, motif: string) =>
  appel(`/ordres-virement/${id}/annulation`, { methode: 'POST', corps: { motif } });

export const executerOrdreVirement = (id: number, dateExecution: string, reference: string | null) =>
  appel(`/ordres-virement/${id}/execution`, { methode: 'POST', corps: { dateExecution, reference } });

export const tracerEditionOrdreVirement = (id: number) => appel(`/ordres-virement/${id}/edition`, { methode: 'POST' });
