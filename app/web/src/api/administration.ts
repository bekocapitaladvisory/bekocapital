export interface Agence {
  id: number;
  code: string;
  libelle: string;
  prefixe: string | null;
  suffixe: string | null;
  longueur: number | null;
  adresse: string | null;
  actif: boolean;
  utilisateurs: number;
}

export interface TypeOperation {
  code: string;
  libelle: string;
  famille: string | null;
}

export interface PolitiqueValidation {
  id: number;
  typeOperation: TypeOperation;
  montantSeuil: number;
  nombreNiveaux: number;
  profilRequis: { code: string; intitule: string } | null;
  dateDebut: string;
  dateFin: string | null;
}

export interface ConfigurationAlerte {
  id: number;
  typeAlerte: string;
  libelle: string | null;
  valeur: number | null;
  typeValeur: string | null;
  alerteClient: boolean;
  actif: boolean;
}

export interface RegleAlerte {
  id: number;
  code: string;
  libelle: string;
  famille: string;
  familleLibelle: string;
  nature: string;
  criticite: string;
  bloquant: boolean;
  version: number;
  dateDebut: string;
  dateFin: string | null;
  actif: boolean;
  montantSeuil: number | null;
  destinataires: string[];
}

export interface ScenarioLabFt {
  id: number;
  code: string;
  libelle: string;
  typeScenario: string;
  montantSeuil: number | null;
  periodeJours: number | null;
  nombreOperations: number | null;
  actif: boolean;
  dateDebut: string;
  dateFin: string | null;
}
