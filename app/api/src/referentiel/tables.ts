import { z } from 'zod';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { auditer, historiser } from '../securite/depot.js';
import { inserer, mettreAJour, normaliser, tracerModification, type Colonnes } from './ecriture.js';

/**
 * Tables de référence à attributs des paramètres généraux (EXF-293, EXF-294) : types de client, catégories de compte,
 * segments, documents KYC, pays, localités, devises, plages de numéros de compte. Chaque table se décrit par ses champs ;
 * le code d'une ligne ne change pas après création et aucune ligne ne se supprime (les fiches la référencent).
 */
type TypeChamp = 'texte' | 'entier' | 'booleen' | 'personne' | 'choix' | 'pays' | 'localite';

export type Champ = {
  cle: string;
  colonne: string;
  libelle: string;
  type: TypeChamp;
  max?: number;
  min?: number;
  requis?: boolean;
  /** Saisi à la création seulement. */
  fige?: boolean;
  /** Affiché, jamais saisi. */
  lecture?: boolean;
  unique?: boolean;
  majuscules?: boolean;
  motif?: string;
  choix?: { valeur: string; libelle: string }[];
  aide?: string;
};

type Avant = Record<string, unknown> | null;

type TableReference = {
  code: string;
  libelle: string;
  groupe: string;
  description: string;
  table: string;
  champs: Champ[];
  ordre: string;
  filtre?: string;
  actif?: string;
  /** Sous-requête comptant les fiches qui référencent la ligne `t`. */
  usages?: string;
  libelleUsages?: string;
  controler?: (ex: Executant, v: Colonnes, id: number | null, avant: Avant) => Promise<void>;
  completer?: (v: Colonnes) => Colonnes;
};

const code = (colonne = 'code', max = 32): Champ => ({
  cle: 'code', colonne, libelle: 'Code', type: 'texte', max, requis: true, fige: true, unique: true, majuscules: true, motif: '^[A-Z0-9_-]+$',
});
const libelle: Champ = { cle: 'libelle', colonne: 'libelle', libelle: 'Libellé', type: 'texte', max: 255, requis: true };
const personne: Champ = { cle: 'typePersonne', colonne: 'type_personne', libelle: 'Type de personne', type: 'personne' };
const regulateur: Champ = { cle: 'codeRegulateur', colonne: 'code_regulateur', libelle: 'Code régulateur', type: 'texte', max: 32 };
const compta: Champ = { cle: 'codeCompta', colonne: 'code_compta', libelle: 'Code comptable', type: 'texte', max: 32 };
const prefixe: Champ = { cle: 'prefixe', colonne: 'prefixe', libelle: 'Préfixe', type: 'texte', max: 16, majuscules: true };
const longueur: Champ = { cle: 'longueur', colonne: 'longueur', libelle: 'Longueur du numéro', type: 'entier', min: 1, max: 12 };
const actif: Champ = { cle: 'actif', colonne: 'actif', libelle: 'Actif', type: 'booleen' };

const NIVEAUX_LOCALITE = { VILLE: 0, COMMUNE: 1, QUARTIER: 2 } as const;

async function controlerLocalite(ex: Executant, v: Colonnes, id: number | null, avant: Avant) {
  const type = v.type_localite as keyof typeof NIVEAUX_LOCALITE;
  if (avant && avant.type_localite !== type) {
    const e = await requete(ex).input('id', sql.BigInt, id).query(`SELECT COUNT(*) AS n FROM referentiel.localite WHERE id_parent = @id`);
    if (e.recordset[0]!.n) throw new ErreurMetier(409, 'LOCALITE_PARENTE', 'Des localités y sont rattachées : son type ne change plus.');
  }
  if (v.id_parent == null) {
    if (type !== 'VILLE') throw new ErreurMetier(400, 'PARENT_REQUIS', 'Une commune ou un quartier se rattache à une ville ou une commune.');
    return;
  }
  if (type === 'VILLE') throw new ErreurMetier(400, 'PARENT_INTERDIT', 'Une ville ne se rattache à aucune autre localité.');
  if (id != null && Number(v.id_parent) === id) throw new ErreurMetier(400, 'PARENT_INVALIDE', 'Une localité ne se rattache pas à elle-même.');
  const p = await requete(ex).input('p', sql.BigInt, v.id_parent).query(`SELECT type_localite FROM referentiel.localite WHERE id = @p`);
  const parent = p.recordset[0]?.type_localite as keyof typeof NIVEAUX_LOCALITE | undefined;
  if (!parent || NIVEAUX_LOCALITE[parent] >= NIVEAUX_LOCALITE[type]) {
    throw new ErreurMetier(400, 'PARENT_INVALIDE', 'Une commune se rattache à une ville ; un quartier, à une ville ou une commune.');
  }
}

async function controlerDevise(ex: Executant, v: Colonnes, _id: number | null, avant: Avant) {
  if (!avant || v.actif !== false || avant.actif === false) return;
  if (avant.devise_systeme) throw new ErreurMetier(409, 'DEVISE_SYSTEME', 'La devise système ne se désactive pas.');
  const r = await requete(ex).input('d', sql.NVarChar(3), avant.code_iso as string)
    .query(`SELECT STRING_AGG(code, N', ') AS marches FROM referentiel.marche WHERE code_devise = @d AND actif = 1`);
  if (r.recordset[0]!.marches) {
    throw new ErreurMetier(409, 'DEVISE_UTILISEE', `Devise de cotation des marchés actifs ${r.recordset[0]!.marches} : désactivez-les ou changez leur devise d’abord.`);
  }
}

const FILTRE_PLAGES = `t.annee IS NULL AND t.mois IS NULL AND t.type_personne IS NULL`;

async function controlerPlage(ex: Executant, v: Colonnes, id: number | null, avant: Avant) {
  const min = Number(v.valeur_min);
  const max = Number(v.valeur_max);
  if (min > max) throw new ErreurMetier(400, 'PLAGE_INCOHERENTE', 'Le premier numéro dépasse le dernier.');
  if (avant) {
    const derniere = Number(avant.derniere_valeur);
    if (min > derniere + 1 || max < derniere) {
      throw new ErreurMetier(409, 'PLAGE_ENTAMEE', `Le numéro ${derniere} est déjà attribué : la plage doit continuer à le suivre.`);
    }
  }
  const r = await requete(ex).input('min', sql.BigInt, min).input('max', sql.BigInt, max).input('id', sql.BigInt, id).query(`
    SELECT TOP (1) t.code, t.valeur_min, t.valeur_max FROM referentiel.sequence_numerotation t
    WHERE ${FILTRE_PLAGES} AND (@id IS NULL OR t.id <> @id) AND t.valeur_min <= @max AND t.valeur_max >= @min`);
  const c = r.recordset[0];
  if (c) throw new ErreurMetier(409, 'PLAGE_CHEVAUCHEE', `La plage empiète sur ${c.code} (${c.valeur_min} à ${c.valeur_max}).`);
}

export const TABLES: TableReference[] = [
  {
    code: 'types-client', libelle: 'Types de client', groupe: 'Clients et comptes', table: 'referentiel.type_client', ordre: 't.code',
    description: 'Classement réglementaire du client : personne, résidence et code régulateur repris dans les déclarations.',
    champs: [code(), libelle, personne, { cle: 'zone', colonne: 'zone', libelle: 'Zone', type: 'texte', max: 64 },
      { cle: 'resident', colonne: 'resident', libelle: 'Résident', type: 'booleen' },
      { cle: 'idPaysResidence', colonne: 'id_pays_residence', libelle: 'Pays de résidence', type: 'pays' }, regulateur, compta],
    usages: `(SELECT COUNT(*) FROM referentiel.client x WHERE x.id_type_client = t.id)`, libelleUsages: 'Clients',
  },
  {
    code: 'categories-compte', libelle: 'Catégories de compte', groupe: 'Clients et comptes', table: 'referentiel.categorie_compte', ordre: 't.code',
    description: 'Nature du compte titres (client, compte propre, nantissement…) ; le préfixe entre dans le numéro de compte.',
    champs: [code(), libelle, personne, prefixe, longueur, regulateur, compta],
    usages: `(SELECT COUNT(*) FROM tenue.compte_titre x WHERE x.id_categorie_compte = t.id)`, libelleUsages: 'Comptes',
  },
  {
    code: 'segments', libelle: 'Segments de clientèle', groupe: 'Clients et comptes', table: 'referentiel.segment_client', ordre: 't.code',
    description: 'Segments commerciaux portés par les comptes titres (EXF-294).',
    champs: [code(), libelle, prefixe, longueur],
    usages: `(SELECT COUNT(*) FROM tenue.compte_titre x WHERE x.id_segment_client = t.id)`, libelleUsages: 'Comptes',
  },
  {
    code: 'plages-comptes', libelle: 'Plages de numéros de compte', groupe: 'Clients et comptes', table: 'referentiel.sequence_numerotation',
    ordre: 't.valeur_min', filtre: FILTRE_PLAGES,
    description: 'Plages dans lesquelles les numéros de compte sont attribués. Deux plages ne se chevauchent pas ; une plage entamée garde ses numéros attribués.',
    champs: [
      { ...code('code', 64), motif: '^[A-Z0-9 _-]+$' },
      { cle: 'valeurMin', colonne: 'valeur_min', libelle: 'Premier numéro', type: 'entier', min: 1, max: 999_999_999, requis: true },
      { cle: 'valeurMax', colonne: 'valeur_max', libelle: 'Dernier numéro', type: 'entier', min: 1, max: 999_999_999, requis: true },
      { cle: 'derniereValeur', colonne: 'derniere_valeur', libelle: 'Dernier attribué', type: 'entier', lecture: true },
    ],
    controler: controlerPlage,
    completer: (v) => ({ ...v, derniere_valeur: Number(v.valeur_min) - 1 }),
  },
  {
    code: 'documents', libelle: 'Documents KYC', groupe: 'Clients et comptes', table: 'referentiel.type_document', ordre: 't.actif DESC, t.code',
    description: 'Pièces demandées à l’ouverture et au suivi du dossier client (KYC, procurations).',
    champs: [code(), libelle, personne, { cle: 'procuration', colonne: 'procuration', libelle: 'Pièce de procuration', type: 'booleen' }, actif],
    actif: 'actif',
    usages: `(SELECT COUNT(*) FROM referentiel.document x WHERE x.id_type_document = t.id)`, libelleUsages: 'Pièces',
  },
  {
    code: 'pays', libelle: 'Pays', groupe: 'Géographie et devises', table: 'referentiel.pays', ordre: 't.libelle',
    description: 'Pays de résidence, de nationalité et de provenance des fonds ; l’appartenance CEMAC et la liste GAFI servent au LAB-FT.',
    champs: [
      { ...code('code_alpha2', 2), libelle: 'Code ISO', motif: '^[A-Z]{2}$', aide: 'Deux lettres (CM)' },
      { cle: 'codeAlpha3', colonne: 'code_alpha3', libelle: 'ISO alpha-3', type: 'texte', max: 3, majuscules: true, motif: '^[A-Z]{3}$' },
      libelle,
      { cle: 'nationalite', colonne: 'nationalite', libelle: 'Nationalité', type: 'texte', max: 128 },
      { cle: 'indicatif', colonne: 'indicatif', libelle: 'Indicatif', type: 'texte', max: 8, motif: '^\\+?[0-9 ]+$' },
      { cle: 'zone', colonne: 'zone', libelle: 'Zone', type: 'texte', max: 64 },
      regulateur,
      { cle: 'paysCemac', colonne: 'pays_cemac', libelle: 'CEMAC', type: 'booleen' },
      { cle: 'paysUemoa', colonne: 'pays_uemoa', libelle: 'UEMOA', type: 'booleen' },
      { cle: 'paysGafi', colonne: 'pays_gafi', libelle: 'Liste GAFI', type: 'booleen' },
    ],
  },
  {
    code: 'localites', libelle: 'Localités', groupe: 'Géographie et devises', table: 'referentiel.localite', ordre: 't.type_localite DESC, t.libelle',
    description: 'Villes, communes et quartiers des adresses ; une commune se rattache à une ville, un quartier à une ville ou une commune.',
    champs: [
      { cle: 'typeLocalite', colonne: 'type_localite', libelle: 'Type', type: 'choix', requis: true,
        choix: [{ valeur: 'VILLE', libelle: 'Ville' }, { valeur: 'COMMUNE', libelle: 'Commune' }, { valeur: 'QUARTIER', libelle: 'Quartier' }] },
      libelle,
      { cle: 'idParent', colonne: 'id_parent', libelle: 'Rattachée à', type: 'localite' },
      { cle: 'idPays', colonne: 'id_pays', libelle: 'Pays', type: 'pays' },
    ],
    usages: `(SELECT COUNT(*) FROM referentiel.tiers_adresse x WHERE x.id_localite = t.id)`, libelleUsages: 'Adresses',
    controler: controlerLocalite,
  },
  {
    code: 'devises', libelle: 'Devises', groupe: 'Géographie et devises', table: 'referentiel.devise', ordre: 't.actif DESC, t.code_iso',
    description: 'Devises de cotation et de règlement ; seules les devises actives sont proposées et reçoivent un cours de change.',
    champs: [
      { ...code('code_iso', 3), libelle: 'Code ISO', motif: '^[A-Z]{3}$', aide: 'Trois lettres (XAF)' },
      libelle,
      { cle: 'symbole', colonne: 'symbole', libelle: 'Symbole', type: 'texte', max: 8 },
      { cle: 'nbDecimales', colonne: 'nb_decimales', libelle: 'Décimales', type: 'entier', min: 0, max: 8, requis: true },
      { cle: 'deviseSysteme', colonne: 'devise_systeme', libelle: 'Devise système', type: 'booleen', lecture: true },
      actif,
    ],
    actif: 'actif',
    usages: `(SELECT COUNT(*) FROM referentiel.titre x WHERE x.code_devise = t.code_iso)`, libelleUsages: 'Titres',
    controler: controlerDevise,
  },
];

const tableDe = (codeTable: string) => {
  const t = TABLES.find((x) => x.code === codeTable);
  if (!t) throw new ErreurMetier(404, 'TABLE_INCONNUE', 'Table de référence introuvable.');
  return t;
};

export async function catalogue(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, libelle FROM referentiel.pays ORDER BY libelle;
    SELECT CAST(id AS INT) AS id, libelle, type_localite FROM referentiel.localite WHERE type_localite IN (N'VILLE', N'COMMUNE') ORDER BY libelle;`);
  const [pays, localites] = r.recordsets as unknown as Record<string, unknown>[][];
  return {
    tables: TABLES.map(({ code: c, libelle: l, groupe, description, champs, actif: a, libelleUsages }) => ({
      code: c, libelle: l, groupe, description, champs, avecActif: !!a, libelleUsages: libelleUsages ?? null,
    })),
    options: {
      pays: pays!.map((p) => ({ id: p.id as number, libelle: p.libelle as string })),
      localites: localites!.map((l) => ({ id: l.id as number, libelle: `${l.libelle as string} (${(l.type_localite as string).toLowerCase()})` })),
    },
  };
}

export async function listerLignes(ex: Executant, codeTable: string) {
  const t = tableDe(codeTable);
  const r = await requete(ex).query(`
    SELECT CAST(t.id AS INT) AS id, ${t.champs.map((c) => `t.${c.colonne}`).join(', ')}, t.legacy_id_atlantis
           ${t.usages ? `, ${t.usages} AS usages` : ''}
    FROM ${t.table} t ${t.filtre ? `WHERE ${t.filtre}` : ''} ORDER BY ${t.ordre}`);
  return r.recordset.map((l) => ({
    id: l.id as number,
    ...Object.fromEntries(t.champs.map((c) => [c.cle, c.type === 'booleen' ? (l[c.colonne] == null ? null : Boolean(l[c.colonne]))
      : c.type === 'entier' || c.type === 'pays' || c.type === 'localite' ? (l[c.colonne] == null ? null : Number(l[c.colonne]))
        : normaliser(l[c.colonne])])),
    usages: t.usages ? Number(l.usages) : null,
    atlantis: l.legacy_id_atlantis != null,
  }));
}

function schemaChamp(c: Champ) {
  switch (c.type) {
    case 'booleen':
      return z.boolean();
    case 'entier': {
      const n = z.number().int().min(c.min ?? -Number.MAX_SAFE_INTEGER).max(c.max ?? Number.MAX_SAFE_INTEGER);
      return c.requis ? n : n.nullish().transform((v) => v ?? null);
    }
    case 'pays':
    case 'localite':
      return z.number().int().positive().nullish().transform((v) => v ?? null);
    case 'personne':
      return z.enum(['PP', 'PM']).nullish().transform((v) => v ?? null);
    case 'choix':
      return z.enum(c.choix!.map((x) => x.valeur) as [string, ...string[]]);
    default: {
      const s = z.string().trim().max(c.max ?? 255);
      const texte = (v: string) => (c.majuscules ? v.toUpperCase() : v);
      const motif = c.motif ? new RegExp(c.motif) : null;
      if (c.requis) {
        return s.min(1).transform(texte).refine((v) => !motif || motif.test(v), 'Format invalide');
      }
      return s.nullish().transform((v) => (v ? texte(v) : null)).refine((v) => v == null || !motif || motif.test(v), 'Format invalide');
    }
  }
}

function lireSaisie(t: TableReference, corps: unknown, creation: boolean): Colonnes {
  const champs = t.champs.filter((c) => !c.lecture && (creation || !c.fige));
  const schema = z.object(Object.fromEntries(champs.map((c) => [c.cle, schemaChamp(c)])));
  const r = schema.safeParse(corps);
  if (!r.success) {
    const premier = r.error.issues[0]!;
    const champ = t.champs.find((c) => c.cle === premier.path[0]);
    throw new ErreurMetier(400, 'SAISIE_INVALIDE', `${champ?.libelle ?? 'Saisie'} : ${premier.message}`);
  }
  return Object.fromEntries(champs.map((c) => [c.colonne, normaliser((r.data as Record<string, unknown>)[c.cle])]));
}

async function verifierReferences(ex: Executant, t: TableReference, v: Colonnes) {
  for (const c of t.champs) {
    const id = v[c.colonne];
    if (id == null || (c.type !== 'pays' && c.type !== 'localite')) continue;
    const table = c.type === 'pays' ? 'referentiel.pays' : 'referentiel.localite';
    const r = await requete(ex).input('id', sql.BigInt, id).query(`SELECT 1 AS ok FROM ${table} WHERE id = @id`);
    if (!r.recordset.length) throw new ErreurMetier(400, 'REFERENCE_INCONNUE', `${c.libelle} : valeur inconnue.`);
  }
}

async function verifierUnicite(ex: Executant, t: TableReference, v: Colonnes) {
  for (const c of t.champs.filter((x) => x.unique && v[x.colonne] != null)) {
    const r = await requete(ex).input('v', sql.NVarChar(128), v[c.colonne] as string).query(`
      SELECT 1 AS ok FROM ${t.table} t WITH (UPDLOCK, HOLDLOCK) WHERE t.${c.colonne} = @v ${t.filtre ? `AND ${t.filtre}` : ''}`);
    if (r.recordset.length) throw new ErreurMetier(409, 'CODE_EXISTANT', `${c.libelle} ${v[c.colonne]} existe déjà.`);
  }
}

export async function creerLigne(tx: sql.Transaction, auteur: Auteur, codeTable: string, corps: unknown) {
  const t = tableDe(codeTable);
  const v = lireSaisie(t, corps, true);
  await verifierUnicite(tx, t, v);
  await verifierReferences(tx, t, v);
  await t.controler?.(tx, v, null, null);
  const valeurs = t.completer ? t.completer(v) : v;
  const id = await inserer(tx, t.table, valeurs, auteur);
  const cle = t.champs.find((c) => c.unique);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'REFERENCE_CREEE', entite: t.table, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { table: t.code, code: cle ? valeurs[cle.colonne] : valeurs.libelle },
  });
  await historiser(tx, idEv, t.table, id, {}, valeurs);
  return id;
}

export async function modifierLigne(tx: sql.Transaction, auteur: Auteur, codeTable: string, id: number, corps: unknown) {
  const t = tableDe(codeTable);
  const v = lireSaisie(t, corps, false);
  const lues = [...new Set([...t.champs.map((c) => c.colonne), ...Object.keys(v)])];
  const a = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT ${lues.map((c) => `t.${c}`).join(', ')} FROM ${t.table} t WITH (UPDLOCK, HOLDLOCK)
    WHERE t.id = @id ${t.filtre ? `AND ${t.filtre}` : ''}`);
  if (!a.recordset.length) throw new ErreurMetier(404, 'LIGNE_INCONNUE', 'Ligne introuvable.');
  const avant = a.recordset[0] as Record<string, unknown>;
  await verifierReferences(tx, t, v);
  await t.controler?.(tx, { ...avant, ...v } as Colonnes, id, avant);
  const maj = (await mettreAJour(tx, t.table, 'id', id, v, auteur))!;
  const cle = t.champs.find((c) => c.unique);
  const action = t.actif && maj.changees.includes(t.actif) ? (v[t.actif] ? 'REFERENCE_ACTIVEE' : 'REFERENCE_DESACTIVEE') : 'REFERENCE_MODIFIEE';
  await tracerModification(tx, auteur, action, t.table, id, [{ table: t.table, id, avant: maj.avant, apres: v, changees: maj.changees }],
    { table: t.code, code: cle ? avant[cle.colonne] : avant.libelle });
}
