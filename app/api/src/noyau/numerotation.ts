import { requete, sql } from '../db.js';

const LONGUEUR_PAR_DEFAUT = 6;

export const formaterNumero = (prefixe: string, annee: number, valeur: number, longueur = LONGUEUR_PAR_DEFAUT) =>
  `${prefixe}-${annee}-${String(valeur).padStart(longueur, '0')}`;

/**
 * Numéro suivant d'une nature d'opération pour une année, au format ORD-2027-000001 (Q-25).
 * Le compteur est créé à la première demande de l'année. À appeler dans la transaction qui
 * enregistre l'objet numéroté : un rollback rend le numéro, la numérotation reste sans trou.
 */
export async function prochainNumero(tx: sql.Transaction, code: string, annee: number, auteur: string): Promise<string> {
  const r = await requete(tx)
    .input('code', sql.NVarChar(64), code)
    .input('annee', sql.Int, annee)
    .input('longueur', sql.Int, LONGUEUR_PAR_DEFAUT)
    .input('auteur', sql.NVarChar(128), auteur).query(`
      DECLARE @r TABLE (valeur BIGINT, prefixe NVARCHAR(16), longueur INT);
      UPDATE referentiel.sequence_numerotation WITH (UPDLOCK, HOLDLOCK)
      SET derniere_valeur = derniere_valeur + 1, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      OUTPUT inserted.derniere_valeur, inserted.prefixe, inserted.longueur INTO @r
      WHERE code = @code AND annee = @annee AND type_personne IS NULL AND mois IS NULL;
      IF NOT EXISTS (SELECT 1 FROM @r)
        INSERT INTO referentiel.sequence_numerotation (code, prefixe, longueur, derniere_valeur, annee, cree_par)
        OUTPUT inserted.derniere_valeur, inserted.prefixe, inserted.longueur INTO @r
        VALUES (@code, @code, @longueur, 1, @annee, @auteur);
      SELECT valeur, prefixe, longueur FROM @r;`);
  const ligne = r.recordset[0]!;
  return formaterNumero(ligne.prefixe ?? code, annee, Number(ligne.valeur), ligne.longueur ?? LONGUEUR_PAR_DEFAUT);
}
