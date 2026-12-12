import { requete, sql, type Executant } from '../db.js';
import {
  balanceGenerale, balanceTiers, grandLivre, journal, type CritereEtat, type Montants,
} from '../compta/etatsComptables.js';
import { ErreurMetier } from '../erreurs.js';
import { jourDe } from '../noyau/calendrier.js';
import type { Parametres, Production } from './etats.js';
import { periode, s, type Etat } from './etatsClients.js';
import { dateFr, nombre, type Bloc, type Colonne, type LigneTableau } from './pdf.js';

/**
 * États comptables de la bibliothèque (EXF-250) : les mêmes que l'onglet États de l'écran Comptabilité, rendus en PDF,
 * archivés et exportés comme les autres. Ils sont réservés au droit COMPTA.CONSULTER.
 */

const DROIT = 'COMPTA.CONSULTER';
const m = (v: number) => (v ? nombre(v, Number.isInteger(v) ? 0 : 2) : '');
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

async function criteres(ex: Executant, p: Parametres): Promise<CritereEtat & { journal?: string }> {
  const { debut, fin } = periode(p);
  const c: CritereEtat & { journal?: string } = { debut, fin, compte: p.Compte?.trim() || undefined };
  if (p.Journal?.trim()) {
    const code = p.Journal.trim().toUpperCase();
    const j = await requete(ex).input('c', sql.NVarChar(32), code).query(`SELECT CAST(id AS INT) AS id FROM compta.journal WHERE code = @c`);
    if (!j.recordset.length) throw new ErreurMetier(400, 'PARAMETRE_INVALIDE', `Journal « ${code} » inconnu.`);
    c.idJournal = Number(j.recordset[0]!.id);
    c.journal = code;
  }
  if (p.Regroupement?.trim()) {
    const k = Number(p.Regroupement);
    if (!Number.isInteger(k) || k < 0 || k > 8) throw new ErreurMetier(400, 'PARAMETRE_INVALIDE', '« Regroupement » est un nombre de chiffres, de 1 à 8.');
    c.regroupement = k;
  }
  return c;
}

function production(titre: string, sousTitre: string, blocs: Bloc[], nomFichier: string, c: CritereEtat & { journal?: string }): Production {
  const parametres: Record<string, string | number> = { DateDebut: c.debut, DateFin: c.fin };
  if (c.compte) parametres.Compte = c.compte;
  if (c.journal) parametres.Journal = c.journal;
  if (c.regroupement) parametres.Regroupement = c.regroupement;
  return {
    document: { titre, sousTitre, arrete: c.fin < jourDe(new Date()) ? c.fin : jourDe(new Date()), paysage: true, blocs },
    idSeance: null,
    dateArrete: c.fin,
    parametres,
    nomFichier,
    fige: false,
  };
}

const sousTitre = (c: CritereEtat & { journal?: string }, extra?: string) => [
  `Du ${dateFr(c.debut)} au ${dateFr(c.fin)}`,
  c.compte ? `comptes ${c.compte}…` : null,
  c.journal ? `journal ${c.journal}` : null,
  extra ?? null,
  'pièces validées ou exportées',
].filter(Boolean).join(' · ');

const COLONNES_MONTANTS: Colonne[] = [
  { titre: 'Report débit', largeur: 1.1, align: 'droite' }, { titre: 'Report crédit', largeur: 1.1, align: 'droite' },
  { titre: 'Mouvements débit', largeur: 1.2, align: 'droite' }, { titre: 'Mouvements crédit', largeur: 1.2, align: 'droite' },
  { titre: 'Solde débiteur', largeur: 1.2, align: 'droite' }, { titre: 'Solde créditeur', largeur: 1.2, align: 'droite' },
];
const cellulesMontants = (x: Montants) => [
  m(x.reportDebit), m(x.reportCredit), m(x.mouvementDebit), m(x.mouvementCredit), m(x.soldeDebit), m(x.soldeCredit),
];
const vide = 'Aucune écriture sur la période.';

const balanceGeneraleEtat: Etat = {
  droit: DROIT,
  async produire(ex, _l, p) {
    const c = await criteres(ex, p);
    const b = await balanceGenerale(ex, c);
    const lignes: LigneTableau[] = [];
    for (const classe of b.classes) {
      lignes.push({ cellules: [`Classe ${classe.classe}`, classe.libelle, '', '', '', '', '', ''], style: 'rubrique' });
      for (const x of b.lignes.filter((y) => y.classe === classe.classe)) lignes.push({ cellules: [x.numero, x.libelle, ...cellulesMontants(x)] });
      lignes.push({ cellules: [`Total classe ${classe.classe}`, '', ...cellulesMontants(classe)], style: 'total' });
    }
    if (b.lignes.length) lignes.push({ cellules: ['TOTAL GÉNÉRAL', `${nombre(b.lignes.length)} comptes`, ...cellulesMontants(b.total)], style: 'total' });
    return production(
      'Balance générale',
      sousTitre(c, b.regroupement ? `regroupement sur ${b.regroupement} chiffres` : undefined),
      [{ type: 'tableau', colonnes: [{ titre: 'Compte', largeur: 1 }, { titre: 'Intitulé', largeur: 2.6 }, ...COLONNES_MONTANTS], lignes, vide }],
      `balance-generale-${c.debut}-${c.fin}.pdf`,
      c,
    );
  },
};

const grandLivreEtat: Etat = {
  droit: DROIT,
  async produire(ex, l, p) {
    const c = await criteres(ex, p);
    const g = await grandLivre(ex, l, c);
    const lignes: LigneTableau[] = [];
    for (const compte of g.comptes) {
      lignes.push({ cellules: [compte.numero, compte.libelle, '', '', '', '', ''], style: 'rubrique' });
      lignes.push({ cellules: ['', 'Report', '', '', compte.report > 0 ? m(compte.report) : '', compte.report < 0 ? m(-compte.report) : '', m(compte.report)] });
      for (const x of compte.lignes) {
        lignes.push({
          cellules: [dateFr(x.date), `${x.journal} · ${x.piece}`, [s(x.libelle), x.tiers ? `(${x.tiers})` : ''].filter(Boolean).join(' '), '', m(x.debit), m(x.credit), m(x.solde)],
        });
      }
      lignes.push({ cellules: [`Total ${compte.numero}`, '', '', '', m(compte.debit), m(compte.credit), m(compte.solde)], style: 'total' });
    }
    if (g.comptes.length) {
      lignes.push({ cellules: ['TOTAL', `${nombre(g.comptes.length)} comptes · ${nombre(g.total.lignes)} lignes`, '', '', m(g.total.debit), m(g.total.credit), ''], style: 'total' });
    }
    return production(
      'Grand livre',
      sousTitre(c),
      [{
        type: 'tableau',
        colonnes: [
          { titre: 'Date', largeur: 0.9 }, { titre: 'Pièce', largeur: 1.6 }, { titre: 'Libellé', largeur: 3.2 }, { titre: '', largeur: 0.1 },
          { titre: 'Débit', largeur: 1.1, align: 'droite' }, { titre: 'Crédit', largeur: 1.1, align: 'droite' }, { titre: 'Solde', largeur: 1.2, align: 'droite' },
        ],
        lignes,
        vide,
      }],
      `grand-livre-${c.debut}-${c.fin}.pdf`,
      c,
    );
  },
};

const balanceTiersEtat: Etat = {
  droit: DROIT,
  async produire(ex, l, p) {
    const c = await criteres(ex, p);
    const b = await balanceTiers(ex, l, c);
    const lignes: LigneTableau[] = [];
    for (const compte of b.comptes) {
      lignes.push({ cellules: [compte.compte, compte.compteLibelle, '', '', '', '', '', ''], style: 'rubrique' });
      for (const x of b.lignes.filter((y) => y.compte === compte.compte)) lignes.push({ cellules: [s(x.code), x.tiers, ...cellulesMontants(x)] });
      lignes.push({ cellules: [`Total ${compte.compte}`, `${nombre(compte.tiers)} tiers`, ...cellulesMontants(compte)], style: 'total' });
    }
    if (b.lignes.length) lignes.push({ cellules: ['TOTAL GÉNÉRAL', '', ...cellulesMontants(b.total)], style: 'total' });
    return production(
      'Balance des tiers',
      sousTitre(c),
      [
        { type: 'tableau', colonnes: [{ titre: 'Code', largeur: 1 }, { titre: 'Tiers', largeur: 2.6 }, ...COLONNES_MONTANTS], lignes, vide: 'Aucune écriture sur un tiers pendant la période.' },
        { type: 'texte', texte: 'Les clients que vous ne voyez pas (comptes sensibles, autres agences) sont regroupés sans nom.', discret: true, taille: 7.5 },
      ],
      `balance-tiers-${c.debut}-${c.fin}.pdf`,
      c,
    );
  },
};

const journalEtat: Etat = {
  droit: DROIT,
  async produire(ex, l, p) {
    const c = await criteres(ex, p);
    const j = await journal(ex, l, c);
    const lignes: LigneTableau[] = [];
    for (const piece of j.pieces) {
      lignes.push({ cellules: [dateFr(piece.date), `${piece.journal} · ${piece.piece}`, s(piece.libelle), '', '', ''], style: 'rubrique' });
      for (const x of piece.lignes) {
        lignes.push({ cellules: ['', x.compte, [s(x.libelle) || x.compteLibelle, x.tiers ? `(${x.tiers})` : ''].filter(Boolean).join(' '), '', m(x.debit), m(x.credit)] });
      }
    }
    if (j.pieces.length) lignes.push({ cellules: ['TOTAL', `${nombre(j.total.pieces)} pièces`, '', '', m(j.total.debit), m(j.total.credit)], style: 'total' });
    const centralisation: LigneTableau[] = j.centralisation.map((x) => ({
      cellules: [x.journal, x.journalLibelle, `${MOIS[Number(x.mois.slice(5, 7)) - 1]} ${x.mois.slice(0, 4)}`, nombre(x.pieces), m(x.debit), m(x.credit)],
    }));
    if (centralisation.length) centralisation.push({ cellules: ['TOTAL', '', '', nombre(j.total.pieces), m(j.total.debit), m(j.total.credit)], style: 'total' });
    return production(
      c.journal ? `Journal ${c.journal}` : 'Journal général',
      sousTitre(c),
      [
        {
          type: 'tableau',
          colonnes: [
            { titre: 'Date', largeur: 0.9 }, { titre: 'Pièce · compte', largeur: 1.6 }, { titre: 'Libellé', largeur: 3.6 }, { titre: '', largeur: 0.1 },
            { titre: 'Débit', largeur: 1.2, align: 'droite' }, { titre: 'Crédit', largeur: 1.2, align: 'droite' },
          ],
          lignes,
          vide,
        },
        { type: 'espace', hauteur: 14 },
        { type: 'texte', texte: 'Centralisation par journal et par mois', gras: true },
        {
          type: 'tableau',
          colonnes: [
            { titre: 'Journal', largeur: 0.8 }, { titre: 'Intitulé', largeur: 2.2 }, { titre: 'Mois', largeur: 1.3 },
            { titre: 'Pièces', largeur: 0.8, align: 'droite' }, { titre: 'Débit', largeur: 1.3, align: 'droite' }, { titre: 'Crédit', largeur: 1.3, align: 'droite' },
          ],
          lignes: centralisation,
          vide,
        },
      ],
      `journal-${(c.journal ?? 'general').toLowerCase()}-${c.debut}-${c.fin}.pdf`,
      c,
    );
  },
};

export const ETATS_COMPTABLES: Record<string, Etat> = {
  COMPTA_BALANCE_GENERALE: balanceGeneraleEtat,
  COMPTA_GRAND_LIVRE: grandLivreEtat,
  COMPTA_BALANCE_TIERS: balanceTiersEtat,
  COMPTA_JOURNAL: journalEtat,
};
