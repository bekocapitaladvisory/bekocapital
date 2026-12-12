import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { declencher } from '../noyau/alertes.js';
import { clore } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { annoncerEtape, annoncerIssue, etapesAffichees } from '../tenue/circuit.js';
import { situationCompteTitre } from '../tenue/mouvementsEspeces.js';
import { seanceOuverte } from './negociation.js';
import {
  annulerOperations, compteOperationnel, creerOperation, exigerUtilisateur, leverReservations, lireEtatOperation, marquerValidees,
  mouvementTitres, possibiliteValidation, quantiteLisible, rejeterNiveau, reserverTitres, validerNiveau, type Seance,
} from './operations.js';

/**
 * Successions (EXF-177, RGM-058, RGM-059) : le décès déclaré gèle le compte du défunt (statut SUCCESSION : plus
 * aucune opération ordinaire, RGM-059) et lève l'alerte ALR-102. Les ayants droit sont enregistrés avec leur
 * quote-part (somme de 100 %) et leur compte de destination ; les pièces légales sont déposées sur la succession. Le
 * partage répartit chaque ligne de titres au prorata des quotes-parts (arrondi à l'unité inférieure, reliquat au plus
 * fort reste) par un transfert interne par ayant droit : opérations SUCE_DEBIT sur le compte du défunt, SUCE_CREDIT
 * sur celui de l'ayant droit, au CMP du défunt. Leur validation commune clôt le partage. Les espèces ne sont pas
 * partagées par ce circuit (Q-66).
 */

const OBJET = 'SUCCESSION';
const PREFIXE = 'SUC';
const PREFIXE_TRANSFERT = 'TRF';
const PREFIXE_OPERATION = 'SCC';
const ORIGINE = 'SUCCESSION';
export const STATUT_COMPTE = 'SUCCESSION';

export const ONGLETS = ['EN_ATTENTE', 'PARTAGE_EN_ATTENTE', 'PARTAGE', 'ANNULE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const ENTETE = `
  SELECT CAST(s.id AS INT) AS id, s.numero, s.statut_partage AS statut, ${jour('s.date_deces', 'dateDeces')},
         ${jour('s.date_declaration', 'dateDeclaration')}, ${jour('s.date_partage', 'datePartage')}, s.observation, s.cree_par AS saisiPar,
         CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, ct.statut AS statutCompte, t.nom_ou_raison_sociale AS defunt,
         (SELECT COUNT(*) FROM marche.succession_ayant_droit a WHERE a.id_succession = s.id) AS ayantsDroit,
         (SELECT ISNULL(SUM(a.quote_part), 0) FROM marche.succession_ayant_droit a WHERE a.id_succession = s.id) AS totalQuotesParts,
         (SELECT COUNT(*) FROM referentiel.document d WHERE d.type_entite = N'SUCCESSION' AND d.id_entite = s.id AND d.retire_le IS NULL) AS documents
  FROM marche.succession s
  JOIN tenue.compte_titre ct ON ct.id = s.id_compte_titre
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers`;

interface Entete {
  id: number; numero: string; statut: Onglet; dateDeces: string; dateDeclaration: string; datePartage: string | null; observation: string | null;
  saisiPar: string; idCompteTitre: number; compte: string; statutCompte: string; defunt: string | null; ayantsDroit: number;
  totalQuotesParts: number; documents: number;
}

const versEntete = (x: Record<string, unknown>) => ({
  ...x, ayantsDroit: Number(x.ayantsDroit), totalQuotesParts: Number(x.totalQuotesParts), documents: Number(x.documents),
}) as unknown as Entete;

export async function lister(ex: Executant, l: Lecteur, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l).input('statut', sql.NVarChar(64), f.onglet).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${ENTETE}
      WHERE s.statut_partage = @statut AND ${compteVisible('ct')}
        AND (@motif IS NULL OR s.numero LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\' OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\')
      ORDER BY s.date_declaration DESC, s.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versEntete));
}

export async function compteurs(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT s.statut_partage AS statut, COUNT(*) AS n FROM marche.succession s JOIN tenue.compte_titre ct ON ct.id = s.id_compte_titre
    WHERE ${compteVisible('ct')} GROUP BY s.statut_partage`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((o) => [o, n[o] ?? 0])) as Record<Onglet, number>;
}

async function lireEntete(ex: Executant, l: Lecteur, id: number, verrou = false) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(
    `${ENTETE.replace('FROM marche.succession s', `FROM marche.succession s${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)}
     WHERE s.id = @id AND ${compteVisible('ct')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'SUCCESSION_INCONNUE', 'Succession introuvable.');
  return versEntete(r.recordset[0]!);
}

interface AyantDroit {
  id: number; idTiers: number; nom: string; lienParente: string | null; quotePart: number; idCompteTitreDestination: number | null;
  compteDestination: string | null; idTransfert: number | null; transfert: string | null;
}

async function lireAyantsDroit(ex: Executant, id: number) {
  const r = await requete(ex).input('s', sql.BigInt, id).query(`
    SELECT CAST(a.id AS INT) AS id, CAST(a.id_tiers AS INT) AS idTiers, t.nom_ou_raison_sociale AS nom, a.lien_parente AS lienParente,
           a.quote_part AS quotePart, CAST(a.id_compte_titre_destination AS INT) AS idCompteTitreDestination, cd.numero AS compteDestination,
           CAST(a.id_transfert_titre AS INT) AS idTransfert, tr.numero AS transfert
    FROM marche.succession_ayant_droit a
    JOIN referentiel.tiers t ON t.id = a.id_tiers
    LEFT JOIN tenue.compte_titre cd ON cd.id = a.id_compte_titre_destination
    LEFT JOIN marche.transfert_titre tr ON tr.id = a.id_transfert_titre
    WHERE a.id_succession = @s ORDER BY a.quote_part DESC, a.id`);
  return r.recordset.map((x) => ({ ...x, quotePart: Number(x.quotePart) })) as AyantDroit[];
}

/** Titres du défunt : ce que le partage répartit. */
async function positions(ex: Executant, idCompteTitre: number) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT CAST(ti.id AS INT) AS idTitre, ti.code, ti.libelle, p.quantite, p.quantite_disponible AS disponible, ISNULL(p.quantite_nantie, 0) AS nantie, p.cmp
    FROM tenue.position p JOIN referentiel.titre ti ON ti.id = p.id_titre
    WHERE p.id_compte_titre = @ct AND p.quantite > 0 ORDER BY ti.code`);
  return r.recordset.map((x) => ({
    ...x, quantite: Number(x.quantite), disponible: Number(x.disponible), nantie: Number(x.nantie), cmp: x.cmp == null ? null : Number(x.cmp),
  })) as { idTitre: number; code: string; libelle: string; quantite: number; disponible: number; nantie: number; cmp: number | null }[];
}

/** Lignes des transferts du partage et leurs opérations. */
async function lignesPartage(ex: Executant, id: number) {
  const r = await requete(ex).input('s', sql.BigInt, id).query(`
    SELECT CAST(a.id AS INT) AS idAyantDroit, CAST(tr.id AS INT) AS idTransfert, tr.numero AS transfert, CAST(tr.id_compte_destination AS INT) AS idCompteDestination,
           CAST(l.id_titre AS INT) AS idTitre, ti.code AS titre, l.quantite, l.cours,
           CAST(l.id_operation AS INT) AS idOperation, CAST(l.id_operation_destination AS INT) AS idOperationDestination
    FROM marche.succession_ayant_droit a
    JOIN marche.transfert_titre tr ON tr.id = a.id_transfert_titre
    JOIN marche.transfert_titre_ligne l ON l.id_transfert_titre = tr.id
    JOIN referentiel.titre ti ON ti.id = l.id_titre
    WHERE a.id_succession = @s ORDER BY a.id, l.id`);
  return r.recordset.map((x) => ({ ...x, quantite: Number(x.quantite), cours: x.cours == null ? null : Number(x.cours) })) as {
    idAyantDroit: number; idTransfert: number; transfert: string; idCompteDestination: number; idTitre: number; titre: string;
    quantite: number; cours: number | null; idOperation: number; idOperationDestination: number;
  }[];
}

const operationsDe = (lignes: { idOperation: number; idOperationDestination: number }[]) => lignes.flatMap((x) => [x.idOperation, x.idOperationDestination]);

export async function fiche(ex: Executant, l: Lecteur, id: number) {
  const s = await lireEntete(ex, l, id);
  const partage = await lignesPartage(ex, id);
  const ops = operationsDe(partage);
  const premiere = ops.length ? await lireEtatOperation(ex, ops[0]!) : null;
  return {
    succession: s,
    ayantsDroit: await lireAyantsDroit(ex, id),
    positions: await positions(ex, s.idCompteTitre),
    partage,
    etapes: premiere ? await etapesAffichees(ex, premiere.id) : [],
    validation: await possibiliteValidation(ex, l.idUtilisateur, s.statut === 'PARTAGE_EN_ATTENTE' ? premiere : null, 'partage de succession'),
    actions: {
      modifier: s.statut === 'EN_ATTENTE',
      partager: s.statut === 'EN_ATTENTE' && s.totalQuotesParts === 100 && s.documents > 0,
      annuler: s.statut === 'EN_ATTENTE',
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Déclaration, ayants droit

export async function declarer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, d: { idCompteTitre: number; dateDeces: string; observation: string | null }) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  if (d.dateDeces > seance.dateSeance) throw new ErreurMetier(400, 'DATE_DECES_FUTURE', 'La date du décès ne peut pas être postérieure à la déclaration.');
  const compte = await compteOperationnel(tx, d.idCompteTitre);
  await situationCompteTitre(tx, l, compte.id);
  const numero = await prochainNumero(tx, PREFIXE, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx).input('numero', sql.NVarChar(128), numero).input('ct', sql.BigInt, compte.id).input('s', sql.BigInt, seance.id)
    .input('dd', sql.Date, d.dateDeces).input('dl', sql.Date, seance.dateSeance).input('obs', sql.NVarChar(2000), d.observation)
    .input('statut', sql.NVarChar(32), STATUT_COMPTE).input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.succession (numero, id_compte_titre, id_seance, date_deces, date_declaration, statut_partage, observation, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@numero, @ct, @s, @dd, @dl, N'EN_ATTENTE', @obs, @auteur);
      UPDATE tenue.compte_titre SET statut = @statut, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @ct;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  await declencher(tx, 'ALR-102', {
    idUtilisateur, idConnexion: auteur.idConnexion, refus: 'DECES_DECLARE', objet: { type: OBJET, id },
    message: `Décès déclaré pour le compte ${compte.numero} (${compte.client ?? 'client'}) : compte gelé jusqu’au partage (${numero}).`,
    contexte: { succession: numero, compte: compte.numero, dateDeces: d.dateDeces },
  });
  await auditer(tx, {
    idUtilisateur, action: 'DECES_DECLARE', entite: 'marche.succession', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero, compte: compte.numero, dateDeces: d.dateDeces },
  });
  return { id, numero };
}

export interface SaisieAyantDroit { idTiers: number; lienParente: string | null; quotePart: number; idCompteTitreDestination: number | null }

/** Remplace la liste des ayants droit tant que le partage n'est pas engagé ; la somme ne dépasse pas 100 %. */
export async function enregistrerAyantsDroit(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, ayants: SaisieAyantDroit[]) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const s = await lireEntete(tx, l, id, true);
  if (s.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'SUCCESSION_NON_MODIFIABLE', 'Le partage est engagé : les ayants droit ne se modifient plus.');
  const total = ayants.reduce((t, a) => t + a.quotePart, 0);
  if (total > 100.0001) throw new ErreurMetier(400, 'QUOTES_PARTS_EXCEDENT', `Les quotes-parts totalisent ${total} % : elles ne dépassent pas 100 %.`);
  const tiers = new Set<number>();
  for (const a of ayants) {
    if (tiers.has(a.idTiers)) throw new ErreurMetier(400, 'AYANT_DROIT_EN_DOUBLE', 'Un ayant droit ne figure qu’une fois.');
    tiers.add(a.idTiers);
    if (a.idCompteTitreDestination === s.idCompteTitre) throw new ErreurMetier(400, 'COMPTE_DEFUNT', 'Le compte de destination n’est pas celui du défunt.');
    if (a.idCompteTitreDestination) await compteOperationnel(tx, a.idCompteTitreDestination);
  }
  await requete(tx).input('s', sql.BigInt, id).query(`DELETE FROM marche.succession_ayant_droit WHERE id_succession = @s`);
  for (const a of ayants) {
    await requete(tx).input('s', sql.BigInt, id).input('t', sql.BigInt, a.idTiers).input('lien', sql.NVarChar(128), a.lienParente)
      .input('qp', sql.Decimal(5, 2), a.quotePart).input('cd', sql.BigInt, a.idCompteTitreDestination).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO marche.succession_ayant_droit (id_succession, id_tiers, lien_parente, quote_part, id_compte_titre_destination, cree_par)
        VALUES (@s, @t, @lien, @qp, @cd, @auteur)`);
  }
  await auditer(tx, {
    idUtilisateur, action: 'AYANTS_DROIT_ENREGISTRES', entite: 'marche.succession', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: s.numero, ayantsDroit: ayants.length, total },
  });
  return lireAyantsDroit(tx, id);
}

/** Répartition d'une quantité entière au prorata des quotes-parts : partie entière, puis reliquat au plus fort reste. */
export function repartir(quantite: number, quotesParts: number[]) {
  const exactes = quotesParts.map((q) => (quantite * q) / 100);
  const parts = exactes.map(Math.floor);
  let reste = quantite - parts.reduce((t, p) => t + p, 0);
  const ordre = exactes.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of ordre) {
    if (reste <= 0) break;
    parts[i]!++;
    reste--;
  }
  return parts;
}

// ---------------------------------------------------------------------------------------------------------------
// Partage

/**
 * Partage : contrôles (100 %, comptes de destination, pièces légales, titres libres), puis un transfert interne par
 * ayant droit, ses opérations SUCE_DEBIT et SUCE_CREDIT en attente et les titres du défunt réservés.
 */
export async function partager(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const s = await lireEntete(tx, l, id, true);
  if (s.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'SUCCESSION_NON_MODIFIABLE', 'Le partage est déjà engagé.');
  const ayants = await lireAyantsDroit(tx, id);
  if (!ayants.length || Math.abs(s.totalQuotesParts - 100) > 0.0001) {
    throw new ErreurMetier(409, 'QUOTES_PARTS_INCOMPLETES', `Les quotes-parts totalisent ${s.totalQuotesParts} % : le partage exige 100 %.`);
  }
  if (ayants.some((a) => !a.idCompteTitreDestination)) {
    throw new ErreurMetier(409, 'COMPTE_DESTINATION_REQUIS', 'Chaque ayant droit reçoit ses titres sur un compte : indiquez-le avant le partage.');
  }
  if (s.documents === 0) throw new ErreurMetier(409, 'PIECES_LEGALES_REQUISES', 'Déposez les pièces légales (acte de décès, acte de notoriété…) avant le partage (RGM-058).');
  const titres = await positions(tx, s.idCompteTitre);
  if (!titres.length) throw new ErreurMetier(409, 'RIEN_A_PARTAGER', 'Le compte du défunt ne détient aucun titre.');
  const bloques = titres.filter((t) => t.disponible < t.quantite);
  if (bloques.length) {
    throw new ErreurMetier(409, 'TITRES_BLOQUES', `Titres nantis ou réservés : ${bloques.map((t) => t.code).join(', ')}. Levez-les avant le partage.`);
  }
  const repartition = titres.map((t) => ({ t, parts: repartir(t.quantite, ayants.map((a) => a.quotePart)) }));
  const sdb = await requete(tx).query(`SELECT CAST(id AS INT) AS id FROM referentiel.societe WHERE code = N'BEKO'`);
  const idSdb = sdb.recordset[0]?.id ?? null;

  for (const [i, a] of ayants.entries()) {
    const lignes = repartition.filter((x) => x.parts[i]! > 0);
    if (!lignes.length) continue;
    const destination = await compteOperationnel(tx, a.idCompteTitreDestination!);
    const numero = await prochainNumero(tx, PREFIXE_TRANSFERT, Number(seance.dateSeance.slice(0, 4)), auteur.login);
    const tr = await requete(tx).input('numero', sql.NVarChar(64), numero).input('s', sql.BigInt, seance.id).input('d', sql.Date, seance.dateSeance)
      .input('cs', sql.BigInt, s.idCompteTitre).input('cd', sql.BigInt, destination.id).input('sdb', sql.BigInt, idSdb)
      .input('libelle', sql.NVarChar(255), `Succession ${s.numero} : part de ${a.nom}`).input('ref', sql.NVarChar(64), s.numero)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        DECLARE @ins TABLE (id BIGINT);
        INSERT INTO marche.transfert_titre (numero, id_seance, date_operation, type_transfert, id_compte_source, id_compte_destination,
                                            id_societe_source, id_societe_destination, libelle, reference, statut, cree_par)
        OUTPUT INSERTED.id INTO @ins VALUES (@numero, @s, @d, N'INTERNE', @cs, @cd, @sdb, @sdb, @libelle, @ref, N'EN_ATTENTE', @auteur);
        SELECT CAST(id AS INT) AS id FROM @ins`);
    const idTransfert = Number(tr.recordset[0]!.id);
    for (const { t, parts } of lignes) {
      const q = parts[i]!;
      const commun = {
        prefixe: PREFIXE_OPERATION, seance, dateValeur: seance.dateSeance, reference: s.numero, numeroPiece: numero,
        idTitre: t.idTitre, quantite: q, prix: t.cmp, brut: t.cmp ? Math.round(t.cmp * q) : null, net: 0, idCompteEspeces: null,
        libelle: `Succession ${s.numero} : ${quantiteLisible(q)} ${t.code} à ${a.nom}`,
      };
      const debit = await creerOperation(tx, auteur, { ...commun, type: 'SUCE_DEBIT', idCompteTitre: s.idCompteTitre });
      const credit = await creerOperation(tx, auteur, { ...commun, type: 'SUCE_CREDIT', idCompteTitre: destination.id });
      await requete(tx).input('tr', sql.BigInt, idTransfert).input('t', sql.BigInt, t.idTitre).input('q', sql.Decimal(18, 6), q)
        .input('cours', sql.Decimal(18, 6), t.cmp).input('op', sql.BigInt, debit.id).input('opd', sql.BigInt, credit.id)
        .input('auteur', sql.NVarChar(128), auteur.login).query(`
          INSERT INTO marche.transfert_titre_ligne (id_transfert_titre, id_titre, id_operation, id_operation_destination, quantite, cours, cree_par)
          VALUES (@tr, @t, @op, @opd, @q, @cours, @auteur)`);
      await reserverTitres(tx, auteur, { idCompteTitre: s.idCompteTitre, idTitre: t.idTitre, quantite: q, motif: `Succession ${s.numero}`, origine: ORIGINE, idOrigine: id });
    }
    await requete(tx).input('a', sql.BigInt, a.id).input('tr', sql.BigInt, idTransfert).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.succession_ayant_droit SET id_transfert_titre = @tr, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @a`);
  }
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.succession SET statut_partage = N'PARTAGE_EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  const ops = operationsDe(await lignesPartage(tx, id));
  await annoncerEtape(tx, auteur, OBJET, id, ops[0]!, `partage de la succession ${s.numero}`);
  await auditer(tx, {
    idUtilisateur, action: 'PARTAGE_SAISI', entite: 'marche.succession', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero: s.numero, ayantsDroit: ayants.length, titres: titres.length, operations: ops.length },
  });
  return { id, numero: s.numero, operations: ops.length };
}

async function denouer(tx: sql.Transaction, auteur: Auteur, seance: Seance, s: Entete) {
  const lignes = await lignesPartage(tx, s.id);
  await leverReservations(tx, auteur, ORIGINE, s.id);
  await marquerValidees(tx, auteur, operationsDe(lignes));
  for (const x of lignes) {
    await mouvementTitres(tx, auteur, {
      idOperation: x.idOperation, seance, idCompteTitre: s.idCompteTitre, idTitre: x.idTitre, sens: 'DEBIT', quantite: x.quantite, dateValeur: seance.dateSeance,
    });
    await mouvementTitres(tx, auteur, {
      idOperation: x.idOperationDestination, seance, idCompteTitre: x.idCompteDestination, idTitre: x.idTitre, sens: 'CREDIT', quantite: x.quantite,
      prix: x.cours, dateValeur: seance.dateSeance,
    });
  }
  const transferts = [...new Set(lignes.map((x) => x.idTransfert))];
  for (const t of transferts) {
    await requete(tx).input('id', sql.BigInt, t).input('d', sql.Date, seance.dateSeance).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.transfert_titre SET statut = N'VALIDEE', date_validation = @d, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  }
}

export async function valider(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const s = await lireEntete(tx, l, id, true);
  if (s.statut !== 'PARTAGE_EN_ATTENTE') throw new ErreurMetier(409, 'SUCCESSION_NON_MODIFIABLE', 'Aucun partage n’attend de validation.');
  const ops = operationsDe(await lignesPartage(tx, id));
  const { dernier, niveau } = await validerNiveau(tx, auteur, ops, 'partage de succession');
  if (dernier) {
    await denouer(tx, auteur, seance, s);
    await requete(tx).input('id', sql.BigInt, id).input('d', sql.Date, seance.dateSeance).input('u', sql.BigInt, idUtilisateur)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE marche.succession SET statut_partage = N'PARTAGE', date_partage = @d, valide_par = @u, valide_le = SYSUTCDATETIME(),
               modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    await annoncerIssue(tx, auteur, OBJET, id, ops[0]!, 'VALIDEE', { designation: `partage de la succession ${s.numero}` });
  } else {
    await annoncerEtape(tx, auteur, OBJET, id, ops[0]!, `partage de la succession ${s.numero}`);
  }
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'PARTAGE_VALIDE' : 'PARTAGE_NIVEAU_VALIDE', entite: 'marche.succession', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: s.numero, niveau },
  });
  return { id, numero: s.numero, statut: dernier ? ('PARTAGE' as const) : ('PARTAGE_EN_ATTENTE' as const), niveau };
}

/** Rejet du partage : opérations annulées, transferts annulés, réservations levées ; la succession revient en attente. */
export async function rejeter(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const s = await lireEntete(tx, l, id, true);
  if (s.statut !== 'PARTAGE_EN_ATTENTE') throw new ErreurMetier(409, 'SUCCESSION_NON_MODIFIABLE', 'Aucun partage n’attend de validation.');
  const lignes = await lignesPartage(tx, id);
  const ops = operationsDe(lignes);
  await rejeterNiveau(tx, auteur, ops, motif, 'partage de succession');
  await annulerOperations(tx, auteur, ops, motif);
  await leverReservations(tx, auteur, ORIGINE, id);
  for (const t of new Set(lignes.map((x) => x.idTransfert))) {
    await requete(tx).input('id', sql.BigInt, t).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.transfert_titre SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  }
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.succession_ayant_droit SET id_transfert_titre = NULL, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id_succession = @id;
    UPDATE marche.succession SET statut_partage = N'EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;`);
  await annoncerIssue(tx, auteur, OBJET, id, ops[0]!, 'REJETEE', { motif, designation: `partage de la succession ${s.numero}` });
  await auditer(tx, {
    idUtilisateur, action: 'PARTAGE_REJETE', entite: 'marche.succession', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: s.numero, motif },
  });
  return { id, numero: s.numero, statut: 'EN_ATTENTE' as const };
}

/** Déclaration erronée : la succession est annulée avant tout partage et le compte redevient opérationnel. */
export async function annuler(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const s = await lireEntete(tx, l, id, true);
  if (s.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'SUCCESSION_NON_MODIFIABLE', 'Seule une succession sans partage engagé s’annule.');
  await requete(tx).input('id', sql.BigInt, id).input('ct', sql.BigInt, s.idCompteTitre).input('statut', sql.NVarChar(32), STATUT_COMPTE)
    .input('obs', sql.NVarChar(2000), `Annulée : ${motif}`).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.succession SET statut_partage = N'ANNULE', observation = CONCAT(observation + N' — ', @obs), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
      UPDATE tenue.compte_titre SET statut = N'OPERATIONNEL', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @ct AND statut = @statut;`);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'SUCCESSION_ANNULEE', entite: 'marche.succession', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: s.numero, motif },
  });
  return { id, numero: s.numero, statut: 'ANNULE' as const };
}

/** Tiers proposés comme ayants droit. */
export async function tiers(ex: Executant, recherche?: string) {
  const r = await requete(ex).input('motif', sql.NVarChar(200), contient(recherche)).query(`
    SELECT TOP 30 CAST(t.id AS INT) AS id, t.nom_ou_raison_sociale AS nom,
           (SELECT TOP 1 ct.numero FROM referentiel.client c JOIN tenue.compte_titre ct ON ct.id_client = c.id
            WHERE c.id_tiers = t.id AND ct.statut = N'OPERATIONNEL' ORDER BY ct.id) AS compte,
           (SELECT TOP 1 CAST(ct.id AS INT) FROM referentiel.client c JOIN tenue.compte_titre ct ON ct.id_client = c.id
            WHERE c.id_tiers = t.id AND ct.statut = N'OPERATIONNEL' ORDER BY ct.id) AS idCompteTitre
    FROM referentiel.tiers t
    WHERE @motif IS NOT NULL AND t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
    ORDER BY t.nom_ou_raison_sociale`);
  return r.recordset as { id: number; nom: string; compte: string | null; idCompteTitre: number | null }[];
}
