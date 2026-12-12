import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import type { enteteEdition } from '../editions/entete.js';

/**
 * Rendu PDF des états (EXF-264, EXF-265, CNF-020) : en-tête de la société et pied répétés sur chaque page, tableaux
 * avec lignes de rubrique et de total, « page n / N ». Le fichier ne dépend que de son contenu : pas d'heure d'édition
 * ni d'identifiant aléatoire, dates du document fixées à l'arrêté, de sorte qu'une réédition identique a la même
 * empreinte (CNF-004). L'auteur et l'heure de l'édition sont gardés par reporting.edition, pas dans le fichier.
 */
export type Entete = Awaited<ReturnType<typeof enteteEdition>>;

export interface Colonne {
  titre: string;
  /** Largeur relative. */
  largeur: number;
  align?: 'gauche' | 'droite' | 'centre';
}

export interface LigneTableau {
  cellules: string[];
  style?: 'normal' | 'rubrique' | 'total';
}

export type Bloc =
  | { type: 'texte'; texte: string; gras?: boolean; taille?: number; discret?: boolean }
  | { type: 'champs'; champs: [libelle: string, valeur: string][] }
  | { type: 'tableau'; colonnes: Colonne[]; lignes: LigneTableau[]; vide?: string }
  | { type: 'espace'; hauteur: number };

export interface DocumentEtat {
  titre: string;
  sousTitre?: string | null;
  /** Date d'arrêté (AAAA-MM-JJ) : celle des métadonnées du fichier. */
  arrete: string;
  paysage?: boolean;
  blocs: Bloc[];
}

const MARGE = 36;
const ENTETE_H = 64;
const PIED_H = 30;
const BLEU = rgb(0x49 / 255, 0x84 / 255, 0x9f / 255);
const ENCRE = rgb(0.12, 0.15, 0.2);
const GRIS = rgb(0.42, 0.46, 0.52);
const FILET = rgb(0.82, 0.85, 0.88);
const RUBRIQUE = rgb(0.91, 0.94, 0.95);

// ---------------------------------------------------------------------------------------------------------------
// Formats indépendants de la locale du serveur : la même donnée donne toujours les mêmes octets.

export function nombre(v: number | null | undefined, decimales = 0): string {
  if (v == null || !Number.isFinite(v)) return '';
  const [ent, dec] = Math.abs(v).toFixed(decimales).split('.');
  const groupes = ent!.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${v < 0 && Number(v.toFixed(decimales)) !== 0 ? '-' : ''}${groupes}${dec ? `,${dec}` : ''}`;
}

export const dateFr = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

// ---------------------------------------------------------------------------------------------------------------

interface Polices {
  normal: PDFFont;
  gras: PDFFont;
  jeu: Set<number>;
}

/** Les polices standard s'encodent en WinAnsi : un caractère hors de ce jeu est remplacé plutôt que de faire échouer l'édition. */
function propre(p: Polices, texte: string) {
  let s = '';
  for (const c of texte.replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/[\r\n\t]+/g, ' ')) {
    s += p.jeu.has(c.codePointAt(0)!) ? c : '?';
  }
  return s;
}

function tronquer(p: Polices, police: PDFFont, texte: string, taille: number, largeur: number) {
  let t = propre(p, texte);
  if (police.widthOfTextAtSize(t, taille) <= largeur) return t;
  while (t.length > 1 && police.widthOfTextAtSize(`${t}…`, taille) > largeur) t = t.slice(0, -1);
  return `${t}…`;
}

function couper(p: Polices, police: PDFFont, texte: string, taille: number, largeur: number) {
  const lignes: string[] = [];
  let courante = '';
  for (const mot of propre(p, texte).split(' ')) {
    const essai = courante ? `${courante} ${mot}` : mot;
    if (police.widthOfTextAtSize(essai, taille) <= largeur || !courante) courante = essai;
    else {
      lignes.push(courante);
      courante = mot;
    }
  }
  if (courante) lignes.push(courante);
  return lignes;
}

export async function rendrePdf(d: DocumentEtat, entete: Entete, logo: { octets: Buffer; type: string } | null): Promise<Buffer> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const moment = new Date(`${d.arrete}T00:00:00Z`);
  pdf.setTitle(d.titre, { showInWindowTitleBar: true });
  pdf.setAuthor(entete.raisonSociale);
  pdf.setCreator('BEKO');
  pdf.setProducer('BEKO');
  pdf.setCreationDate(moment);
  pdf.setModificationDate(moment);

  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const gras = await pdf.embedFont(StandardFonts.HelveticaBold);
  const p: Polices = { normal, gras, jeu: new Set(normal.getCharacterSet()) };
  let image: PDFImage | null = null;
  if (logo?.type === 'image/png') image = await pdf.embedPng(logo.octets).catch(() => null);
  if (logo?.type === 'image/jpeg') image = await pdf.embedJpg(logo.octets).catch(() => null);

  const [L, H] = d.paysage ? [841.89, 595.28] : [595.28, 841.89];
  const utile = L - 2 * MARGE;
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  const texte = (t: string, x: number, yy: number, o: { taille?: number; gras?: boolean; couleur?: ReturnType<typeof rgb> } = {}) =>
    page.drawText(propre(p, t), { x, y: yy, size: o.taille ?? 8, font: o.gras ? gras : normal, color: o.couleur ?? ENCRE });

  const nouvellePage = () => {
    page = pdf.addPage([L, H]);
    pages.push(page);
    let x = MARGE;
    const haut = H - MARGE;
    if (image) {
      const e = image.scaleToFit(90, 44);
      page.drawImage(image, { x, y: haut - e.height, width: e.width, height: e.height });
      x += e.width + 12;
    }
    texte(entete.raisonSociale, x, haut - 11, { taille: 11, gras: true });
    const mentions = [
      entete.formeJuridique,
      entete.capitalSocial != null ? `au capital de ${nombre(entete.capitalSocial)} ${entete.devise}` : null,
      entete.rccm ? `RCCM ${entete.rccm}` : null,
    ].filter(Boolean).join(' - ');
    const agrement = [entete.numeroAgrement ? `Agrément ${entete.numeroAgrement}` : null, entete.marche].filter(Boolean).join(' - ');
    if (mentions) texte(mentions, x, haut - 24, { taille: 7, couleur: GRIS });
    if (agrement) texte(agrement, x, haut - 34, { taille: 7, couleur: GRIS });
    const titre = tronquer(p, gras, d.titre, 11, utile / 2);
    page.drawText(titre, { x: L - MARGE - gras.widthOfTextAtSize(titre, 11), y: haut - 11, size: 11, font: gras, color: BLEU });
    const arrete = `Arrêté au ${dateFr(d.arrete)}`;
    texte(arrete, L - MARGE - normal.widthOfTextAtSize(propre(p, arrete), 8), haut - 24, { couleur: GRIS });
    page.drawLine({ start: { x: MARGE, y: H - MARGE - ENTETE_H + 10 }, end: { x: L - MARGE, y: H - MARGE - ENTETE_H + 10 }, thickness: 1, color: BLEU });
    y = H - MARGE - ENTETE_H;
  };

  const place = (h: number) => {
    if (y - h < MARGE + PIED_H) nouvellePage();
  };

  nouvellePage();
  texte(d.titre, MARGE, y - 14, { taille: 14, gras: true });
  y -= 22;
  if (d.sousTitre) {
    for (const l of couper(p, normal, d.sousTitre, 9, utile)) {
      texte(l, MARGE, y - 10, { taille: 9, couleur: GRIS });
      y -= 12;
    }
  }
  y -= 8;

  for (const b of d.blocs) {
    if (b.type === 'espace') {
      y -= b.hauteur;
    } else if (b.type === 'texte') {
      const taille = b.taille ?? 9;
      for (const l of couper(p, b.gras ? gras : normal, b.texte, taille, utile)) {
        place(taille + 4);
        texte(l, MARGE, y - taille, { taille, gras: b.gras, couleur: b.discret ? GRIS : ENCRE });
        y -= taille + 4;
      }
      y -= 4;
    } else if (b.type === 'champs') {
      const parLigne = d.paysage ? 3 : 2;
      const largeur = utile / parLigne;
      for (let i = 0; i < b.champs.length; i += parLigne) {
        place(14);
        b.champs.slice(i, i + parLigne).forEach(([libelle, valeur], j) => {
          const x = MARGE + j * largeur;
          const lib = `${libelle} : `;
          texte(lib, x, y - 9, { taille: 8, couleur: GRIS });
          const decal = normal.widthOfTextAtSize(propre(p, lib), 8);
          page.drawText(tronquer(p, gras, valeur, 8, largeur - decal - 8), { x: x + decal, y: y - 9, size: 8, font: gras, color: ENCRE });
        });
        y -= 14;
      }
      y -= 6;
    } else {
      const total = b.colonnes.reduce((s, c) => s + c.largeur, 0);
      const largeurs = b.colonnes.map((c) => (c.largeur / total) * utile);
      const HL = 15;
      const enTetes = () => {
        page.drawRectangle({ x: MARGE, y: y - HL, width: utile, height: HL, color: BLEU });
        let x = MARGE;
        b.colonnes.forEach((c, i) => {
          cellule(c.titre, x, largeurs[i]!, c.align, gras, rgb(1, 1, 1));
          x += largeurs[i]!;
        });
        y -= HL;
      };
      const cellule = (t: string, x: number, w: number, align: Colonne['align'], police: PDFFont, couleur = ENCRE) => {
        const s = tronquer(p, police, t, 7.5, w - 6);
        const lw = police.widthOfTextAtSize(s, 7.5);
        const xx = align === 'droite' ? x + w - 3 - lw : align === 'centre' ? x + (w - lw) / 2 : x + 3;
        page.drawText(s, { x: xx, y: y - HL + 4.5, size: 7.5, font: police, color: couleur });
      };
      place(HL * 2);
      enTetes();
      if (!b.lignes.length) {
        texte(b.vide ?? 'Aucune ligne.', MARGE + 3, y - 11, { couleur: GRIS });
        y -= HL;
      }
      for (const l of b.lignes) {
        if (y - HL < MARGE + PIED_H) {
          nouvellePage();
          enTetes();
        }
        if (l.style === 'rubrique') page.drawRectangle({ x: MARGE, y: y - HL, width: utile, height: HL, color: RUBRIQUE });
        if (l.style === 'total') page.drawLine({ start: { x: MARGE, y }, end: { x: MARGE + utile, y }, thickness: 0.8, color: ENCRE });
        let x = MARGE;
        b.colonnes.forEach((c, i) => {
          cellule(l.cellules[i] ?? '', x, largeurs[i]!, c.align, l.style && l.style !== 'normal' ? gras : normal);
          x += largeurs[i]!;
        });
        page.drawLine({ start: { x: MARGE, y: y - HL }, end: { x: MARGE + utile, y: y - HL }, thickness: 0.4, color: FILET });
        y -= HL;
      }
      y -= 10;
    }
  }

  const coordonnees = [entete.adresse, entete.ville, entete.telephones ? `Tél. ${entete.telephones}` : null, entete.email]
    .filter(Boolean).join(' - ');
  pages.forEach((pg, i) => {
    page = pg;
    page.drawLine({ start: { x: MARGE, y: MARGE + 14 }, end: { x: L - MARGE, y: MARGE + 14 }, thickness: 0.5, color: FILET });
    page.drawText(tronquer(p, normal, coordonnees, 7, utile - 80), { x: MARGE, y: MARGE + 4, size: 7, font: normal, color: GRIS });
    const n = `Page ${i + 1} / ${pages.length}`;
    page.drawText(n, { x: L - MARGE - normal.widthOfTextAtSize(n, 7), y: MARGE + 4, size: 7, font: normal, color: GRIS });
  });

  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}
