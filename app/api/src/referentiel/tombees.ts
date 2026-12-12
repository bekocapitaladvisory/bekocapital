import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import { jourDe } from '../noyau/calendrier.js';
import { jour } from '../portefeuille/lecture.js';

/**
 * Calendrier des tombées de coupons (EXF-114, EXF-115) et bandeau des prochains paiements (EXF-040) : lecture des
 * échéances des tableaux d'amortissement validés. Une tombée est remboursée quand son paiement aux porteurs est validé
 * (EXF-180) ; les jours restants se comptent depuis la date du jour.
 */

/** Au-delà, la liste demande une période plus courte : elle est faite pour être imprimée. */
export const LIGNES_MAX = 5000;
/** Le bandeau annonce les tombées des prochains jours. */
export const HORIZON_BANDEAU = 30;
const BANDEAU_MAX = 20;

export interface Criteres {
  du: string;
  au: string;
  typeTitre?: string;
  typeMarche?: string;
  modeAmortissement?: string;
}

export interface Tombee {
  id: number; numero: number; dateEcheance: string; idTitre: number; titre: string; titreLibelle: string; typeTitre: string;
  typeMarche: string | null; modeAmortissement: string | null; modeAmortissementLibelle: string | null;
  periodicite: string | null; periodiciteLibelle: string | null; dureeMois: number | null; emetteur: string | null;
  nombreTitres: number; titresAmortis: number; valeurNominale: number; capitalActuel: number; interets: number;
  capitalRembourse: number; annuite: number; capitalRestant: number; joursRestants: number; rembourse: boolean;
}

const MONTANTS = ['nombreTitres', 'titresAmortis', 'valeurNominale', 'capitalActuel', 'interets', 'capitalRembourse', 'annuite', 'capitalRestant'] as const;

const TOMBEE = `
  SELECT CAST(ec.id AS INT) AS id, ec.numero, ${jour('ec.date_echeance', 'dateEcheance')}, CAST(ti.id AS INT) AS idTitre,
         ti.code AS titre, ti.libelle AS titreLibelle, ti.type_titre AS typeTitre, o.type_marche AS typeMarche,
         o.mode_amortissement AS modeAmortissement, ma.libelle AS modeAmortissementLibelle,
         o.periodicite, pe.libelle AS periodiciteLibelle,
         DATEDIFF(MONTH, COALESCE(o.date_jouissance, ti.date_emission), COALESCE(o.date_echeance, ti.date_fin)) AS dureeMois,
         COALESCE(so.sigle, so.raison_sociale) AS emetteur,
         ISNULL(ec.nombre_titres, 0) AS nombreTitres, ISNULL(ec.titres_amortis, 0) AS titresAmortis,
         ISNULL(ec.valeur_nominale, 0) AS valeurNominale, ISNULL(ec.capital_debut, 0) AS capitalActuel,
         ISNULL(ec.interets, 0) AS interets, ISNULL(ec.capital_rembourse, 0) AS capitalRembourse,
         ISNULL(ec.annuite, 0) AS annuite, ISNULL(ec.capital_restant, 0) AS capitalRestant,
         DATEDIFF(DAY, @aujourdhui, ec.date_echeance) AS joursRestants, ec.rembourse
  FROM referentiel.titre_echeancier ec
  JOIN referentiel.titre_tableau_amortissement ta ON ta.id = ec.id_tableau_amortissement AND ta.statut = N'VALIDE'
  JOIN referentiel.titre ti ON ti.id = ta.id_titre
  LEFT JOIN referentiel.titre_obligataire o ON o.id_titre = ti.id
  LEFT JOIN referentiel.liste_valeur ma ON ma.code_domaine = N'MODE_AMORTISSEMENT' AND ma.code = o.mode_amortissement
  LEFT JOIN referentiel.liste_valeur pe ON pe.code_domaine = N'PERIODICITE' AND pe.code = o.periodicite
  LEFT JOIN referentiel.emetteur e ON e.id = ti.id_emetteur
  LEFT JOIN referentiel.societe so ON so.id = e.id_societe`;

const versTombee = (x: Record<string, unknown>): Tombee => {
  const t = { ...x, rembourse: Boolean(x.rembourse), joursRestants: Number(x.joursRestants) } as unknown as Tombee;
  for (const c of MONTANTS) t[c] = Number(x[c]);
  t.dureeMois = x.dureeMois == null ? null : Number(x.dureeMois);
  return t;
};

async function dateSeance(ex: Executant): Promise<string | null> {
  const r = await requete(ex).query(`SELECT ${jour('date_seance', 'd')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  return (r.recordset[0]?.d as string | undefined) ?? null;
}

/** Tombées d'une période, avec leurs totaux ; le calendrier les lit mois par mois, la liste détaillée avec ses filtres. */
export async function lister(ex: Executant, c: Criteres, aujourdhui = jourDe(new Date())) {
  if (c.du > c.au) throw new ErreurMetier(400, 'PERIODE_INVALIDE', 'La date de début doit précéder la date de fin.');
  const r = await requete(ex)
    .input('du', sql.Date, c.du)
    .input('au', sql.Date, c.au)
    .input('aujourdhui', sql.Date, aujourdhui)
    .input('typeTitre', sql.NVarChar(8), c.typeTitre ?? null)
    .input('typeMarche', sql.NVarChar(64), c.typeMarche ?? null)
    .input('mode', sql.NVarChar(64), c.modeAmortissement ?? null)
    .query(`
      SELECT TOP (${LIGNES_MAX + 1}) * FROM (${TOMBEE}) x
      WHERE x.dateEcheance BETWEEN CONVERT(CHAR(10), @du, 23) AND CONVERT(CHAR(10), @au, 23)
        AND (@typeTitre IS NULL OR x.typeTitre = @typeTitre)
        AND (@typeMarche IS NULL OR x.typeMarche = @typeMarche)
        AND (@mode IS NULL OR x.modeAmortissement = @mode)
      ORDER BY x.dateEcheance, x.titre, x.numero`);
  if (r.recordset.length > LIGNES_MAX) {
    throw new ErreurMetier(422, 'TROP_DE_LIGNES', `Plus de ${LIGNES_MAX} tombées sur la période : réduisez-la.`);
  }
  const lignes = r.recordset.map(versTombee);
  const somme = (k: 'interets' | 'capitalRembourse' | 'annuite') => lignes.reduce((s, l) => s + l[k], 0);
  return {
    criteres: c,
    aujourdhui,
    dateSeance: await dateSeance(ex),
    lignes,
    totaux: { nombre: lignes.length, interets: somme('interets'), capitalRembourse: somme('capitalRembourse'), annuite: somme('annuite') },
  };
}

/** Filtres de la liste détaillée : types de titres et modes d'amortissement présents dans les tableaux validés. */
export async function filtres(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT DISTINCT N'TYPE' AS genre, ti.type_titre AS code, ti.type_titre AS libelle
    FROM referentiel.titre_tableau_amortissement ta JOIN referentiel.titre ti ON ti.id = ta.id_titre WHERE ta.statut = N'VALIDE'
    UNION
    SELECT DISTINCT N'MODE', o.mode_amortissement, ISNULL(ma.libelle, o.mode_amortissement)
    FROM referentiel.titre_tableau_amortissement ta
    JOIN referentiel.titre_obligataire o ON o.id_titre = ta.id_titre
    LEFT JOIN referentiel.liste_valeur ma ON ma.code_domaine = N'MODE_AMORTISSEMENT' AND ma.code = o.mode_amortissement
    WHERE ta.statut = N'VALIDE' AND o.mode_amortissement IS NOT NULL
    UNION
    SELECT DISTINCT N'MARCHE', o.type_marche, o.type_marche
    FROM referentiel.titre_tableau_amortissement ta JOIN referentiel.titre_obligataire o ON o.id_titre = ta.id_titre
    WHERE ta.statut = N'VALIDE' AND o.type_marche IS NOT NULL`);
  const de = (g: string) => r.recordset.filter((x) => x.genre === g).map((x) => ({ code: x.code as string, libelle: x.libelle as string }));
  return { typesTitre: de('TYPE'), modesAmortissement: de('MODE'), typesMarche: de('MARCHE') };
}

/** Bandeau défilant (EXF-040) : tombées non encore payées des prochains jours, les plus proches d'abord. */
export async function bandeau(ex: Executant, aujourdhui = jourDe(new Date())) {
  const r = await requete(ex)
    .input('aujourdhui', sql.Date, aujourdhui)
    .input('horizon', sql.Int, HORIZON_BANDEAU)
    .query(`
      SELECT * FROM (${TOMBEE}) x
      WHERE x.rembourse = 0 AND x.joursRestants BETWEEN 0 AND @horizon
      ORDER BY x.dateEcheance, x.titre, x.numero`);
  const lignes = r.recordset.map(versTombee);
  return {
    aujourdhui,
    horizon: HORIZON_BANDEAU,
    nombre: lignes.length,
    tombees: lignes.slice(0, BANDEAU_MAX).map((l) => ({
      id: l.id, dateEcheance: l.dateEcheance, joursRestants: l.joursRestants, titre: l.titre, titreLibelle: l.titreLibelle,
      interets: l.interets, capitalRembourse: l.capitalRembourse,
    })),
  };
}
