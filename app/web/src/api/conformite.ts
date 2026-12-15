import { appel, avecParametres, ErreurApi, EVENEMENT_ECRITURE, telecharger, type Page } from './client';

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
    decision: DecisionAlerte | null; idDocument: number | null; nomDocument: string | null; tailleDocument: number | null;
    le: string; login: string; nom: string;
  }[];
  autresAlertes: { lignes: { id: number; date: string; typeLibelle: string; statut: StatutAlerte }[]; total: number };
  declaration: { id: number; reference: string; statut: StatutDeclaration; dateDeclaration: string | null } | null;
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

/** Le fichier part tel quel ; son nom et l'observation passent dans l'adresse. */
async function envoyerPiece(chemin: string, fichier: File, observations: string | null) {
  const reponse = await fetch(`/api${avecParametres(chemin, { nomFichier: fichier.name, observations: observations ?? undefined })}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: fichier,
  });
  const contenu = await reponse.json().catch(() => ({}));
  if (!reponse.ok) throw new ErreurApi(reponse.status, contenu.code ?? 'ERREUR', contenu.message ?? 'Erreur inattendue.', contenu.details, contenu);
  window.dispatchEvent(new Event(EVENEMENT_ECRITURE));
  return contenu as { id: number; nom: string };
}

export const verserPieceAlerte = (id: number, fichier: File, observations: string | null) =>
  envoyerPiece(`/conformite/alertes/${id}/pieces`, fichier, observations);
/** Pièces des alertes et des déclarations : servies par la conformité seule. */
export const telechargerPieceConformite = (idDocument: number) => telecharger(`/conformite/documents/${idDocument}/fichier`);
export const urlPieceConformite = (idDocument: number) => `/api/conformite/documents/${idDocument}/fichier?apercu=1`;

// Déclarations de soupçon (ANIF) -----------------------------------------------------------------------------

export const STATUTS_DECLARATION = ['BROUILLON', 'TRANSMISE', 'ANNULEE'] as const;
export type StatutDeclaration = (typeof STATUTS_DECLARATION)[number];
export const EXPOSE_MIN = 50;

export interface DeclarationSoupcon {
  id: number;
  reference: string;
  statut: StatutDeclaration;
  autorite: string;
  dateDeclaration: string | null;
  idAlerte: number | null;
  typeAlerte: string | null;
  creeLe: string;
  creePar: string | null;
  declarePar: string | null;
  idDocument: number | null;
  idClient: number;
  codeClient: string;
  nomClient: string;
}

export interface FicheDeclaration {
  declaration: DeclarationSoupcon & { expose: string | null; typePersonne: 'PP' | 'PM'; loginDeclarePar: string | null };
  identite: {
    dateNaissance: string | null; lieuNaissance: string | null; nationalite: string | null; raisonSociale: string | null; rccm: string | null;
    profession: string | null; fonction: string | null; ppe: boolean; procheP: boolean; fonctionPpe: string | null;
    piece: string | null; adresse: string | null; comptes: string | null;
  };
  operations: {
    numero: string; type: string; date: string; montant: number | null; devise: string | null; compte: string | null;
    libelle: string | null; modeReglement: string | null; origineFonds: string | null;
  }[];
  autresAlertes: { id: number; date: string; type: string; statut: string }[];
  pieces: { id: number; nom: string; taille: number; observations: string | null; deposeLe: string; deposePar: string | null }[];
}

export const compteursDeclarations = () => appel<Record<StatutDeclaration, number>>('/conformite/declarations/compteurs');
export const listerDeclarations = (f: { page: number; statut?: StatutDeclaration; recherche?: string }) =>
  appel<Page<DeclarationSoupcon>>(avecParametres('/conformite/declarations', { page: f.page, statut: f.statut, recherche: f.recherche }));
export const ficheDeclaration = (id: number) => appel<FicheDeclaration>(`/conformite/declarations/${id}`);
export const urlFicheDeclaration = (id: number) => `/api/conformite/declarations/${id}/fiche`;
export const redigerDeclaration = (id: number, expose: string) =>
  appel<{ id: number }>(`/conformite/declarations/${id}`, { methode: 'PUT', corps: { expose } });
export const transmettreDeclaration = (id: number, dateDeclaration: string) =>
  appel<{ id: number }>(`/conformite/declarations/${id}/transmettre`, { methode: 'POST', corps: { dateDeclaration } });
export const annulerDeclaration = (id: number, motif: string) =>
  appel<{ id: number }>(`/conformite/declarations/${id}/annuler`, { methode: 'POST', corps: { motif } });
export const verserPieceDeclaration = (id: number, fichier: File, observations: string | null) =>
  envoyerPiece(`/conformite/declarations/${id}/pieces`, fichier, observations);
export const classerAlertes = (ids: number[], motif: string) =>
  appel<{ classees: number }>('/conformite/alertes/classer', { methode: 'POST', corps: { ids, motif } });

// Surveillance des clients et interdiction d'opérer (Q-92)

interface MesureClient {
  id: number;
  dateDebut: string;
  dateFin: string | null;
  motif: string | null;
  enCours: boolean;
  idClient: number;
  codeClient: string;
  nomClient: string;
  typePersonne: 'PP' | 'PM';
  decideLe: string;
  decidePar: string | null;
}
export interface Surveillance extends MesureClient { alertes: number }
export interface Interdiction extends MesureClient { typeOperation: string | null; typeLibelle: string | null }
export interface CompteursVigilance {
  surveillances: number;
  interdits: number;
  jourDeReference: string;
  aExaminer: number;
  dernierFiltrage: string | null;
}
export interface FiltreMesures { enCours?: boolean; recherche?: string }
export interface ClientChoisi { id: number; code: string; nom: string }
export interface SaisieMesure { idClient: number; dateDebut: string | null; dateFin: string | null; motif: string }

const mesures = (f: FiltreMesures, page: number) => ({ page, recherche: f.recherche, enCours: f.enCours === false ? 0 : undefined });
interface MesureEnCours { id: number; dateDebut: string; dateFin: string | null; motif: string | null }
export interface MesuresClient {
  surveillance: MesureEnCours | null;
  interdictions: (MesureEnCours & { typeLibelle: string | null })[];
  correspondancesAExaminer: number;
}
export const mesuresClient = (idClient: number) => appel<MesuresClient>(`/conformite/clients/${idClient}/mesures`);
export const compteursVigilance = () => appel<CompteursVigilance>('/conformite/surveillance/compteurs');
export const typesInterdisables = () => appel<{ code: string; libelle: string; famille: string }[]>('/conformite/surveillance/types');
export const chercherClientsConformite = (recherche: string) =>
  appel<ClientChoisi[]>(avecParametres('/conformite/clients', { recherche: recherche || undefined }));
export const listerSurveillances = (f: FiltreMesures, page: number) => appel<Page<Surveillance>>(avecParametres('/conformite/surveillances', mesures(f, page)));
export const listerInterdictions = (f: FiltreMesures, page: number) => appel<Page<Interdiction>>(avecParametres('/conformite/interdictions', mesures(f, page)));
export const placerSousSurveillance = (s: SaisieMesure) => appel<{ id: number }>('/conformite/surveillances', { methode: 'POST', corps: s });
export const interdireClient = (s: SaisieMesure & { types: string[] }) => appel<{ ids: number[] }>('/conformite/interdictions', { methode: 'POST', corps: s });
export interface Initie {
  id: number;
  idClient: number | null;
  codeClient: string;
  nomClient: string;
  idTitre: number;
  codeTitre: string;
  titre: string;
  fonction: string | null;
  dateDebut: string;
  dateFin: string | null;
  enVigueur: boolean;
  creeLe: string;
  creePar: string | null;
}
export const listerInities = (enCours: boolean, recherche?: string) =>
  appel<Initie[]>(avecParametres('/conformite/inities', { enCours: enCours ? '1' : '0', recherche }));
export const titresInities = (recherche: string) =>
  appel<{ id: number; code: string; libelle: string }[]>(avecParametres('/conformite/inities/titres', { recherche: recherche || undefined }));
export const inscrireInitie = (s: { idClient: number; idTitre: number; fonction: string | null; dateDebut: string; dateFin: string | null }) =>
  appel<{ id: number }>('/conformite/inities', { methode: 'POST', corps: s });
export const terminerInitie = (id: number, dateFin: string, motif: string) =>
  appel<{ id: number }>(`/conformite/inities/${id}/terminer`, { methode: 'POST', corps: { dateFin, motif } });
export const leverMesure = (mesure: 'surveillances' | 'interdictions', id: number, motif: string) =>
  appel<{ id: number; retiree: boolean; dateFin: string | null }>(`/conformite/${mesure}/${id}/lever`, { methode: 'POST', corps: { motif } });

// Listes PPE, de sanctions et internes ; pays, fonctions et secteurs à risque ; filtrage des noms

export const TYPES_LISTE = ['SANCTION', 'PPE', 'INTERNE'] as const;
export type TypeListe = (typeof TYPES_LISTE)[number];
export const TYPES_ELEMENT = ['PAYS', 'FONCTION', 'SECTEUR_ACTIVITE'] as const;
export type TypeElement = (typeof TYPES_ELEMENT)[number];
export type DecisionCorrespondance = 'CONFIRMEE' | 'ECARTEE';

export interface ListeLabFt {
  id: number;
  code: string;
  libelle: string;
  type: TypeListe;
  source: string | null;
  dateVersion: string;
  actif: boolean;
  inscrits: number;
  lignes: number;
  versions: number;
}
export interface SaisieInscrit {
  type: 'PP' | 'PM';
  nom: string;
  autresNoms: string | null;
  datesNaissance: string | null;
  lieuNaissance: string | null;
  typePiece: string | null;
  numeroPiece: string | null;
  idPays: number | null;
  profession: string | null;
  reference: string | null;
  dateInscription: string | null;
  commentaire: string | null;
}
export interface Inscrit extends SaisieInscrit { id: number; pays: string | null; dateRadiation: string | null; correspondances: number }
export interface BilanFiltrage { clients: number; inscrits: number; signales: number; correspondances: number }
export interface ElementRisque {
  id: number;
  type: TypeElement;
  idPays: number | null;
  pays: string | null;
  codePays: string | null;
  valeur: string | null;
  valeurLibelle: string | null;
  cause: string;
  dateDebut: string;
  dateFin: string | null;
  enVigueur: boolean;
  clients: number;
}
export interface OptionsElements {
  pays: { id: number; libelle: string; code: string | null; gafi: boolean | null }[];
  fonctions: { code: string; libelle: string }[];
  secteurs: { code: string; libelle: string }[];
}
export interface Correspondance {
  id: number;
  score: number;
  decision: DecisionCorrespondance | 'EN_ATTENTE';
  commentaire: string | null;
  decideLe: string | null;
  decidePar: string | null;
  dateFiltrage: string;
  declencheur: string;
  idClient: number;
  codeClient: string;
  typePersonne: 'PP' | 'PM';
  nomClient: string;
  dateNaissanceClient: string | null;
  lieuNaissanceClient: string | null;
  nationaliteClient: string | null;
  idEntree: number;
  nomInscrit: string;
  autresNoms: string | null;
  datesNaissance: string | null;
  lieuNaissance: string | null;
  paysInscrit: string | null;
  profession: string | null;
  reference: string | null;
  dateInscription: string | null;
  codeListe: string;
  libelleListe: string;
  typeListe: TypeListe;
}
export interface Filtrage {
  id: number;
  date: string;
  declencheur: string;
  resultat: string;
  fournisseur: string | null;
  effectuePar: string | null;
  idClient: number;
  codeClient: string;
  nomClient: string;
  correspondances: number;
}

export const listerListes = () => appel<ListeLabFt[]>('/conformite/listes');
export const creerListe = (s: { code: string; libelle: string; type: TypeListe; source: string | null; dateVersion: string }) =>
  appel<{ id: number }>('/conformite/listes', { methode: 'POST', corps: s });
export const modifierListe = (id: number, s: { libelle: string; source: string | null; actif: boolean }) =>
  appel<{ id: number; filtrage: BilanFiltrage | null }>(`/conformite/listes/${id}`, { methode: 'PUT', corps: s });
export const importerVersionListe = (id: number, s: { dateVersion: string; contenu: string; nomFichier: string }) =>
  appel<{ id: number; inscrits: number; filtrage: BilanFiltrage }>(`/conformite/listes/${id}/versions`, { methode: 'POST', corps: s });
export const listerInscrits = (idListe: number, f: { recherche?: string; radiees?: boolean }, page: number) =>
  appel<Page<Inscrit>>(avecParametres(`/conformite/listes/${idListe}/inscrits`, { page, recherche: f.recherche, radiees: f.radiees ? 1 : undefined }));
export const ajouterInscrit = (idListe: number, s: SaisieInscrit) =>
  appel<{ id: number; filtrage: BilanFiltrage | null }>(`/conformite/listes/${idListe}/inscrits`, { methode: 'POST', corps: s });
export const modifierInscrit = (id: number, s: SaisieInscrit) =>
  appel<{ id: number; filtrage: BilanFiltrage | null }>(`/conformite/inscrits/${id}`, { methode: 'PUT', corps: s });
export const radierInscrit = (id: number, date: string, motif: string) =>
  appel<{ id: number }>(`/conformite/inscrits/${id}/radier`, { methode: 'POST', corps: { date, motif } });

export const listerElementsRisque = (enCours: boolean) =>
  appel<ElementRisque[]>(avecParametres('/conformite/elements-risque', { enCours: enCours ? 1 : 0 }));
export const clientsElementRisque = (id: number) =>
  appel<{ id: number; code: string; numero: string; nom: string }[]>(`/conformite/elements-risque/${id}/clients`);
export const optionsElementsRisque = () => appel<OptionsElements>('/conformite/elements-risque/options');
export const ajouterElementRisque = (s: { type: TypeElement; idPays: number | null; valeur: string | null; cause: string; dateDebut: string; dateFin: string | null }) =>
  appel<{ id: number }>('/conformite/elements-risque', { methode: 'POST', corps: s });
export const terminerElementRisque = (id: number, dateFin: string, cause: string) =>
  appel<{ id: number }>(`/conformite/elements-risque/${id}/terminer`, { methode: 'POST', corps: { dateFin, cause } });

export const listerCorrespondances = (f: { decision?: DecisionCorrespondance | 'EN_ATTENTE' | 'DECIDEE'; recherche?: string; idClient?: number }, page: number) =>
  appel<Page<Correspondance>>(avecParametres('/conformite/correspondances', { ...f, page }));
export const deciderCorrespondance = (id: number, decision: DecisionCorrespondance, commentaire: string) =>
  appel<{ id: number; decision: DecisionCorrespondance; mesure: 'INTERDICTION' | 'PPE' | 'SURVEILLANCE' | null }>(
    `/conformite/correspondances/${id}/decider`, { methode: 'POST', corps: { decision, commentaire } });
export const listerFiltrages = (page: number) => appel<Page<Filtrage>>(avecParametres('/conformite/filtrages', { page }));
export const filtrerTousLesClients = () => appel<BilanFiltrage & { alertes: number[] }>('/conformite/filtrages', { methode: 'POST', corps: {} });

export const HISTORIQUES = ['MOINS_VALUES', 'VENTES_RAPIDES', 'ACHATS', 'ESPECES', 'CUMULS'] as const;
export type Historique = (typeof HISTORIQUES)[number];

export interface FiltreHistorique {
  du?: string;
  au?: string;
  recherche?: string;
  montant?: number;
  delai?: number;
  sens?: 'APPORT' | 'RETRAIT';
}

interface LigneOperation {
  id: number;
  numero: string;
  date: string;
  type: string;
  typeLibelle: string;
  idClient: number;
  codeClient: string;
  nomClient: string;
  idCompte: number;
  compte: string;
  devise: string;
  montantBrut: number | null;
  montantNet: number | null;
}

export interface LigneTitres extends LigneOperation {
  idTitre: number;
  codeTitre: string;
  titre: string;
  quantite: number;
  prix: number | null;
  /** Ventes en moins-value. */
  cmp?: number;
  cmpEstime?: boolean;
  resultat?: number;
  /** Ventes rapides. */
  idEntree?: number;
  operationEntree?: string;
  dateEntree?: string;
  natureEntree?: string;
  quantiteEntree?: number;
  jours?: number;
}

export interface LigneEspeces extends LigneOperation {
  sens: 'APPORT' | 'RETRAIT';
  libelle: string | null;
}

export interface CumulEspeces {
  id: number;
  idClient: number;
  codeClient: string;
  nomClient: string;
  devise: string;
  nombreApports: number;
  apports: number;
  nombreRetraits: number;
  retraits: number;
  premiere: string;
  derniere: string;
}

export type LigneHistorique = LigneTitres | LigneEspeces | CumulEspeces;

export const parametresHistoriques = () =>
  appel<{ du: string; au: string; seuil: number | null; delai: number }>('/conformite/historiques/parametres');
export const listerHistorique = (h: Historique, f: FiltreHistorique, page: number) =>
  appel<Page<LigneHistorique> & { du: string; au: string }>(avecParametres(`/conformite/historiques/${h}`, { ...f, page }));
export const exporterHistorique = (h: Historique, f: FiltreHistorique) =>
  telecharger(avecParametres(`/conformite/historiques/${h}/export`, { ...f }));
