import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { auditer } from '../securite/depot.js';
import { appliquerPrixRevient, recalculerPosition, recalculerSoldeEspeces } from './caches.js';
import { idSeanceOuverte } from './seance.js';

const CODE_TYPE = 'REGUL_MANUELLE';
const PREFIXE_NUMERO = 'REG';

export async function validerRegularisationManuelle(ex: Executant, auteur: Auteur, idOperation: number) {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  const r = await requete(ex).input('id', sql.BigInt, idOperation).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, o.statut, o.libelle, o.cree_par, o.id_operation_contrepassee AS contrepassee,
           t.code AS typeCode
    FROM tenue.operation o
    JOIN referentiel.type_operation t ON t.id = o.id_type_operation
    WHERE o.id = @id`);
  const op = r.recordset[0] as
    | { id: number; numero: string; statut: string; libelle: string | null; cree_par: string; contrepassee: number | null; typeCode: string }
    | undefined;
  if (!op) throw new ErreurMetier(404, 'OPERATION_INCONNUE', 'Opération introuvable.');
  if (op.typeCode !== CODE_TYPE) throw new ErreurMetier(409, 'TYPE_OPERATION_INCORRECT', 'Seule une régularisation manuelle peut être validée ici.');
  if (op.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'L’opération n’est plus en attente de validation.');
  if (op.cree_par === auteur.login) {
    throw refusAlerte('ALR-011', new ErreurMetier(403, 'VALIDATION_INTERDITE', 'L’auteur ne peut pas valider sa propre régularisation manuelle.'));
  }
  if (!op.libelle?.trim()) {
    throw new ErreurMetier(400, 'MOTIF_MANQUANT', 'La régularisation manuelle doit comporter un motif.');
  }

  const idSeance = await idSeanceOuverte(ex);

  if (op.contrepassee != null) {
    const titres = await requete(ex).input('origine', sql.BigInt, op.contrepassee).query(`
      SELECT id_compte_titre AS idCompteTitre, id_titre AS idTitre, sens, quantite, date_valeur AS dateValeur
      FROM tenue.mouvement_titre WHERE id_operation = @origine`);
    for (const m of titres.recordset as { idCompteTitre: number; idTitre: number; sens: string; quantite: number; dateValeur: Date }[]) {
      const sens = m.sens === 'DEBIT' ? 'CREDIT' : 'DEBIT';
      await requete(ex)
        .input('op', sql.BigInt, idOperation)
        .input('seance', sql.BigInt, idSeance)
        .input('ct', sql.BigInt, m.idCompteTitre)
        .input('titre', sql.BigInt, m.idTitre)
        .input('sens', sql.NVarChar(8), sens)
        .input('q', sql.Decimal(18, 6), m.quantite)
        .input('dv', sql.Date, m.dateValeur)
        .input('auteur', sql.NVarChar(128), auteur.login).query(`
          INSERT INTO tenue.mouvement_titre (id_operation, id_seance, id_compte_titre, id_titre, sens, quantite, date_valeur, cree_par)
          VALUES (@op, @seance, @ct, @titre, @sens, @q, @dv, @auteur)`);
      await recalculerPosition(ex, m.idCompteTitre, m.idTitre);
      await appliquerPrixRevient(ex, m.idCompteTitre, m.idTitre, { sens, quantite: Number(m.quantite) });
    }
    const especes = await requete(ex).input('origine', sql.BigInt, op.contrepassee).query(`
      SELECT id_compte_especes AS idCompteEspeces, sens, montant, date_valeur AS dateValeur
      FROM tenue.mouvement_especes WHERE id_operation = @origine`);
    for (const m of especes.recordset as { idCompteEspeces: number; sens: string; montant: number; dateValeur: Date }[]) {
      const sens = m.sens === 'DEBIT' ? 'CREDIT' : 'DEBIT';
      await requete(ex)
        .input('op', sql.BigInt, idOperation)
        .input('seance', sql.BigInt, idSeance)
        .input('ce', sql.BigInt, m.idCompteEspeces)
        .input('sens', sql.NVarChar(8), sens)
        .input('m', sql.Decimal(18, 4), m.montant)
        .input('dv', sql.Date, m.dateValeur)
        .input('auteur', sql.NVarChar(128), auteur.login).query(`
          INSERT INTO tenue.mouvement_especes (id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, cree_par)
          VALUES (@op, @seance, @ce, @sens, @m, @dv, @auteur)`);
    }
    if (!titres.recordset.length && !especes.recordset.length) {
      throw new ErreurMetier(409, 'SANS_MOUVEMENT', 'La régularisation de reprise ne porte aucun mouvement à contre-passer.');
    }
    const comptesEspeces = new Set((especes.recordset as { idCompteEspeces: number }[]).map((m) => Number(m.idCompteEspeces)));
    for (const ce of comptesEspeces) await recalculerSoldeEspeces(ex, ce);
  }

  await requete(ex)
    .input('op', sql.BigInt, idOperation)
    .input('u', sql.BigInt, auteur.id)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO tenue.etape_validation (id_operation, niveau, statut, valide_par, valide_le, cree_par)
      VALUES (@op, 1, N'VALIDEE', @u, SYSUTCDATETIME(), @auteur);
      UPDATE tenue.operation SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op`);

  if (op.contrepassee != null) {
    await requete(ex)
      .input('reprise', sql.BigInt, op.contrepassee)
      .input('u', sql.BigInt, auteur.id)
      .input('auteur', sql.NVarChar(128), auteur.login)
      .input('note', sql.NVarChar(500), `Contre-passation validée : ${op.numero}`).query(`
        UPDATE tenue.rapprochement_suspens
        SET statut = N'CLOS', resolu_par = @u, resolu_le = SYSUTCDATETIME(),
            commentaire = ISNULL(commentaire + N' ', N'') + @note,
            modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id_operation_regularisation = @reprise AND statut = N'OUVERT'`);
  }

  await auditer(ex, {
    idUtilisateur: auteur.id,
    action: 'REGUL_MANUELLE_VALIDEE',
    entite: 'tenue.operation',
    idEntite: idOperation,
    idSeance,
    idConnexion: auteur.idConnexion,
    detail: { numero: op.numero, contrepassee: op.contrepassee },
  });

  return { id: idOperation, numero: op.numero, statut: 'VALIDEE' as const };
}

export async function creerContrePassationReprise(
  ex: Executant,
  auteur: Auteur,
  idOperationReprise: number,
  motif: string,
) {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  const texte = motif.trim();
  if (texte.length < 10) throw new ErreurMetier(400, 'MOTIF_TROP_COURT', 'Le motif doit comporter au moins 10 caractères.');

  const r = await requete(ex).input('id', sql.BigInt, idOperationReprise).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, o.statut, t.code AS typeCode,
           CAST(s.date_seance AS DATE) AS dateSeance
    FROM tenue.operation o
    JOIN referentiel.type_operation t ON t.id = o.id_type_operation
    JOIN tenue.seance s ON s.id = o.id_seance
    WHERE o.id = @id`);
  const origine = r.recordset[0] as { id: number; numero: string; statut: string; typeCode: string; dateSeance: Date } | undefined;
  if (!origine) throw new ErreurMetier(404, 'OPERATION_INCONNUE', 'Régularisation de reprise introuvable.');
  if (origine.typeCode !== 'REGUL_REPRISE') {
    throw new ErreurMetier(409, 'TYPE_OPERATION_INCORRECT', 'Seule une régularisation de reprise peut être contre-passée.');
  }
  if (origine.statut !== 'VALIDEE') {
    throw new ErreurMetier(409, 'OPERATION_NON_VALIDEE', 'La régularisation de reprise doit être validée.');
  }

  const deja = await requete(ex).input('id', sql.BigInt, idOperationReprise).query(`
    SELECT CAST(id AS INT) AS id, numero FROM tenue.operation WHERE id_operation_contrepassee = @id`);
  if (deja.recordset.length) {
    const x = deja.recordset[0] as { id: number; numero: string };
    throw new ErreurMetier(409, 'CONTREPASSATION_EXISTANTE', `Une contre-passation existe déjà (${x.numero}).`);
  }

  const idSeance = await idSeanceOuverte(ex);
  const annee = new Date().getFullYear();
  const numero = await prochainNumero(ex as unknown as sql.Transaction, PREFIXE_NUMERO, annee, auteur.login);
  const ins = await requete(ex)
    .input('numero', sql.NVarChar(64), numero)
    .input('seance', sql.BigInt, idSeance)
    .input('dv', sql.Date, new Date())
    .input('libelle', sql.NVarChar(255), texte)
    .input('origine', sql.BigInt, idOperationReprise)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @type BIGINT = (SELECT id FROM referentiel.type_operation WHERE code = N'REGUL_MANUELLE');
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle,
                                   id_operation_contrepassee, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, @type, @seance, @dv, @dv, N'EN_ATTENTE', @libelle, @origine, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idOp = Number(ins.recordset[0]!.id);

  await auditer(ex, {
    idUtilisateur: auteur.id,
    action: 'REGUL_MANUELLE_CREEE',
    entite: 'tenue.operation',
    idEntite: idOp,
    idSeance,
    idConnexion: auteur.idConnexion,
    detail: { numero, contrepassee: origine.numero, motif: texte.slice(0, 120) },
  });

  return { id: idOp, numero, statut: 'EN_ATTENTE' as const, contrepassee: origine.numero };
}