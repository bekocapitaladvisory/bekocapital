import { createHash } from 'node:crypto';
import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import { declencher } from '../noyau/alertes.js';
import type { Auteur } from '../noyau/auteur.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { decouper } from '../portefeuille/lecture.js';
import { auditer } from '../securite/depot.js';

/**
 * Import d'un fichier reçu (EXI-012) selon son modèle dans echange.format_fichier : un lot par fichier, une ligne de
 * lot par ligne du fichier, traitée à part dans un point de sauvegarde. Un fichier déjà importé est refusé (ALR-131).
 * Les formats sont provisoires tant que les fiches officielles ne sont pas fournies (Q-57, Q-58) : seul le modèle
 * change quand elles arrivent.
 */

const PREFIXE_LOT = 'IMP';

export interface Modele {
  separateur: string;
  entete: boolean;
  separateurDecimal: string;
  colonnes: Record<string, string>;
  facultatives?: string[];
}

export interface Fichier { nomFichier: string; contenu: string }

export async function lireFormat(ex: Executant, code: string) {
  const r = await requete(ex).input('code', sql.NVarChar(64), code).query(`
    SELECT CAST(id AS INT) AS id, version, modele FROM echange.format_fichier WHERE code = @code`);
  const f = r.recordset[0] as { id: number; version: string | null; modele: string | null } | undefined;
  if (!f?.modele) throw new ErreurMetier(409, 'FORMAT_ABSENT', `Le format ${code} n’est pas décrit : l’import est impossible.`);
  return { id: f.id, version: f.version, modele: JSON.parse(f.modele) as Modele };
}

export async function decrireFormat(ex: Executant, code: string) {
  const f = await lireFormat(ex, code);
  const facultatives = new Set(f.modele.facultatives ?? []);
  return {
    code, version: f.version, separateur: f.modele.separateur, entete: f.modele.entete,
    colonnes: Object.entries(f.modele.colonnes).map(([cle, nom]) => ({ cle, nom, obligatoire: !facultatives.has(cle) })),
  };
}

/** Découpe une ligne CSV : guillemets doubles pour un champ qui contient le séparateur. */
export function champs(ligne: string, sep: string) {
  const sortie: string[] = [];
  let courant = '';
  let guillemets = false;
  for (let i = 0; i < ligne.length; i++) {
    const c = ligne[i]!;
    if (c === '"') {
      if (guillemets && ligne[i + 1] === '"') { courant += '"'; i++; } else guillemets = !guillemets;
    } else if (c === sep && !guillemets) {
      sortie.push(courant.trim());
      courant = '';
    } else courant += c;
  }
  sortie.push(courant.trim());
  return sortie;
}

export interface LigneFichier { numero: number; contenu: string; valeurs: Record<string, string> }

export function lireFichier(contenu: string, m: Modele, code: string): LigneFichier[] {
  const lignes = contenu.replace(/^\uFEFF/, '').split(/\r?\n/).map((x, i) => ({ numero: i + 1, contenu: x })).filter((x) => x.contenu.trim() !== '');
  if (!lignes.length) throw new ErreurMetier(400, 'FICHIER_VIDE', 'Le fichier ne contient aucune ligne.');
  const cles = Object.keys(m.colonnes);
  const facultatives = new Set(m.facultatives ?? []);
  let positions: Record<string, number>;
  let donnees = lignes;
  if (m.entete) {
    const entete = champs(lignes[0]!.contenu, m.separateur).map((x) => x.toLowerCase());
    positions = Object.fromEntries(cles.map((k) => [k, entete.indexOf(m.colonnes[k]!.toLowerCase())]));
    const manquantes = cles.filter((k) => !facultatives.has(k) && positions[k]! < 0).map((k) => m.colonnes[k]);
    if (manquantes.length) {
      throw new ErreurMetier(400, 'ENTETE_NON_CONFORME', `En-tête non conforme au format ${code} : colonnes absentes (${manquantes.join(', ')}).`);
    }
    donnees = lignes.slice(1);
  } else {
    positions = Object.fromEntries(cles.map((k, i) => [k, i]));
  }
  return donnees.map((x) => {
    const v = champs(x.contenu, m.separateur);
    return { numero: x.numero, contenu: x.contenu, valeurs: Object.fromEntries(cles.map((k) => [k, positions[k]! >= 0 ? v[positions[k]!] ?? '' : ''])) };
  });
}

export const enNombre = (v: string, sepDecimal: string) => {
  if (v.trim() === '') return NaN;
  const n = Number(v.replace(/\s/g, '').replace(sepDecimal, '.'));
  return Number.isFinite(n) ? n : NaN;
};

export const dateLue = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export class RejetLigne extends Error {
  constructor(readonly statut: 'REJETEE' | 'DOUBLON', message: string, readonly alerte: string | null = null) {
    super(message);
  }
}

export interface Entite { type: string; id: number }

export interface Import {
  code: string;
  idSeance: number;
  dateSeance: string;
  fichier: Fichier;
  /** Action d'audit du lot. */
  action: string;
  /** Traite une ligne ; lève RejetLigne ou ErreurMetier pour la refuser. */
  traiter: (l: LigneFichier, modele: Modele, lot: { idLot: number; idLigne: number }) => Promise<Entite | null>;
}

export async function importer(tx: sql.Transaction, auteur: Auteur, imp: Import) {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  const format = await lireFormat(tx, imp.code);
  const empreinte = createHash('sha256').update(imp.fichier.contenu).digest('hex');
  const deja = await requete(tx).input('f', sql.BigInt, format.id).input('e', sql.NVarChar(128), empreinte).query(`
    SELECT TOP (1) reference FROM echange.lot_import WHERE id_format_fichier = @f AND empreinte = @e AND statut <> N'ANNULE'`);
  if (deja.recordset.length) {
    throw refusAlerte('ALR-131', new ErreurMetier(409, 'FICHIER_DEJA_IMPORTE',
      `Ce fichier a déjà été importé (lot ${deja.recordset[0]!.reference as string}) : il n’est pas repris.`));
  }
  const lignes = lireFichier(imp.fichier.contenu, format.modele, imp.code);
  const reference = await prochainNumero(tx, PREFIXE_LOT, Number(imp.dateSeance.slice(0, 4)), auteur.login);
  const lot = await requete(tx)
    .input('ref', sql.NVarChar(64), reference).input('f', sql.BigInt, format.id).input('s', sql.BigInt, imp.idSeance)
    .input('nom', sql.NVarChar(255), imp.fichier.nomFichier.slice(0, 255)).input('e', sql.NVarChar(128), empreinte)
    .input('u', sql.BigInt, auteur.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO echange.lot_import (reference, id_format_fichier, id_seance, nom_fichier, empreinte, statut, importe_par, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@ref, @f, @s, @nom, @e, N'EN_COURS', @u, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idLot = Number(lot.recordset[0]!.id);

  const bilan = { acceptees: 0, rejetees: 0, doublons: 0 };
  const rejets: { ligne: number; statut: string; motif: string }[] = [];
  for (const x of lignes) {
    const ins = await requete(tx).input('lot', sql.BigInt, idLot).input('n', sql.Int, x.numero).input('c', sql.NVarChar(sql.MAX), x.contenu).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO echange.lot_import_ligne (id_lot_import, numero_ligne, contenu, statut) OUTPUT INSERTED.id INTO @ins
      VALUES (@lot, @n, @c, N'EN_COURS');
      SELECT CAST(id AS INT) AS id FROM @ins`);
    const idLigne = Number(ins.recordset[0]!.id);
    const point = `ligne_${x.numero}`;
    await new sql.Request(tx).query(`SAVE TRANSACTION ${point}`);
    try {
      const entite = await imp.traiter(x, format.modele, { idLot, idLigne });
      await requete(tx).input('l', sql.BigInt, idLigne).input('type', sql.NVarChar(64), entite?.type ?? null)
        .input('id', sql.BigInt, entite?.id ?? null).query(`
          UPDATE echange.lot_import_ligne SET statut = N'VALIDE', type_entite = @type, id_entite = @id, modifie_le = SYSUTCDATETIME()
          WHERE id = @l`);
      bilan.acceptees++;
    } catch (err) {
      const rejet = err instanceof RejetLigne ? err
        : err instanceof ErreurMetier ? new RejetLigne('REJETEE', err.message, err.alerte ?? null)
          : null;
      if (!rejet) throw err;
      await new sql.Request(tx).query(`ROLLBACK TRANSACTION ${point}`);
      await requete(tx).input('l', sql.BigInt, idLigne).input('statut', sql.NVarChar(32), rejet.statut)
        .input('motif', sql.NVarChar(1000), `${rejet.alerte ? `${rejet.alerte} · ` : ''}${rejet.message}`.slice(0, 1000)).query(`
          UPDATE echange.lot_import_ligne SET statut = @statut, motif_rejet = @motif, modifie_le = SYSUTCDATETIME() WHERE id = @l`);
      if (rejet.statut === 'DOUBLON') bilan.doublons++;
      else bilan.rejetees++;
      rejets.push({ ligne: x.numero, statut: rejet.statut, motif: rejet.message });
    }
  }

  const statut = bilan.rejetees === 0 ? 'TRAITE' : bilan.acceptees === 0 && bilan.doublons === 0 ? 'REJETE' : 'PARTIEL';
  await requete(tx).input('id', sql.BigInt, idLot).input('a', sql.Int, bilan.acceptees).input('r', sql.Int, bilan.rejetees + bilan.doublons)
    .input('statut', sql.NVarChar(32), statut).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE echange.lot_import SET lignes_acceptees = @a, lignes_rejetees = @r, statut = @statut, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  if (bilan.rejetees > 0) {
    await declencher(tx, 'ALR-129', {
      idUtilisateur: auteur.id, idConnexion: auteur.idConnexion, refus: 'IMPORT_PARTIEL',
      message: `Lot ${reference} : ${bilan.rejetees} ligne(s) rejetée(s) sur ${lignes.length}.`,
      contexte: { lot: reference, rejets: rejets.filter((x) => x.statut === 'REJETEE').slice(0, 20) },
    });
  }
  await auditer(tx, {
    idUtilisateur: auteur.id, action: imp.action, entite: 'echange.lot_import', idEntite: idLot, idSeance: imp.idSeance,
    idConnexion: auteur.idConnexion, detail: { reference, format: imp.code, fichier: imp.fichier.nomFichier, lignes: lignes.length, ...bilan },
  });
  return { idLot, reference, statut, lignes: lignes.length, ...bilan, rejets };
}

/** Lots importés pour un format, les plus récents d'abord, avec leurs lignes non retenues. */
export async function listerLots(ex: Executant, code: string, page: number) {
  const r = await requete(ex).input('code', sql.NVarChar(64), code)
    .input('saut', sql.Int, (page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(l.id AS INT) AS id, l.reference, l.nom_fichier AS nomFichier, l.statut, l.lignes_acceptees AS acceptees,
             l.lignes_rejetees AS rejetees, CONVERT(CHAR(19), l.cree_le, 126) AS le, l.cree_par AS par,
             (SELECT x.numero_ligne AS ligne, x.statut, x.motif_rejet AS motif FROM echange.lot_import_ligne x
              WHERE x.id_lot_import = l.id AND x.statut <> N'VALIDE' ORDER BY x.numero_ligne FOR JSON PATH) AS details
      FROM echange.lot_import l JOIN echange.format_fichier f ON f.id = l.id_format_fichier
      WHERE f.code = @code
      ORDER BY l.cree_le DESC, l.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({ ...x, details: x.details ? JSON.parse(x.details as string) as unknown[] : [] })));
}
