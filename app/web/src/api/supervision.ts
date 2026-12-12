export interface LotImport {
  id: number;
  reference: string;
  formatCode: string;
  typeFlux: string;
  dateSeance: string;
  nomFichier: string | null;
  lignesAcceptees: number;
  lignesRejetees: number;
  statut: string;
  creeLe: string;
  importePar: string | null;
  validePar: string | null;
}

export interface DetailImport {
  lot: LotImport;
  lignesParStatut: { statut: string; nombre: number }[];
  echantillonRejets: { numeroLigne: number; motif: string | null }[];
}

export interface ExecutionTraitement {
  id: number;
  codeTraitement: string;
  dateSeance: string | null;
  debut: string;
  fin: string | null;
  statut: string;
  lignesTraitees: number | null;
  compteRendu: string | null;
}

export interface FluxPlanifie {
  id: number;
  code: string;
  libelle: string;
  interlocuteur: string | null;
  sens: string;
  frequence: string | null;
  priorite: string | null;
  formatCode: string | null;
  obligatoire: boolean;
  actif: boolean;
}
