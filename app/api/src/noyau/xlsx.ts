import { crc32, deflateRawSync } from 'node:zlib';

/**
 * Classeur Excel (.xlsx) d'une feuille, écrit sans dépendance : une archive zip de quelques parties XML (ECMA-376).
 * Les nombres et les dates sont de vraies valeurs, formatées à la française par Excel ; le texte est écrit en ligne.
 */
export type CelluleXlsx = string | number | { date: string } | null | undefined;

export interface FeuilleXlsx {
  nom: string;
  lignes: CelluleXlsx[][];
  /** Index des lignes en gras (titres, en-têtes de colonnes, totaux). */
  grasses?: Set<number>;
  largeurs?: number[];
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

const echapper = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const colonne = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colonne(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

/** Jours depuis le 30/12/1899, origine des dates d'Excel. */
const serieExcel = (iso: string) => (Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86_400_000;

// Styles : 0 texte, 1 texte gras, 2 entier, 3 décimal, 4 date, 5 entier gras, 6 décimal gras.
const STYLES = `${XML}<styleSheet xmlns="${NS}">
<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="#,##0.00##"/><numFmt numFmtId="166" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function cellule(v: CelluleXlsx, ref: string, gras: boolean): string {
  if (v == null || v === '') return '';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '';
    const s = Number.isInteger(v) ? (gras ? 5 : 2) : gras ? 6 : 3;
    return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
  }
  if (typeof v === 'object') return `<c r="${ref}" s="4"><v>${serieExcel(v.date)}</v></c>`;
  return `<c r="${ref}" t="inlineStr"${gras ? ' s="1"' : ''}><is><t xml:space="preserve">${echapper(v)}</t></is></c>`;
}

function feuille(f: FeuilleXlsx): string {
  const cols = f.largeurs?.length
    ? `<cols>${f.largeurs.map((l, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(Math.max(l, 6), 80)}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const lignes = f.lignes.map((ligne, i) => {
    const gras = f.grasses?.has(i) ?? false;
    return `<row r="${i + 1}">${ligne.map((v, j) => cellule(v, `${colonne(j)}${i + 1}`, gras)).join('')}</row>`;
  });
  return `${XML}<worksheet xmlns="${NS}">${cols}<sheetData>${lignes.join('')}</sheetData></worksheet>`;
}

/** Nom de feuille accepté par Excel : 31 caractères, sans : \ / ? * [ ]. */
const nomFeuille = (nom: string) => nom.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Feuille1';

export function versXlsx(f: FeuilleXlsx): Buffer {
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="${PKG_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets><sheet name="${echapper(nomFeuille(f.nom))}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="${PKG_REL}">
<Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/>
</Relationships>`],
    ['xl/styles.xml', STYLES],
    ['xl/worksheets/sheet1.xml', feuille(f)],
  ]);
}

// ---------------------------------------------------------------------------------------------------------------
// Archive zip (compression deflate, noms en UTF-8)

function zip(fichiers: [nom: string, contenu: string][]): Buffer {
  const morceaux: Buffer[] = [];
  const central: Buffer[] = [];
  let decalage = 0;
  // 1er janvier 2026, 00:00, au format DOS : la date du fichier ne porte aucune information.
  const heure = 0;
  const jour = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const [nom, contenu] of fichiers) {
    const brut = Buffer.from(contenu, 'utf8');
    const comprime = deflateRawSync(brut);
    const n = Buffer.from(nom, 'utf8');
    const crc = crc32(brut);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(heure, 10);
    local.writeUInt16LE(jour, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comprime.length, 18);
    local.writeUInt32LE(brut.length, 22);
    local.writeUInt16LE(n.length, 26);
    local.writeUInt16LE(0, 28);
    const entree = Buffer.alloc(46);
    entree.writeUInt32LE(0x02014b50, 0);
    entree.writeUInt16LE(20, 4);
    entree.writeUInt16LE(20, 6);
    entree.writeUInt16LE(0x0800, 8);
    entree.writeUInt16LE(8, 10);
    entree.writeUInt16LE(heure, 12);
    entree.writeUInt16LE(jour, 14);
    entree.writeUInt32LE(crc, 16);
    entree.writeUInt32LE(comprime.length, 20);
    entree.writeUInt32LE(brut.length, 24);
    entree.writeUInt16LE(n.length, 28);
    entree.writeUInt32LE(decalage, 42);
    morceaux.push(local, n, comprime);
    central.push(entree, n);
    decalage += local.length + n.length + comprime.length;
  }
  const repertoire = Buffer.concat(central);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(fichiers.length, 8);
  fin.writeUInt16LE(fichiers.length, 10);
  fin.writeUInt32LE(repertoire.length, 12);
  fin.writeUInt32LE(decalage, 16);
  return Buffer.concat([...morceaux, repertoire, fin]);
}
