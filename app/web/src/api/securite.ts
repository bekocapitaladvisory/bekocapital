export interface DroitProfil {
  code: string;
  codeParent: string | null;
  libelle: string;
  module: string | null;
  regroupement: boolean;
  autorise: boolean;
}

export interface Moi {
  login: string;
  nom: string;
  prenom: string | null;
  doitChangerMotDePasse: boolean;
  profils: string[];
  fonctionnalites: string[];
}

export interface AffectationProfil {
  idAffectation: number;
  code: string;
  intitule: string;
  dateDebut: string;
  dateFin: string | null;
}

export interface Utilisateur {
  id: number;
  login: string;
  nom: string;
  prenom: string | null;
  email: string | null;
  fonction: string | null;
  actif: boolean;
  doitChangerMotDePasse: boolean;
  aUnMotDePasse: boolean;
  derniereConnexion: string | null;
  profils: AffectationProfil[];
  agence: { id: number; code: string; libelle: string } | null;
}

export interface Profil {
  id: number;
  code: string;
  intitule: string;
  description: string | null;
}
