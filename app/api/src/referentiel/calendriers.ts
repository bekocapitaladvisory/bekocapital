import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { dateSql } from '../noyau/calendrier.js';
import { auditer, historiser } from '../securite/depot.js';
import { inserer, mettreAJour, tracerModification } from './ecriture.js';

/**
 * Calendriers de jours ouvrés et cours de change (EXF-295). Le calendrier SOCIETE et celui du marché de l'établissement
 * décident des dates de séance : les dates déjà franchies par une séance sont figées.
 */
const CALENDRIER = 'referentiel.calendrier';
const JOUR_FERIE = 'referentiel.jour_ferie';
const COURS_CHANGE = 'referentiel.cours_change';

export type SaisieCalendrier = { code: string; libelle: string; idPays: number | null };

export async function listerCalendriers(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(c.id AS INT) AS id, c.code, c.libelle, CAST(c.id_pays AS INT) AS id_pays, p.libelle AS pays,
           (SELECT STRING_AGG(m.code, N', ') FROM referentiel.marche m WHERE m.id_calendrier = c.id) AS marches,
           (SELECT COUNT(*) FROM referentiel.jour_ferie j WHERE j.id_calendrier = c.id) AS jours,
           (SELECT MIN(j.date_ferie) FROM referentiel.jour_ferie j
            WHERE j.id_calendrier = c.id AND j.date_ferie >= CAST(SYSUTCDATETIME() AS DATE)) AS prochain
    FROM referentiel.calendrier c LEFT JOIN referentiel.pays p ON p.id = c.id_pays
    ORDER BY CASE WHEN c.code = N'SOCIETE' THEN 0 ELSE 1 END, c.libelle`);
  return {
    calendriers: r.recordset.map((c) => ({
      id: c.id as number, code: c.code as string, libelle: c.libelle as string, idPays: c.id_pays as number | null,
      pays: c.pays as string | null, marches: c.marches as string | null, jours: Number(c.jours),
      prochain: c.prochain ? dateSql(c.prochain as Date) : null,
    })),
    dateFigee: await dateFigee(ex),
  };
}

/** Dernière date couverte par une séance : les jours fériés jusqu'à cette date ne bougent plus. */
async function dateFigee(ex: Executant): Promise<string | null> {
  const r = await requete(ex).query(`SELECT MAX(date_seance) AS d FROM tenue.seance`);
  return r.recordset[0]!.d ? dateSql(r.recordset[0]!.d as Date) : null;
}

async function verifierPays(ex: Executant, idPays: number | null) {
  if (idPays == null) return;
  const r = await requete(ex).input('p', sql.BigInt, idPays).query(`SELECT 1 AS ok FROM referentiel.pays WHERE id = @p`);
  if (!r.recordset.length) throw new ErreurMetier(400, 'PAYS_INCONNU', 'Pays inconnu.');
}

export async function creerCalendrier(tx: sql.Transaction, auteur: Auteur, s: SaisieCalendrier) {
  const r = await requete(tx).input('c', sql.NVarChar(32), s.code)
    .query(`SELECT 1 AS ok FROM referentiel.calendrier WITH (UPDLOCK, HOLDLOCK) WHERE code = @c`);
  if (r.recordset.length) throw new ErreurMetier(409, 'CODE_CALENDRIER_EXISTANT', `Le calendrier ${s.code} existe déjà.`);
  await verifierPays(tx, s.idPays);
  const valeurs = { code: s.code, libelle: s.libelle, id_pays: s.idPays };
  const id = await inserer(tx, CALENDRIER, valeurs, auteur);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'CALENDRIER_CREE', entite: CALENDRIER, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { code: s.code },
  });
  await historiser(tx, idEv, CALENDRIER, id, {}, valeurs);
  return id;
}

/** Le code d'un calendrier ne change pas : SOCIETE est lu par l'ouverture de séance. */
export async function modifierCalendrier(tx: sql.Transaction, auteur: Auteur, id: number, s: Omit<SaisieCalendrier, 'code'>) {
  await verifierPays(tx, s.idPays);
  const valeurs = { libelle: s.libelle, id_pays: s.idPays };
  const maj = await mettreAJour(tx, CALENDRIER, 'id', id, valeurs, auteur);
  if (!maj) throw new ErreurMetier(404, 'CALENDRIER_INCONNU', 'Calendrier introuvable.');
  await tracerModification(tx, auteur, 'CALENDRIER_MODIFIE', CALENDRIER, id, [{ table: CALENDRIER, id, avant: maj.avant, apres: valeurs, changees: maj.changees }]);
}

export async function listerJoursFeries(ex: Executant, idCalendrier: number, annee: number) {
  const r = await requete(ex).input('c', sql.BigInt, idCalendrier).input('a', sql.Int, annee).query(`
    SELECT CAST(id AS INT) AS id, date_ferie, libelle, legacy_id_atlantis FROM referentiel.jour_ferie
    WHERE id_calendrier = @c AND YEAR(date_ferie) = @a ORDER BY date_ferie`);
  const annees = await requete(ex).input('c', sql.BigInt, idCalendrier).query(`
    SELECT DISTINCT YEAR(date_ferie) AS a FROM referentiel.jour_ferie WHERE id_calendrier = @c ORDER BY a`);
  return {
    jours: r.recordset.map((j) => ({
      id: j.id as number, date: dateSql(j.date_ferie as Date), libelle: j.libelle as string | null, atlantis: j.legacy_id_atlantis != null,
    })),
    annees: annees.recordset.map((a) => a.a as number),
  };
}

async function exigerDateLibre(ex: Executant, date: string) {
  const figee = await dateFigee(ex);
  if (figee && date <= figee) {
    throw new ErreurMetier(409, 'DATE_FIGEE', `Les jours jusqu’au ${figee} sont couverts par une séance : ils ne se modifient plus.`);
  }
}

export async function ajouterJourFerie(tx: sql.Transaction, auteur: Auteur, idCalendrier: number, date: string, libelle: string) {
  const c = await requete(tx).input('c', sql.BigInt, idCalendrier).query(`SELECT code FROM referentiel.calendrier WHERE id = @c`);
  if (!c.recordset.length) throw new ErreurMetier(404, 'CALENDRIER_INCONNU', 'Calendrier introuvable.');
  await exigerDateLibre(tx, date);
  const d = await requete(tx).input('c', sql.BigInt, idCalendrier).input('d', sql.Date, date)
    .query(`SELECT 1 AS ok FROM referentiel.jour_ferie WITH (UPDLOCK, HOLDLOCK) WHERE id_calendrier = @c AND date_ferie = @d`);
  if (d.recordset.length) throw new ErreurMetier(409, 'JOUR_DEJA_FERIE', `Le ${date} est déjà férié dans ce calendrier.`);
  const valeurs = { id_calendrier: idCalendrier, date_ferie: date, libelle };
  const id = await inserer(tx, JOUR_FERIE, valeurs, auteur);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'JOUR_FERIE_AJOUTE', entite: JOUR_FERIE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { calendrier: c.recordset[0]!.code, date, libelle },
  });
  await historiser(tx, idEv, JOUR_FERIE, id, {}, valeurs);
  return id;
}

export async function retirerJourFerie(tx: sql.Transaction, auteur: Auteur, id: number) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT CAST(j.id_calendrier AS INT) AS id_calendrier, j.date_ferie, j.libelle, c.code
    FROM referentiel.jour_ferie j WITH (UPDLOCK, HOLDLOCK) JOIN referentiel.calendrier c ON c.id = j.id_calendrier WHERE j.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'JOUR_FERIE_INCONNU', 'Jour férié introuvable.');
  const j = r.recordset[0]!;
  const date = dateSql(j.date_ferie as Date);
  await exigerDateLibre(tx, date);
  await requete(tx).input('id', sql.BigInt, id).query(`DELETE FROM referentiel.jour_ferie WHERE id = @id`);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'JOUR_FERIE_RETIRE', entite: JOUR_FERIE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { calendrier: j.code, date, libelle: j.libelle },
  });
  await historiser(tx, idEv, JOUR_FERIE, id, { id_calendrier: j.id_calendrier, date_ferie: date, libelle: j.libelle }, {});
}

/**
 * Cours de change de la séance : une ligne par devise active, exprimée en devise système (1 unité = taux XAF).
 * Le cours précédent est celui de la dernière séance antérieure qui en porte un.
 */
export async function listerCoursChange(ex: Executant, idSeance: number | null) {
  const s = await requete(ex).input('s', sql.BigInt, idSeance).query(`
    SELECT TOP (1) CAST(id AS INT) AS id, date_seance, statut FROM tenue.seance
    WHERE (@s IS NULL AND statut = N'OUVERTE') OR id = @s ORDER BY date_seance DESC`);
  const seance = s.recordset[0]
    ? { id: s.recordset[0].id as number, dateSeance: dateSql(s.recordset[0].date_seance as Date), statut: s.recordset[0].statut as string }
    : null;
  const sys = await requete(ex).query(`SELECT code_iso, libelle FROM referentiel.devise WHERE devise_systeme = 1`);
  const deviseSysteme = sys.recordset[0]!.code_iso as string;
  const r = await requete(ex).input('s', sql.BigInt, seance?.id ?? null).input('sys', sql.NVarChar(3), deviseSysteme).query(`
    SELECT d.code_iso, d.libelle, d.symbole, d.nb_decimales,
           c.taux, c.source, c.modifie_le, c.cree_le, COALESCE(c.modifie_par, c.cree_par) AS saisi_par,
           p.taux AS taux_precedent, ps.date_seance AS date_precedente
    FROM referentiel.devise d
    LEFT JOIN referentiel.cours_change c
      ON c.code_devise_source = d.code_iso AND c.code_devise_cible = @sys AND c.id_seance = @s
    OUTER APPLY (SELECT TOP (1) x.taux, x.id_seance FROM referentiel.cours_change x
                 JOIN tenue.seance xs ON xs.id = x.id_seance
                 WHERE x.code_devise_source = d.code_iso AND x.code_devise_cible = @sys
                   AND xs.date_seance < COALESCE((SELECT date_seance FROM tenue.seance WHERE id = @s), '9999-12-31')
                 ORDER BY xs.date_seance DESC) p
    LEFT JOIN tenue.seance ps ON ps.id = p.id_seance
    WHERE d.actif = 1 AND d.devise_systeme = 0
    ORDER BY CASE d.code_iso WHEN N'EUR' THEN 0 WHEN N'USD' THEN 1 WHEN N'XOF' THEN 2 ELSE 3 END, d.code_iso`);
  return {
    seance,
    deviseSysteme,
    cours: r.recordset.map((c) => ({
      devise: c.code_iso as string, libelle: c.libelle as string, symbole: c.symbole as string | null,
      taux: c.taux == null ? null : Number(c.taux), source: c.source as string | null, saisiPar: c.saisi_par as string | null,
      tauxPrecedent: c.taux_precedent == null ? null : Number(c.taux_precedent),
      datePrecedente: c.date_precedente ? dateSql(c.date_precedente as Date) : null,
    })),
  };
}

export type SaisieCoursChange = { devise: string; taux: number; source: string | null };

export async function saisirCoursChange(tx: sql.Transaction, auteur: Auteur, idSeance: number, lignes: SaisieCoursChange[]) {
  const s = await requete(tx).input('s', sql.BigInt, idSeance)
    .query(`SELECT date_seance, statut FROM tenue.seance WITH (UPDLOCK, HOLDLOCK) WHERE id = @s`);
  if (!s.recordset.length) throw new ErreurMetier(404, 'SEANCE_INCONNUE', 'Séance introuvable.');
  if (s.recordset[0]!.statut !== 'OUVERTE') {
    throw new ErreurMetier(409, 'SEANCE_NON_OUVERTE', `La séance du ${dateSql(s.recordset[0]!.date_seance as Date)} est clôturée : ses cours ne se modifient plus.`);
  }
  const sys = (await requete(tx).query(`SELECT code_iso FROM referentiel.devise WHERE devise_systeme = 1`)).recordset[0]!.code_iso as string;
  let modifies = 0;
  for (const l of lignes) {
    const d = await requete(tx).input('d', sql.NVarChar(3), l.devise)
      .query(`SELECT actif, devise_systeme FROM referentiel.devise WHERE code_iso = @d`);
    if (!d.recordset.length || !d.recordset[0]!.actif || d.recordset[0]!.devise_systeme) {
      throw new ErreurMetier(400, 'DEVISE_INVALIDE', `${l.devise} n’est pas une devise étrangère active.`);
    }
    const e = await requete(tx).input('d', sql.NVarChar(3), l.devise).input('sys', sql.NVarChar(3), sys).input('s', sql.BigInt, idSeance).query(`
      SELECT CAST(id AS INT) AS id FROM referentiel.cours_change WITH (UPDLOCK, HOLDLOCK)
      WHERE code_devise_source = @d AND code_devise_cible = @sys AND id_seance = @s`);
    const valeurs = { taux: l.taux, source: l.source };
    if (e.recordset.length) {
      const id = e.recordset[0]!.id as number;
      const maj = (await mettreAJour(tx, COURS_CHANGE, 'id', id, valeurs, auteur))!;
      if (await tracerModification(tx, auteur, 'COURS_CHANGE_MODIFIE', COURS_CHANGE, id,
        [{ table: COURS_CHANGE, id, avant: maj.avant, apres: valeurs, changees: maj.changees }], { devise: l.devise, idSeance })) modifies++;
    } else {
      const complet = { code_devise_source: l.devise, code_devise_cible: sys, id_seance: idSeance, ...valeurs };
      const id = await inserer(tx, COURS_CHANGE, complet, auteur);
      const idEv = await auditer(tx, {
        idUtilisateur: auteur.id, action: 'COURS_CHANGE_SAISI', entite: COURS_CHANGE, idEntite: id, idConnexion: auteur.idConnexion,
        detail: { devise: l.devise, taux: l.taux, idSeance },
      });
      await historiser(tx, idEv, COURS_CHANGE, id, {}, complet);
      modifies++;
    }
  }
  return { modifies };
}
