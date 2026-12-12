/** Écrans livrés mais désactivés ; l'API porte le même drapeau (`app/api/src/config.ts`). */

/** Ordres de virement bancaire (EXF-146) : établis par la comptabilité, pas par le back office (Q-48) ; repris en vague E. */
export const ORDRES_VIREMENT = false;

/** Paiements d'échéance obligataire (EXF-180 à 183) : lot de la vague E avancé en vague C (Q-56). */
export const EVENEMENTS_ECHEANCES = true;
