import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { dateSql, jourPrecedent } from '../noyau/calendrier.js';
import { auditer } from '../securite/depot.js';

/**
 * Règles de validation (RGM-002, RGM-003, ARB-08, EXF-300) : pour un type d'opération, nombre de niveaux de validation
 * exigés à partir d'un montant, et rôle requis au dernier niveau. Une règle s'applique du jour de début au jour
 * de fin inclus ; on ne la modifie pas, on la remplace par une nouvelle à partir d'une date.
 */

/** Double validation : minimum du cahier des charges (DEC-02). */
export const NIVEAUX_MIN = 2;
export const NIVEAUX_MAX = 5;

const TABLE = 'securite.politique_validation';

export interface PolitiqueValidation {
  id: number;
  typeOperation: { code: string; libelle: string; famille: string | null };
  montantSeuil: number;
  nombreNiveaux: number;
  profilRequis: { code: string; intitule: string } | null;
  dateDebut: string;
  dateFin: string | null;
}

export interface NouvellePolitique {
  codeTypeOperation: string;
  montantSeuil: number;
  nombreNiveaux: number;
  codeProfilRequis: string | null;
  dateDebut: string;
}

/** Types d'opération que le personnel saisit, donc soumis à validation. */
export async function typesOperationValidables(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT code, libelle, famille FROM referentiel.type_operation
    WHERE actif = 1 AND saisissable = 1 ORDER BY famille, libelle`);
  return r.recordset as { code: string; libelle: string; famille: string | null }[];
}

/** Règles en vigueur ou à venir ; avec l'historique, aussi les règles closes. */
export async function listerPolitiques(ex: Executant, aujourdhui: string, historique: boolean): Promise<PolitiqueValidation[]> {
  const r = await requete(ex).input('jour', sql.Date, aujourdhui).input('h', sql.Bit, historique).query(`
    SELECT pv.id, t.code AS typeCode, t.libelle AS typeLibelle, t.famille AS typeFamille,
           pv.montant_seuil AS montantSeuil, pv.nombre_niveaux AS nombreNiveaux,
           p.code AS profilCode, p.intitule AS profilIntitule, pv.date_debut AS dateDebut, pv.date_fin AS dateFin
    FROM securite.politique_validation pv
    JOIN referentiel.type_operation t ON t.id = pv.id_type_operation
    LEFT JOIN securite.profil p ON p.id = pv.id_profil_requis
    WHERE @h = 1 OR pv.date_fin IS NULL OR pv.date_fin >= @jour
    ORDER BY t.libelle, pv.montant_seuil, pv.date_debut`);
  return r.recordset.map((l) => ({
    id: Number(l.id),
    typeOperation: { code: l.typeCode, libelle: l.typeLibelle, famille: l.typeFamille ?? null },
    montantSeuil: Number(l.montantSeuil),
    nombreNiveaux: Number(l.nombreNiveaux),
    profilRequis: l.profilCode ? { code: l.profilCode, intitule: l.profilIntitule } : null,
    dateDebut: dateSql(l.dateDebut),
    dateFin: l.dateFin ? dateSql(l.dateFin) : null,
  }));
}

/** Niveaux exigés pour une opération de ce montant ce jour-là : la règle au seuil le plus haut atteint. */
export function niveauxApplicables(regles: Pick<PolitiqueValidation, 'montantSeuil' | 'nombreNiveaux'>[], montant: number): number {
  const atteintes = regles.filter((r) => r.montantSeuil <= montant).sort((a, b) => b.montantSeuil - a.montantSeuil);
  return atteintes[0]?.nombreNiveaux ?? NIVEAUX_MIN;
}

export async function creerPolitique(tx: sql.Transaction, auteur: Auteur, p: NouvellePolitique, aujourdhui: string) {
  if (p.dateDebut < aujourdhui) {
    throw new ErreurMetier(400, 'DATE_DEBUT_PASSEE', 'Une règle de validation ne s’applique pas rétroactivement : la date de début est aujourd’hui ou plus tard.');
  }
  if (p.nombreNiveaux < NIVEAUX_MIN || p.nombreNiveaux > NIVEAUX_MAX) {
    throw new ErreurMetier(400, 'NIVEAUX_HORS_LIMITES', `Le nombre de niveaux est compris entre ${NIVEAUX_MIN} (double validation, RGM-002) et ${NIVEAUX_MAX}.`);
  }
  const ref = await requete(tx)
    .input('type', sql.NVarChar(64), p.codeTypeOperation)
    .input('profil', sql.NVarChar(32), p.codeProfilRequis).query(`
      SELECT (SELECT id FROM referentiel.type_operation WHERE code = @type AND actif = 1 AND saisissable = 1) AS idType,
             (SELECT id FROM securite.profil WHERE code = @profil AND legacy_id_atlantis IS NULL AND extranet = 0) AS idProfil`);
  const { idType, idProfil } = ref.recordset[0]!;
  if (idType === null) throw new ErreurMetier(404, 'TYPE_OPERATION_INCONNU', 'Type d’opération introuvable, inactif ou non saisissable.');
  if (p.codeProfilRequis && idProfil === null) throw new ErreurMetier(404, 'PROFIL_INCONNU', 'Rôle introuvable.');

  // Règles du même type en vigueur à la date de début, verrouillées jusqu'à la fin de la transaction.
  const vigueur = await requete(tx).input('t', sql.BigInt, idType).input('d', sql.Date, p.dateDebut).query(`
    SELECT id, montant_seuil AS montantSeuil, nombre_niveaux AS nombreNiveaux, date_debut AS dateDebut
    FROM securite.politique_validation WITH (UPDLOCK, HOLDLOCK)
    WHERE id_type_operation = @t AND (date_fin IS NULL OR date_fin >= @d)`);
  const regles = vigueur.recordset.map((r) => ({
    id: Number(r.id),
    montantSeuil: Number(r.montantSeuil),
    nombreNiveaux: Number(r.nombreNiveaux),
    dateDebut: dateSql(r.dateDebut),
  }));
  const remplacee = regles.find((r) => r.montantSeuil === p.montantSeuil);
  if (remplacee && remplacee.dateDebut >= p.dateDebut) {
    throw new ErreurMetier(409, 'REGLE_EXISTANTE', 'Une règle pour ce type et ce seuil commence déjà à cette date ou plus tard : clôturez-la d’abord.');
  }
  // Plus le montant est élevé, plus il faut de niveaux, jamais moins.
  const autres = regles.filter((r) => r !== remplacee);
  if (autres.some((r) => (r.montantSeuil < p.montantSeuil && r.nombreNiveaux > p.nombreNiveaux)
    || (r.montantSeuil > p.montantSeuil && r.nombreNiveaux < p.nombreNiveaux))) {
    throw new ErreurMetier(409, 'NIVEAUX_INCOHERENTS', 'Un seuil plus élevé ne peut pas exiger moins de niveaux qu’un seuil plus bas.');
  }

  if (remplacee) {
    const fin = jourPrecedent(p.dateDebut);
    await requete(tx).input('id', sql.BigInt, remplacee.id).input('fin', sql.Date, fin).input('auteur', sql.NVarChar(128), auteur.login)
      .query(`UPDATE securite.politique_validation SET date_fin = @fin, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    await auditer(tx, {
      idUtilisateur: auteur.id,
      action: 'POLITIQUE_VALIDATION_CLOSE',
      entite: TABLE,
      idEntite: remplacee.id,
      idConnexion: auteur.idConnexion,
      detail: { dateFin: fin, motif: 'remplacée' },
    });
  }

  const r = await requete(tx)
    .input('t', sql.BigInt, idType)
    .input('seuil', sql.Decimal(18, 4), p.montantSeuil)
    .input('n', sql.TinyInt, p.nombreNiveaux)
    .input('profil', sql.BigInt, idProfil)
    .input('d', sql.Date, p.dateDebut)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO securite.politique_validation (id_type_operation, montant_seuil, nombre_niveaux, id_profil_requis, date_debut, cree_par)
      OUTPUT inserted.id VALUES (@t, @seuil, @n, @profil, @d, @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'POLITIQUE_VALIDATION_CREEE',
    entite: TABLE,
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { ...p, remplace: remplacee?.id ?? null },
  });
  return { id, remplace: remplacee?.id ?? null };
}

/**
 * Fin d'une règle. En vigueur : elle ne s'applique plus à partir d'aujourd'hui (jusqu'à ce soir si elle a commencé
 * aujourd'hui). À venir : elle n'a jamais servi, elle est supprimée — son contenu reste au journal d'audit — et
 * la règle qu'elle devait remplacer reprend jusqu'à la fin prévue de la règle annulée.
 */
export async function cloturerPolitique(tx: sql.Transaction, auteur: Auteur, id: number, aujourdhui: string) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT pv.id_type_operation AS idType, t.code AS typeCode, pv.montant_seuil AS montantSeuil, pv.nombre_niveaux AS nombreNiveaux,
           p.code AS profil, pv.date_debut AS dateDebut, pv.date_fin AS dateFin
    FROM securite.politique_validation pv WITH (UPDLOCK, HOLDLOCK)
    JOIN referentiel.type_operation t ON t.id = pv.id_type_operation
    LEFT JOIN securite.profil p ON p.id = pv.id_profil_requis
    WHERE pv.id = @id`);
  const regle = r.recordset[0];
  const debut = regle ? dateSql(regle.dateDebut) : '';
  const finActuelle = regle?.dateFin ? dateSql(regle.dateFin) : null;
  const fin = debut === aujourdhui ? aujourdhui : jourPrecedent(aujourdhui);
  if (!regle || (finActuelle !== null && finActuelle <= fin && debut <= aujourdhui)) {
    throw new ErreurMetier(404, 'REGLE_INCONNUE', 'Règle introuvable ou déjà close.');
  }
  const contenu = {
    typeOperation: regle.typeCode as string,
    montantSeuil: Number(regle.montantSeuil),
    nombreNiveaux: Number(regle.nombreNiveaux),
    profilRequis: (regle.profil as string | null) ?? null,
    dateDebut: debut,
  };

  if (debut > aujourdhui) {
    const veilleDebut = jourPrecedent(debut);
    const s = await requete(tx)
      .input('id', sql.BigInt, id)
      .input('t', sql.BigInt, regle.idType)
      .input('seuil', sql.Decimal(18, 4), regle.montantSeuil)
      .input('veille', sql.Date, veilleDebut)
      .input('fin', sql.Date, finActuelle)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        DELETE FROM securite.politique_validation WHERE id = @id;
        UPDATE securite.politique_validation SET date_fin = @fin, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        OUTPUT inserted.id
        WHERE id_type_operation = @t AND montant_seuil = @seuil AND date_fin = @veille;`);
    const retablie = s.recordset[0] ? Number(s.recordset[0].id) : null;
    await auditer(tx, {
      idUtilisateur: auteur.id,
      action: 'POLITIQUE_VALIDATION_ANNULEE',
      entite: TABLE,
      idEntite: id,
      idConnexion: auteur.idConnexion,
      detail: { ...contenu, retablie },
    });
    return { annulee: true, dateFin: null, retablie };
  }

  await requete(tx).input('id', sql.BigInt, id).input('fin', sql.Date, fin).input('auteur', sql.NVarChar(128), auteur.login)
    .query(`UPDATE securite.politique_validation SET date_fin = @fin, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'POLITIQUE_VALIDATION_CLOSE',
    entite: TABLE,
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { ...contenu, dateFin: fin },
  });
  return { annulee: false, dateFin: fin, retablie: null };
}
