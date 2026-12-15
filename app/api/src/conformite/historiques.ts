import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { type Colonne, versCsv } from '../noyau/csv.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { jourDeReference } from './surveillance.js';

/**
 * Historiques des transactions LAB-FT (EXF-240, EXF-241, Q-93), comme les écrans « historiques transactions » d'Atlantis :
 * ventes de titres en moins-value, ventes dans un délai après l'entrée des titres, achats au-delà d'un montant,
 * apports ou retraits de liquidités au-delà d'un montant, cumuls d'apports et de retraits par client sur la période.
 *
 * Lecture seule. Seules comptent les opérations validées qu'aucune extourne validée n'a annulées ; les extournes
 * elles-mêmes sont écartées. Le lecteur ne voit que les comptes de son périmètre.
 *
 * Le prix de revient d'une vente est le CMP noté sur la transaction ; à défaut (ventes reprises d'Atlantis), il est
 * estimé par la moyenne pondérée des entrées valorisées du titre sur le compte avant la vente, et signalé comme tel.
 */

export const HISTORIQUES = ['MOINS_VALUES', 'VENTES_RAPIDES', 'ACHATS', 'ESPECES', 'CUMULS'] as const;
export type Historique = (typeof HISTORIQUES)[number];

export const VENTES = ['VTT', 'VTT_NC', 'RFCP', 'RPRO', 'VEN_MAT'] as const;
export const ACHATS = ['ACH', 'ACH_NC', 'SOUS', 'SFCP', 'SPRO', 'SOUS_MAT'] as const;
export const APPORTS = ['APL'] as const;
export const RETRAITS = ['RTL'] as const;

export const DELAI_PAR_DEFAUT = 30;
const MOIS_PAR_DEFAUT = 3;
const LIMITE_EXPORT = 10_000;

export interface FiltreHistorique {
  du?: string;
  au?: string;
  recherche?: string;
  /** Moins-value minimale, ou montant minimal d'une opération ou d'un cumul. */
  montant?: number;
  /** Ventes rapides : nombre de jours au plus entre l'entrée des titres et la vente. */
  delai?: number;
  /** Apports, retraits ou les deux (onglet ESPECES). */
  sens?: 'APPORT' | 'RETRAIT';
}

const liste = (codes: readonly string[]) => codes.map((c) => `N'${c}'`).join(', ');

const valide = (o: string) => `${o}.statut = N'VALIDEE' AND ${o}.id_operation_contrepassee IS NULL
  AND NOT EXISTS (SELECT 1 FROM tenue.operation x WHERE x.id_operation_contrepassee = ${o}.id AND x.statut = N'VALIDEE')`;

const SOURCE = `
  FROM tenue.operation o
  JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
  JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
  JOIN referentiel.client cl ON cl.id = ct.id_client
  JOIN referentiel.tiers t ON t.id = cl.id_tiers`;

const FILTRE = `${valide('o')} AND o.date_operation BETWEEN @du AND @au AND ${compteVisible('ct')}
  AND (@motif IS NULL OR t.code LIKE @motif ESCAPE N'\\' OR cl.numero_client LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\'
       OR (${clientVisible('cl')} AND t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'))`;

const CLIENT = `CAST(cl.id AS INT) AS idClient, t.code AS codeClient,
  CASE WHEN ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END AS nomClient`;

const OPERATION = `CAST(o.id AS INT) AS id, o.numero, ${jour('o.date_operation', 'date')}, ty.code AS type, ty.libelle AS typeLibelle,
  ${CLIENT}, CAST(ct.id AS INT) AS idCompte, ct.numero AS compte, o.code_devise AS devise`;

const TITRE = `CAST(ti.id AS INT) AS idTitre, ti.code AS codeTitre, ti.libelle AS titre, o.quantite, o.prix, o.montant_brut AS montantBrut,
  o.montant_net AS montantNet`;

/** Entrées valorisées du titre sur le compte avant la vente : CMP estimé quand la transaction n'en porte pas. */
const CMP_ESTIME = `OUTER APPLY (
  SELECT SUM(mt.quantite * mt.prix_unitaire) / NULLIF(SUM(mt.quantite), 0) AS cmp
  FROM tenue.mouvement_titre mt JOIN tenue.operation oe ON oe.id = mt.id_operation
  WHERE mt.id_compte_titre = o.id_compte_titre AND mt.id_titre = o.id_titre AND mt.sens = N'CREDIT' AND mt.prix_unitaire > 0
    AND ${valide('oe')} AND (oe.date_operation < o.date_operation OR (oe.date_operation = o.date_operation AND oe.id < o.id))) est`;

/** Dernière entrée des titres vendus sur le compte, dans le délai ; la reprise d'Atlantis n'est pas une entrée. */
const DERNIERE_ENTREE = `CROSS APPLY (
  SELECT TOP (1) CAST(oe.id AS INT) AS idEntree, oe.numero AS operationEntree, oe.date_operation AS dateEntree,
         tye.libelle AS natureEntree, mt.quantite AS quantiteEntree
  FROM tenue.mouvement_titre mt
  JOIN tenue.operation oe ON oe.id = mt.id_operation
  JOIN referentiel.type_operation tye ON tye.id = oe.id_type_operation
  WHERE mt.id_compte_titre = o.id_compte_titre AND mt.id_titre = o.id_titre AND mt.sens = N'CREDIT' AND oe.id <> o.id
    AND ISNULL(tye.famille, N'') <> N'REPRISE' AND ${valide('oe')}
    AND oe.date_operation <= o.date_operation AND oe.date_operation >= DATEADD(DAY, -@delai, o.date_operation)
  ORDER BY oe.date_operation DESC, oe.id DESC) e`;

function requeteHistorique(h: Historique): { select: string; ordre: string } {
  switch (h) {
    case 'MOINS_VALUES':
      return {
        select: `
          SELECT * FROM (
            SELECT ${OPERATION}, ${TITRE}, COALESCE(tt.cmp, est.cmp) AS cmp,
                   CAST(CASE WHEN tt.cmp IS NULL THEN 1 ELSE 0 END AS BIT) AS cmpEstime,
                   (o.prix - COALESCE(tt.cmp, est.cmp)) * o.quantite AS resultat
            ${SOURCE}
            JOIN referentiel.titre ti ON ti.id = o.id_titre
            LEFT JOIN marche.transaction_titre tt ON tt.id_operation = o.id
            ${CMP_ESTIME}
            WHERE ty.code IN (${liste(VENTES)}) AND ${FILTRE}) v
          WHERE v.prix < v.cmp AND (@montant IS NULL OR -v.resultat >= @montant)`,
        ordre: 'resultat ASC, date DESC, id DESC',
      };
    case 'VENTES_RAPIDES':
      return {
        select: `
          SELECT ${OPERATION}, ${TITRE}, e.idEntree, e.operationEntree, ${jour('e.dateEntree', 'dateEntree')}, e.natureEntree,
                 e.quantiteEntree, DATEDIFF(DAY, e.dateEntree, o.date_operation) AS jours
          ${SOURCE}
          JOIN referentiel.titre ti ON ti.id = o.id_titre
          ${DERNIERE_ENTREE}
          WHERE ty.code IN (${liste(VENTES)}) AND ${FILTRE} AND (@montant IS NULL OR o.montant_brut >= @montant)`,
        ordre: 'jours ASC, date DESC, id DESC',
      };
    case 'ACHATS':
      return {
        select: `
          SELECT ${OPERATION}, ${TITRE}
          ${SOURCE}
          JOIN referentiel.titre ti ON ti.id = o.id_titre
          WHERE ty.code IN (${liste(ACHATS)}) AND ${FILTRE} AND (@montant IS NULL OR o.montant_brut >= @montant)`,
        ordre: 'montantBrut DESC, date DESC, id DESC',
      };
    case 'ESPECES':
      return {
        select: `
          SELECT ${OPERATION}, CASE WHEN ty.code IN (${liste(APPORTS)}) THEN N'APPORT' ELSE N'RETRAIT' END AS sens,
                 o.montant_brut AS montantBrut, o.montant_net AS montantNet, o.libelle
          ${SOURCE}
          WHERE ${FILTRE} AND (@montant IS NULL OR o.montant_brut >= @montant)
            AND ((ISNULL(@sens, N'APPORT') = N'APPORT' AND ty.code IN (${liste(APPORTS)}))
              OR (ISNULL(@sens, N'RETRAIT') = N'RETRAIT' AND ty.code IN (${liste(RETRAITS)})))`,
        ordre: 'montantBrut DESC, date DESC, id DESC',
      };
    case 'CUMULS':
      return {
        select: `
          SELECT CAST(cl.id AS INT) AS id, ${CLIENT}, c.devise, c.nombreApports, c.apports, c.nombreRetraits, c.retraits,
                 ${jour('c.premiere', 'premiere')}, ${jour('c.derniere', 'derniere')}
          FROM (
            SELECT cl.id AS idClient, o.code_devise AS devise,
                   SUM(CASE WHEN ty.code IN (${liste(APPORTS)}) THEN 1 ELSE 0 END) AS nombreApports,
                   SUM(CASE WHEN ty.code IN (${liste(APPORTS)}) THEN o.montant_brut ELSE 0 END) AS apports,
                   SUM(CASE WHEN ty.code IN (${liste(RETRAITS)}) THEN 1 ELSE 0 END) AS nombreRetraits,
                   SUM(CASE WHEN ty.code IN (${liste(RETRAITS)}) THEN o.montant_brut ELSE 0 END) AS retraits,
                   MIN(o.date_operation) AS premiere, MAX(o.date_operation) AS derniere
            ${SOURCE}
            WHERE ty.code IN (${liste([...APPORTS, ...RETRAITS])}) AND ${FILTRE}
            GROUP BY cl.id, o.code_devise) c
          JOIN referentiel.client cl ON cl.id = c.idClient
          JOIN referentiel.tiers t ON t.id = cl.id_tiers
          WHERE @montant IS NULL OR c.apports >= @montant OR c.retraits >= @montant`,
        ordre: `CASE WHEN apports > retraits THEN apports ELSE retraits END DESC, codeClient`,
      };
  }
}

const NUMERIQUES = ['quantite', 'prix', 'montantBrut', 'montantNet', 'cmp', 'resultat', 'quantiteEntree', 'jours',
  'nombreApports', 'apports', 'nombreRetraits', 'retraits'] as const;

const normaliser = (x: Record<string, unknown>) => {
  const l: Record<string, unknown> = { ...x };
  for (const k of NUMERIQUES) if (k in l) l[k] = l[k] == null ? null : Number(l[k]);
  if ('cmpEstime' in l) l.cmpEstime = Boolean(l.cmpEstime);
  return l;
};

const reculerMois = (j: string, mois: number) => {
  const d = new Date(`${j}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - mois);
  return d.toISOString().slice(0, 10);
};

/** Seuil déclaratif (scénario LABFT_SEUIL_DECLARATIF) proposé comme montant par défaut : celui en vigueur, à défaut le dernier fixé. */
async function seuilDeclaratif(ex: Executant, d: string): Promise<number | null> {
  const r = await requete(ex).input('d', sql.Date, d).query(`
    SELECT TOP (1) montant_seuil AS seuil FROM conformite.scenario_alerte
    WHERE code = N'LABFT_SEUIL_DECLARATIF' AND actif = 1 AND id_compte_titre IS NULL AND id_type_operation IS NULL
    ORDER BY CASE WHEN date_debut <= @d AND (date_fin IS NULL OR date_fin >= @d) THEN 0 ELSE 1 END, date_debut DESC`);
  const s = r.recordset[0]?.seuil;
  return s == null ? null : Number(s);
}

/** Bornes et seuils par défaut des écrans d'historique : trois mois jusqu'à la séance, seuil déclaratif, 30 jours. */
export async function parametres(ex: Executant) {
  const au = await jourDeReference(ex);
  return { du: reculerMois(au, MOIS_PAR_DEFAUT), au, seuil: await seuilDeclaratif(ex, au), delai: DELAI_PAR_DEFAUT };
}

async function bornes(ex: Executant, f: FiltreHistorique) {
  const p = await parametres(ex);
  const au = f.au ?? p.au;
  const du = f.du ?? reculerMois(au, MOIS_PAR_DEFAUT);
  if (du > au) throw new ErreurMetier(400, 'DATES_INVALIDES', 'La date de début suit la date de fin.');
  return { du, au };
}

async function executer(ex: Executant, l: Lecteur, h: Historique, f: FiltreHistorique, saut: number, n: number) {
  const { du, au } = await bornes(ex, f);
  const { select, ordre } = requeteHistorique(h);
  const r = await avecLecteur(requete(ex), l)
    .input('du', sql.Date, du).input('au', sql.Date, au).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('montant', sql.Decimal(18, 4), f.montant ?? null).input('delai', sql.Int, f.delai ?? DELAI_PAR_DEFAUT)
    .input('sens', sql.NVarChar(8), f.sens ?? null).input('saut', sql.Int, saut).input('n', sql.Int, n)
    .query(`${select} ORDER BY ${ordre} OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return { du, au, lignes: r.recordset.map(normaliser) };
}

export async function lister(ex: Executant, l: Lecteur, h: Historique, f: FiltreHistorique & { page: number }) {
  const r = await executer(ex, l, h, f, (f.page - 1) * TAILLE_PAGE, TAILLE_PAGE + 1);
  return { du: r.du, au: r.au, ...decouper(r.lignes) };
}

// ---------------------------------------------------------------------------------------------------------------
// Export

type Ligne = Record<string, unknown>;
const v = (k: string) => (x: Ligne) => x[k] as string | number | boolean | null;

const OP: Colonne<Ligne>[] = [
  { titre: 'Date', valeur: v('date') },
  { titre: 'Opération', valeur: v('numero') },
  { titre: 'Type', valeur: v('typeLibelle') },
  { titre: 'Client', valeur: v('codeClient') },
  { titre: 'Nom', valeur: v('nomClient') },
  { titre: 'Compte', valeur: v('compte') },
];
const TI: Colonne<Ligne>[] = [
  { titre: 'Titre', valeur: v('codeTitre') },
  { titre: 'Libellé du titre', valeur: v('titre') },
  { titre: 'Quantité', valeur: v('quantite') },
  { titre: 'Prix', valeur: v('prix') },
  { titre: 'Montant brut', valeur: v('montantBrut') },
];

const COLONNES: Record<Historique, Colonne<Ligne>[]> = {
  MOINS_VALUES: [...OP, ...TI, { titre: 'CMP', valeur: v('cmp') }, { titre: 'CMP estimé', valeur: v('cmpEstime') },
    { titre: 'Moins-value', valeur: v('resultat') }, { titre: 'Devise', valeur: v('devise') }],
  VENTES_RAPIDES: [...OP, ...TI, { titre: 'Entrée des titres', valeur: v('dateEntree') }, { titre: 'Nature de l’entrée', valeur: v('natureEntree') },
    { titre: 'Opération d’entrée', valeur: v('operationEntree') }, { titre: 'Quantité entrée', valeur: v('quantiteEntree') },
    { titre: 'Jours de détention', valeur: v('jours') }, { titre: 'Devise', valeur: v('devise') }],
  ACHATS: [...OP, ...TI, { titre: 'Montant net', valeur: v('montantNet') }, { titre: 'Devise', valeur: v('devise') }],
  ESPECES: [...OP, { titre: 'Sens', valeur: (x) => (x.sens === 'APPORT' ? 'Apport' : 'Retrait') },
    { titre: 'Montant brut', valeur: v('montantBrut') }, { titre: 'Montant net', valeur: v('montantNet') },
    { titre: 'Devise', valeur: v('devise') }, { titre: 'Libellé', valeur: v('libelle') }],
  CUMULS: [{ titre: 'Client', valeur: v('codeClient') }, { titre: 'Nom', valeur: v('nomClient') }, { titre: 'Devise', valeur: v('devise') },
    { titre: 'Apports', valeur: v('nombreApports') }, { titre: 'Total des apports', valeur: v('apports') },
    { titre: 'Retraits', valeur: v('nombreRetraits') }, { titre: 'Total des retraits', valeur: v('retraits') },
    { titre: 'Première opération', valeur: v('premiere') }, { titre: 'Dernière opération', valeur: v('derniere') }],
};

const NOMS: Record<Historique, string> = {
  MOINS_VALUES: 'ventes_moins_value', VENTES_RAPIDES: 'ventes_rapides', ACHATS: 'achats', ESPECES: 'apports_retraits', CUMULS: 'cumuls_especes',
};

/** Fichier CSV de tout l'historique filtré ; l'export, qui fait sortir des données de clients, est tracé. */
export async function exporter(tx: sql.Transaction, auteur: Auteur, l: Lecteur, h: Historique, f: FiltreHistorique) {
  const r = await executer(tx, l, h, f, 0, LIMITE_EXPORT + 1);
  if (r.lignes.length > LIMITE_EXPORT) {
    throw new ErreurMetier(413, 'EXPORT_TROP_LONG', `Plus de ${LIMITE_EXPORT.toLocaleString('fr-FR')} lignes : resserrez la période ou les filtres.`);
  }
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'HISTORIQUE_LABFT_EXPORTE', entite: 'tenue.operation',
    idConnexion: auteur.idConnexion, detail: { historique: h, ...f, du: r.du, au: r.au, lignes: r.lignes.length },
  });
  return { nom: `labft_${NOMS[h]}_${r.du}_${r.au}.csv`, contenu: versCsv(COLONNES[h], r.lignes) };
}
