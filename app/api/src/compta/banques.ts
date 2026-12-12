import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe, jourPrecedent } from '../noyau/calendrier.js';
import { auditer, historiser } from '../securite/depot.js';

/**
 * Compte de trésorerie de chaque banque (Q-41). BEKO ne renseigne pas les numéros de ses comptes bancaires : un
 * règlement par chèque ou virement désigne une banque de la liste des sociétés, et la comptabilité relie chaque
 * banque à son compte de classe 5 (`compta.affectation_comptable`, axe BANQUE, valeur : code de la société).
 */
const AFFECTATION = 'compta.affectation_comptable';

export interface Banque {
  id: number;
  code: string;
  libelle: string;
  sigle: string | null;
  actif: boolean;
  idCompteGeneral: number | null;
  compteGeneral: string | null;
  libelleCompte: string | null;
  depuis: string | null;
}

const COMPTE_EN_VIGUEUR = `
  OUTER APPLY (SELECT TOP (1) a.id, a.id_compte_general, a.date_debut FROM compta.affectation_comptable a
               WHERE a.axe = N'BANQUE' AND a.valeur_axe = s.code AND a.date_debut <= @date
                 AND (a.date_fin IS NULL OR a.date_fin >= @date)
               ORDER BY a.date_debut DESC) a
  LEFT JOIN compta.compte_general cg ON cg.id = a.id_compte_general`;

/** Banques de la liste des sociétés, avec le compte de trésorerie en vigueur à la date. */
export async function listerBanques(ex: Executant, date = jourDe(new Date())): Promise<Banque[]> {
  const r = await requete(ex).input('date', sql.Date, date).query(`
    SELECT CAST(s.id AS INT) AS id, s.code, s.raison_sociale AS libelle, s.sigle, s.actif,
           CAST(cg.id AS INT) AS idCompteGeneral, cg.numero AS compteGeneral, cg.libelle AS libelleCompte,
           CONVERT(CHAR(10), a.date_debut, 23) AS depuis
    FROM referentiel.societe s
    ${COMPTE_EN_VIGUEUR}
    WHERE EXISTS (SELECT 1 FROM referentiel.societe_role r WHERE r.id_societe = s.id AND r.role = N'BANQUE')
    ORDER BY s.raison_sociale`);
  return r.recordset.map((b) => ({ ...b, actif: Boolean(b.actif) })) as Banque[];
}

/** Compte de trésorerie de la banque à la date ; null si la comptabilité ne l'a pas encore relié. */
export async function compteDeLaBanque(ex: Executant, idSociete: number, date: string): Promise<number | null> {
  const r = await requete(ex).input('s', sql.BigInt, idSociete).input('date', sql.Date, date).query(`
    SELECT CAST(cg.id AS INT) AS id FROM referentiel.societe s ${COMPTE_EN_VIGUEUR} WHERE s.id = @s`);
  return (r.recordset[0]?.id as number | null | undefined) ?? null;
}

/**
 * Relie la banque à un compte de trésorerie à compter de la séance ouverte (à défaut, du jour), date des opérations
 * saisies : la correspondance en vigueur est close la veille, ou remplacée si elle part de cette date. Les pièces
 * déjà passées gardent leur compte.
 */
export async function affecterCompteBanque(tx: sql.Transaction, auteur: Auteur, idSociete: number, idCompteGeneral: number) {
  const s = await requete(tx).query(`SELECT CONVERT(CHAR(10), date_seance, 23) AS d FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const jour = (s.recordset[0]?.d as string | undefined) ?? jourDe(new Date());
  const v = await requete(tx).input('s', sql.BigInt, idSociete).input('g', sql.BigInt, idCompteGeneral).query(`
    SELECT s.code, s.raison_sociale AS libelle,
           (SELECT COUNT(*) FROM referentiel.societe_role r WHERE r.id_societe = s.id AND r.role = N'BANQUE') AS banque,
           (SELECT numero FROM compta.compte_general WHERE id = @g AND actif = 1 AND numero LIKE N'5%') AS compte
    FROM referentiel.societe s WHERE s.id = @s`);
  const b = v.recordset[0];
  if (!b?.banque) throw new ErreurMetier(404, 'BANQUE_INCONNUE', 'Banque inconnue : choisissez une société de type Banque.');
  if (!b.compte) throw new ErreurMetier(400, 'COMPTE_GENERAL_INVALIDE', 'Choisissez un compte de trésorerie actif (classe 5) du plan comptable.');

  const r = await requete(tx).input('code', sql.NVarChar(64), b.code).input('date', sql.Date, jour).query(`
    SELECT TOP (1) CAST(a.id AS INT) AS id, CAST(a.id_compte_general AS INT) AS idCompteGeneral,
           CONVERT(CHAR(10), a.date_debut, 23) AS depuis, cg.numero
    FROM compta.affectation_comptable a WITH (UPDLOCK, HOLDLOCK)
    JOIN compta.compte_general cg ON cg.id = a.id_compte_general
    WHERE a.axe = N'BANQUE' AND a.valeur_axe = @code AND a.date_debut <= @date AND (a.date_fin IS NULL OR a.date_fin >= @date)
    ORDER BY a.date_debut DESC`);
  const actuelle = r.recordset[0] as { id: number; idCompteGeneral: number; depuis: string; numero: string } | undefined;
  if (actuelle?.idCompteGeneral === idCompteGeneral) return;

  let id: number;
  if (actuelle?.depuis === jour) {
    await requete(tx).input('id', sql.BigInt, actuelle.id).input('g', sql.BigInt, idCompteGeneral)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE compta.affectation_comptable SET id_compte_general = @g, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id = @id`);
    id = actuelle.id;
  } else {
    if (actuelle) {
      await requete(tx).input('id', sql.BigInt, actuelle.id).input('fin', sql.Date, jourPrecedent(jour))
        .input('auteur', sql.NVarChar(128), auteur.login).query(`
          UPDATE compta.affectation_comptable SET date_fin = @fin, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
          WHERE id = @id`);
    }
    const ins = await requete(tx).input('code', sql.NVarChar(64), b.code).input('g', sql.BigInt, idCompteGeneral)
      .input('date', sql.Date, jour).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO compta.affectation_comptable (axe, valeur_axe, resident, id_compte_general, date_debut, cree_par)
        OUTPUT INSERTED.id VALUES (N'BANQUE', @code, NULL, @g, @date, @auteur)`);
    id = Number(ins.recordset[0]!.id);
  }
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'COMPTE_BANQUE_AFFECTE', entite: AFFECTATION, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { banque: b.code, libelle: b.libelle, avant: actuelle?.numero ?? null, apres: b.compte, depuis: jour },
  });
  await historiser(tx, idEv, AFFECTATION, id, { id_compte_general: actuelle?.idCompteGeneral ?? null }, { id_compte_general: idCompteGeneral });
}
