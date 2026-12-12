#!/usr/bin/env node
// Écrit sur disque les photos et signatures reprises d'Atlantis, et vérifie chaque fichier contre la taille
// et l'empreinte SHA-256 enregistrées dans Beko (referentiel.document, créées par 23_documents.sql).
//
//   node etl/export-documents.mjs            écrit dans migration/output/documents/ puis vérifie
//   node etl/export-documents.mjs --verifier ne fait que vérifier les fichiers déjà écrits
//
// Le dossier de sortie contient des données personnelles (photos, signatures, pièces) : il est sous
// migration/output/, non versionné, et ne doit pas être diffusé. Aucun nom de client n'est affiché.
// AtlantisBeko n'est que lue.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATION = join(dirname(fileURLToPath(import.meta.url)), '..');
const RACINE = join(MIGRATION, 'output', 'documents');
const PASS = process.env.BEKO_SQL_PASSWORD ?? 'BekoMigration_Dev2026!';
const verifierSeulement = process.argv.includes('--verifier');
// Base Atlantis lue : AtlantisBeko, ou celle que désigne ATLANTIS_DB (la même que pour etl/run.sh).
const SOURCE = process.env.ATLANTIS_DB ?? 'AtlantisBeko';
if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(SOURCE)) throw new Error(`ATLANTIS_DB invalide : ${SOURCE}`);

function sql(base, requete, large = false) {
  const args = ['compose', 'exec', '-T', 'sqlserver', '/opt/mssql-tools18/bin/sqlcmd', '-S', 'localhost', '-U', 'sa', '-P', PASS,
    '-C', '-I', '-b', '-d', base, ...(large ? ['-y', '0'] : ['-h', '-1', '-s', '|', '-W']), '-Q', `SET NOCOUNT ON; ${requete}`];
  const r = spawnSync('docker', args, { cwd: MIGRATION, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`sqlcmd a échoué : ${(r.stdout + r.stderr).slice(0, 500)}`);
  return r.stdout;
}

const documents = sql('Beko',
  "SELECT legacy_id_atlantis, nom_fichier, chemin_fichier, taille, empreinte FROM referentiel.document WHERE legacy_table_atlantis = N'PersonnePhoto' ORDER BY id")
  .split('\n').map((l) => l.trim().split('|')).filter((p) => p.length === 5)
  .map(([id, nom, chemin, taille, empreinte]) => ({ id: Number(id), nom, chemin, taille: Number(taille), empreinte }));

if (documents.length === 0) {
  console.error('Aucun document dans referentiel.document : lancer la reprise (./etl/run.sh --rebuild) avant cet export.');
  process.exit(1);
}

let ecrits = 0;
let conformes = 0;
const ecarts = [];
for (const d of documents) {
  const cible = join(RACINE, d.chemin);
  if (!verifierSeulement) {
    const colonne = d.nom.startsWith('photo.') ? 'Photo' : 'Signature';
    const texte = sql(SOURCE, `SELECT ${colonne} FROM dbo.PersonnePhoto WHERE IdPersonnePhoto = ${d.id}`, true).replace(/\s+/g, '');
    const debut = texte.indexOf(';base64,');
    if (debut < 0) {
      ecarts.push(`${d.chemin} : contenu Atlantis illisible`);
      continue;
    }
    mkdirSync(dirname(cible), { recursive: true });
    writeFileSync(cible, Buffer.from(texte.slice(debut + 8), 'base64'));
    ecrits += 1;
  }
  if (!existsSync(cible)) {
    ecarts.push(`${d.chemin} : fichier absent`);
    continue;
  }
  const contenu = readFileSync(cible);
  const empreinte = createHash('sha256').update(contenu).digest('hex');
  if (contenu.length !== d.taille || empreinte !== d.empreinte) {
    ecarts.push(`${d.chemin} : taille ou empreinte différente de celle de Beko (${contenu.length} octets, attendu ${d.taille})`);
  } else {
    conformes += 1;
  }
}

console.log(`Documents dans Beko : ${documents.length}`);
if (!verifierSeulement) console.log(`Fichiers écrits : ${ecrits} dans migration/output/documents/`);
console.log(`Fichiers conformes (taille et empreinte SHA-256) : ${conformes}`);
if (ecarts.length > 0) {
  console.error(`Écarts : ${ecarts.length}`);
  for (const e of ecarts) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('Aucun écart.');
