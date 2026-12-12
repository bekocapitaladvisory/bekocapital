#!/usr/bin/env node
// Contrôle le DDL v2 contre docs/MODELE_DONNEES_V2.md (§5) :
//   - chaque table des lots construits existe dans le DDL ;
//   - chaque colonne citée dans « Colonnes principales » existe dans la table ;
//   - le DDL ne crée aucune table absente du modèle.
// Usage : node migration/ddl/v2/check-ddl.mjs      (code de sortie 1 si un écart est trouvé)
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const modelPath = join(here, '..', '..', '..', 'docs', 'MODELE_DONNEES_V2.md');

const LOTS = new Set(['L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6']);
// Sept tables du lot 5 sont créées avec le lot 1 (RGM-075, décision D4) : voir 26_lot1_compta.sql.

// Découpe sur les virgules hors parenthèses, puis retire les parenthèses explicatives.
function colonnes(cellule) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of cellule) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  parts.push(cur);
  return parts
    .map((p) => p.replace(/\([^)]*\)/g, '').replace(/`/g, '').trim())
    .filter(Boolean);
}

// --- Modèle ---------------------------------------------------------------
const modele = new Map(); // schema.table -> { lot, colonnes[] }
const lignes = readFileSync(modelPath, 'utf8').split('\n');
let section5 = false;
for (const ligne of lignes) {
  if (/^## /.test(ligne)) section5 = /^## 5\./.test(ligne);
  if (!section5) continue;
  const m = ligne.match(/^\| `([a-z_]+\.[a-z_0-9]+)` \|/);
  if (!m) continue;
  const cellules = ligne.split('|').slice(1, -1).map((c) => c.trim());
  if (cellules.length !== 7) continue; // §5.19 (tables remplacées) n'a pas cette forme
  const lot = cellules[5];
  if (!LOTS.has(lot)) continue;
  modele.set(m[1], { lot, colonnes: colonnes(cellules[2]) });
}

// --- DDL ------------------------------------------------------------------
const ddl = new Map(); // schema.table -> Set(colonnes)
const fichiers = readdirSync(here).filter((f) => /^\d\d_.*\.sql$/.test(f)).sort();
for (const f of fichiers) {
  const sql = readFileSync(join(here, f), 'utf8');
  const re = /CREATE TABLE ([a-z_]+\.[a-z_0-9]+) \(\n([\s\S]*?)\n\);/g;
  let m;
  while ((m = re.exec(sql))) {
    const cols = new Set();
    for (const l of m[2].split('\n')) {
      const c = l.match(/^\s+([a-z_][a-z_0-9]*)\s+[A-Z]/);
      if (c) cols.add(c[1]);
    }
    ddl.set(m[1], cols);
  }
}
// Colonnes ajoutées par ALTER TABLE … ADD (fichiers d'évolution, rejouables) : une par ligne, ou sur la ligne de l'ALTER.
for (const f of fichiers) {
  const sql = readFileSync(join(here, f), 'utf8').replace(/--[^\n]*/g, '');
  const re = /ALTER TABLE ([a-z_]+\.[a-z_0-9]+)\s+ADD\b([^;]*);/g;
  let m;
  while ((m = re.exec(sql))) {
    const cols = ddl.get(m[1]);
    if (!cols) continue;
    const enLigne = m[2].match(/^\s*([a-z_][a-z_0-9]*)\s+[A-Z]/);
    if (enLigne) cols.add(enLigne[1]);
    for (const l of m[2].split('\n').slice(1)) {
      const c = l.match(/^\s+([a-z_][a-z_0-9]*)\s+[A-Z]/);
      if (c) cols.add(c[1]);
    }
  }
}

// --- Comparaison ----------------------------------------------------------
const ecarts = [];
for (const [table, { lot, colonnes: cols }] of modele) {
  if (!ddl.has(table)) {
    ecarts.push(`table absente du DDL : ${table} (${lot})`);
    continue;
  }
  for (const c of cols) {
    if (!/^[a-z_][a-z_0-9]*$/.test(c)) {
      ecarts.push(`colonne illisible dans le modèle : ${table} → « ${c} »`);
    } else if (!ddl.get(table).has(c)) {
      ecarts.push(`colonne absente du DDL : ${table}.${c}`);
    }
  }
}
for (const table of ddl.keys()) {
  if (!modele.has(table)) ecarts.push(`table du DDL absente du modèle (lots ${[...LOTS].join(', ')}) : ${table}`);
}

const nbColonnes = [...modele.values()].reduce((n, t) => n + t.colonnes.length, 0);
console.log(`Modèle : ${modele.size} tables, ${nbColonnes} colonnes citées (lots ${[...LOTS].join(', ')}).`);
console.log(`DDL    : ${ddl.size} tables dans ${fichiers.length} fichiers.`);
if (ecarts.length) {
  console.log(`\n${ecarts.length} écart(s) :`);
  for (const e of ecarts) console.log(`  - ${e}`);
  process.exit(1);
}
console.log('Aucun écart : toutes les tables et colonnes du modèle sont dans le DDL.');
