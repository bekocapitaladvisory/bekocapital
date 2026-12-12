import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import { jourDe } from '../noyau/calendrier.js';
import { jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import type { Parametres, Production } from './etats.js';
import { dateFr, nombre, type Bloc, type Colonne, type LigneTableau } from './pdf.js';

/**
 * États du domaine Clients (EXF-261) : répertoire, porteurs par titre et dépositaire, comptes sans titre,
 * situation des comptes espèces, comptes sans activité, comptes dormants, ouvertures par période, par pays,
 * par zone, contacts, modifications, accès bourse en ligne, situation clientèle, PPE, balance tiers,
 * pièces expirées, par apporteur d'affaires.
 */

export interface Etat {
  produire(ex: Executant, l: Lecteur, p: Parametres): Promise<Production>;
  /** Droit exigé en plus de celui de la bibliothèque : sans lui, l'état et ses éditions sont invisibles. */
  droit?: string;
}

export const dateRequise = (p: Parametres, nom: string, libelle: string) => {
  const v = p[nom]?.trim();
  if (!v) throw new ErreurMetier(400, 'PARAMETRE_REQUIS', `Renseignez « ${libelle} ».`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ErreurMetier(400, 'PARAMETRE_INVALIDE', `« ${libelle} » n’est pas une date.`);
  return v;
};

export const periode = (p: Parametres) => {
  const debut = dateRequise(p, 'DateDebut', 'Date début');
  const fin = dateRequise(p, 'DateFin', 'Date fin');
  if (debut > fin) throw new ErreurMetier(400, 'PARAMETRE_INVALIDE', 'La date de début suit la date de fin.');
  return { debut, fin };
};

const entierRequis = (p: Parametres, nom: string, libelle: string, defaut?: number) => {
  const brut = p[nom]?.trim();
  if (!brut && defaut !== undefined) return defaut;
  const n = Number(brut);
  if (!Number.isInteger(n) || n <= 0 || n > 1200) {
    throw new ErreurMetier(400, 'PARAMETRE_INVALIDE', `« ${libelle} » doit être un entier positif.`);
  }
  return n;
};

export const PERIODICITES: Record<string, string> = {
  A_L_EXECUTION: 'À chaque opération', ANNUELLE: 'Annuelle', SEMESTRIELLE: 'Semestrielle', TRIMESTRIELLE: 'Trimestrielle', MENSUELLE: 'Mensuelle',
};

export const s = (v: unknown) => (v == null ? '' : String(v));
export const n = (v: unknown, dec = 0) => nombre(Number(v ?? 0), dec);

export const tableau = (
  titre: string,
  sousTitre: string,
  colonnes: Colonne[],
  lignes: LigneTableau[],
  nomFichier: string,
  parametres: Record<string, string | number> = {},
  note?: string,
  paysage = true,
): Production => {
  const blocs: Bloc[] = [
    lignes.length
      ? { type: 'tableau', colonnes, lignes }
      : { type: 'texte', texte: 'Aucun enregistrement ne correspond aux critères.', discret: true },
  ];
  if (note) blocs.push({ type: 'texte', texte: note, discret: true, taille: 7.5 });
  const dateArrete = jourDe(new Date());
  return {
    document: { titre, sousTitre, arrete: dateArrete, paysage, blocs },
    idSeance: null,
    dateArrete,
    parametres,
    nomFichier,
    fige: false,
  };
};

// ---------------------------------------------------------------------------------------------------------------

const clientsListe: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT c.numero_client AS num, t.nom_ou_raison_sociale AS nom, tc.libelle AS typeClient,
             p.libelle AS pays, COALESCE(c.zone, p.zone) AS zone, c.statut,
             COUNT(DISTINCT ct.id) AS nbComptes
      FROM referentiel.client c
      JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN referentiel.type_client tc ON tc.id = c.id_type_client
      LEFT JOIN referentiel.pays p ON p.id = c.id_pays_residence
      LEFT JOIN tenue.compte_titre ct ON ct.id_client = c.id AND ${compteVisible('ct')}
      WHERE EXISTS (SELECT 1 FROM tenue.compte_titre ct2 WHERE ct2.id_client = c.id AND ${compteVisible('ct2')})
      GROUP BY c.numero_client, t.nom_ou_raison_sociale, tc.libelle, p.libelle, COALESCE(c.zone, p.zone), c.statut
      ORDER BY t.nom_ou_raison_sociale`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.num), s(x.nom), s(x.typeClient), s(x.pays), s(x.zone), s(x.statut), n(x.nbComptes)],
    }));
    if (lignes.length) {
      const totalComptes = r.recordset.reduce((acc, x) => acc + Number(x.nbComptes), 0);
      lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} clients`, '', '', '', '', nombre(totalComptes)], style: 'total' });
    }
    return tableau(
      'Liste des clients',
      `Arrêté au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'N° Client', largeur: 1.1 }, { titre: 'Nom / Raison sociale', largeur: 2.6 }, { titre: 'Type', largeur: 1.3 },
        { titre: 'Pays', largeur: 1.2 }, { titre: 'Zone', largeur: 0.9 }, { titre: 'Statut', largeur: 0.9 },
        { titre: 'Comptes', largeur: 0.7, align: 'droite' },
      ],
      lignes,
      'clients-liste.pdf',
    );
  },
};

const clientsParTitre: Etat = {
  async produire(ex, l, p) {
    const code = p.CodeTitre?.trim() || null;
    const r = await avecLecteur(requete(ex), l).input('code', sql.NVarChar(64), code).query(`
      SELECT ti.code AS titre, ti.libelle AS titreLibelle, ct.numero AS compte, t.nom_ou_raison_sociale AS client,
             po.quantite, po.quantite_nantie AS nantie, po.cmp, po.cout_acquisition AS cout
      FROM tenue.position po
      JOIN referentiel.titre ti ON ti.id = po.id_titre
      JOIN tenue.compte_titre ct ON ct.id = po.id_compte_titre
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE po.quantite > 0 AND ${compteVisible('ct')} AND (@code IS NULL OR ti.code = @code)
      ORDER BY ti.code, ct.numero`);
    const lignes: LigneTableau[] = [];
    let courant = '';
    let qteGrp = 0;
    let coutGrp = 0;
    let qteTot = 0;
    let coutTot = 0;
    const clore = () => {
      if (!courant) return;
      lignes.push({ cellules: ['', `Sous-total ${courant}`, n(qteGrp), '', '', n(coutGrp)], style: 'total' });
      qteGrp = 0;
      coutGrp = 0;
    };
    for (const x of r.recordset) {
      const t = s(x.titre);
      if (t !== courant) {
        clore();
        courant = t;
        lignes.push({ cellules: [`${t} — ${s(x.titreLibelle)}`, '', '', '', '', ''], style: 'rubrique' });
      }
      const q = Number(x.quantite);
      const c = Number(x.cout ?? 0);
      qteGrp += q;
      coutGrp += c;
      qteTot += q;
      coutTot += c;
      lignes.push({ cellules: [s(x.compte), s(x.client), n(q), n(x.nantie), n(x.cmp, 2), n(c)] });
    }
    clore();
    if (r.recordset.length) {
      lignes.push({ cellules: ['TOTAL', `${nombre(r.recordset.length)} positions`, n(qteTot), '', '', n(coutTot)], style: 'total' });
    }
    return tableau(
      'État des clients par titre',
      code ? `Titre ${code} · au ${dateFr(jourDe(new Date()))}` : `Tous titres · au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'Compte', largeur: 1.2 }, { titre: 'Client', largeur: 2.5 },
        { titre: 'Quantité', largeur: 1, align: 'droite' }, { titre: 'Nantie', largeur: 0.9, align: 'droite' },
        { titre: 'CMP', largeur: 1, align: 'droite' }, { titre: 'Coût acquisition (XAF)', largeur: 1.4, align: 'droite' },
      ],
      lignes,
      code ? `clients-par-titre-${code}.pdf` : 'clients-par-titre.pdf',
      code ? { CodeTitre: code } : {},
    );
  },
};

const clientsParTitreDepositaire: Etat = {
  async produire(ex, l, p) {
    const code = p.CodeTitre?.trim() || null;
    const r = await avecLecteur(requete(ex), l).input('code', sql.NVarChar(64), code).query(`
      SELECT COALESCE(cd.code, N'NON_RENSEIGNE') AS dep, COALESCE(cd.libelle, N'Sans compte dépositaire') AS depLib,
             ti.code AS titre, ct.numero AS compte, t.nom_ou_raison_sociale AS client, po.quantite, po.cout_acquisition AS cout
      FROM tenue.position po
      JOIN referentiel.titre ti ON ti.id = po.id_titre
      JOIN tenue.compte_titre ct ON ct.id = po.id_compte_titre
      LEFT JOIN tenue.compte_depositaire cd ON cd.id = ct.id_compte_depositaire
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE po.quantite > 0 AND ${compteVisible('ct')} AND (@code IS NULL OR ti.code = @code)
      ORDER BY dep, ti.code, ct.numero`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [`${s(x.dep)} — ${s(x.depLib)}`, s(x.titre), s(x.compte), s(x.client), n(x.quantite), n(x.cout)],
    }));
    if (lignes.length) {
      const q = r.recordset.reduce((a, x) => a + Number(x.quantite), 0);
      const c = r.recordset.reduce((a, x) => a + Number(x.cout ?? 0), 0);
      lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} lignes`, '', '', n(q), n(c)], style: 'total' });
    }
    return tableau(
      'Clients par titre et compte dépositaire',
      code ? `Titre ${code} · au ${dateFr(jourDe(new Date()))}` : `Au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'Compte dépositaire', largeur: 1.8 }, { titre: 'Titre', largeur: 1.2 }, { titre: 'Compte', largeur: 1.1 },
        { titre: 'Client', largeur: 2.2 }, { titre: 'Quantité', largeur: 0.9, align: 'droite' },
        { titre: 'Coût (XAF)', largeur: 1.3, align: 'droite' },
      ],
      lignes,
      'clients-par-titre-depositaire.pdf',
      code ? { CodeTitre: code } : {},
    );
  },
};

const comptesSansTitre: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT ct.numero, t.nom_ou_raison_sociale AS client, cc.libelle AS categorie,
             ${jour('ct.date_ouverture', 'dateOuverture')}, ISNULL(se.solde, 0) AS solde
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
      LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
      WHERE ct.statut = N'OPERATIONNEL' AND ${compteVisible('ct')}
        AND NOT EXISTS (SELECT 1 FROM tenue.position po WHERE po.id_compte_titre = ct.id AND po.quantite > 0)
      ORDER BY ct.numero`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.numero), s(x.client), s(x.categorie), dateFr(s(x.dateOuverture)), n(x.solde)],
    }));
    if (lignes.length) {
      const tot = r.recordset.reduce((a, x) => a + Number(x.solde), 0);
      lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} comptes`, '', '', n(tot)], style: 'total' });
    }
    return tableau(
      'Comptes sans titre',
      `Comptes opérationnels sans position titre · au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'Compte', largeur: 1.2 }, { titre: 'Client', largeur: 2.6 }, { titre: 'Catégorie', largeur: 1.5 },
        { titre: 'Ouvert le', largeur: 1 }, { titre: 'Solde espèces (XAF)', largeur: 1.4, align: 'droite' },
      ],
      lignes,
      'comptes-sans-titre.pdf',
      {},
      undefined,
      false,
    );
  },
};

const situationComptesEspeces: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT ce.numero AS numEspeces, ct.numero AS compte, t.nom_ou_raison_sociale AS client, ce.code_devise AS devise,
             ISNULL(se.solde, 0) AS solde, ISNULL(se.montant_disponible, 0) AS disponible, ISNULL(se.montant_bloque, 0) AS bloque, ce.statut
      FROM tenue.compte_especes ce
      JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
      WHERE ${compteVisible('ct')}
      ORDER BY ct.numero, ce.code_devise`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.compte), s(x.client), s(x.devise), s(x.statut), n(x.solde), n(x.disponible), n(x.bloque)],
    }));
    if (lignes.length) {
      const sum = (k: string) => r.recordset.reduce((a, x) => a + Number(x[k] ?? 0), 0);
      lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} comptes`, '', '', n(sum('solde')), n(sum('disponible')), n(sum('bloque'))], style: 'total' });
    }
    return tableau(
      'Situation des comptes espèces',
      `Au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'Compte', largeur: 1.1 }, { titre: 'Client', largeur: 2.5 }, { titre: 'Dev.', largeur: 0.5 }, { titre: 'Statut', largeur: 0.9 },
        { titre: 'Solde', largeur: 1.3, align: 'droite' }, { titre: 'Disponible', largeur: 1.3, align: 'droite' },
        { titre: 'Bloqué', largeur: 1.1, align: 'droite' },
      ],
      lignes,
      'situation-comptes-especes.pdf',
    );
  },
};

const comptesSansActivite: Etat = {
  async produire(ex, l, p) {
    const { debut, fin } = periode(p);
    const r = await avecLecteur(requete(ex), l).input('du', sql.Date, debut).input('au', sql.Date, fin).query(`
      SELECT ct.numero, t.nom_ou_raison_sociale AS client, cc.libelle AS categorie,
             ${jour('ct.date_ouverture', 'dateOuverture')},
             (SELECT CONVERT(CHAR(10), MAX(o.date_operation), 23) FROM tenue.operation o WHERE o.id_compte_titre = ct.id AND o.statut = N'VALIDEE') AS derniereOp
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE ct.statut = N'OPERATIONNEL' AND ${compteVisible('ct')}
        AND NOT EXISTS (
          SELECT 1 FROM tenue.operation o
          WHERE o.id_compte_titre = ct.id AND o.statut = N'VALIDEE' AND o.date_operation BETWEEN @du AND @au
        )
      ORDER BY ct.numero`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.numero), s(x.client), s(x.categorie), dateFr(s(x.dateOuverture)), dateFr(s(x.derniereOp)) || 'Aucune'],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} comptes sans activité`, '', '', ''], style: 'total' });
    return tableau(
      'Comptes sans activité',
      `Du ${dateFr(debut)} au ${dateFr(fin)}`,
      [
        { titre: 'Compte', largeur: 1.2 }, { titre: 'Client', largeur: 2.6 }, { titre: 'Catégorie', largeur: 1.4 },
        { titre: 'Ouvert le', largeur: 1 }, { titre: 'Dernière opération', largeur: 1.2 },
      ],
      lignes,
      `comptes-sans-activite-${debut}-${fin}.pdf`,
      { DateDebut: debut, DateFin: fin },
      undefined,
      false,
    );
  },
};

const comptesDormants: Etat = {
  async produire(ex, l, p) {
    const mois = entierRequis(p, 'Mois', 'Inactivité (mois)', 12);
    const auj = jourDe(new Date());
    const r = await avecLecteur(requete(ex), l).input('mois', sql.Int, mois).input('auj', sql.Date, auj).query(`
      WITH d AS (
        SELECT id_compte_titre, MAX(date_operation) AS derniere FROM tenue.operation WHERE statut = N'VALIDEE' GROUP BY id_compte_titre
      )
      SELECT ct.numero, t.nom_ou_raison_sociale AS client, ${jour('ct.date_ouverture', 'dateOuverture')},
             ${jour('d.derniere', 'derniereOp')}, ISNULL(se.solde, 0) AS solde
      FROM tenue.compte_titre ct
      LEFT JOIN d ON d.id_compte_titre = ct.id
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
      LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
      WHERE ct.statut = N'OPERATIONNEL' AND ${compteVisible('ct')}
        AND COALESCE(d.derniere, ct.date_ouverture, CAST(ct.cree_le AS DATE)) <= DATEADD(MONTH, -@mois, @auj)
      ORDER BY COALESCE(d.derniere, ct.date_ouverture), ct.numero`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.numero), s(x.client), dateFr(s(x.dateOuverture)), dateFr(s(x.derniereOp)) || 'Aucune', n(x.solde)],
    }));
    if (lignes.length) {
      const tot = r.recordset.reduce((a, x) => a + Number(x.solde), 0);
      lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} comptes dormants`, '', '', n(tot)], style: 'total' });
    }
    return tableau(
      'Comptes dormants',
      `Sans mouvement depuis au moins ${mois} mois · au ${dateFr(auj)}`,
      [
        { titre: 'Compte', largeur: 1.2 }, { titre: 'Client', largeur: 2.6 }, { titre: 'Ouvert le', largeur: 1 },
        { titre: 'Dernière opération', largeur: 1.2 }, { titre: 'Solde espèces (XAF)', largeur: 1.4, align: 'droite' },
      ],
      lignes,
      `comptes-dormants-${mois}m.pdf`,
      { Mois: mois },
      undefined,
      false,
    );
  },
};

const ouverturesComptesPeriode: Etat = {
  async produire(ex, l, p) {
    const { debut, fin } = periode(p);
    const r = await avecLecteur(requete(ex), l).input('du', sql.Date, debut).input('au', sql.Date, fin).query(`
      SELECT ${jour('ct.date_ouverture', 'dateOuverture')}, ct.numero, t.nom_ou_raison_sociale AS client,
             cc.libelle AS categorie, ct.mode_gestion AS gestion, ct.statut
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE ct.date_ouverture BETWEEN @du AND @au AND ${compteVisible('ct')}
      ORDER BY ct.date_ouverture, ct.numero`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [dateFr(s(x.dateOuverture)), s(x.numero), s(x.client), s(x.categorie), s(x.gestion), s(x.statut)],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} ouvertures`, '', '', '', ''], style: 'total' });
    return tableau(
      'Ouvertures de comptes par période',
      `Du ${dateFr(debut)} au ${dateFr(fin)}`,
      [
        { titre: 'Date', largeur: 0.9 }, { titre: 'Compte', largeur: 1.1 }, { titre: 'Client', largeur: 2.5 },
        { titre: 'Catégorie', largeur: 1.4 }, { titre: 'Gestion', largeur: 1 }, { titre: 'Statut', largeur: 0.9 },
      ],
      lignes,
      `ouvertures-comptes-${debut}-${fin}.pdf`,
      { DateDebut: debut, DateFin: fin },
    );
  },
};

function clientsGroupes(cle: 'pays' | 'zone', titre: string, nomFichier: string): Etat {
  return {
    async produire(ex, l) {
      const expr = cle === 'pays' ? `COALESCE(p.libelle, N'Non renseigné')` : `COALESCE(c.zone, p.zone, N'Non renseignée')`;
      const r = await avecLecteur(requete(ex), l).query(`
        SELECT ${expr} AS grp, c.numero_client AS num, t.nom_ou_raison_sociale AS nom,
               tc.libelle AS typeClient, c.statut, COUNT(DISTINCT ct.id) AS nbComptes
        FROM referentiel.client c
        JOIN referentiel.tiers t ON t.id = c.id_tiers
        LEFT JOIN referentiel.type_client tc ON tc.id = c.id_type_client
        LEFT JOIN referentiel.pays p ON p.id = c.id_pays_residence
        JOIN tenue.compte_titre ct ON ct.id_client = c.id AND ${compteVisible('ct')}
        GROUP BY ${expr}, c.numero_client, t.nom_ou_raison_sociale, tc.libelle, c.statut
        ORDER BY grp, t.nom_ou_raison_sociale`);
      const lignes: LigneTableau[] = [];
      let courant = '';
      let nb = 0;
      let cpt = 0;
      const clore = () => {
        if (!courant) return;
        lignes.push({ cellules: ['', `Sous-total ${courant} (${nombre(nb)} clients)`, '', '', n(cpt)], style: 'total' });
        nb = 0;
        cpt = 0;
      };
      for (const x of r.recordset) {
        const g = s(x.grp);
        if (g !== courant) {
          clore();
          courant = g;
          lignes.push({ cellules: [g, '', '', '', ''], style: 'rubrique' });
        }
        nb += 1;
        cpt += Number(x.nbComptes);
        lignes.push({ cellules: [s(x.num), s(x.nom), s(x.typeClient), s(x.statut), n(x.nbComptes)] });
      }
      clore();
      if (r.recordset.length) {
        const totCpt = r.recordset.reduce((a, x) => a + Number(x.nbComptes), 0);
        lignes.push({ cellules: ['TOTAL', `${nombre(r.recordset.length)} clients`, '', '', n(totCpt)], style: 'total' });
      }
      return tableau(
        titre,
        `Au ${dateFr(jourDe(new Date()))}`,
        [
          { titre: 'N° Client', largeur: 1.1 }, { titre: 'Nom / Raison sociale', largeur: 2.8 },
          { titre: 'Type', largeur: 1.4 }, { titre: 'Statut', largeur: 0.9 }, { titre: 'Comptes', largeur: 0.7, align: 'droite' },
        ],
        lignes,
        nomFichier,
        {},
        undefined,
        false,
      );
    },
  };
}

const comptesContacts: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT ct.numero, t.nom_ou_raison_sociale AS client, ct.statut,
             (SELECT TOP (1) tc.valeur FROM referentiel.tiers_contact tc WHERE tc.id_tiers = c.id_tiers AND tc.type_contact = N'EMAIL' ORDER BY tc.principal DESC, tc.rang) AS email,
             (SELECT TOP (1) tc.valeur FROM referentiel.tiers_contact tc WHERE tc.id_tiers = c.id_tiers AND tc.type_contact IN (N'TELEPHONE', N'MOBILE', N'TEL') ORDER BY tc.principal DESC, tc.rang) AS tel
      FROM tenue.compte_titre ct
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE ${compteVisible('ct')}
      ORDER BY ct.numero`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.numero), s(x.client), s(x.email), s(x.tel), s(x.statut)],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} comptes`, '', '', ''], style: 'total' });
    return tableau(
      'Liste des comptes avec leurs contacts',
      `Au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'Compte', largeur: 1.1 }, { titre: 'Client', largeur: 2.4 }, { titre: 'Courriel', largeur: 2.2 },
        { titre: 'Téléphone', largeur: 1.3 }, { titre: 'Statut', largeur: 0.9 },
      ],
      lignes,
      'comptes-contacts.pdf',
    );
  },
};

const modificationsComptes: Etat = {
  async produire(ex, l, p) {
    const { debut, fin } = periode(p);
    const r = await avecLecteur(requete(ex), l).input('du', sql.Date, debut).input('au', sql.Date, fin).query(`
      SELECT TOP (2000) CONVERT(CHAR(10), e.survenu_le, 23) AS dt, e.entite,
             CAST(e.id_entite AS NVARCHAR(32)) AS ref, e.action, u.login AS auteur, LEFT(ISNULL(e.detail, N''), 140) AS resume
      FROM securite.evenement_audit e
      LEFT JOIN securite.utilisateur u ON u.id = e.id_utilisateur
      WHERE e.survenu_le >= @du AND e.survenu_le < DATEADD(DAY, 1, CAST(@au AS DATETIME2(3)))
        AND e.entite IN (N'COMPTE_TITRE', N'COMPTE', N'CLIENT', N'OUVERTURE_COMPTE')
      ORDER BY e.survenu_le DESC, e.id DESC`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [dateFr(s(x.dt)), s(x.entite), s(x.ref), s(x.action), s(x.auteur), s(x.resume)],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} événements`, '', '', '', ''], style: 'total' });
    return tableau(
      'État des modifications de comptes',
      `Du ${dateFr(debut)} au ${dateFr(fin)}`,
      [
        { titre: 'Date', largeur: 0.9 }, { titre: 'Objet', largeur: 1.1 }, { titre: 'Référence', largeur: 1.1 },
        { titre: 'Action', largeur: 1.2 }, { titre: 'Auteur', largeur: 1.1 }, { titre: 'Résumé', largeur: 2.6 },
      ],
      lignes,
      `modifications-comptes-${debut}-${fin}.pdf`,
      { DateDebut: debut, DateFin: fin },
    );
  },
};

const clientsBourseEnLigne: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT c.numero_client AS num, t.nom_ou_raison_sociale AS client, ca.login, ca.email, ca.statut,
             CONVERT(CHAR(10), ca.ouvert_le, 23) AS ouvertLe, CONVERT(CHAR(10), ca.derniere_connexion, 23) AS derniereConnexion
      FROM extranet.compte_acces ca
      LEFT JOIN referentiel.client c ON c.id = ca.id_client
      LEFT JOIN referentiel.tiers t ON t.id = COALESCE(c.id_tiers, ca.id_tiers)
      WHERE ca.id_client IS NOT NULL
        AND EXISTS (SELECT 1 FROM tenue.compte_titre ct WHERE ct.id_client = ca.id_client AND ${compteVisible('ct')})
      ORDER BY t.nom_ou_raison_sociale, ca.login`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.num), s(x.client), s(x.login), s(x.email), s(x.statut), dateFr(s(x.ouvertLe)), dateFr(s(x.derniereConnexion)) || 'Jamais'],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} accès`, '', '', '', '', ''], style: 'total' });
    return tableau(
      'Clients ayant accès à la bourse en ligne',
      `Au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'N° Client', largeur: 1 }, { titre: 'Client', largeur: 2.2 }, { titre: 'Identifiant', largeur: 1.3 },
        { titre: 'Courriel', largeur: 1.8 }, { titre: 'Statut', largeur: 0.8 }, { titre: 'Ouvert le', largeur: 0.9 },
        { titre: 'Dernière connexion', largeur: 1 },
      ],
      lignes,
      'clients-bourse-en-ligne.pdf',
    );
  },
};

const situationComptesClientele: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT cc.libelle AS categorie, COALESCE(ct.mode_gestion, N'LIBRE') AS gestion, ct.statut, COUNT(*) AS nb
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      WHERE ${compteVisible('ct')}
      GROUP BY cc.libelle, COALESCE(ct.mode_gestion, N'LIBRE'), ct.statut
      ORDER BY cc.libelle, gestion, ct.statut`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.categorie), s(x.gestion), s(x.statut), n(x.nb)],
    }));
    if (lignes.length) {
      const tot = r.recordset.reduce((a, x) => a + Number(x.nb), 0);
      lignes.push({ cellules: ['TOTAL', '', '', n(tot)], style: 'total' });
    }
    return tableau(
      'Situation des comptes de la clientèle',
      `Répartition par catégorie, gestion et statut · au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'Catégorie', largeur: 2.5 }, { titre: 'Mode de gestion', largeur: 1.6 },
        { titre: 'Statut', largeur: 1.2 }, { titre: 'Nombre de comptes', largeur: 1.1, align: 'droite' },
      ],
      lignes,
      'situation-comptes-clientele.pdf',
      {},
      undefined,
      false,
    );
  },
};

const listePpe: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT c.numero_client AS num, t.nom_ou_raison_sociale AS client,
             CASE WHEN k.ppe = 1 THEN N'PPE' ELSE N'Proche PPE' END AS qualite,
             k.fonction_ppe AS fonction, ${jour('k.date_debut_ppe', 'debut')}, ${jour('k.date_fin_ppe', 'fin')}
      FROM referentiel.client_kyc k
      JOIN referentiel.client c ON c.id = k.id_client
      JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE (k.ppe = 1 OR k.proche_ppe = 1)
        AND EXISTS (SELECT 1 FROM tenue.compte_titre ct WHERE ct.id_client = c.id AND ${compteVisible('ct')})
      ORDER BY t.nom_ou_raison_sociale`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.num), s(x.client), s(x.qualite), s(x.fonction), dateFr(s(x.debut)), dateFr(s(x.fin))],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} personnes`, '', '', '', ''], style: 'total' });
    return tableau(
      'Liste des personnes politiquement exposées (PPE)',
      `Au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'N° Client', largeur: 1.1 }, { titre: 'Client', largeur: 2.4 }, { titre: 'Qualité', largeur: 1 },
        { titre: 'Fonction', largeur: 2.2 }, { titre: 'Début', largeur: 0.9 }, { titre: 'Fin', largeur: 0.9 },
      ],
      lignes,
      'liste-ppe.pdf',
    );
  },
};

const balanceComptesTiers: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      WITH esp AS (
        SELECT ct.id_client, SUM(ISNULL(se.solde, 0)) AS solde
        FROM tenue.compte_titre ct
        JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
        LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
        WHERE ${compteVisible('ct')}
        GROUP BY ct.id_client
      ),
      tit AS (
        SELECT ct.id_client, COUNT(*) AS nbPos, SUM(ISNULL(po.cout_acquisition, 0)) AS cout
        FROM tenue.compte_titre ct
        JOIN tenue.position po ON po.id_compte_titre = ct.id AND po.quantite > 0
        WHERE ${compteVisible('ct')}
        GROUP BY ct.id_client
      )
      SELECT c.numero_client AS num, t.nom_ou_raison_sociale AS client,
             ISNULL(esp.solde, 0) AS solde, ISNULL(tit.nbPos, 0) AS nbPos, ISNULL(tit.cout, 0) AS cout
      FROM referentiel.client c
      JOIN referentiel.tiers t ON t.id = c.id_tiers
      LEFT JOIN esp ON esp.id_client = c.id
      LEFT JOIN tit ON tit.id_client = c.id
      WHERE EXISTS (SELECT 1 FROM tenue.compte_titre ct WHERE ct.id_client = c.id AND ${compteVisible('ct')})
      ORDER BY t.nom_ou_raison_sociale`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.num), s(x.client), n(x.solde), n(x.nbPos), n(x.cout), n(Number(x.solde) + Number(x.cout))],
    }));
    if (lignes.length) {
      const sum = (k: string) => r.recordset.reduce((a, x) => a + Number(x[k] ?? 0), 0);
      const sol = sum('solde');
      const ct = sum('cout');
      lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} clients`, n(sol), n(sum('nbPos')), n(ct), n(sol + ct)], style: 'total' });
    }
    return tableau(
      'Balance des comptes tiers',
      `Soldes espèces et coût d’acquisition des positions · au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'N° Client', largeur: 1.1 }, { titre: 'Client', largeur: 2.5 },
        { titre: 'Solde espèces (XAF)', largeur: 1.3, align: 'droite' }, { titre: 'Positions', largeur: 0.7, align: 'droite' },
        { titre: 'Coût titres (XAF)', largeur: 1.3, align: 'droite' }, { titre: 'Total (XAF)', largeur: 1.4, align: 'droite' },
      ],
      lignes,
      'balance-comptes-tiers.pdf',
    );
  },
};

const piecesIdentiteExpirees: Etat = {
  async produire(ex, l, p) {
    const ref = p.DateReference?.trim() ? dateRequise(p, 'DateReference', 'Date de référence') : jourDe(new Date());
    const r = await avecLecteur(requete(ex), l).input('ref', sql.Date, ref).query(`
      SELECT c.numero_client AS num, t.nom_ou_raison_sociale AS client, pi.type_piece AS typePiece,
             pi.numero AS numPiece, ${jour('pi.date_expiration', 'exp')}
      FROM referentiel.piece_identite pi
      JOIN referentiel.client c ON c.id_tiers = pi.id_tiers
      JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE pi.date_expiration IS NOT NULL AND pi.date_expiration <= @ref
        AND EXISTS (SELECT 1 FROM tenue.compte_titre ct WHERE ct.id_client = c.id AND ct.statut = N'OPERATIONNEL' AND ${compteVisible('ct')})
      ORDER BY pi.date_expiration, t.nom_ou_raison_sociale`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.num), s(x.client), s(x.typePiece), s(x.numPiece), dateFr(s(x.exp))],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} pièces expirées`, '', '', ''], style: 'total' });
    return tableau(
      'Comptes avec document d’identité expiré',
      `Pièces expirées au ${dateFr(ref)}`,
      [
        { titre: 'N° Client', largeur: 1.1 }, { titre: 'Client', largeur: 2.6 }, { titre: 'Type de pièce', largeur: 1.3 },
        { titre: 'N° Pièce', largeur: 1.4 }, { titre: 'Expirée le', largeur: 1 },
      ],
      lignes,
      `pieces-identite-expirees-${ref}.pdf`,
      { DateReference: ref },
      undefined,
      false,
    );
  },
};

const clientsParApporteur: Etat = {
  async produire(ex, l) {
    const r = await avecLecteur(requete(ex), l).query(`
      SELECT COALESCE(LTRIM(RTRIM(CONCAT(ap.prenom, N' ', ap.nom))), N'Sans apporteur') AS apporteur,
             ct.numero AS compte, t.nom_ou_raison_sociale AS client, cc.libelle AS categorie, ct.statut
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      LEFT JOIN referentiel.apporteur_affaires ap ON ap.id = ct.id_apporteur_affaires
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE ct.id_apporteur_affaires IS NOT NULL AND ${compteVisible('ct')}
      ORDER BY apporteur, ct.numero`);
    const lignes: LigneTableau[] = [];
    let courant = '';
    let nb = 0;
    const clore = () => {
      if (!courant) return;
      lignes.push({ cellules: ['', `Sous-total ${courant} (${nombre(nb)} comptes)`, '', ''], style: 'total' });
      nb = 0;
    };
    for (const x of r.recordset) {
      const a = s(x.apporteur);
      if (a !== courant) {
        clore();
        courant = a;
        lignes.push({ cellules: [a, '', '', ''], style: 'rubrique' });
      }
      nb += 1;
      lignes.push({ cellules: [s(x.compte), s(x.client), s(x.categorie), s(x.statut)] });
    }
    clore();
    if (r.recordset.length) lignes.push({ cellules: ['TOTAL', `${nombre(r.recordset.length)} comptes`, '', ''], style: 'total' });
    return tableau(
      'Clients par apporteur d’affaires',
      `Au ${dateFr(jourDe(new Date()))}`,
      [
        { titre: 'Compte', largeur: 1.2 }, { titre: 'Client', largeur: 2.8 },
        { titre: 'Catégorie', largeur: 1.5 }, { titre: 'Statut', largeur: 0.9 },
      ],
      lignes,
      'clients-par-apporteur.pdf',
      {},
      undefined,
      false,
    );
  },
};

export const ETATS_CLIENTS: Record<string, Etat> = {
  CLIENTS_LISTE: clientsListe,
  CLIENTS_PAR_TITRE: clientsParTitre,
  CLIENTS_PAR_TITRE_DEPOSITAIRE: clientsParTitreDepositaire,
  COMPTES_SANS_TITRE: comptesSansTitre,
  SITUATION_COMPTES_ESPECES: situationComptesEspeces,
  COMPTES_SANS_ACTIVITE: comptesSansActivite,
  COMPTES_DORMANTS: comptesDormants,
  OUVERTURES_COMPTES_PERIODE: ouverturesComptesPeriode,
  CLIENTS_PAR_PAYS: clientsGroupes('pays', 'Liste des clients par pays', 'clients-par-pays.pdf'),
  CLIENTS_PAR_ZONE: clientsGroupes('zone', 'Liste des clients par zone géographique', 'clients-par-zone.pdf'),
  COMPTES_CONTACTS: comptesContacts,
  MODIFICATIONS_COMPTES: modificationsComptes,
  CLIENTS_BOURSE_EN_LIGNE: clientsBourseEnLigne,
  SITUATION_COMPTES_CLIENTELE: situationComptesClientele,
  LISTE_PPE: listePpe,
  BALANCE_COMPTES_TIERS: balanceComptesTiers,
  PIECES_IDENTITE_EXPIREES: piecesIdentiteExpirees,
  CLIENTS_PAR_APPORTEUR: clientsParApporteur,
};
