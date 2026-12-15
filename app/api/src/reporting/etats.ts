import { requete, sql, type Executant } from '../db.js';
import { documentCompte, MODES_MANDAT, type DocumentCompte } from '../editions/documentsCompte.js';
import { enteteEdition } from '../editions/entete.js';
import { ErreurMetier } from '../erreurs.js';
import { lireFrais } from '../marche/operations.js';
import { jourDe } from '../noyau/calendrier.js';
import { montantEnLettres } from '../noyau/lettres.js';
import { jour } from '../portefeuille/lecture.js';
import { CLASSES_ACTIFS, classeActif, seancePhotographiee, valoriserPositions } from '../portefeuille/photographie.js';
import { listerTableaux } from '../referentiel/tableaux.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { lireResume } from '../tenue/resumeSeance.js';
import { ETATS_CLIENTS, PERIODICITES, type Etat } from './etatsClients.js';
import { ETATS_COMPTABLES } from './etatsComptables.js';
import { ETATS_LABFT } from './etatsLabFt.js';
import { ETATS_ESPACE_CLIENT } from './etatsEspaceClient.js';
import { ETATS_INTERNES } from './etatsInternes.js';
import { dateFr, nombre, type Bloc, type DocumentEtat, type LigneTableau } from './pdf.js';

/**
 * États produits par la bibliothèque (EXF-260 à EXF-263). Chaque état lit ses paramètres (noms de
 * reporting.etat_parametre), vérifie ce que le lecteur a le droit de voir et rend un document. Un état arrêté à une
 * séance clôturée ne lit que des données figées (photographie, résumé validé) : il se réédite à l'identique (CNF-004).
 */
export interface Production {
  document: DocumentEtat;
  idSeance: number | null;
  dateArrete: string | null;
  /** Critères retenus, gardés par l'édition. */
  parametres: Record<string, string | number>;
  nomFichier: string;
  /** L'état ne dépend que de données figées : sa réédition doit être identique. */
  fige: boolean;
  /** Résumé de séance archivé : la séance à rattacher. */
  resumeSeance?: number;
}

export type Parametres = Record<string, string | undefined>;

const requis = (p: Parametres, nom: string, libelle: string) => {
  const v = p[nom]?.trim();
  if (!v) throw new ErreurMetier(400, 'PARAMETRE_REQUIS', `Renseignez « ${libelle} ».`);
  return v;
};

const dateRequise = (p: Parametres, nom: string, libelle: string) => {
  const v = requis(p, nom, libelle);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ErreurMetier(400, 'PARAMETRE_INVALIDE', `« ${libelle} » n’est pas une date.`);
  return v;
};

async function seanceDu(ex: Executant, date: string) {
  const r = await requete(ex).input('d', sql.Date, date).query(`
    SELECT CAST(id AS INT) AS id, statut FROM tenue.seance WHERE date_seance = @d`);
  const s = r.recordset[0] as { id: number; statut: 'OUVERTE' | 'CLOTUREE' } | undefined;
  if (!s) throw new ErreurMetier(404, 'SEANCE_INCONNUE', `Aucune séance le ${dateFr(date)}.`);
  return s;
}

/** Période d'un relevé : début et fin, dans l'ordre. */
function periodeDe(p: Parametres) {
  const debut = dateRequise(p, 'DateDebut', 'Date début');
  const fin = dateRequise(p, 'DateFin', 'Date fin');
  if (debut > fin) throw new ErreurMetier(400, 'PARAMETRE_INVALIDE', 'La date de début suit la date de fin.');
  return { debut, fin };
}

/**
 * Les mouvements d'une période ne changent plus quand aucune séance n'y est ouverte et qu'une séance à sa date de fin
 * ou après est close : un mouvement n'entre que dans la séance ouverte, toujours la plus récente.
 */
async function periodeClose(ex: Executant, fin: string) {
  const r = await requete(ex).input('fin', sql.Date, fin).query(`
    SELECT CAST(CASE WHEN NOT EXISTS (SELECT 1 FROM tenue.seance WHERE statut = N'OUVERTE' AND date_seance <= @fin)
                      AND EXISTS (SELECT 1 FROM tenue.seance WHERE statut = N'CLOTUREE' AND date_seance >= @fin)
                THEN 1 ELSE 0 END AS BIT) AS estClose,
           (SELECT CAST(id AS INT) FROM tenue.seance
            WHERE date_seance = (SELECT MAX(date_seance) FROM tenue.seance WHERE date_seance <= @fin)) AS idSeance`);
  const x = r.recordset[0] as { estClose: boolean; idSeance: number | null };
  return { close: Boolean(x.estClose), idSeance: x.idSeance };
}

// ---------------------------------------------------------------------------------------------------------------
// Compte et portefeuille

interface Compte {
  id: number; numero: string; intitule: string | null; modeGestion: string | null; categorie: string;
  client: string | null; numeroClient: string | null;
}

async function lireCompte(ex: Executant, l: Lecteur, p: Parametres): Promise<Compte> {
  const numero = requis(p, 'NumeroCompte', 'N° Compte');
  const c = await avecLecteur(requete(ex), l).input('n', sql.NVarChar(50), numero).query(`
    SELECT CAST(ct.id AS INT) AS id, ct.numero, ct.intitule, ct.mode_gestion AS modeGestion, cc.libelle AS categorie,
           t.nom_ou_raison_sociale AS client, c.numero_client AS numeroClient, IIF(${compteVisible('ct')}, 1, 0) AS visible
    FROM tenue.compte_titre ct
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE ct.numero = @n`);
  const compte = c.recordset[0] as (Compte & { visible: number }) | undefined;
  if (!compte || !compte.visible) throw new ErreurMetier(404, 'COMPTE_INCONNU', `Compte ${numero} introuvable.`);
  return compte;
}

const titulaire = (c: Compte) => c.client ?? c.intitule ?? '';

const champsCompte = (c: Compte, ...autres: [string, string][]): Bloc => ({
  type: 'champs',
  champs: [
    ['Compte', c.numero], ['Titulaire', titulaire(c)], ['Client', c.numeroClient ?? ''], ['Catégorie', c.categorie],
    ['Gestion', c.modeGestion && MODES_MANDAT.includes(c.modeGestion) ? 'Sous mandat' : 'Libre'], ...autres,
  ],
});

const GROUPES = CLASSES_ACTIFS;
const groupeDe = classeActif;

interface LignePortefeuille {
  idTitre: number; code: string; libelle: string; isin: string | null; typeTitre: string;
  quantite: number; disponible: number; nantie: number; cmp: number | null; cours: number; interets: number; valorisation: number;
}

/**
 * Titres et espèces d'un compte à une séance : photographie d'une séance close (refus si elle n'en a pas), positions
 * du moment pour la séance ouverte.
 */
async function lirePortefeuille(ex: Executant, compte: Compte, date: string) {
  const s = await seanceDu(ex, date);
  let positions: { idTitre: number; quantite: number; disponible: number; nantie: number; cmp: number | null; cours: number; interets: number; valorisation: number }[];
  let especes: { numero: string; devise: string; solde: number; disponible: number }[];
  const fige = s.statut === 'CLOTUREE';
  if (fige) {
    if (!(await seancePhotographiee(ex, s.id))) {
      throw new ErreurMetier(409, 'PHOTOGRAPHIE_ABSENTE',
        `La séance du ${dateFr(date)} a été clôturée avant la photographie des positions : l’état ne peut pas être arrêté à cette date (Q-75).`);
    }
    const r = await requete(ex).input('s', sql.BigInt, s.id).input('ct', sql.BigInt, compte.id).query(`
      SELECT CAST(id_titre AS INT) AS idTitre, quantite, quantite_disponible AS disponible, quantite_nantie AS nantie, cmp, cours,
             interets_courus AS interets, valorisation
      FROM tenue.snapshot_position WHERE id_seance = @s AND id_compte_titre = @ct`);
    positions = r.recordset.map((x) => ({
      idTitre: x.idTitre, quantite: Number(x.quantite), disponible: Number(x.disponible ?? 0), nantie: Number(x.nantie ?? 0),
      cmp: x.cmp == null ? null : Number(x.cmp), cours: Number(x.cours ?? 0), interets: Number(x.interets ?? 0), valorisation: Number(x.valorisation ?? 0),
    }));
    const e = await requete(ex).input('s', sql.BigInt, s.id).input('ct', sql.BigInt, compte.id).query(`
      SELECT ce.numero, ce.code_devise AS devise, ISNULL(sn.solde, 0) AS solde, ISNULL(sn.montant_disponible, 0) AS disponible
      FROM tenue.compte_especes ce
      LEFT JOIN tenue.snapshot_especes sn ON sn.id_compte_especes = ce.id AND sn.id_seance = @s
      WHERE ce.id_compte_titre = @ct ORDER BY ce.code_devise`);
    especes = e.recordset.map((x) => ({ numero: x.numero, devise: x.devise, solde: Number(x.solde), disponible: Number(x.disponible) }));
  } else {
    positions = await valoriserPositions(ex, date, compte.id);
    const e = await requete(ex).input('ct', sql.BigInt, compte.id).query(`
      SELECT ce.numero, ce.code_devise AS devise, ISNULL(se.solde, 0) AS solde, ISNULL(se.montant_disponible, 0) AS disponible
      FROM tenue.compte_especes ce LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
      WHERE ce.id_compte_titre = @ct ORDER BY ce.code_devise`);
    especes = e.recordset.map((x) => ({ numero: x.numero, devise: x.devise, solde: Number(x.solde), disponible: Number(x.disponible) }));
  }

  const titres = new Map<number, { code: string; libelle: string; isin: string | null; typeTitre: string }>();
  if (positions.length) {
    const t = await requete(ex).input('ids', sql.NVarChar(sql.MAX), positions.map((x) => x.idTitre).join(',')).query(`
      SELECT CAST(id AS INT) AS id, code, libelle, code_isin AS isin, type_titre AS typeTitre FROM referentiel.titre
      WHERE id IN (SELECT CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ','))`);
    for (const x of t.recordset) titres.set(x.id, x);
  }
  const lignes: LignePortefeuille[] = positions
    .map((x) => ({ ...x, ...titres.get(x.idTitre)! }))
    .sort((a, b) => a.typeTitre.localeCompare(b.typeTitre) || a.code.localeCompare(b.code));
  return {
    seance: s, fige, lignes, especes,
    totalTitres: lignes.reduce((t, x) => t + x.valorisation, 0),
    totalEspeces: especes.reduce((t, x) => t + x.solde, 0),
  };
}
type Portefeuille = Awaited<ReturnType<typeof lirePortefeuille>>;

const pourcent = (v: number, total: number) => `${nombre(total ? (v / total) * 100 : 0, 2)} %`;
const vide = (n: number) => Array<string>(n).fill('');

/** Tableau des titres par famille, avec total de chaque famille. */
function blocTitres(pf: Portefeuille, avecCmp: boolean): Bloc {
  const colonnes = [
    { titre: 'Code', largeur: 9 },
    { titre: 'Libellé', largeur: 24 },
    { titre: 'Quantité', largeur: 9, align: 'droite' as const },
    { titre: 'Nantie', largeur: 7, align: 'droite' as const },
    ...(avecCmp ? [{ titre: 'CMP', largeur: 9, align: 'droite' as const }] : []),
    { titre: 'Cours', largeur: 9, align: 'droite' as const },
    { titre: 'Coupon couru', largeur: 9, align: 'droite' as const },
    { titre: 'Valorisation', largeur: 12, align: 'droite' as const },
    ...(avecCmp ? [{ titre: 'Plus ou moins-value', largeur: 11, align: 'droite' as const }] : []),
    { titre: 'Poids', largeur: 6, align: 'droite' as const },
  ];
  const total = pf.totalTitres;
  const ligne = (x: LignePortefeuille): LigneTableau => ({
    cellules: [
      x.code, x.libelle, nombre(x.quantite), x.nantie ? nombre(x.nantie) : '',
      ...(avecCmp ? [nombre(x.cmp, 2)] : []),
      nombre(x.cours, 2), x.interets ? nombre(x.interets) : '', nombre(x.valorisation),
      ...(avecCmp ? [x.cmp == null ? '' : nombre(x.valorisation - x.interets - x.quantite * x.cmp)] : []),
      pourcent(x.valorisation, total),
    ],
  });
  const lignes: LigneTableau[] = [];
  for (const [code, libelle] of GROUPES) {
    const membres = pf.lignes.filter((x) => groupeDe(x.typeTitre) === code);
    if (!membres.length) continue;
    const v = membres.reduce((t, x) => t + x.valorisation, 0);
    lignes.push({ style: 'rubrique', cellules: [libelle, ...vide(colonnes.length - 1)] });
    lignes.push(...membres.map(ligne));
    const cellules = vide(colonnes.length);
    cellules[1] = `Total ${libelle.toLowerCase()}`;
    cellules[colonnes.findIndex((x) => x.titre === 'Valorisation')] = nombre(v);
    cellules[colonnes.length - 1] = pourcent(v, total);
    lignes.push({ style: 'total', cellules });
  }
  return { type: 'tableau', colonnes, lignes, vide: 'Aucun titre en portefeuille à cette date.' };
}

const blocEspeces = (pf: Portefeuille): Bloc => ({
  type: 'tableau',
  colonnes: [
    { titre: 'Compte espèces', largeur: 30 }, { titre: 'Devise', largeur: 10 },
    { titre: 'Solde', largeur: 20, align: 'droite' }, { titre: 'Disponible', largeur: 20, align: 'droite' },
  ],
  lignes: pf.especes.map((x) => ({ cellules: [x.numero, x.devise, nombre(x.solde), nombre(x.disponible)] })),
  vide: 'Aucun compte espèces.',
});

const blocAvoir = (pf: Portefeuille): Bloc => ({
  type: 'champs',
  champs: [
    ['Valorisation des titres', nombre(pf.totalTitres)], ['Solde espèces', nombre(pf.totalEspeces)],
    ['Avoir total', nombre(pf.totalTitres + pf.totalEspeces)],
  ],
});

const COURS = 'Cours : dernier cours validé ; à défaut, prix de souscription ou nominal restant.';

// ---------------------------------------------------------------------------------------------------------------
// Situation de portefeuille (EXF-262) : titres et espèces d'un compte à une séance.

function situation(avecCmp: boolean): Etat {
  return {
    async produire(ex, l, p) {
      const compte = await lireCompte(ex, l, p);
      const date = dateRequise(p, 'Date', 'Date Séance');
      const pf = await lirePortefeuille(ex, compte, date);
      const blocs: Bloc[] = [
        champsCompte(compte, ['Séance', dateFr(date)]),
        { type: 'texte', texte: 'Titres', gras: true, taille: 10 },
        blocTitres(pf, avecCmp),
        { type: 'texte', texte: 'Espèces', gras: true, taille: 10 },
        blocEspeces(pf),
        blocAvoir(pf),
        {
          type: 'texte', discret: true, taille: 7.5,
          texte: pf.fige
            ? `Positions et soldes photographiés à la clôture de la séance. ${COURS}`
            : `Séance ouverte : situation provisoire, lue sur les positions du moment. ${COURS}`,
        },
      ];
      const titre = avecCmp ? 'Situation de portefeuille' : 'Situation de portefeuille sans CMP';
      return {
        document: { titre, sousTitre: `${compte.numero} - ${titulaire(compte)}`, arrete: date, paysage: true, blocs },
        idSeance: pf.seance.id,
        dateArrete: date,
        parametres: { NumeroCompte: compte.numero, Date: date },
        nomFichier: `${avecCmp ? 'situation-portefeuille' : 'situation-portefeuille-sans-cmp'}-${compte.numero}-${date}.pdf`,
        fige: pf.fige,
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Relevé de portefeuille (EXF-262, FON-14) : composition à une date, répartition par classe d'actifs, transactions
// sur titres de la période.

function releve(avecCmp: boolean): Etat {
  return {
    async produire(ex, l, p) {
      const compte = await lireCompte(ex, l, p);
      const date = dateRequise(p, 'Date', 'Date Séance');
      const { debut, fin } = periodeDe(p);
      const pf = await lirePortefeuille(ex, compte, date);
      const periode = await periodeClose(ex, fin);

      const repartition: LigneTableau[] = GROUPES
        .map(([code, libelle]) => [libelle, pf.lignes.filter((x) => groupeDe(x.typeTitre) === code).reduce((t, x) => t + x.valorisation, 0)] as const)
        .filter(([, v]) => v !== 0)
        .map(([libelle, v]) => ({ cellules: [libelle, nombre(v), pourcent(v, pf.totalTitres + pf.totalEspeces)] }));
      repartition.push({ cellules: ['Espèces', nombre(pf.totalEspeces), pourcent(pf.totalEspeces, pf.totalTitres + pf.totalEspeces)] });
      repartition.push({ style: 'total', cellules: ['Avoir total', nombre(pf.totalTitres + pf.totalEspeces), '100,00 %'] });

      const t = await requete(ex).input('ct', sql.BigInt, compte.id).input('debut', sql.Date, debut).input('fin', sql.Date, fin).query(`
        SELECT ${jour('s.date_seance', 'dateSeance')}, o.numero, tyo.libelle AS nature, ti.code, ti.libelle AS titre, m.sens,
               m.quantite, m.prix_unitaire AS prix
        FROM tenue.mouvement_titre m
        JOIN tenue.seance s ON s.id = m.id_seance
        JOIN tenue.operation o ON o.id = m.id_operation
        JOIN referentiel.type_operation tyo ON tyo.id = o.id_type_operation
        JOIN referentiel.titre ti ON ti.id = m.id_titre
        WHERE m.id_compte_titre = @ct AND s.date_seance BETWEEN @debut AND @fin
        ORDER BY s.date_seance, m.id`);
      const transactions: LigneTableau[] = t.recordset.map((x) => {
        const prixUnitaire = x.prix == null ? null : Number(x.prix);
        return {
          cellules: [
            dateFr(x.dateSeance), x.numero, x.nature, x.code, x.titre, x.sens === 'CREDIT' ? 'Entrée' : 'Sortie',
            nombre(Number(x.quantite)), prixUnitaire == null ? '' : nombre(prixUnitaire, 2),
            prixUnitaire == null ? '' : nombre(Number(x.quantite) * prixUnitaire),
          ],
        };
      });

      const fige = pf.fige && periode.close;
      const blocs: Bloc[] = [
        champsCompte(compte, ['Arrêté au', dateFr(date)], ['Période', `du ${dateFr(debut)} au ${dateFr(fin)}`]),
        { type: 'texte', texte: 'Répartition par classe d’actifs', gras: true, taille: 10 },
        {
          type: 'tableau',
          colonnes: [{ titre: 'Classe', largeur: 40 }, { titre: 'Valorisation', largeur: 25, align: 'droite' }, { titre: 'Poids', largeur: 15, align: 'droite' }],
          lignes: repartition,
        },
        { type: 'texte', texte: `Composition du portefeuille au ${dateFr(date)}`, gras: true, taille: 10 },
        blocTitres(pf, avecCmp),
        { type: 'texte', texte: 'Espèces', gras: true, taille: 10 },
        blocEspeces(pf),
        blocAvoir(pf),
        { type: 'texte', texte: `Transactions sur titres du ${dateFr(debut)} au ${dateFr(fin)}`, gras: true, taille: 10 },
        {
          type: 'tableau',
          colonnes: [
            { titre: 'Séance', largeur: 8 }, { titre: 'Opération', largeur: 13 }, { titre: 'Nature', largeur: 18 },
            { titre: 'Code', largeur: 8 }, { titre: 'Titre', largeur: 20 }, { titre: 'Sens', largeur: 6 },
            { titre: 'Quantité', largeur: 9, align: 'droite' }, { titre: 'Prix', largeur: 9, align: 'droite' },
            { titre: 'Montant brut', largeur: 11, align: 'droite' },
          ],
          lignes: transactions,
          vide: 'Aucune transaction sur titres pendant la période.',
        },
        {
          type: 'texte', discret: true, taille: 7.5,
          texte: [
            pf.fige ? 'Positions et soldes photographiés à la clôture de la séance.' : 'Séance ouverte : composition provisoire, lue sur les positions du moment.',
            periode.close ? '' : 'Période non close : la liste des transactions peut encore s’allonger.',
            COURS,
          ].filter(Boolean).join(' '),
        },
      ];
      const titre = avecCmp ? 'Relevé de portefeuille' : 'Relevé de portefeuille sans CMP';
      return {
        document: { titre, sousTitre: `${compte.numero} - ${titulaire(compte)}`, arrete: date, paysage: true, blocs },
        idSeance: pf.seance.id,
        dateArrete: date,
        parametres: { NumeroCompte: compte.numero, Date: date, DateDebut: debut, DateFin: fin },
        nomFichier: `${avecCmp ? 'releve-portefeuille' : 'releve-portefeuille-sans-cmp'}-${compte.numero}-${debut}-${fin}.pdf`,
        fige,
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Relevé de compte espèces (EXF-262) : opérations de la période ; la version « avec solde » ajoute le solde d'ouverture,
// le solde après chaque opération et le solde de clôture. Le solde à une date se déduit du solde courant moins les
// mouvements postérieurs : les mouvements sont en ajout seul et le solde en est la somme.

function releveEspeces(avecSolde: boolean): Etat {
  return {
    async produire(ex, l, p) {
      const compte = await lireCompte(ex, l, p);
      const { debut, fin } = periodeDe(p);
      const periode = await periodeClose(ex, fin);
      const r = await requete(ex).input('ct', sql.BigInt, compte.id).input('debut', sql.Date, debut).input('fin', sql.Date, fin).query(`
        SELECT CAST(ce.id AS INT) AS id, ce.numero, ce.code_devise AS devise,
               ISNULL(se.solde, 0) - ISNULL(SUM(CASE WHEN s.date_seance >= @debut THEN x.signe END), 0) AS ouverture,
               ISNULL(se.solde, 0) - ISNULL(SUM(CASE WHEN s.date_seance > @fin THEN x.signe END), 0) AS cloture
        FROM tenue.compte_especes ce
        LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
        LEFT JOIN tenue.mouvement_especes me ON me.id_compte_especes = ce.id
        LEFT JOIN tenue.seance s ON s.id = me.id_seance
        CROSS APPLY (SELECT CASE me.sens WHEN N'CREDIT' THEN me.montant ELSE -me.montant END AS signe) x
        WHERE ce.id_compte_titre = @ct
        GROUP BY ce.id, ce.numero, ce.code_devise, se.solde
        ORDER BY ce.code_devise, ce.numero;
        SELECT CAST(me.id_compte_especes AS INT) AS idCompte, ${jour('s.date_seance', 'dateSeance')}, o.numero,
               COALESCE(o.libelle, tyo.libelle) AS libelle, ${jour('MIN(me.date_valeur)', 'dateValeur')},
               SUM(CASE me.sens WHEN N'DEBIT' THEN me.montant ELSE 0 END) AS debit,
               SUM(CASE me.sens WHEN N'CREDIT' THEN me.montant ELSE 0 END) AS credit
        FROM tenue.mouvement_especes me
        JOIN tenue.compte_especes ce ON ce.id = me.id_compte_especes
        JOIN tenue.seance s ON s.id = me.id_seance
        JOIN tenue.operation o ON o.id = me.id_operation
        JOIN referentiel.type_operation tyo ON tyo.id = o.id_type_operation
        WHERE ce.id_compte_titre = @ct AND s.date_seance BETWEEN @debut AND @fin
        GROUP BY me.id_compte_especes, s.date_seance, o.id, o.numero, o.libelle, tyo.libelle
        ORDER BY s.date_seance, o.id;`);
      const [comptes, mouvements] = r.recordsets as unknown as Record<string, unknown>[][];

      const blocs: Bloc[] = [champsCompte(compte, ['Période', `du ${dateFr(debut)} au ${dateFr(fin)}`])];
      if (!comptes!.length) blocs.push({ type: 'texte', texte: 'Ce compte n’a pas de compte espèces.' });
      for (const ce of comptes!) {
        const ouverture = Number(ce.ouverture);
        const cloture = Number(ce.cloture);
        const lignes = mouvements!.filter((m) => m.idCompte === ce.id);
        const colonnes = [
          { titre: 'Séance', largeur: 9 }, { titre: 'Opération', largeur: 14 }, { titre: 'Libellé', largeur: avecSolde ? 33 : 43 },
          { titre: 'Valeur', largeur: 9 }, { titre: 'Débit', largeur: 12, align: 'droite' as const },
          { titre: 'Crédit', largeur: 12, align: 'droite' as const },
          ...(avecSolde ? [{ titre: 'Solde', largeur: 13, align: 'droite' as const }] : []),
        ];
        let solde = ouverture;
        const tableau: LigneTableau[] = [];
        if (avecSolde) tableau.push({ style: 'rubrique', cellules: ['', '', `Solde au ${dateFr(debut)}`, '', '', '', nombre(ouverture)] });
        for (const m of lignes) {
          const debit = Number(m.debit);
          const credit = Number(m.credit);
          solde += credit - debit;
          tableau.push({
            cellules: [
              dateFr(m.dateSeance as string), m.numero as string, m.libelle as string, dateFr(m.dateValeur as string),
              debit ? nombre(debit) : '', credit ? nombre(credit) : '', ...(avecSolde ? [nombre(solde)] : []),
            ],
          });
        }
        const debits = lignes.reduce((t, m) => t + Number(m.debit), 0);
        const credits = lignes.reduce((t, m) => t + Number(m.credit), 0);
        tableau.push({
          style: 'total',
          cellules: ['', '', avecSolde ? `Solde au ${dateFr(fin)}` : 'Total des mouvements', '', nombre(debits), nombre(credits),
            ...(avecSolde ? [nombre(cloture)] : [])],
        });
        blocs.push(
          { type: 'texte', texte: `Compte espèces ${ce.numero as string} (${ce.devise as string})`, gras: true, taille: 10 },
          { type: 'tableau', colonnes, lignes: tableau, vide: 'Aucune opération pendant la période.' },
        );
        if (!avecSolde) {
          blocs.push({ type: 'champs', champs: [['Solde d’ouverture', nombre(ouverture)], ['Solde de clôture', nombre(cloture)]] });
        }
      }
      blocs.push({
        type: 'texte', discret: true, taille: 7.5,
        texte: periode.close
          ? 'Opérations validées, par séance ; une opération annulée apparaît avec son extourne.'
          : 'Période non close : relevé provisoire, des opérations de la séance ouverte peuvent encore s’y ajouter.',
      });
      const titre = avecSolde ? 'Relevé de compte espèces avec solde' : 'Relevé de compte espèces';
      return {
        document: { titre, sousTitre: `${compte.numero} - ${titulaire(compte)}`, arrete: fin, blocs },
        idSeance: periode.idSeance,
        dateArrete: fin,
        parametres: { NumeroCompte: compte.numero, DateDebut: debut, DateFin: fin },
        nomFichier: `${avecSolde ? 'releve-especes-solde' : 'releve-especes'}-${compte.numero}-${debut}-${fin}.pdf`,
        fige: periode.close,
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Facture de droits de garde (EXF-190, EXF-371) : une facture émise (numérotée à la validation de sa campagne) ne
// change plus ; le fichier ne dit pas si elle est réglée, ce qui change ensuite. Garde, conservation et gestion sous
// mandat sont des rubriques d'une même facture (Q-76).

const factureDroitsGarde: Etat = {
  async produire(ex, l, p) {
    const numero = requis(p, 'Numero', 'N° Facture');
    const r = await avecLecteur(requete(ex), l).input('n', sql.NVarChar(64), numero).query(`
      SELECT CAST(f.id AS INT) AS id, f.numero, f.type_piece AS typePiece, f.statut, ${jour('f.date_facture', 'dateFacture')},
             ${jour('f.periode_debut', 'debut')}, ${jour('f.periode_fin', 'fin')}, f.montant_ht AS ht, f.montant_tva AS tva,
             f.montant_ttc AS ttc, c.numero AS campagne, ct.numero AS compte, CAST(t.id AS INT) AS idTiers,
             IIF(${compteVisible('ct')}, 1, 0) AS visible, f.motif, fo.numero AS origine, ${jour('fo.date_facture', 'dateOrigine')},
             IIF(f.id_operation_reglement IS NULL, 0, 1) AS rembourse,
             IIF(EXISTS (SELECT 1 FROM compta.facture av WHERE av.id_facture_origine = f.id AND av.statut = N'REGLEE'), 1, 0) AS creditee,
             (SELECT CAST(id AS INT) FROM tenue.seance WHERE date_seance = f.date_facture) AS idSeance
      FROM compta.facture f
      JOIN tenue.compte_titre ct ON ct.id = f.id_compte_titre
      LEFT JOIN compta.facture fo ON fo.id = f.id_facture_origine
      LEFT JOIN compta.campagne_facturation c ON c.id = f.id_campagne_facturation
      LEFT JOIN referentiel.client cl ON cl.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = cl.id_tiers
      WHERE f.numero = @n`);
    const f = r.recordset[0];
    if (!f || !f.visible) throw new ErreurMetier(404, 'FACTURE_INCONNUE', `Facture ${numero} introuvable.`);
    const avoir = f.typePiece === 'AVOIR';
    const emise = ['VALIDEE', 'REGLEE'].includes(f.statut) || (f.statut === 'ANNULEE' && f.creditee === 1);
    if (avoir ? f.statut !== 'REGLEE' : !emise) {
      throw new ErreurMetier(409, 'FACTURE_NON_EMISE', `La pièce ${numero} n’est pas ${avoir ? 'un avoir validé' : 'une facture émise'} : elle ne s’édite pas.`);
    }
    const compte = await lireCompte(ex, l, { NumeroCompte: f.compte });
    const d = await requete(ex).input('f', sql.BigInt, f.id).input('tiers', sql.BigInt, f.idTiers ?? 0).query(`
      SELECT tc.libelle, l.base, l.taux, l.duree_jours AS duree, l.montant_ht AS ht, l.taux_tva AS tauxTva, l.montant_tva AS tva
      FROM compta.facture_ligne l JOIN referentiel.type_commission tc ON tc.id = l.id_type_commission
      WHERE l.id_facture = @f ORDER BY tc.code;
      SELECT TOP (1) a.adresse, a.code_postal AS codePostal, lo.libelle AS localite, pa.libelle AS pays
      FROM referentiel.tiers_adresse a
      LEFT JOIN referentiel.localite lo ON lo.id = a.id_localite
      LEFT JOIN referentiel.pays pa ON pa.id = a.id_pays
      WHERE a.id_tiers = @tiers
      ORDER BY CASE a.type_adresse WHEN N'POSTALE' THEN 0 WHEN N'GEOGRAPHIQUE' THEN 1 ELSE 2 END, a.id;`);
    const [lignes, adresses] = d.recordsets as unknown as Record<string, unknown>[][];
    const a = adresses![0];
    const adresse = a ? [a.adresse, [a.codePostal, a.localite].filter(Boolean).join(' '), a.pays].filter(Boolean).join(', ') : '';
    const ht = Number(f.ht);
    const tva = Number(f.tva);
    const ttc = Number(f.ttc);
    if (avoir) {
      const blocsAvoir: Bloc[] = [
        {
          type: 'champs',
          champs: ([
            ['Avoir', f.numero], ['Date', dateFr(f.dateFacture)], ['Facture corrigée', `${f.origine} du ${dateFr(f.dateOrigine)}`],
            ['Période', `du ${dateFr(f.debut)} au ${dateFr(f.fin)}`], ['Compte', compte.numero], ['Client', compte.numeroClient ?? ''],
            ['Titulaire', titulaire(compte)], ['Adresse', adresse],
          ] as [string, string][]).filter(([, v]) => v),
        },
        { type: 'texte', texte: `Motif : ${f.motif}` },
        {
          type: 'tableau',
          colonnes: [
            { titre: 'Rubrique', largeur: 46 }, { titre: 'Montant HT', largeur: 18, align: 'droite' },
            { titre: 'TVA', largeur: 12, align: 'droite' }, { titre: 'Montant TVA', largeur: 18, align: 'droite' },
          ],
          lignes: [
            ...lignes!.map((x) => ({
              cellules: [
                x.libelle as string, nombre(Number(x.ht)), x.tauxTva == null ? '' : `${nombre(Number(x.tauxTva), 2)} %`, nombre(Number(x.tva)),
              ],
            })),
            { style: 'total' as const, cellules: ['Total', nombre(ht), '', nombre(tva)] },
          ],
        },
        { type: 'champs', champs: [['Total hors taxes', nombre(ht)], ['TVA', nombre(tva)], ['Montant à votre crédit', `${nombre(ttc)} XAF`]] },
        { type: 'texte', texte: `Arrêté le présent avoir à la somme de ${montantEnLettres(ttc)}.` },
        {
          type: 'texte', discret: true, taille: 7.5,
          texte: f.rembourse
            ? `La facture ${f.origine} étant réglée, ce montant est remboursé sur le compte espèces du titulaire.`
            : `Ce montant est déduit de la facture ${f.origine}, qui n’était pas encore réglée.`,
        },
      ];
      return {
        document: { titre: 'Avoir sur facture', sousTitre: `${f.numero} - ${titulaire(compte)}`, arrete: f.dateFacture, blocs: blocsAvoir },
        idSeance: f.idSeance,
        dateArrete: f.dateFacture,
        parametres: { Numero: f.numero, NumeroCompte: compte.numero },
        nomFichier: `avoir-${f.numero}.pdf`,
        fige: true,
      };
    }
    const blocs: Bloc[] = [
      {
        type: 'champs',
        champs: ([
          ['Facture', f.numero], ['Date', dateFr(f.dateFacture)], ['Période', `du ${dateFr(f.debut)} au ${dateFr(f.fin)}`],
          ['Campagne', f.campagne ?? ''], ['Compte', compte.numero], ['Client', compte.numeroClient ?? ''],
          ['Titulaire', titulaire(compte)], ['Adresse', adresse],
        ] as [string, string][]).filter(([, v]) => v),
      },
      {
        type: 'tableau',
        colonnes: [
          { titre: 'Rubrique', largeur: 30 }, { titre: 'Assiette moyenne', largeur: 15, align: 'droite' },
          { titre: 'Taux annuel', largeur: 9, align: 'droite' }, { titre: 'Jours', largeur: 6, align: 'droite' },
          { titre: 'Montant HT', largeur: 12, align: 'droite' }, { titre: 'TVA', largeur: 7, align: 'droite' },
          { titre: 'Montant TVA', largeur: 11, align: 'droite' },
        ],
        lignes: [
          ...lignes!.map((x) => ({
            cellules: [
              x.libelle as string, x.base == null ? '' : nombre(Number(x.base)), x.taux == null ? '' : `${nombre(Number(x.taux), 4)} %`,
              x.duree == null ? '' : nombre(Number(x.duree)), nombre(Number(x.ht)),
              x.tauxTva == null ? '' : `${nombre(Number(x.tauxTva), 2)} %`, nombre(Number(x.tva)),
            ],
          })),
          { style: 'total' as const, cellules: ['Total', '', '', '', nombre(ht), '', nombre(tva)] },
        ],
      },
      { type: 'champs', champs: [['Total hors taxes', nombre(ht)], ['TVA', nombre(tva)], ['Net à payer', `${nombre(ttc)} XAF`]] },
      { type: 'texte', texte: `Arrêtée la présente facture à la somme de ${montantEnLettres(ttc)}.` },
      {
        type: 'texte', discret: true, taille: 7.5,
        texte: 'Droits calculés chaque jour de séance sur la valeur des titres conservés, au taux annuel du barème, sur 365 jours. '
          + 'Règlement par prélèvement sur le compte espèces du titulaire.',
      },
    ];
    return {
      document: { titre: 'Facture de droits de garde', sousTitre: `${f.numero} - ${titulaire(compte)}`, arrete: f.dateFacture, blocs },
      idSeance: f.idSeance,
      dateArrete: f.dateFacture,
      parametres: { Numero: f.numero, NumeroCompte: compte.numero },
      nomFichier: `facture-${f.numero}.pdf`,
      fige: true,
    };
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Résumé de séance (EXF-102) : seul un résumé validé s'archive ; ses lignes sont figées (RGM-013).

const resumeSeance: Etat = {
  async produire(ex, _l, p) {
    const date = dateRequise(p, 'Date', 'Date Séance');
    const s = await seanceDu(ex, date);
    const r = await lireResume(ex, s.id);
    if (r.statut !== 'VALIDE') {
      throw new ErreurMetier(409, 'RESUME_NON_VALIDE', `Le résumé de la séance du ${dateFr(date)} n’est pas validé : il ne s’archive pas encore.`);
    }
    const lignes: LigneTableau[] = [];
    for (const rub of r.rubriques) {
      lignes.push({ style: 'rubrique', cellules: [rub.libelle, '', '', ''] });
      for (const x of rub.lignes) {
        lignes.push({ cellules: [x.libelle, nombre(x.nombre), x.montant == null ? '' : nombre(x.montant), nombre(x.nombreClients)] });
      }
    }
    return {
      document: {
        titre: 'Résumé de séance',
        sousTitre: `Séance du ${dateFr(date)}${r.repris ? ' - résumé repris d’Atlantis' : ''}`,
        arrete: date,
        blocs: [
          {
            type: 'champs',
            champs: [
              ['Séance', dateFr(date)], ['Statut', 'Validé'],
              ['Généré par', r.generePar ?? ''], ['Validé par', r.validePar ?? ''],
            ],
          },
          {
            type: 'tableau',
            colonnes: [
              { titre: 'Ligne', largeur: 52 }, { titre: 'Nombre', largeur: 12, align: 'droite' },
              { titre: 'Montant', largeur: 18, align: 'droite' }, { titre: 'Clients', largeur: 10, align: 'droite' },
            ],
            lignes,
          },
        ],
      },
      idSeance: s.id,
      dateArrete: date,
      parametres: { Date: date },
      nomFichier: `resume-seance-${date}.pdf`,
      fige: true,
      resumeSeance: s.id,
    };
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Avis aux porteurs (EXF-181) : un événement validé, un porteur. L'événement validé ne change plus : l'avis est figé.

type TypeAvis = 'DIVIDENDE' | 'REMBOURSEMENT_ECHEANCE' | 'REMBOURSEMENT_BON' | 'ATTRIBUTION_GRATUITE' | 'FRACTIONNEMENT';

const DESIGNATIONS: Record<TypeAvis, string> = {
  DIVIDENDE: 'un paiement de dividende', REMBOURSEMENT_ECHEANCE: 'une échéance obligataire', REMBOURSEMENT_BON: 'un remboursement de bon',
  ATTRIBUTION_GRATUITE: 'une attribution gratuite', FRACTIONNEMENT: 'un fractionnement',
};

const qte = (v: unknown) => nombre(Number(v ?? 0), Number(v ?? 0) % 1 ? 4 : 0);
const fcfa = (v: unknown) => `${nombre(Number(v ?? 0))} XAF`;

function avisEvenement(types: TypeAvis[], titre: string, prefixe: string): Etat {
  return {
    async produire(ex, l, p) {
      const numero = requis(p, 'Evenement', 'N° Événement');
      const r = await requete(ex).input('n', sql.NVarChar(64), numero).query(`
        SELECT CAST(e.id AS INT) AS id, e.numero, e.type_evenement AS type, e.statut, e.libelle, e.exercice,
               ${jour('e.date_detachement', 'detachement')}, ${jour('e.date_paiement', 'paiement')}, ${jour('e.date_valeur', 'valeur')},
               ${jour('e.date_operation', 'operation')}, CAST(e.id_seance AS INT) AS idSeance,
               e.dividende_unitaire AS dividende, e.coupon_unitaire AS coupon, e.valeur_nominale AS nominal,
               e.quantite_base AS base, e.quantite_attribuee AS attribuee, e.coefficient, e.prix_attribution AS prixRompu,
               ti.code AS titre, ti.libelle AS titreLibelle, ti.code_isin AS isin, ec.numero AS echeance, ${jour('ec.date_echeance', 'dateEcheance')}
        FROM tenue.evenement_valeur e
        JOIN referentiel.titre ti ON ti.id = e.id_titre
        LEFT JOIN referentiel.titre_echeancier ec ON ec.id = e.id_echeance
        WHERE e.numero = @n`);
      const e = r.recordset[0];
      if (!e) throw new ErreurMetier(404, 'EVENEMENT_INCONNU', `Événement ${numero} introuvable.`);
      if (!types.includes(e.type)) {
        throw new ErreurMetier(409, 'EVENEMENT_AUTRE_TYPE', `L’événement ${numero} est ${DESIGNATIONS[e.type as TypeAvis] ?? e.type} : choisissez l’avis qui lui correspond.`);
      }
      if (e.statut !== 'VALIDE') throw new ErreurMetier(409, 'EVENEMENT_NON_VALIDE', `L’événement ${numero} n’est pas validé : il n’a pas encore d’avis.`);
      const compte = await lireCompte(ex, l, p);
      const d = await requete(ex).input('e', sql.BigInt, e.id).input('ct', sql.BigInt, compte.id).query(`
        SELECT d.quantite_avant AS avant, d.quantite_amortie AS amortie, d.quantite_attribuee AS attribuee, d.quantite_apres AS apres,
               d.rompu, d.montant_rompu AS montantRompu, d.capital, d.interet, d.montant_brut AS brut, d.montant_net AS net,
               d.cmp_avant AS cmpAvant, d.cmp_apres AS cmpApres, o.numero AS operation,
               (SELECT TOP (1) ce.numero FROM tenue.compte_especes ce WHERE ce.id_compte_titre = d.id_compte_titre AND ce.code_devise = N'XAF' ORDER BY ce.id) AS especes
        FROM tenue.evenement_valeur_detail d
        LEFT JOIN tenue.operation o ON o.id = d.id_operation
        WHERE d.id_evenement_valeur = @e AND d.id_compte_titre = @ct AND d.statut <> N'ANNULE'`);
      const x = d.recordset[0];
      if (!x) throw new ErreurMetier(404, 'PAS_PORTEUR', `Le compte ${compte.numero} n’est pas porteur de l’événement ${numero}.`);

      const date = (e.valeur ?? e.paiement ?? e.operation) as string;
      const brut = Number(x.brut ?? (Number(x.capital ?? 0) + Number(x.interet ?? 0)));
      const net = Number(x.net ?? 0);
      const retenue = Math.max(0, Math.round((brut - net) * 100) / 100);
      const champsEvenement: [string, string][] = [
        ['Événement', e.numero], ['Titre', `${e.titre} - ${e.titreLibelle}`], ['ISIN', e.isin ?? ''], ['Libellé', e.libelle ?? ''],
      ];
      const lignes: LigneTableau[] = [];
      const ligne = (libelle: string, valeur: string) => lignes.push({ cellules: [libelle, valeur] });

      switch (e.type as TypeAvis) {
        case 'DIVIDENDE':
          champsEvenement.push(['Exercice', e.exercice ?? ''], ['Date de détachement', e.detachement ? dateFr(e.detachement) : ''],
            ['Date de paiement', e.paiement ? dateFr(e.paiement) : '']);
          ligne('Titres détenus à la date de détachement', qte(x.avant));
          ligne('Dividende unitaire', fcfa(e.dividende));
          ligne('Montant brut', fcfa(brut));
          ligne(`IRCM retenu${brut && retenue ? ` (${nombre((retenue / brut) * 100, 2)} %)` : ''}`, fcfa(retenue));
          break;
        case 'REMBOURSEMENT_ECHEANCE':
          champsEvenement.push(['Échéance', e.echeance ? `n° ${e.echeance}${e.dateEcheance ? ` du ${dateFr(e.dateEcheance)}` : ''}` : ''],
            ['Valeur nominale', e.nominal == null ? '' : fcfa(e.nominal)]);
          ligne('Titres détenus', qte(x.avant));
          if (Number(x.interet ?? 0)) ligne(`Coupon${e.coupon == null ? '' : ` (${nombre(Number(e.coupon), 2)} par titre)`}`, fcfa(x.interet));
          if (Number(x.amortie ?? 0)) ligne('Titres amortis', qte(x.amortie));
          if (Number(x.capital ?? 0)) ligne('Capital remboursé', fcfa(x.capital));
          ligne('Montant brut', fcfa(brut));
          if (retenue) ligne('Retenue (IRCM)', fcfa(retenue));
          break;
        case 'REMBOURSEMENT_BON':
          champsEvenement.push(['Valeur nominale', e.nominal == null ? '' : fcfa(e.nominal)]);
          ligne('Bons remboursés', qte(x.amortie ?? x.avant));
          ligne('Capital remboursé', fcfa(brut));
          if (retenue) ligne('Retenue', fcfa(retenue));
          break;
        case 'ATTRIBUTION_GRATUITE':
          champsEvenement.push(['Parité', `${qte(e.attribuee)} pour ${qte(e.base)}`]);
          ligne('Titres détenus avant', qte(x.avant));
          ligne('Titres attribués', qte(x.attribuee));
          ligne('Titres détenus après', qte(x.apres));
          if (Number(x.rompu ?? 0)) ligne(`Rompus${e.prixRompu == null ? '' : ` (payés ${nombre(Number(e.prixRompu))} par titre)`}`, qte(x.rompu));
          if (Number(x.montantRompu ?? 0)) ligne('Montant des rompus', fcfa(x.montantRompu));
          break;
        case 'FRACTIONNEMENT':
          champsEvenement.push(['Coefficient', `1 titre devient ${qte(e.coefficient)}`]);
          ligne('Titres détenus avant', qte(x.avant));
          ligne('Titres détenus après', qte(x.apres));
          if (x.cmpApres != null) ligne('Prix de revient unitaire après', fcfa(x.cmpApres));
          break;
      }
      const credit = e.type === 'FRACTIONNEMENT' ? 0 : net;
      if (credit) lignes.push({ style: 'total', cellules: ['Net crédité', fcfa(credit)] });

      const blocs: Bloc[] = [
        champsCompte(compte, ['Compte espèces', x.especes ?? ''], ['Date de valeur', dateFr(date)]),
        { type: 'champs', champs: champsEvenement.filter(([, v]) => v) },
        { type: 'tableau', colonnes: [{ titre: 'Détail', largeur: 62 }, { titre: 'Montant / quantité', largeur: 30, align: 'droite' }], lignes },
      ];
      if (credit) {
        blocs.push({ type: 'texte', texte: `Nous créditons votre compte espèces${x.especes ? ` ${x.especes}` : ''} de ${montantEnLettres(credit)}, valeur ${dateFr(date)}.` });
      }
      blocs.push({
        type: 'texte', discret: true, taille: 7.5,
        texte: `Avis établi sur l’événement validé ${e.numero}${x.operation ? ` (opération ${x.operation})` : ''}. Conservez-le avec vos relevés.`,
      });
      return {
        document: { titre, sousTitre: `${e.numero} - ${titulaire(compte)}`, arrete: date, blocs },
        idSeance: e.idSeance,
        dateArrete: date,
        parametres: { Evenement: e.numero, NumeroCompte: compte.numero },
        nomFichier: `${prefixe}-${e.numero}-${compte.numero}.pdf`,
        fige: true,
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Avis de débit ou crédit et avis de mouvement de titres (EXF-262) : une opération validée sur un compte (N° Mouvement),
// ou toutes celles d'une séance (Date Séance). Une opération validée ne change plus : son avis est figé ; l'avis d'une
// séance l'est quand la séance est close. Une annulation est une opération à part (extourne), avec son propre avis.

const COMPOSANTES: Record<string, string> = {
  PRINCIPAL: 'Montant', NET: 'Montant net', COURTAGE: 'Courtage', TVA: 'TVA', DECOTE: 'Décote', INTERETS: 'Intérêts',
  INTERETS_COURUS: 'Intérêts courus', INTERETS_PRECOMPTES: 'Intérêts précomptés', REGULARISATION: 'Régularisation',
};

interface OperationAvis {
  id: number; numero: string; nature: string; libelle: string | null; dateSeance: string; dateValeur: string | null;
  statut: string; idSeance: number; seanceClose: boolean; numeroPiece: string | null; reference: string | null;
  titre: string | null; titreLibelle: string | null; extourneDe: string | null;
  reglement: string | null; cheque: string | null; banque: string | null;
}

/** Ce que désigne l'avis : une pièce (prioritaire) ou une séance. */
function cibleAvis(p: Parametres, libelleNumero = 'N° Mouvement'): { numero?: string; date?: string } {
  const numero = p.Numero?.trim();
  if (numero) return { numero };
  if (!p.Date?.trim()) throw new ErreurMetier(400, 'PARAMETRE_REQUIS', `Renseignez « ${libelleNumero} » ou « Date Séance ».`);
  return { date: dateRequise(p, 'Date', 'Date Séance') };
}

const OPERATION_AVIS = `
  SELECT CAST(o.id AS INT) AS id, o.numero, ty.libelle AS nature, o.libelle, ${jour('s.date_seance', 'dateSeance')},
         ${jour('o.date_valeur', 'dateValeur')}, o.statut, CAST(s.id AS INT) AS idSeance,
         CAST(IIF(s.statut = N'CLOTUREE', 1, 0) AS BIT) AS seanceClose, o.numero_piece AS numeroPiece, o.reference,
         ti.code AS titre, ti.libelle AS titreLibelle, oc.numero AS extourneDe,
         mr.libelle AS reglement, rg.numero_cheque AS cheque, COALESCE(so.sigle, so.raison_sociale) AS banque
  FROM tenue.operation o
  JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
  JOIN tenue.seance s ON s.id = o.id_seance
  LEFT JOIN referentiel.titre ti ON ti.id = o.id_titre
  LEFT JOIN tenue.operation oc ON oc.id = o.id_operation_contrepassee
  LEFT JOIN tenue.operation_reglement rg ON rg.id_operation = o.id
  LEFT JOIN referentiel.liste_valeur mr ON mr.code_domaine = N'MODE_REGLEMENT' AND mr.code = rg.mode_reglement
  LEFT JOIN referentiel.societe so ON so.id = rg.id_societe`;

async function lireOperationAvis(ex: Executant, numero: string): Promise<OperationAvis> {
  const r = await requete(ex).input('n', sql.NVarChar(64), numero).query(`${OPERATION_AVIS} WHERE o.numero = @n`);
  const o = r.recordset[0] as OperationAvis | undefined;
  if (!o) throw new ErreurMetier(404, 'OPERATION_INCONNUE', `Opération ${numero} introuvable.`);
  if (o.statut !== 'VALIDEE') {
    throw new ErreurMetier(409, 'OPERATION_NON_VALIDEE', `L’opération ${numero} n’est pas validée : elle n’a pas mouvementé le compte.`);
  }
  return o;
}

const champsOperation = (o: OperationAvis): Bloc => ({
  type: 'champs',
  champs: ([
    ['Opération', o.numero], ['Nature', o.extourneDe ? `${o.nature} (annule ${o.extourneDe})` : o.nature], ['Libellé', o.libelle ?? ''],
    ['Séance', dateFr(o.dateSeance)], ['Date de valeur', o.dateValeur ? dateFr(o.dateValeur) : ''],
    ['Titre', o.titre ? `${o.titre} - ${o.titreLibelle ?? ''}` : ''],
    ['Règlement', [o.reglement, o.cheque && `chèque n° ${o.cheque}`, o.banque].filter(Boolean).join(' · ')],
    ['N° de pièce', o.numeroPiece ?? ''], ['Référence', o.reference ?? ''],
  ] as [string, string][]).filter(([, v]) => v),
});

const avisDebitCredit: Etat = {
  async produire(ex, l, p): Promise<Production> {
    const compte = await lireCompte(ex, l, p);
    const cible = cibleAvis(p);
    const especes = (filtre: string) => requete(ex).input('ct', sql.BigInt, compte.id).input('n', sql.NVarChar(64), cible.numero ?? null)
      .input('d', sql.Date, cible.date ?? null).query(`
        SELECT o.numero, ty.libelle AS nature, COALESCE(o.libelle, ty.libelle) AS libelle, oc.numero AS extourneDe,
               ce.numero AS especes, ce.code_devise AS devise, me.composante, me.sens, me.montant, ${jour('me.date_valeur', 'dateValeur')}
        FROM tenue.mouvement_especes me
        JOIN tenue.compte_especes ce ON ce.id = me.id_compte_especes
        JOIN tenue.operation o ON o.id = me.id_operation
        JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
        JOIN tenue.seance s ON s.id = me.id_seance
        LEFT JOIN tenue.operation oc ON oc.id = o.id_operation_contrepassee
        WHERE ce.id_compte_titre = @ct AND ${filtre}
        ORDER BY ce.code_devise, o.id, me.id`);
    const signe = (x: Record<string, unknown>) => (x.sens === 'CREDIT' ? 1 : -1) * Number(x.montant);
    const blocs: Bloc[] = [];

    if (cible.numero) {
      const o = await lireOperationAvis(ex, cible.numero);
      const lignes = (await especes('o.numero = @n')).recordset;
      if (!lignes.length) {
        throw new ErreurMetier(409, 'PAS_DE_MOUVEMENT', `L’opération ${o.numero} ne mouvemente pas les espèces du compte ${compte.numero}.`);
      }
      const net = lignes.reduce((t, x) => t + signe(x), 0);
      const devise = lignes[0].devise as string;
      const titre = net >= 0 ? 'Avis de crédit' : 'Avis de débit';
      const valeur = (lignes[0].dateValeur as string | null) ?? o.dateValeur ?? o.dateSeance;
      blocs.push(
        champsCompte(compte, ['Compte espèces', [...new Set(lignes.map((x) => x.especes as string))].join(', ')]),
        champsOperation(o),
        {
          type: 'tableau',
          colonnes: [{ titre: 'Détail', largeur: 50 }, { titre: 'Débit', largeur: 21, align: 'droite' }, { titre: 'Crédit', largeur: 21, align: 'droite' }],
          lignes: [
            ...lignes.map((x) => ({
              cellules: [COMPOSANTES[x.composante as string] ?? x.composante ?? 'Montant',
                x.sens === 'DEBIT' ? nombre(Number(x.montant)) : '', x.sens === 'CREDIT' ? nombre(Number(x.montant)) : ''],
            })),
            { style: 'total' as const, cellules: [net >= 0 ? 'Net à votre crédit' : 'Net à votre débit', net < 0 ? nombre(-net) : '', net >= 0 ? nombre(net) : ''] },
          ],
        },
        { type: 'texte', texte: `Nous ${net >= 0 ? 'créditons' : 'débitons'} votre compte espèces de ${montantEnLettres(Math.abs(net))}${devise === 'XAF' ? '' : ` (${devise})`}, valeur ${dateFr(valeur)}.` },
        { type: 'texte', discret: true, taille: 7.5, texte: 'Avis établi sur une opération validée. Une annulation fait l’objet d’une opération et d’un avis distincts.' },
      );
      return {
        document: { titre, sousTitre: `${o.numero} - ${titulaire(compte)}`, arrete: o.dateSeance, blocs },
        idSeance: o.idSeance,
        dateArrete: o.dateSeance,
        parametres: { NumeroCompte: compte.numero, Numero: o.numero },
        nomFichier: `avis-debit-credit-${o.numero}-${compte.numero}.pdf`,
        fige: true,
      };
    }

    const s = await seanceDu(ex, cible.date!);
    const lignes = (await especes('s.date_seance = @d')).recordset;
    if (!lignes.length) {
      throw new ErreurMetier(404, 'AUCUN_MOUVEMENT', `Aucun mouvement espèces sur le compte ${compte.numero} à la séance du ${dateFr(cible.date!)}.`);
    }
    const parOperation = new Map<string, Record<string, any>[]>();
    for (const x of lignes) parOperation.set(`${x.especes}|${x.numero}`, [...(parOperation.get(`${x.especes}|${x.numero}`) ?? []), x]);
    const tableau: LigneTableau[] = [];
    let debits = 0;
    let credits = 0;
    for (const ls of parOperation.values()) {
      const net = ls.reduce((t, x) => t + signe(x), 0);
      if (net < 0) debits -= net; else credits += net;
      const x = ls[0]!;
      tableau.push({
        cellules: [x.numero, x.extourneDe ? `${x.nature} (annule ${x.extourneDe})` : x.nature, x.libelle, x.especes,
          x.dateValeur ? dateFr(x.dateValeur) : '', net < 0 ? nombre(-net) : '', net >= 0 ? nombre(net) : ''],
      });
    }
    tableau.push({ style: 'total', cellules: ['Total', '', '', '', '', nombre(debits), nombre(credits)] });
    const net = credits - debits;
    blocs.push(
      champsCompte(compte, ['Séance', dateFr(cible.date!)]),
      {
        type: 'tableau',
        colonnes: [
          { titre: 'Opération', largeur: 14 }, { titre: 'Nature', largeur: 16 }, { titre: 'Libellé', largeur: 22 }, { titre: 'Compte espèces', largeur: 12 },
          { titre: 'Valeur', largeur: 9 }, { titre: 'Débit', largeur: 11, align: 'droite' }, { titre: 'Crédit', largeur: 11, align: 'droite' },
        ],
        lignes: tableau,
      },
      { type: 'champs', champs: [[net >= 0 ? 'Net à votre crédit' : 'Net à votre débit', nombre(Math.abs(net))]] },
      {
        type: 'texte', discret: true, taille: 7.5,
        texte: s.statut === 'CLOTUREE' ? 'Opérations validées de la séance.' : 'Séance ouverte : avis provisoire, d’autres opérations peuvent encore s’y ajouter.',
      },
    );
    return {
      document: { titre: 'Avis de débit et crédit', sousTitre: `Séance du ${dateFr(cible.date!)} - ${titulaire(compte)}`, arrete: cible.date!, paysage: true, blocs },
      idSeance: s.id,
      dateArrete: cible.date!,
      parametres: { NumeroCompte: compte.numero, Date: cible.date! },
      nomFichier: `avis-debit-credit-${compte.numero}-${cible.date!}.pdf`,
      fige: s.statut === 'CLOTUREE',
    };
  },
};

const avisMouvementTitres: Etat = {
  async produire(ex, l, p): Promise<Production> {
    const compte = await lireCompte(ex, l, p);
    const cible = cibleAvis(p);
    const titres = (filtre: string) => requete(ex).input('ct', sql.BigInt, compte.id).input('n', sql.NVarChar(64), cible.numero ?? null)
      .input('d', sql.Date, cible.date ?? null).query(`
        SELECT o.numero, ty.libelle AS nature, oc.numero AS extourneDe, ti.code, ti.libelle AS titre, ti.code_isin AS isin,
               m.sens, m.quantite, m.prix_unitaire AS prix, ${jour('m.date_valeur', 'dateValeur')}
        FROM tenue.mouvement_titre m
        JOIN tenue.operation o ON o.id = m.id_operation
        JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
        JOIN referentiel.titre ti ON ti.id = m.id_titre
        JOIN tenue.seance s ON s.id = m.id_seance
        LEFT JOIN tenue.operation oc ON oc.id = o.id_operation_contrepassee
        WHERE m.id_compte_titre = @ct AND ${filtre}
        ORDER BY o.id, m.id`);
    const ligne = (x: Record<string, unknown>, avecOperation: boolean): LigneTableau => {
      const prix = x.prix == null ? null : Number(x.prix);
      return {
        cellules: [
          ...(avecOperation ? [x.numero as string, x.extourneDe ? `${x.nature as string} (annule ${x.extourneDe as string})` : x.nature as string] : []),
          x.code as string, `${x.titre as string}${x.isin ? ` (${x.isin as string})` : ''}`, x.sens === 'CREDIT' ? 'Entrée' : 'Sortie',
          qte(x.quantite), prix == null ? '' : nombre(prix, 2), prix == null ? '' : nombre(Number(x.quantite) * prix),
          x.dateValeur ? dateFr(x.dateValeur as string) : '',
        ],
      };
    };
    const colonnesTitres = [
      { titre: 'Code', largeur: 10 }, { titre: 'Titre', largeur: 26 }, { titre: 'Sens', largeur: 7 },
      { titre: 'Quantité', largeur: 10, align: 'droite' as const }, { titre: 'Prix', largeur: 10, align: 'droite' as const },
      { titre: 'Montant brut', largeur: 12, align: 'droite' as const }, { titre: 'Valeur', largeur: 9 },
    ];

    if (cible.numero) {
      const o = await lireOperationAvis(ex, cible.numero);
      const lignes = (await titres('o.numero = @n')).recordset;
      if (!lignes.length) {
        throw new ErreurMetier(409, 'PAS_DE_MOUVEMENT', `L’opération ${o.numero} ne mouvemente pas les titres du compte ${compte.numero}.`);
      }
      return {
        document: {
          titre: 'Avis de mouvement de titres',
          sousTitre: `${o.numero} - ${titulaire(compte)}`,
          arrete: o.dateSeance,
          blocs: [
            champsCompte(compte),
            champsOperation(o),
            { type: 'tableau', colonnes: colonnesTitres, lignes: lignes.map((x) => ligne(x, false)) },
            { type: 'texte', discret: true, taille: 7.5, texte: 'Avis établi sur une opération validée. Le règlement en espèces fait l’objet d’un avis de débit ou crédit.' },
          ],
        },
        idSeance: o.idSeance,
        dateArrete: o.dateSeance,
        parametres: { NumeroCompte: compte.numero, Numero: o.numero },
        nomFichier: `avis-mouvement-${o.numero}-${compte.numero}.pdf`,
        fige: true,
      };
    }

    const s = await seanceDu(ex, cible.date!);
    const lignes = (await titres('s.date_seance = @d')).recordset;
    if (!lignes.length) {
      throw new ErreurMetier(404, 'AUCUN_MOUVEMENT', `Aucun mouvement de titres sur le compte ${compte.numero} à la séance du ${dateFr(cible.date!)}.`);
    }
    return {
      document: {
        titre: 'Avis de mouvement de titres',
        sousTitre: `Séance du ${dateFr(cible.date!)} - ${titulaire(compte)}`,
        arrete: cible.date!,
        paysage: true,
        blocs: [
          champsCompte(compte, ['Séance', dateFr(cible.date!)]),
          {
            type: 'tableau',
            colonnes: [{ titre: 'Opération', largeur: 13 }, { titre: 'Nature', largeur: 15 }, ...colonnesTitres],
            lignes: lignes.map((x) => ligne(x, true)),
          },
          {
            type: 'texte', discret: true, taille: 7.5,
            texte: s.statut === 'CLOTUREE' ? 'Mouvements validés de la séance.' : 'Séance ouverte : avis provisoire, d’autres mouvements peuvent encore s’y ajouter.',
          },
        ],
      },
      idSeance: s.id,
      dateArrete: cible.date!,
      parametres: { NumeroCompte: compte.numero, Date: cible.date! },
      nomFichier: `avis-mouvement-${compte.numero}-${cible.date!}.pdf`,
      fige: s.statut === 'CLOTUREE',
    };
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Avis du marché (EXF-263) : avis d'opéré, avis d'opéré FCP, avis de souscription, de transfert et de nantissement.
// Une pièce (N° …) ou toutes celles du compte à une séance (Date Séance), une fois validées : elles ne changent plus,
// sauf le nantissement, que la mainlevée complète. Les écrans du marché éditent les mêmes avis pièce par pièce.

type Cible = ReturnType<typeof cibleAvis>;

interface PieceAvis { numero: string; intitule: string; date: string; idSeance: number | null; fige: boolean; blocs: Bloc[] }

/** Pièces demandées : celle du numéro, si elle est validée ; sinon les pièces validées de la séance. */
function retenir<T extends { statut: string }>(lignes: T[], cible: Cible, compte: Compte, valides: string[], quoi: { inconnu: string; nonValide: string; aucun: string }) {
  const ok = lignes.filter((x) => valides.includes(x.statut));
  if (cible.numero) {
    if (!lignes.length) throw new ErreurMetier(404, 'PIECE_INCONNUE', `${quoi.inconnu} n° ${cible.numero} sur le compte ${compte.numero} : introuvable.`);
    if (!ok.length) throw new ErreurMetier(409, 'AVIS_INDISPONIBLE', quoi.nonValide);
  } else if (!ok.length) {
    throw new ErreurMetier(404, 'AUCUNE_PIECE', `${quoi.aucun} sur le compte ${compte.numero} à la séance du ${dateFr(cible.date!)}.`);
  }
  return ok;
}

function assembler(compte: Compte, cible: Cible, pieces: PieceAvis[], seance: { id: number; statut: string } | null,
  d: { titre: string; prefixe: string; mention: string; paramNumero?: string }): Production {
  const date = cible.date ?? pieces[0]!.date;
  const blocs: Bloc[] = [champsCompte(compte, ...(cible.date ? [['Séance', dateFr(date)] as [string, string]] : []))];
  for (const x of pieces) {
    if (pieces.length > 1) blocs.push({ type: 'espace', hauteur: 8 }, { type: 'texte', gras: true, texte: x.intitule });
    blocs.push(...x.blocs);
  }
  const provisoire = seance != null && seance.statut !== 'CLOTUREE';
  blocs.push({
    type: 'texte', discret: true, taille: 7.5,
    texte: provisoire ? `${d.mention} Séance ouverte : avis provisoire, d’autres opérations peuvent encore s’y ajouter.` : d.mention,
  });
  return {
    document: { titre: d.titre, sousTitre: `${cible.numero ?? `Séance du ${dateFr(date)}`} - ${titulaire(compte)}`, arrete: date, blocs },
    idSeance: seance?.id ?? pieces[0]!.idSeance,
    dateArrete: date,
    parametres: { NumeroCompte: compte.numero, ...(cible.numero ? { [d.paramNumero ?? 'Numero']: cible.numero } : { Date: date }) },
    nomFichier: `${d.prefixe}-${cible.numero ?? date}-${compte.numero}.pdf`,
    fige: !provisoire && pieces.every((x) => x.fige),
  };
}

const detail = (lignes: LigneTableau[]): Bloc => ({
  type: 'tableau', colonnes: [{ titre: 'Détail', largeur: 62 }, { titre: 'Montant / quantité', largeur: 30, align: 'droite' }], lignes,
});

/** Frais d'une opération, détaillés s'ils l'ont été, sinon en total. */
async function lignesFrais(ex: Executant, idOperation: number | null, total: number): Promise<LigneTableau[]> {
  const frais = idOperation ? await lireFrais(ex, idOperation) : [];
  if (frais.length) return frais.map((f) => ({ cellules: [f.libelle, fcfa(f.montant)] }));
  return total ? [{ cellules: ['Frais', fcfa(total)] }] : [];
}

const MARCHES: Record<string, string> = { BOURSE: 'Bourse', GRE_A_GRE: 'Gré à gré', TITRE_PRIVE: 'Titre privé', MONETAIRE: 'Marché monétaire' };

const avisOpere: Etat = {
  async produire(ex, l, p) {
    const compte = await lireCompte(ex, l, p);
    const cible = cibleAvis(p, 'N° Opération');
    const seance = cible.date ? await seanceDu(ex, cible.date) : null;
    const r = await requete(ex).input('ct', sql.BigInt, compte.id).input('n', sql.NVarChar(64), cible.numero ?? null)
      .input('d', sql.Date, cible.date ?? null).query(`
        SELECT CAST(o.id AS INT) AS id, o.numero, o.statut, tt.type_transaction AS marche, tt.sens, o.quantite, o.prix AS cours,
               tt.cours_pourcentage AS coursPourcentage, o.montant_brut AS brut, ISNULL(o.interets_courus, 0) AS interets,
               ISNULL(o.total_frais, 0) AS frais, o.montant_net AS net, ${jour('s.date_seance', 'dateSeance')},
               ${jour('COALESCE(e.date_execution, o.date_effet, o.date_operation)', 'dateExecution')}, ${jour('o.date_valeur', 'dateValeur')},
               CAST(s.id AS INT) AS idSeance, ti.code AS titre, ti.libelle AS titreLibelle, ti.code_isin AS isin, od.numero AS ordre,
               COALESCE(e.contrepartie, sc.sigle, sc.raison_sociale) AS contrepartie, e.reference_marche AS referenceMarche, ce.numero AS especes
        FROM marche.transaction_titre tt
        JOIN tenue.operation o ON o.id = tt.id_operation
        JOIN tenue.seance s ON s.id = o.id_seance
        JOIN referentiel.titre ti ON ti.id = tt.id_titre
        LEFT JOIN marche.execution e ON e.id = tt.id_execution
        LEFT JOIN marche.ordre od ON od.id = e.id_ordre
        LEFT JOIN referentiel.societe sc ON sc.id = tt.id_societe_contrepartie
        LEFT JOIN tenue.compte_especes ce ON ce.id = o.id_compte_especes
        WHERE o.id_compte_titre = @ct AND ${cible.numero ? 'o.numero = @n' : 's.date_seance = @d'}
        ORDER BY o.id`);
    const transactions = retenir(r.recordset, cible, compte, ['VALIDEE'], {
      inconnu: 'Transaction', aucun: 'Aucune transaction validée',
      nonValide: `La transaction ${cible.numero} n’est pas dénouée : ni les titres ni les espèces n’ont bougé.`,
    });
    const pieces: PieceAvis[] = [];
    for (const x of transactions) {
      const achat = x.sens === 'ACHAT';
      const net = Number(x.net ?? 0);
      const valeur = (x.dateValeur ?? x.dateSeance) as string;
      const lignes: LigneTableau[] = [
        { cellules: ['Quantité', qte(x.quantite)] },
        { cellules: ['Cours', x.coursPourcentage == null ? fcfa(x.cours) : `${nombre(Number(x.coursPourcentage), 4)} % du nominal`] },
        { cellules: ['Montant brut', fcfa(x.brut)] },
        ...(Number(x.interets) ? [{ cellules: ['Intérêts courus', fcfa(x.interets)] }] : []),
        ...(await lignesFrais(ex, x.id, Number(x.frais))),
        { style: 'total', cellules: [achat ? 'Net à votre débit' : 'Net à votre crédit', fcfa(net)] },
      ];
      pieces.push({
        numero: x.numero, intitule: `${achat ? 'Achat' : 'Vente'} ${x.titre} - opération ${x.numero}`, date: x.dateSeance, idSeance: x.idSeance, fige: true,
        blocs: [
          {
            type: 'champs',
            champs: ([
              ['Opération', x.numero], ['Sens', achat ? 'Achat' : 'Vente'], ['Marché', MARCHES[x.marche] ?? x.marche],
              ['Titre', `${x.titre} - ${x.titreLibelle}`], ['ISIN', x.isin ?? ''], ['Ordre', x.ordre ?? ''],
              ['Exécution', x.dateExecution ? dateFr(x.dateExecution) : ''], ['Date de valeur', dateFr(valeur)],
              ['Contrepartie', x.contrepartie ?? ''], ['Référence marché', x.referenceMarche ?? ''],
            ] as [string, string][]).filter(([, v]) => v),
          },
          detail(lignes),
          { type: 'texte', texte: `Nous ${achat ? 'débitons' : 'créditons'} votre compte espèces${x.especes ? ` ${x.especes}` : ''} de ${montantEnLettres(net)}, valeur ${dateFr(valeur)}.` },
        ],
      });
    }
    return assembler(compte, cible, pieces, seance, {
      titre: 'Avis d’opéré', prefixe: 'avis-opere', mention: 'Avis établi sur des transactions dénouées. Une annulation fait l’objet d’une opération et d’un avis distincts.',
    });
  },
};

const avisOpereFcp: Etat = {
  async produire(ex, l, p) {
    const compte = await lireCompte(ex, l, p);
    const cible = cibleAvis(p, 'N° Ordre');
    const seance = cible.date ? await seanceDu(ex, cible.date) : null;
    const r = await requete(ex).input('ct', sql.BigInt, compte.id).input('n', sql.NVarChar(64), cible.numero ?? null)
      .input('d', sql.Date, cible.date ?? null).query(`
        SELECT o.numero, o.reference, o.statut, o.sens, o.nombre_parts AS parts, o.vl_appliquee AS vl, ${jour('o.date_vl', 'dateVl')},
               o.montant_brut AS brut, ISNULL(o.montant_droits, 0) AS droits, ISNULL(o.total_frais, 0) AS frais, o.montant_total AS net,
               o.apport_de_titres AS apport, o.libelle, ${jour('s.date_seance', 'dateSeance')}, ${jour('o.date_valeur', 'dateValeur')},
               CAST(s.id AS INT) AS idSeance, CAST(o.id_operation AS INT) AS idOperation,
               ti.code AS fonds, ti.libelle AS fondsLibelle, ti.code_isin AS isin, ce.numero AS especes
        FROM gestion.ordre_souscription_rachat o
        JOIN tenue.seance s ON s.id = o.id_seance
        JOIN referentiel.titre ti ON ti.id = o.id_titre
        LEFT JOIN tenue.operation op ON op.id = o.id_operation
        LEFT JOIN tenue.compte_especes ce ON ce.id = op.id_compte_especes
        WHERE o.id_compte_titre = @ct AND ${cible.numero ? 'o.numero = @n' : 's.date_seance = @d'}
        ORDER BY o.id`);
    const ordres = retenir(r.recordset, cible, compte, ['VALIDE'], {
      inconnu: 'Ordre de souscription ou de rachat', aucun: 'Aucun ordre de souscription ou de rachat validé',
      nonValide: `L’ordre ${cible.numero} n’est pas validé : sa valeur liquidative n’est pas encore appliquée.`,
    });
    const pieces: PieceAvis[] = [];
    for (const x of ordres) {
      const souscription = x.sens === 'SOUSCRIPTION';
      const net = Number(x.net ?? 0);
      const valeur = (x.dateValeur ?? x.dateSeance) as string;
      const lignes: LigneTableau[] = [
        { cellules: ['Nombre de parts', qte(x.parts)] },
        { cellules: [`Valeur liquidative${x.dateVl ? ` du ${dateFr(x.dateVl)}` : ''}`, fcfa(x.vl)] },
        { cellules: ['Montant brut', fcfa(x.brut)] },
        ...(Number(x.droits) ? [{ cellules: [souscription ? 'Droits d’entrée' : 'Droits de sortie', fcfa(x.droits)] }] : []),
        ...(await lignesFrais(ex, x.idOperation, Number(x.frais))),
        { style: 'total', cellules: [souscription ? 'Net à votre débit' : 'Net à votre crédit', fcfa(net)] },
      ];
      pieces.push({
        numero: x.numero, intitule: `${souscription ? 'Souscription' : 'Rachat'} ${x.fonds} - ordre ${x.numero}`, date: x.dateSeance, idSeance: x.idSeance, fige: true,
        blocs: [
          {
            type: 'champs',
            champs: ([
              ['Ordre', x.numero], ['Référence', x.reference ?? ''], ['Sens', souscription ? (x.apport ? 'Souscription par apport de titres' : 'Souscription') : 'Rachat'],
              ['Fonds', `${x.fonds} - ${x.fondsLibelle}`], ['ISIN', x.isin ?? ''], ['Libellé', x.libelle ?? ''], ['Date de valeur', dateFr(valeur)],
            ] as [string, string][]).filter(([, v]) => v),
          },
          detail(lignes),
          ...(x.apport && souscription ? [] : [{
            type: 'texte' as const,
            texte: `Nous ${souscription ? 'débitons' : 'créditons'} votre compte espèces${x.especes ? ` ${x.especes}` : ''} de ${montantEnLettres(net)}, valeur ${dateFr(valeur)}.`,
          }]),
        ],
      });
    }
    return assembler(compte, cible, pieces, seance, {
      titre: 'Avis d’opéré FCP', prefixe: 'avis-opere-fcp', mention: 'Avis établi sur des ordres validés, à la valeur liquidative appliquée.',
    });
  },
};

const avisSouscription: Etat = {
  async produire(ex, l, p) {
    const compte = await lireCompte(ex, l, p);
    const cible = { numero: requis(p, 'Numero', 'N° Souscription') };
    const r = await requete(ex).input('ct', sql.BigInt, compte.id).input('n', sql.NVarChar(64), cible.numero).query(`
      SELECT CAST(l.id AS INT) AS id, l.numero, l.statut, s.numero AS souscription, s.libelle, ti.code AS titre, ti.libelle AS titreLibelle,
             ti.code_isin AS isin, ${jour('COALESCE(l.date_operation, s.date_operation)', 'dateOperation')},
             ${jour('COALESCE(l.date_valeur, s.date_valeur)', 'dateValeur')}, l.quantite, l.prix, l.montant_brut AS brut,
             l.interets_precomptes AS precompte, l.interets_courus AS interets, l.decote, l.surcote, ISNULL(l.total_frais, 0) AS frais,
             l.montant_net AS net, l.sans_flux_financier AS sansFlux, CAST(l.id_operation AS INT) AS idOperation,
             CAST(COALESCE(op.id_seance, s.id_seance) AS INT) AS idSeance, ce.numero AS especes
      FROM marche.souscription_ligne l
      JOIN marche.souscription s ON s.id = l.id_souscription
      JOIN referentiel.titre ti ON ti.id = s.id_titre
      LEFT JOIN tenue.operation op ON op.id = l.id_operation
      LEFT JOIN tenue.compte_especes ce ON ce.id = op.id_compte_especes
      WHERE l.id_compte_titre = @ct AND (l.numero = @n OR s.numero = @n)
      ORDER BY l.id`);
    const lignesSouscrites = retenir(r.recordset, cible, compte, ['VALIDEE'], {
      inconnu: 'Souscription', aucun: '', nonValide: `La souscription ${cible.numero} n’est pas validée : l’avis s’édite une fois la souscription validée.`,
    });
    const pieces: PieceAvis[] = [];
    for (const x of lignesSouscrites) {
      const net = Number(x.net ?? 0);
      const valeur = (x.dateValeur ?? x.dateOperation) as string;
      const montant = (libelle: string, v: unknown): LigneTableau[] => (Number(v ?? 0) ? [{ cellules: [libelle, fcfa(v)] }] : []);
      const lignes: LigneTableau[] = [
        { cellules: ['Quantité souscrite', qte(x.quantite)] },
        { cellules: ['Prix de souscription', fcfa(x.prix)] },
        { cellules: ['Montant brut', fcfa(x.brut)] },
        ...montant('Intérêts précomptés', x.precompte), ...montant('Intérêts courus', x.interets),
        ...montant('Décote', x.decote), ...montant('Surcote', x.surcote),
        ...(await lignesFrais(ex, x.idOperation, Number(x.frais))),
        { style: 'total', cellules: ['Net à payer', fcfa(net)] },
      ];
      pieces.push({
        numero: x.numero, intitule: `Souscription ${x.numero} - ${x.titre}`, date: x.dateOperation, idSeance: x.idSeance, fige: true,
        blocs: [
          {
            type: 'champs',
            champs: ([
              ['Souscription', x.numero], ['Émission', x.souscription], ['Titre', `${x.titre} - ${x.titreLibelle}`], ['ISIN', x.isin ?? ''],
              ['Libellé', x.libelle ?? ''], ['Date d’opération', dateFr(x.dateOperation)], ['Date de valeur', dateFr(valeur)],
            ] as [string, string][]).filter(([, v]) => v),
          },
          detail(lignes),
          {
            type: 'texte',
            texte: x.sansFlux
              ? 'Souscription sans flux financier : votre compte espèces n’est pas débité.'
              : `Nous débitons votre compte espèces${x.especes ? ` ${x.especes}` : ''} de ${montantEnLettres(net)}, valeur ${dateFr(valeur)}.`,
          },
        ],
      });
    }
    return assembler(compte, cible, pieces, null, {
      titre: 'Avis de souscription', prefixe: 'avis-souscription', mention: 'Avis établi sur une souscription validée.',
    });
  },
};

const TRANSFERTS: Record<string, string> = { ENTRANT: 'Transfert entrant', SORTANT: 'Transfert sortant', INTERNE: 'Transfert interne' };

const avisTransfert: Etat = {
  async produire(ex, l, p) {
    const compte = await lireCompte(ex, l, p);
    const cible = cibleAvis(p, 'N° Transfert');
    const seance = cible.date ? await seanceDu(ex, cible.date) : null;
    const r = await requete(ex).input('ct', sql.BigInt, compte.id).input('n', sql.NVarChar(64), cible.numero ?? null)
      .input('d', sql.Date, cible.date ?? null).query(`
        SELECT CAST(t.id AS INT) AS id, t.numero, t.statut, t.type_transfert AS type, t.libelle, t.reference,
               ${jour('s.date_seance', 'dateSeance')}, ${jour('t.date_validation', 'dateValidation')}, CAST(s.id AS INT) AS idSeance,
               cs.numero AS source, cd.numero AS destination, COALESCE(ss.sigle, ss.raison_sociale) AS societeSource,
               COALESCE(sd.sigle, sd.raison_sociale) AS societeDestination, CAST(IIF(t.id_compte_source = @ct, 1, 0) AS BIT) AS sortie
        FROM marche.transfert_titre t
        JOIN tenue.seance s ON s.id = t.id_seance
        LEFT JOIN tenue.compte_titre cs ON cs.id = t.id_compte_source
        LEFT JOIN tenue.compte_titre cd ON cd.id = t.id_compte_destination
        LEFT JOIN referentiel.societe ss ON ss.id = t.id_societe_source
        LEFT JOIN referentiel.societe sd ON sd.id = t.id_societe_destination
        WHERE (t.id_compte_source = @ct OR t.id_compte_destination = @ct) AND ${cible.numero ? 't.numero = @n' : 's.date_seance = @d'}
        ORDER BY t.id`);
    const transferts = retenir(r.recordset, cible, compte, ['VALIDEE'], {
      inconnu: 'Transfert', aucun: 'Aucun transfert validé',
      nonValide: `Le transfert ${cible.numero} n’est pas validé : les titres n’ont pas bougé.`,
    });
    const pieces: PieceAvis[] = [];
    for (const x of transferts) {
      const lignes = (await requete(ex).input('t', sql.BigInt, x.id).query(`
        SELECT ti.code, ti.libelle AS titre, ti.code_isin AS isin, l.quantite, l.cours,
               ISNULL(l.frais_sdb, 0) + ISNULL(l.frais_depositaire, 0) AS frais
        FROM marche.transfert_titre_ligne l JOIN referentiel.titre ti ON ti.id = l.id_titre
        WHERE l.id_transfert_titre = @t ORDER BY l.id`)).recordset;
      const sortie = Boolean(x.sortie);
      const vers = sortie
        ? [x.destination && `compte ${x.destination}`, x.societeDestination].filter(Boolean).join(' chez ')
        : [x.source && `compte ${x.source}`, x.societeSource].filter(Boolean).join(' chez ');
      const valeur = lignes.reduce((t, y) => t + Number(y.quantite) * Number(y.cours ?? 0), 0);
      const frais = lignes.reduce((t, y) => t + Number(y.frais), 0);
      pieces.push({
        numero: x.numero, intitule: `${TRANSFERTS[x.type] ?? x.type} ${x.numero}`, date: x.dateSeance, idSeance: x.idSeance, fige: true,
        blocs: [
          {
            type: 'champs',
            champs: ([
              ['Transfert', x.numero], ['Nature', TRANSFERTS[x.type] ?? x.type], ['Sens', sortie ? 'Sortie de titres' : 'Entrée de titres'],
              [sortie ? 'Vers' : 'Provenance', vers], ['Libellé', x.libelle ?? ''], ['Référence', x.reference ?? ''],
              ['Validé le', x.dateValidation ? dateFr(x.dateValidation) : ''],
            ] as [string, string][]).filter(([, v]) => v),
          },
          {
            type: 'tableau',
            colonnes: [
              { titre: 'Code', largeur: 14 }, { titre: 'Titre', largeur: 36 }, { titre: 'Quantité', largeur: 14, align: 'droite' },
              { titre: 'Cours', largeur: 12, align: 'droite' }, { titre: 'Valeur', largeur: 16, align: 'droite' },
            ],
            lignes: [
              ...lignes.map((y) => ({
                cellules: [y.code, `${y.titre}${y.isin ? ` (${y.isin})` : ''}`, qte(y.quantite), y.cours == null ? '' : nombre(Number(y.cours)),
                  y.cours == null ? '' : nombre(Number(y.quantite) * Number(y.cours))],
              })),
              { style: 'total' as const, cellules: ['Total', '', '', '', nombre(valeur)] },
            ],
          },
          ...(frais ? [{ type: 'champs' as const, champs: [['Frais de transfert', fcfa(frais)]] as [string, string][] }] : []),
        ],
      });
    }
    return assembler(compte, cible, pieces, seance, {
      titre: 'Avis de transfert de titres', prefixe: 'avis-transfert', mention: 'Avis établi sur des transferts validés. Les frais éventuels font l’objet d’un avis de débit.',
    });
  },
};

const NANTISSEMENT_CONSTITUE = ['ACTIF', 'MAINLEVEE_EN_ATTENTE', 'LEVE'];

const avisNantissement: Etat = {
  async produire(ex, l, p) {
    const compte = await lireCompte(ex, l, p);
    const cible = cibleAvis(p, 'N° Instruction');
    const seance = cible.date ? await seanceDu(ex, cible.date) : null;
    const r = await requete(ex).input('ct', sql.BigInt, compte.id).input('n', sql.NVarChar(64), cible.numero ?? null)
      .input('d', sql.Date, cible.date ?? null).query(`
        SELECT CAST(n.id AS INT) AS id, n.numero_instruction AS numero, n.statut, n.motif, n.reference_depositaire AS reference,
               ${jour('s.date_seance', 'dateSeance')}, ${jour('n.date_fin', 'dateFin')}, ${jour('n.date_mainlevee', 'dateMainlevee')},
               CAST(s.id AS INT) AS idSeance, cn.numero AS compteNantissement, COALESCE(sb.sigle, sb.raison_sociale) AS beneficiaire
        FROM marche.nantissement n
        JOIN tenue.seance s ON s.id = n.id_seance
        LEFT JOIN tenue.compte_titre cn ON cn.id = n.id_compte_nantissement
        LEFT JOIN referentiel.societe sb ON sb.id = n.id_societe_beneficiaire
        WHERE n.id_compte_titre = @ct AND ${cible.numero ? 'n.numero_instruction = @n' : 's.date_seance = @d'}
        ORDER BY n.id`);
    const nantissements = retenir(r.recordset, cible, compte, NANTISSEMENT_CONSTITUE, {
      inconnu: 'Nantissement', aucun: 'Aucun nantissement constitué',
      nonValide: `Le nantissement ${cible.numero} n’est pas constitué : les titres ne sont pas nantis.`,
    });
    const pieces: PieceAvis[] = [];
    for (const x of nantissements) {
      const lignes = (await requete(ex).input('n', sql.BigInt, x.id).query(`
        SELECT ti.code, ti.libelle AS titre, ti.code_isin AS isin, l.quantite, l.cours, l.valorisation
        FROM marche.nantissement_ligne l JOIN referentiel.titre ti ON ti.id = l.id_titre
        WHERE l.id_nantissement = @n ORDER BY l.id`)).recordset;
      const total = lignes.reduce((t, y) => t + Number(y.valorisation ?? 0), 0);
      const leve = x.statut === 'LEVE';
      pieces.push({
        numero: x.numero, intitule: `Nantissement ${x.numero}`, date: x.dateSeance, idSeance: x.idSeance, fige: leve,
        blocs: [
          {
            type: 'champs',
            champs: ([
              ['Instruction', x.numero], ['Bénéficiaire', x.beneficiaire ?? ''], ['Compte de nantissement', x.compteNantissement ?? ''],
              ['Constitué le', dateFr(x.dateSeance)], ['Échéance', x.dateFin ? dateFr(x.dateFin) : 'Sans échéance'],
              ['Motif', x.motif ?? ''], ['Référence dépositaire', x.reference ?? ''],
              ['Situation', leve ? `Levé${x.dateMainlevee ? ` le ${dateFr(x.dateMainlevee)}` : ''}` : x.statut === 'MAINLEVEE_EN_ATTENTE' ? 'Mainlevée en cours' : 'En vigueur'],
            ] as [string, string][]).filter(([, v]) => v),
          },
          {
            type: 'tableau',
            colonnes: [
              { titre: 'Code', largeur: 14 }, { titre: 'Titre', largeur: 36 }, { titre: 'Quantité nantie', largeur: 14, align: 'droite' },
              { titre: 'Cours', largeur: 12, align: 'droite' }, { titre: 'Valorisation', largeur: 16, align: 'droite' },
            ],
            lignes: [
              ...lignes.map((y) => ({
                cellules: [y.code, `${y.titre}${y.isin ? ` (${y.isin})` : ''}`, qte(y.quantite), y.cours == null ? '' : nombre(Number(y.cours)),
                  y.valorisation == null ? '' : nombre(Number(y.valorisation))],
              })),
              { style: 'total' as const, cellules: ['Total', '', '', '', nombre(total)] },
            ],
          },
          {
            type: 'texte',
            texte: leve
              ? 'Les titres ci-dessus ont été libérés : ils sont de nouveau disponibles sur votre compte.'
              : `Les titres ci-dessus sont nantis au profit de ${x.beneficiaire ?? 'son bénéficiaire'} : ils restent inscrits à votre compte mais ne peuvent être cédés ni transférés jusqu’à la mainlevée.`,
          },
        ],
      });
    }
    return assembler(compte, cible, pieces, seance, {
      titre: 'Avis de nantissement', prefixe: 'avis-nantissement', mention: 'Avis établi sur des nantissements constitués ; il est mis à jour à la mainlevée.',
    });
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Avis d'ouverture de compte (EXF-135, EXF-262) : la lettre éditée depuis la fiche du compte, rendue par la bibliothèque
// pour l'archiver, l'éditer en masse et l'envoyer par courriel. Elle n'est pas comptée dans les tirages du compte.

const ENVOI_AVIS: Record<string, string> = {
  EXTRANET: 'dans votre espace client en ligne',
  EMAIL: 'par courrier électronique',
};


function lignesTarifs(tarifs: DocumentCompte['tarifs'], devise: string): LigneTableau[] {
  const borne = (v: number) => `${nombre(v)} ${devise}`;
  return tarifs.flatMap((t) => t.tranches.map((tr, i) => {
    const valeur = tr.taux != null
      ? (tr.taux === 0 ? 'Exonéré' : `${nombre(tr.taux, 4)} %`)
      : tr.frais != null ? (tr.frais === 0 ? 'Exonéré' : borne(tr.frais)) : '';
    const limites = [tr.fraisMin && `min. ${borne(tr.fraisMin)}`, tr.fraisMax && `max. ${borne(tr.fraisMax)}`].filter(Boolean).join(', ');
    const tranche = tr.montantMax != null
      ? `${nombre(tr.montantMin ?? 0)} à ${borne(tr.montantMax)}`
      : tr.montantMin ? `au-delà de ${borne(tr.montantMin)}` : '';
    const prestation = i === 0 ? `${t.libelle}${t.niveau !== 'STANDARD' ? ' (conditions particulières)' : ''}` : '';
    return {
      cellules: [prestation, tranche, i === 0 && t.periodicite ? PERIODICITES[t.periodicite] ?? t.periodicite : '', valeur, limites],
    };
  }));
}

const avisOuvertureCompte: Etat = {
  async produire(ex, l, p) {
    const compte = await lireCompte(ex, l, p);
    const date = dateRequise(p, 'Date', 'Date de l’avis');
    const d = await documentCompte(ex, null, l, compte.id, 'AVIS_OUVERTURE', date);
    const c = d.compte;
    if (!c.dateOuverture) throw new ErreurMetier(409, 'COMPTE_NON_OUVERT', `Le compte ${c.numero} n’est pas encore ouvert.`);
    if (date < c.dateOuverture) {
      throw new ErreurMetier(409, 'AVIS_AVANT_OUVERTURE', `Le compte ${c.numero} est ouvert le ${dateFr(c.dateOuverture)} : l’avis ne peut être daté d’avant.`);
    }
    const e = await enteteEdition(ex);
    const t = d.titulaire;
    const pm = t.typePersonne === 'PM';
    const designation = pm || !t.nomFamille ? (t.nom ?? c.intitule ?? c.numero) : [t.civilite, t.prenom, t.nomFamille].filter(Boolean).join(' ');
    const salutation = pm || !t.civilite ? 'Madame, Monsieur' : ['Madame', 'Mademoiselle'].includes(t.civilite) ? 'Madame' : 'Monsieur';
    const g = d.gestionnaire;
    const envoi = (c.modeEnvoiAvis && ENVOI_AVIS[c.modeEnvoiAvis]) ?? 'par courrier ou à notre agence';
    const contact = [g?.telephone ?? e.telephones, g?.email ?? e.email].filter(Boolean).join(' - ');

    const blocs: Bloc[] = [
      { type: 'texte', texte: designation, gras: true },
      ...(t.adresses[0]?.lignes ?? []).map((x): Bloc => ({ type: 'texte', texte: x })),
      { type: 'espace', hauteur: 8 },
      { type: 'texte', texte: `${e.ville ? `${e.ville}, le` : 'Le'} ${dateFr(date)}`, discret: true },
      { type: 'texte', texte: `Objet : ouverture du compte titres n° ${c.numero}`, gras: true },
      { type: 'texte', texte: `${salutation},` },
      {
        type: 'texte',
        texte: `Nous avons le plaisir de vous confirmer l’ouverture de votre compte titres dans les livres de ${e.raisonSociale}, `
          + `le ${dateFr(c.dateOuverture)}. Il est associé à un compte espèces qui reçoit vos versements, le règlement de vos `
          + 'opérations et les revenus de vos titres.',
      },
      {
        type: 'champs',
        champs: ([
          ['Compte titres', c.numero], ['Compte espèces', c.compteEspeces ?? ''], ['Client', t.numeroClient ?? ''],
          ['Ouvert le', dateFr(c.dateOuverture)], ['Intitulé', c.intitule ?? ''], ['Type de compte', c.typeCompte ?? ''],
          ['Catégorie', c.categorie], ['Mode de gestion', c.modeGestionLibelle ?? ''], ['Devise', c.devise], ['Agence', c.agence ?? ''],
        ] as [string, string][]).filter(([, v]) => v),
      },
      { type: 'texte', texte: 'Votre interlocuteur', gras: true },
      {
        type: 'texte',
        texte: g
          ? `${g.nom}${g.fonction ? `, ${g.fonction}` : ''}, suit votre compte et répond à vos questions${contact ? ` (${contact})` : ''}.`
          : `Notre équipe se tient à votre disposition${contact ? ` (${contact})` : ''}.`,
      },
      { type: 'texte', texte: 'Le suivi de votre compte', gras: true },
      {
        type: 'texte',
        texte: 'Chaque opération exécutée donne lieu à un avis d’opéré, et vous recevez périodiquement le relevé de votre portefeuille. '
          + `Ces documents vous sont adressés ${envoi}. Nous vous invitons à les vérifier dès réception et à nous signaler sans délai toute anomalie.`,
      },
      {
        type: 'texte',
        texte: 'Pensez à nous informer de tout changement de vos coordonnées ou de votre situation, et à nous remettre une pièce '
          + 'd’identité en cours de validité à l’échéance de la précédente.',
      },
      { type: 'texte', texte: 'Vos conditions tarifaires', gras: true },
      {
        type: 'tableau',
        colonnes: [
          { titre: 'Prestation', largeur: 32 }, { titre: 'Tranche', largeur: 26 }, { titre: 'Périodicité', largeur: 16 },
          { titre: 'Taux ou montant', largeur: 14, align: 'droite' }, { titre: 'Limites', largeur: 12 },
        ],
        lignes: lignesTarifs(d.tarifs, c.devise),
        vide: `Aucune condition tarifaire n’est en vigueur au ${dateFr(date)}.`,
      },
      {
        type: 'texte',
        texte: `Nous vous remercions de votre confiance et vous prions d’agréer, ${salutation}, l’expression de nos salutations distinguées.`,
      },
      { type: 'espace', hauteur: 6 },
      { type: 'texte', texte: `Pour ${e.raisonSociale}${g ? ` - ${g.nom}` : ''}`, gras: true },
    ];
    return {
      document: { titre: 'Avis d’ouverture de compte', sousTitre: `${c.numero} - ${titulaire(compte)}`, arrete: date, blocs },
      idSeance: null,
      dateArrete: date,
      parametres: { NumeroCompte: c.numero, Date: date },
      nomFichier: `avis-ouverture-${c.numero}-${date}.pdf`,
      fige: false,
    };
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Tableau d'amortissement d'une obligation (EXF-299)

const STATUTS_TABLEAU: Record<string, string> = { VALIDE: 'Validé', BROUILLON: 'Brouillon, non validé', REMPLACE: 'Remplacé' };
const PERIODES_TABLEAU: Record<string, string> = { NORMALE: 'Normale', DIFFERE_PARTIEL: 'Différé partiel', DIFFERE_TOTAL: 'Différé total' };

/** Version demandée, sinon la version validée : un brouillon s'imprime pour sa relecture, marqué comme tel. */
const tableauAmortissement: Etat = {
  async produire(ex, _l, p) {
    const code = requis(p, 'CodeTitre', 'Code du titre');
    const brute = p.Version?.trim();
    const version = brute ? Number(brute) : null;
    if (version !== null && (!Number.isInteger(version) || version <= 0)) {
      throw new ErreurMetier(400, 'PARAMETRE_INVALIDE', '« Version » doit être un entier positif.');
    }
    const r = await requete(ex).input('c', sql.NVarChar(50), code).query(`
      SELECT CAST(t.id AS INT) AS id, t.code, t.code_isin AS isin, t.libelle, t.type_titre AS type, t.valeur_nominale AS nominal,
             COALESCE(so.sigle, so.raison_sociale) AS emetteur, o.taux_brut AS taux, o.montant_emis AS emis,
             ${jour('o.date_jouissance', 'jouissance')}, ${jour('o.date_echeance', 'echeance')},
             ma.libelle AS mode, pe.libelle AS periodicite, o.base_calcul_interets AS base
      FROM referentiel.titre t
      LEFT JOIN referentiel.titre_obligataire o ON o.id_titre = t.id
      LEFT JOIN referentiel.liste_valeur ma ON ma.code_domaine = N'MODE_AMORTISSEMENT' AND ma.code = o.mode_amortissement
      LEFT JOIN referentiel.liste_valeur pe ON pe.code_domaine = N'PERIODICITE' AND pe.code = o.periodicite
      LEFT JOIN referentiel.emetteur e ON e.id = t.id_emetteur
      LEFT JOIN referentiel.societe so ON so.id = e.id_societe
      WHERE t.code = @c`);
    const t = r.recordset[0] as {
      id: number; code: string; isin: string | null; libelle: string; type: string; nominal: number | null; emetteur: string | null;
      taux: number | null; emis: number | null; jouissance: string | null; echeance: string | null; mode: string | null;
      periodicite: string | null; base: string | null;
    } | undefined;
    if (!t) throw new ErreurMetier(404, 'TITRE_INCONNU', `Aucun titre de code ${code}.`);
    if (t.type !== 'OBL') throw new ErreurMetier(400, 'PAS_UNE_OBLIGATION', `${t.code} n’est pas une obligation : il n’a pas de tableau d’amortissement.`);

    const versions = (await listerTableaux(ex, t.id)) as unknown as {
      version: number; statut: string; motif: string | null; validePar: string | null; valideLe: Date | null; echeances: Awaited<ReturnType<typeof listerTableaux>>[number]['echeances'];
    }[];
    const trouve = version === null ? versions.find((x) => x.statut === 'VALIDE') : versions.find((x) => x.version === version);
    if (!trouve) {
      throw new ErreurMetier(404, 'TABLEAU_ABSENT', version === null
        ? `${t.code} n’a pas de tableau d’amortissement validé.`
        : `${t.code} n’a pas de version ${version} de son tableau d’amortissement.`);
    }
    const v = trouve;

    const capitalises = v.echeances.some((e) => e.interetsCapitalises > 0);
    const lignes: LigneTableau[] = v.echeances.map((e) => ({
      cellules: [
        String(e.numero), dateFr(e.dateEcheance), PERIODES_TABLEAU[e.typePeriode] ?? e.typePeriode, nombre(e.nombreTitres),
        nombre(e.titresAmortis), nombre(e.valeurNominale), nombre(e.capitalDebut), nombre(e.interets),
        ...(capitalises ? [nombre(e.interetsCapitalises)] : []),
        nombre(e.capitalRembourse), nombre(e.annuite), nombre(e.capitalRestant), e.rembourse || e.utilisee ? 'Oui' : '',
      ],
    }));
    const somme = (f: (e: (typeof v.echeances)[number]) => number) => nombre(v.echeances.reduce((s, e) => s + f(e), 0));
    if (lignes.length) {
      lignes.push({
        style: 'total',
        cellules: [
          'TOTAL', `${v.echeances.length} échéances`, '', '', somme((e) => e.titresAmortis), '', '', somme((e) => e.interets),
          ...(capitalises ? [somme((e) => e.interetsCapitalises)] : []),
          somme((e) => e.capitalRembourse), somme((e) => e.annuite), '', '',
        ],
      });
    }
    const valide = v.validePar ? `, validée par ${v.validePar}${v.valideLe ? ` le ${dateFr(jourDe(new Date(v.valideLe)))}` : ''}` : '';
    const blocs: Bloc[] = [
      {
        type: 'champs',
        champs: [
          ['Titre', `${t.code} - ${t.libelle}`], ['ISIN', t.isin ?? ''], ['Émetteur', t.emetteur ?? ''],
          ['Mode d’amortissement', t.mode ?? ''], ['Périodicité', t.periodicite ?? ''],
          ['Taux brut', t.taux == null ? '' : `${nombre(Number(t.taux), 4)} %`], ['Base de calcul', t.base ? t.base.replace('EXACT', 'Exact').replace('_', '/') : ''],
          ['Date de jouissance', t.jouissance ? dateFr(t.jouissance) : ''], ['Échéance finale', t.echeance ? dateFr(t.echeance) : ''],
          ['Montant émis', t.emis == null ? '' : `${nombre(Number(t.emis))} XAF`],
          ['Valeur nominale', t.nominal == null ? '' : `${nombre(Number(t.nominal))} XAF`],
          ['Version', `${v.version} — ${STATUTS_TABLEAU[v.statut] ?? v.statut}${valide}`],
          ...(v.motif ? [['Motif', v.motif] as [string, string]] : []),
        ],
      },
      { type: 'espace', hauteur: 8 },
      {
        type: 'tableau',
        vide: 'Ce tableau n’a aucune échéance.',
        colonnes: [
          { titre: 'N°', largeur: 0.4, align: 'droite' }, { titre: 'Échéance', largeur: 0.9 }, { titre: 'Période', largeur: 0.9 },
          { titre: 'Titres', largeur: 0.9, align: 'droite' }, { titre: 'Amortis', largeur: 0.8, align: 'droite' },
          { titre: 'Nominal', largeur: 0.8, align: 'droite' }, { titre: 'Capital début', largeur: 1.3, align: 'droite' },
          { titre: 'Intérêts', largeur: 1.2, align: 'droite' },
          ...(capitalises ? [{ titre: 'Dont capitalisés', largeur: 1.1, align: 'droite' as const }] : []),
          { titre: 'Capital remboursé', largeur: 1.3, align: 'droite' }, { titre: 'Annuité', largeur: 1.3, align: 'droite' },
          { titre: 'Capital restant', largeur: 1.3, align: 'droite' }, { titre: 'Payée', largeur: 0.6, align: 'centre' },
        ],
        lignes,
      },
    ];
    const aujourdhui = jourDe(new Date());
    return {
      document: {
        titre: 'Tableau d’amortissement',
        sousTitre: `${t.code} - ${t.libelle}${v.statut === 'VALIDE' ? '' : ` · version ${v.version} ${v.statut === 'BROUILLON' ? 'non validée' : 'remplacée'}`}`,
        arrete: aujourdhui,
        paysage: true,
        blocs,
      },
      idSeance: null,
      dateArrete: aujourdhui,
      parametres: { CodeTitre: t.code, Version: v.version },
      nomFichier: `tableau-amortissement-${t.code.replace(/[^\w.-]+/g, '-')}-v${v.version}.pdf`,
      fige: false,
    };
  },
};

/** États disponibles, par code de reporting.etat ; les autres états de la bibliothèque arrivent avec leurs domaines. */
export const ETATS: Record<string, Etat> = {
  PORTEFEUILLE_TITRE_SITUATION: situation(true),
  PORTEFEUILLE_TITRE_SITUATION_SANS_CMP: situation(false),
  PORTEFEUILLE_TITRE_RELEVE: releve(true),
  PORTEFEUILLE_TITRE_RELEVE_SANS_CMP: releve(false),
  RELEVE_COMPTE_ESPECES: releveEspeces(false),
  RELEVE_COMPTE_ESPECES_SOLDE: releveEspeces(true),
  DROIT_DE_GARDE_FACTURE_CLIENT: factureDroitsGarde,
  RESUME_SEANCE: resumeSeance,
  DIVIDENDE_CLIENT: avisEvenement(['DIVIDENDE'], 'Avis de paiement de dividende', 'avis-dividende'),
  REMBOURSEMENT_ECHEANCE_AVIS: avisEvenement(['REMBOURSEMENT_ECHEANCE'], 'Avis de paiement d’échéance', 'avis-echeance'),
  AVIS_OPERATION_TITRE: avisEvenement(['REMBOURSEMENT_BON', 'ATTRIBUTION_GRATUITE', 'FRACTIONNEMENT'], 'Avis d’opération sur titre', 'avis-ost'),
  AVIS_DEBIT_CREDIT: avisDebitCredit,
  AVIS_MOUVEMENT: avisMouvementTitres,
  AVIS_OPERER: avisOpere,
  FCP_AVIS_OPERER: avisOpereFcp,
  SOUSCRIPTION_CLIENT: avisSouscription,
  AVIS_TRANSFERT_TITRE: avisTransfert,
  AVIS_NANTISSEMENT: avisNantissement,
  AVIS_OUVERTURE_COMPTE: avisOuvertureCompte,
  TABLEAU_AMORTISSEMENT: tableauAmortissement,
  ...ETATS_CLIENTS,
  ...ETATS_ESPACE_CLIENT,
  ...ETATS_INTERNES,
  ...ETATS_COMPTABLES,
  ...ETATS_LABFT,
};

/** Codes des états que ce lecteur n'a pas le droit de voir. */
export const etatsInterdits = (l: Lecteur) =>
  Object.entries(ETATS).filter(([, e]) => e.droit && !l.fonctionnalites?.includes(e.droit)).map(([code]) => code);
