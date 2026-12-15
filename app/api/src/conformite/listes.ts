import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { champs } from '../echange/fichiers.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { filtrer } from './filtrage.js';
import { clientLieAElement } from './liensRisque.js';
import { jourDeReference } from './surveillance.js';

/**
 * Paramètres LAB-FT (EXF-240, Q-17, Q-92) : listes de sanctions, de personnes politiquement exposées et liste interne,
 * avec leurs inscrits ; pays, fonctions et secteurs d'activité à risque.
 *
 * Une liste reçue d'une autorité (ONU, UE, OFAC, ANIF…) s'importe en CSV : le premier fichier remplit la liste vide,
 * les suivants en font une nouvelle version complète ; la version précédente est désactivée, ses inscrits restent pour
 * l'historique des filtrages. Les inscrits se saisissent
 * aussi à la main (liste interne surtout) et se radient, sans s'effacer. Chaque ajout est aussitôt rapproché de tous
 * les clients (filtrage.ts).
 */

export const DROIT_GERER = 'CONFORMITE.LISTES.GERER';
export const TYPES_LISTE = ['SANCTION', 'PPE', 'INTERNE'] as const;
export const TYPES_ELEMENT = ['PAYS', 'FONCTION', 'SECTEUR_ACTIVITE'] as const;
export const IMPORT_MAX = 50_000;

// ---------------------------------------------------------------------------------------------------------------
// Listes

export async function listerListes(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(l.id AS INT) AS id, l.code, l.libelle, l.type_liste AS type, l.source, ${jour('l.date_version', 'dateVersion')}, l.actif,
           (SELECT COUNT(*) FROM conformite.liste_sanction_entree e WHERE e.id_liste_sanction = l.id
              AND (e.date_radiation IS NULL OR e.date_radiation > CAST(GETDATE() AS DATE))) AS inscrits,
           (SELECT COUNT(*) FROM conformite.liste_sanction_entree e WHERE e.id_liste_sanction = l.id) AS lignes,
           (SELECT COUNT(*) FROM conformite.liste_sanction v WHERE v.code = l.code) AS versions
    FROM conformite.liste_sanction l
    ORDER BY l.actif DESC, l.type_liste, l.code, l.date_version DESC`);
  return r.recordset.map((x) => ({ ...x, actif: Boolean(x.actif), inscrits: Number(x.inscrits), lignes: Number(x.lignes), versions: Number(x.versions) }));
}

export interface SaisieListe { code: string; libelle: string; type: (typeof TYPES_LISTE)[number]; source: string | null; dateVersion: string }

export async function creerListe(tx: sql.Transaction, auteur: Auteur, s: SaisieListe) {
  const code = s.code.trim().toUpperCase();
  const deja = await requete(tx).input('code', sql.NVarChar(32), code).query(`SELECT 1 AS x FROM conformite.liste_sanction WHERE code = @code`);
  if (deja.recordset.length) throw new ErreurMetier(409, 'LISTE_EXISTANTE', `La liste ${code} existe déjà : importez-en une nouvelle version.`);
  const r = await requete(tx).input('code', sql.NVarChar(32), code).input('libelle', sql.NVarChar(255), s.libelle)
    .input('type', sql.NVarChar(32), s.type).input('source', sql.NVarChar(255), s.source).input('d', sql.Date, s.dateVersion)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO conformite.liste_sanction (code, libelle, type_liste, source, date_version, cree_par)
      OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@code, @libelle, @type, @source, @d, @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'LISTE_LABFT_CREEE', entite: 'conformite.liste_sanction', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { ...s, code },
  });
  return { id };
}

async function lireListe(ex: Executant, id: number, verrou = false) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CAST(id AS INT) AS id, code, libelle, type_liste AS type, source, ${jour('date_version', 'dateVersion')}, actif
    FROM conformite.liste_sanction ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} WHERE id = @id`);
  const l = r.recordset[0] as { id: number; code: string; libelle: string; type: string; source: string | null; dateVersion: string; actif: boolean } | undefined;
  if (!l) throw new ErreurMetier(404, 'LISTE_INCONNUE', 'Liste introuvable.');
  return l;
}

/** Libellé, source ; une version désactivée ne sert plus au filtrage, une version réactivée y revient. */
export async function modifierListe(tx: sql.Transaction, auteur: Auteur, id: number, s: { libelle: string; source: string | null; actif: boolean }) {
  const l = await lireListe(tx, id, true);
  if (s.actif && !l.actif) {
    const autre = await requete(tx).input('code', sql.NVarChar(32), l.code).input('id', sql.BigInt, id).query(`
      SELECT 1 AS x FROM conformite.liste_sanction WHERE code = @code AND id <> @id AND actif = 1`);
    if (autre.recordset.length) throw new ErreurMetier(409, 'AUTRE_VERSION_ACTIVE', `Une autre version de la liste ${l.code} est active : désactivez-la d’abord.`);
  }
  await requete(tx).input('id', sql.BigInt, id).input('libelle', sql.NVarChar(255), s.libelle).input('source', sql.NVarChar(255), s.source)
    .input('actif', sql.Bit, s.actif).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE conformite.liste_sanction SET libelle = @libelle, source = @source, actif = @actif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'LISTE_LABFT_MODIFIEE', entite: 'conformite.liste_sanction', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { avant: { libelle: l.libelle, source: l.source, actif: Boolean(l.actif) }, apres: s },
  });
  const filtrage = s.actif && !l.actif ? await filtrer(tx, auteur, { declencheur: 'MISE_A_JOUR_LISTE', idListe: id }) : null;
  return { id, filtrage };
}

// ---------------------------------------------------------------------------------------------------------------
// Inscrits

export async function listerEntrees(ex: Executant, idListe: number, f: { page: number; recherche?: string; radiees?: boolean }) {
  const r = await requete(ex).input('l', sql.BigInt, idListe).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('radiees', sql.Bit, Boolean(f.radiees))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(e.id AS INT) AS id, e.type_personne AS type, e.nom_ou_raison_sociale AS nom, e.autres_noms AS autresNoms,
             e.dates_naissance AS datesNaissance, e.lieu_naissance AS lieuNaissance, e.type_piece AS typePiece, e.numero_piece AS numeroPiece,
             CAST(e.id_pays AS INT) AS idPays, p.libelle AS pays, e.profession, e.reference_externe AS reference,
             ${jour('e.date_inscription', 'dateInscription')}, ${jour('e.date_radiation', 'dateRadiation')}, e.commentaire,
             (SELECT COUNT(*) FROM conformite.filtrage_resultat fr WHERE fr.id_liste_sanction_entree = e.id) AS correspondances
      FROM conformite.liste_sanction_entree e
      LEFT JOIN referentiel.pays p ON p.id = e.id_pays
      WHERE e.id_liste_sanction = @l
        AND (@radiees = 1 OR e.date_radiation IS NULL OR e.date_radiation > CAST(GETDATE() AS DATE))
        AND (@motif IS NULL OR e.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR e.autres_noms LIKE @motif ESCAPE N'\\'
             OR e.reference_externe LIKE @motif ESCAPE N'\\')
      ORDER BY e.nom_ou_raison_sociale, e.id
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({ ...x, correspondances: Number(x.correspondances) })));
}

export interface SaisieEntree {
  type: 'PP' | 'PM';
  nom: string;
  autresNoms: string | null;
  datesNaissance: string | null;
  lieuNaissance: string | null;
  typePiece: string | null;
  numeroPiece: string | null;
  idPays: number | null;
  profession: string | null;
  reference: string | null;
  dateInscription: string | null;
  commentaire: string | null;
}

const entree = (r: sql.Request, s: SaisieEntree) => r
  .input('type', sql.NVarChar(2), s.type).input('nom', sql.NVarChar(512), s.nom).input('autres', sql.NVarChar(sql.MAX), s.autresNoms)
  .input('dates', sql.NVarChar(255), s.datesNaissance).input('lieu', sql.NVarChar(255), s.lieuNaissance)
  .input('typePiece', sql.NVarChar(64), s.typePiece).input('piece', sql.NVarChar(128), s.numeroPiece).input('pays', sql.BigInt, s.idPays)
  .input('profession', sql.NVarChar(255), s.profession).input('ref', sql.NVarChar(128), s.reference)
  .input('inscription', sql.Date, s.dateInscription).input('commentaire', sql.NVarChar(sql.MAX), s.commentaire);

export async function ajouterEntree(tx: sql.Transaction, auteur: Auteur, idListe: number, s: SaisieEntree) {
  const l = await lireListe(tx, idListe, true);
  const r = await entree(requete(tx), s).input('l', sql.BigInt, idListe).input('auteur', sql.NVarChar(128), auteur.login).query(`
    INSERT INTO conformite.liste_sanction_entree (id_liste_sanction, type_personne, nom_ou_raison_sociale, autres_noms, dates_naissance,
      lieu_naissance, type_piece, numero_piece, id_pays, profession, reference_externe, date_inscription, commentaire, cree_par)
    OUTPUT CAST(INSERTED.id AS INT) AS id
    VALUES (@l, @type, @nom, @autres, @dates, @lieu, @typePiece, @piece, @pays, @profession, @ref, @inscription, @commentaire, @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'INSCRIT_LABFT_AJOUTE', entite: 'conformite.liste_sanction_entree', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { liste: l.code, nom: s.nom, type: s.type, reference: s.reference },
  });
  const filtrage = l.actif ? await filtrer(tx, auteur, { declencheur: 'MISE_A_JOUR_LISTE', idEntree: id }) : null;
  return { id, filtrage };
}

async function lireEntree(tx: sql.Transaction, id: number) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT CAST(e.id_liste_sanction AS INT) AS idListe, e.nom_ou_raison_sociale AS nom, ${jour('e.date_radiation', 'dateRadiation')}, l.code AS liste
    FROM conformite.liste_sanction_entree e WITH (UPDLOCK, HOLDLOCK) JOIN conformite.liste_sanction l ON l.id = e.id_liste_sanction WHERE e.id = @id`);
  const e = r.recordset[0] as { idListe: number; nom: string; dateRadiation: string | null; liste: string } | undefined;
  if (!e) throw new ErreurMetier(404, 'INSCRIT_INCONNU', 'Inscrit introuvable.');
  return e;
}

export async function modifierEntree(tx: sql.Transaction, auteur: Auteur, id: number, s: SaisieEntree) {
  const e = await lireEntree(tx, id);
  await entree(requete(tx), s).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE conformite.liste_sanction_entree
    SET type_personne = @type, nom_ou_raison_sociale = @nom, autres_noms = @autres, dates_naissance = @dates, lieu_naissance = @lieu,
        type_piece = @typePiece, numero_piece = @piece, id_pays = @pays, profession = @profession, reference_externe = @ref,
        date_inscription = @inscription, commentaire = @commentaire, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'INSCRIT_LABFT_MODIFIE', entite: 'conformite.liste_sanction_entree', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { liste: e.liste, avant: e.nom, apres: s.nom },
  });
  const l = await lireListe(tx, e.idListe);
  const filtrage = l.actif ? await filtrer(tx, auteur, { declencheur: 'MISE_A_JOUR_LISTE', idEntree: id }) : null;
  return { id, filtrage };
}

/** Un inscrit ne s'efface pas : il est radié à une date, et n'est plus rapproché des clients à partir de ce jour. */
export async function radierEntree(tx: sql.Transaction, auteur: Auteur, id: number, date: string, motif: string) {
  const e = await lireEntree(tx, id);
  if (e.dateRadiation) throw new ErreurMetier(409, 'DEJA_RADIE', `L’inscrit est déjà radié depuis le ${e.dateRadiation.split('-').reverse().join('/')}.`);
  await requete(tx).input('id', sql.BigInt, id).input('d', sql.Date, date).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE conformite.liste_sanction_entree
    SET date_radiation = @d, date_inscription = CASE WHEN date_inscription > @d THEN @d ELSE date_inscription END,
        modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'INSCRIT_LABFT_RADIE', entite: 'conformite.liste_sanction_entree', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { liste: e.liste, nom: e.nom, date, motif },
  });
  return { id };
}

// ---------------------------------------------------------------------------------------------------------------
// Import d'une version

/** Colonnes du fichier ; seules type et nom sont obligatoires. */
export const COLONNES_IMPORT = [
  'type', 'nom', 'autres_noms', 'dates_naissance', 'lieu_naissance', 'pays', 'type_piece', 'numero_piece', 'profession', 'reference',
  'date_inscription', 'commentaire',
] as const;

const DATE_FR = /^(\d{2})\/(\d{2})\/(\d{4})$/;
/** Date du fichier en AAAA-MM-JJ ; null si vide, undefined si illisible. */
const dateFichier = (v: string): string | null | undefined => {
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const m = DATE_FR.exec(v);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
};

export interface LectureImport { lignes: (SaisieEntree & { numero: number })[]; rejets: { ligne: number; motif: string }[] }

/** Lit le fichier : séparateur « ; » ou « , », en-tête obligatoire, pays en code ISO à deux ou trois lettres. */
export async function lireImport(ex: Executant, contenu: string): Promise<LectureImport> {
  const brut = contenu.replace(/^\uFEFF/, '').split(/\r?\n/);
  const premiere = brut.findIndex((l) => l.trim());
  if (premiere < 0) throw new ErreurMetier(400, 'FICHIER_VIDE', 'Le fichier est vide.');
  const sep = (brut[premiere]!.match(/;/g)?.length ?? 0) >= (brut[premiere]!.match(/,/g)?.length ?? 0) ? ';' : ',';
  const entete = champs(brut[premiere]!, sep).map((c) => c.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s-]+/g, '_'));
  const manquantes = (['type', 'nom'] as const).filter((c) => !entete.includes(c));
  if (manquantes.length) {
    throw new ErreurMetier(400, 'ENTETE_INVALIDE', `En-tête attendu : ${COLONNES_IMPORT.join(';')} (colonnes manquantes : ${manquantes.join(', ')}).`);
  }
  const pays = await requete(ex).query(`SELECT CAST(id AS INT) AS id, code_alpha2 AS a2, code_alpha3 AS a3 FROM referentiel.pays`);
  const parCode = new Map<string, number>();
  for (const p of pays.recordset as { id: number; a2: string | null; a3: string | null }[]) {
    if (p.a2) parCode.set(p.a2.toUpperCase(), p.id);
    if (p.a3) parCode.set(p.a3.toUpperCase(), p.id);
  }
  const lignes: LectureImport['lignes'] = [];
  const rejets: LectureImport['rejets'] = [];
  for (let i = premiere + 1; i < brut.length; i++) {
    if (!brut[i]!.trim()) continue;
    const v = champs(brut[i]!, sep);
    const val = (c: string) => { const k = entete.indexOf(c); return k < 0 ? '' : (v[k] ?? '').trim(); };
    const nul = (c: string, max: number) => val(c).slice(0, max) || null;
    const type = val('type').toUpperCase();
    const nom = val('nom');
    const codePays = val('pays').toUpperCase();
    const inscription = dateFichier(val('date_inscription'));
    const motif = !['PP', 'PM'].includes(type) ? 'type attendu : PP (personne physique) ou PM (personne morale)'
      : !nom ? 'nom manquant'
        : codePays && !parCode.has(codePays) ? `pays inconnu (${codePays})`
          : inscription === undefined ? 'date d’inscription illisible (JJ/MM/AAAA ou AAAA-MM-JJ)' : null;
    if (motif) { rejets.push({ ligne: i + 1, motif }); continue; }
    lignes.push({
      numero: i + 1, type: type as 'PP' | 'PM', nom: nom.slice(0, 512), autresNoms: val('autres_noms') || null,
      datesNaissance: nul('dates_naissance', 255), lieuNaissance: nul('lieu_naissance', 255), typePiece: nul('type_piece', 64),
      numeroPiece: nul('numero_piece', 128), idPays: codePays ? parCode.get(codePays)! : null, profession: nul('profession', 255),
      reference: nul('reference', 128), dateInscription: inscription ?? null, commentaire: val('commentaire') || null,
    });
  }
  if (lignes.length > IMPORT_MAX) throw new ErreurMetier(400, 'FICHIER_TROP_GROS', `Au plus ${IMPORT_MAX.toLocaleString('fr-FR')} inscrits par fichier.`);
  return { lignes, rejets };
}

type Liste = Awaited<ReturnType<typeof lireListe>>;

/** La version précédente est désactivée ; la nouvelle porte une date postérieure. */
async function nouvelleVersion(tx: sql.Transaction, auteur: Auteur, l: Liste, dateVersion: string) {
  const deja = await requete(tx).input('code', sql.NVarChar(32), l.code).input('d', sql.Date, dateVersion).query(`
    SELECT ${jour('MAX(date_version)', 'derniere')}, SUM(CASE WHEN date_version = @d THEN 1 ELSE 0 END) AS memeDate
    FROM conformite.liste_sanction WHERE code = @code`);
  if (Number(deja.recordset[0]!.memeDate)) throw new ErreurMetier(409, 'VERSION_EXISTANTE', `La liste ${l.code} a déjà une version du ${dateVersion.split('-').reverse().join('/')}.`);
  if (dateVersion < (deja.recordset[0]!.derniere as string)) {
    throw new ErreurMetier(409, 'VERSION_ANTERIEURE', 'La date de version précède celle de la dernière version reçue.');
  }
  await requete(tx).input('code', sql.NVarChar(32), l.code).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE conformite.liste_sanction SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE code = @code AND actif = 1`);
  const v = await requete(tx).input('code', sql.NVarChar(32), l.code).input('libelle', sql.NVarChar(255), l.libelle)
    .input('type', sql.NVarChar(32), l.type).input('source', sql.NVarChar(255), l.source).input('d', sql.Date, dateVersion)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO conformite.liste_sanction (code, libelle, type_liste, source, date_version, cree_par)
      OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@code, @libelle, @type, @source, @d, @auteur)`);
  return Number(v.recordset[0]!.id);
}

/** Liste encore vide : le fichier la remplit, à la date de version du fichier. */
async function premierChargement(tx: sql.Transaction, auteur: Auteur, l: Liste, dateVersion: string) {
  if (!l.actif) throw new ErreurMetier(409, 'LISTE_INACTIVE', `Cette version de la liste ${l.code} est désactivée : réactivez-la d’abord.`);
  await requete(tx).input('id', sql.BigInt, l.id).input('d', sql.Date, dateVersion).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE conformite.liste_sanction SET date_version = @d, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  return l.id;
}

/**
 * Charge le fichier (la liste complète à la date de version) : dans la liste si elle est encore vide, sinon dans une
 * nouvelle version qui remplace l'active ; puis tous les clients sont rapprochés. Refusé si le fichier a des lignes rejetées.
 */
export async function importerVersion(tx: sql.Transaction, auteur: Auteur, idListe: number, s: { dateVersion: string; contenu: string; nomFichier: string }) {
  const l = await lireListe(tx, idListe, true);
  const { lignes, rejets } = await lireImport(tx, s.contenu);
  if (rejets.length) {
    throw new ErreurMetier(422, 'LIGNES_REJETEES',
      `${rejets.length} ligne${rejets.length > 1 ? 's' : ''} rejetée${rejets.length > 1 ? 's' : ''} : ${rejets.slice(0, 5).map((r) => `ligne ${r.ligne}, ${r.motif}`).join(' ; ')}${rejets.length > 5 ? '…' : ''}.`,
      rejets.map((r) => `Ligne ${r.ligne} : ${r.motif}`));
  }
  if (!lignes.length) throw new ErreurMetier(400, 'FICHIER_VIDE', 'Le fichier ne contient aucun inscrit.');
  const remplie = await requete(tx).input('l', sql.BigInt, l.id).query(`SELECT TOP (1) 1 AS x FROM conformite.liste_sanction_entree WHERE id_liste_sanction = @l`);
  const idVersion = remplie.recordset.length ? await nouvelleVersion(tx, auteur, l, s.dateVersion) : await premierChargement(tx, auteur, l, s.dateVersion);
  for (let i = 0; i < lignes.length; i += 1000) {
    const lot = lignes.slice(i, i + 1000).map((x) => ({
      t: x.type, n: x.nom, a: x.autresNoms, dn: x.datesNaissance, ln: x.lieuNaissance, tp: x.typePiece, np: x.numeroPiece, p: x.idPays,
      pr: x.profession, r: x.reference, di: x.dateInscription, c: x.commentaire,
    }));
    await requete(tx).input('l', sql.BigInt, idVersion).input('lot', sql.NVarChar(sql.MAX), JSON.stringify(lot))
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO conformite.liste_sanction_entree (id_liste_sanction, type_personne, nom_ou_raison_sociale, autres_noms, dates_naissance,
          lieu_naissance, type_piece, numero_piece, id_pays, profession, reference_externe, date_inscription, commentaire, cree_par)
        SELECT @l, t, n, a, dn, ln, tp, np, p, pr, r, di, c, @auteur
        FROM OPENJSON(@lot) WITH (t NVARCHAR(2), n NVARCHAR(512), a NVARCHAR(MAX), dn NVARCHAR(255), ln NVARCHAR(255), tp NVARCHAR(64),
                                  np NVARCHAR(128), p BIGINT, pr NVARCHAR(255), r NVARCHAR(128), di DATE, c NVARCHAR(MAX))`);
  }
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'LISTE_LABFT_IMPORTEE', entite: 'conformite.liste_sanction', idEntite: idVersion, idConnexion: auteur.idConnexion,
    detail: { liste: l.code, versionPrecedente: idVersion === l.id ? null : l.id, dateVersion: s.dateVersion, fichier: s.nomFichier, inscrits: lignes.length },
  });
  const filtrage = await filtrer(tx, auteur, { declencheur: 'MISE_A_JOUR_LISTE', idListe: idVersion });
  return { id: idVersion, inscrits: lignes.length, filtrage };
}

// ---------------------------------------------------------------------------------------------------------------
// Pays, fonctions et secteurs à risque

export async function listerElements(ex: Executant, enCours: boolean) {
  const ref = await jourDeReference(ex);
  const r = await requete(ex).input('ref', sql.Date, ref).input('enCours', sql.Bit, enCours).query(`
    SELECT CAST(er.id AS INT) AS id, er.type_element AS type, CAST(er.id_pays AS INT) AS idPays, p.libelle AS pays, p.code_alpha2 AS codePays,
           er.valeur, COALESCE(lv.libelle, er.valeur) AS valeurLibelle, er.cause,
           ${jour('er.date_debut', 'dateDebut')}, ${jour('er.date_fin', 'dateFin')},
           CAST(CASE WHEN er.date_debut <= @ref AND (er.date_fin IS NULL OR er.date_fin >= @ref) THEN 1 ELSE 0 END AS BIT) AS enVigueur,
           (SELECT COUNT(*) FROM referentiel.client cl WHERE cl.statut <> N'INACTIF' AND ${clientLieAElement('cl', 'er', 'p')}) AS clients
    FROM conformite.element_risque er
    LEFT JOIN referentiel.pays p ON p.id = er.id_pays
    LEFT JOIN referentiel.liste_valeur lv ON lv.code = er.valeur
      AND lv.code_domaine = CASE er.type_element WHEN N'FONCTION' THEN N'PROFESSION' ELSE N'SECTEUR_ACTIVITE' END
    WHERE @enCours = 0 OR er.date_fin IS NULL OR er.date_fin >= @ref
    ORDER BY er.type_element, COALESCE(p.libelle, lv.libelle, er.valeur), er.date_debut DESC`);
  return r.recordset.map((x) => ({ ...x, enVigueur: Boolean(x.enVigueur), clients: Number(x.clients) }));
}

/** Clients actifs concernés par un élément à risque (au plus 500). */
export async function clientsDeLElement(ex: Executant, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT TOP (500) CAST(cl.id AS INT) AS id, t.code, cl.numero_client AS numero,
           CASE WHEN ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END AS nom
    FROM conformite.element_risque er
    LEFT JOIN referentiel.pays p ON p.id = er.id_pays
    JOIN referentiel.client cl ON cl.statut <> N'INACTIF' AND ${clientLieAElement('cl', 'er', 'p')}
    JOIN referentiel.tiers t ON t.id = cl.id_tiers
    WHERE er.id = @id
    ORDER BY t.code`);
  return r.recordset as { id: number; code: string; numero: string; nom: string }[];
}

export async function optionsElements(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, libelle, code_alpha2 AS code, pays_gafi AS gafi FROM referentiel.pays ORDER BY libelle;
    SELECT code_domaine AS domaine, code, libelle FROM referentiel.liste_valeur
    WHERE code_domaine IN (N'PROFESSION', N'SECTEUR_ACTIVITE') AND actif = 1 ORDER BY code_domaine, libelle;`);
  const [pays, valeurs] = r.recordsets as unknown as Record<string, unknown>[][];
  return {
    pays: pays!.map((p) => ({ ...p, gafi: p.gafi == null ? null : Boolean(p.gafi) })) as { id: number; libelle: string; code: string | null; gafi: boolean | null }[],
    fonctions: valeurs!.filter((v) => v.domaine === 'PROFESSION').map(({ code, libelle }) => ({ code, libelle })) as { code: string; libelle: string }[],
    secteurs: valeurs!.filter((v) => v.domaine === 'SECTEUR_ACTIVITE').map(({ code, libelle }) => ({ code, libelle })) as { code: string; libelle: string }[],
  };
}

export interface SaisieElement {
  type: (typeof TYPES_ELEMENT)[number];
  idPays: number | null;
  valeur: string | null;
  cause: string;
  dateDebut: string;
  dateFin: string | null;
}

export async function ajouterElement(tx: sql.Transaction, auteur: Auteur, s: SaisieElement) {
  const pays = s.type === 'PAYS';
  if (pays !== (s.idPays != null) || pays === (s.valeur != null)) {
    throw new ErreurMetier(400, 'CIBLE_INVALIDE', pays ? 'Choisissez le pays.' : 'Choisissez la fonction ou le secteur.');
  }
  if (s.dateFin && s.dateFin < s.dateDebut) throw new ErreurMetier(400, 'DATES_INVALIDES', 'La fin précède le début.');
  const chevauche = await requete(tx).input('type', sql.NVarChar(32), s.type).input('p', sql.BigInt, s.idPays).input('v', sql.NVarChar(64), s.valeur)
    .input('d', sql.Date, s.dateDebut).input('f', sql.Date, s.dateFin).query(`
      SELECT 1 AS x FROM conformite.element_risque WITH (UPDLOCK, HOLDLOCK)
      WHERE type_element = @type AND ((@p IS NOT NULL AND id_pays = @p) OR (@v IS NOT NULL AND valeur = @v))
        AND (date_fin IS NULL OR date_fin >= @d) AND (@f IS NULL OR date_debut <= @f)`);
  if (chevauche.recordset.length) throw new ErreurMetier(409, 'DEJA_A_RISQUE', 'Cet élément est déjà à risque sur cette période.');
  const r = await requete(tx).input('type', sql.NVarChar(32), s.type).input('p', sql.BigInt, s.idPays).input('v', sql.NVarChar(64), s.valeur)
    .input('cause', sql.NVarChar(1000), s.cause).input('d', sql.Date, s.dateDebut).input('f', sql.Date, s.dateFin)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO conformite.element_risque (type_element, id_pays, valeur, cause, date_debut, date_fin, cree_par)
      OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@type, @p, @v, @cause, @d, @f, @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'ELEMENT_RISQUE_AJOUTE', entite: 'conformite.element_risque', idEntite: id, idConnexion: auteur.idConnexion, detail: { ...s },
  });
  return { id };
}

/** Fin de la période à risque (au plus tôt le jour de début) ; l'élément reste dans l'historique. */
export async function terminerElement(tx: sql.Transaction, auteur: Auteur, id: number, dateFin: string, cause: string) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT ${jour('date_debut', 'debut')}, ${jour('date_fin', 'fin')}, cause FROM conformite.element_risque WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  const e = r.recordset[0] as { debut: string; fin: string | null; cause: string | null } | undefined;
  if (!e) throw new ErreurMetier(404, 'ELEMENT_INCONNU', 'Élément introuvable.');
  if (dateFin < e.debut) throw new ErreurMetier(400, 'DATES_INVALIDES', `La fin ne peut précéder le début (${e.debut.split('-').reverse().join('/')}).`);
  const trace = `${e.cause ?? ''}\nFin au ${dateFin.split('-').reverse().join('/')} : ${cause}`.trim().slice(0, 1000);
  await requete(tx).input('id', sql.BigInt, id).input('f', sql.Date, dateFin).input('cause', sql.NVarChar(1000), trace)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE conformite.element_risque SET date_fin = @f, cause = @cause, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'ELEMENT_RISQUE_TERMINE', entite: 'conformite.element_risque', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { finPrecedente: e.fin, dateFin, cause },
  });
  return { id };
}
