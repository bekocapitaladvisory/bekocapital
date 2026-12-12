import { appel, avecParametres, type Page } from './client';
import type { EtapeValidation } from './echeances';

export const ONGLETS_CAMPAGNES = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletCampagne = (typeof ONGLETS_CAMPAGNES)[number];
export const ETATS_FACTURES = ['A_REGLER', 'REGLEE', 'ANNULEE'] as const;
export type EtatFacture = (typeof ETATS_FACTURES)[number];
export const ETATS_EXONERATIONS = ['EN_ATTENTE', 'VALIDEE', 'ANNULEE'] as const;
export type EtatExoneration = (typeof ETATS_EXONERATIONS)[number];
export const ETATS_AVOIRS = ['EN_ATTENTE', 'REGLEE', 'ANNULEE'] as const;
export type EtatAvoir = (typeof ETATS_AVOIRS)[number];
export type CibleExoneration = 'COMPTE' | 'GROUPE' | 'TITRE' | 'COMPTE_TITRE';

export const LIBELLES_RUBRIQUES: Record<string, string> = {
  COM_CONSERVATION: 'Droits de garde',
  COM_VALORISATION: 'Conservation DCU (ComVal)',
  COM_ACTIF_EN_CONSERVATION: 'Commission sur actifs',
  COM_GSM: 'Gestion sous mandat',
};

export interface CompteursFacturation extends Record<OngletCampagne, number> { A_REGLER: number; EXONERATIONS: number; AVOIRS: number }

export interface SeanceDroits {
  id: number; dateSeance: string; statut: string; calcule: boolean; lignes: number; comptes: number; valorisation: number;
  ht: number; tva: number; total: number; facturees: number;
}

export interface LigneDroitJour {
  id: number; compte: string | null; client: string | null; titre: string; quantite: number; cours: number | null; valorisation: number;
  tauxDroitGarde: number | null; droitGarde: number; tauxComval: number | null; comval: number; tauxComActif: number | null;
  comActif: number; tauxGestion: number | null; gestion: number; tva: number; total: number; facture: string | null;
}

export interface LigneFactureRubrique {
  code: string; libelle: string; base: number | null; taux: number | null; duree: number | null; ht: number; tauxTva: number | null; tva: number;
}

export interface Facture {
  id: number; numero: string; statut: string; exclue: boolean; idCompteTitre: number; compte: string | null; client: string | null;
  dateFacture: string; debut: string; fin: string; valorisation: number | null; ht: number; tva: number; ttc: number;
  modeReglement: string | null; operationReglement: string | null; dateReglement: string | null; campagne: string | null;
  idCampagne: number | null; lignes: LigneFactureRubrique[];
  /** TTC des avoirs validés sur la facture (remboursés ou imputés). */
  avoirs: number;
  avoirEnAttente: boolean;
}

export interface Avoir {
  id: number; numero: string; statut: EtatAvoir; motif: string; saisiPar: string; dateAvoir: string; ht: number; tva: number; ttc: number;
  /** Opération de remboursement ; vide pour un avoir imputé sur une facture à régler. */
  operation: string | null;
  idFacture: number; facture: string; statutFacture: string; compte: string | null; client: string | null;
  lignes: LigneFactureRubrique[];
}

export interface RubriqueCreditable { code: string; libelle: string; tauxTva: number; resteHt: number; resteTva: number }

export interface FactureCalculee {
  idCompteTitre: number; compte: string | null; client: string | null; valorisation: number; ht: number; tva: number; ttc: number;
  lignes: { code: string; base: number | null; taux: number | null; ht: number; tva: number }[];
}

export interface Campagne {
  id: number; numero: string; statut: OngletCampagne; libelle: string | null; debut: string; fin: string; dateFacturation: string;
  ht: number; tva: number; ttc: number; factures: number; reglees: number; saisiPar: string; idOperation: number;
  motifAnnulation: string | null; roleAttendu: string | null;
}

export interface FicheCampagne {
  campagne: Campagne;
  factures: Facture[];
  etapes: EtapeValidation[];
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
}

export interface Exoneration {
  id: number; typeCible: CibleExoneration; statut: EtatExoneration; compte: string | null; groupe: string | null; titre: string | null;
  rubrique: string | null; rubriqueLibelle: string | null; dateDebut: string; dateFin: string | null; motif: string | null;
  saisiPar: string; validePar: string | null; valideLe: string | null;
}

export const compteursFacturation = () => appel<CompteursFacturation>('/facturation/compteurs');

export const droitsJournaliers = () => appel<{
  seances: SeanceDroits[]; enRetard: number; nonFacture: { total: number; depuis: string | null };
}>('/facturation/journalier');

export const detailDroitsSeance = (id: number, pageNum = 1) =>
  appel<Page<LigneDroitJour>>(avecParametres(`/facturation/journalier/${id}`, { page: pageNum }));

export const rattraperDroitsGarde = () =>
  appel<{ seances: number; lignes: number }>('/facturation/journalier/rattraper', { methode: 'POST', corps: {} });

export const listerCampagnes = (onglet: OngletCampagne, recherche?: string, pageNum = 1) =>
  appel<Page<Campagne>>(avecParametres('/facturation/campagnes', { page: pageNum, onglet, recherche }));

export const apercuCampagne = (corps: { debut: string; fin: string }) => appel<{
  debut: string; fin: string; rattrapage: { seances: number; lignes: number }; factures: FactureCalculee[];
  totaux: { factures: number; ht: number; tva: number; ttc: number };
}>('/facturation/apercu', { methode: 'POST', corps });

export const creerCampagne = (corps: { debut: string; fin: string; libelle?: string | null }) =>
  appel<{ id: number; numero: string; factures: number; ttc: number }>('/facturation/campagnes', { methode: 'POST', corps });

export const ficheCampagne = (id: number) => appel<FicheCampagne>(`/facturation/campagnes/${id}`);
export const recalculerCampagne = (id: number) => appel(`/facturation/campagnes/${id}/recalculer`, { methode: 'POST' });
export const validerCampagne = (id: number) =>
  appel<{ statut: string; emises?: number; reglees?: number; aRegler?: number }>(`/facturation/campagnes/${id}/valider`, { methode: 'POST' });
export const rejeterCampagne = (id: number, motif: string) =>
  appel(`/facturation/campagnes/${id}/rejeter`, { methode: 'POST', corps: { motif } });
export const annulerCampagne = (id: number, motif: string) =>
  appel(`/facturation/campagnes/${id}/annuler`, { methode: 'POST', corps: { motif } });

export const listerFactures = (etat: EtatFacture, recherche?: string, pageNum = 1, idCompte?: number) =>
  appel<Page<Facture>>(avecParametres('/facturation/factures', { page: pageNum, etat, recherche, idCompte }));
export const exclureFacture = (id: number, exclue: boolean) =>
  appel(`/facturation/factures/${id}/exclure`, { methode: 'POST', corps: { exclue } });
export const preleverFacture = (id: number) =>
  appel<{ numero: string; operation: string }>(`/facturation/factures/${id}/prelever`, { methode: 'POST', corps: {} });

export const creditableFacture = (id: number) =>
  appel<{ numero: string; statut: string; enAttente: boolean; rubriques: RubriqueCreditable[] }>(`/facturation/factures/${id}/creditable`);
export const saisirAvoir = (idFacture: number, corps: { lignes: { code: string; ht: number }[] | null; motif: string }) =>
  appel<{ id: number; facture: string; ttc: number }>(`/facturation/factures/${idFacture}/avoirs`, { methode: 'POST', corps });
export const listerAvoirs = (statut: EtatAvoir, recherche?: string, pageNum = 1) =>
  appel<Page<Avoir>>(avecParametres('/facturation/avoirs', { page: pageNum, statut, recherche }));
export const validerAvoir = (id: number) =>
  appel<{ numero: string; facture: string; issue: 'REMBOURSE' | 'IMPUTE' | 'FACTURE_ANNULEE'; operation: string | null; ttc: number }>(
    `/facturation/avoirs/${id}/valider`, { methode: 'POST', corps: {} });
export const annulerAvoir = (id: number, motif: string) => appel(`/facturation/avoirs/${id}/annuler`, { methode: 'POST', corps: { motif } });

export const optionsExoneration = () => appel<{
  rubriques: { code: string; libelle: string }[]; groupes: { id: number; code: string; libelle: string }[];
  titres: { id: number; code: string; libelle: string }[];
}>('/facturation/exonerations/options');
export const listerExonerations = (statut: EtatExoneration, pageNum = 1) =>
  appel<Page<Exoneration>>(avecParametres('/facturation/exonerations', { page: pageNum, statut }));
export const saisirExoneration = (corps: {
  typeCible: CibleExoneration; idCompteTitre: number | null; idGroupeClient: number | null; idTitre: number | null;
  codeRubrique: string | null; dateDebut: string; dateFin: string | null; motif: string;
}) => appel('/facturation/exonerations', { methode: 'POST', corps });
export const validerExoneration = (id: number) => appel(`/facturation/exonerations/${id}/valider`, { methode: 'POST', corps: {} });
export const annulerExoneration = (id: number, motif: string) =>
  appel(`/facturation/exonerations/${id}/annuler`, { methode: 'POST', corps: { motif } });
