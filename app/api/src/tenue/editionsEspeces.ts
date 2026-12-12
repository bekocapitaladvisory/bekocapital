import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { versCsv, type Colonne } from '../noyau/csv.js';
import { montantEnLettres } from '../noyau/lettres.js';
import { jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { DE_LA_CATEGORIE, DU_PERIMETRE, estExtourne, type Categorie, type Sens } from './mouvementsEspeces.js';

/**
 * Éditions des mouvements sur compte espèces (EXF-143) : journal des mouvements, situation des versements et retraits,
 * reçu de caisse. Elles ne portent que sur des mouvements validés : ce sont eux qui ont touché le compte. Chaque
 * édition est tracée au journal d'audit, avec ses critères ; un reçu réédité est marqué « duplicata ».
 * Une extourne est rangée avec le mouvement qu'elle contre-passe et compte à sa propre date.
 */

/** Au-delà, l'édition demande une période plus courte : elle est faite pour être imprimée. */
export const LIGNES_MAX = 5000;

export interface Periode {
  du: string;
  au: string;
}
export interface CriteresJournal extends Periode {
  categorie?: Categorie;
}
export type VueSituation = 'DETAIL' | 'COMPTE';

const JOINTURES = `
  FROM tenue.operation o
  JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
  JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
  LEFT JOIN tenue.operation oc ON oc.id = o.id_operation_contrepassee
  LEFT JOIN referentiel.type_operation tyc ON tyc.id = oc.id_type_operation
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
  LEFT JOIN referentiel.type_client tcl ON tcl.id = c.id_type_client
  LEFT JOIN tenue.operation_reglement rg ON rg.id_operation = o.id
  LEFT JOIN referentiel.liste_valeur mr ON mr.code_domaine = N'MODE_REGLEMENT' AND mr.code = rg.mode_reglement
  LEFT JOIN referentiel.societe so ON so.id = rg.id_societe`;

const COLONNES = `
  CAST(o.id AS INT) AS id, o.numero, ty.code AS type, ty.libelle AS typeLibelle, ty.sens_especes AS sens,
  tyc.code AS typeOrigine, tyc.libelle AS typeOrigineLibelle, oc.numero AS extourneDe,
  ${jour('o.date_operation', 'dateOperation')}, ${jour('o.date_valeur', 'dateValeur')},
  ct.numero AS compte, t.nom_ou_raison_sociale AS client, tcl.libelle AS typeClient, o.libelle,
  o.numero_piece AS numeroPiece, o.montant_net AS montant, rg.mode_reglement AS modeReglement,
  mr.libelle AS modeReglementLibelle, rg.numero_cheque AS numeroCheque,
  COALESCE(so.sigle, so.raison_sociale) AS banque`;

interface LigneEdition {
  id: number; numero: string; type: string; typeLibelle: string; sens: Sens;
  typeOrigine: string | null; typeOrigineLibelle: string | null; extourneDe: string | null;
  dateOperation: string; dateValeur: string; compte: string; client: string | null; typeClient: string | null;
  libelle: string | null; numeroPiece: string | null; montant: number; modeReglement: string | null;
  modeReglementLibelle: string | null; numeroCheque: string | null; banque: string | null;
}

const versLigne = (l: Record<string, unknown>) => ({ ...l, montant: Number(l.montant), extourne: estExtourne(l.type as string) }) as
  LigneEdition & { extourne: boolean };

const plafonner = <T>(lignes: T[]) => {
  if (lignes.length > LIGNES_MAX) {
    throw new ErreurMetier(400, 'EDITION_TROP_LONGUE', `Plus de ${LIGNES_MAX} mouvements sur la période : réduisez-la.`);
  }
  return lignes;
};

const periode = (r: sql.Request, p: Periode) => r.input('du', sql.Date, p.du).input('au', sql.Date, p.au);
const arrondi = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------------------------------------------
// Journal des mouvements

/** Mouvements validés de la période, par date d'opération, avec la pièce comptable de chacun. */
export async function journalMouvements(ex: Executant, l: Lecteur, c: CriteresJournal) {
  const r = await periode(avecLecteur(requete(ex), l), c)
    .input('categorie', sql.NVarChar(16), c.categorie ?? null)
    .input('n', sql.Int, LIGNES_MAX + 1).query(`
      SELECT TOP (@n) ${COLONNES}, ec.numero AS pieceComptable, ec.journal
      ${JOINTURES}
      OUTER APPLY (SELECT TOP (1) e.numero, j.code AS journal FROM compta.ecriture_entete e
                   JOIN compta.journal j ON j.id = e.id_journal WHERE e.id_operation = o.id ORDER BY e.id) ec
      WHERE ${DU_PERIMETRE('ty')} AND o.statut = N'VALIDEE'
        AND o.date_operation BETWEEN @du AND @au
        AND ${DE_LA_CATEGORIE}
        AND ${compteVisible('ct')}
      ORDER BY o.date_operation, o.numero`);
  const lignes = plafonner(r.recordset.map((x) => ({
    ...versLigne(x),
    pieceComptable: (x.pieceComptable as string | null) ?? null,
    journal: (x.journal as string | null) ?? null,
  })));
  const somme = (s: Sens) => arrondi(lignes.filter((x) => x.sens === s).reduce((t, x) => t + x.montant, 0));
  return {
    criteres: c,
    lignes,
    totaux: { nombre: lignes.length, debit: somme('DEBIT'), credit: somme('CREDIT') },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Situation des versements et retraits

/**
 * Apports (versements) et retraits validés de la période. Une extourne compte en moins dans la catégorie du
 * mouvement qu'elle contre-passe. Vue détaillée : chaque mouvement ; vue par compte : un total par compte.
 */
export async function situationVersementsRetraits(ex: Executant, l: Lecteur, p: Periode, vue: VueSituation) {
  const r = await periode(avecLecteur(requete(ex), l), p).input('n', sql.Int, LIGNES_MAX + 1).query(`
    SELECT TOP (@n) ${COLONNES}
    ${JOINTURES}
    WHERE o.statut = N'VALIDEE' AND ty.code IN (N'APL', N'RTL', N'ANC', N'AND') AND COALESCE(tyc.code, ty.code) IN (N'APL', N'RTL')
      AND o.date_operation BETWEEN @du AND @au
      AND ${compteVisible('ct')}
    ORDER BY o.date_operation, o.numero`);
  const lignes = plafonner(r.recordset.map((x) => {
    const m = versLigne(x);
    return { ...m, categorie: (m.typeOrigine ?? m.type) as 'APL' | 'RTL', montantSigne: m.extourne ? -m.montant : m.montant };
  }));
  const total = (cat: 'APL' | 'RTL') => arrondi(lignes.filter((x) => x.categorie === cat).reduce((t, x) => t + x.montantSigne, 0));
  const totaux = { nombre: lignes.length, versements: total('APL'), retraits: total('RTL'), net: arrondi(total('APL') - total('RTL')) };

  if (vue === 'DETAIL') {
    return {
      vue,
      criteres: p,
      versements: lignes.filter((x) => x.categorie === 'APL'),
      retraits: lignes.filter((x) => x.categorie === 'RTL'),
      totaux,
    };
  }
  const parCompte = new Map<string, { compte: string; client: string | null; typeClient: string | null; versements: number; retraits: number; nombre: number }>();
  for (const x of lignes) {
    const c = parCompte.get(x.compte) ?? { compte: x.compte, client: x.client, typeClient: x.typeClient, versements: 0, retraits: 0, nombre: 0 };
    if (x.categorie === 'APL') c.versements += x.montantSigne;
    else c.retraits += x.montantSigne;
    c.nombre += 1;
    parCompte.set(x.compte, c);
  }
  const comptes = [...parCompte.values()]
    .sort((a, b) => a.compte.localeCompare(b.compte))
    .map((c) => ({ ...c, versements: arrondi(c.versements), retraits: arrondi(c.retraits), net: arrondi(c.versements - c.retraits) }));
  return { vue, criteres: p, comptes, totaux };
}

// ---------------------------------------------------------------------------------------------------------------
// Reçu de caisse

const RECU_EDITE = 'RECU_EDITE';

/**
 * Reçu d'un mouvement validé : client et adresse, règlement, montant en chiffres et en lettres, valideur, pièce.
 * Le premier tirage est l'original ; les suivants sont des duplicatas. Sans `tireur`, c'est l'aperçu : il annonce
 * l'exemplaire que sera le prochain tirage. Avec, le tirage est inscrit à l'historique du mouvement.
 */
export async function recuMouvement(ex: Executant, tireur: Auteur | null, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).input('action', sql.NVarChar(64), RECU_EDITE).query(`
    SELECT ${COLONNES}, o.statut, ct.intitule,
           (SELECT TOP (1) CONCAT_WS(N', ', NULLIF(a.adresse, N''), lo.libelle, pa.libelle)
            FROM referentiel.tiers_adresse a
            LEFT JOIN referentiel.localite lo ON lo.id = a.id_localite
            LEFT JOIN referentiel.pays pa ON pa.id = a.id_pays
            WHERE a.id_tiers = t.id
            ORDER BY CASE a.type_adresse WHEN N'GEOGRAPHIQUE' THEN 0 WHEN N'POSTALE' THEN 1 ELSE 2 END, a.id) AS adresse,
           (SELECT STRING_AGG(x.valeur, N' / ') FROM (
              SELECT TOP (2) tc.valeur FROM referentiel.tiers_contact tc
              WHERE tc.id_tiers = t.id AND tc.type_contact IN (N'MOBILE', N'FIXE')
              ORDER BY tc.principal DESC, tc.rang, tc.id) x) AS telephone,
           (SELECT TOP (1) e.numero FROM compta.ecriture_entete e WHERE e.id_operation = o.id ORDER BY e.id) AS pieceComptable,
           (SELECT TOP (1) CONCAT(u.prenom, N' ', u.nom) FROM tenue.etape_validation ev
            JOIN securite.utilisateur u ON u.id = ev.valide_par
            WHERE ev.id_operation = o.id AND ev.statut = N'VALIDEE' ORDER BY ev.niveau DESC) AS validePar,
           (SELECT TOP (1) CONVERT(CHAR(19), ev.valide_le, 126) FROM tenue.etape_validation ev
            WHERE ev.id_operation = o.id AND ev.statut = N'VALIDEE' ORDER BY ev.niveau DESC) AS valideLe,
           (SELECT COUNT(*) FROM securite.evenement_audit j
            WHERE j.entite = N'tenue.operation' AND j.id_entite = o.id AND j.action = @action) AS tirages
    ${JOINTURES}
    WHERE o.id = @id AND ${DU_PERIMETRE('ty')} AND ${compteVisible('ct')}`);
  const x = r.recordset[0];
  if (!x) throw new ErreurMetier(404, 'OPERATION_INCONNUE', 'Mouvement introuvable.');
  if (x.statut !== 'VALIDEE') {
    throw new ErreurMetier(409, 'RECU_IMPOSSIBLE', 'Un reçu ne s’édite que pour un mouvement validé : le compte n’est mouvementé qu’à la dernière validation.');
  }
  const m = versLigne(x);
  const exemplaire = Number(x.tirages) + 1;
  if (tireur) {
    await auditer(ex, {
      idUtilisateur: tireur.id,
      idConnexion: tireur.idConnexion,
      action: RECU_EDITE,
      entite: 'tenue.operation',
      idEntite: id,
      detail: { numero: m.numero, exemplaire },
    });
  }
  return {
    ...m,
    intitule: x.intitule as string,
    adresse: (x.adresse as string | null) || null,
    telephone: (x.telephone as string | null) || null,
    pieceComptable: (x.pieceComptable as string | null) ?? null,
    validePar: (x.validePar as string | null)?.trim() || null,
    valideLe: (x.valideLe as string | null) ?? null,
    montantEnLettres: montantEnLettres(m.montant),
    exemplaire,
    duplicata: exemplaire > 1,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Traces et fichiers

export type NatureEdition = 'JOURNAL_MOUVEMENTS' | 'SITUATION_VERSEMENTS_RETRAITS';

/** Édition imprimée (EDITER) ou exportée en CSV (EXPORTER), tracée avec ses critères et son nombre de lignes. */
export async function tracerEdition(ex: Executant, auteur: Auteur, nature: NatureEdition, format: 'ECRAN' | 'CSV',
  criteres: object, lignes: number) {
  await auditer(ex, {
    idUtilisateur: auteur.id,
    idConnexion: auteur.idConnexion,
    action: format === 'CSV' ? 'EXPORTER' : 'EDITER',
    entite: 'tenue.operation',
    detail: { edition: nature, ...criteres, lignes },
  });
}

type Journal = Awaited<ReturnType<typeof journalMouvements>>;
type LigneJournal = Journal['lignes'][number];
const typeAffiche = (x: LigneEdition & { extourne: boolean }) =>
  x.extourne ? `Extourne de ${x.extourneDe ?? ''} (${x.typeOrigineLibelle ?? x.typeLibelle})` : x.typeLibelle;

const COLONNES_JOURNAL: Colonne<LigneJournal>[] = [
  { titre: 'Date opération', valeur: (x) => x.dateOperation },
  { titre: 'Date valeur', valeur: (x) => x.dateValeur },
  { titre: 'Numéro', valeur: (x) => x.numero },
  { titre: 'N° pièce', valeur: (x) => x.numeroPiece },
  { titre: 'Compte', valeur: (x) => x.compte },
  { titre: 'Client', valeur: (x) => x.client },
  { titre: 'Type', valeur: typeAffiche },
  { titre: 'Libellé', valeur: (x) => x.libelle },
  { titre: 'Règlement', valeur: (x) => x.modeReglementLibelle ?? x.modeReglement },
  { titre: 'Banque', valeur: (x) => x.banque },
  { titre: 'Débit', valeur: (x) => (x.sens === 'DEBIT' ? x.montant : null) },
  { titre: 'Crédit', valeur: (x) => (x.sens === 'CREDIT' ? x.montant : null) },
  { titre: 'Pièce comptable', valeur: (x) => x.pieceComptable },
  { titre: 'Journal', valeur: (x) => x.journal },
];

export const journalEnCsv = (j: Journal) => versCsv(COLONNES_JOURNAL, j.lignes);

type Situation = Awaited<ReturnType<typeof situationVersementsRetraits>>;
type LigneSituation = Extract<Situation, { vue: 'DETAIL' }>['versements'][number];
type LigneCompte = Extract<Situation, { vue: 'COMPTE' }>['comptes'][number];

const COLONNES_SITUATION: Colonne<LigneSituation>[] = [
  { titre: 'Catégorie', valeur: (x) => (x.categorie === 'APL' ? 'Versement' : 'Retrait') },
  { titre: 'Date opération', valeur: (x) => x.dateOperation },
  { titre: 'Numéro', valeur: (x) => x.numero },
  { titre: 'Compte', valeur: (x) => x.compte },
  { titre: 'Client', valeur: (x) => x.client },
  { titre: 'Type de client', valeur: (x) => x.typeClient },
  { titre: 'Type', valeur: typeAffiche },
  { titre: 'Règlement', valeur: (x) => x.modeReglementLibelle ?? x.modeReglement },
  { titre: 'N° pièce', valeur: (x) => x.numeroPiece },
  { titre: 'Montant', valeur: (x) => x.montantSigne },
];
const COLONNES_COMPTES: Colonne<LigneCompte>[] = [
  { titre: 'Compte', valeur: (x) => x.compte },
  { titre: 'Client', valeur: (x) => x.client },
  { titre: 'Type de client', valeur: (x) => x.typeClient },
  { titre: 'Mouvements', valeur: (x) => x.nombre },
  { titre: 'Versements', valeur: (x) => x.versements },
  { titre: 'Retraits', valeur: (x) => x.retraits },
  { titre: 'Net', valeur: (x) => x.net },
];

export const situationEnCsv = (s: Situation) =>
  s.vue === 'DETAIL' ? versCsv(COLONNES_SITUATION, [...s.versements, ...s.retraits]) : versCsv(COLONNES_COMPTES, s.comptes);
