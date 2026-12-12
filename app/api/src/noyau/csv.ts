/**
 * CSV lisible par Excel en français : séparateur « ; », virgule décimale, dates JJ/MM/AAAA, BOM UTF-8.
 * Une cellule qui commence par = + - @ est préfixée d'une apostrophe pour qu'Excel ne l'exécute pas comme formule.
 */
export type Cellule = string | number | boolean | Date | null | undefined;

export interface Colonne<T> {
  titre: string;
  valeur: (ligne: T) => Cellule;
}

const enTexte = (v: Cellule): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v).replace('.', ',');
  if (typeof v === 'boolean') return v ? 'oui' : 'non';
  if (v instanceof Date) return v.toISOString().slice(0, 10).split('-').reverse().join('/');
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v.split('-').reverse().join('/');
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
};

const echapper = (texte: string) => (/[";\r\n]/.test(texte) ? `"${texte.replace(/"/g, '""')}"` : texte);

export function versCsv<T>(colonnes: Colonne<T>[], lignes: T[]): string {
  return versCsvLignes([colonnes.map((c) => c.titre), ...lignes.map((l) => colonnes.map((c) => c.valeur(l)))]);
}

/** Lignes déjà formées, de longueurs libres (un état exporté : titre, champs, tableaux). */
export function versCsvLignes(rangees: Cellule[][]): string {
  return `\uFEFF${rangees.map((r) => r.map((v) => echapper(enTexte(v))).join(';')).join('\r\n')}\r\n`;
}
