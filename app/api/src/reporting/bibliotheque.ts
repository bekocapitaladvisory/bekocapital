import { unlink } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { enTransaction, requete, sql, type Executant, type Pool } from '../db.js';
import { archiverFichier, contenuVerifie, empreinteDe, type Depot } from '../documents/documents.js';
import { MODES_MANDAT } from '../editions/documentsCompte.js';
import { enteteEdition, logoEtablissement } from '../editions/entete.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { ETATS, etatsInterdits, type Parametres, type Production } from './etats.js';
import { exporterDocument, type FormatExport } from './export.js';
import { rendrePdf } from './pdf.js';

/**
 * Bibliothèque d'états (EXF-260) et archive des éditions (EXF-264, EXF-265, EXD-036, CNF-004). Éditer un état produit
 * un PDF, le dépose comme document de l'état et l'inscrit dans reporting.edition, en ajout seul. Rééditer reprend les
 * critères d'une édition, ajoute une édition et dit si le fichier est identique (même empreinte SHA-256).
 */

export interface ParametreEtat { nom: string; libelle: string; type: 'DATE' | 'NOMBRE' | 'TEXTE' }

export interface EtatBibliotheque {
  id: number;
  code: string;
  nom: string;
  domaine: string | null;
  description: string | null;
  envoyable: boolean;
  reglementaire: boolean;
  actif: boolean;
  /** L'application sait produire cet état ; les autres arrivent avec leur domaine. */
  disponible: boolean;
  parametres: ParametreEtat[];
  editions: number;
  derniereEdition: string | null;
}

/** Sans lecteur, les états réservés à un droit sont cachés. */
export async function lireBibliotheque(ex: Executant, l?: Lecteur) {
  const interdits = new Set(etatsInterdits(l ?? { idUtilisateur: 0, voitSensibles: false }));
  const domaines = await requete(ex).query(`
    SELECT code, libelle FROM referentiel.liste_valeur WHERE code_domaine = N'DOMAINE_ETAT' ORDER BY ordre, libelle`);
  const etats = await requete(ex).query(`
    SELECT CAST(e.id AS INT) AS id, e.code, e.nom, e.domaine, e.description, e.envoyable, e.reglementaire, e.actif,
           (SELECT COUNT(*) FROM reporting.edition ed WHERE ed.id_etat = e.id) AS editions,
           (SELECT CONVERT(CHAR(19), MAX(ed.genere_le), 126) FROM reporting.edition ed WHERE ed.id_etat = e.id) AS derniereEdition
    FROM reporting.etat e ORDER BY e.ordre, e.nom`);
  const parametres = await requete(ex).query(`
    SELECT CAST(id_etat AS INT) AS idEtat, nom, COALESCE(libelle, nom) AS libelle, type_valeur AS type
    FROM reporting.etat_parametre ORDER BY id_etat, ordre, id`);
  const tous = etats.recordset as Omit<EtatBibliotheque, 'disponible' | 'parametres'>[];
  const masques = new Set(
    tous.filter((e) => interdits.has(e.code)).map((e) => e.domaine)
      .filter((d) => tous.every((e) => e.domaine !== d || interdits.has(e.code))),
  );
  return {
    domaines: (domaines.recordset as { code: string; libelle: string }[]).filter((d) => !masques.has(d.code)),
    etats: tous.filter((e) => !interdits.has(e.code)).map((e) => ({
      ...e,
      envoyable: Boolean(e.envoyable),
      reglementaire: Boolean(e.reglementaire),
      actif: Boolean(e.actif),
      editions: Number(e.editions),
      disponible: e.code in ETATS,
      parametres: (parametres.recordset as (ParametreEtat & { idEtat: number })[])
        .filter((p) => p.idEtat === e.id)
        .map(({ nom, libelle, type }) => ({ nom, libelle, type })),
    })) as EtatBibliotheque[],
  };
}

export async function activerEtat(tx: sql.Transaction, auteur: Auteur, code: string, actif: boolean) {
  const r = await requete(tx).input('c', sql.NVarChar(64), code).input('a', sql.Bit, actif).input('login', sql.NVarChar(128), auteur.login)
    .query(`
      UPDATE reporting.etat SET actif = @a, modifie_le = SYSUTCDATETIME(), modifie_par = @login
      OUTPUT CAST(INSERTED.id AS INT) AS id, CAST(DELETED.actif AS BIT) AS avant
      WHERE code = @c`);
  const e = r.recordset[0] as { id: number; avant: boolean } | undefined;
  if (!e) throw new ErreurMetier(404, 'ETAT_INCONNU', 'État introuvable.');
  if (e.avant !== actif) {
    await auditer(tx, {
      idUtilisateur: auteur.id, action: actif ? 'ETAT_ACTIVE' : 'ETAT_DESACTIVE', entite: 'reporting.etat', idEntite: e.id,
      idConnexion: auteur.idConnexion, detail: { code },
    });
  }
}

async function etatEditable(ex: Executant, l: Lecteur, code: string) {
  const r = await requete(ex).input('c', sql.NVarChar(64), code).query(`
    SELECT CAST(id AS INT) AS id, nom, actif FROM reporting.etat WHERE code = @c`);
  const e = r.recordset[0] as { id: number; nom: string; actif: boolean } | undefined;
  if (!e || etatsInterdits(l).includes(code)) throw new ErreurMetier(404, 'ETAT_INCONNU', 'État introuvable.');
  if (!e.actif) throw new ErreurMetier(409, 'ETAT_INACTIF', `L’état « ${e.nom} » est désactivé.`);
  const etat = ETATS[code];
  if (!etat) throw new ErreurMetier(409, 'ETAT_NON_DISPONIBLE', `L’état « ${e.nom} » n’est pas encore disponible : il arrive avec son domaine.`);
  return { ...e, etat };
}

async function produire(ex: Executant, l: Lecteur, code: string, p: Parametres) {
  const e = await etatEditable(ex, l, code);
  const production = await e.etat.produire(ex, l, p);
  const pdf = await rendrePdf(production.document, await enteteEdition(ex), await logoEtablissement(ex));
  return { idEtat: e.id, nom: e.nom, production, pdf };
}

/** Aperçu sans archive (visionneuse, EXF-264) : la consultation est tracée. */
export async function apercu(ex: Executant, auteur: Auteur, l: Lecteur, code: string, p: Parametres) {
  const r = await produire(ex, l, code, p);
  await auditer(ex, {
    idUtilisateur: auteur.id, action: 'ETAT_APERCU', entite: 'reporting.etat', idEntite: r.idEtat, idConnexion: auteur.idConnexion,
    detail: { code, parametres: r.production.parametres },
  });
  return { nom: r.production.nomFichier, contenu: r.pdf };
}

export interface Edition {
  id: number;
  code: string;
  etat: string;
  dateArrete: string | null;
  parametres: Record<string, string | number>;
  empreinte: string;
  nomFichier: string;
  taille: number;
  generePar: string | null;
  genereLe: string;
}

const COLONNES_EDITION = `
  CAST(ed.id AS INT) AS id, e.code, e.nom AS etat, ${jour('ed.date_arrete', 'dateArrete')}, ed.parametres, ed.empreinte,
  d.nom_fichier AS nomFichier, CAST(d.taille AS INT) AS taille,
  COALESCE(NULLIF(LTRIM(CONCAT(u.prenom, N' ', u.nom)), N''), u.login) AS generePar, CONVERT(CHAR(19), ed.genere_le, 126) AS genereLe`;
const DEPUIS_EDITION = `
  FROM reporting.edition ed
  JOIN reporting.etat e ON e.id = ed.id_etat
  JOIN referentiel.document d ON d.id = ed.id_document
  LEFT JOIN securite.utilisateur u ON u.id = ed.genere_par
  LEFT JOIN tenue.compte_titre ct ON ct.numero = JSON_VALUE(ed.parametres, '$.NumeroCompte')`;
/** Une édition qui désigne un compte n'est visible que de qui voit ce compte ; celle d'un état réservé, que de qui en a le droit. */
const editionVisible = (l: Lecteur) => {
  const interdits = etatsInterdits(l);
  return `(JSON_VALUE(ed.parametres, '$.NumeroCompte') IS NULL OR (ct.id IS NOT NULL AND ${compteVisible('ct')}))${
    interdits.length ? ` AND e.code NOT IN (${interdits.map((c) => `N'${c.replace(/'/g, "''")}'`).join(', ')})` : ''}`;
};

const versEdition = (x: Record<string, unknown>): Edition => ({
  ...(x as unknown as Edition),
  parametres: x.parametres ? JSON.parse(x.parametres as string) : {},
});

/** Critères qu'un écran peut chercher dans les éditions (la facture d'un numéro, les relevés d'un compte). */
export const CRITERES_EDITION = ['Numero', 'NumeroCompte'] as const;

export async function listerEditions(
  ex: Executant, l: Lecteur,
  f: { code?: string | null; critere?: { nom: (typeof CRITERES_EDITION)[number]; valeur: string } | null; limite?: number },
) {
  const critere = f.critere && CRITERES_EDITION.includes(f.critere.nom) ? f.critere : null;
  const r = await avecLecteur(requete(ex), l).input('c', sql.NVarChar(64), f.code ?? null).input('n', sql.Int, f.limite ?? 100)
    .input('v', sql.NVarChar(128), critere?.valeur ?? null).query(`
    SELECT TOP (@n) ${COLONNES_EDITION} ${DEPUIS_EDITION}
    WHERE (@c IS NULL OR e.code = @c) AND ${editionVisible(l)}
      ${critere ? `AND JSON_VALUE(ed.parametres, '$.${critere.nom}') = @v` : ''}
    ORDER BY ed.genere_le DESC, ed.id DESC`);
  return r.recordset.map(versEdition);
}

async function lireEditionVisible(ex: Executant, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT ${COLONNES_EDITION}, d.chemin_fichier AS chemin, CAST(ed.id_document AS INT) AS idDocument
    ${DEPUIS_EDITION} WHERE ed.id = @id AND ${editionVisible(l)}`);
  const x = r.recordset[0];
  if (!x) throw new ErreurMetier(404, 'EDITION_INCONNUE', 'Édition introuvable.');
  return { ...versEdition(x), chemin: x.chemin as string, idDocument: x.idDocument as number };
}

async function archiver(tx: sql.Transaction, auteur: Auteur, depot: Depot, idEtat: number, production: Production, pdf: Buffer) {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  const doc = await archiverFichier(tx, auteur, depot, {
    typeEntite: 'ETAT', idEntite: idEtat, nomFichier: production.nomFichier, dateDocument: production.dateArrete, reference: null,
  }, pdf);
  try {
    const r = await requete(tx).input('etat', sql.BigInt, idEtat).input('s', sql.BigInt, production.idSeance)
      .input('d', sql.Date, production.dateArrete).input('p', sql.NVarChar(sql.MAX), JSON.stringify(production.parametres))
      .input('emp', sql.NVarChar(128), doc.empreinte).input('doc', sql.BigInt, doc.id).input('u', sql.BigInt, auteur.id).query(`
        INSERT INTO reporting.edition (id_etat, id_seance, date_arrete, parametres, empreinte, id_document, genere_par)
        OUTPUT CAST(INSERTED.id AS INT) AS id
        VALUES (@etat, @s, @d, @p, @emp, @doc, @u)`);
    const id = Number(r.recordset[0]!.id);
    if (production.resumeSeance != null) {
      await requete(tx).input('s', sql.BigInt, production.resumeSeance).input('doc', sql.BigInt, doc.id)
        .input('login', sql.NVarChar(128), auteur.login).query(`
          UPDATE tenue.seance_resume SET id_document = @doc, modifie_le = SYSUTCDATETIME(), modifie_par = @login
          WHERE id_seance = @s AND statut = N'VALIDE' AND id_document IS NULL`);
    }
    return { id, empreinte: doc.empreinte };
  } catch (e) {
    await unlink(doc.chemin).catch(() => undefined);
    throw e;
  }
}

/** Édite un état et l'archive. */
export async function editer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, depot: Depot, code: string, p: Parametres) {
  const r = await produire(tx, l, code, p);
  const ed = await archiver(tx, auteur, depot, r.idEtat, r.production, r.pdf);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'ETAT_EDITE', entite: 'reporting.edition', idEntite: ed.id, idConnexion: auteur.idConnexion,
    idSeance: r.production.idSeance ?? undefined, detail: { code, parametres: r.production.parametres, empreinte: ed.empreinte, fige: r.production.fige },
  });
  return { ...(await lireEditionVisible(tx, l, ed.id)), fige: r.production.fige };
}

/**
 * Réédite une édition avec ses critères (CNF-004) : une nouvelle édition s'ajoute, et la comparaison des empreintes
 * dit si le fichier est identique. Un écart sur un état figé signale que les données ou l'en-tête ont changé.
 */
export async function reediter(tx: sql.Transaction, auteur: Auteur, l: Lecteur, depot: Depot, idEdition: number) {
  const origine = await lireEditionVisible(tx, l, idEdition);
  const p = Object.fromEntries(Object.entries(origine.parametres).map(([k, v]) => [k, String(v)]));
  const r = await produire(tx, l, origine.code, p);
  const empreinte = empreinteDe(r.pdf);
  const identique = empreinte === origine.empreinte.toLowerCase();
  const ed = await archiver(tx, auteur, depot, r.idEtat, r.production, r.pdf);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'ETAT_REEDITE', entite: 'reporting.edition', idEntite: ed.id, idConnexion: auteur.idConnexion,
    idSeance: r.production.idSeance ?? undefined,
    detail: { code: origine.code, origine: idEdition, identique, empreinte, empreinteOrigine: origine.empreinte, fige: r.production.fige },
  });
  return { edition: await lireEditionVisible(tx, l, ed.id), origine: idEdition, identique, fige: r.production.fige };
}

/** Fichier d'une édition jointe à un courriel : vérifié contre son empreinte ; l'envoi est tracé par le mailing. */
export async function contenuArchive(ex: Executant, depot: Depot, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT d.nom_fichier AS nom, d.chemin_fichier AS chemin, ed.empreinte
    FROM reporting.edition ed JOIN referentiel.document d ON d.id = ed.id_document WHERE ed.id = @id`);
  const x = r.recordset[0] as { nom: string; chemin: string; empreinte: string } | undefined;
  if (!x) throw new ErreurMetier(404, 'EDITION_INCONNUE', 'Édition introuvable.');
  return { nom: x.nom, contenu: await contenuVerifie(depot, x.chemin, x.empreinte) };
}

/** Fichier d'une édition archivée, vérifié contre son empreinte ; chaque ouverture est tracée. */
export async function fichierEdition(ex: Executant, auteur: Auteur, l: Lecteur, depot: Depot, id: number) {
  const e = await lireEditionVisible(ex, l, id);
  const contenu = await contenuVerifie(depot, e.chemin, e.empreinte);
  await auditer(ex, {
    idUtilisateur: auteur.id, action: 'EDITION_CONSULTEE', entite: 'reporting.edition', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { code: e.code, parametres: e.parametres },
  });
  return { nom: e.nomFichier, contenu };
}

// ---------------------------------------------------------------------------------------------------------------
// Export Excel ou CSV, édition en masse (EXF-262)

/** Export d'un état : produit comme l'aperçu, sans archive ; l'export est tracé avec ses critères. */
export async function exporter(ex: Executant, auteur: Auteur, l: Lecteur, code: string, p: Parametres, format: FormatExport) {
  const e = await etatEditable(ex, l, code);
  const production = await e.etat.produire(ex, l, p);
  const f = exporterDocument(production.document, production.parametres, format);
  await auditer(ex, {
    idUtilisateur: auteur.id, action: 'ETAT_EXPORTE', entite: 'reporting.etat', idEntite: e.id, idConnexion: auteur.idConnexion,
    detail: { code, format, parametres: production.parametres },
  });
  return { nom: production.nomFichier.replace(/\.pdf$/i, `.${format}`), ...f };
}

/** Dernière séance au plus tard à une date : la date d'arrêté d'un relevé dont la période finit un jour sans séance. */
export async function derniereSeanceAu(ex: Executant, date: string) {
  const r = await requete(ex).input('d', sql.Date, date).query(`
    SELECT TOP (1) CONVERT(CHAR(10), date_seance, 23) AS date, statut FROM tenue.seance WHERE date_seance <= @d ORDER BY date_seance DESC`);
  return (r.recordset[0] as { date: string; statut: string } | undefined) ?? null;
}

export const MASSE_MAX = 500;

export type CibleMasse = { comptes: string[] } | { tous: true; categorie?: string | null; gestion?: 'MANDAT' | 'LIBRE' | null };

/** Comptes d'une édition en masse : ceux désignés, ou les comptes clients opérationnels (hors compte propre) que le lecteur voit. */
async function comptesVises(ex: Executant, l: Lecteur, cible: CibleMasse) {
  const tous = 'tous' in cible;
  const numeros = tous ? [] : [...new Set(cible.comptes.map((n) => n.trim()).filter(Boolean))];
  if (!tous && !numeros.length) throw new ErreurMetier(400, 'AUCUN_COMPTE', 'Désignez au moins un compte.');
  const mandat = MODES_MANDAT.map((m) => `N'${m}'`).join(', ');
  const r = await avecLecteur(requete(ex), l).input('tous', sql.Bit, tous).input('numeros', sql.NVarChar(sql.MAX), numeros.join(','))
    .input('cat', sql.NVarChar(16), tous ? (cible.categorie ?? null) : null)
    .input('gestion', sql.NVarChar(16), tous ? (cible.gestion ?? null) : null).query(`
      SELECT ct.numero
      FROM tenue.compte_titre ct JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      WHERE ${compteVisible('ct')}
        AND ((@tous = 1 AND ct.statut = N'OPERATIONNEL' AND ct.id_client IS NOT NULL
              AND (@cat IS NULL AND cc.code <> N'CPR' OR cc.code = @cat)
              AND (@gestion IS NULL OR (@gestion = N'MANDAT' AND ct.mode_gestion IN (${mandat}))
                   OR (@gestion = N'LIBRE' AND ISNULL(ct.mode_gestion, N'') NOT IN (${mandat}))))
          OR (@tous = 0 AND ct.numero IN (SELECT LTRIM(RTRIM(value)) FROM STRING_SPLIT(@numeros, N','))))
      ORDER BY ct.numero`);
  const trouves = r.recordset.map((x) => x.numero as string);
  const vus = new Set(trouves);
  return { numeros: trouves, inconnus: numeros.filter((n) => !vus.has(n)) };
}

/**
 * Édition en masse : l'état est édité et archivé pour chaque compte, chacun dans sa transaction ; un compte sans
 * matière (aucun mouvement, pas de photographie…) est écarté avec la raison, les autres sont édités.
 */
export async function editerEnMasse(ex: Executant, auteur: Auteur, l: Lecteur, depot: Depot, code: string, p: Parametres, cible: CibleMasse) {
  const e = await etatEditable(ex, l, code);
  const noms = (await requete(ex).input('e', sql.BigInt, e.id).query(`SELECT nom FROM reporting.etat_parametre WHERE id_etat = @e`))
    .recordset.map((x) => x.nom as string);
  if (!noms.includes('NumeroCompte')) throw new ErreurMetier(400, 'ETAT_SANS_COMPTE', `L’état « ${e.nom} » ne porte pas sur un compte : il s’édite une fois.`);
  if (p.Numero?.trim()) throw new ErreurMetier(400, 'UNE_SEULE_PIECE', 'Un numéro de pièce désigne un seul compte : videz-le, ou éditez la pièce seule.');
  const c = await comptesVises(ex, l, cible);
  if (c.inconnus.length) throw new ErreurMetier(404, 'COMPTE_INCONNU', `Compte introuvable : ${c.inconnus.join(', ')}.`);
  if (!c.numeros.length) throw new ErreurMetier(409, 'AUCUN_COMPTE', 'Aucun compte ne répond à ces critères.');
  if (c.numeros.length > MASSE_MAX) {
    throw new ErreurMetier(400, 'TROP_DE_COMPTES', `${c.numeros.length} comptes : une édition en masse en compte ${MASSE_MAX} au plus. Restreignez la catégorie ou la gestion.`);
  }

  const editees: { compte: string; id: number }[] = [];
  const ecartes: { compte: string; code: string; message: string }[] = [];
  for (const numero of c.numeros) {
    try {
      const ed = await dans(ex, (tx) => editer(tx, auteur, l, depot, code, { ...p, NumeroCompte: numero }));
      editees.push({ compte: numero, id: ed.id });
    } catch (err) {
      if (!(err instanceof ErreurMetier) || err.statut >= 500) throw err;
      ecartes.push({ compte: numero, code: err.code, message: err.message });
    }
  }
  await auditer(ex, {
    idUtilisateur: auteur.id, action: 'ETAT_EDITE_EN_MASSE', entite: 'reporting.etat', idEntite: e.id, idConnexion: auteur.idConnexion,
    detail: { code, parametres: p, cible, editees: editees.length, ecartes: ecartes.map((x) => ({ compte: x.compte, code: x.code })) },
  });
  return { editees, ecartes };
}

/** Éditions archivées réunies en un PDF à imprimer, dans l'ordre demandé ; chaque fichier est vérifié contre son empreinte. */
export async function assemblerEditions(ex: Executant, auteur: Auteur, l: Lecteur, depot: Depot, ids: number[]) {
  const uniques = [...new Set(ids)];
  if (!uniques.length) throw new ErreurMetier(400, 'AUCUNE_EDITION', 'Aucune édition à réunir.');
  if (uniques.length > MASSE_MAX) throw new ErreurMetier(400, 'TROP_D_EDITIONS', `${MASSE_MAX} éditions au plus.`);
  const recueil = await PDFDocument.create();
  let code = '';
  for (const id of uniques) {
    const e = await lireEditionVisible(ex, l, id);
    code ||= e.code;
    const source = await PDFDocument.load(await contenuVerifie(depot, e.chemin, e.empreinte));
    for (const page of await recueil.copyPages(source, source.getPageIndices())) recueil.addPage(page);
  }
  await auditer(ex, {
    idUtilisateur: auteur.id, action: 'EDITIONS_ASSEMBLEES', entite: 'reporting.edition', idEntite: uniques[0]!, idConnexion: auteur.idConnexion,
    detail: { editions: uniques },
  });
  const contenu = Buffer.from(await recueil.save({ useObjectStreams: false }));
  return { nom: `${code.toLowerCase().replace(/_/g, '-')}-${uniques.length}-editions.pdf`, contenu };
}

const dans = <T>(ex: Executant, travail: (tx: sql.Transaction) => Promise<T>) =>
  ex instanceof sql.Transaction ? travail(ex) : enTransaction(ex as Pool, travail);
