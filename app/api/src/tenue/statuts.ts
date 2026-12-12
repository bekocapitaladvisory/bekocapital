/**
 * Statuts dont dépendent les conditions de clôture de séance (RGM-011, RGM-012).
 * Une opération rejetée retourne en saisie (EXF-021) : elle reste en attente.
 */
export const STATUTS_OPERATION_TERMINES = ['VALIDEE', 'ANNULEE'] as const;

/** Ligne de fichier importé refusée au contrôle et pas encore annulée. */
export const STATUT_LIGNE_IMPORT_INVALIDE = 'INVALIDE';

/** Littéral SQL de la liste des statuts terminés ; valeurs fixes du code, jamais saisies. */
export const listeSqlStatutsTermines = STATUTS_OPERATION_TERMINES.map((s) => `N'${s}'`).join(', ');
