import { requete, sql, type Executant } from '../db.js';

/** Chez BEKO, l'IRCM ne frappe que les dividendes : ni les coupons, ni les remboursements, ni les intérêts créditeurs. */
const TYPES_DIVIDENDE = ['PDV', 'PDV_RE_FOND'];

/**
 * Taux d'IRCM en vigueur pour un dividende versé (RGM-063), en pourcentage : la ligne de referentiel.taux_fiscal la
 * plus précise (type d'opération, type de titre, résidence du client), sinon 0. Tout autre revenu : 0.
 */
export async function tauxIrcm(
  ex: Executant, p: { typeOperation: string; typeTitre: string | null; resident: boolean | null; date: string },
): Promise<number> {
  if (!TYPES_DIVIDENDE.includes(p.typeOperation)) return 0;
  const r = await requete(ex)
    .input('type', sql.NVarChar(64), p.typeOperation)
    .input('typeTitre', sql.NVarChar(64), p.typeTitre)
    .input('resident', sql.Bit, p.resident)
    .input('date', sql.Date, p.date).query(`
      SELECT TOP (1) tf.taux
      FROM referentiel.taux_fiscal tf
      LEFT JOIN referentiel.type_operation ty ON ty.id = tf.id_type_operation
      WHERE tf.code_taxe = N'IRCM'
        AND (tf.id_type_operation IS NULL OR ty.code = @type)
        AND (tf.type_titre IS NULL OR tf.type_titre = @typeTitre)
        AND (tf.resident IS NULL OR tf.resident = @resident)
        AND tf.date_debut <= @date AND (tf.date_fin IS NULL OR tf.date_fin >= @date)
      ORDER BY CASE WHEN tf.id_type_operation IS NULL THEN 1 ELSE 0 END,
               CASE WHEN tf.type_titre IS NULL THEN 1 ELSE 0 END,
               CASE WHEN tf.resident IS NULL THEN 1 ELSE 0 END,
               tf.date_debut DESC`);
  return r.recordset.length ? Number(r.recordset[0]!.taux) : 0;
}

/** Montant en francs CFA, sans centimes. */
export const arrondiFcfa = (m: number) => Math.round(m);
