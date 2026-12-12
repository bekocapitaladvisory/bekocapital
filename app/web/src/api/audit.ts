export interface EvenementAudit {
  id: number;
  survenuLe: string;
  login: string | null;
  action: string;
  entite: string | null;
  idEntite: number | null;
  dateSeance: string | null;
  detail: string | null;
  atlantis: boolean;
}

export interface Connexion {
  id: number;
  dateConnexion: string;
  login: string | null;
  adresseIp: string | null;
  resultat: string;
  dateDeconnexion: string | null;
}
