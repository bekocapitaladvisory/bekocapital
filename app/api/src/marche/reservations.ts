import { requete, sql, type Executant } from '../db.js';
import type { Auteur } from '../noyau/auteur.js';
import { auditer } from '../securite/depot.js';
import { recalculerPosition, recalculerSoldeEspeces } from '../tenue/caches.js';

/** Origine des blocages posés par un ordre de bourse (tenue.blocage_especes et tenue.blocage_quantite). */
export const ORIGINE_ORDRE = 'ORDRE';

/** Statuts d'un ordre encore susceptible d'être exécuté. */
export const STATUTS_VIVANTS = ['SAISI', 'REJETE', 'VALIDE', 'TRANSMIS', 'PARTIEL'] as const;
export const STATUTS_TERMINES = ['EXECUTE', 'ANNULE', 'EXPIRE', 'CLOTURE'] as const;
const VIVANTS_SQL = STATUTS_VIVANTS.map((s) => `N'${s}'`).join(', ');

/**
 * Réservation d'un ordre (RGM-050) : à l'achat, le net des exécutions saisies et pas encore dénouées plus l'estimation
 * de la quantité restante, tant que l'ordre vit ; à la vente, les titres correspondants. Recalculée à chaque étape :
 * saisie, correction, exécution, dénouement, annulation, expiration.
 */
export async function ajusterReservation(tx: sql.Transaction, auteur: Auteur, idOrdre: number) {
  const r = await requete(tx).input('id', sql.BigInt, idOrdre).query(`
    SELECT o.numero, o.sens, o.statut, o.quantite, o.quantite_restante AS restante, o.montant_estime AS estime,
           CAST(o.id_compte_titre AS INT) AS idCompteTitre, CAST(o.id_titre AS INT) AS idTitre,
           (SELECT TOP (1) CAST(ce.id AS INT) FROM tenue.compte_especes ce
            WHERE ce.id_compte_titre = o.id_compte_titre AND ce.code_devise = N'XAF' ORDER BY ce.id) AS idCompteEspeces,
           ISNULL((SELECT SUM(op.montant_net) FROM marche.execution e JOIN tenue.operation op ON op.id = e.id_operation
                   WHERE e.id_ordre = o.id AND op.statut IN (N'EN_ATTENTE', N'REJETEE')), 0) AS netEnCours,
           ISNULL((SELECT SUM(e.quantite) FROM marche.execution e JOIN tenue.operation op ON op.id = e.id_operation
                   WHERE e.id_ordre = o.id AND op.statut IN (N'EN_ATTENTE', N'REJETEE')), 0) AS quantiteEnCours
    FROM marche.ordre o WITH (UPDLOCK, HOLDLOCK) WHERE o.id = @id`);
  const o = r.recordset[0];
  if (!o) return;
  const vivant = (STATUTS_VIVANTS as readonly string[]).includes(o.statut as string);
  const restante = vivant ? Number(o.restante) : 0;
  const achat = o.sens === 'ACHAT';
  const montant = achat
    ? Math.round(Number(o.netEnCours) + (Number(o.quantite) > 0 ? (Number(o.estime ?? 0) * restante) / Number(o.quantite) : 0))
    : 0;
  const quantite = achat ? 0 : Number(o.quantiteEnCours) + restante;
  const motif = `Ordre ${o.numero as string}`;
  await requete(tx).input('id', sql.BigInt, idOrdre).input('origine', sql.NVarChar(64), ORIGINE_ORDRE)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.blocage_especes SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE type_origine = @origine AND id_origine = @id AND actif = 1;
      UPDATE tenue.blocage_quantite SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE type_origine = @origine AND id_origine = @id AND actif = 1;`);
  if (achat && o.idCompteEspeces != null) {
    if (montant > 0) {
      await requete(tx).input('ce', sql.BigInt, o.idCompteEspeces).input('m', sql.Decimal(18, 4), montant)
        .input('motif', sql.NVarChar(255), motif).input('origine', sql.NVarChar(64), ORIGINE_ORDRE).input('id', sql.BigInt, idOrdre)
        .input('auteur', sql.NVarChar(128), auteur.login).query(`
          INSERT INTO tenue.blocage_especes (id_compte_especes, montant_bloque, motif, type_origine, id_origine, cree_par)
          VALUES (@ce, @m, @motif, @origine, @id, @auteur)`);
    }
    await recalculerSoldeEspeces(tx, o.idCompteEspeces as number);
  }
  if (!achat) {
    if (quantite > 0) {
      await requete(tx).input('ct', sql.BigInt, o.idCompteTitre).input('t', sql.BigInt, o.idTitre).input('q', sql.Decimal(18, 6), quantite)
        .input('motif', sql.NVarChar(255), motif).input('origine', sql.NVarChar(64), ORIGINE_ORDRE).input('id', sql.BigInt, idOrdre)
        .input('auteur', sql.NVarChar(128), auteur.login).query(`
          INSERT INTO tenue.blocage_quantite (id_compte_titre, id_titre, quantite_bloquee, motif, type_origine, id_origine, cree_par)
          VALUES (@ct, @t, @q, @motif, @origine, @id, @auteur)`);
    }
    await recalculerPosition(tx, o.idCompteTitre as number, o.idTitre as number);
  }
}

/** Montant ou quantité réservés aujourd'hui par un ordre. */
export async function reservationActuelle(ex: Executant, idOrdre: number) {
  const r = await requete(ex).input('id', sql.BigInt, idOrdre).input('origine', sql.NVarChar(64), ORIGINE_ORDRE).query(`
    SELECT ISNULL((SELECT SUM(montant_bloque) FROM tenue.blocage_especes WHERE type_origine = @origine AND id_origine = @id AND actif = 1), 0) AS montant,
           ISNULL((SELECT SUM(quantite_bloquee) FROM tenue.blocage_quantite WHERE type_origine = @origine AND id_origine = @id AND actif = 1), 0) AS quantite`);
  return { montant: Number(r.recordset[0]!.montant), quantite: Number(r.recordset[0]!.quantite) };
}

export async function inscrireEvenement(
  tx: sql.Transaction, idOrdre: number, e: { type: string; avant: string | null; apres: string | null; detail?: Record<string, unknown>; idUtilisateur: number | null },
) {
  await requete(tx).input('id', sql.BigInt, idOrdre).input('type', sql.NVarChar(64), e.type)
    .input('avant', sql.NVarChar(32), e.avant).input('apres', sql.NVarChar(32), e.apres)
    .input('detail', sql.NVarChar(sql.MAX), e.detail ? JSON.stringify(e.detail) : null)
    .input('u', sql.BigInt, e.idUtilisateur).query(`
      INSERT INTO marche.ordre_evenement (id_ordre, type_evenement, statut_avant, statut_apres, detail, id_utilisateur)
      VALUES (@id, @type, @avant, @apres, @detail, @u)`);
}

/**
 * À la clôture de la séance : les ordres du jour et ceux dont la date de validité est atteinte expirent (RGM-053). Leur
 * réservation est levée, sauf la part des exécutions qui restent à dénouer. Renvoie le nombre d'ordres expirés.
 */
export async function expirerOrdres(tx: sql.Transaction, auteur: Auteur, dateSeance: string) {
  const r = await requete(tx).input('d', sql.Date, dateSeance).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, o.statut FROM marche.ordre o WITH (UPDLOCK, HOLDLOCK)
    JOIN tenue.seance s ON s.id = o.id_seance
    WHERE o.statut IN (${VIVANTS_SQL})
      AND ((o.validite = N'JOUR' AND s.date_seance <= @d) OR (o.validite = N'DETERMINEE' AND o.date_validite <= @d))`);
  for (const o of r.recordset as { id: number; numero: string; statut: string }[]) {
    await requete(tx).input('id', sql.BigInt, o.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.ordre SET statut = N'EXPIRE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    await inscrireEvenement(tx, o.id, { type: 'EXPIRATION', avant: o.statut, apres: 'EXPIRE', detail: { dateSeance }, idUtilisateur: auteur.id });
    await ajusterReservation(tx, auteur, o.id);
  }
  if (r.recordset.length) {
    await auditer(tx, {
      idUtilisateur: auteur.id, action: 'ORDRES_EXPIRES', entite: 'marche.ordre', idConnexion: auteur.idConnexion,
      detail: { dateSeance, ordres: r.recordset.map((o) => o.numero as string) },
    });
  }
  return r.recordset.length;
}
