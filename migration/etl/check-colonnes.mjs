#!/usr/bin/env node
// Reprise Atlantis → Beko : quelles colonnes Atlantis la reprise lit-elle, lesquelles laisse-t-elle de côté ?
//
// Lit les scripts etl/*.sql et l'inventaire des colonnes Atlantis (output/all-columns.txt, produit par
// run-inventory.sh). Pour chaque table Atlantis lue par la reprise, classe ses colonnes :
//   reprise     la colonne est lue par un script ;
//   technique   colonne de gestion d'Atlantis (suppression logique, dates et auteurs de mise à jour, structure) non lue ;
//   non placée  colonne métier que la reprise ne lit pas : à placer dans Beko ou à écarter explicitement.
// Les scripts doivent écrire chaque colonne sous la forme alias.Colonne.
//
//   node etl/check-colonnes.mjs            résumé par table
//   node etl/check-colonnes.mjs --detail   + liste des colonnes non placées
// Écrit output/mapping/REPRISE_COLONNES.csv (noms de tables et de colonnes seulement, aucune donnée).
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = join(dirname(fileURLToPath(import.meta.url)), '..');
const detail = process.argv.includes('--detail');

const TECHNIQUES = new Set(['IsDeleted', 'IsDeletedOld', 'Actif', 'DateCreation', 'DateMaj', 'CreatedBy', 'ModifiedBy', 'IdStructure', 'idStructure', 'Heure']);

// Inventaire : schema|table|lignes|rang|colonne|type|longueur|nullable
const inventaire = new Map();
for (const ligne of readFileSync(join(racine, 'output/all-columns.txt'), 'utf8').split('\n')) {
  const c = ligne.split('|');
  if (c.length < 6 || c[0] === 'schema' || c[0] === 'schema_name' || c[0].startsWith('---')) continue;
  const cle = `${c[0]}.${c[1]}`.toLowerCase();
  if (!inventaire.has(cle)) inventaire.set(cle, { nom: `${c[0]}.${c[1]}`, lignes: Number(c[2]), colonnes: [] });
  inventaire.get(cle).colonnes.push(c[4]);
}

const lues = new Map(); // table → Set(colonnes en minuscules)
const inconnues = new Set();
const fichiers = readdirSync(join(racine, 'etl')).filter((f) => /^\d\d_.*\.sql$/.test(f)).sort();

for (const fichier of fichiers) {
  // Commentaires retirés, puis contenu des chaînes : une chaîne peut contenir un point-virgule.
  const sql = readFileSync(join(racine, 'etl', fichier), 'utf8').replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
  for (const instruction of sql.split(';')) {
    const alias = new Map(); // alias → [tables]
    for (const m of instruction.matchAll(/AtlantisBeko\.(\w+)\.\[?(\w+)\]?\s+(?:AS\s+)?(\w+)/gi)) {
      const cle = `${m[1]}.${m[2]}`.toLowerCase();
      if (!inventaire.has(cle)) { inconnues.add(`${m[1]}.${m[2]} (${fichier})`); continue; }
      const a = m[3].toLowerCase();
      if (['where', 'on', 'join', 'left', 'group', 'order'].includes(a)) continue;
      if (!alias.has(a)) alias.set(a, []);
      alias.get(a).push(cle);
      if (!lues.has(cle)) lues.set(cle, new Set());
    }
    for (const [a, tables] of alias) {
      for (const m of instruction.matchAll(new RegExp(`(?<![\\w.#@])${a}\\.(\\w+)`, 'gi'))) {
        for (const cle of tables) {
          if (inventaire.get(cle).colonnes.some((c) => c.toLowerCase() === m[1].toLowerCase())) lues.get(cle).add(m[1].toLowerCase());
        }
      }
    }
  }
}

const csv = ['table_atlantis,colonne,statut'];
const resume = [];
for (const cle of [...lues.keys()].sort()) {
  const t = inventaire.get(cle);
  const reprises = t.colonnes.filter((c) => lues.get(cle).has(c.toLowerCase()));
  const reste = t.colonnes.filter((c) => !lues.get(cle).has(c.toLowerCase()));
  const techniques = reste.filter((c) => TECHNIQUES.has(c));
  const nonPlacees = reste.filter((c) => !TECHNIQUES.has(c));
  for (const c of reprises) csv.push(`${t.nom},${c},reprise`);
  for (const c of techniques) csv.push(`${t.nom},${c},technique`);
  for (const c of nonPlacees) csv.push(`${t.nom},${c},non placée`);
  resume.push({ t, reprises, techniques, nonPlacees });
}

mkdirSync(join(racine, 'output/mapping'), { recursive: true });
writeFileSync(join(racine, 'output/mapping/REPRISE_COLONNES.csv'), csv.join('\n') + '\n');

// Requête de comptage : pour chaque colonne non placée, combien de lignes portent une valeur (ni vide, ni zéro) ?
// Exécutée par etl/colonnes.sh sur AtlantisBeko ; ne sort que des nombres.
const requetes = resume.filter((r) => r.nonPlacees.length).map((r) => {
  const [schema, table] = r.t.nom.split('.');
  const comptes = r.nonPlacees.map((c) => {
    const texte = `LTRIM(RTRIM(CAST([${c}] AS NVARCHAR(4000))))`;
    return `SELECT '${r.t.nom}' AS table_atlantis, '${c}' AS colonne, COUNT(*) AS lignes, ` +
      `SUM(CASE WHEN [${c}] IS NOT NULL AND ${texte} <> '' AND ISNULL(TRY_CAST(${texte} AS FLOAT), 1) <> 0 THEN 1 ELSE 0 END) AS renseignees ` +
      `FROM [${schema}].[${table}]`;
  });
  return comptes.join('\nUNION ALL\n');
});
writeFileSync(join(racine, 'output/mapping/reprise_colonnes_non_placees.sql'),
  'SET NOCOUNT ON;\nSELECT x.table_atlantis, x.colonne, x.lignes, x.renseignees\nFROM (\n' + requetes.join('\nUNION ALL\n') +
  '\n) x\nWHERE x.renseignees > 0\nORDER BY x.table_atlantis, x.renseignees DESC, x.colonne;\n');

const total = (f) => resume.reduce((n, r) => n + f(r).length, 0);
console.log(`Tables Atlantis lues par la reprise : ${resume.length} (sur ${inventaire.size} tables non vides de l'inventaire)`);
console.log(`Colonnes : ${total((r) => r.t.colonnes)} — reprises ${total((r) => r.reprises)}, techniques ${total((r) => r.techniques)}, non placées ${total((r) => r.nonPlacees)}`);
console.log('');
console.log('table'.padEnd(36) + 'lignes'.padStart(8) + 'colonnes'.padStart(10) + 'reprises'.padStart(10) + 'non placées'.padStart(13));
for (const r of resume) {
  console.log(r.t.nom.padEnd(36) + String(r.t.lignes).padStart(8) + String(r.t.colonnes.length).padStart(10) + String(r.reprises.length).padStart(10) + String(r.nonPlacees.length).padStart(13));
  if (detail && r.nonPlacees.length) console.log('    ' + r.nonPlacees.join(', '));
}
if (inconnues.size) {
  console.log('');
  console.log(`Tables lues mais absentes de l'inventaire (vides dans Atlantis) : ${[...inconnues].join(', ')}`);
}
console.log('');
console.log('Détail : migration/output/mapping/REPRISE_COLONNES.csv');
