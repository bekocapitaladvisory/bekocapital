import { appel, avecParametres, telecharger } from './client';

export type PerimetreSdb = 'CONSERVATION' | 'PROPRE' | 'NON_DEPOSITAIRE';
export type SourceCours = 'COURS' | 'THEORIQUE' | 'SOUSCRIPTION' | 'NOMINAL';

export const PERIMETRES_SDB: { code: PerimetreSdb; libelle: string; aide: string }[] = [
  { code: 'CONSERVATION', libelle: 'Titres conservés', aide: 'Tous les comptes tenus par la société, hors non dépositaires (RGM-018)' },
  { code: 'PROPRE', libelle: 'Compte propre', aide: 'Les comptes propres de la société' },
  { code: 'NON_DEPOSITAIRE', libelle: 'Non dépositaires', aide: 'Opérations pour des tiers dont les titres sont conservés ailleurs' },
];

export interface LigneSdb {
  idTitre: number;
  code: string;
  isin: string | null;
  libelle: string;
  typeTitre: string;
  quantite: number;
  disponible: number;
  nantie: number;
  comptes: number;
  valeurNominale: number | null;
  nominalOrigine: number | null;
  montant: number;
  cours: number;
  source: SourceCours;
  dateCours: string | null;
  interets: number;
  valorisation: number;
  poids: number;
}

export interface GroupeSdb {
  code: 'ACTIONS' | 'OBLIGATIONS' | 'BONS' | 'AUTRES';
  libelle: string;
  lignes: LigneSdb[];
  montant: number;
  interets: number;
  valorisation: number;
  poids: number;
}

export interface PortefeuilleSdb {
  aujourdhui: string;
  reglement: string;
  perimetre: PerimetreSdb;
  total: { lignes: number; montant: number; interets: number; valorisation: number };
  groupes: GroupeSdb[];
  echus: { idTitre: number; code: string; libelle: string; quantite: number; comptes: number; dateFin: string | null }[];
}

export interface ExtraitTitre {
  titre: { id: number; code: string; isin: string | null; libelle: string; typeTitre: string; valeurNominale: number | null };
  detenteurs: {
    idCompte: number;
    numero: string;
    intitule: string | null;
    categorie: string;
    idClient: number | null;
    client: string | null;
    quantite: number;
    disponible: number;
    nantie: number;
  }[];
  masques: { comptes: number; quantite: number };
  mouvements: {
    id: number;
    dateValeur: string;
    operation: string;
    typeOperation: string;
    idCompte: number;
    compte: string;
    sens: 'DEBIT' | 'CREDIT';
    quantite: number;
    prixUnitaire: number | null;
  }[];
}

export const lirePortefeuilleSdb = (perimetre: PerimetreSdb) =>
  appel<PortefeuilleSdb>(avecParametres('/portefeuille-sdb', { perimetre }));

export const lireExtraitTitre = (idTitre: number, perimetre: PerimetreSdb) =>
  appel<ExtraitTitre>(avecParametres(`/portefeuille-sdb/titres/${idTitre}`, { perimetre }));

export const exporterPortefeuilleSdb = (perimetre: PerimetreSdb) => telecharger(avecParametres('/portefeuille-sdb/export', { perimetre }));
