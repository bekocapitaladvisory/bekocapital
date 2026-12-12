export interface Auteur {
  /** Absent pour la console du serveur. */
  id: number | null;
  login: string;
  idConnexion?: number;
}
