import * as alertesLabFt from '../conformite/alertes.js';
import { requete, sql, type Executant } from '../db.js';
import { enteteEdition, logoEtablissement } from '../editions/entete.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe } from '../noyau/calendrier.js';
import { contient } from '../noyau/recherche.js';
import { exporterDocument } from '../reporting/export.js';
import { dateFr, nombre, rendrePdf, type Bloc, type DocumentEtat } from '../reporting/pdf.js';
import { auditer } from '../securite/depot.js';
import { compteurSuspensOuverts } from '../tenue/suspens.js';
import { listeSqlStatutsTermines } from '../tenue/statuts.js';
import { seanceCourante } from '../tenue/seance.js';
import { jour } from './lecture.js';
import { classeActif, colonnesValorisation, valoriserLignes } from './photographie.js';
import { DERNIERS_PRIX, filtrePerimetre } from './sdb.js';
import { avecLecteur, clientVisible, compteVisible, type Lecteur } from './visibilite.js';

/**
 * Tableau de bord (EXF-111 à EXF-113, EXF-116, RGM-017) : situation consolidée de la société à une date d'arrêté.
 * Le périmètre est celui du Portefeuille SDB et du tableau de bord d'Atlantis (fn_GetPortefeuilleSGIRepartition) : les
 * comptes conservés par la société, hors non dépositaires (RGM-018), espèces comprises. Positions et soldes sont
 * reconstitués des mouvements validés jusqu'à la date d'arrêté, puis valorisés comme le Portefeuille SDB (RGM-073) :
 * une date passée se lit telle qu'elle était, sans dépendre des photographies de clôture, absentes avant la reprise.
 * Segment : retail = client personne physique, institutionnel = personne morale, tant que les segments clients ne
 * sont pas renseignés (Q-98).
 */
export const SEGMENTS = { RETAIL: 'PP', INSTITUTIONNEL: 'PM' } as const;
export type Segment = keyof typeof SEGMENTS;

export interface FiltreTableau {
  date?: string;
  idClient?: number;
  idCompteTitre?: number;
  segment?: Segment;
  devise?: string;
}

const CLASSES: [code: string, libelle: string][] = [
  ['ESPECES', 'Espèces'],
  ['ACTIONS', 'Actions'],
  ['OBLIGATIONS', 'Obligations'],
  ['BONS', 'Bons'],
  ['AUTRES', 'Autres titres'],
];

const arrondi = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * Pourcentages arrondis à `decimales` dont la somme fait exactement 100 (RGM-017) : les centièmes manquants vont aux
 * plus grands restes, de sorte que l'anneau et le tableau affichent les mêmes chiffres.
 */
export function pourcentages(valeurs: number[], decimales = 2): number[] {
  const total = valeurs.reduce((a, b) => a + b, 0);
  if (total === 0) return valeurs.map(() => 0);
  const facteur = 10 ** decimales;
  const bruts = valeurs.map((v) => (v / total) * 100 * facteur);
  const bas = bruts.map(Math.floor);
  let reste = Math.round(100 * facteur) - bas.reduce((a, b) => a + b, 0);
  const ordre = bruts.map((b, i) => [b - bas[i]!, i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of ordre) {
    if (reste <= 0) break;
    bas[i]! += 1;
    reste -= 1;
  }
  return bas.map((b) => b / facteur);
}

/** Comptes du périmètre, visibles du lecteur et retenus par les filtres (CTE `comptes`, colonne id). */
const COMPTES = `comptes AS (
    SELECT ct.id
    FROM tenue.compte_titre ct
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
    LEFT JOIN referentiel.client cl ON cl.id = ct.id_client
    LEFT JOIN referentiel.tiers tr ON tr.id = cl.id_tiers
    WHERE ${filtrePerimetre('CONSERVATION', 'cc')} AND ${compteVisible('ct')}
      AND (@client IS NULL OR ct.id_client = @client)
      AND (@compte IS NULL OR ct.id = @compte)
      AND (@typeTiers IS NULL OR tr.type_tiers = @typeTiers))`;

const preparer = (ex: Executant, l: Lecteur, f: Required<Pick<FiltreTableau, 'date' | 'devise'>> & FiltreTableau) =>
  avecLecteur(requete(ex), l)
    .input('jour', sql.Date, f.date)
    .input('client', sql.BigInt, f.idClient ?? null)
    .input('compte', sql.BigInt, f.idCompteTitre ?? null)
    .input('typeTiers', sql.NVarChar(2), f.segment ? SEGMENTS[f.segment] : null)
    .input('devise', sql.NVarChar(3), f.devise);

async function deviseSysteme(ex: Executant) {
  const r = await requete(ex).query(`SELECT TOP (1) code_devise_systeme AS d FROM referentiel.etablissement`);
  return (r.recordset[0]?.d as string | undefined) ?? 'XAF';
}

/** Date d'arrêté par défaut : la séance ouverte, à défaut la dernière séance, à défaut le jour. */
async function arreteParDefaut(ex: Executant) {
  const { ouverte, derniere } = await seanceCourante(ex);
  return { date: (ouverte ?? derniere)?.dateSeance ?? jourDe(new Date()), seance: ouverte ?? derniere };
}

async function completer(ex: Executant, f: FiltreTableau) {
  const date = f.date ?? (await arreteParDefaut(ex)).date;
  return { ...f, date, devise: f.devise ?? (await deviseSysteme(ex)) };
}

/** Espèces et titres du périmètre à la date d'arrêté ; le détail par compte espèces sert aux soldes débiteurs. */
async function situationBrute(ex: Executant, l: Lecteur, f: Required<Pick<FiltreTableau, 'date' | 'devise'>> & FiltreTableau) {
  const r = await preparer(ex, l, f).query(`
    WITH ${COMPTES},
    pos AS (
      SELECT mt.id_compte_titre, mt.id_titre, SUM(CASE mt.sens WHEN N'CREDIT' THEN mt.quantite ELSE -mt.quantite END) AS quantite
      FROM tenue.mouvement_titre mt
      JOIN tenue.operation o ON o.id = mt.id_operation
      WHERE o.statut = N'VALIDEE' AND o.date_operation <= @jour AND mt.id_compte_titre IN (SELECT id FROM comptes)
      GROUP BY mt.id_compte_titre, mt.id_titre
      HAVING SUM(CASE mt.sens WHEN N'CREDIT' THEN mt.quantite ELSE -mt.quantite END) <> 0)
    SELECT CAST(pos.id_compte_titre AS INT) AS idCompteTitre, CAST(pos.id_titre AS INT) AS idTitre, pos.quantite,
           pos.quantite AS disponible, 0 AS nantie, NULL AS cmp, NULL AS coutAcquisition, ${colonnesValorisation()}
    FROM pos
    JOIN referentiel.titre ti ON ti.id = pos.id_titre
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    ${DERNIERS_PRIX('@jour')}
    WHERE ti.code_devise = @devise;

    WITH ${COMPTES},
    mvt AS (
      SELECT me.id_compte_especes, SUM(CASE me.sens WHEN N'CREDIT' THEN me.montant ELSE -me.montant END) AS solde
      FROM tenue.mouvement_especes me
      JOIN tenue.operation o ON o.id = me.id_operation
      WHERE o.statut = N'VALIDEE' AND o.date_operation <= @jour
      GROUP BY me.id_compte_especes)
    SELECT CAST(ce.id AS INT) AS idCompteEspeces, CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte,
           COALESCE(tr.nom_ou_raison_sociale, ct.intitule) AS titulaire, ISNULL(mvt.solde, 0) AS solde
    FROM tenue.compte_especes ce
    JOIN comptes ON comptes.id = ce.id_compte_titre
    JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
    LEFT JOIN referentiel.client cl ON cl.id = ct.id_client
    LEFT JOIN referentiel.tiers tr ON tr.id = cl.id_tiers
    LEFT JOIN mvt ON mvt.id_compte_especes = ce.id
    WHERE ce.code_devise = @devise;`);
  const [titres, especes] = r.recordsets as unknown as Record<string, unknown>[][];
  const types = new Map(titres!.map((t) => [Number(t.idTitre), t.typeTitre as string]));
  const positions = await valoriserLignes(ex, f.date, titres!);
  const parClasse = new Map<string, number>(CLASSES.map(([c]) => [c, 0]));
  for (const p of positions) {
    const c = classeActif(types.get(p.idTitre) ?? '');
    parClasse.set(c, parClasse.get(c)! + p.valorisation);
  }
  const comptesEspeces = especes!.map((e) => ({
    idCompteTitre: Number(e.idCompteTitre), compte: e.compte as string, titulaire: e.titulaire as string | null, solde: arrondi(Number(e.solde)),
  }));
  const totalEspeces = arrondi(comptesEspeces.reduce((t, e) => t + e.solde, 0));
  parClasse.set('ESPECES', totalEspeces);
  const totalTitres = arrondi(positions.reduce((t, p) => t + p.valorisation, 0));
  return {
    especes: totalEspeces,
    titres: totalTitres,
    globale: arrondi(totalEspeces + totalTitres),
    parClasse,
    comptesEspeces,
    comptesTitres: new Set(positions.map((p) => p.idCompteTitre)).size,
  };
}

/** Libellés des filtres choisis, pour l'en-tête de l'écran et des exports. */
async function libellesFiltres(ex: Executant, f: FiltreTableau) {
  const r = await requete(ex).input('client', sql.BigInt, f.idClient ?? null).input('compte', sql.BigInt, f.idCompteTitre ?? null).query(`
    SELECT (SELECT cl.numero_client + N' — ' + tr.nom_ou_raison_sociale FROM referentiel.client cl
            JOIN referentiel.tiers tr ON tr.id = cl.id_tiers WHERE cl.id = @client) AS client,
           (SELECT ct.numero + ISNULL(N' — ' + COALESCE(tr.nom_ou_raison_sociale, ct.intitule), N'') FROM tenue.compte_titre ct
            LEFT JOIN referentiel.client cl ON cl.id = ct.id_client LEFT JOIN referentiel.tiers tr ON tr.id = cl.id_tiers
            WHERE ct.id = @compte) AS compte`);
  const l = r.recordset[0] as { client: string | null; compte: string | null };
  return {
    client: f.idClient ? l.client : null,
    compte: f.idCompteTitre ? l.compte : null,
    segment: f.segment ? (f.segment === 'RETAIL' ? 'Retail' : 'Institutionnel') : null,
  };
}

/** Ce qui attend un traitement, selon les droits du lecteur (EXF-113) ; les soldes débiteurs sont ceux de l'arrêté. */
async function zoneAlertes(ex: Executant, l: Lecteur) {
  const droits = new Set(l.fonctionnalites ?? []);
  const alertes: { code: string; libelle: string; nombre: number; lien: string | null; detail: string | null }[] = [];

  const r = await avecLecteur(requete(ex), l).query(`
    SELECT COUNT(*) AS n, ${jour('MIN(o.date_operation)', 'plusAncienne')}
    FROM tenue.operation o
    LEFT JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    WHERE o.statut NOT IN (${listeSqlStatutsTermines}) AND (ct.id IS NULL OR ${compteVisible('ct')})`);
  const enAttente = r.recordset[0] as { n: number; plusAncienne: string | null };
  alertes.push({
    code: 'OPERATIONS_EN_ATTENTE', libelle: 'Opérations en attente de validation', nombre: Number(enAttente.n),
    lien: droits.has('SEANCE.CONSULTER') ? '/seances' : null,
    detail: enAttente.plusAncienne ? `La plus ancienne date du ${dateFr(enAttente.plusAncienne)}` : null,
  });
  if (droits.has('COMPTE.SUSPENS.CONSULTER')) {
    const { ouverts } = await compteurSuspensOuverts(ex, l);
    alertes.push({ code: 'SUSPENS', libelle: 'Suspens de rapprochement ouverts', nombre: ouverts, lien: '/suspens', detail: null });
  }
  if (droits.has('CONFORMITE.ALERTES.CONSULTER')) {
    const c = await alertesLabFt.compteurs(ex, l.idUtilisateur);
    alertes.push({
      code: 'CONFORMITE', libelle: 'Alertes de conformité ouvertes', nombre: c.ouvertes, lien: '/conformite/alertes',
      detail: c.aMoi ? `${c.aMoi} qui vous ${c.aMoi > 1 ? 'sont affectées' : 'est affectée'}` : null,
    });
  }
  return alertes;
}

export async function tableauDeBord(ex: Executant, l: Lecteur, filtre: FiltreTableau) {
  const { seance } = await arreteParDefaut(ex);
  const f = await completer(ex, filtre);
  const s = await situationBrute(ex, l, f);
  const lignes = CLASSES.map(([code, libelle]) => ({ code, libelle, valeur: arrondi(s.parClasse.get(code) ?? 0) }))
    .filter((c) => c.code !== 'AUTRES' || c.valeur !== 0);
  const parts = pourcentages(lignes.map((c) => c.valeur));
  const debiteurs = s.comptesEspeces.filter((e) => e.solde < 0).sort((a, b) => a.solde - b.solde);
  const alertes = await zoneAlertes(ex, l);
  alertes.push({
    code: 'SOLDES_DEBITEURS', libelle: 'Soldes espèces débiteurs', nombre: debiteurs.length, lien: null,
    detail: debiteurs.length ? `Total ${nombre(debiteurs.reduce((t, e) => t + e.solde, 0), 2)} ${f.devise} au ${dateFr(f.date)}` : null,
  });
  return {
    arrete: f.date,
    seance: seance ? { date: seance.dateSeance, ouverte: seance.statut === 'OUVERTE' } : null,
    devise: f.devise,
    filtres: await libellesFiltres(ex, f),
    indicateurs: { especes: s.especes, titres: s.titres, globale: s.globale, comptesTitres: s.comptesTitres, comptesEspeces: s.comptesEspeces.length },
    repartition: lignes.map((c, i) => ({ ...c, pourcentage: parts[i]! })),
    soldesDebiteurs: debiteurs.slice(0, 10),
    alertes,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Évolutions (EXF-116)

const finDeMois = (annee: number, mois: number) => new Date(Date.UTC(annee, mois, 0)).toISOString().slice(0, 10);

/** Fins de mois de `debut` à `fin`, puis `fin` elle-même : les points de l'évolution du portefeuille. */
export function datesEvolution(debut: string, fin: string): string[] {
  const dates: string[] = [];
  let [a, m] = [Number(debut.slice(0, 4)), Number(debut.slice(5, 7))];
  for (;;) {
    const d = finDeMois(a, m);
    if (d >= fin) break;
    if (d >= debut) dates.push(d);
    m += 1;
    if (m > 12) [a, m] = [a + 1, 1];
  }
  dates.push(fin);
  return dates;
}

const MOIS_MAX = 36;

async function periode(ex: Executant, filtre: FiltreTableau & { debut?: string; fin?: string }) {
  const f = await completer(ex, { ...filtre, date: filtre.fin ?? filtre.date });
  const fin = f.date;
  const debut = filtre.debut ?? `${Number(fin.slice(0, 4)) - 1}${fin.slice(4, 7)}-01`;
  if (debut > fin) throw new ErreurMetier(400, 'PERIODE_INVALIDE', 'Le début de la période suit sa fin.');
  const mois = (Number(fin.slice(0, 4)) - Number(debut.slice(0, 4))) * 12 + Number(fin.slice(5, 7)) - Number(debut.slice(5, 7));
  if (mois > MOIS_MAX) throw new ErreurMetier(400, 'PERIODE_TROP_LONGUE', `La période est limitée à ${MOIS_MAX} mois.`);
  return { f, debut, fin };
}

/** Valorisation globale en fin de chaque mois de la période, et courtage perçu mois par mois. */
export async function evolution(ex: Executant, l: Lecteur, filtre: FiltreTableau & { debut?: string; fin?: string }) {
  const { f, debut, fin } = await periode(ex, filtre);
  const portefeuille = [];
  for (const date of datesEvolution(debut, fin)) {
    const s = await situationBrute(ex, l, { ...f, date });
    portefeuille.push({ date, especes: s.especes, titres: s.titres, globale: s.globale });
  }
  const r = await preparer(ex, l, f).input('debut', sql.Date, debut).query(`
    WITH ${COMPTES}
    SELECT FORMAT(o.date_operation, 'yyyy-MM') AS mois,
           SUM(CASE me.sens WHEN N'DEBIT' THEN me.montant ELSE -me.montant END) AS courtage, COUNT(DISTINCT o.id) AS operations
    FROM tenue.mouvement_especes me
    JOIN tenue.operation o ON o.id = me.id_operation
    JOIN tenue.compte_especes ce ON ce.id = me.id_compte_especes
    WHERE me.composante = N'COURTAGE' AND o.statut = N'VALIDEE' AND o.date_operation BETWEEN @debut AND @jour
      AND ce.code_devise = @devise AND ce.id_compte_titre IN (SELECT id FROM comptes)
    GROUP BY FORMAT(o.date_operation, 'yyyy-MM')`);
  const parMois = new Map(r.recordset.map((x) => [x.mois as string, { courtage: Number(x.courtage), operations: Number(x.operations) }]));
  const frais = datesEvolution(debut, fin)
    .map((d) => d.slice(0, 7))
    .filter((m, i, t) => t.indexOf(m) === i)
    .map((mois) => ({ mois, courtage: arrondi(parMois.get(mois)?.courtage ?? 0), operations: parMois.get(mois)?.operations ?? 0 }));
  return { debut, fin, devise: f.devise, portefeuille, frais };
}

/** Titres qui ont au moins un cours validé, pour le panneau d'évolution des cours. */
export async function titresCotes(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(ti.id AS INT) AS id, ti.code, ti.libelle, ti.type_titre AS typeTitre, COUNT(*) AS seances,
           (SELECT TOP (1) c2.cours_cloture FROM referentiel.cours_titre c2 JOIN tenue.seance s2 ON s2.id = c2.id_seance
            WHERE c2.id_titre = ti.id AND c2.valide = 1 AND c2.cours_cloture > 0 ORDER BY s2.date_seance DESC) AS dernierCours
    FROM referentiel.cours_titre co JOIN referentiel.titre ti ON ti.id = co.id_titre
    WHERE co.valide = 1 AND co.cours_cloture > 0
    GROUP BY ti.id, ti.code, ti.libelle, ti.type_titre
    ORDER BY ti.type_titre, ti.code`);
  return r.recordset.map((t) => ({
    id: Number(t.id), code: t.code as string, libelle: t.libelle as string, typeTitre: t.typeTitre as string,
    seances: Number(t.seances), dernierCours: Number(t.dernierCours),
  }));
}

/** Cours de clôture validés d'un titre, séance par séance, sur la période. */
export async function coursTitre(ex: Executant, idTitre: number, debut: string, fin: string) {
  const r = await requete(ex).input('t', sql.BigInt, idTitre).input('debut', sql.Date, debut).input('fin', sql.Date, fin).query(`
    SELECT ${jour('s.date_seance', 'date')}, co.cours_cloture AS cours
    FROM referentiel.cours_titre co JOIN tenue.seance s ON s.id = co.id_seance
    WHERE co.id_titre = @t AND co.valide = 1 AND co.cours_cloture > 0 AND s.date_seance BETWEEN @debut AND @fin
    ORDER BY s.date_seance`);
  return r.recordset.map((c) => ({ date: c.date as string, cours: Number(c.cours) }));
}

/** Clients et comptes visibles, pour les filtres « client » et « compte ». */
export async function chercherCibles(ex: Executant, l: Lecteur, recherche: string) {
  const r = await avecLecteur(requete(ex), l).input('motif', sql.NVarChar(200), contient(recherche)).query(`
    SELECT TOP (10) N'CLIENT' AS type, CAST(cl.id AS INT) AS id, cl.numero_client + N' — ' + tr.nom_ou_raison_sociale AS libelle
    FROM referentiel.client cl JOIN referentiel.tiers tr ON tr.id = cl.id_tiers
    WHERE ${clientVisible('cl')} AND (@motif IS NULL OR cl.numero_client LIKE @motif ESCAPE N'\\' OR tr.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\')
    ORDER BY tr.nom_ou_raison_sociale;
    SELECT TOP (10) N'COMPTE' AS type, CAST(ct.id AS INT) AS id, ct.numero + ISNULL(N' — ' + COALESCE(tr.nom_ou_raison_sociale, ct.intitule), N'') AS libelle
    FROM tenue.compte_titre ct
    JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
    LEFT JOIN referentiel.client cl ON cl.id = ct.id_client LEFT JOIN referentiel.tiers tr ON tr.id = cl.id_tiers
    WHERE ${filtrePerimetre('CONSERVATION', 'cc')} AND ${compteVisible('ct')}
      AND (@motif IS NULL OR ct.numero LIKE @motif ESCAPE N'\\' OR tr.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\')
    ORDER BY ct.numero;`);
  const [clients, comptes] = r.recordsets as unknown as { type: 'CLIENT' | 'COMPTE'; id: number; libelle: string }[][];
  return [...clients!, ...comptes!];
}

export async function devises(ex: Executant) {
  const r = await requete(ex).query(`SELECT DISTINCT code_devise AS d FROM tenue.compte_especes ORDER BY code_devise`);
  return r.recordset.map((x) => x.d as string);
}

// ---------------------------------------------------------------------------------------------------------------
// Export PDF et Excel (RGM-017)

export async function exporterTableau(ex: Executant, auteur: Auteur, l: Lecteur, filtre: FiltreTableau, format: 'pdf' | 'xlsx') {
  const t = await tableauDeBord(ex, l, filtre);
  const e = await evolution(ex, l, { ...filtre, fin: t.arrete });
  const d = t.devise;
  const criteres = [
    t.filtres.client && `client ${t.filtres.client}`,
    t.filtres.compte && `compte ${t.filtres.compte}`,
    t.filtres.segment && `segment ${t.filtres.segment}`,
    `devise ${d}`,
  ].filter(Boolean).join(' · ');
  const blocs: Bloc[] = [
    { type: 'champs', champs: [
      ['Espèces', `${nombre(t.indicateurs.especes, 2)} ${d}`],
      ['Valorisation titres', `${nombre(t.indicateurs.titres, 2)} ${d}`],
      ['Valorisation globale', `${nombre(t.indicateurs.globale, 2)} ${d}`],
    ] },
    { type: 'espace', hauteur: 8 },
    { type: 'texte', texte: 'Répartition par classe d’actifs', gras: true },
    { type: 'tableau', colonnes: [
      { titre: 'Classe d’actifs', largeur: 3 }, { titre: `Valeur (${d})`, largeur: 2, align: 'droite' }, { titre: '%', largeur: 1, align: 'droite' },
    ], lignes: [
      ...t.repartition.map((c) => ({ cellules: [c.libelle, nombre(c.valeur, 2), `${nombre(c.pourcentage, 2)} %`] })),
      { cellules: ['TOTAL', nombre(t.indicateurs.globale, 2), '100,00 %'], style: 'total' as const },
    ] },
    { type: 'texte', texte: 'Zone d’alertes', gras: true },
    { type: 'tableau', colonnes: [{ titre: 'Alerte', largeur: 3 }, { titre: 'Nombre', largeur: 1, align: 'droite' }, { titre: 'Détail', largeur: 3 }],
      lignes: t.alertes.map((a) => ({ cellules: [a.libelle, nombre(a.nombre), a.detail ?? ''] })) },
    { type: 'texte', texte: 'Évolution du portefeuille', gras: true },
    { type: 'tableau', colonnes: [
      { titre: 'Date', largeur: 1 }, { titre: 'Espèces', largeur: 2, align: 'droite' }, { titre: 'Titres', largeur: 2, align: 'droite' },
      { titre: 'Globale', largeur: 2, align: 'droite' },
    ], lignes: e.portefeuille.map((p) => ({ cellules: [dateFr(p.date), nombre(p.especes, 2), nombre(p.titres, 2), nombre(p.globale, 2)] })) },
    { type: 'texte', texte: 'Frais de courtage perçus', gras: true },
    { type: 'tableau', colonnes: [{ titre: 'Mois', largeur: 1 }, { titre: 'Opérations', largeur: 1, align: 'droite' }, { titre: `Courtage (${d})`, largeur: 2, align: 'droite' }],
      lignes: [
        ...e.frais.map((m) => ({ cellules: [`${m.mois.slice(5, 7)}/${m.mois.slice(0, 4)}`, nombre(m.operations), nombre(m.courtage, 2)] })),
        { cellules: ['TOTAL', nombre(e.frais.reduce((s, m) => s + m.operations, 0)), nombre(e.frais.reduce((s, m) => s + m.courtage, 0), 2)], style: 'total' as const },
      ] },
  ];
  const document: DocumentEtat = { titre: 'Tableau de bord', sousTitre: `Arrêté au ${dateFr(t.arrete)} — ${criteres}`, arrete: t.arrete, blocs };
  await auditer(ex, {
    idUtilisateur: auteur.id, idConnexion: auteur.idConnexion, action: 'EXPORTER', entite: 'tableau_de_bord',
    detail: { format, arrete: t.arrete, ...filtre },
  });
  const nom = `tableau_de_bord_${t.arrete}`;
  if (format === 'pdf') {
    const entete = await enteteEdition(ex);
    return { nom: `${nom}.pdf`, type: 'application/pdf', contenu: await rendrePdf(document, entete, await logoEtablissement(ex)) };
  }
  const x = exporterDocument(document, {}, 'xlsx');
  return { nom: `${nom}.xlsx`, type: x.type, contenu: x.contenu };
}
