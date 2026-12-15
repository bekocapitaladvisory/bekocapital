import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import * as doc from '../documents/documents.js';
import { enteteEdition, logoEtablissement } from '../editions/entete.js';
import { ErreurMetier } from '../erreurs.js';
import { exigerUtilisateur } from '../marche/operations.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe } from '../noyau/calendrier.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { dateFr, nombre, rendrePdf, type Bloc, type DocumentEtat } from '../reporting/pdf.js';
import { auditer } from '../securite/depot.js';
import * as alertes from './alertes.js';

/**
 * Déclarations de soupçon à l'ANIF (EXF-240, EXF-242, Q-90, Q-94). Décider « déclaration » sur une alerte ouvre une
 * déclaration en brouillon, numérotée DS-AAAA-NNNNNN. La conformité y rédige l'exposé des faits, consulte la fiche,
 * puis la transmet : la fiche définitive (PDF) est archivée avec son empreinte et ne change plus. Un brouillon annulé
 * rouvre l'alerte en analyse ; rouvrir une alerte annule son brouillon. Une déclaration transmise ne s'annule pas.
 *
 * Seule la conformité voit les déclarations et leurs pièces (droit de consulter les alertes) : ni le client, ni le
 * guichet, ni la personne qui a saisi l'opération n'en sont informés.
 */

export const STATUTS = ['BROUILLON', 'TRANSMISE', 'ANNULEE'] as const;
export type StatutDeclaration = (typeof STATUTS)[number];
export const AUTORITE = 'ANIF';
export const EXPOSE_MIN = 50;

const SEQUENCE = 'DS';

export async function exigerAlerteAvecClient(ex: Executant, idAlerte: number) {
  const r = await requete(ex).input('a', sql.BigInt, idAlerte).query(`SELECT CAST(id_client AS INT) AS idClient FROM conformite.alerte WHERE id = @a`);
  const a = r.recordset[0] as { idClient: number | null } | undefined;
  if (!a) throw new ErreurMetier(404, 'ALERTE_INCONNUE', 'Alerte introuvable.');
  if (a.idClient == null) throw new ErreurMetier(409, 'ALERTE_SANS_CLIENT', 'Une déclaration de soupçon vise un client : cette alerte n’en a pas.');
  return a.idClient;
}

/** Décision « déclaration » : l'alerte est close et sa déclaration naît en brouillon, l'exposé repris du motif. */
export async function declarer(tx: sql.Transaction, auteur: Auteur, idAlerte: number, motif: string) {
  const idClient = await exigerAlerteAvecClient(tx, idAlerte);
  const deja = await requete(tx).input('a', sql.BigInt, idAlerte).query(`
    SELECT TOP (1) reference FROM conformite.declaration_soupcon WITH (UPDLOCK, HOLDLOCK) WHERE id_alerte = @a AND statut <> N'ANNULEE'`);
  if (deja.recordset[0]) {
    throw new ErreurMetier(409, 'DECLARATION_EXISTANTE',
      `L’alerte a déjà fait l’objet de la déclaration ${deja.recordset[0].reference} : versez-y les éléments nouveaux, ou classez l’alerte.`);
  }
  const decision = await alertes.decider(tx, auteur, idAlerte, 'DECLARATION', motif);
  const reference = await prochainNumero(tx, SEQUENCE, Number(jourDe(new Date()).slice(0, 4)), auteur.login);
  const r = await requete(tx).input('a', sql.BigInt, idAlerte).input('c', sql.BigInt, idClient).input('ref', sql.NVarChar(64), reference)
    .input('autorite', sql.NVarChar(32), AUTORITE).input('motif', sql.NVarChar(sql.MAX), motif).input('auteur', sql.NVarChar(128), auteur.login)
    .query(`
      INSERT INTO conformite.declaration_soupcon (id_alerte, id_client, reference, autorite, motif, statut, cree_par)
      OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@a, @c, @ref, @autorite, @motif, N'BROUILLON', @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await journaliser(tx, auteur, id, 'DECLARATION_SOUPCON_OUVERTE', { reference, alerte: idAlerte });
  return { ...decision, idDeclaration: id, reference };
}

/** Réouverture d'une alerte : son brouillon de déclaration est annulé ; une déclaration transmise demeure. */
export async function rouvrirAlerte(tx: sql.Transaction, auteur: Auteur, idAlerte: number, motif: string) {
  const r = await requete(tx).input('a', sql.BigInt, idAlerte).query(`
    SELECT CAST(id AS INT) AS id, reference FROM conformite.declaration_soupcon WITH (UPDLOCK, HOLDLOCK)
    WHERE id_alerte = @a AND statut = N'BROUILLON'`);
  const resultat = await alertes.rouvrir(tx, auteur, idAlerte, motif);
  for (const d of r.recordset as { id: number; reference: string }[]) {
    await poserStatut(tx, auteur, d.id, 'ANNULEE', `Alerte rouverte : ${motif}`);
    await journaliser(tx, auteur, d.id, 'DECLARATION_SOUPCON_ANNULEE', { reference: d.reference, motif, parReouverture: true });
  }
  return resultat;
}

// ---------------------------------------------------------------------------------------------------------------
// Lecture

export interface FiltreDeclarations {
  page: number;
  statut?: StatutDeclaration;
  recherche?: string;
}

const CLIENT = `CAST(cl.id AS INT) AS idClient, t.code AS codeClient,
  CASE WHEN ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END AS nomClient`;

const COLONNES = `
  CAST(d.id AS INT) AS id, d.reference, d.statut, d.autorite, ${jour('d.date_declaration', 'dateDeclaration')},
  CAST(d.id_alerte AS INT) AS idAlerte, ISNULL(lv.libelle, a.type_alerte) AS typeAlerte,
  CONVERT(CHAR(19), d.cree_le, 126) + 'Z' AS creeLe, d.cree_par AS creePar,
  LTRIM(CONCAT(u.prenom, N' ', u.nom)) AS declarePar, CAST(d.id_document AS INT) AS idDocument, ${CLIENT}`;

const DEPUIS = `
  FROM conformite.declaration_soupcon d
  JOIN referentiel.client cl ON cl.id = d.id_client
  JOIN referentiel.tiers t ON t.id = cl.id_tiers
  LEFT JOIN conformite.alerte a ON a.id = d.id_alerte
  LEFT JOIN referentiel.liste_valeur lv ON lv.code_domaine = N'TYPE_ALERTE_LABFT' AND lv.code = a.type_alerte
  LEFT JOIN securite.utilisateur u ON u.id = d.declare_par`;

export async function lister(ex: Executant, l: Lecteur, f: FiltreDeclarations) {
  const r = await avecLecteur(requete(ex), l).input('statut', sql.NVarChar(32), f.statut ?? null)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT ${COLONNES} ${DEPUIS}
      WHERE (@statut IS NULL OR d.statut = @statut)
        AND (@motif IS NULL OR d.reference LIKE @motif ESCAPE N'\\' OR t.code LIKE @motif ESCAPE N'\\'
             OR (${clientVisible('cl')} AND t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'))
      ORDER BY CASE d.statut WHEN N'BROUILLON' THEN 0 ELSE 1 END, d.cree_le DESC, d.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset);
}

export async function compteurs(ex: Executant) {
  const r = await requete(ex).query(`SELECT statut, COUNT(*) AS n FROM conformite.declaration_soupcon GROUP BY statut`);
  const c = Object.fromEntries(STATUTS.map((s) => [s, 0])) as Record<StatutDeclaration, number>;
  for (const x of r.recordset) c[x.statut as StatutDeclaration] = Number(x.n);
  return c;
}

/** Déclaration avec ce que la fiche montre du client, de l'opération en cause et des autres alertes du client. */
export async function fiche(ex: Executant, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT ${COLONNES}, d.motif AS expose, CAST(CASE WHEN ${clientVisible('cl')} THEN 1 ELSE 0 END AS BIT) AS clientVisible,
           t.type_tiers AS typePersonne, u.login AS loginDeclarePar
    ${DEPUIS} WHERE d.id = @id;

    SELECT pp.civilite, pp.nom, pp.prenom, ${jour('pp.date_naissance', 'dateNaissance')}, pp.lieu_naissance AS lieuNaissance,
           COALESCE(pn.nationalite, pn.libelle, pp.nationalite) AS nationalite, pp.niu,
           pm.raison_sociale AS raisonSociale, pm.forme_juridique AS formeJuridique, pm.rccm, pm.niu AS niuPm,
           ${jour('pm.date_creation', 'dateCreation')}, cl.numero_client AS numeroClient,
           pr.profession, pr.fonction, pr.employeur, pr.secteur_activite AS secteur,
           CAST(ISNULL(k.ppe, 0) AS BIT) AS ppe, CAST(ISNULL(k.proche_ppe, 0) AS BIT) AS procheP, k.fonction_ppe AS fonctionPpe,
           ${jour('k.date_entree_relation', 'entreeRelation')},
           (SELECT TOP (1) CONCAT(pi.type_piece, N' n° ', pi.numero,
                                  CASE WHEN pi.date_expiration IS NULL THEN N'' ELSE CONCAT(N', valable jusqu''au ', CONVERT(CHAR(10), pi.date_expiration, 103)) END)
            FROM referentiel.piece_identite pi WHERE pi.id_tiers = t.id ORDER BY pi.date_expiration DESC) AS piece,
           (SELECT TOP (1) CONCAT(ad.adresse, CASE WHEN pa.libelle IS NULL THEN N'' ELSE CONCAT(N', ', pa.libelle) END)
            FROM referentiel.tiers_adresse ad LEFT JOIN referentiel.pays pa ON pa.id = ad.id_pays
            WHERE ad.id_tiers = t.id ORDER BY CASE ad.type_adresse WHEN N'GEOGRAPHIQUE' THEN 0 ELSE 1 END, ad.id) AS adresse,
           (SELECT STRING_AGG(ct.numero, N', ') FROM tenue.compte_titre ct WHERE ct.id_client = cl.id) AS comptes
    FROM conformite.declaration_soupcon d
    JOIN referentiel.client cl ON cl.id = d.id_client
    JOIN referentiel.tiers t ON t.id = cl.id_tiers
    LEFT JOIN referentiel.client_personne_physique pp ON pp.id_tiers = t.id
    LEFT JOIN referentiel.pays pn ON pn.code_alpha2 = pp.nationalite
    LEFT JOIN referentiel.client_personne_morale pm ON pm.id_tiers = t.id
    LEFT JOIN referentiel.client_profession pr ON pr.id_client = cl.id
    LEFT JOIN referentiel.client_kyc k ON k.id_client = cl.id
    WHERE d.id = @id;

    SELECT o.numero, ty.libelle AS type, ${jour('o.date_operation', 'date')}, o.montant_net AS montant, o.code_devise AS devise,
           ct.numero AS compte, o.libelle, rg.mode_reglement AS modeReglement, rg.origine_fonds AS origineFonds
    FROM conformite.declaration_soupcon d
    JOIN conformite.alerte a ON a.id = d.id_alerte AND a.type_entite = N'OPERATION'
    JOIN tenue.operation o ON o.id = a.id_entite
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    LEFT JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    LEFT JOIN tenue.operation_reglement rg ON rg.id_operation = o.id
    WHERE d.id = @id;

    SELECT CAST(a.id AS INT) AS id, CONVERT(CHAR(10), a.date_alerte, 23) AS date, ISNULL(lv.libelle, a.type_alerte) AS type, a.statut
    FROM conformite.declaration_soupcon d
    JOIN conformite.alerte a ON a.id_client = d.id_client
    LEFT JOIN referentiel.liste_valeur lv ON lv.code_domaine = N'TYPE_ALERTE_LABFT' AND lv.code = a.type_alerte
    WHERE d.id = @id ORDER BY a.date_alerte DESC, a.id DESC
    OFFSET 0 ROWS FETCH NEXT 20 ROWS ONLY;

    SELECT CAST(doc.id AS INT) AS id, doc.nom_fichier AS nom, CAST(doc.taille AS INT) AS taille, doc.observations,
           CONVERT(CHAR(19), doc.cree_le, 126) + 'Z' AS deposeLe, LTRIM(CONCAT(ud.prenom, N' ', ud.nom)) AS deposePar
    FROM referentiel.document doc LEFT JOIN securite.utilisateur ud ON ud.id = doc.depose_par
    WHERE doc.type_entite = N'DECLARATION_SOUPCON' AND doc.id_entite = @id AND doc.retire_le IS NULL
    ORDER BY doc.cree_le, doc.id;`);
  const [entete, identite, operations, autres, pieces] = r.recordsets as unknown as Record<string, unknown>[][];
  const d = entete![0];
  if (!d) throw new ErreurMetier(404, 'DECLARATION_INCONNUE', 'Déclaration introuvable.');
  if (!d.clientVisible) throw new ErreurMetier(404, 'DECLARATION_INCONNUE', 'Déclaration introuvable.');
  const i = identite![0]!;
  const { clientVisible: _, ...declaration } = d;
  return {
    declaration: declaration as unknown as Declaration,
    identite: { ...i, ppe: Boolean(i.ppe), procheP: Boolean(i.procheP) } as Identite,
    operations: operations!.map((o) => ({ ...o, montant: o.montant == null ? null : Number(o.montant) })) as OperationEnCause[],
    autresAlertes: autres! as { id: number; date: string; type: string; statut: string }[],
    pieces: pieces! as { id: number; nom: string; taille: number; observations: string | null; deposeLe: string; deposePar: string | null }[],
  };
}

interface Declaration {
  id: number; reference: string; statut: StatutDeclaration; autorite: string; dateDeclaration: string | null; idAlerte: number | null;
  typeAlerte: string | null; creeLe: string; creePar: string | null; declarePar: string | null; loginDeclarePar: string | null;
  idDocument: number | null; idClient: number; codeClient: string; nomClient: string; expose: string | null; typePersonne: 'PP' | 'PM';
}
interface Identite {
  civilite: string | null; nom: string | null; prenom: string | null; dateNaissance: string | null; lieuNaissance: string | null;
  nationalite: string | null; niu: string | null; raisonSociale: string | null; formeJuridique: string | null; rccm: string | null;
  niuPm: string | null; dateCreation: string | null; numeroClient: string | null; profession: string | null; fonction: string | null;
  employeur: string | null; secteur: string | null; ppe: boolean; procheP: boolean; fonctionPpe: string | null; entreeRelation: string | null;
  piece: string | null; adresse: string | null; comptes: string | null;
}
interface OperationEnCause {
  numero: string; type: string; date: string; montant: number | null; devise: string; compte: string | null; libelle: string | null;
  modeReglement: string | null; origineFonds: string | null;
}

// ---------------------------------------------------------------------------------------------------------------
// Fiche de déclaration (PDF)

const STATUT_ALERTE: Record<string, string> = {
  NOUVELLE: 'nouvelle', AFFECTEE: 'affectée', EN_ANALYSE: 'en analyse', CLASSEE: 'classée', DECLAREE: 'déclarée',
};

function document(f: Awaited<ReturnType<typeof fiche>>, entete: Awaited<ReturnType<typeof enteteEdition>>, projet: boolean): DocumentEtat {
  const { declaration: d, identite: i } = f;
  const v = (x: string | null | undefined) => x ?? '';
  const pp = d.typePersonne === 'PP';
  const personne: [string, string][] = pp
    ? [
      ['Nom', [i.civilite, i.nom ?? d.nomClient].filter(Boolean).join(' ')], ['Prénoms', v(i.prenom)],
      ['Né(e) le', dateFr(i.dateNaissance)], ['À', v(i.lieuNaissance)],
      ['Nationalité', v(i.nationalite)], ['NIU', v(i.niu)],
      ['Pièce d’identité', v(i.piece)], ['Profession', [i.profession, i.fonction].filter(Boolean).join(', ')],
      ['Employeur', v(i.employeur)], ['Secteur d’activité', v(i.secteur)],
    ]
    : [
      ['Raison sociale', v(i.raisonSociale ?? d.nomClient)], ['Forme juridique', v(i.formeJuridique)],
      ['RCCM', v(i.rccm)], ['NIU', v(i.niuPm)], ['Créée le', dateFr(i.dateCreation)], ['Secteur d’activité', v(i.secteur)],
    ];
  personne.push(
    ['Adresse', v(i.adresse)], ['Client', `${d.codeClient}${i.numeroClient ? ` (n° ${i.numeroClient})` : ''}`],
    ['Comptes', v(i.comptes)], ['Entrée en relation', dateFr(i.entreeRelation)],
    ['Personne politiquement exposée', i.ppe ? `oui${i.fonctionPpe ? ` (${i.fonctionPpe})` : ''}` : i.procheP ? 'proche d’une PPE' : 'non'],
  );

  const paragraphes = (d.expose ?? '').split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const blocs: Bloc[] = [
    { type: 'texte', texte: '1. Déclarant', gras: true, taille: 10 },
    {
      type: 'champs', champs: [
        ['Établissement', entete.raisonSociale], ['Agrément', v(entete.numeroAgrement)],
        ['Adresse', [entete.adresse, entete.ville].filter(Boolean).join(', ')], ['Téléphone', v(entete.telephones)],
        ['Déclaration', d.reference], ['Destinataire', d.autorite === AUTORITE ? 'Agence nationale d’investigation financière (ANIF)' : d.autorite],
      ],
    },
    { type: 'texte', texte: `2. Personne visée (${pp ? 'personne physique' : 'personne morale'})`, gras: true, taille: 10 },
    { type: 'champs', champs: personne },
    { type: 'texte', texte: '3. Opération en cause', gras: true, taille: 10 },
    {
      type: 'tableau',
      colonnes: [
        { titre: 'Date', largeur: 8 }, { titre: 'Opération', largeur: 13 }, { titre: 'Nature', largeur: 16 }, { titre: 'Compte', largeur: 11 },
        { titre: 'Montant', largeur: 12, align: 'droite' }, { titre: 'Règlement', largeur: 10 }, { titre: 'Origine des fonds', largeur: 14 },
      ],
      lignes: f.operations.map((o) => ({
        cellules: [dateFr(o.date), o.numero, o.type, v(o.compte), `${nombre(o.montant)} ${o.devise}`, v(o.modeReglement), v(o.origineFonds)],
      })),
      vide: 'L’alerte ne porte pas sur une opération : voir l’exposé des faits.',
    },
    { type: 'texte', texte: '4. Exposé des faits et motifs du soupçon', gras: true, taille: 10 },
    ...(paragraphes.length ? paragraphes : ['(à rédiger)']).map((t): Bloc => ({ type: 'texte', texte: t })),
    { type: 'texte', texte: '5. Alertes LAB-FT du client', gras: true, taille: 10 },
    {
      type: 'tableau',
      colonnes: [{ titre: 'Date', largeur: 10 }, { titre: 'Alerte', largeur: 40 }, { titre: 'Statut', largeur: 12 }],
      lignes: f.autresAlertes.map((a) => ({ cellules: [dateFr(a.date), a.type, STATUT_ALERTE[a.statut] ?? a.statut] })),
      vide: 'Aucune.',
    },
    { type: 'espace', hauteur: 8 },
    { type: 'texte', texte: '6. Signature du déclarant', gras: true, taille: 10 },
    {
      type: 'champs', champs: [
        ['Nom', projet ? '' : v(d.declarePar)], ['Date', projet ? '' : dateFr(d.dateDeclaration)],
      ],
    },
    { type: 'espace', hauteur: 30 },
    {
      type: 'texte', discret: true, texte: 'Document confidentiel. La déclaration de soupçon et ses suites ne doivent pas être portées à la '
        + 'connaissance du client ni de tiers (interdiction de divulgation).',
    },
  ];
  return {
    titre: 'Déclaration de soupçon',
    sousTitre: projet ? `${d.reference} — PROJET, non transmis` : `${d.reference} — transmise le ${dateFr(d.dateDeclaration)}`,
    arrete: d.dateDeclaration ?? d.creeLe.slice(0, 10),
    blocs,
  };
}

/** Fiche en projet, pour relecture : elle n'est pas archivée. */
export async function apercu(ex: Executant, l: Lecteur, id: number) {
  const f = await fiche(ex, l, id);
  const entete = await enteteEdition(ex);
  const pdf = await rendrePdf(document(f, entete, f.declaration.statut !== 'TRANSMISE'), entete, await logoEtablissement(ex));
  return { nom: `${f.declaration.reference}${f.declaration.statut === 'TRANSMISE' ? '' : '_projet'}.pdf`, contenu: pdf };
}

// ---------------------------------------------------------------------------------------------------------------
// Rédaction, transmission, annulation

async function lireVerrou(tx: sql.Transaction, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(tx), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(d.id AS INT) AS id, d.reference, d.statut, d.motif, CAST(d.id_alerte AS INT) AS idAlerte,
           CAST(CASE WHEN ${clientVisible('cl')} THEN 1 ELSE 0 END AS BIT) AS visible
    FROM conformite.declaration_soupcon d WITH (UPDLOCK, HOLDLOCK)
    JOIN referentiel.client cl ON cl.id = d.id_client
    WHERE d.id = @id`);
  const d = r.recordset[0] as { id: number; reference: string; statut: StatutDeclaration; motif: string | null; idAlerte: number | null; visible: boolean } | undefined;
  if (!d || !d.visible) throw new ErreurMetier(404, 'DECLARATION_INCONNUE', 'Déclaration introuvable.');
  return d;
}

const exigerBrouillon = (d: { statut: StatutDeclaration; reference: string }) => {
  if (d.statut !== 'BROUILLON') {
    throw new ErreurMetier(409, 'DECLARATION_FIGEE', `La déclaration ${d.reference} est ${d.statut === 'TRANSMISE' ? 'transmise' : 'annulée'} : elle ne change plus.`);
  }
};

async function poserStatut(tx: sql.Transaction, auteur: Auteur, id: number, statut: StatutDeclaration, trace: string | null) {
  await requete(tx).input('id', sql.BigInt, id).input('statut', sql.NVarChar(32), statut).input('trace', sql.NVarChar(sql.MAX), trace)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE conformite.declaration_soupcon
      SET statut = @statut, motif = CASE WHEN @trace IS NULL THEN motif ELSE CONCAT(motif, NCHAR(10), NCHAR(10), N'[Annulée] ', @trace) END,
          modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
}

async function journaliser(tx: sql.Transaction, auteur: Auteur, id: number, action: string, detail: Record<string, unknown>) {
  await auditer(tx, { idUtilisateur: auteur.id, action, entite: 'conformite.declaration_soupcon', idEntite: id, idConnexion: auteur.idConnexion, detail });
}

export async function rediger(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, expose: string) {
  exigerUtilisateur(auteur);
  const d = await lireVerrou(tx, l, id);
  exigerBrouillon(d);
  await requete(tx).input('id', sql.BigInt, id).input('motif', sql.NVarChar(sql.MAX), expose).input('auteur', sql.NVarChar(128), auteur.login)
    .query(`UPDATE conformite.declaration_soupcon SET motif = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await journaliser(tx, auteur, id, 'DECLARATION_SOUPCON_REDIGEE', { reference: d.reference, longueur: expose.length });
  return { id };
}

/** Transmission : date d'envoi, déclarant, fiche définitive archivée et versée au dossier de l'alerte. */
export async function transmettre(tx: sql.Transaction, auteur: Auteur, l: Lecteur, depot: doc.Depot, id: number, dateDeclaration: string) {
  const moi = exigerUtilisateur(auteur);
  const d = await lireVerrou(tx, l, id);
  exigerBrouillon(d);
  if ((d.motif ?? '').trim().length < EXPOSE_MIN) {
    throw new ErreurMetier(400, 'EXPOSE_INSUFFISANT', `Rédigez l’exposé des faits (${EXPOSE_MIN} caractères au moins) avant de transmettre.`);
  }
  if (dateDeclaration > jourDe(new Date())) throw new ErreurMetier(400, 'DATE_FUTURE', 'La date de transmission ne peut pas être future.');
  await requete(tx).input('id', sql.BigInt, id).input('d', sql.Date, dateDeclaration).input('u', sql.BigInt, moi)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE conformite.declaration_soupcon
      SET statut = N'TRANSMISE', date_declaration = @d, declare_par = @u, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  const f = await fiche(tx, l, id);
  const entete = await enteteEdition(tx);
  const pdf = await rendrePdf(document(f, entete, false), entete, await logoEtablissement(tx));
  const archive = await doc.archiverFichier(tx, auteur, depot, {
    typeEntite: 'DECLARATION_SOUPCON', idEntite: id, nomFichier: `${d.reference}.pdf`, dateDocument: dateDeclaration, reference: d.reference,
  }, pdf);
  await requete(tx).input('id', sql.BigInt, id).input('doc', sql.BigInt, archive.id)
    .query(`UPDATE conformite.declaration_soupcon SET id_document = @doc WHERE id = @id`);
  if (d.idAlerte) {
    await requete(tx).input('a', sql.BigInt, d.idAlerte).input('doc', sql.BigInt, archive.id).input('u', sql.BigInt, moi)
      .input('c', sql.NVarChar(sql.MAX), `Déclaration ${d.reference} transmise à l’ANIF le ${dateFr(dateDeclaration)}.`).query(`
        INSERT INTO conformite.alerte_traitement (id_alerte, action, commentaire, id_document, utilisateur)
        VALUES (@a, N'PIECE', @c, @doc, @u)`);
  }
  await journaliser(tx, auteur, id, 'DECLARATION_SOUPCON_TRANSMISE', { reference: d.reference, date: dateDeclaration, document: archive.id, empreinte: archive.empreinte });
  return { id, statut: 'TRANSMISE' as const, idDocument: archive.id };
}

/** Annulation d'un brouillon : l'alerte repart en analyse chez la personne qui annule. */
export async function annuler(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  exigerUtilisateur(auteur);
  const d = await lireVerrou(tx, l, id);
  exigerBrouillon(d);
  await poserStatut(tx, auteur, id, 'ANNULEE', motif);
  if (d.idAlerte) await alertes.rouvrir(tx, auteur, d.idAlerte, `Déclaration ${d.reference} annulée : ${motif}`);
  await journaliser(tx, auteur, id, 'DECLARATION_SOUPCON_ANNULEE', { reference: d.reference, motif });
  return { id, statut: 'ANNULEE' as const };
}

/** Pièce versée à une déclaration (accusé de réception de l'ANIF, réquisition, réponse…), même transmise. */
export async function verserPiece(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, depot: doc.Depot, id: number, m: { nomFichier: string; observations: string | null }, contenu: Buffer,
) {
  const d = await lireVerrou(tx, l, id);
  if (d.statut === 'ANNULEE') throw new ErreurMetier(409, 'DECLARATION_FIGEE', `La déclaration ${d.reference} est annulée.`);
  const p = await doc.deposerConfidentiel(tx, auteur, depot, { typeEntite: 'DECLARATION_SOUPCON', idEntite: id, ...m }, contenu);
  await journaliser(tx, auteur, id, 'DECLARATION_SOUPCON_PIECE', { reference: d.reference, document: p.id, nom: p.nom });
  return p;
}
