import { requete, sql } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import { jourDe } from '../noyau/calendrier.js';
import { jour } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible } from '../portefeuille/visibilite.js';
import { jourDeReference } from '../conformite/surveillance.js';
import type { Production } from './etats.js';
import { periode, s, tableau, type Etat } from './etatsClients.js';
import { dateFr, nombre, type Bloc, type LigneTableau } from './pdf.js';

/**
 * États LAB-FT de la bibliothèque (EXF-240, EXF-263, Q-95) : registre des alertes, synthèse par type, registre des
 * déclarations de soupçon, mesures de vigilance en vigueur. Réservés au droit de consulter les alertes, comme les
 * écrans de la conformité ; ils ne s'envoient pas par courriel (interdiction de divulgation).
 */

const DROIT = 'CONFORMITE.ALERTES.CONSULTER';
const NOTE = 'Document confidentiel, réservé à la conformité : il ne doit pas être porté à la connaissance des clients concernés.';

const STATUTS: Record<string, string> = {
  NOUVELLE: 'Nouvelle', AFFECTEE: 'Affectée', EN_ANALYSE: 'En analyse', CLASSEE: 'Classée', DECLAREE: 'Déclarée',
  BROUILLON: 'Brouillon', TRANSMISE: 'Transmise', ANNULEE: 'Annulée',
};

const NOM_CLIENT = `CASE WHEN cl.id IS NULL THEN N'' WHEN ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END`;

const sousTitrePeriode = (debut: string, fin: string) => `Du ${dateFr(debut)} au ${dateFr(fin)}`;

const registreAlertes: Etat = {
  droit: DROIT,
  async produire(ex, l, p) {
    const { debut, fin } = periode(p);
    const r = await avecLecteur(requete(ex), l).input('d', sql.Date, debut).input('f', sql.Date, fin).query(`
      SELECT CAST(a.id AS INT) AS id, CONVERT(CHAR(10), a.date_alerte, 23) AS date, ISNULL(lv.libelle, a.type_alerte) AS type,
             t.code AS codeClient, ${NOM_CLIENT} AS client, o.numero AS objet, a.statut,
             LTRIM(CONCAT(u.prenom, N' ', u.nom)) AS affecteA, CONVERT(CHAR(10), a.cloturee_le, 23) AS cloture,
             CASE WHEN a.legacy_id_atlantis IS NULL THEN N'' ELSE N'Atlantis' END AS origine
      FROM conformite.alerte a
      LEFT JOIN referentiel.client cl ON cl.id = a.id_client
      LEFT JOIN referentiel.tiers t ON t.id = cl.id_tiers
      LEFT JOIN referentiel.liste_valeur lv ON lv.code_domaine = N'TYPE_ALERTE_LABFT' AND lv.code = a.type_alerte
      LEFT JOIN tenue.operation o ON a.type_entite = N'OPERATION' AND o.id = a.id_entite
      LEFT JOIN securite.utilisateur u ON u.id = a.affecte_a
      WHERE CAST(a.date_alerte AS DATE) BETWEEN @d AND @f
      ORDER BY a.date_alerte, a.id`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [
        String(x.id), dateFr(s(x.date)), s(x.type), s(x.codeClient), s(x.client), s(x.objet), STATUTS[x.statut] ?? s(x.statut),
        s(x.affecteA), dateFr(s(x.cloture)), s(x.origine),
      ],
    }));
    if (lignes.length) lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} alertes`, '', '', '', '', '', '', '', ''], style: 'total' });
    return tableau(
      'Registre des alertes LAB-FT', sousTitrePeriode(debut, fin),
      [
        { titre: 'N°', largeur: 0.5 }, { titre: 'Levée le', largeur: 0.8 }, { titre: 'Type', largeur: 2.1 }, { titre: 'Client', largeur: 0.9 },
        { titre: 'Nom', largeur: 1.9 }, { titre: 'Objet', largeur: 1.2 }, { titre: 'Statut', largeur: 0.8 }, { titre: 'Confiée à', largeur: 1.2 },
        { titre: 'Close le', largeur: 0.8 }, { titre: 'Origine', largeur: 0.6 },
      ],
      lignes, 'registre-alertes-labft.pdf', { DateDebut: debut, DateFin: fin }, NOTE,
    );
  },
};

const syntheseAlertes: Etat = {
  droit: DROIT,
  async produire(ex, _l, p) {
    const { debut, fin } = periode(p);
    const r = await requete(ex).input('d', sql.Date, debut).input('f', sql.Date, fin).query(`
      SELECT ISNULL(lv.libelle, a.type_alerte) AS type, COUNT(*) AS total,
             SUM(CASE WHEN a.statut = N'NOUVELLE' THEN 1 ELSE 0 END) AS nouvelles,
             SUM(CASE WHEN a.statut IN (N'AFFECTEE', N'EN_ANALYSE') THEN 1 ELSE 0 END) AS enCours,
             SUM(CASE WHEN a.statut = N'CLASSEE' THEN 1 ELSE 0 END) AS classees,
             SUM(CASE WHEN a.statut = N'DECLAREE' THEN 1 ELSE 0 END) AS declarees,
             AVG(CASE WHEN a.cloturee_le IS NULL THEN NULL ELSE CAST(DATEDIFF(DAY, a.date_alerte, a.cloturee_le) AS DECIMAL(10, 1)) END) AS delai
      FROM conformite.alerte a
      LEFT JOIN referentiel.liste_valeur lv ON lv.code_domaine = N'TYPE_ALERTE_LABFT' AND lv.code = a.type_alerte
      WHERE CAST(a.date_alerte AS DATE) BETWEEN @d AND @f
      GROUP BY ISNULL(lv.libelle, a.type_alerte)
      ORDER BY COUNT(*) DESC, ISNULL(lv.libelle, a.type_alerte)`);
    const rows = r.recordset as { type: string; total: number; nouvelles: number; enCours: number; classees: number; declarees: number; delai: number | null }[];
    const n = (v: number) => nombre(Number(v));
    const lignes: LigneTableau[] = rows.map((x) => ({
      cellules: [x.type, n(x.total), n(x.nouvelles), n(x.enCours), n(x.classees), n(x.declarees), x.delai == null ? '' : nombre(Number(x.delai), 1)],
    }));
    if (rows.length) {
      const somme = (k: 'total' | 'nouvelles' | 'enCours' | 'classees' | 'declarees') => n(rows.reduce((a, x) => a + Number(x[k]), 0));
      lignes.push({ cellules: ['TOTAL', somme('total'), somme('nouvelles'), somme('enCours'), somme('classees'), somme('declarees'), ''], style: 'total' });
    }
    return tableau(
      'Synthèse des alertes LAB-FT par type', sousTitrePeriode(debut, fin),
      [
        { titre: 'Type d’alerte', largeur: 3.2 }, { titre: 'Levées', largeur: 0.8, align: 'droite' }, { titre: 'Nouvelles', largeur: 0.8, align: 'droite' },
        { titre: 'En cours', largeur: 0.8, align: 'droite' }, { titre: 'Classées', largeur: 0.8, align: 'droite' },
        { titre: 'Déclarées', largeur: 0.8, align: 'droite' }, { titre: 'Délai moyen (j)', largeur: 1, align: 'droite' },
      ],
      lignes, 'synthese-alertes-labft.pdf', { DateDebut: debut, DateFin: fin },
      'Délai moyen : jours calendaires entre la levée et la clôture, pour les alertes closes. ' + NOTE, false,
    );
  },
};

const registreDeclarations: Etat = {
  droit: DROIT,
  async produire(ex, l, p) {
    const { debut, fin } = periode(p);
    const r = await avecLecteur(requete(ex), l).input('d', sql.Date, debut).input('f', sql.Date, fin).query(`
      SELECT d.reference, CONVERT(CHAR(10), d.cree_le, 23) AS ouverte, t.code AS codeClient, ${NOM_CLIENT} AS client,
             ISNULL(lv.libelle, a.type_alerte) AS alerte, d.statut, ${jour('d.date_declaration', 'transmise')}, d.autorite,
             LTRIM(CONCAT(u.prenom, N' ', u.nom)) AS declarant
      FROM conformite.declaration_soupcon d
      JOIN referentiel.client cl ON cl.id = d.id_client
      JOIN referentiel.tiers t ON t.id = cl.id_tiers
      LEFT JOIN conformite.alerte a ON a.id = d.id_alerte
      LEFT JOIN referentiel.liste_valeur lv ON lv.code_domaine = N'TYPE_ALERTE_LABFT' AND lv.code = a.type_alerte
      LEFT JOIN securite.utilisateur u ON u.id = d.declare_par
      WHERE CAST(d.cree_le AS DATE) BETWEEN @d AND @f OR d.date_declaration BETWEEN @d AND @f
      ORDER BY d.cree_le, d.id`);
    const lignes: LigneTableau[] = r.recordset.map((x) => ({
      cellules: [s(x.reference), dateFr(s(x.ouverte)), s(x.codeClient), s(x.client), s(x.alerte), STATUTS[x.statut] ?? s(x.statut),
        dateFr(s(x.transmise)), s(x.autorite), s(x.declarant)],
    }));
    if (lignes.length) {
      const transmises = r.recordset.filter((x) => x.statut === 'TRANSMISE').length;
      lignes.push({ cellules: ['TOTAL', `${nombre(lignes.length)} déclarations`, '', '', '', `${nombre(transmises)} transmises`, '', '', ''], style: 'total' });
    }
    return tableau(
      'Registre des déclarations de soupçon', `${sousTitrePeriode(debut, fin)} · ouvertes ou transmises sur la période`,
      [
        { titre: 'Référence', largeur: 1.2 }, { titre: 'Ouverte le', largeur: 0.8 }, { titre: 'Client', largeur: 0.9 }, { titre: 'Nom', largeur: 2 },
        { titre: 'Alerte d’origine', largeur: 2 }, { titre: 'Statut', largeur: 0.8 }, { titre: 'Transmise le', largeur: 0.9 },
        { titre: 'Autorité', largeur: 0.6 }, { titre: 'Déclarant', largeur: 1.3 },
      ],
      lignes, 'registre-declarations-soupcon.pdf', { DateDebut: debut, DateFin: fin }, NOTE,
    );
  },
};

const mesuresVigilance: Etat = {
  droit: DROIT,
  async produire(ex, l, p) {
    const brut = p.DateReference?.trim();
    if (brut && !/^\d{4}-\d{2}-\d{2}$/.test(brut)) throw new ErreurMetier(400, 'PARAMETRE_INVALIDE', '« Date de référence » n’est pas une date.');
    const ref = brut || (await jourDeReference(ex));
    const r = await avecLecteur(requete(ex), l).input('ref', sql.Date, ref).query(`
      SELECT t.code AS codeClient, ${NOM_CLIENT} AS client, ${jour('s.date_debut', 'debut')}, ${jour('s.date_fin', 'fin')}, s.motif,
             (SELECT COUNT(*) FROM conformite.alerte a WHERE a.id_client = cl.id AND a.type_alerte = N'OPERATION_CLIENT_SURVEILLE'
                AND CAST(a.date_alerte AS DATE) >= s.date_debut) AS alertes
      FROM conformite.client_surveillance s
      JOIN referentiel.client cl ON cl.id = s.id_client JOIN referentiel.tiers t ON t.id = cl.id_tiers
      WHERE s.date_debut <= @ref AND (s.date_fin IS NULL OR s.date_fin >= @ref)
      ORDER BY s.date_debut, t.code;

      SELECT t.code AS codeClient, ${NOM_CLIENT} AS client, ISNULL(ty.libelle, N'Toutes les opérations') AS portee,
             ${jour('i.date_debut', 'debut')}, ${jour('i.date_fin', 'fin')}, i.motif
      FROM conformite.interdiction_operation i
      JOIN referentiel.client cl ON cl.id = i.id_client JOIN referentiel.tiers t ON t.id = cl.id_tiers
      LEFT JOIN referentiel.type_operation ty ON ty.id = i.id_type_operation
      WHERE i.date_debut <= @ref AND (i.date_fin IS NULL OR i.date_fin >= @ref)
      ORDER BY t.code, i.date_debut;

      SELECT t.code AS codeClient, ${NOM_CLIENT} AS client, ti.code AS titre, i.fonction, ${jour('i.date_debut', 'debut')}, ${jour('i.date_fin', 'fin')}
      FROM conformite.initie i
      JOIN referentiel.tiers t ON t.id = i.id_tiers
      LEFT JOIN referentiel.client cl ON cl.id_tiers = t.id
      JOIN referentiel.titre ti ON ti.id = i.id_titre
      WHERE i.date_debut <= @ref AND (i.date_fin IS NULL OR i.date_fin >= @ref)
      ORDER BY ti.code, t.code;`);
    const [surv, inter, init] = r.recordsets as unknown as Record<string, unknown>[][];
    const periodeMesure = (x: Record<string, unknown>) => `${dateFr(s(x.debut))} → ${x.fin ? dateFr(s(x.fin)) : 'sans fin'}`;
    const section = (titre: string, n: number): Bloc => ({ type: 'texte', texte: `${titre} (${nombre(n)})`, gras: true });
    const blocs: Bloc[] = [
      section('Clients sous surveillance', surv!.length),
      {
        type: 'tableau', vide: 'Aucun client sous surveillance.',
        colonnes: [{ titre: 'Client', largeur: 0.9 }, { titre: 'Nom', largeur: 2.2 }, { titre: 'Période', largeur: 1.6 }, { titre: 'Motif', largeur: 3.6 },
          { titre: 'Alertes', largeur: 0.6, align: 'droite' }],
        lignes: surv!.map((x) => ({ cellules: [s(x.codeClient), s(x.client), periodeMesure(x), s(x.motif), nombre(Number(x.alertes))] })),
      },
      { type: 'espace', hauteur: 10 },
      section('Interdictions d’opérer', inter!.length),
      {
        type: 'tableau', vide: 'Aucune interdiction d’opérer.',
        colonnes: [{ titre: 'Client', largeur: 0.9 }, { titre: 'Nom', largeur: 2.2 }, { titre: 'Portée', largeur: 1.8 }, { titre: 'Période', largeur: 1.6 },
          { titre: 'Motif', largeur: 2.4 }],
        lignes: inter!.map((x) => ({ cellules: [s(x.codeClient), s(x.client), s(x.portee), periodeMesure(x), s(x.motif)] })),
      },
      { type: 'espace', hauteur: 10 },
      section('Registre des initiés', init!.length),
      {
        type: 'tableau', vide: 'Aucun initié inscrit.',
        colonnes: [{ titre: 'Client', largeur: 0.9 }, { titre: 'Nom', largeur: 2.2 }, { titre: 'Titre', largeur: 1 }, { titre: 'Fonction', largeur: 2.2 },
          { titre: 'Période', largeur: 1.6 }],
        lignes: init!.map((x) => ({ cellules: [s(x.codeClient), s(x.client), s(x.titre), s(x.fonction), periodeMesure(x)] })),
      },
      { type: 'texte', texte: NOTE, discret: true, taille: 7.5 },
    ];
    const production: Production = {
      document: { titre: 'Mesures de vigilance LAB-FT en vigueur', sousTitre: `Au ${dateFr(ref)}`, arrete: ref < jourDe(new Date()) ? ref : jourDe(new Date()), paysage: true, blocs },
      idSeance: null, dateArrete: ref, parametres: { DateReference: ref }, nomFichier: 'mesures-vigilance-labft.pdf', fige: false,
    };
    return production;
  },
};

export const ETATS_LABFT: Record<string, Etat> = {
  LABFT_REGISTRE_ALERTES: registreAlertes,
  LABFT_SYNTHESE_ALERTES: syntheseAlertes,
  LABFT_REGISTRE_DECLARATIONS: registreDeclarations,
  LABFT_MESURES_VIGILANCE: mesuresVigilance,
};
