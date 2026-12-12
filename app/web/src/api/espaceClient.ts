import { appel } from './client';

/** Taux résumé d'une commission : null quand le barème a plusieurs tranches. */
export interface TauxCaracteristique { taux: number | null; tranches: number; niveau: 'COMPTE' | 'GROUPE' | 'STANDARD' }

export interface TrancheBareme {
  montantMin: number | null; montantMax: number | null; taux: number | null; frais: number | null; fraisMin: number | null; fraisMax: number | null;
}

/** Espace client à 360° d'un compte (EXF-125 à EXF-133). */
export interface SyntheseCompte {
  date: string;
  indicateurs: {
    soldeEspeces: number; valorisationTitres: number; valorisationGlobale: number; plusValue: number;
    performance: number | null; devise: string; profil: string | null; dateProfil: string | null;
  };
  caracteristiques: {
    dateOuverture: string | null; typeCompte: string | null; nature: string; modeGestion: string | null; nationalite: string | null;
    groupe: string | null; courtage: TauxCaracteristique | null; droitGarde: TauxCaracteristique | null;
    gestionMandat: TauxCaracteristique | null; tva: number;
  };
  especes: {
    solde: number; disponible: number; creditEnAttente: number; debitEnAttente: number; bloque: number; nanti: number; provision: number;
  };
  repartition: { code: string; libelle: string; valorisation: number; poids: number }[];
  lignes: {
    idTitre: number; code: string; libelle: string; isin: string | null; typeTitre: string; classe: string; quantite: number; nantie: number;
    cmp: number | null; cours: number; source: string; interets: number; valorisation: number; cout: number | null; plusValue: number | null;
  }[];
  bareme: { code: string; libelle: string; niveau: 'COMPTE' | 'GROUPE' | 'STANDARD'; periodicite: string | null; tranches: TrancheBareme[] }[];
}

export const syntheseCompte = (id: number) => appel<SyntheseCompte>(`/comptes/${id}/synthese`);
