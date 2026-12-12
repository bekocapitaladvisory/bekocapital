/** Éléments communs aux fiches d'opérations sur titres : frais, circuit de validation, pièce comptable. */

export interface FraisLu { nature: string; libelle: string; base: number | null; taux: number | null; montant: number }

export interface ValidationLue { possible: { niveau: number; role: string } | null; refus: string | null }

export interface PieceLue { numero: string; journal: string | null }

export const ONGLETS_CIRCUIT = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletCircuit = (typeof ONGLETS_CIRCUIT)[number];

export interface Resultat { id: number; numero: string; statut: string }
