import { appel, avecParametres, type Page } from './client';

export const STATUTS_ALERTE = ['NOUVELLE', 'AFFECTEE', 'EN_ANALYSE', 'CLASSEE', 'DECLAREE'] as const;
export type StatutAlerte = (typeof STATUTS_ALERTE)[number];
export type DecisionAlerte = 'CLASSEMENT' | 'DECLARATION';

export interface AlerteLabFt {
  id: number;
  date: string;
  type: string;
  typeLibelle: string;
  libelle: string | null;
  statut: StatutAlerte;
  typeObjet: string | null;
  idObjet: number | null;
  objet: string | null;
  idClient: number | null;
  codeClient: string | null;
  nomClient: string | null;
  idAffecte: number | null;
  affecteA: string | null;
  aMoi: boolean;
  clotureeLe: string | null;
  reprise: boolean;
  scenario: string | null;
}

export interface FicheAlerte {
  alerte: AlerteLabFt & {
    description: string | null;
    idSeance: number | null;
    dateSeance: string | null;
    libelleScenario: string | null;
    seuil: number | null;
    periodeJours: number | null;
    nombreOperations: number | null;
    clientVisible: boolean;
    ppe: boolean;
  };
  operation: {
    numero: string; type: string; libelleType: string; sens: string | null; montant: number; devise: string | null;
    dateOperation: string; statut: string; libelle: string | null; compte: string; modeReglement: string | null; origineFonds: string | null;
  } | null;
  dossier: {
    id: number; action: 'AFFECTATION' | 'ANALYSE' | 'PIECE' | 'DECISION' | 'REOUVERTURE'; commentaire: string | null;
    decision: DecisionAlerte | null; idDocument: number | null; le: string; login: string; nom: string;
  }[];
  autresAlertes: { lignes: { id: number; date: string; typeLibelle: string; statut: StatutAlerte }[]; total: number };
}

export interface CompteursAlertes {
  statuts: Record<StatutAlerte, number>;
  ouvertes: number;
  aMoi: number;
  sansObjet: number;
}

export interface OptionsAlertes {
  types: { code: string; libelle: string }[];
  traiteurs: { id: number; login: string; nom: string }[];
}

export interface FiltreAlertes {
  statut?: StatutAlerte | 'OUVERTES';
  type?: string;
  recherche?: string;
  du?: string;
  au?: string;
  aMoi?: boolean;
  sansObjet?: boolean;
  reprises?: boolean;
}

const drapeaux = (f: FiltreAlertes) => ({
  ...f,
  aMoi: f.aMoi ? 1 : undefined,
  sansObjet: f.sansObjet ? 1 : undefined,
  reprises: f.reprises === undefined ? undefined : f.reprises ? 1 : 0,
});

export const compteursAlertes = () => appel<CompteursAlertes>('/conformite/alertes/compteurs');
export const optionsAlertes = () => appel<OptionsAlertes>('/conformite/alertes/options');
export const listerAlertes = (f: FiltreAlertes, page: number) =>
  appel<Page<AlerteLabFt> & { total: number }>(avecParametres('/conformite/alertes', { ...drapeaux(f), page }));
export const alertesAClasser = (f: FiltreAlertes) =>
  appel<{ ids: number[]; tronque: boolean }>(avecParametres('/conformite/alertes/a-classer', drapeaux(f)));
export const ficheAlerte = (id: number) => appel<FicheAlerte>(`/conformite/alertes/${id}`);

export const affecterAlerte = (id: number, idUtilisateur: number, commentaire: string | null) =>
  appel<{ statut: StatutAlerte }>(`/conformite/alertes/${id}/affecter`, { methode: 'POST', corps: { idUtilisateur, commentaire } });
export const analyserAlerte = (id: number, note: string) =>
  appel<{ statut: StatutAlerte }>(`/conformite/alertes/${id}/analyser`, { methode: 'POST', corps: { note } });
export const deciderAlerte = (id: number, decision: DecisionAlerte, motif: string) =>
  appel<{ statut: StatutAlerte }>(`/conformite/alertes/${id}/decider`, { methode: 'POST', corps: { decision, motif } });
export const rouvrirAlerte = (id: number, motif: string) =>
  appel<{ statut: StatutAlerte }>(`/conformite/alertes/${id}/rouvrir`, { methode: 'POST', corps: { motif } });
export const classerAlertes = (ids: number[], motif: string) =>
  appel<{ classees: number }>('/conformite/alertes/classer', { methode: 'POST', corps: { ids, motif } });
