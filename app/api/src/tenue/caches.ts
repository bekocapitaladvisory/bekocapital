import { requete, sql, type Executant } from '../db.js';

/**
 * Recalcule les soldes d'un compte espèces depuis ses mouvements et ses blocages actifs (RGM-105) :
 * solde = Σ crédits − Σ débits ; bloqué = Σ blocages actifs ; disponible = solde − bloqué.
 * Mêmes formules que la reprise (etl/32_positions.sql) et que le contrôle D (etl/90_controles.sql).
 */
export async function recalculerSoldeEspeces(ex: Executant, idCompteEspeces: number) {
  await requete(ex).input('ce', sql.BigInt, idCompteEspeces).query(`
    DECLARE @solde DECIMAL(18, 4) = ISNULL((SELECT SUM(CASE sens WHEN N'CREDIT' THEN montant ELSE -montant END)
                                            FROM tenue.mouvement_especes WHERE id_compte_especes = @ce), 0);
    DECLARE @bloque DECIMAL(18, 4) = ISNULL((SELECT SUM(montant_bloque) FROM tenue.blocage_especes
                                             WHERE id_compte_especes = @ce AND actif = 1), 0);
    UPDATE tenue.solde_especes WITH (UPDLOCK, HOLDLOCK)
    SET solde = @solde, montant_bloque = @bloque, montant_disponible = @solde - @bloque, modifie_le = SYSUTCDATETIME()
    WHERE id_compte_especes = @ce;
    IF @@ROWCOUNT = 0
      INSERT INTO tenue.solde_especes (id_compte_especes, solde, montant_disponible, montant_bloque)
      VALUES (@ce, @solde, @solde - @bloque, @bloque);`);
}

/**
 * Recalcule la quantité d'une position depuis ses mouvements, le disponible hors blocages actifs et la quantité nantie
 * (blocages d'un nantissement, RGM-057). Le CMP suit par appliquerPrixRevient.
 */
export async function recalculerPosition(ex: Executant, idCompteTitre: number, idTitre: number) {
  await requete(ex).input('ct', sql.BigInt, idCompteTitre).input('titre', sql.BigInt, idTitre).query(`
    DECLARE @q DECIMAL(18, 6) = ISNULL((SELECT SUM(CASE sens WHEN N'CREDIT' THEN quantite ELSE -quantite END)
                                        FROM tenue.mouvement_titre WHERE id_compte_titre = @ct AND id_titre = @titre), 0);
    DECLARE @bloque DECIMAL(18, 6) = ISNULL((SELECT SUM(quantite_bloquee) FROM tenue.blocage_quantite
                                             WHERE id_compte_titre = @ct AND id_titre = @titre AND actif = 1), 0);
    DECLARE @nanti DECIMAL(18, 6) = ISNULL((SELECT SUM(quantite_bloquee) FROM tenue.blocage_quantite
                                            WHERE id_compte_titre = @ct AND id_titre = @titre AND actif = 1
                                              AND type_origine = N'NANTISSEMENT'), 0);
    UPDATE tenue.position WITH (UPDLOCK, HOLDLOCK)
    SET quantite = @q, quantite_disponible = @q - @bloque, quantite_nantie = @nanti, modifie_le = SYSUTCDATETIME()
    WHERE id_compte_titre = @ct AND id_titre = @titre;
    IF @@ROWCOUNT = 0
      INSERT INTO tenue.position (id_compte_titre, id_titre, quantite, quantite_disponible, quantite_nantie)
      VALUES (@ct, @titre, @q, @q - @bloque, @nanti);`);
}

/** Mouvement de titres qui vient d'être porté à la position. `prix` absent : entrée au coût détenu (contre-passation). */
export interface MouvementPrixRevient {
  sens: 'CREDIT' | 'DEBIT';
  quantite: number;
  prix?: number | null;
}

/**
 * Prix de revient d'une position après un mouvement (RGM-104), selon la règle de la reprise (etl/33_prix_revient.sql) :
 * une entrée fait la moyenne pondérée entre le coût détenu et son prix, hors frais ; une entrée sans prix rend le coût
 * inconnu ; une sortie ne change pas le coût ; une position revenue à zéro repart de zéro. Coût d'acquisition =
 * quantité × CMP. À appeler après recalculerPosition, une fois par mouvement, dans l'ordre des mouvements.
 */
export async function appliquerPrixRevient(ex: Executant, idCompteTitre: number, idTitre: number, m: MouvementPrixRevient) {
  await requete(ex)
    .input('ct', sql.BigInt, idCompteTitre)
    .input('titre', sql.BigInt, idTitre)
    .input('sens', sql.NVarChar(8), m.sens)
    .input('mq', sql.Decimal(18, 6), m.quantite)
    .input('prix', sql.Decimal(18, 6), m.prix ?? null)
    .input('neutre', sql.Bit, m.prix === undefined).query(`
      DECLARE @q DECIMAL(18, 6), @cmp DECIMAL(38, 10);
      SELECT @q = quantite, @cmp = cmp FROM tenue.position WITH (UPDLOCK, HOLDLOCK)
      WHERE id_compte_titre = @ct AND id_titre = @titre;
      DECLARE @avant DECIMAL(18, 6) = CASE @sens WHEN N'CREDIT' THEN @q - @mq ELSE @q + @mq END;
      DECLARE @nouveau DECIMAL(38, 10) = CASE
        WHEN @q IS NULL OR @q <= 0 THEN NULL
        WHEN @sens = N'DEBIT' OR @neutre = 1 THEN @cmp
        WHEN @avant <= 0 THEN @prix
        WHEN @cmp IS NULL OR @prix IS NULL THEN NULL
        ELSE (@avant * @cmp + @mq * @prix) / @q END;
      UPDATE tenue.position
      SET cmp = ROUND(@nouveau, 6), cout_acquisition = ROUND(@q * @nouveau, 4), modifie_le = SYSUTCDATETIME()
      WHERE id_compte_titre = @ct AND id_titre = @titre;`);
}
