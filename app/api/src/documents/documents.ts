import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, resolve, sep } from 'node:path';
import { z } from 'zod';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import { dateIso, identifiant, optionnel } from '../http/schemas.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe } from '../noyau/calendrier.js';
import { jour, lireTout } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { inserer, mettreAJour, tracerModification, type Colonnes } from '../referentiel/ecriture.js';
import { auditer, historiser } from '../securite/depot.js';

/**
 * Pièces jointes (EXD-016, EXF-230, EXF-231) : un document se rattache à une entité (type + identifiant). Le fichier est
 * écrit sous la racine du dépôt, la ligne garde son chemin relatif, sa taille et son empreinte SHA-256. Un document ne
 * se supprime ni ne se modifie : il se retire, avec un motif (referentiel.TR_document_archive).
 */
export const ENTITES = ['TIERS', 'CLIENT', 'COMPTE_TITRE', 'DEMANDE_OUVERTURE', 'OPERATION', 'VIREMENT_INTERNE', 'SUCCESSION'] as const;
export type Entite = (typeof ENTITES)[number];

export interface Depot {
  /** Chemin absolu de la racine. */
  racine: string;
  tailleMax: number;
}

/** L'entité existe et le lecteur la voit (mêmes règles que les fiches : comptes sensibles, agences). */
const VISIBLE: Record<Entite, string> = {
  TIERS: `SELECT 1 AS ok FROM referentiel.tiers t WHERE t.id = @id
          AND NOT EXISTS (SELECT 1 FROM referentiel.client c WHERE c.id_tiers = t.id AND NOT ${clientVisible('c')})`,
  CLIENT: `SELECT 1 AS ok FROM referentiel.client c WHERE c.id = @id AND ${clientVisible('c')}`,
  COMPTE_TITRE: `SELECT 1 AS ok FROM tenue.compte_titre ct WHERE ct.id = @id AND ${compteVisible('ct')}`,
  DEMANDE_OUVERTURE: `SELECT 1 AS ok FROM tenue.demande_ouverture_compte d WHERE d.id = @id AND ${compteVisible('d')}`,
  OPERATION: `SELECT 1 AS ok FROM tenue.operation o LEFT JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
              WHERE o.id = @id AND (ct.id IS NULL OR ${compteVisible('ct')})`,
  VIREMENT_INTERNE: `SELECT 1 AS ok FROM tenue.virement_interne v
                     JOIN tenue.compte_especes ce ON ce.id = v.id_compte_especes_emetteur
                     JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
                     WHERE v.id = @id AND ${compteVisible('ct')}`,
  SUCCESSION: `SELECT 1 AS ok FROM marche.succession s JOIN tenue.compte_titre ct ON ct.id = s.id_compte_titre
               WHERE s.id = @id AND ${compteVisible('ct')}`,
};

async function exigerVisible(ex: Executant, l: Lecteur, entite: Entite, id: number) {
  // Les éditions d'états (ETAT) se lisent par la bibliothèque, qui applique ses propres droits.
  if (!(entite in VISIBLE)) throw new ErreurMetier(404, 'DOCUMENT_INCONNU', 'Document introuvable.');
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(VISIBLE[entite]);
  if (!r.recordset.length) throw new ErreurMetier(404, 'ENTITE_INCONNUE', 'Élément introuvable : la pièce ne peut s’y rattacher.');
}

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

// ---------------------------------------------------------------------------------------------------------------
// Fichiers

const TYPES_MIME: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', tif: 'image/tiff', tiff: 'image/tiff',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  odt: 'application/vnd.oasis.opendocument.text',
};
export const EXTENSIONS = Object.keys(TYPES_MIME);
/** Affichables dans le navigateur ; les autres se téléchargent. */
export const APERCU = new Set(['application/pdf', 'image/jpeg', 'image/png']);

/** Signature des formats courants : un fichier renommé est refusé. */
const SIGNATURES: Record<string, number[][]> = {
  pdf: [[0x25, 0x50, 0x44, 0x46]],
  png: [[0x89, 0x50, 0x4e, 0x47]],
  jpg: [[0xff, 0xd8, 0xff]],
  jpeg: [[0xff, 0xd8, 0xff]],
  tif: [[0x49, 0x49, 0x2a, 0x00], [0x4d, 0x4d, 0x00, 0x2a]],
  tiff: [[0x49, 0x49, 0x2a, 0x00], [0x4d, 0x4d, 0x00, 0x2a]],
  docx: [[0x50, 0x4b, 0x03, 0x04]],
  xlsx: [[0x50, 0x4b, 0x03, 0x04]],
  odt: [[0x50, 0x4b, 0x03, 0x04]],
  doc: [[0xd0, 0xcf, 0x11, 0xe0]],
  xls: [[0xd0, 0xcf, 0x11, 0xe0]],
};

/** Nom affiché : sans chemin ni caractère de contrôle. */
const nomPropre = (nom: string) => basename(nom.replaceAll('\\', '/')).replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(0, 255);

/** Les pièces reprises d'Atlantis n'ont pas de type enregistré : il se déduit de l'extension. */
const typeDeduit = <T extends { nom: string | null; typeMime: string | null }>(d: T): T =>
  d.typeMime || !d.nom ? d : { ...d, typeMime: TYPES_MIME[extname(d.nom).slice(1).toLowerCase()] ?? null };

const empreinte = (contenu: Buffer) => createHash('sha256').update(contenu).digest('hex');

/** Chemin absolu d'un chemin relatif enregistré, refusé s'il sort de la racine. */
function cheminAbsolu(depot: Depot, chemin: string) {
  const absolu = resolve(depot.racine, chemin);
  if (absolu !== depot.racine && !absolu.startsWith(depot.racine + sep)) {
    throw new ErreurMetier(500, 'CHEMIN_INVALIDE', 'Chemin de document hors du dépôt.');
  }
  return absolu;
}

// ---------------------------------------------------------------------------------------------------------------
// Lecture

export interface Document {
  id: number;
  typeEntite: Entite;
  idEntite: number;
  idTypeDocument: number | null;
  typeDocument: string | null;
  nom: string | null;
  typeMime: string | null;
  taille: number | null;
  dateDocument: string | null;
  dateFinValidite: string | null;
  reference: string | null;
  dateReception: string | null;
  observations: string | null;
  deposePar: string | null;
  deposeLe: string;
  retireLe: string | null;
  retirePar: string | null;
  motifRetrait: string | null;
  expire: boolean;
  atlantis: boolean;
  idDeposePar: number | null;
  loginDeposePar: string | null;
  /** Version corrigée : le document qu'elle remplace. */
  idPrecedent: number | null;
}

const COLONNES = `
  CAST(d.id AS INT) AS id, d.type_entite AS typeEntite, CAST(d.id_entite AS INT) AS idEntite,
  CAST(d.id_type_document AS INT) AS idTypeDocument, td.libelle AS typeDocument, d.nom_fichier AS nom,
  d.type_mime AS typeMime, CAST(d.taille AS INT) AS taille, ${jour('d.date_document', 'dateDocument')},
  ${jour('d.date_fin_validite', 'dateFinValidite')}, d.reference_piece AS reference, ${jour('d.date_reception', 'dateReception')},
  d.observations, COALESCE(NULLIF(LTRIM(CONCAT(ud.prenom, N' ', ud.nom)), N''), ud.login, d.cree_par) AS deposePar,
  CONVERT(CHAR(19), d.cree_le, 126) AS deposeLe, CONVERT(CHAR(19), d.retire_le, 126) AS retireLe,
  COALESCE(NULLIF(LTRIM(CONCAT(ur.prenom, N' ', ur.nom)), N''), ur.login) AS retirePar, d.motif_retrait AS motifRetrait,
  CAST(IIF(d.date_fin_validite < @jour, 1, 0) AS BIT) AS expire,
  CAST(IIF(d.legacy_table_atlantis IS NULL, 0, 1) AS BIT) AS atlantis, CAST(d.depose_par AS INT) AS idDeposePar, ud.login AS loginDeposePar,
  CAST(d.id_document_precedent AS INT) AS idPrecedent`;
const DEPUIS = `
  FROM referentiel.document d
  LEFT JOIN referentiel.type_document td ON td.id = d.id_type_document
  LEFT JOIN securite.utilisateur ud ON ud.id = d.depose_par
  LEFT JOIN securite.utilisateur ur ON ur.id = d.retire_par`;

export async function listerDocuments(ex: Executant, l: Lecteur, entite: Entite, idEntite: number): Promise<Document[]> {
  await exigerVisible(ex, l, entite, idEntite);
  const r = await requete(ex).input('e', sql.NVarChar(64), entite).input('id', sql.BigInt, idEntite).input('jour', sql.Date, jourDe(new Date()))
    .query(`SELECT ${COLONNES} ${DEPUIS} WHERE d.type_entite = @e AND d.id_entite = @id ORDER BY IIF(d.retire_le IS NULL, 0, 1), d.cree_le DESC, d.id DESC`);
  return (r.recordset as Document[]).map(typeDeduit);
}

export async function typesDocument(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, code, libelle, type_personne AS typePersonne, procuration
    FROM referentiel.type_document WHERE actif = 1 ORDER BY libelle`);
  return r.recordset as { id: number; code: string; libelle: string; typePersonne: 'PP' | 'PM' | null; procuration: boolean }[];
}

/** Contenu d'un document visible, vérifié contre son empreinte ; chaque lecture est tracée. */
export async function lireFichier(ex: Executant, auteur: Auteur, l: Lecteur, depot: Depot, idDocument: number) {
  const r = await requete(ex).input('id', sql.BigInt, idDocument).query(`
    SELECT d.type_entite AS entite, CAST(d.id_entite AS INT) AS idEntite, d.nom_fichier AS nom, d.chemin_fichier AS chemin,
           d.empreinte, d.type_mime AS typeMime
    FROM referentiel.document d WHERE d.id = @id`);
  const d = r.recordset[0] as { entite: Entite; idEntite: number; nom: string | null; chemin: string | null; empreinte: string | null; typeMime: string | null } | undefined;
  if (!d) throw new ErreurMetier(404, 'DOCUMENT_INCONNU', 'Document introuvable.');
  await exigerVisible(ex, l, d.entite, d.idEntite);
  if (!d.chemin) throw new ErreurMetier(404, 'FICHIER_ABSENT', 'Ce document n’a pas de fichier.');
  let contenu: Buffer;
  try {
    contenu = await readFile(cheminAbsolu(depot, d.chemin));
  } catch (e) {
    if (e instanceof ErreurMetier) throw e;
    throw new ErreurMetier(404, 'FICHIER_ABSENT', 'Le fichier de ce document est introuvable dans le dépôt.');
  }
  if (d.empreinte && empreinte(contenu) !== d.empreinte.toLowerCase()) {
    throw new ErreurMetier(409, 'FICHIER_ALTERE', 'Le fichier ne correspond plus à celui déposé : il a été modifié dans le dépôt.');
  }
  await auditer(ex, {
    idUtilisateur: auteur.id, action: 'DOCUMENT_TELECHARGE', entite: 'referentiel.document', idEntite: idDocument,
    idConnexion: auteur.idConnexion, detail: { typeEntite: d.entite, idEntite: d.idEntite, nom: d.nom },
  });
  const extension = extname(d.nom ?? d.chemin).slice(1).toLowerCase();
  return { nom: d.nom ?? basename(d.chemin), typeMime: d.typeMime ?? TYPES_MIME[extension] ?? 'application/octet-stream', contenu };
}

// ---------------------------------------------------------------------------------------------------------------
// Dépôt et retrait

export const metaDepot = z.object({
  typeEntite: z.enum(ENTITES),
  idEntite: identifiant,
  idTypeDocument: identifiant.nullish().transform((v) => v ?? null),
  nomFichier: z.string().trim().min(1).max(255),
  dateDocument: dateIso.nullish().transform((v) => v ?? null),
  dateFinValidite: dateIso.nullish().transform((v) => v ?? null),
  referencePiece: optionnel(128),
  observations: optionnel(2000),
});
export type MetaDepot = z.infer<typeof metaDepot>;

/** Type de pièce actif et dates cohérentes. */
async function verifierMeta(tx: sql.Transaction, m: { idTypeDocument: number | null; dateDocument: string | null; dateFinValidite: string | null }) {
  if (m.idTypeDocument != null) {
    const t = await requete(tx).input('t', sql.BigInt, m.idTypeDocument).query(`SELECT 1 AS ok FROM referentiel.type_document WHERE id = @t AND actif = 1`);
    if (!t.recordset.length) throw new ErreurMetier(400, 'TYPE_DOCUMENT_INCONNU', 'Type de document inconnu ou désactivé.');
  }
  if (m.dateDocument && m.dateFinValidite && m.dateFinValidite < m.dateDocument) {
    throw new ErreurMetier(400, 'VALIDITE_INCOHERENTE', 'La fin de validité précède la date du document.');
  }
}

/** Ligne du document, son audit et son historique. */
async function enregistrer(tx: sql.Transaction, auteur: Auteur, idUtilisateur: number, valeurs: Colonnes, remplace: number | null) {
  const id = await inserer(tx, 'referentiel.document', valeurs, auteur);
  const idEv = await auditer(tx, {
    idUtilisateur, action: remplace ? 'DOCUMENT_REMPLACE' : 'DOCUMENT_DEPOSE', entite: 'referentiel.document', idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { typeEntite: valeurs.type_entite, idEntite: valeurs.id_entite, nom: valeurs.nom_fichier, taille: valeurs.taille, remplace },
  });
  await historiser(tx, idEv, 'referentiel.document', id, {}, valeurs);
  return id;
}

export async function deposer(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, depot: Depot, m: MetaDepot, contenu: Buffer, remplace: number | null = null,
) {
  exigerUtilisateur(auteur);
  await exigerVisible(tx, l, m.typeEntite, m.idEntite);
  return ecrirePiece(tx, auteur, depot, m, contenu, remplace);
}

/**
 * Pièces de la conformité (dossier d'une alerte, déclaration de soupçon) : hors des routes génériques, pour que
 * personne d'autre n'apprenne qu'un client est suspect. Le module appelant contrôle l'accès à l'entité.
 */
export const ENTITES_CONFIDENTIELLES = ['ALERTE_LABFT', 'DECLARATION_SOUPCON'] as const;
export type EntiteConfidentielle = (typeof ENTITES_CONFIDENTIELLES)[number];

export async function deposerConfidentiel(
  tx: sql.Transaction, auteur: Auteur, depot: Depot,
  m: { typeEntite: EntiteConfidentielle; idEntite: number; nomFichier: string; observations: string | null }, contenu: Buffer,
) {
  return ecrirePiece(tx, auteur, depot, {
    ...m, idTypeDocument: null, dateDocument: null, dateFinValidite: null, referencePiece: null,
  }, contenu, null);
}

/** Contenu d'une pièce de la conformité, vérifié contre son empreinte ; chaque lecture est tracée. */
export async function lireFichierConfidentiel(ex: Executant, auteur: Auteur, depot: Depot, idDocument: number) {
  const r = await requete(ex).input('id', sql.BigInt, idDocument).query(`
    SELECT d.type_entite AS entite, CAST(d.id_entite AS INT) AS idEntite, d.nom_fichier AS nom, d.chemin_fichier AS chemin,
           d.empreinte, d.type_mime AS typeMime
    FROM referentiel.document d WHERE d.id = @id`);
  const d = r.recordset[0] as { entite: string; idEntite: number; nom: string | null; chemin: string | null; empreinte: string | null; typeMime: string | null } | undefined;
  if (!d || !(ENTITES_CONFIDENTIELLES as readonly string[]).includes(d.entite)) {
    throw new ErreurMetier(404, 'DOCUMENT_INCONNU', 'Document introuvable.');
  }
  if (!d.chemin) throw new ErreurMetier(404, 'FICHIER_ABSENT', 'Ce document n’a pas de fichier.');
  const contenu = await contenuVerifie(depot, d.chemin, d.empreinte);
  await auditer(ex, {
    idUtilisateur: auteur.id, action: 'DOCUMENT_TELECHARGE', entite: 'referentiel.document', idEntite: idDocument,
    idConnexion: auteur.idConnexion, detail: { typeEntite: d.entite, idEntite: d.idEntite, nom: d.nom },
  });
  const extension = extname(d.nom ?? d.chemin).slice(1).toLowerCase();
  return { nom: d.nom ?? basename(d.chemin), typeMime: d.typeMime ?? TYPES_MIME[extension] ?? 'application/octet-stream', contenu };
}

async function ecrirePiece(
  tx: sql.Transaction, auteur: Auteur, depot: Depot,
  m: Omit<MetaDepot, 'typeEntite'> & { typeEntite: Entite | EntiteConfidentielle }, contenu: Buffer, remplace: number | null,
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const nom = nomPropre(m.nomFichier);
  const extension = extname(nom).slice(1).toLowerCase();
  const typeMime = TYPES_MIME[extension];
  if (!nom || !typeMime) {
    throw new ErreurMetier(400, 'FORMAT_REFUSE', `Format refusé : fichiers ${EXTENSIONS.map((e) => e.toUpperCase()).join(', ')} seulement.`);
  }
  if (!contenu.length) throw new ErreurMetier(400, 'FICHIER_VIDE', 'Le fichier est vide.');
  if (contenu.length > depot.tailleMax) {
    throw new ErreurMetier(413, 'FICHIER_TROP_GROS', `Le fichier dépasse ${Math.round(depot.tailleMax / 1_048_576)} Mo.`);
  }
  const signatures = SIGNATURES[extension];
  if (signatures && !signatures.some((s) => s.every((b, i) => contenu[i] === b))) {
    throw new ErreurMetier(400, 'FICHIER_INVALIDE', `Le contenu ne correspond pas à un fichier ${extension.toUpperCase()}.`);
  }
  await verifierMeta(tx, m);

  const aujourdhui = jourDe(new Date());
  const chemin = ['pieces', aujourdhui.slice(0, 4), aujourdhui.slice(5, 7), `${randomUUID()}.${extension}`].join('/');
  const absolu = cheminAbsolu(depot, chemin);
  await mkdir(dirname(absolu), { recursive: true });
  await writeFile(absolu, contenu, { flag: 'wx' });
  try {
    const valeurs = {
      type_entite: m.typeEntite, id_entite: m.idEntite, id_type_document: m.idTypeDocument, nom_fichier: nom, chemin_fichier: chemin,
      taille: contenu.length, empreinte: empreinte(contenu), type_mime: typeMime, date_document: m.dateDocument,
      date_fin_validite: m.dateFinValidite, reference_piece: m.referencePiece, date_reception: aujourdhui, depose_par: idUtilisateur,
      observations: m.observations, id_document_precedent: remplace,
    };
    const id = await enregistrer(tx, auteur, idUtilisateur, valeurs, remplace);
    return { id, nom };
  } catch (e) {
    await unlink(absolu).catch(() => undefined);
    throw e;
  }
}

/**
 * Fichier produit par l'application (édition d'un état archivée, CNF-004 ; lot d'export comptable ; déclaration de soupçon) :
 * écrit sous editions/AAAA/MM et enregistré comme document de l'entité donnée, avec son empreinte.
 */
export async function archiverFichier(
  tx: sql.Transaction, auteur: Auteur, depot: Depot,
  m: { typeEntite: 'ETAT' | 'EXPORT_COMPTABLE' | 'DECLARATION_SOUPCON'; idEntite: number; nomFichier: string; dateDocument: string | null; reference: string | null },
  contenu: Buffer,
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const nom = nomPropre(m.nomFichier);
  const extension = extname(nom).slice(1).toLowerCase();
  const typeMime = TYPES_MIME[extension];
  if (!typeMime || !contenu.length) throw new ErreurMetier(500, 'FICHIER_INVALIDE', 'Fichier d’édition invalide.');
  const aujourdhui = jourDe(new Date());
  const chemin = ['editions', aujourdhui.slice(0, 4), aujourdhui.slice(5, 7), `${randomUUID()}.${extension}`].join('/');
  const absolu = cheminAbsolu(depot, chemin);
  await mkdir(dirname(absolu), { recursive: true });
  await writeFile(absolu, contenu, { flag: 'wx' });
  try {
    const signature = empreinte(contenu);
    const valeurs = {
      type_entite: m.typeEntite, id_entite: m.idEntite, id_type_document: null, nom_fichier: nom, chemin_fichier: chemin,
      taille: contenu.length, empreinte: signature, type_mime: typeMime, date_document: m.dateDocument, date_fin_validite: null,
      reference_piece: m.reference, date_reception: aujourdhui, depose_par: idUtilisateur, observations: null, id_document_precedent: null,
    };
    return { id: await enregistrer(tx, auteur, idUtilisateur, valeurs, null), empreinte: signature, chemin: absolu };
  } catch (e) {
    await unlink(absolu).catch(() => undefined);
    throw e;
  }
}

/** Contenu d'un fichier du dépôt, refusé s'il ne correspond plus à son empreinte. */
export async function contenuVerifie(depot: Depot, chemin: string, signature: string | null) {
  let contenu: Buffer;
  try {
    contenu = await readFile(cheminAbsolu(depot, chemin));
  } catch (e) {
    if (e instanceof ErreurMetier) throw e;
    throw new ErreurMetier(404, 'FICHIER_ABSENT', 'Le fichier de ce document est introuvable dans le dépôt.');
  }
  if (signature && empreinte(contenu) !== signature.toLowerCase()) {
    throw new ErreurMetier(409, 'FICHIER_ALTERE', 'Le fichier ne correspond plus à celui déposé : il a été modifié dans le dépôt.');
  }
  return contenu;
}

export const empreinteDe = empreinte;

export async function retirer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, idDocument: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const r = await requete(tx).input('id', sql.BigInt, idDocument).query(`
    SELECT d.type_entite AS entite, CAST(d.id_entite AS INT) AS idEntite, d.nom_fichier AS nom, d.retire_le AS retireLe
    FROM referentiel.document d WITH (UPDLOCK, HOLDLOCK) WHERE d.id = @id`);
  const d = r.recordset[0] as { entite: Entite; idEntite: number; nom: string | null; retireLe: Date | null } | undefined;
  if (!d) throw new ErreurMetier(404, 'DOCUMENT_INCONNU', 'Document introuvable.');
  await exigerVisible(tx, l, d.entite, d.idEntite);
  if (d.retireLe) throw new ErreurMetier(409, 'DOCUMENT_RETIRE', 'Ce document est déjà retiré.');
  if (motif.length < 10) throw new ErreurMetier(400, 'MOTIF_REQUIS', 'Le retrait se motive (10 caractères au moins).');
  await requete(tx).input('id', sql.BigInt, idDocument).input('u', sql.BigInt, idUtilisateur).input('m', sql.NVarChar(500), motif)
    .input('login', sql.NVarChar(128), auteur.login).query(`
      UPDATE referentiel.document SET retire_le = SYSUTCDATETIME(), retire_par = @u, motif_retrait = @m,
             modifie_le = SYSUTCDATETIME(), modifie_par = @login
      WHERE id = @id`);
  const idEv = await auditer(tx, {
    idUtilisateur, action: 'DOCUMENT_RETIRE', entite: 'referentiel.document', idEntite: idDocument, idConnexion: auteur.idConnexion,
    detail: { typeEntite: d.entite, idEntite: d.idEntite, nom: d.nom, motif },
  });
  await historiser(tx, idEv, 'referentiel.document', idDocument, { motif_retrait: null }, { motif_retrait: motif });
  return { id: idDocument };
}

export const metaRemplacement = z.object({
  idTypeDocument: identifiant.nullish().transform((v) => v ?? null),
  /** Absent : la version corrigée reprend le fichier déposé (seules les informations changent). */
  nomFichier: z.string().trim().min(1).max(255).nullish().transform((v) => v ?? null),
  dateDocument: dateIso.nullish().transform((v) => v ?? null),
  dateFinValidite: dateIso.nullish().transform((v) => v ?? null),
  referencePiece: optionnel(128),
  observations: optionnel(2000),
  motif: z.string().trim().max(400),
});
export type MetaRemplacement = z.infer<typeof metaRemplacement>;

/**
 * Corrige une pièce sans la modifier (EXF-231) : une nouvelle version, avec ou sans nouveau fichier, désigne la
 * précédente, qui est retirée avec le motif. L'auteur du dépôt corrige le sien ; la pièce d'un autre demande le droit de retrait.
 */
export async function remplacer(
  tx: sql.Transaction, auteur: Auteur, l: Lecteur, depot: Depot, idDocument: number, m: MetaRemplacement, contenu: Buffer | null,
  retraitAutorise: boolean,
) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const r = await requete(tx).input('id', sql.BigInt, idDocument).query(`
    SELECT d.type_entite AS entite, CAST(d.id_entite AS INT) AS idEntite, d.nom_fichier AS nom, d.chemin_fichier AS chemin,
           d.taille, d.empreinte, d.type_mime AS typeMime, CAST(d.depose_par AS INT) AS deposePar, d.retire_le AS retireLe
    FROM referentiel.document d WITH (UPDLOCK, HOLDLOCK) WHERE d.id = @id`);
  const d = r.recordset[0] as {
    entite: Entite; idEntite: number; nom: string | null; chemin: string | null; taille: number | null; empreinte: string | null;
    typeMime: string | null; deposePar: number | null; retireLe: Date | null;
  } | undefined;
  if (!d) throw new ErreurMetier(404, 'DOCUMENT_INCONNU', 'Document introuvable.');
  await exigerVisible(tx, l, d.entite, d.idEntite);
  if (d.retireLe) throw new ErreurMetier(409, 'DOCUMENT_RETIRE', 'Ce document est déjà retiré : il ne se remplace plus.');
  if (!retraitAutorise && d.deposePar !== idUtilisateur) {
    throw new ErreurMetier(403, 'REMPLACEMENT_INTERDIT', 'Vous corrigez vos propres dépôts ; la pièce d’un autre se remplace avec le droit de retrait.');
  }
  if (m.motif.length < 10) throw new ErreurMetier(400, 'MOTIF_REQUIS', 'Dites ce qui est corrigé (10 caractères au moins).');

  const meta = {
    typeEntite: d.entite, idEntite: d.idEntite, idTypeDocument: m.idTypeDocument, dateDocument: m.dateDocument,
    dateFinValidite: m.dateFinValidite, referencePiece: m.referencePiece, observations: m.observations,
  };
  let nouveau: { id: number; nom: string | null };
  if (contenu && contenu.length) {
    if (!m.nomFichier) throw new ErreurMetier(400, 'NOM_REQUIS', 'Le nom du nouveau fichier manque.');
    nouveau = await deposer(tx, auteur, l, depot, { ...meta, nomFichier: m.nomFichier }, contenu, idDocument);
  } else {
    if (!d.chemin) throw new ErreurMetier(400, 'FICHIER_ATTENDU', 'Ce document n’a pas de fichier : joignez-en un.');
    await verifierMeta(tx, meta);
    const valeurs = {
      type_entite: d.entite, id_entite: d.idEntite, id_type_document: m.idTypeDocument, nom_fichier: d.nom, chemin_fichier: d.chemin,
      taille: d.taille, empreinte: d.empreinte, type_mime: d.typeMime, date_document: m.dateDocument, date_fin_validite: m.dateFinValidite,
      reference_piece: m.referencePiece, date_reception: jourDe(new Date()), depose_par: idUtilisateur, observations: m.observations,
      id_document_precedent: idDocument,
    };
    nouveau = { id: await enregistrer(tx, auteur, idUtilisateur, valeurs, idDocument), nom: d.nom };
  }
  await retirer(tx, auteur, l, idDocument, `Remplacé par une version corrigée : ${m.motif}`);
  return nouveau;
}

// ---------------------------------------------------------------------------------------------------------------
// Pièces exigées (RGM-025)

export interface PieceExigee {
  idTypeDocument: number;
  libelle: string;
  /** PRESENTE, EXPIREE ou MANQUANTE. */
  etat: 'PRESENTE' | 'EXPIREE' | 'MANQUANTE';
  finValidite: string | null;
  idDocument: number | null;
}

/**
 * État des pièces exigées pour une personne : une pièce compte si un document non retiré de ce type est rattaché au
 * tiers, au client, à l'un de ses comptes ou à l'une de ses demandes d'ouverture ; la plus récente fait foi.
 */
export async function piecesExigees(
  ex: Executant, cible: { typePersonne: 'PP' | 'PM'; typesCompte: string[]; idClient: number }, aujourdhui: string,
): Promise<PieceExigee[]> {
  const r = await requete(ex).input('tp', sql.NVarChar(2), cible.typePersonne).input('c', sql.BigInt, cible.idClient)
    .input('types', sql.NVarChar(sql.MAX), JSON.stringify(cible.typesCompte)).input('jour', sql.Date, aujourdhui).query(`
      WITH rattaches AS (
        SELECT N'CLIENT' AS e, c.id AS id FROM referentiel.client c WHERE c.id = @c
        UNION ALL SELECT N'TIERS', c.id_tiers FROM referentiel.client c WHERE c.id = @c
        UNION ALL SELECT N'COMPTE_TITRE', ct.id FROM tenue.compte_titre ct WHERE ct.id_client = @c
        UNION ALL SELECT N'DEMANDE_OUVERTURE', d.id FROM tenue.demande_ouverture_compte d WHERE d.id_client = @c
      ),
      exigees AS (
        SELECT DISTINCT td.id, td.libelle FROM referentiel.type_document_exigence x
        JOIN referentiel.type_document td ON td.id = x.id_type_document AND td.actif = 1
        WHERE x.obligatoire = 1 AND (x.type_personne IS NULL OR x.type_personne = @tp)
          AND (x.type_compte IS NULL OR x.type_compte IN (SELECT value FROM OPENJSON(@types)))
      )
      SELECT CAST(e.id AS INT) AS idTypeDocument, e.libelle, CAST(d.id AS INT) AS idDocument,
             ${jour('d.date_fin_validite', 'finValidite')},
             CASE WHEN d.id IS NULL THEN N'MANQUANTE' WHEN d.date_fin_validite < @jour THEN N'EXPIREE' ELSE N'PRESENTE' END AS etat
      FROM exigees e
      OUTER APPLY (SELECT TOP (1) doc.id, doc.date_fin_validite FROM referentiel.document doc
                   JOIN rattaches ra ON ra.e = doc.type_entite AND ra.id = doc.id_entite
                   WHERE doc.id_type_document = e.id AND doc.retire_le IS NULL
                   ORDER BY IIF(doc.date_fin_validite IS NULL OR doc.date_fin_validite >= @jour, 0, 1), doc.cree_le DESC, doc.id DESC) d
      ORDER BY e.libelle`);
  return r.recordset as PieceExigee[];
}

/** Libellés des pièces exigées absentes ou expirées, pour la liste « dossier incomplet ». */
export const piecesManquantes = (pieces: PieceExigee[]) =>
  pieces.filter((p) => p.etat !== 'PRESENTE').map((p) =>
    p.etat === 'EXPIREE' ? `Pièce expirée : ${p.libelle} (le ${p.finValidite!.split('-').reverse().join('/')})` : `Pièce manquante : ${p.libelle}`);

// ---------------------------------------------------------------------------------------------------------------
// Dossier client (EXF-134)

export async function dossierClient(ex: Executant, l: Lecteur, idClient: number, voitDocuments: boolean) {
  await exigerVisible(ex, l, 'CLIENT', idClient);
  const aujourdhui = jourDe(new Date());
  const lignes = await lireTout(ex, (r) => avecLecteur(r, l).input('c', sql.BigInt, idClient).input('jour', sql.Date, aujourdhui), {
    client: `
      SELECT CAST(c.id_tiers AS INT) AS idTiers, t.type_tiers AS typePersonne,
             (SELECT STRING_AGG(ct.type_compte, N'|') FROM tenue.compte_titre ct WHERE ct.id_client = c.id AND ct.type_compte IS NOT NULL) AS typesCompte,
             (SELECT TOP (1) CONVERT(CHAR(10), p.date_expiration, 23) FROM referentiel.piece_identite p WHERE p.id_tiers = c.id_tiers
              ORDER BY p.date_expiration DESC, p.id DESC) AS expiration,
             (SELECT COUNT(*) FROM referentiel.piece_identite p WHERE p.id_tiers = c.id_tiers) AS nbPieces
      FROM referentiel.client c JOIN referentiel.tiers t ON t.id = c.id_tiers WHERE c.id = @c`,
    documents: `
      SELECT ${COLONNES},
             CASE d.type_entite WHEN N'COMPTE_TITRE' THEN ct.numero WHEN N'DEMANDE_OUVERTURE' THEN dem.numero_demande END AS rattachement
      ${DEPUIS}
      LEFT JOIN tenue.compte_titre ct ON d.type_entite = N'COMPTE_TITRE' AND ct.id = d.id_entite
      LEFT JOIN tenue.demande_ouverture_compte dem ON d.type_entite = N'DEMANDE_OUVERTURE' AND dem.id = d.id_entite
      WHERE (d.type_entite = N'CLIENT' AND d.id_entite = @c)
         OR (d.type_entite = N'TIERS' AND d.id_entite = (SELECT id_tiers FROM referentiel.client WHERE id = @c))
         OR (d.type_entite = N'COMPTE_TITRE' AND ct.id_client = @c AND ${compteVisible('ct')})
         OR (d.type_entite = N'DEMANDE_OUVERTURE' AND dem.id_client = @c AND ${compteVisible('dem')})
      ORDER BY IIF(d.retire_le IS NULL, 0, 1), d.cree_le DESC, d.id DESC`,
    comptesBancaires: `
      SELECT CAST(b.id AS INT) AS id, ct.numero AS compte, COALESCE(s.sigle, s.raison_sociale) AS banque, b.agence_bancaire AS agence,
             b.numero_compte AS numero, b.iban, b.actif
      FROM tenue.compte_bancaire_client b
      JOIN tenue.compte_titre ct ON ct.id = b.id_compte_titre
      LEFT JOIN referentiel.societe s ON s.id = b.id_societe
      WHERE ct.id_client = @c AND ${compteVisible('ct')}
      ORDER BY b.actif DESC, ct.numero, b.id`,
  });
  const c = lignes.client[0] as unknown as { idTiers: number; typePersonne: 'PP' | 'PM'; typesCompte: string | null; expiration: string | null; nbPieces: number };
  const pieces = await piecesExigees(ex, { typePersonne: c.typePersonne, typesCompte: c.typesCompte?.split('|') ?? [], idClient }, aujourdhui);
  const manquants = piecesManquantes(pieces);
  if (c.typePersonne === 'PP' && !c.nbPieces) manquants.unshift('Pièce d’identité : aucune pièce enregistrée');
  else if (c.expiration && c.expiration < aujourdhui) manquants.unshift(`Pièce d’identité expirée le ${c.expiration.split('-').reverse().join('/')}`);
  return {
    idTiers: c.idTiers,
    manquants,
    pieces,
    documents: voitDocuments ? (lignes.documents as unknown as (Document & { rattachement: string | null })[]).map(typeDeduit) : null,
    comptesBancaires: lignes.comptesBancaires as unknown as { id: number; compte: string; banque: string | null; agence: string | null; numero: string; iban: string | null; actif: boolean }[],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Paramétrage des pièces exigées (RGM-025)

export async function listerExigences(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(x.id AS INT) AS id, CAST(x.id_type_document AS INT) AS idTypeDocument, td.libelle AS typeDocument, td.actif AS typeActif,
           x.type_personne AS typePersonne, x.type_compte AS typeCompte, x.obligatoire
    FROM referentiel.type_document_exigence x JOIN referentiel.type_document td ON td.id = x.id_type_document
    ORDER BY x.obligatoire DESC, td.libelle, x.type_personne, x.type_compte`);
  return r.recordset as { id: number; idTypeDocument: number; typeDocument: string; typeActif: boolean; typePersonne: 'PP' | 'PM' | null; typeCompte: string | null; obligatoire: boolean }[];
}

/** Types de compte proposés au paramétrage des pièces exigées. */
export async function typesCompte(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT code, libelle FROM referentiel.liste_valeur WHERE code_domaine = N'TYPE_COMPTE' AND actif = 1 ORDER BY ordre, libelle`);
  return r.recordset as { code: string; libelle: string }[];
}

export const saisieExigence = z.object({
  idTypeDocument: identifiant,
  typePersonne: z.enum(['PP', 'PM']).nullish().transform((v) => v ?? null),
  typeCompte: optionnel(64),
  obligatoire: z.boolean().default(true),
});

export async function ajouterExigence(tx: sql.Transaction, auteur: Auteur, s: z.infer<typeof saisieExigence>) {
  const t = await requete(tx).input('t', sql.BigInt, s.idTypeDocument).query(`SELECT 1 AS ok FROM referentiel.type_document WHERE id = @t AND actif = 1`);
  if (!t.recordset.length) throw new ErreurMetier(400, 'TYPE_DOCUMENT_INCONNU', 'Type de document inconnu ou désactivé.');
  if (s.typeCompte) {
    const k = await requete(tx).input('k', sql.NVarChar(64), s.typeCompte).query(`
      SELECT 1 AS ok FROM referentiel.liste_valeur WHERE code_domaine = N'TYPE_COMPTE' AND code = @k AND actif = 1`);
    if (!k.recordset.length) throw new ErreurMetier(400, 'VALEUR_INCONNUE', 'Type de compte inconnu.');
  }
  const d = await requete(tx).input('t', sql.BigInt, s.idTypeDocument).input('p', sql.NVarChar(2), s.typePersonne).input('k', sql.NVarChar(64), s.typeCompte)
    .query(`SELECT 1 AS ok FROM referentiel.type_document_exigence WHERE id_type_document = @t
            AND type_personne IS NOT DISTINCT FROM @p AND type_compte IS NOT DISTINCT FROM @k`);
  if (d.recordset.length) throw new ErreurMetier(409, 'EXIGENCE_EXISTANTE', 'Cette pièce est déjà exigée pour ces personnes et ces comptes.');
  const valeurs = { id_type_document: s.idTypeDocument, type_personne: s.typePersonne, type_compte: s.typeCompte, obligatoire: s.obligatoire };
  const id = await inserer(tx, 'referentiel.type_document_exigence', valeurs, auteur);
  await tracerModification(tx, auteur, 'EXIGENCE_DOCUMENT_AJOUTEE', 'referentiel.type_document_exigence', id,
    [{ table: 'referentiel.type_document_exigence', id, avant: {}, apres: valeurs, changees: Object.keys(valeurs) }], {});
  return { id };
}

export async function changerExigence(tx: sql.Transaction, auteur: Auteur, id: number, obligatoire: boolean) {
  const r = await mettreAJour(tx, 'referentiel.type_document_exigence', 'id', id, { obligatoire }, auteur);
  if (!r) throw new ErreurMetier(404, 'EXIGENCE_INCONNUE', 'Exigence introuvable.');
  await tracerModification(tx, auteur, 'EXIGENCE_DOCUMENT_MODIFIEE', 'referentiel.type_document_exigence', id,
    [{ table: 'referentiel.type_document_exigence', id, avant: r.avant, apres: { obligatoire }, changees: r.changees }], {});
  return { id };
}
