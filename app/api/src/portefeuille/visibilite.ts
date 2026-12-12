import { sql } from '../db.js';

/** Qui lit le portefeuille : son périmètre d'agences et son droit sur les comptes sensibles. */
export interface Lecteur {
  idUtilisateur: number;
  voitSensibles: boolean;
  /** Droits de la session : un état réservé (comptabilité) les demande en plus du droit de la bibliothèque. */
  fonctionnalites?: readonly string[];
}

/** Lecteur de la session posée par la garde de droits. */
export const lecteur = (session: { uid: number; droits: { fonctionnalites: readonly string[] } } | undefined): Lecteur => ({
  idUtilisateur: session!.uid,
  voitSensibles: session!.droits.fonctionnalites.includes('COMPTE.SENSIBLES.CONSULTER'),
  fonctionnalites: session!.droits.fonctionnalites,
});

export const avecLecteur = (r: sql.Request, l: Lecteur) =>
  r.input('lecteur', sql.BigInt, l.idUtilisateur).input('sensibles', sql.Bit, l.voitSensibles);

/**
 * Compte visible par le lecteur (paramètres @lecteur et @sensibles) :
 *  - un compte sensible demande COMPTE.SENSIBLES.CONSULTER ;
 *  - un utilisateur rattaché à des agences ne voit que leurs comptes. Les comptes sans agence restent visibles :
 *    aucun compte repris d'Atlantis n'en a (Q-34).
 */
export const compteVisible = (alias: string) => `(
  (@sensibles = 1 OR ${alias}.compte_sensible = 0)
  AND (${alias}.id_agence IS NULL
       OR NOT EXISTS (SELECT 1 FROM securite.utilisateur_perimetre pe
                      WHERE pe.id_utilisateur = @lecteur AND pe.type_perimetre = N'AGENCE')
       OR EXISTS (SELECT 1 FROM securite.utilisateur_perimetre pe
                  WHERE pe.id_utilisateur = @lecteur AND pe.type_perimetre = N'AGENCE' AND pe.id_perimetre = ${alias}.id_agence)))`;

/** Un client est visible quand tous ses comptes le sont : sa fiche révélerait un compte masqué. */
export const clientVisible = (alias: string) => `NOT EXISTS (
  SELECT 1 FROM tenue.compte_titre cv WHERE cv.id_client = ${alias}.id AND NOT ${compteVisible('cv')})`;
