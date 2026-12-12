import { requete, sql } from '../db.js';
import { jourDe } from '../noyau/calendrier.js';
import { valoriserPositions } from '../portefeuille/photographie.js';
import { avecLecteur, compteVisible } from '../portefeuille/visibilite.js';
import { lister as listerTombees } from '../referentiel/tombees.js';
import { journalMouvements } from '../tenue/editionsEspeces.js';
import type { Parametres, Production } from './etats.js';
import { dateRequise, n, periode, s, type Etat } from './etatsClients.js';
import { dateFr, nombre, type Bloc, type Colonne, type LigneTableau } from './pdf.js';

/**
 * Rapports internes (EXF-263) : positions par titre pour le contrôle des risques, échéancier des coupons et
 * remboursements à venir, journal des opérations et soldes espèces pour la comptabilité, opérations sensibles,
 * KYC expirés, suspens de rapprochement et leur ancienneté. Destinés au back office et à la conformité : ils suivent
 * le périmètre de visibilité du lecteur (comptes sensibles, agences), sauf l'échéancier, qui décrit des titres.
 */

const aujourdhui = () => jourDe(new Date());

const dateOu = (p: Parametres, nom: string, libelle: string) =>
  p[nom]?.trim() ? dateRequise(p, nom, libelle) : aujourdhui();

/** Document à plusieurs blocs : une table, puis une table de synthèse sous un titre. */
function production(
  titre: string,
  sousTitre: string,
  blocs: Bloc[],
  nomFichier: string,
  parametres: Record<string, string | number> = {},
): Production {
  const arrete = aujourdhui();
  return {
    document: { titre, sousTitre, arrete, paysage: true, blocs },
    idSeance: null,
    dateArrete: arrete,
    parametres,
    nomFichier,
    fige: false,
  };
}

const enTableau = (colonnes: Colonne[], lignes: LigneTableau[]): Bloc =>
  ({ type: 'tableau', colonnes, lignes, vide: 'Aucun enregistrement ne correspond aux critères.' });

// ---------------------------------------------------------------------------------------------------------------
// Positions par titre : contrôle des risques (PORTEFEUILLE)

const positionsParTitre: Etat = {
  async produire(ex, l, p) {
    const ref = dateOu(p, 'DateReference', 'Date de référence');
    const visibles = await avecLecteur(requete(ex), l).query(
      `SELECT CAST(ct.id AS INT) AS id FROM tenue.compte_titre ct WHERE ${compteVisible('ct')}`,
    );
    const ids = new Set(visibles.recordset.map((x) => Number(x.id)));
    const positions = (await valoriserPositions(ex, ref)).filter((x) => ids.has(x.idCompteTitre));
    const titres = await requete(ex).query(`SELECT CAST(id AS INT) AS id, code, libelle FROM referentiel.titre`);
    const nomDe = new Map(titres.recordset.map((t) => [Number(t.id), t]));

    const agregats = new Map<number, { porteurs: Set<number>; quantite: number; nantie: number; cours: number; valorisation: number; interets: number }>();
    for (const x of positions) {
      const a = agregats.get(x.idTitre) ?? { porteurs: new Set<number>(), quantite: 0, nantie: 0, cours: x.cours, valorisation: 0, interets: 0 };
      a.porteurs.add(x.idCompteTitre);
      a.quantite += x.quantite;
      a.nantie += x.nantie;
      a.valorisation += x.valorisation;
      a.interets += x.interets;
      agregats.set(x.idTitre, a);
    }
    const total = [...agregats.values()].reduce((t, a) => t + a.valorisation, 0);
    const lignes: LigneTableau[] = [...agregats.entries()]
      .sort(([, a], [, b]) => b.valorisation - a.valorisation)
      .map(([id, a]) => ({
        cellules: [
          s(nomDe.get(id)?.code), s(nomDe.get(id)?.libelle), n(a.porteurs.size), n(a.quantite), n(a.nantie),
          n(a.cours, 2), n(a.interets), n(a.valorisation), total ? `${nombre((a.valorisation / total) * 100, 2)} %` : '0 %',
        ],
      }));
    if (lignes.length) {
      const interets = [...agregats.values()].reduce((t, a) => t + a.interets, 0);
      const porteurs = new Set(positions.map((x) => x.idCompteTitre)).size;
      lignes.push({ cellules: ['TOTAL', `${nombre(agregats.size)} titres`, n(porteurs), '', '', '', n(interets), n(total), '100 %'], style: 'total' });
    }
    return production(
      'Positions par titre — contrôle des risques',
      `Valorisation au ${dateFr(ref)} au dernier cours validé`,
      [enTableau([
        { titre: 'Code', largeur: 1.1 }, { titre: 'Titre', largeur: 2.6 }, { titre: 'Porteurs', largeur: 0.8, align: 'droite' },
        { titre: 'Quantité', largeur: 1.1, align: 'droite' }, { titre: 'Nantie', largeur: 0.9, align: 'droite' },
        { titre: 'Cours', largeur: 1, align: 'droite' }, { titre: 'Intérêts courus', largeur: 1.2, align: 'droite' },
        { titre: 'Valorisation (XAF)', largeur: 1.5, align: 'droite' }, { titre: 'Part', largeur: 0.8, align: 'droite' },
      ], lignes)],
      'positions-par-titre-risque.pdf',
      { DateReference: ref },
    );
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Échéancier des coupons et remboursements à venir (INSTRUMENTS_FINANCIERS)

const echeancierCoupons: Etat = {
  async produire(ex, _l, p) {
    const { debut, fin } = periode(p);
    const l = await listerTombees(ex, { du: debut, au: fin });
    const lignes: LigneTableau[] = l.lignes.map((t) => ({
      cellules: [
        dateFr(t.dateEcheance), s(t.titre), s(t.titreLibelle), n(t.numero), n(t.nombreTitres),
        n(t.interets), n(t.capitalRembourse), n(t.annuite), n(t.capitalRestant),
      ],
    }));
    if (lignes.length) {
      lignes.push({
        cellules: ['TOTAL', `${nombre(l.totaux.nombre)} tombées`, '', '', '', n(l.totaux.interets), n(l.totaux.capitalRembourse), n(l.totaux.annuite), ''],
        style: 'total',
      });
    }
    return production(
      'Échéancier des coupons et remboursements',
      `Du ${dateFr(debut)} au ${dateFr(fin)} · tombées des tableaux d’amortissement validés`,
      [enTableau([
        { titre: 'Date', largeur: 0.9 }, { titre: 'Titre', largeur: 1.2 }, { titre: 'Libellé', largeur: 2.6 },
        { titre: 'N°', largeur: 0.5, align: 'droite' }, { titre: 'Titres', largeur: 0.9, align: 'droite' },
        { titre: 'Intérêts (XAF)', largeur: 1.2, align: 'droite' }, { titre: 'Capital (XAF)', largeur: 1.3, align: 'droite' },
        { titre: 'Annuité (XAF)', largeur: 1.3, align: 'droite' }, { titre: 'Capital restant', largeur: 1.3, align: 'droite' },
      ], lignes)],
      `echeancier-coupons-${debut}-${fin}.pdf`,
      { DateDebut: debut, DateFin: fin },
    );
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Journal des opérations et soldes espèces, pour la comptabilité (MOUVEMENTS)

const journalComptable: Etat = {
  async produire(ex, l, p) {
    const { debut, fin } = periode(p);
    const j = await journalMouvements(ex, l, { du: debut, au: fin });
    const lignes: LigneTableau[] = j.lignes.map((x) => ({
      cellules: [
        dateFr(x.dateOperation), x.numero, `${x.compte} · ${s(x.client)}`, `${x.typeLibelle}${x.libelle ? ` — ${x.libelle}` : ''}`,
        x.sens === 'DEBIT' ? n(x.montant) : '', x.sens === 'CREDIT' ? n(x.montant) : '', s(x.pieceComptable),
      ],
    }));
    if (lignes.length) {
      lignes.push({
        cellules: ['TOTAL', `${nombre(j.totaux.nombre)} mouvements`, '', '', n(j.totaux.debit), n(j.totaux.credit), ''],
        style: 'total',
      });
    }
    const soldes = await avecLecteur(requete(ex), l).query(`
      SELECT ce.code_devise AS devise, COUNT(*) AS nb, SUM(ISNULL(se.solde, 0)) AS solde,
             SUM(ISNULL(se.montant_disponible, 0)) AS disponible, SUM(ISNULL(se.montant_bloque, 0)) AS bloque
      FROM tenue.compte_especes ce
      JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
      LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
      WHERE ${compteVisible('ct')}
      GROUP BY ce.code_devise ORDER BY ce.code_devise`);
    const lignesSoldes: LigneTableau[] = soldes.recordset.map((x) => ({
      cellules: [s(x.devise), n(x.nb), n(x.solde), n(x.disponible), n(x.bloque)],
    }));
    return production(
      'Journal des opérations et soldes espèces',
      `Mouvements validés du ${dateFr(debut)} au ${dateFr(fin)} · soldes à la date d’édition`,
      [
        enTableau([
          { titre: 'Date', largeur: 0.9 }, { titre: 'N°', largeur: 1.1 }, { titre: 'Compte · client', largeur: 2.2 },
          { titre: 'Opération', largeur: 2.6 }, { titre: 'Débit', largeur: 1.1, align: 'droite' },
          { titre: 'Crédit', largeur: 1.1, align: 'droite' }, { titre: 'Écriture', largeur: 1.1 },
        ], lignes),
        { type: 'espace', hauteur: 14 },
        { type: 'texte', texte: 'Soldes des comptes espèces', gras: true },
        enTableau([
          { titre: 'Devise', largeur: 0.8 }, { titre: 'Comptes', largeur: 0.9, align: 'droite' },
          { titre: 'Solde', largeur: 1.5, align: 'droite' }, { titre: 'Disponible', largeur: 1.5, align: 'droite' },
          { titre: 'Bloqué', largeur: 1.5, align: 'droite' },
        ], lignesSoldes),
      ],
      `journal-operations-soldes-${debut}-${fin}.pdf`,
      { DateDebut: debut, DateFin: fin },
    );
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Opérations sensibles (ETATS_REGLEMENTAIRES) : validées sur un compte sensible ou forcées

const operationsSensibles: Etat = {
  async produire(ex, l, p) {
    const { debut, fin } = periode(p);
    const r = await avecLecteur(requete(ex), l).input('du', sql.Date, debut).input('au', sql.Date, fin).query(`
      SELECT CONVERT(CHAR(10), o.date_operation, 23) AS dt, o.numero, ct.numero AS compte, t.nom_ou_raison_sociale AS client,
             ty.libelle AS typeLibelle, o.montant_net AS montant,
             CASE WHEN ct.compte_sensible = 1 THEN N'Compte sensible' ELSE N'' END AS sensible,
             CASE WHEN o.force = 1 THEN N'Forcée' ELSE N'' END AS forcee,
             uf.login AS forcePar, o.motif_forcage AS motif
      FROM tenue.operation o
      JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
      JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN securite.utilisateur uf ON uf.id = o.force_par
      WHERE o.statut = N'VALIDEE' AND o.date_operation BETWEEN @du AND @au
        AND (ct.compte_sensible = 1 OR o.force = 1)
        AND ${compteVisible('ct')}
      ORDER BY o.date_operation, o.numero`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [
        dateFr(s(x.dt)), s(x.numero), s(x.compte), s(x.client), s(x.typeLibelle),
        [s(x.sensible), s(x.forcee)].filter(Boolean).join(' · '), s(x.forcePar), s(x.motif), n(x.montant),
      ],
    }));
    if (lignes.length) {
      const tot = r.recordset.reduce((a, x) => a + Number(x.montant ?? 0), 0);
      lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} opérations`, '', '', '', '', '', '', n(tot)], style: 'total' });
    }
    return production(
      'Opérations sensibles',
      `Opérations validées du ${dateFr(debut)} au ${dateFr(fin)} sur comptes sensibles ou forcées`,
      [enTableau([
        { titre: 'Date', largeur: 0.9 }, { titre: 'N°', largeur: 1.1 }, { titre: 'Compte', largeur: 1 },
        { titre: 'Client', largeur: 2 }, { titre: 'Opération', largeur: 1.8 }, { titre: 'Motif de signalement', largeur: 1.6 },
        { titre: 'Forcé par', largeur: 1 }, { titre: 'Motif de forçage', largeur: 1.8 },
        { titre: 'Montant net (XAF)', largeur: 1.2, align: 'droite' },
      ], lignes)],
      `operations-sensibles-${debut}-${fin}.pdf`,
      { DateDebut: debut, DateFin: fin },
    );
  },
};

// ---------------------------------------------------------------------------------------------------------------
// KYC expirés (ETATS_REGLEMENTAIRES) : clients dont la dernière revue a dépassé sa prochaine échéance, ou jamais revus

const kycExpires: Etat = {
  async produire(ex, l, p) {
    const ref = dateOu(p, 'DateReference', 'Date de référence');
    const r = await avecLecteur(requete(ex), l).input('ref', sql.Date, ref).query(`
      SELECT c.numero_client AS num, t.nom_ou_raison_sociale AS client,
             CONVERT(CHAR(10), rv.date_revue, 23) AS derniereRevue, CONVERT(CHAR(10), rv.prochaine_revue, 23) AS prochaine,
             rv.resultat
      FROM referentiel.client c
      JOIN referentiel.tiers t ON t.id = c.id_tiers
      OUTER APPLY (SELECT TOP (1) r.date_revue, r.prochaine_revue, r.resultat
                   FROM conformite.revue_kyc r WHERE r.id_client = c.id ORDER BY r.date_revue DESC, r.id DESC) rv
      WHERE EXISTS (SELECT 1 FROM tenue.compte_titre ct WHERE ct.id_client = c.id AND ${compteVisible('ct')})
        AND (rv.date_revue IS NULL OR rv.prochaine_revue < @ref)
      ORDER BY rv.prochaine_revue, t.nom_ou_raison_sociale`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [
        s(x.num), s(x.client), dateFr(s(x.derniereRevue)) || 'Aucune', dateFr(s(x.prochaine)) || '—',
        s(x.resultat) || '—', x.derniereRevue ? 'Revue échue' : 'Jamais revu',
      ],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} clients`, '', '', '', ''], style: 'total' });
    return production(
      'KYC expirés',
      `Clients dont la revue n’est plus à jour au ${dateFr(ref)}`,
      [enTableau([
        { titre: 'N° Client', largeur: 1 }, { titre: 'Client', largeur: 2.8 }, { titre: 'Dernière revue', largeur: 1.1 },
        { titre: 'Prochaine revue', largeur: 1.1 }, { titre: 'Résultat', largeur: 1.2 }, { titre: 'Situation', largeur: 1.2 },
      ], lignes)],
      `kyc-expires-${ref}.pdf`,
      { DateReference: ref },
    );
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Suspens de rapprochement et leur ancienneté (PORTEFEUILLE)

const TRANCHES = [
  { libelle: 'Moins de 30 jours', min: 0, max: 29 },
  { libelle: 'De 30 à 89 jours', min: 30, max: 89 },
  { libelle: 'De 90 jours et plus', min: 90, max: Number.MAX_SAFE_INTEGER },
];

const suspensAnciennete: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT CONVERT(CHAR(10), v.date_origine, 23) AS dateOrigine, v.origine, ct.numero AS compte, ti.code AS titre,
             v.ecart_quantite AS ecartQuantite, v.ecart_montant AS ecartMontant, v.anciennete_jours AS anciennete
      FROM tenue.v_rapprochement_suspens_anciennete v
      JOIN tenue.compte_titre ct ON ct.id = COALESCE(v.id_compte_titre,
           (SELECT ce.id_compte_titre FROM tenue.compte_especes ce WHERE ce.id = v.id_compte_especes))
      LEFT JOIN referentiel.titre ti ON ti.id = v.id_titre
      WHERE v.statut = N'OUVERT' AND ${compteVisible('ct')}
      ORDER BY v.anciennete_jours DESC, v.id_rapprochement_suspens`);
    const suspens = r.recordset.map((x) => ({
      dateOrigine: s(x.dateOrigine), origine: s(x.origine), compte: s(x.compte), titre: s(x.titre),
      ecartQuantite: Number(x.ecartQuantite ?? 0), ecartMontant: Number(x.ecartMontant ?? 0), anciennete: Number(x.anciennete ?? 0),
    }));
    const lignes: LigneTableau[] = suspens.map((x) => ({
      cellules: [
        dateFr(x.dateOrigine), x.origine, x.compte, x.titre, n(x.ecartQuantite), n(x.ecartMontant), n(x.anciennete),
      ],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} suspens ouverts`, '', '', '', '', ''], style: 'total' });
    const parTranche: LigneTableau[] = TRANCHES.map((t) => {
      const dans = suspens.filter((x) => x.anciennete >= t.min && x.anciennete <= t.max);
      return { cellules: [t.libelle, n(dans.length), n(dans.reduce((a, x) => a + Math.abs(x.ecartMontant), 0))] };
    });
    return production(
      'Suspens de rapprochement et ancienneté',
      `Suspens ouverts au ${dateFr(aujourdhui())}, du plus ancien au plus récent`,
      [
        enTableau([
          { titre: 'Date d’origine', largeur: 1.1 }, { titre: 'Origine', largeur: 1.4 }, { titre: 'Compte', largeur: 1.1 },
          { titre: 'Titre', largeur: 1.1 }, { titre: 'Écart quantité', largeur: 1.1, align: 'droite' },
          { titre: 'Écart montant (XAF)', largeur: 1.4, align: 'droite' }, { titre: 'Ancienneté (jours)', largeur: 1.2, align: 'droite' },
        ], lignes),
        { type: 'espace', hauteur: 14 },
        { type: 'texte', texte: 'Synthèse par ancienneté', gras: true },
        enTableau([
          { titre: 'Ancienneté', largeur: 2 }, { titre: 'Suspens', largeur: 1, align: 'droite' },
          { titre: 'Écarts absolus (XAF)', largeur: 1.5, align: 'droite' },
        ], parTranche),
      ],
      'suspens-anciennete.pdf',
    );
  },
};

export const ETATS_INTERNES: Record<string, Etat> = {
  POSITIONS_PAR_TITRE_RISQUE: positionsParTitre,
  ECHEANCIER_COUPONS_A_VENIR: echeancierCoupons,
  JOURNAL_OPERATIONS_COMPTABLE: journalComptable,
  OPERATIONS_SENSIBLES: operationsSensibles,
  KYC_EXPIRES: kycExpires,
  SUSPENS_ANCIENNETE: suspensAnciennete,
};