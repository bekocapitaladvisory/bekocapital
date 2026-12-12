import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requete, sql } from '../../src/db.js';
import * as doc from '../../src/documents/documents.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';

/** Dépôt de fichiers jetable : les essais n'écrivent jamais dans le dépôt réel. */
export function depotEssai(): doc.Depot & { vider: () => void } {
  const racine = mkdtempSync(join(tmpdir(), 'beko-pieces-'));
  return { racine, tailleMax: 1_048_576, vider: () => rmSync(racine, { recursive: true, force: true }) };
}

export const FICHIERS = {
  pdf: Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n'),
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
  jpg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0xff, 0xd9]),
};

export async function idTypeDocument(tx: sql.Transaction, code: string) {
  const r = await requete(tx).input('c', sql.NVarChar(32), code).query(`SELECT CAST(id AS INT) AS id FROM referentiel.type_document WHERE code = @c`);
  return r.recordset[0]!.id as number;
}

/** Joint une pièce du type donné (code) à l'entité. */
export async function joindre(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, depot: doc.Depot, entite: doc.Entite, idEntite: number, code: string,
  options: { format?: keyof typeof FICHIERS; dateFinValidite?: string } = {},
) {
  const format = options.format ?? 'pdf';
  return doc.deposer(tx, auteur, l, depot, doc.metaDepot.parse({
    typeEntite: entite, idEntite, idTypeDocument: await idTypeDocument(tx, code), nomFichier: `${code.toLowerCase()}.${format}`,
    dateFinValidite: options.dateFinValidite,
  }), FICHIERS[format]);
}
