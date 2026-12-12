export interface ClientResume {
  id: number;
  numero: string;
  nom: string;
  typePersonne: 'PP' | 'PM';
  typeClient: string | null;
  statut: string;
  ppe: boolean;
  comptes: string | null;
  soldeEspeces: number;
}

export interface CompteResume {
  id: number;
  numero: string;
  intitule: string | null;
  typeCompte: string | null;
  categorie: string;
  statut: string;
  dateOuverture: string | null;
  sensible: boolean;
  idClient: number | null;
  numeroClient: string | null;
  client: string | null;
  soldeEspeces: number;
  lignesTitres: number;
}

export interface FicheClient {
  id: number;
  numero: string;
  nom: string;
  typePersonne: 'PP' | 'PM';
  typeClient: string | null;
  categorie: string | null;
  groupe: string | null;
  zone: string | null;
  resident: boolean | null;
  paysResidence: string | null;
  commercial: string | null;
  statut: string;
  memo: string | null;
  creeLe: string;
  personnePhysique: {
    civilite: string | null;
    nom: string;
    prenom: string | null;
    nomJeuneFille: string | null;
    dateNaissance: string | null;
    lieuNaissance: string | null;
    nationalite: string | null;
    situationMatrimoniale: string | null;
    regimeMatrimonial: string | null;
    nombreEnfants: number | null;
    niu: string | null;
    langue: string | null;
  } | null;
  personneMorale: {
    raisonSociale: string;
    formeJuridique: string | null;
    rccm: string | null;
    numeroContribuable: string | null;
    niu: string | null;
    dateCreation: string | null;
    nationalite: string | null;
  } | null;
  adresses: { type: string; adresse: string | null; codePostal: string | null; localite: string | null; pays: string | null }[];
  contacts: { type: string; valeur: string; principal: boolean }[];
  pieces: {
    type: string | null;
    numero: string | null;
    dateDelivrance: string | null;
    dateExpiration: string | null;
    etabliePar: string | null;
    statut: string | null;
  }[];
  profession: {
    typeProfession: string | null;
    profession: string | null;
    secteur: string | null;
    fonction: string | null;
    employeur: string | null;
  } | null;
  kyc: {
    ppe: boolean | null;
    fonctionPpe: string | null;
    prochePpe: boolean | null;
    dejaSanctionne: boolean | null;
    categorieFatca: string | null;
    modeEntreeRelation: string | null;
    dateEntreeRelation: string | null;
    dateMajKyc: string | null;
    paysProvenanceFonds: string | null;
    origineFonds: string | null;
    trancheRevenu: string | null;
  } | null;
  comptes: (Omit<CompteResume, 'idClient' | 'numeroClient' | 'client'> & { modeGestion: string | null })[];
  intervenants: { role: string; nom: string; compte: string | null; pourcentage: number | null; dateDebut: string | null; dateFin: string | null }[];
}

export interface CompteEspeces {
  id: number;
  numero: string;
  devise: string;
  statut: string;
  decouvertAutorise: boolean;
  montantDecouvert: number | null;
  solde: number;
  disponible: number;
  bloque: number;
  soldeMouvements: number;
}

export interface Position {
  idTitre: number;
  code: string;
  isin: string | null;
  libelle: string;
  typeTitre: string;
  nominal: number | null;
  quantite: number;
  disponible: number;
  nantie: number;
  cmp: number | null;
  coutAcquisition: number | null;
  quantiteMouvements: number;
  dernierCours: number | null;
  dernierCoursPourcentage: number | null;
  dateCours: string | null;
}

export interface FicheCompte {
  id: number;
  numero: string;
  ancienNumero: string | null;
  intitule: string | null;
  typeCompte: string | null;
  categorie: string;
  segment: string | null;
  agence: string | null;
  modeGestion: string | null;
  gestionnaire: string | null;
  commercial: string | null;
  apporteur: string | null;
  compteDepositaire: string | null;
  conservateur: string | null;
  numeroConvention: string | null;
  conventionLue: boolean;
  modeEnvoiAvis: string | null;
  modeDetention: string | null;
  devise: string;
  consentementPrelevement: boolean;
  statut: string;
  statutLabFt: string | null;
  dateOuverture: string | null;
  dateSuspension: string | null;
  dateCloture: string | null;
  dateDernierDroitGarde: string | null;
  comptePersonnel: boolean;
  sensible: boolean;
  idClient: number | null;
  numeroClient: string | null;
  client: string | null;
  suspensOuverts: number;
  especes: CompteEspeces[];
  positions: Position[];
  blocages: { nature: 'TITRES' | 'ESPECES'; titre: string | null; quantite: number | null; montant: number | null; motif: string | null; origine: string | null; creeLe: string }[];
  bancaires: { banque: string | null; agence: string | null; numero: string | null; iban: string | null; usage: string | null; actif: boolean }[];
}

export interface MouvementTitre {
  id: number;
  dateValeur: string;
  dateSeance: string;
  operation: string;
  codeType: string;
  typeOperation: string;
  libelle: string | null;
  idTitre: number;
  titre: string;
  libelleTitre: string;
  sens: 'DEBIT' | 'CREDIT';
  quantite: number;
  prixUnitaire: number | null;
  quantiteApres: number;
}

export interface MouvementEspeces {
  id: number;
  devise: string;
  dateValeur: string;
  dateSeance: string;
  operation: string;
  codeType: string;
  typeOperation: string;
  libelle: string | null;
  titre: string | null;
  composante: string | null;
  sens: 'DEBIT' | 'CREDIT';
  montant: number;
  soldeApres: number;
}

export interface Modification {
  id: number;
  survenuLe: string;
  login: string | null;
  action: string;
  tableCible: string;
  idLigne: number;
  colonne: string;
  avant: string | null;
  apres: string | null;
  atlantis: boolean;
}
