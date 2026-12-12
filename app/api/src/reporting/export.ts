import { versCsvLignes, type Cellule } from '../noyau/csv.js';
import { versXlsx, type CelluleXlsx } from '../noyau/xlsx.js';
import { dateFr, type DocumentEtat } from './pdf.js';

/**
 * Export d'un état en Excel ou en CSV (EXF-262, EXF-264) : le même document que le PDF, mis à plat. Titre, critères,
 * champs en deux colonnes, puis chaque tableau avec son en-tête ; les montants et les dates redeviennent des valeurs.
 */
export const FORMATS_EXPORT = ['xlsx', 'csv'] as const;
export type FormatExport = (typeof FORMATS_EXPORT)[number];

/**
 * Une cellule rendue « 1 234 567,89 XAF », « 12,50 % » ou « 26/05/2026 » redevient un nombre ou une date. Un code à
 * zéros de tête (n° client « 00000036 ») reste du texte.
 */
export function valeurDe(texte: string): CelluleXlsx {
  const s = texte.trim();
  const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (date) return { date: `${date[3]}-${date[2]}-${date[1]}` };
  const n = /^(-?)(\d{1,3}(?:[ \u00a0\u202f]\d{3})*|\d+)(?:,(\d+))?(?: ?(?:XAF|%))?$/.exec(s);
  if (!n || /^0\d/.test(n[2]!)) return s;
  return Number(`${n[1]}${n[2]!.replace(/[ \u00a0\u202f]/g, '')}${n[3] ? `.${n[3]}` : ''}`);
}

function aPlat(doc: DocumentEtat, parametres: Record<string, string | number>) {
  const lignes: CelluleXlsx[][] = [];
  const grasses = new Set<number>();
  const largeurs: number[] = [];
  const ajouter = (ligne: CelluleXlsx[], gras = false) => {
    if (gras) grasses.add(lignes.length);
    ligne.forEach((v, i) => {
      const l = v == null ? 0 : typeof v === 'object' ? 10 : String(v).length + 2;
      largeurs[i] = Math.max(largeurs[i] ?? 8, Math.min(l, 50));
    });
    lignes.push(ligne);
  };
  ajouter([doc.titre], true);
  if (doc.sousTitre) ajouter([doc.sousTitre]);
  if (doc.arrete) ajouter(['Arrêté au', { date: doc.arrete }]);
  const criteres = Object.entries(parametres);
  if (criteres.length) ajouter(['Critères', criteres.map(([k, v]) => `${k} = ${/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? dateFr(String(v)) : v}`).join(' ; ')]);
  ajouter([]);
  for (const b of doc.blocs) {
    if (b.type === 'champs') for (const [libelle, valeur] of b.champs) ajouter([libelle, valeurDe(valeur)]);
    else if (b.type === 'texte') ajouter([b.texte], b.gras);
    else if (b.type === 'espace') ajouter([]);
    else {
      ajouter(b.colonnes.map((c) => c.titre), true);
      if (!b.lignes.length && b.vide) ajouter([b.vide]);
      for (const l of b.lignes) ajouter(l.cellules.map(valeurDe), l.style === 'total' || l.style === 'rubrique');
      ajouter([]);
    }
  }
  return { lignes, grasses, largeurs };
}

export function exporterDocument(doc: DocumentEtat, parametres: Record<string, string | number>, format: FormatExport) {
  const p = aPlat(doc, parametres);
  if (format === 'xlsx') {
    return { contenu: versXlsx({ nom: doc.titre, ...p }), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }
  const csv = p.lignes.map((l) => l.map((v): Cellule => (v != null && typeof v === 'object' ? v.date : v)));
  return { contenu: Buffer.from(versCsvLignes(csv), 'utf8'), type: 'text/csv; charset=utf-8' };
}
