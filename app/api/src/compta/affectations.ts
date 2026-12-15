import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe, jourPrecedent } from '../noyau/calendrier.js';
import { jour } from '../portefeuille/lecture.js';
import { auditer, historiser } from '../securite/depot.js';

/**
 * Affectations comptables par axe (EXF-251, QO-05 ; Q-96). Le schéma d'un type d'opération désigne un compte par
 * ligne ; une affectation remplace ce compte, sur les lignes de sa composante, pour les opérations dont le client est
 * d'un type de personne, ou dont le titre est d'un type, d'une catégorie comptable ou d'une société émettrice donnés.
 * Quand plusieurs affectations conviennent, la plus précise l'emporte : société, puis catégorie, puis type de titre,
 * puis type de personne ; à axe égal, celle propre à la résidence du client avant celle qui vaut pour tous. Sans
 * affectation, le compte non résident du schéma, puis son compte courant. L'axe BANQUE (trésorerie) est tenu à part
 * (`banques.ts`).
 */

export const AXES = ['SOCIETE', 'CATEGORIE_TITRE', 'TYPE_TITRE', 'TYPE_PERSONNE'] as const;
export type Axe = (typeof AXES)[number];
/** Composantes du schéma (`ecritures.COMPOSANTES`) sauf la trésorerie, que tient l'axe BANQUE. */
export const COMPOSANTES_AFFECTABLES = ['PRINCIPAL', 'COMMISSION', 'COMMISSION_MARCHE', 'TVA', 'IRCM', 'CHARGE', 'MARGE', 'REVENU'] as const;
export type ComposanteAffectable = (typeof COMPOSANTES_AFFECTABLES)[number];

const TABLE = 'compta.affectation_comptable';

/** Valeurs proposées pour chaque axe. */
export async function valeursAxes(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT N'TYPE_TITRE' AS axe, code, libelle FROM referentiel.liste_valeur WHERE code_domaine = N'TYPE_TITRE' AND actif = 1
    UNION ALL
    SELECT N'CATEGORIE_TITRE', code, libelle FROM referentiel.liste_valeur WHERE code_domaine = N'CATEGORIE_COMPTABLE_TITRE' AND actif = 1
    UNION ALL
    SELECT N'SOCIETE', s.code, s.raison_sociale FROM referentiel.emetteur e JOIN referentiel.societe s ON s.id = e.id_societe
    ORDER BY axe, libelle`);
  const valeurs: Record<Axe, { code: string; libelle: string }[]> = {
    TYPE_PERSONNE: [{ code: 'PP', libelle: 'Personne physique' }, { code: 'PM', libelle: 'Personne morale' }],
    TYPE_TITRE: [], CATEGORIE_TITRE: [], SOCIETE: [],
  };
  for (const x of r.recordset as { axe: Axe; code: string; libelle: string }[]) valeurs[x.axe].push({ code: x.code, libelle: x.libelle });
  return valeurs;
}

const LIBELLE_VALEUR = `
  CASE a.axe
    WHEN N'TYPE_PERSONNE' THEN CASE a.valeur_axe WHEN N'PP' THEN N'Personne physique' WHEN N'PM' THEN N'Personne morale' END
    WHEN N'TYPE_TITRE' THEN (SELECT libelle FROM referentiel.liste_valeur WHERE code_domaine = N'TYPE_TITRE' AND code = a.valeur_axe)
    WHEN N'CATEGORIE_TITRE' THEN (SELECT libelle FROM referentiel.liste_valeur WHERE code_domaine = N'CATEGORIE_COMPTABLE_TITRE' AND code = a.valeur_axe)
    WHEN N'SOCIETE' THEN (SELECT raison_sociale FROM referentiel.societe WHERE code = a.valeur_axe)
  END`;

export async function lister(ex: Executant, f: { historique: boolean; axe?: Axe }) {
  const r = await requete(ex).input('historique', sql.Bit, f.historique).input('axe', sql.NVarChar(32), f.axe ?? null).query(`
    DECLARE @jour DATE = ISNULL((SELECT TOP (1) date_seance FROM tenue.seance WHERE statut = N'OUVERTE'), CAST(SYSUTCDATETIME() AS DATE));
    SELECT CAST(a.id AS INT) AS id, a.axe, a.valeur_axe AS valeur, ${LIBELLE_VALEUR} AS libelleValeur, a.resident, a.composante,
           CAST(cg.id AS INT) AS idCompteGeneral, cg.numero AS compte, cg.libelle AS libelleCompte,
           ${jour('a.date_debut', 'dateDebut')}, ${jour('a.date_fin', 'dateFin')},
           CAST(CASE WHEN a.date_debut <= @jour AND (a.date_fin IS NULL OR a.date_fin >= @jour) THEN 1 ELSE 0 END AS BIT) AS enVigueur,
           ISNULL(a.modifie_par, a.cree_par) AS par
    FROM compta.affectation_comptable a
    JOIN compta.compte_general cg ON cg.id = a.id_compte_general
    WHERE a.axe <> N'BANQUE' AND (@axe IS NULL OR a.axe = @axe) AND (@historique = 1 OR a.date_fin IS NULL OR a.date_fin >= @jour)
    ORDER BY CASE a.axe WHEN N'SOCIETE' THEN 1 WHEN N'CATEGORIE_TITRE' THEN 2 WHEN N'TYPE_TITRE' THEN 3 ELSE 4 END,
             a.valeur_axe, a.composante, a.resident, a.date_debut DESC`);
  return r.recordset.map((x) => ({ ...x, enVigueur: Boolean(x.enVigueur), resident: x.resident == null ? null : Boolean(x.resident) })) as {
    id: number; axe: Axe; valeur: string; libelleValeur: string | null; resident: boolean | null; composante: ComposanteAffectable;
    idCompteGeneral: number; compte: string; libelleCompte: string; dateDebut: string; dateFin: string | null; enVigueur: boolean; par: string | null;
  }[];
}

/** Jour des opérations saisies : la séance ouverte, à défaut le jour. */
async function jourCourant(ex: Executant) {
  const s = await requete(ex).query(`SELECT CONVERT(CHAR(10), date_seance, 23) AS d FROM tenue.seance WHERE statut = N'OUVERTE'`);
  return (s.recordset[0]?.d as string | undefined) ?? jourDe(new Date());
}

export interface SaisieAffectation {
  axe: Axe;
  valeur: string;
  /** true : résidents ; false : non-résidents ; null : tous. */
  resident: boolean | null;
  composante: ComposanteAffectable;
  idCompteGeneral: number;
  dateDebut: string;
}

const RESIDENT = (alias: string) => `(${alias}.resident = @resident OR (${alias}.resident IS NULL AND @resident IS NULL))`;

/**
 * Affecte un compte à compter d'une date, au plus tôt la séance ouverte : les pièces passées gardent leur compte.
 * L'affectation en vigueur pour la même clé est close la veille, ou remplacée si elle part du même jour.
 */
export async function enregistrer(tx: sql.Transaction, auteur: Auteur, s: SaisieAffectation) {
  const premier = await jourCourant(tx);
  if (s.dateDebut < premier) {
    throw new ErreurMetier(409, 'DATE_PASSEE', `Une affectation commence au plus tôt le ${premier.split('-').reverse().join('/')}, jour des opérations en cours.`);
  }
  const valeur = (await valeursAxes(tx))[s.axe].find((v) => v.code === s.valeur);
  if (!valeur) throw new ErreurMetier(400, 'VALEUR_AXE_INCONNUE', `« ${s.valeur} » n’est pas une valeur de l’axe.`);
  const c = await requete(tx).input('g', sql.BigInt, s.idCompteGeneral).query(`
    SELECT numero FROM compta.compte_general WHERE id = @g AND type_compte = N'DETAIL' AND actif = 1`);
  const numero = c.recordset[0]?.numero as string | undefined;
  if (!numero) throw new ErreurMetier(400, 'COMPTE_INVALIDE', 'Choisissez un compte de détail actif du plan.');

  const cle = () => requete(tx).input('axe', sql.NVarChar(32), s.axe).input('valeur', sql.NVarChar(64), s.valeur)
    .input('resident', sql.Bit, s.resident).input('composante', sql.NVarChar(32), s.composante);
  const r = await cle().input('d', sql.Date, s.dateDebut).query(`
    SELECT CAST(a.id AS INT) AS id, CAST(a.id_compte_general AS INT) AS idCompteGeneral, ${jour('a.date_debut', 'debut')},
           ${jour('a.date_fin', 'fin')}, cg.numero
    FROM compta.affectation_comptable a WITH (UPDLOCK, HOLDLOCK)
    JOIN compta.compte_general cg ON cg.id = a.id_compte_general
    WHERE a.axe = @axe AND a.valeur_axe = @valeur AND a.composante = @composante AND ${RESIDENT('a')}
      AND (a.date_fin IS NULL OR a.date_fin >= @d)
    ORDER BY a.date_debut`);
  const suivantes = r.recordset as { id: number; idCompteGeneral: number; debut: string; fin: string | null; numero: string }[];
  const apres = suivantes.find((x) => x.debut > s.dateDebut);
  if (apres) {
    throw new ErreurMetier(409, 'AFFECTATION_POSTERIEURE',
      `Une affectation de la même clé commence le ${apres.debut.split('-').reverse().join('/')} : modifiez-la, ou choisissez une date ultérieure.`);
  }
  const actuelle = suivantes.find((x) => x.debut <= s.dateDebut);
  if (actuelle?.idCompteGeneral === s.idCompteGeneral) return { id: actuelle.id, inchange: true };

  let id: number;
  if (actuelle?.debut === s.dateDebut) {
    id = actuelle.id;
    await requete(tx).input('id', sql.BigInt, id).input('g', sql.BigInt, s.idCompteGeneral).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE compta.affectation_comptable SET id_compte_general = @g, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  } else {
    if (actuelle) {
      await requete(tx).input('id', sql.BigInt, actuelle.id).input('fin', sql.Date, jourPrecedent(s.dateDebut))
        .input('auteur', sql.NVarChar(128), auteur.login).query(`
          UPDATE compta.affectation_comptable SET date_fin = @fin, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    }
    const ins = await cle().input('g', sql.BigInt, s.idCompteGeneral).input('d', sql.Date, s.dateDebut)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO compta.affectation_comptable (axe, valeur_axe, resident, composante, id_compte_general, date_debut, cree_par)
        OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@axe, @valeur, @resident, @composante, @g, @d, @auteur)`);
    id = Number(ins.recordset[0]!.id);
  }
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'AFFECTATION_COMPTABLE', entite: TABLE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { axe: s.axe, valeur: s.valeur, resident: s.resident, composante: s.composante, avant: actuelle?.numero ?? null, apres: numero, depuis: s.dateDebut },
  });
  await historiser(tx, idEv, TABLE, id, { id_compte_general: actuelle?.idCompteGeneral ?? null }, { id_compte_general: s.idCompteGeneral });
  return { id, inchange: false };
}

/** Fin d'une affectation : le compte du schéma reprend le lendemain ; au plus tôt la veille du jour des opérations. */
export async function terminer(tx: sql.Transaction, auteur: Auteur, id: number, dateFin: string) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT a.axe, a.valeur_axe AS valeur, a.composante, ${jour('a.date_debut', 'debut')}, ${jour('a.date_fin', 'fin')}
    FROM compta.affectation_comptable a WITH (UPDLOCK, HOLDLOCK) WHERE a.id = @id AND a.axe <> N'BANQUE'`);
  const a = r.recordset[0] as { axe: string; valeur: string; composante: string; debut: string; fin: string | null } | undefined;
  if (!a) throw new ErreurMetier(404, 'AFFECTATION_INCONNUE', 'Affectation introuvable.');
  const plusTot = jourPrecedent(await jourCourant(tx));
  if (dateFin < plusTot) {
    throw new ErreurMetier(409, 'DATE_PASSEE', `Les pièces jusqu’au ${plusTot.split('-').reverse().join('/')} sont passées : l’affectation prend fin au plus tôt ce jour-là.`);
  }
  if (dateFin < a.debut) throw new ErreurMetier(400, 'DATES_INVALIDES', `L’affectation commence le ${a.debut.split('-').reverse().join('/')}.`);
  await requete(tx).input('id', sql.BigInt, id).input('f', sql.Date, dateFin).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE compta.affectation_comptable SET date_fin = @f, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'AFFECTATION_COMPTABLE_TERMINEE', entite: TABLE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { axe: a.axe, valeur: a.valeur, composante: a.composante, finPrecedente: a.fin, dateFin },
  });
  return { id, dateFin };
}

/**
 * Comptes affectés à l'opération à la date, par composante : l'affectation la plus précise pour chaque composante.
 * L'opération désigne son client (type de personne) et, s'il y en a un, son titre (type, catégorie, émetteur).
 */
export async function comptesAffectes(ex: Executant, idOperation: number, idTiers: number | null, nonResident: boolean, date: string) {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).input('tiers', sql.BigInt, idTiers).input('d', sql.Date, date)
    .input('resident', sql.Bit, !nonResident).query(`
      WITH contexte AS (
        SELECT COALESCE((SELECT type_tiers FROM referentiel.tiers WHERE id = @tiers), tc.type_tiers) AS typePersonne,
               ti.type_titre AS typeTitre, ti.categorie_titre AS categorieTitre, so.code AS societe
        FROM tenue.operation o
        LEFT JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
        LEFT JOIN referentiel.client cl ON cl.id = ct.id_client
        LEFT JOIN referentiel.tiers tc ON tc.id = cl.id_tiers
        LEFT JOIN referentiel.titre ti ON ti.id = o.id_titre
        LEFT JOIN referentiel.emetteur em ON em.id = ti.id_emetteur
        LEFT JOIN referentiel.societe so ON so.id = em.id_societe
        WHERE o.id = @op)
      SELECT composante, CAST(id_compte_general AS INT) AS compte FROM (
        SELECT a.composante, a.id_compte_general,
               ROW_NUMBER() OVER (PARTITION BY a.composante ORDER BY
                 CASE a.axe WHEN N'SOCIETE' THEN 1 WHEN N'CATEGORIE_TITRE' THEN 2 WHEN N'TYPE_TITRE' THEN 3 ELSE 4 END,
                 CASE WHEN a.resident IS NULL THEN 1 ELSE 0 END) AS rang
        FROM compta.affectation_comptable a CROSS JOIN contexte x
        WHERE a.axe <> N'BANQUE' AND a.date_debut <= @d AND (a.date_fin IS NULL OR a.date_fin >= @d)
          AND (a.resident IS NULL OR a.resident = @resident)
          AND ((a.axe = N'TYPE_PERSONNE' AND a.valeur_axe = x.typePersonne) OR (a.axe = N'TYPE_TITRE' AND a.valeur_axe = x.typeTitre)
               OR (a.axe = N'CATEGORIE_TITRE' AND a.valeur_axe = x.categorieTitre) OR (a.axe = N'SOCIETE' AND a.valeur_axe = x.societe))) y
      WHERE rang = 1`);
  return new Map((r.recordset as { composante: string; compte: number }[]).map((x) => [x.composante, x.compte]));
}
