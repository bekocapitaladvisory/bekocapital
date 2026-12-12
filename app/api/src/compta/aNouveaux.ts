import { createHash } from 'node:crypto';
import { requete, sql, type Executant } from '../db.js';
import { champs } from '../echange/fichiers.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { avecLecteur, clientVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { creerPiece, JOURNAL_A_NOUVEAUX, type LigneManuelle } from './comptabilite.js';

/**
 * Reprise des soldes de Sage à la bascule (Q-88) : la balance de Sage, déposée en CSV, devient une pièce d'à-nouveaux
 * en brouillon dans le journal des à-nouveaux, validée par une seconde personne comme toute pièce manuelle (Q-15) et
 * jamais remise à Sage, qui tient déjà ces soldes. Le compte des clients est ventilé par client d'après les soldes
 * de leurs comptes espèces à la veille de la date ; l'écart avec Sage reste sur une ligne sans tiers, à justifier.
 * Une seule reprise par exercice : on la corrige en la contre-passant, puis on la refait.
 */

export const COMPTE_CLIENTS = '47310000';

/** En-têtes reconnus, sans accents ni casse, par ordre de préférence : les soldes de Sage avant ses mouvements. */
const EN_TETES = {
  compte: ['compte', 'n compte', 'no compte', 'numero', 'numero de compte', 'n de compte', 'compte general'],
  libelle: ['intitule', 'libelle', 'intitule du compte', 'libelle du compte'],
  debit: ['solde debiteur', 'solde debit', 'debit'],
  credit: ['solde crediteur', 'solde credit', 'credit'],
} as const;

const normaliser = (v: string) =>
  v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[°º.]/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim();
const arrondi = (v: number) => Math.round(v * 10_000) / 10_000 + 0;

/** Montant lu en notation française (1 234 567,50) ou anglaise (1,234,567.50) ; vide vaut zéro. */
export function montantLu(v: string) {
  let s = v.replace(/[\s\u00a0\u202f']/g, '');
  if (s === '' || s === '-') return 0;
  const virgule = s.lastIndexOf(',');
  const point = s.lastIndexOf('.');
  if (virgule >= 0 && point >= 0) s = virgule > point ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (virgule >= 0) s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export interface LigneBalance { ligne: number; compte: string; libelle: string; debit: number; credit: number }
export interface Remarque { ligne: number; motif: string }

/** Lignes de la balance déposée ; les lignes de titre ou de total, sans numéro de compte, sont écartées. */
export function lireBalance(contenu: string) {
  const lignes = contenu.replace(/^\uFEFF/, '').split(/\r?\n/).map((x, i) => ({ numero: i + 1, contenu: x })).filter((x) => x.contenu.trim());
  if (!lignes.length) throw new ErreurMetier(400, 'FICHIER_VIDE', 'Le fichier ne contient aucune ligne.');
  const premiere = lignes[0]!.contenu;
  const separateur = [';', '\t', ','].reduce((a, b) => (premiere.split(b).length > premiere.split(a).length ? b : a));
  const entete = champs(premiere, separateur).map(normaliser);
  const position = (noms: readonly string[]) => noms.map((n) => entete.indexOf(n)).find((i) => i >= 0) ?? -1;
  const p = { compte: position(EN_TETES.compte), libelle: position(EN_TETES.libelle), debit: position(EN_TETES.debit), credit: position(EN_TETES.credit) };
  if (p.compte < 0 || p.debit < 0 || p.credit < 0) {
    throw new ErreurMetier(400, 'ENTETE_NON_CONFORME',
      'La première ligne doit nommer les colonnes : « Compte », « Débit » et « Crédit » (ou « Solde débiteur » et « Solde créditeur »), « Intitulé » en option.');
  }
  const balance: LigneBalance[] = [];
  const erreurs: Remarque[] = [];
  const ignorees: Remarque[] = [];
  for (const x of lignes.slice(1)) {
    const v = champs(x.contenu, separateur);
    const compte = (v[p.compte] ?? '').replace(/\s/g, '').toUpperCase();
    if (!/^[0-9][0-9A-Z]*$/.test(compte)) {
      ignorees.push({ ligne: x.numero, motif: 'Ligne sans numéro de compte (titre ou total)' });
      continue;
    }
    const debit = montantLu(v[p.debit] ?? '');
    const credit = montantLu(v[p.credit] ?? '');
    if (Number.isNaN(debit) || Number.isNaN(credit) || debit < 0 || credit < 0) {
      erreurs.push({ ligne: x.numero, motif: `Compte ${compte} : montant illisible ou négatif` });
      continue;
    }
    balance.push({ ligne: x.numero, compte, libelle: p.libelle >= 0 ? (v[p.libelle] ?? '').trim() : '', debit, credit });
  }
  return { separateur, balance, erreurs, ignorees };
}

interface CompteDuPlan { id: number; numero: string; libelle: string; classe: string | null; type: string; actif: boolean }

export interface Reprise {
  dateEcriture: string;
  fichier: { nomFichier: string; contenu: string };
  /** Ventile le compte des clients par client, d'après leurs comptes espèces. */
  ventiler: boolean;
}

/** Aperçu de la pièce d'à-nouveaux, sans rien écrire ; `pret` dit si elle peut être créée. */
export async function apercu(ex: Executant, l: Lecteur, r: Reprise) {
  const lu = lireBalance(r.fichier.contenu);
  const erreurs = [...lu.erreurs];
  const ignorees = [...lu.ignorees];

  const ctx = await avecLecteur(requete(ex), l).input('d', sql.Date, r.dateEcriture).input('type', sql.NVarChar(64), JOURNAL_A_NOUVEAUX).query(`
    SELECT CAST(id AS INT) AS id, exercice, statut FROM compta.periode_comptable WHERE date_debut <= @d AND date_fin >= @d;
    SELECT TOP 1 CAST(id AS INT) AS id, code, libelle FROM compta.journal WHERE type_journal = @type ORDER BY code;
    SELECT CAST(id AS INT) AS id, numero, libelle, classe, type_compte AS type, actif FROM compta.compte_general;`);
  const [periodes, journaux, plan] = ctx.recordsets as unknown as Record<string, unknown>[][];
  const periode = periodes![0] as { id: number; exercice: number; statut: string } | undefined;
  const journal = (journaux![0] as { id: number; code: string; libelle: string } | undefined) ?? null;
  const parNumero = new Map((plan as unknown as CompteDuPlan[]).map((c) => [c.numero, c]));
  const bloquants: string[] = [];
  if (!periode) bloquants.push(`Aucune période comptable ne contient le ${r.dateEcriture.split('-').reverse().join('/')} : ouvrez l’exercice.`);
  else if (periode.statut !== 'OUVERTE') bloquants.push('La période de cette date est clôturée.');
  if (!journal) bloquants.push('Aucun journal de type « À-nouveaux » : créez-le dans l’onglet Journaux.');

  const soldes = new Map<number, { compte: CompteDuPlan; libelle: string; solde: number }>();
  for (const x of lu.balance) {
    const c = parNumero.get(x.compte) ?? (x.compte.length < 8 ? parNumero.get(x.compte.padEnd(8, '0')) : undefined);
    if (!c) {
      erreurs.push({ ligne: x.ligne, motif: `Compte ${x.compte} absent du plan : créez-le dans le plan de comptes, puis reprenez le fichier` });
    } else if (c.type !== 'DETAIL') {
      ignorees.push({ ligne: x.ligne, motif: `Compte de total ${c.numero} : les comptes de détail suffisent` });
    } else if (!c.actif) {
      erreurs.push({ ligne: x.ligne, motif: `Compte ${c.numero} désactivé dans le plan` });
    } else {
      const s = soldes.get(c.id) ?? { compte: c, libelle: x.libelle || c.libelle, solde: 0 };
      s.solde = arrondi(s.solde + x.debit - x.credit);
      soldes.set(c.id, s);
    }
  }
  erreurs.sort((a, b) => a.ligne - b.ligne);
  ignorees.sort((a, b) => a.ligne - b.ligne);
  const comptes = [...soldes.values()].filter((s) => s.solde !== 0).sort((a, b) => a.compte.numero.localeCompare(b.compte.numero));

  // Pièces lignes : une par compte ; le compte des clients, ventilé, une par client et une pour l'écart.
  const lignes: (LigneManuelle & { compte: string; client: { code: string; nom: string } | null })[] = [];
  const sens = (solde: number) => ({ debit: solde > 0 ? solde : 0, credit: solde < 0 ? -solde : 0 });
  let clients: {
    compte: string; sage: number; total: number; ecart: number;
    lignes: { code: string; nom: string; visible: boolean; solde: number }[];
  } | null = null;
  const clientsCompte = parNumero.get(COMPTE_CLIENTS);
  if (r.ventiler && clientsCompte) {
    const c = await avecLecteur(requete(ex), l).input('d', sql.Date, r.dateEcriture).query(`
      SELECT CAST(t.id AS INT) AS idTiers, t.code, t.nom_ou_raison_sociale AS nom, v.visible,
             SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END) AS solde
      FROM tenue.mouvement_especes m
      JOIN tenue.seance s ON s.id = m.id_seance
      JOIN tenue.compte_especes ce ON ce.id = m.id_compte_especes
      JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
      JOIN referentiel.client cl ON cl.id = ct.id_client
      JOIN referentiel.tiers t ON t.id = cl.id_tiers
      OUTER APPLY (SELECT CAST(CASE WHEN ${clientVisible('cl')} THEN 1 ELSE 0 END AS BIT) AS visible) v
      WHERE s.date_seance < @d AND ce.code_devise = N'XAF'
      GROUP BY t.id, t.code, t.nom_ou_raison_sociale, v.visible
      HAVING SUM(CASE m.sens WHEN N'CREDIT' THEN m.montant ELSE -m.montant END) <> 0
      ORDER BY t.code`);
    const parClient = (c.recordset as { idTiers: number; code: string; nom: string; visible: boolean; solde: number }[])
      .map((x) => ({ ...x, solde: arrondi(Number(x.solde)) }));
    const sage = arrondi(-(soldes.get(clientsCompte.id)?.solde ?? 0));
    const total = arrondi(parClient.reduce((t, x) => t + x.solde, 0));
    clients = {
      compte: COMPTE_CLIENTS, sage, total, ecart: arrondi(sage - total),
      lignes: parClient.map((x) => ({ code: x.code, nom: x.visible ? x.nom : 'Tiers non visible', visible: x.visible, solde: x.solde })),
    };
    for (const x of parClient) {
      lignes.push({
        idCompteGeneral: clientsCompte.id, idTiers: x.idTiers, ...sens(-x.solde), libelle: `À-nouveau du client ${x.code}`,
        compte: COMPTE_CLIENTS, client: { code: x.code, nom: x.visible ? x.nom : 'Tiers non visible' },
      });
    }
    if (clients.ecart !== 0) {
      lignes.push({
        idCompteGeneral: clientsCompte.id, idTiers: null, ...sens(-clients.ecart),
        libelle: 'Écart entre Sage et les comptes espèces des clients', compte: COMPTE_CLIENTS, client: null,
      });
    }
  }
  for (const s of comptes) {
    if (clients && s.compte.numero === COMPTE_CLIENTS) continue;
    lignes.push({ idCompteGeneral: s.compte.id, idTiers: null, ...sens(s.solde), libelle: `À-nouveau ${s.libelle}`.slice(0, 255), compte: s.compte.numero, client: null });
  }

  const debit = arrondi(lignes.reduce((t, x) => t + x.debit, 0));
  const credit = arrondi(lignes.reduce((t, x) => t + x.credit, 0));
  if (!lignes.length) bloquants.push('Aucun solde à reprendre dans ce fichier.');
  else if (debit !== credit) bloquants.push(`La balance n’est pas équilibrée : débit ${debit}, crédit ${credit}.`);

  type PieceExistante = { id: number; numero: string; statut: string };
  let existante: PieceExistante | null = null;
  let anterieures = 0;
  if (periode) {
    const e = await requete(ex).input('ex', sql.SmallInt, periode.exercice).input('d', sql.Date, r.dateEcriture)
      .input('type', sql.NVarChar(64), JOURNAL_A_NOUVEAUX).query(`
        SELECT TOP 1 CAST(e.id AS INT) AS id, e.numero, e.statut
        FROM compta.ecriture_entete e
        JOIN compta.journal j ON j.id = e.id_journal
        JOIN compta.periode_comptable p ON p.id = e.id_periode_comptable
        WHERE j.type_journal = @type AND p.exercice = @ex AND e.id_ecriture_contrepassee IS NULL
          AND NOT EXISTS (SELECT 1 FROM compta.ecriture_entete x WHERE x.id_ecriture_contrepassee = e.id AND x.statut <> N'BROUILLON')
        ORDER BY e.id;
        SELECT COUNT(*) AS n FROM compta.ecriture_entete e JOIN compta.periode_comptable p ON p.id = e.id_periode_comptable
        WHERE p.exercice = @ex AND e.date_ecriture < @d AND e.statut <> N'BROUILLON'`);
    const [deja, avant] = e.recordsets as unknown as Record<string, unknown>[][];
    existante = (deja![0] as PieceExistante | undefined) ?? null;
    anterieures = Number(avant![0]!.n);
    if (existante) {
      bloquants.push(`L’exercice ${periode.exercice} a déjà sa reprise (${existante.numero}) : contre-passez-la ou supprimez-la avant d’en faire une autre.`);
    }
  }
  if (erreurs.length) bloquants.push(`${erreurs.length} ligne(s) du fichier à corriger.`);

  const classes = new Map<string, { classe: string; debit: number; credit: number }>();
  for (const x of lignes) {
    const k = x.compte.slice(0, 1);
    const c = classes.get(k) ?? { classe: k, debit: 0, credit: 0 };
    c.debit = arrondi(c.debit + x.debit);
    c.credit = arrondi(c.credit + x.credit);
    classes.set(k, c);
  }

  return {
    dateEcriture: r.dateEcriture, exercice: periode?.exercice ?? null, journal: journal && { code: journal.code, libelle: journal.libelle },
    fichier: { nom: r.fichier.nomFichier, empreinte: createHash('sha256').update(r.fichier.contenu).digest('hex'), lignes: lu.balance.length },
    comptes: comptes.map((s) => ({ numero: s.compte.numero, libelle: s.libelle, classe: s.compte.classe, ...sens(s.solde) })),
    classes: [...classes.values()].sort((a, b) => a.classe.localeCompare(b.classe)),
    clients, erreurs, ignorees, existante, anterieures,
    piece: { lignes: lignes.length, debit, credit },
    bloquants, pret: bloquants.length === 0,
    /** Lignes de la pièce, pour la création ; non renvoyées à l'écran. */
    _lignes: lignes, _journal: journal,
  };
}

/** Crée la pièce d'à-nouveaux en brouillon ; une autre personne la valide dans l'onglet Écritures. */
export async function creer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, r: Reprise) {
  const a = await apercu(tx, l, r);
  if (!a.pret) throw new ErreurMetier(409, 'REPRISE_IMPOSSIBLE', 'La reprise des soldes ne peut pas être créée.', a.bloquants);
  const piece = await creerPiece(tx, auteur, {
    idJournal: a._journal!.id,
    dateEcriture: r.dateEcriture,
    libelle: `À-nouveaux : reprise de la balance Sage au ${r.dateEcriture.split('-').reverse().join('/')}`,
    numeroPiece: null,
    reference: `AN-${a.exercice}`,
    lignes: a._lignes.map(({ idCompteGeneral, idTiers, debit, credit, libelle }) => ({ idCompteGeneral, idTiers, debit, credit, libelle })),
  });
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'A_NOUVEAUX_REPRIS', entite: 'compta.ecriture_entete', idEntite: piece.id, idConnexion: auteur.idConnexion,
    detail: {
      numero: piece.numero, date: r.dateEcriture, fichier: a.fichier.nom, empreinte: a.fichier.empreinte, comptes: a.comptes.length,
      lignes: a.piece.lignes, debit: a.piece.debit, clients: a.clients?.lignes.length ?? 0, ecartClients: a.clients?.ecart ?? null,
    },
  });
  return { id: piece.id, numero: piece.numero, lignes: a.piece.lignes, debit: a.piece.debit };
}

/** Aperçu sans les lignes internes de la pièce. */
export const pourEcran = ({ _lignes, _journal, ...a }: Awaited<ReturnType<typeof apercu>>) => a;
