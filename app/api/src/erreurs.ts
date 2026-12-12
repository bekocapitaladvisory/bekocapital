export class ErreurMetier extends Error {
  /** Règle du catalogue d'alertes (referentiel.alerte_regle) dont ce refus est le contrôle bloquant. */
  alerte?: string;

  constructor(
    readonly statut: number,
    readonly code: string,
    message: string,
    readonly details?: string[],
  ) {
    super(message);
  }
}

/** Refus d'un contrôle bloquant du catalogue ALR : il est journalisé et affiché avec le code de la règle. */
export const refusAlerte = (codeAlerte: string, erreur: ErreurMetier): ErreurMetier => Object.assign(erreur, { alerte: codeAlerte });

export const identifiantsIncorrects = () =>
  new ErreurMetier(401, 'IDENTIFIANTS_INCORRECTS', 'Identifiant ou mot de passe incorrect.');
