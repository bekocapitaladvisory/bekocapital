const TEINTES: Record<string, string> = {
  ADMIN_SYSTEME: 'r-navy',
  EQUIPE_INFORMATIQUE: 'r-navy',
  BACK_OFFICE: 'r-blue',
  MIDDLE_OFFICE: 'r-violet',
  FRONT_OFFICE: 'r-teal',
  GERANT: 'r-teal',
  COMPTABILITE: 'r-green',
  CONFORMITE: 'r-red',
  AUDITEUR: 'r-amber',
  DIRECTION: 'r-gold',
};

/** Classe de couleur d'un rôle : une teinte par famille de métier. */
export const teinteRole = (code: string) => TEINTES[code] ?? 'r-grey';

/** « Back office / Conservation » → « Back office » : le libellé complet reste dans l'infobulle. */
export const libelleCourt = (intitule: string) => intitule.split(' / ')[0]!;
