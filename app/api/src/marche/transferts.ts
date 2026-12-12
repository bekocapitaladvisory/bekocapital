import { TAILLE_PAGE } from '../administration/journal.js';
import { genererPieceOperation } from '../compta/ecritures.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { annoncerEtape, annoncerIssue, etapesAffichees } from '../tenue/circuit.js';
import { arrondiFcfa } from '../tenue/fiscalite.js';
import { situationCompteTitre } from '../tenue/mouvementsEspeces.js';
import { tauxTva, type LigneFrais } from './frais.js';
import { seanceOuverte } from './negociation.js';
import {
  annulable, annulerOperations, compteOperationnel, creerOperation, exigerPosition, exigerProvision, exigerUtilisateur, leverReservations,
  lireEtatOperation, lireFrais, marquerValidees, mouvementEspeces, mouvementTitres, pieceDe, possibiliteValidation, quantiteLisible,
  rejeterNiveau, reserverEspeces, reserverTitres, sommeFrais, validerNiveau, type Seance,
} from './operations.js';

/**
 * Transferts de titres (EXF-170, RGM-055, RGM-056) : déplacement de titres sans contrepartie acheteur, entre deux
 * comptes de la société (interne) ou avec un autre teneur de compte (entrant, sortant). Chaque ligne crée une opération
 * TRT par compte de la société touché ; les titres sortants sont réservés à la saisie. Le transfert externe reste en
 * attente jusqu'à son dénouement, que le valideur constate ; la référence du dépositaire central est conservée pour le
 * rapprochement. Les frais (société, avec TVA, et dépositaire central) sont payés par le compte qui livre, ou par celui
 * qui reçoit pour un transfert entrant (pièce SC_TRT).
 * L'intégration de titres privés (EXF-174) est un transfert entrant sans frais d'un titre non coté.
 */

const OBJET = 'TRANSFERT';
const PREFIXE = 'TRF';
const PREFIXE_OPERATION = 'TRT';
const ORIGINE = 'TRANSFERT';
const SOCIETE = 'BEKO';
const TOUS: Lecteur = { idUtilisateur: 0, voitSensibles: true };

export const TYPES = ['ENTRANT', 'SORTANT', 'INTERNE'] as const;
export type TypeTransfert = (typeof TYPES)[number];
export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const nombre = (v: unknown) => (v == null ? null : Number(v));

const ENTETE = `
  SELECT CAST(t.id AS INT) AS id, t.numero, t.statut, t.type_transfert AS type, ${jour('t.date_operation', 'dateOperation')},
         ${jour('t.date_validation', 'dateValidation')}, t.libelle, t.reference, t.cree_par AS saisiPar, t.legacy_id_atlantis AS legacy,
         CAST(cs.id AS INT) AS idCompteSource, cs.numero AS compteSource, ts.nom_ou_raison_sociale AS clientSource,
         CAST(cd.id AS INT) AS idCompteDestination, cd.numero AS compteDestination, td.nom_ou_raison_sociale AS clientDestination,
         CAST(ss.id AS INT) AS idSocieteSource, ss.raison_sociale AS societeSource,
         CAST(sd.id AS INT) AS idSocieteDestination, sd.raison_sociale AS societeDestination,
         (SELECT COUNT(*) FROM marche.transfert_titre_ligne l WHERE l.id_transfert_titre = t.id) AS lignes,
         (SELECT ISNULL(SUM(l.quantite), 0) FROM marche.transfert_titre_ligne l WHERE l.id_transfert_titre = t.id) AS quantite,
         (SELECT ISNULL(SUM(l.quantite * ISNULL(l.cours, 0)), 0) FROM marche.transfert_titre_ligne l WHERE l.id_transfert_titre = t.id) AS valorisation,
         (SELECT ISNULL(SUM(ISNULL(l.frais_sdb, 0) + ISNULL(l.frais_depositaire, 0)), 0) FROM marche.transfert_titre_ligne l WHERE l.id_transfert_titre = t.id) AS frais
  FROM marche.transfert_titre t
  LEFT JOIN tenue.compte_titre cs ON cs.id = t.id_compte_source
  LEFT JOIN referentiel.client ccs ON ccs.id = cs.id_client
  LEFT JOIN referentiel.tiers ts ON ts.id = ccs.id_tiers
  LEFT JOIN tenue.compte_titre cd ON cd.id = t.id_compte_destination
  LEFT JOIN referentiel.client ccd ON ccd.id = cd.id_client
  LEFT JOIN referentiel.tiers td ON td.id = ccd.id_tiers
  LEFT JOIN referentiel.societe ss ON ss.id = t.id_societe_source
  LEFT JOIN referentiel.societe sd ON sd.id = t.id_societe_destination`;

/**
 * Le lecteur voit le transfert s'il voit l'un des comptes de la société qu'il touche. Les transferts d'un partage de
 * succession se traitent depuis la succession (successions.ts).
 */
const VISIBLE = `((cs.id IS NOT NULL AND ${compteVisible('cs')}) OR (cd.id IS NOT NULL AND ${compteVisible('cd')}))
  AND NOT EXISTS (SELECT 1 FROM marche.succession_ayant_droit sad WHERE sad.id_transfert_titre = t.id)`;

interface Entete {
  id: number; numero: string; statut: Onglet; type: TypeTransfert; dateOperation: string; dateValidation: string | null; libelle: string | null;
  reference: string | null; saisiPar: string; idCompteSource: number | null; compteSource: string | null; clientSource: string | null;
  idCompteDestination: number | null; compteDestination: string | null; clientDestination: string | null;
  idSocieteSource: number | null; societeSource: string | null; idSocieteDestination: number | null; societeDestination: string | null;
  lignes: number; quantite: number; valorisation: number; frais: number; repris: boolean;
}

const versEntete = (x: Record<string, unknown>) => ({
  ...x, lignes: Number(x.lignes), quantite: Number(x.quantite), valorisation: Number(x.valorisation), frais: Number(x.frais),
  repris: x.legacy != null, legacy: undefined,
}) as unknown as Entete;

export async function lister(ex: Executant, l: Lecteur, f: { onglet: Onglet; type?: TypeTransfert; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l).input('statut', sql.NVarChar(32), f.onglet).input('type', sql.NVarChar(16), f.type ?? null)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${ENTETE}
      WHERE t.statut = @statut AND (@type IS NULL OR t.type_transfert = @type) AND ${VISIBLE}
        AND (@motif IS NULL OR t.numero LIKE @motif ESCAPE N'\\' OR t.reference LIKE @motif ESCAPE N'\\' OR t.libelle LIKE @motif ESCAPE N'\\'
             OR cs.numero LIKE @motif ESCAPE N'\\' OR cd.numero LIKE @motif ESCAPE N'\\'
             OR ts.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR td.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
             OR EXISTS (SELECT 1 FROM marche.transfert_titre_ligne x JOIN referentiel.titre ti ON ti.id = x.id_titre
                        WHERE x.id_transfert_titre = t.id AND ti.code LIKE @motif ESCAPE N'\\'))
      ORDER BY t.date_operation DESC, t.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versEntete));
}

export async function compteurs(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT t.statut, COUNT(*) AS n FROM marche.transfert_titre t
    LEFT JOIN tenue.compte_titre cs ON cs.id = t.id_compte_source
    LEFT JOIN tenue.compte_titre cd ON cd.id = t.id_compte_destination
    WHERE ${VISIBLE} GROUP BY t.statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((o) => [o, n[o] ?? 0])) as Record<Onglet, number>;
}

async function lireEntete(ex: Executant, l: Lecteur, id: number, verrou = false) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(
    `${ENTETE.replace('FROM marche.transfert_titre t', `FROM marche.transfert_titre t${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)}
     WHERE t.id = @id AND ${VISIBLE}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'TRANSFERT_INCONNU', 'Transfert introuvable.');
  return versEntete(r.recordset[0]!);
}

interface LigneLue {
  id: number; idTitre: number; titre: string; titreLibelle: string; quantite: number; cours: number | null; fraisSdb: number; fraisDepositaire: number;
  referenceDepositaire: string | null; idOperation: number | null; operation: string | null; idOperationDestination: number | null;
  operationDestination: string | null;
}

async function lireLignes(ex: Executant, id: number) {
  const r = await requete(ex).input('t', sql.BigInt, id).query(`
    SELECT CAST(l.id AS INT) AS id, CAST(ti.id AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle, l.quantite, l.cours,
           ISNULL(l.frais_sdb, 0) AS fraisSdb, ISNULL(l.frais_depositaire, 0) AS fraisDepositaire, l.reference_depositaire AS referenceDepositaire,
           CAST(l.id_operation AS INT) AS idOperation, os.numero AS operation,
           CAST(l.id_operation_destination AS INT) AS idOperationDestination, od.numero AS operationDestination
    FROM marche.transfert_titre_ligne l
    JOIN referentiel.titre ti ON ti.id = l.id_titre
    LEFT JOIN tenue.operation os ON os.id = l.id_operation
    LEFT JOIN tenue.operation od ON od.id = l.id_operation_destination
    WHERE l.id_transfert_titre = @t ORDER BY l.id`);
  return r.recordset.map((x) => ({
    ...x, quantite: Number(x.quantite), cours: nombre(x.cours), fraisSdb: Number(x.fraisSdb), fraisDepositaire: Number(x.fraisDepositaire),
  })) as LigneLue[];
}

const operationsDe = (lignes: LigneLue[]) =>
  lignes.flatMap((x) => [x.idOperation, x.idOperationDestination]).filter((x): x is number => x != null);

export async function fiche(ex: Executant, l: Lecteur, id: number, login: string) {
  const t = await lireEntete(ex, l, id);
  const lignes = await lireLignes(ex, id);
  const ops = operationsDe(lignes);
  const premiere = ops.length ? await lireEtatOperation(ex, ops[0]!) : null;
  const frais = [];
  const pieces = [];
  for (const op of ops) {
    frais.push(...(await lireFrais(ex, op)));
    const p = await pieceDe(ex, op);
    if (p) pieces.push(p);
  }
  return {
    transfert: t,
    lignes,
    frais,
    etapes: premiere ? await etapesAffichees(ex, premiere.id) : [],
    validation: await possibiliteValidation(ex, l.idUtilisateur, t.statut === 'EN_ATTENTE' ? premiere : null, 'transfert'),
    pieces,
    actions: {
      annuler: ['EN_ATTENTE', 'REJETEE'].includes(t.statut) && ops.length > 0 && (await annulable(ex, ops[0]!)) && t.saisiPar === login,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Saisie

export interface LigneTransfert {
  idTitre: number;
  quantite: number;
  /** Cours ou CMP de valorisation ; à défaut, le CMP du compte qui livre (transfert interne ou sortant). */
  cours: number | null;
  fraisSdb: number;
  fraisDepositaire: number;
  referenceDepositaire: string | null;
}

export interface SaisieTransfert {
  type: TypeTransfert;
  libelle: string;
  /** Référence de l'instruction au dépositaire central (RGM-056). */
  reference: string | null;
  idCompteSource: number | null;
  idCompteDestination: number | null;
  /** Autre teneur de compte d'un transfert externe. */
  idSocieteExterne: number | null;
  lignes: LigneTransfert[];
}

async function societeSdb(ex: Executant) {
  const r = await requete(ex).input('code', sql.NVarChar(64), SOCIETE).query(`SELECT CAST(id AS INT) AS id FROM referentiel.societe WHERE code = @code`);
  return r.recordset.length ? Number(r.recordset[0]!.id) : null;
}

async function lireTitre(ex: Executant, idTitre: number) {
  const r = await requete(ex).input('t', sql.BigInt, idTitre).query(`
    SELECT ti.code, ti.statut, ti.est_cote AS cote FROM referentiel.titre ti WHERE ti.id = @t`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  return r.recordset[0] as { code: string; statut: string; cote: boolean };
}

async function cmp(ex: Executant, idCompteTitre: number, idTitre: number) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).input('t', sql.BigInt, idTitre).query(`
    SELECT cmp FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @t`);
  return nombre(r.recordset[0]?.cmp);
}

/** Frais d'une ligne : ceux de la société, leur TVA, ceux du dépositaire central. */
async function fraisLigne(ex: Executant, x: LigneTransfert, date: string): Promise<LigneFrais[]> {
  const frais: LigneFrais[] = [];
  if (x.fraisSdb > 0) {
    frais.push({ nature: 'COMMISSION', idTypeCommission: null, libelle: 'Frais de transfert de la société', base: x.fraisSdb, taux: null, montant: arrondiFcfa(x.fraisSdb) });
    const taux = await tauxTva(ex, date);
    const tva = arrondiFcfa((x.fraisSdb * taux) / 100);
    if (tva > 0) frais.push({ nature: 'TVA', idTypeCommission: null, libelle: 'TVA sur commissions', base: x.fraisSdb, taux, montant: tva });
  }
  if (x.fraisDepositaire > 0) {
    frais.push({ nature: 'DCU', idTypeCommission: null, libelle: 'Frais du dépositaire central', base: x.fraisDepositaire, taux: null, montant: arrondiFcfa(x.fraisDepositaire) });
  }
  return frais;
}

function controler(s: SaisieTransfert) {
  if (!s.lignes.length) throw new ErreurMetier(400, 'LIGNES_ABSENTES', 'Un transfert porte au moins une ligne de titres.');
  if (s.type !== 'ENTRANT' && !s.idCompteSource) throw new ErreurMetier(400, 'COMPTE_SOURCE_REQUIS', 'Le compte qui livre les titres est requis.');
  if (s.type !== 'SORTANT' && !s.idCompteDestination) throw new ErreurMetier(400, 'COMPTE_DESTINATION_REQUIS', 'Le compte qui reçoit les titres est requis.');
  if (s.type === 'INTERNE' && s.idCompteSource === s.idCompteDestination) {
    throw new ErreurMetier(400, 'COMPTES_IDENTIQUES', 'Un transfert interne relie deux comptes différents.');
  }
  if (s.type !== 'INTERNE' && !s.idSocieteExterne) throw new ErreurMetier(400, 'SOCIETE_EXTERNE_REQUISE', 'Indiquez l’autre teneur de compte du transfert externe.');
  const titres = new Set<number>();
  for (const x of s.lignes) {
    if (!Number.isInteger(x.quantite) || x.quantite <= 0) throw new ErreurMetier(400, 'QUANTITE_INVALIDE', 'Chaque ligne transfère un nombre entier de titres.');
    if (x.fraisSdb < 0 || x.fraisDepositaire < 0) throw new ErreurMetier(400, 'FRAIS_INVALIDES', 'Les frais ne sont pas négatifs.');
    if (titres.has(x.idTitre)) throw new ErreurMetier(400, 'TITRE_EN_DOUBLE', 'Un titre ne figure qu’une fois par transfert.');
    titres.add(x.idTitre);
  }
}

/**
 * Saisie (EXF-170) : une opération TRT en attente par compte de la société et par ligne ; titres du compte qui livre
 * réservés (ALR-032, ou ALR-033 s'ils sont nantis) ; frais réservés sur le compte qui les paie.
 */
export async function saisir(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieTransfert, o: { integration?: boolean } = {}) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  controler(s);
  const source = s.idCompteSource && s.type !== 'ENTRANT' ? await compteOperationnel(tx, s.idCompteSource) : null;
  const destination = s.idCompteDestination && s.type !== 'SORTANT' ? await compteOperationnel(tx, s.idCompteDestination) : null;
  if (source) await situationCompteTitre(tx, l, source.id);
  if (destination) await situationCompteTitre(tx, l, destination.id);
  const payeur = source ?? destination!;
  if (!payeur.idCompteEspeces) throw new ErreurMetier(409, 'COMPTE_ESPECES_ABSENT', `Le compte ${payeur.numero} n’a pas de compte espèces en francs CFA.`);
  const sdb = await societeSdb(tx);

  const numero = await prochainNumero(tx, PREFIXE, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx).input('numero', sql.NVarChar(64), numero).input('s', sql.BigInt, seance.id).input('d', sql.Date, seance.dateSeance)
    .input('type', sql.NVarChar(16), s.type).input('cs', sql.BigInt, source?.id ?? null).input('cd', sql.BigInt, destination?.id ?? null)
    .input('ss', sql.BigInt, s.type === 'ENTRANT' ? s.idSocieteExterne : sdb).input('sd', sql.BigInt, s.type === 'SORTANT' ? s.idSocieteExterne : sdb)
    .input('libelle', sql.NVarChar(255), s.libelle.slice(0, 255)).input('reference', sql.NVarChar(64), s.reference)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.transfert_titre (numero, id_seance, date_operation, type_transfert, id_compte_source, id_compte_destination,
                                          id_societe_source, id_societe_destination, libelle, reference, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@numero, @s, @d, @type, @cs, @cd, @ss, @sd, @libelle, @reference, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);

  let totalFrais = 0;
  for (const x of s.lignes) {
    const titre = await lireTitre(tx, x.idTitre);
    if (o.integration && titre.cote) {
      throw new ErreurMetier(400, 'TITRE_COTE', `${titre.code} est coté : seuls les titres non cotés s’intègrent (EXF-174).`);
    }
    const cours = x.cours ?? (source ? await cmp(tx, source.id, x.idTitre) : null);
    if (!cours || cours <= 0) throw new ErreurMetier(400, 'COURS_REQUIS', `Indiquez le cours ou le CMP de ${titre.code} : il valorise le transfert.`);
    if (source) await exigerPosition(tx, source.id, x.idTitre, x.quantite, 'ce transfert', titre.code);
    const frais = o.integration ? [] : await fraisLigne(tx, x, seance.dateSeance);
    const montantFrais = frais.reduce((t, f) => t + f.montant, 0);
    totalFrais += montantFrais;
    const libelle = `${s.libelle} · ${quantiteLisible(x.quantite)} ${titre.code}`;
    const commun = {
      type: 'TRT', prefixe: PREFIXE_OPERATION, seance, dateValeur: seance.dateSeance, libelle, reference: numero,
      numeroPiece: s.reference ?? x.referenceDepositaire, idTitre: x.idTitre, quantite: x.quantite, prix: cours, brut: arrondiFcfa(cours * x.quantite),
    };
    const opPayeur = await creerOperation(tx, auteur, {
      ...commun, idCompteTitre: payeur.id, idCompteEspeces: payeur.idCompteEspeces, frais, net: montantFrais,
    });
    const opAutre = s.type === 'INTERNE'
      ? await creerOperation(tx, auteur, { ...commun, idCompteTitre: destination!.id, idCompteEspeces: destination!.idCompteEspeces, net: 0 })
      : null;
    await requete(tx).input('t', sql.BigInt, id).input('titre', sql.BigInt, x.idTitre).input('q', sql.Decimal(18, 6), x.quantite)
      .input('cours', sql.Decimal(18, 6), cours).input('fs', sql.Decimal(18, 4), o.integration ? null : x.fraisSdb || null)
      .input('fd', sql.Decimal(18, 4), o.integration ? null : x.fraisDepositaire || null).input('ref', sql.NVarChar(64), x.referenceDepositaire)
      .input('op', sql.BigInt, opPayeur.id).input('opd', sql.BigInt, opAutre?.id ?? null).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO marche.transfert_titre_ligne (id_transfert_titre, id_titre, id_operation, id_operation_destination, quantite, cours,
                                                  frais_sdb, frais_depositaire, reference_depositaire, cree_par)
        VALUES (@t, @titre, @op, @opd, @q, @cours, @fs, @fd, @ref, @auteur)`);
    if (source) {
      await reserverTitres(tx, auteur, { idCompteTitre: source.id, idTitre: x.idTitre, quantite: x.quantite, motif: `Transfert ${numero}`, origine: ORIGINE, idOrigine: id });
    }
  }
  if (totalFrais > 0) {
    const sit = await situationCompteTitre(tx, TOUS, payeur.id);
    exigerProvision(totalFrais, sit.provision, 'les frais du transfert');
    await reserverEspeces(tx, auteur, { idCompteEspeces: payeur.idCompteEspeces, montant: totalFrais, motif: `Frais du transfert ${numero}`, origine: ORIGINE, idOrigine: id });
  }
  const premiere = (await lireLignes(tx, id))[0]!.idOperation!;
  await annoncerEtape(tx, auteur, OBJET, id, premiere, `transfert ${numero}`);
  await auditer(tx, {
    idUtilisateur, action: o.integration ? 'INTEGRATION_TITRES_SAISIE' : 'TRANSFERT_SAISI', entite: 'marche.transfert_titre', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero, type: s.type, source: source?.numero, destination: destination?.numero, lignes: s.lignes.length, frais: totalFrais },
  });
  return { id, numero, frais: totalFrais };
}

export interface SaisieIntegration {
  idCompteTitre: number; idTitre: number; quantite: number; cours: number; libelle: string | null; reference: string | null;
}

/** Intégration de titres privés (EXF-174) : entrée en conservation d'un titre non coté, sans flux financier. */
export async function integrer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieIntegration) {
  return saisir(tx, auteur, l, {
    type: 'ENTRANT', libelle: s.libelle ?? 'Intégration de titres privés', reference: s.reference, idCompteSource: null,
    idCompteDestination: s.idCompteTitre, idSocieteExterne: await societeSdb(tx),
    lignes: [{ idTitre: s.idTitre, quantite: s.quantite, cours: s.cours, fraisSdb: 0, fraisDepositaire: 0, referenceDepositaire: null }],
  }, { integration: true });
}

// ---------------------------------------------------------------------------------------------------------------
// Validation, rejet, annulation

/** Dénouement : titres débités du compte qui livre et crédités à celui qui reçoit ; frais débités et pièce SC_TRT. */
async function denouer(tx: sql.Transaction, auteur: Auteur, seance: Seance, t: Entete, lignes: LigneLue[]) {
  await leverReservations(tx, auteur, ORIGINE, t.id);
  const payeur = await compteOperationnel(tx, (t.type === 'ENTRANT' ? t.idCompteDestination : t.idCompteSource)!);
  const totalFrais = lignes.reduce((s, x) => s + x.fraisSdb + x.fraisDepositaire, 0);
  if (totalFrais > 0) {
    const sit = await situationCompteTitre(tx, TOUS, payeur.id);
    exigerProvision(totalFrais, sit.provision, 'les frais du transfert');
  }
  await marquerValidees(tx, auteur, operationsDe(lignes));
  for (const x of lignes) {
    if (t.idCompteSource && t.type !== 'ENTRANT') {
      await exigerPosition(tx, t.idCompteSource, x.idTitre, x.quantite, 'ce transfert', x.titre);
      await mouvementTitres(tx, auteur, {
        idOperation: x.idOperation!, seance, idCompteTitre: t.idCompteSource, idTitre: x.idTitre, sens: 'DEBIT', quantite: x.quantite, dateValeur: seance.dateSeance,
      });
    }
    if (t.idCompteDestination && t.type !== 'SORTANT') {
      await mouvementTitres(tx, auteur, {
        idOperation: (t.type === 'INTERNE' ? x.idOperationDestination : x.idOperation)!, seance, idCompteTitre: t.idCompteDestination,
        idTitre: x.idTitre, sens: 'CREDIT', quantite: x.quantite, prix: x.cours, dateValeur: seance.dateSeance,
      });
    }
    const frais = await lireFrais(tx, x.idOperation!);
    const montant = frais.reduce((s, f) => s + f.montant, 0);
    if (montant <= 0) continue;
    await mouvementEspeces(tx, auteur, { idOperation: x.idOperation!, seance, idCompteEspeces: payeur.idCompteEspeces!, sens: 'DEBIT', montant, dateValeur: seance.dateSeance });
    await genererPieceOperation(tx, auteur, {
      idOperation: x.idOperation!, codeTypeOperation: 'TRT', dateEcriture: seance.dateSeance,
      montants: { PRINCIPAL: montant, COMMISSION: sommeFrais(frais, 'COMMISSION'), COMMISSION_MARCHE: sommeFrais(frais, 'DCU'), TVA: sommeFrais(frais, 'TVA') },
      idTiers: payeur.idTiers, nonResident: payeur.resident === false, idCompteTresorerie: null,
      libelle: `${t.numero} Frais de transfert ${quantiteLisible(x.quantite)} ${x.titre}`, numeroPiece: t.reference ?? t.numero, reference: x.operation,
    });
  }
}

export async function valider(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const t = await lireEntete(tx, l, id, true);
  if (t.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'TRANSFERT_NON_MODIFIABLE', 'Le transfert n’est pas en attente de validation.');
  const lignes = await lireLignes(tx, id);
  const ops = operationsDe(lignes);
  const { dernier, niveau } = await validerNiveau(tx, auteur, ops, 'transfert');
  if (dernier) {
    await denouer(tx, auteur, seance, t, lignes);
    await requete(tx).input('id', sql.BigInt, id).input('d', sql.Date, seance.dateSeance).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.transfert_titre SET statut = N'VALIDEE', date_validation = @d, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    await annoncerIssue(tx, auteur, OBJET, id, ops[0]!, 'VALIDEE', { designation: `transfert ${t.numero}` });
  } else {
    await annoncerEtape(tx, auteur, OBJET, id, ops[0]!, `transfert ${t.numero}`);
  }
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'TRANSFERT_VALIDE' : 'TRANSFERT_NIVEAU_VALIDE', entite: 'marche.transfert_titre', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: t.numero, niveau },
  });
  return { id, numero: t.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau };
}

/** Rejet motivé : les réservations tiennent ; l'auteur annule et ressaisit. */
export async function rejeter(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const t = await lireEntete(tx, l, id, true);
  if (t.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'TRANSFERT_NON_MODIFIABLE', 'Le transfert n’est pas en attente de validation.');
  const ops = operationsDe(await lireLignes(tx, id));
  await rejeterNiveau(tx, auteur, ops, motif, 'transfert');
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.transfert_titre SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await annoncerIssue(tx, auteur, OBJET, id, ops[0]!, 'REJETEE', { motif, designation: `transfert ${t.numero}` });
  await auditer(tx, {
    idUtilisateur, action: 'TRANSFERT_REJETE', entite: 'marche.transfert_titre', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: t.numero, motif },
  });
  return { id, numero: t.numero, statut: 'REJETEE' as const };
}

export async function annuler(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const t = await lireEntete(tx, l, id, true);
  if (!['EN_ATTENTE', 'REJETEE'].includes(t.statut)) throw new ErreurMetier(409, 'TRANSFERT_NON_MODIFIABLE', 'Seul un transfert en attente ou rejeté s’annule.');
  await annulerOperations(tx, auteur, operationsDe(await lireLignes(tx, id)), motif);
  await leverReservations(tx, auteur, ORIGINE, id);
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.transfert_titre SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'TRANSFERT_ANNULE', entite: 'marche.transfert_titre', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: t.numero, motif },
  });
  return { id, numero: t.numero, statut: 'ANNULEE' as const };
}

// ---------------------------------------------------------------------------------------------------------------
// Aides à la saisie

/** Autres teneurs de compte (banques, sociétés de bourse) : contreparties d'un transfert externe ou d'un nantissement. */
export async function societes(ex: Executant, recherche?: string) {
  const r = await requete(ex).input('motif', sql.NVarChar(200), contient(recherche)).input('sdb', sql.NVarChar(64), SOCIETE).query(`
    SELECT TOP 30 CAST(id AS INT) AS id, code, raison_sociale AS raisonSociale, sigle FROM referentiel.societe
    WHERE actif = 1 AND code <> @sdb
      AND (@motif IS NULL OR code LIKE @motif ESCAPE N'\\' OR raison_sociale LIKE @motif ESCAPE N'\\' OR sigle LIKE @motif ESCAPE N'\\')
    ORDER BY raison_sociale`);
  return r.recordset as { id: number; code: string; raisonSociale: string; sigle: string | null }[];
}

/** Titres détenus par un compte, avec leur disponible, leur quantité nantie et leur CMP. */
export async function positionsCompte(ex: Executant, l: Lecteur, idCompteTitre: number) {
  await situationCompteTitre(ex, l, idCompteTitre);
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT CAST(ti.id AS INT) AS idTitre, ti.code, ti.libelle, ti.type_titre AS typeTitre, ti.est_cote AS cote, p.quantite,
           p.quantite_disponible AS disponible, ISNULL(p.quantite_nantie, 0) AS nantie, p.cmp,
           (SELECT TOP 1 c.cours_cloture FROM referentiel.cours_titre c WHERE c.id_titre = ti.id AND c.valide = 1 ORDER BY c.id_seance DESC) AS cours
    FROM tenue.position p JOIN referentiel.titre ti ON ti.id = p.id_titre
    WHERE p.id_compte_titre = @ct AND p.quantite > 0
    ORDER BY ti.code`);
  return r.recordset.map((x) => ({
    ...x, quantite: Number(x.quantite), disponible: Number(x.disponible), nantie: Number(x.nantie), cmp: nombre(x.cmp), cours: nombre(x.cours),
  })) as { idTitre: number; code: string; libelle: string; typeTitre: string; cote: boolean; quantite: number; disponible: number; nantie: number; cmp: number | null; cours: number | null }[];
}

/** Titres que peut recevoir un compte : tout titre actif ; pour une intégration, les non cotés. */
export async function titres(ex: Executant, f: { recherche?: string; nonCotes?: boolean }) {
  const r = await requete(ex).input('motif', sql.NVarChar(200), contient(f.recherche)).input('nc', sql.Bit, f.nonCotes ? 1 : 0).query(`
    SELECT TOP 30 CAST(ti.id AS INT) AS id, ti.code, ti.libelle, ti.type_titre AS typeTitre, ti.est_cote AS cote, ti.valeur_nominale AS nominal
    FROM referentiel.titre ti
    WHERE ti.statut = N'ACTIF' AND (@nc = 0 OR ti.est_cote = 0)
      AND (@motif IS NULL OR ti.code LIKE @motif ESCAPE N'\\' OR ti.libelle LIKE @motif ESCAPE N'\\' OR ti.code_isin LIKE @motif ESCAPE N'\\')
    ORDER BY ti.code`);
  return r.recordset.map((x) => ({ ...x, nominal: nombre(x.nominal) })) as {
    id: number; code: string; libelle: string; typeTitre: string; cote: boolean; nominal: number | null;
  }[];
}
