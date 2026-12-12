import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { dateSql } from '../noyau/calendrier.js';
import { auditer, historiser, type Valeur } from '../securite/depot.js';

/** Sous-onglets de la saisie (EXF-211). Les droits et bons se saisissent avec les actions et obligations. */
export const CATEGORIES = {
  ACTION: ['ACT', 'DRO'],
  OBLIGATION: ['OBL', 'BON'],
} as const;
export type Categorie = keyof typeof CATEGORIES;

/** Atlantis écrit 0 pour « pas de cours » ; une obligation peut n'avoir que son cours en pourcentage. */
export const COURS_RENSEIGNE = (alias: string) =>
  `(${alias}.cours_cloture > 0 OR ${alias}.cours_cloture_pourcentage > 0)`;

const TABLE = 'referentiel.cours_titre';

export interface LigneCours {
  idTitre: number;
  code: string;
  libelle: string;
  typeTitre: string;
  estCote: boolean;
  idCours: number | null;
  coursOuverture: number | null;
  coursCloture: number | null;
  coursCloturePourcentage: number | null;
  coursHaut: number | null;
  coursBas: number | null;
  variation: number | null;
  source: string | null;
  saisiPar: string | null;
  saisiLe: Date | null;
  valide: boolean;
  validePar: string | null;
  valideLe: Date | null;
  coursPrecedent: number | null;
  coursPrecedentPourcentage: number | null;
}

export interface Cotation {
  seance: { id: number; dateSeance: string; statut: string };
  lignes: LigneCours[];
  /** Titres actifs cotés de la séance, toutes catégories : condition de clôture RGM-071. */
  attendus: number;
  saisis: number;
  valides: number;
}

export interface SaisieCours {
  idTitre: number;
  coursOuverture: number | null;
  coursCloture: number | null;
  coursCloturePourcentage: number | null;
  coursHaut: number | null;
  coursBas: number | null;
}

const nombreOuNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const versLigne = (r: Record<string, unknown>): LigneCours => ({
  idTitre: Number(r.idTitre),
  code: r.code as string,
  libelle: r.libelle as string,
  typeTitre: r.typeTitre as string,
  estCote: Boolean(r.estCote),
  idCours: nombreOuNull(r.idCours),
  coursOuverture: nombreOuNull(r.coursOuverture),
  coursCloture: nombreOuNull(r.coursCloture),
  coursCloturePourcentage: nombreOuNull(r.coursCloturePourcentage),
  coursHaut: nombreOuNull(r.coursHaut),
  coursBas: nombreOuNull(r.coursBas),
  variation: nombreOuNull(r.variation),
  source: (r.source as string | null) ?? null,
  saisiPar: (r.saisiPar as string | null) ?? null,
  saisiLe: (r.saisiLe as Date | null) ?? null,
  valide: Boolean(r.valide),
  validePar: (r.validePar as string | null) ?? null,
  valideLe: (r.valideLe as Date | null) ?? null,
  coursPrecedent: nombreOuNull(r.coursPrecedent),
  coursPrecedentPourcentage: nombreOuNull(r.coursPrecedentPourcentage),
});

async function seance(ex: Executant, idSeance: number, verrouiller = false) {
  const r = await requete(ex).input('s', sql.BigInt, idSeance).query(`
    SELECT CAST(id AS INT) AS id, date_seance, statut FROM tenue.seance ${verrouiller ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} WHERE id = @s`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'SEANCE_INCONNUE', 'Séance introuvable.');
  const s = r.recordset[0]!;
  return { id: Number(s.id), dateSeance: dateSql(s.date_seance as Date), statut: s.statut as string };
}

async function seanceOuverte(tx: sql.Transaction, idSeance: number) {
  const s = await seance(tx, idSeance, true);
  if (s.statut !== 'OUVERTE') {
    throw new ErreurMetier(409, 'SEANCE_NON_OUVERTE', `La séance du ${s.dateSeance} est clôturée : ses cours ne se modifient plus.`);
  }
  return s;
}

const typesSql = (c: Categorie) => CATEGORIES[c].map((t) => `N'${t}'`).join(', ');

/**
 * Cours d'une séance pour une catégorie. Par défaut, les titres actifs cotés (ceux qu'exige la clôture) ;
 * `tous` ajoute les titres actifs non cotés. Le cours précédent est le dernier cours validé d'une séance antérieure.
 */
export async function listerCours(ex: Executant, idSeance: number, categorie: Categorie, tous: boolean): Promise<Cotation> {
  const s = await seance(ex, idSeance);
  const r = await requete(ex).input('s', sql.BigInt, idSeance).input('d', sql.Date, s.dateSeance).input('tous', sql.Bit, tous).query(`
    SELECT CAST(t.id AS INT) AS idTitre, t.code, t.libelle, t.type_titre AS typeTitre, t.est_cote AS estCote,
           CAST(c.id AS INT) AS idCours, c.cours_ouverture AS coursOuverture, c.cours_cloture AS coursCloture,
           c.cours_cloture_pourcentage AS coursCloturePourcentage, c.cours_haut AS coursHaut, c.cours_bas AS coursBas,
           c.variation, c.source, COALESCE(c.modifie_par, c.cree_par) AS saisiPar, COALESCE(c.modifie_le, c.cree_le) AS saisiLe,
           c.valide, uv.login AS validePar, c.valide_le AS valideLe,
           p.cours_cloture AS coursPrecedent, p.cours_cloture_pourcentage AS coursPrecedentPourcentage
    FROM referentiel.titre t
    LEFT JOIN referentiel.cours_titre c ON c.id_titre = t.id AND c.id_seance = @s
    LEFT JOIN securite.utilisateur uv ON uv.id = c.valide_par
    OUTER APPLY (SELECT TOP (1) cp.cours_cloture, cp.cours_cloture_pourcentage
                 FROM referentiel.cours_titre cp JOIN tenue.seance sp ON sp.id = cp.id_seance
                 WHERE cp.id_titre = t.id AND cp.valide = 1 AND sp.date_seance < @d AND ${COURS_RENSEIGNE('cp')}
                 ORDER BY sp.date_seance DESC) p
    WHERE t.statut = N'ACTIF' AND t.type_titre IN (${typesSql(categorie)}) AND (t.est_cote = 1 OR @tous = 1)
    ORDER BY t.est_cote DESC, t.code`);
  const totaux = await requete(ex).input('s', sql.BigInt, idSeance).query(`
    WITH attendus AS (SELECT id FROM referentiel.titre WHERE statut = N'ACTIF' AND est_cote = 1)
    SELECT (SELECT COUNT(*) FROM attendus) AS attendus,
           (SELECT COUNT(*) FROM attendus a JOIN referentiel.cours_titre c ON c.id_titre = a.id AND c.id_seance = @s
            WHERE ${COURS_RENSEIGNE('c')}) AS saisis,
           (SELECT COUNT(*) FROM attendus a JOIN referentiel.cours_titre c ON c.id_titre = a.id AND c.id_seance = @s
            WHERE ${COURS_RENSEIGNE('c')} AND c.valide = 1) AS valides`);
  const t = totaux.recordset[0]!;
  return { seance: s, lignes: r.recordset.map(versLigne), attendus: t.attendus, saisis: t.saisis, valides: t.valides };
}

const colonnes = (c: Omit<SaisieCours, 'idTitre'>): Record<string, Valeur> => ({
  cours_ouverture: c.coursOuverture,
  cours_cloture: c.coursCloture,
  cours_cloture_pourcentage: c.coursCloturePourcentage,
  cours_haut: c.coursHaut,
  cours_bas: c.coursBas,
});

const memeValeur = (a: number | null, b: number | null) => (a ?? null) === (b ?? null) || (a != null && b != null && Math.abs(a - b) < 1e-6);

function controler(l: SaisieCours, code: string) {
  if (!((l.coursCloture ?? 0) > 0 || (l.coursCloturePourcentage ?? 0) > 0)) {
    throw new ErreurMetier(400, 'COURS_CLOTURE_REQUIS', `${code} : le cours de clôture est obligatoire et doit être positif.`);
  }
  if (l.coursHaut != null && l.coursBas != null && l.coursHaut < l.coursBas) {
    throw new ErreurMetier(400, 'COURS_HAUT_BAS', `${code} : le cours le plus haut est inférieur au plus bas.`);
  }
}

/**
 * Saisie manuelle (EXF-210, mode « Saisir cours »). Seules les lignes changées sont écrites ; un cours validé
 * qui change perd sa validation (RGM-071). La séance doit être ouverte.
 */
/** source : SAISIE à l'écran, IMPORT pour un fichier de cotation (EXF-212). */
export async function saisirCours(tx: sql.Transaction, auteur: Auteur, idSeance: number, lignes: SaisieCours[], source: 'SAISIE' | 'IMPORT' = 'SAISIE') {
  await seanceOuverte(tx, idSeance);
  const ids = [...new Set(lignes.map((l) => l.idTitre))];
  if (ids.length !== lignes.length) throw new ErreurMetier(400, 'TITRE_EN_DOUBLE', 'Un titre figure deux fois dans la saisie.');
  if (!ids.length) return { modifies: 0, crees: 0, devalides: 0 };

  const existants = await requete(tx).input('s', sql.BigInt, idSeance).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
    SELECT CAST(t.id AS INT) AS idTitre, t.code, t.statut, CAST(c.id AS INT) AS idCours, c.cours_ouverture, c.cours_cloture,
           c.cours_cloture_pourcentage, c.cours_haut, c.cours_bas, c.valide,
           (SELECT TOP (1) cp.cours_cloture FROM referentiel.cours_titre cp JOIN tenue.seance sp ON sp.id = cp.id_seance
            WHERE cp.id_titre = t.id AND cp.valide = 1 AND cp.cours_cloture > 0
              AND sp.date_seance < (SELECT date_seance FROM tenue.seance WHERE id = @s)
            ORDER BY sp.date_seance DESC) AS precedent
    FROM referentiel.titre t
    LEFT JOIN referentiel.cours_titre c WITH (UPDLOCK, HOLDLOCK) ON c.id_titre = t.id AND c.id_seance = @s
    WHERE t.id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
  const parTitre = new Map(existants.recordset.map((e) => [Number(e.idTitre), e]));

  let crees = 0;
  let modifies = 0;
  let devalides = 0;
  const changements: { code: string; colonnes: string[] }[] = [];
  for (const l of lignes) {
    const e = parTitre.get(l.idTitre);
    if (!e) throw new ErreurMetier(404, 'TITRE_INCONNU', `Titre ${l.idTitre} introuvable.`);
    if (e.statut !== 'ACTIF') throw new ErreurMetier(409, 'TITRE_INACTIF', `${e.code} n’est pas actif.`);
    controler(l, e.code as string);
    const avant = {
      coursOuverture: nombreOuNull(e.cours_ouverture),
      coursCloture: nombreOuNull(e.cours_cloture),
      coursCloturePourcentage: nombreOuNull(e.cours_cloture_pourcentage),
      coursHaut: nombreOuNull(e.cours_haut),
      coursBas: nombreOuNull(e.cours_bas),
    };
    const change = (Object.keys(avant) as (keyof typeof avant)[]).filter((k) => !memeValeur(avant[k], l[k]));
    if (e.idCours && !change.length) continue;

    const precedent = nombreOuNull(e.precedent);
    const variation = precedent && l.coursCloture && l.coursCloture > 0 ? ((l.coursCloture - precedent) / precedent) * 100 : null;
    const rq = requete(tx)
      .input('s', sql.BigInt, idSeance)
      .input('t', sql.BigInt, l.idTitre)
      .input('o', sql.Decimal(18, 6), l.coursOuverture)
      .input('c', sql.Decimal(18, 6), l.coursCloture)
      .input('p', sql.Decimal(12, 6), l.coursCloturePourcentage)
      .input('h', sql.Decimal(18, 6), l.coursHaut)
      .input('b', sql.Decimal(18, 6), l.coursBas)
      .input('v', sql.Decimal(12, 6), variation)
      .input('source', sql.NVarChar(32), source)
      .input('auteur', sql.NVarChar(128), auteur.login);

    if (!e.idCours) {
      const r = await rq.query(`
        INSERT INTO referentiel.cours_titre
          (id_titre, id_seance, cours_ouverture, cours_cloture, cours_cloture_pourcentage, cours_haut, cours_bas, variation, source, cree_par)
        OUTPUT inserted.id
        VALUES (@t, @s, @o, @c, @p, @h, @b, @v, @source, @auteur)`);
      crees++;
      changements.push({ code: e.code as string, colonnes: ['creation'] });
      const idCours = Number(r.recordset[0]!.id);
      const idEv = await auditer(tx, {
        idUtilisateur: auteur.id, action: 'COURS_SAISI', entite: TABLE, idEntite: idCours, idSeance, idConnexion: auteur.idConnexion,
        detail: { titre: e.code, ...colonnes(l) },
      });
      await historiser(tx, idEv, TABLE, idCours, {}, colonnes(l));
      continue;
    }

    await rq.input('id', sql.BigInt, e.idCours).query(`
      UPDATE referentiel.cours_titre
      SET cours_ouverture = @o, cours_cloture = @c, cours_cloture_pourcentage = @p, cours_haut = @h, cours_bas = @b,
          variation = @v, source = @source, valide = 0, valide_par = NULL, valide_le = NULL,
          modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
    modifies++;
    if (e.valide) devalides++;
    changements.push({ code: e.code as string, colonnes: change });
    const idEv = await auditer(tx, {
      idUtilisateur: auteur.id, action: 'COURS_MODIFIE', entite: TABLE, idEntite: Number(e.idCours), idSeance, idConnexion: auteur.idConnexion,
      detail: { titre: e.code, colonnes: change, validationAnnulee: Boolean(e.valide) },
    });
    await historiser(tx, idEv, TABLE, Number(e.idCours), { ...colonnes(avant), valide: Boolean(e.valide) }, { ...colonnes(l), valide: false });
  }
  return { crees, modifies, devalides };
}

/**
 * Validation des cours (RGM-071) : étape distincte de la saisie, faite par une autre personne que celle qui a
 * saisi ou modifié le cours en dernier.
 */
export async function validerCours(tx: sql.Transaction, auteur: Auteur, idSeance: number, idsCours: number[]) {
  await seanceOuverte(tx, idSeance);
  const r = await requete(tx).input('s', sql.BigInt, idSeance).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(idsCours)).query(`
    SELECT CAST(c.id AS INT) AS id, t.code, c.valide, COALESCE(c.modifie_par, c.cree_par) AS saisiPar,
           CASE WHEN ${COURS_RENSEIGNE('c')} THEN 1 ELSE 0 END AS renseigne
    FROM referentiel.cours_titre c WITH (UPDLOCK, HOLDLOCK)
    JOIN referentiel.titre t ON t.id = c.id_titre
    WHERE c.id_seance = @s AND c.id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
  if (r.recordset.length !== new Set(idsCours).size) {
    throw new ErreurMetier(404, 'COURS_INCONNU', 'Un cours demandé n’existe pas pour cette séance.');
  }
  const aValider = r.recordset.filter((c) => !c.valide);
  const vide = aValider.find((c) => !c.renseigne);
  if (vide) throw new ErreurMetier(409, 'COURS_NON_SAISI', `${vide.code} : pas de cours de clôture à valider.`);
  const siens = aValider.filter((c) => c.saisiPar === auteur.login);
  if (siens.length) {
    throw new ErreurMetier(
      403,
      'VALIDATION_INTERDITE',
      `Vous avez saisi ${siens.length === 1 ? 'ce cours' : 'ces cours'} : une autre personne doit valider (${siens.map((c) => c.code).join(', ')}).`,
    );
  }
  if (!aValider.length) return { valides: 0 };

  await requete(tx)
    .input('ids', sql.NVarChar(sql.MAX), JSON.stringify(aValider.map((c) => c.id)))
    .input('u', sql.BigInt, auteur.id)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE referentiel.cours_titre
      SET valide = 1, valide_par = @u, valide_le = SYSUTCDATETIME()
      WHERE id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'COURS_VALIDES', entite: TABLE, idSeance, idConnexion: auteur.idConnexion,
    detail: { titres: aValider.map((c) => c.code) },
  });
  return { valides: aValider.length };
}

/** Retire la validation de cours de la séance ouverte, par exemple après une erreur constatée. Motif obligatoire. */
export async function annulerValidationCours(tx: sql.Transaction, auteur: Auteur, idSeance: number, idsCours: number[], motif: string) {
  await seanceOuverte(tx, idSeance);
  const r = await requete(tx).input('s', sql.BigInt, idSeance).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(idsCours)).query(`
    UPDATE c SET valide = 0, valide_par = NULL, valide_le = NULL
    OUTPUT inserted.id, t.code
    FROM referentiel.cours_titre c JOIN referentiel.titre t ON t.id = c.id_titre
    WHERE c.id_seance = @s AND c.valide = 1 AND c.id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
  if (r.recordset.length) {
    await auditer(tx, {
      idUtilisateur: auteur.id, action: 'COURS_VALIDATION_ANNULEE', entite: TABLE, idSeance, idConnexion: auteur.idConnexion,
      detail: { titres: r.recordset.map((c) => c.code), motif },
    });
  }
  return { annules: r.recordset.length };
}
