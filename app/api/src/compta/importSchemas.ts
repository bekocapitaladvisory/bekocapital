import { requete, sql, type Executant } from '../db.js';
import { champs } from '../echange/fichiers.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { versCsvLignes } from '../noyau/csv.js';
import { auditer } from '../securite/depot.js';
import { COMPOSANTES, enregistrerVersionSchema, listerSchemas, type LigneSchema } from './comptabilite.js';

/**
 * Import des schémas comptables (EXF-251, QO-05 ; Q-96) : un fichier CSV, une ligne par ligne de schéma, regroupées
 * par type d'opération dans l'ordre du fichier. Chaque type reçoit une nouvelle version datée, comme à la saisie
 * (`enregistrerVersionSchema`). Le fichier passe en entier ou pas du tout : la moindre ligne fautive le fait refuser,
 * avec la liste des fautes. Le modèle est l'export des schémas en vigueur, à corriger puis à redéposer.
 */

export const COLONNES = ['type_operation', 'journal', 'date_debut', 'libelle', 'sens', 'composante', 'compte', 'compte_non_resident', 'libelle_ligne'] as const;
const MAX_LIGNES = 2_000;

export interface Faute { ligne: number; motif: string }

const dateLue = (v: string) => {
  const fr = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  const iso = fr ? `${fr[3]}-${fr[2]}-${fr[1]}` : v;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) ? iso : null;
};

/** Schémas en vigueur, au format de l'import. */
export async function exporter(ex: Executant) {
  const schemas = await listerSchemas(ex, { historique: false });
  const rangees: (string | null)[][] = [[...COLONNES]];
  for (const s of schemas.filter((x) => x.enVigueur) as unknown as { typeOperation: string; journal: string; dateDebut: string; libelle: string; lignes: unknown[] }[]) {
    for (const l of s.lignes as { sens: string; composante: string; compte: string; compteNonResident: string | null; libelle: string | null }[]) {
      rangees.push([s.typeOperation, s.journal, s.dateDebut, s.libelle, l.sens, l.composante, l.compte, l.compteNonResident, l.libelle]);
    }
  }
  return versCsvLignes(rangees);
}

interface Version { type: string; idTypeOperation: number; journal: string; idJournal: number; dateDebut: string; libelle: string; lignes: LigneSchema[]; premiere: number }

/** Lit le fichier et résout les codes ; renvoie les versions à enregistrer, ou les fautes. */
export async function lire(ex: Executant, contenu: string): Promise<{ versions: Version[]; fautes: Faute[] }> {
  const brutes = contenu.replace(/^\uFEFF/, '').split(/\r?\n/).map((x, i) => ({ numero: i + 1, contenu: x })).filter((x) => x.contenu.trim());
  if (brutes.length < 2) throw new ErreurMetier(400, 'FICHIER_VIDE', 'Le fichier ne contient aucune ligne de schéma.');
  if (brutes.length > MAX_LIGNES + 1) throw new ErreurMetier(400, 'FICHIER_TROP_LONG', `Le fichier dépasse ${MAX_LIGNES} lignes.`);
  const premiere = brutes[0]!.contenu;
  const separateur = [';', '\t', ','].reduce((a, b) => (premiere.split(b).length > premiere.split(a).length ? b : a));
  const entete = champs(premiere, separateur).map((x) => x.toLowerCase());
  const pos = Object.fromEntries(COLONNES.map((c) => [c, entete.indexOf(c)])) as Record<(typeof COLONNES)[number], number>;
  const manquantes = COLONNES.filter((c) => c !== 'compte_non_resident' && c !== 'libelle_ligne' && pos[c] < 0);
  if (manquantes.length) {
    throw new ErreurMetier(400, 'ENTETE_NON_CONFORME', `La première ligne doit nommer les colonnes ${COLONNES.join(';')} ; manquent : ${manquantes.join(', ')}.`);
  }

  const r = await requete(ex).query(`
    SELECT N'TYPE' AS nature, code, CAST(id AS INT) AS id FROM referentiel.type_operation WHERE genere_ecriture = 1
    UNION ALL SELECT N'JOURNAL', code, CAST(id AS INT) FROM compta.journal
    UNION ALL SELECT N'COMPTE', numero, CAST(id AS INT) FROM compta.compte_general WHERE type_compte = N'DETAIL' AND actif = 1`);
  const index = { TYPE: new Map<string, number>(), JOURNAL: new Map<string, number>(), COMPTE: new Map<string, number>() };
  for (const x of r.recordset as { nature: keyof typeof index; code: string; id: number }[]) index[x.nature].set(x.code.toUpperCase(), x.id);

  const fautes: Faute[] = [];
  const versions = new Map<string, Version>();
  for (const b of brutes.slice(1)) {
    const v = champs(b.contenu, separateur);
    const val = (c: (typeof COLONNES)[number]) => (pos[c] >= 0 ? (v[pos[c]] ?? '').trim() : '');
    const faute = (motif: string) => fautes.push({ ligne: b.numero, motif });
    const type = val('type_operation').toUpperCase();
    const idType = index.TYPE.get(type);
    if (!idType) { faute(`Type d’opération « ${type || '(vide)'} » inconnu ou sans écriture`); continue; }
    const journal = val('journal').toUpperCase();
    const idJournal = index.JOURNAL.get(journal);
    const dateDebut = dateLue(val('date_debut'));
    const libelle = val('libelle');
    const sens = val('sens').toUpperCase();
    const composante = val('composante').toUpperCase();
    const compte = val('compte').replace(/\s/g, '').toUpperCase();
    const nr = val('compte_non_resident').replace(/\s/g, '').toUpperCase();
    const idCompte = index.COMPTE.get(compte);
    const idNr = nr ? index.COMPTE.get(nr) : null;
    const avant = fautes.length;
    if (!idJournal) faute(`${type} : journal « ${journal || '(vide)'} » inconnu`);
    if (!dateDebut) faute(`${type} : date de début « ${val('date_debut')} » illisible (JJ/MM/AAAA ou AAAA-MM-JJ)`);
    if (!libelle) faute(`${type} : libellé du schéma vide`);
    if (sens !== 'DEBIT' && sens !== 'CREDIT') faute(`${type} : sens « ${sens} » (DEBIT ou CREDIT)`);
    if (!(COMPOSANTES as readonly string[]).includes(composante)) faute(`${type} : composante « ${composante} » inconnue (${COMPOSANTES.join(', ')})`);
    if (!idCompte) faute(`${type} : compte « ${compte || '(vide)'} » absent du plan, inactif ou de total`);
    if (nr && !idNr) faute(`${type} : compte non résident « ${nr} » absent du plan, inactif ou de total`);
    if (fautes.length > avant) continue;

    const existante = versions.get(type);
    if (existante && (existante.idJournal !== idJournal || existante.dateDebut !== dateDebut || existante.libelle !== libelle)) {
      faute(`${type} : journal, date et libellé doivent être ceux de sa première ligne (ligne ${existante.premiere})`);
      continue;
    }
    const version = existante ?? { type, idTypeOperation: idType, journal, idJournal: idJournal!, dateDebut: dateDebut!, libelle, lignes: [], premiere: b.numero };
    version.lignes.push({
      idCompteGeneral: idCompte!, idCompteNonResident: idNr ?? null, sens: sens as 'DEBIT' | 'CREDIT',
      composante: composante as LigneSchema['composante'], libelle: val('libelle_ligne') || null,
    });
    versions.set(type, version);
  }
  return { versions: [...versions.values()], fautes };
}

/** Enregistre une version par type du fichier ; refuse le fichier entier à la première faute. */
export async function importer(tx: sql.Transaction, auteur: Auteur, nomFichier: string, contenu: string) {
  const { versions, fautes } = await lire(tx, contenu);
  const refus = (f: Faute[]) => {
    throw new ErreurMetier(400, 'FICHIER_INVALIDE', `${f.length} faute(s) : aucun schéma n’est enregistré.\n${
      f.slice(0, 50).map((x) => `Ligne ${x.ligne} : ${x.motif}`).join('\n')}${f.length > 50 ? `\n… et ${f.length - 50} autres.` : ''}`);
  };
  if (fautes.length) refus(fautes);
  const enregistrees: { type: string; code: string; dateDebut: string; remplacee: boolean; lignes: number }[] = [];
  for (const v of versions) {
    try {
      const e = await enregistrerVersionSchema(tx, auteur, { idTypeOperation: v.idTypeOperation, libelle: v.libelle, idJournal: v.idJournal, dateDebut: v.dateDebut, lignes: v.lignes });
      enregistrees.push({ type: v.type, code: e.code, dateDebut: e.dateDebut, remplacee: e.remplacee, lignes: v.lignes.length });
    } catch (e) {
      if (!(e instanceof ErreurMetier)) throw e;
      refus([{ ligne: v.premiere, motif: `${v.type} : ${e.message}` }]);
    }
  }
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'SCHEMAS_COMPTABLES_IMPORTES', entite: 'compta.schema_comptable', idConnexion: auteur.idConnexion,
    detail: { fichier: nomFichier, versions: enregistrees.map((x) => `${x.type} ${x.dateDebut}${x.remplacee ? ' (remplacée)' : ''}`) },
  });
  return { versions: enregistrees };
}
