import { TAILLE_PAGE } from '../administration/journal.js';
import { controlerInterdiction } from '../conformite/surveillance.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore, notifier } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { etapesAffichees } from '../tenue/circuit.js';
import { arrondiFcfa } from '../tenue/fiscalite.js';
import { comptesSaisissables, situationCompteTitre } from '../tenue/mouvementsEspeces.js';
import { fraisNegociation } from './frais.js';
import { couponParTitre, dateReglement, lireTitreNegociable, seanceOuverte, TYPES_NEGOCIABLES } from './negociation.js';
import { refusPosition } from './operations.js';
import { ajusterReservation, inscrireEvenement, reservationActuelle } from './reservations.js';

/**
 * Ordres de bourse (EXF-160 à EXF-164, RGM-050 à RGM-054, RGM-130) : le front ou le back office saisit l'ordre du client,
 * qui réserve aussitôt les espèces (achat : montant estimé, frais compris) ou les titres (vente) ; un valideur autre que
 * l'auteur le valide ; il est transmis au marché, puis exécuté en une ou plusieurs fois (voir executions.ts). L'ordre
 * non exécuté expire à la clôture de la séance selon sa validité. Chaque étape s'inscrit dans l'historique, en ajout seul.
 */

export const ONGLETS = ['A_VALIDER', 'A_TRANSMETTRE', 'AU_MARCHE', 'TERMINES'] as const;
export type Onglet = (typeof ONGLETS)[number];

const STATUTS_ONGLET: Record<Onglet, string[]> = {
  A_VALIDER: ['SAISI', 'REJETE'],
  A_TRANSMETTRE: ['VALIDE'],
  AU_MARCHE: ['TRANSMIS', 'PARTIEL'],
  TERMINES: ['EXECUTE', 'ANNULE', 'EXPIRE', 'CLOTURE'],
};

export const SENS = ['ACHAT', 'VENTE'] as const;
export const TYPES_ORDRE = ['MARCHE', 'COURS_LIMITE', 'TOUT_OU_RIEN', 'FILL_OR_KILL', 'MEILLEURE_LIMITE'] as const;
export const VALIDITES = ['JOUR', 'DETERMINEE', 'REVOCATION'] as const;
export const CANAUX = ['EMAIL', 'TELEPHONE', 'FORMULAIRE', 'GESTIONMANDAT'] as const;
export const MODES_TRANSMISSION = ['PLATEFORME', 'EMAIL', 'TELEPHONE', 'FICHIER'] as const;

/** Types d'ordre qui portent un cours limite ; il est obligatoire pour l'ordre à cours limité. */
const AVEC_LIMITE = ['COURS_LIMITE', 'TOUT_OU_RIEN', 'FILL_OR_KILL'];
/** Types exécutés en une fois ou pas du tout. */
const TOUT_OU_RIEN = ['TOUT_OU_RIEN', 'FILL_OR_KILL'];

const OBJET = 'ORDRE';
const PREFIXE = 'ORD';

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

const fcfa = (m: number) => `${Math.round(m).toLocaleString('fr-FR')} FCFA`;
const nombre = (v: unknown) => (v == null ? null : Number(v));

// ---------------------------------------------------------------------------------------------------------------
// Estimation

export interface DemandeEstimation {
  idCompteTitre: number;
  idTitre: number;
  sens: (typeof SENS)[number];
  typeOrdre: (typeof TYPES_ORDRE)[number];
  quantite: number;
  coursLimite: number | null;
}

/**
 * Montant estimé d'un ordre (RGM-050) : au cours limite, sinon au dernier cours validé ; coupon couru d'une obligation
 * jusqu'au règlement ; frais du barème du compte. À l'achat, net = brut + coupon + frais ; à la vente, brut + coupon − frais.
 */
async function calculer(ex: Executant, d: DemandeEstimation, date: string) {
  const titre = await lireTitreNegociable(ex, d.idTitre, date);
  const cours = d.coursLimite ?? titre.dernierCours;
  if (cours == null) {
    throw new ErreurMetier(409, 'COURS_REFERENCE_ABSENT',
      `${titre.code} n’a aucun cours validé : indiquez un cours limite pour estimer l’ordre.`);
  }
  const brut = arrondiFcfa(cours * d.quantite);
  const couponCouru = await couponParTitre(ex, titre, date);
  const interets = arrondiFcfa(couponCouru * d.quantite);
  const frais = await fraisNegociation(ex, { idCompteTitre: d.idCompteTitre, titre, base: brut, date });
  const net = d.sens === 'ACHAT' ? brut + interets + frais.total : brut + interets - frais.total;
  return {
    titre, cours, brut, couponCouru, interets, frais, net,
    dateReglement: await dateReglement(ex, date),
  };
}

/** Ce que le compte peut engager : provision espèces et titres disponibles, hors la réservation de l'ordre corrigé. */
async function disponibilites(ex: Executant, l: Lecteur, idCompteTitre: number, idTitre: number, idOrdre: number | null) {
  const compte = await situationCompteTitre(ex, l, idCompteTitre);
  const p = await requete(ex).input('ct', sql.BigInt, idCompteTitre).input('t', sql.BigInt, idTitre).query(`
    SELECT ISNULL(quantite_disponible, 0) AS disponible, ISNULL(quantite_nantie, 0) AS nantie
    FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @t`);
  const deja = idOrdre ? await reservationActuelle(ex, idOrdre) : { montant: 0, quantite: 0 };
  return {
    compte,
    provision: compte.provision + deja.montant,
    titresDisponibles: Number(p.recordset[0]?.disponible ?? 0) + deja.quantite,
    titresNantis: Number(p.recordset[0]?.nantie ?? 0),
  };
}

export async function estimer(ex: Executant, l: Lecteur, d: DemandeEstimation) {
  const seance = await seanceOuverte(ex);
  const e = await calculer(ex, { ...d, coursLimite: AVEC_LIMITE.includes(d.typeOrdre) ? d.coursLimite : null }, seance.dateSeance);
  const dispo = await disponibilites(ex, l, d.idCompteTitre, d.idTitre, null);
  return {
    titre: { id: e.titre.id, code: e.titre.code, libelle: e.titre.libelle, typeTitre: e.titre.typeTitre, marche: e.titre.marche },
    coursReference: e.titre.dernierCours, dateCours: e.titre.dateCours, cours: e.cours,
    brut: e.brut, couponCouru: e.couponCouru, interets: e.interets, frais: e.frais, net: e.net, dateReglement: e.dateReglement,
    provision: dispo.provision, titresDisponibles: dispo.titresDisponibles,
    suffisant: d.sens === 'ACHAT' ? e.net <= dispo.provision : d.quantite <= dispo.titresDisponibles,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Options, liste, fiche

export async function options(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT code_domaine AS domaine, code, libelle FROM referentiel.liste_valeur
    WHERE code_domaine IN (N'TYPE_ORDRE', N'VALIDITE_ORDRE', N'MODE_RECEPTION') AND actif = 1
    ORDER BY code_domaine, COALESCE(ordre, 2147483647), libelle;
    SELECT CAST(ti.id AS INT) AS id, ti.code, ti.libelle, ti.type_titre AS typeTitre, m.libelle AS marche,
           dc.cours_cloture AS dernierCours, dc.dateCours
    FROM referentiel.titre ti
    LEFT JOIN referentiel.marche m ON m.id = ti.id_marche
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    OUTER APPLY (SELECT TOP (1) co.cours_cloture, ${jour('s.date_seance', 'dateCours')}
                 FROM referentiel.cours_titre co JOIN tenue.seance s ON s.id = co.id_seance
                 WHERE co.id_titre = ti.id AND co.valide = 1 AND co.cours_cloture > 0
                 ORDER BY s.date_seance DESC) dc
    WHERE ti.est_cote = 1 AND ti.statut = N'ACTIF' AND ti.type_titre IN (${TYPES_NEGOCIABLES.map((t) => `N'${t}'`).join(', ')})
      AND ISNULL(ob.echue, 0) = 0
    ORDER BY ti.type_titre, ti.code;
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE';`);
  const [listes, titres, seance] = r.recordsets as unknown as Record<string, unknown>[][];
  const de = (d: string, admis: readonly string[]) => listes!
    .filter((v) => v.domaine === d && admis.includes(v.code as string))
    .map((v) => ({ code: v.code as string, libelle: v.libelle as string }));
  return {
    typesOrdre: de('TYPE_ORDRE', TYPES_ORDRE),
    validites: de('VALIDITE_ORDRE', VALIDITES),
    canaux: de('MODE_RECEPTION', CANAUX),
    modesTransmission: MODES_TRANSMISSION.map((code) => ({
      code, libelle: { PLATEFORME: 'Plateforme de négociation', EMAIL: 'Email', TELEPHONE: 'Téléphone', FICHIER: 'Fichier' }[code],
    })),
    avecLimite: AVEC_LIMITE,
    titres: titres!.map((t) => ({ ...t, dernierCours: nombre(t.dernierCours) })),
    seance: seance!.length ? (seance![0] as { id: number; dateSeance: string }) : null,
  };
}

export { comptesSaisissables };

const LISTE = `
  SELECT CAST(o.id AS INT) AS id, o.numero, o.reference, o.statut, o.sens, o.type_ordre AS typeOrdre, tyo.libelle AS typeOrdreLibelle,
         o.validite, ${jour('o.date_validite', 'dateValidite')}, o.quantite, o.quantite_executee AS quantiteExecutee,
         o.quantite_restante AS quantiteRestante, o.cours_limite AS coursLimite, o.cours_reference AS coursReference,
         o.montant_estime AS montantEstime, ${jour('o.date_reception', 'dateReception')},
         CONVERT(CHAR(5), o.heure_reception, 108) AS heureReception, o.canal_reception AS canal, can.libelle AS canalLibelle,
         o.mode_transmission AS modeTransmission, o.reference_marche AS referenceMarche, CONVERT(CHAR(19), o.transmis_le, 126) AS transmisLe,
         o.observation, o.cree_par AS saisiPar, CONVERT(CHAR(19), o.cree_le, 126) AS saisiLe,
         CAST(o.id_compte_titre AS INT) AS idCompteTitre, ct.numero AS compte, t.nom_ou_raison_sociale AS client,
         CAST(o.id_titre AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle, ti.type_titre AS typeTitre,
         CAST(CASE WHEN o.legacy_id_atlantis IS NULL THEN 0 ELSE 1 END AS BIT) AS repris,
         (SELECT COUNT(*) FROM marche.execution e JOIN tenue.operation op ON op.id = e.id_operation
          WHERE e.id_ordre = o.id AND op.statut IN (N'EN_ATTENTE', N'REJETEE')) AS executionsEnCours
  FROM marche.ordre o
  JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
  JOIN referentiel.titre ti ON ti.id = o.id_titre
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
  LEFT JOIN referentiel.liste_valeur tyo ON tyo.code_domaine = N'TYPE_ORDRE' AND tyo.code = o.type_ordre
  LEFT JOIN referentiel.liste_valeur can ON can.code_domaine = N'MODE_RECEPTION' AND can.code = o.canal_reception
  WHERE ${compteVisible('ct')}`;

export interface Ordre {
  id: number; numero: string; reference: string | null; statut: string; sens: 'ACHAT' | 'VENTE'; typeOrdre: string;
  validite: string | null; dateValidite: string | null; quantite: number; quantiteExecutee: number; quantiteRestante: number;
  coursLimite: number | null; coursReference: number | null; montantEstime: number | null; saisiPar: string;
  idCompteTitre: number; compte: string; client: string | null; idTitre: number; titre: string; titreLibelle: string;
  typeTitre: string; repris: boolean; executionsEnCours: number; referenceMarche: string | null; observation: string | null;
}

const versOrdre = (x: Record<string, unknown>) => ({
  ...x,
  quantite: Number(x.quantite), quantiteExecutee: Number(x.quantiteExecutee), quantiteRestante: Number(x.quantiteRestante),
  coursLimite: nombre(x.coursLimite), coursReference: nombre(x.coursReference), montantEstime: nombre(x.montantEstime),
  repris: Boolean(x.repris), executionsEnCours: Number(x.executionsEnCours),
}) as unknown as Ordre;

export async function lister(ex: Executant, l: Lecteur, f: { onglet: Onglet; recherche?: string; page: number; idCompte?: number }) {
  const r = await avecLecteur(requete(ex), l)
    .input('statuts', sql.NVarChar(200), STATUTS_ONGLET[f.onglet].join(','))
    .input('compte', sql.BigInt, f.idCompte ?? null)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
        AND o.statut IN (SELECT value FROM STRING_SPLIT(@statuts, ','))
        AND (@compte IS NULL OR o.id_compte_titre = @compte)
        AND (@motif IS NULL OR o.numero LIKE @motif ESCAPE N'\\' OR o.reference LIKE @motif ESCAPE N'\\'
             OR ct.numero LIKE @motif ESCAPE N'\\' OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
             OR ti.code LIKE @motif ESCAPE N'\\' OR ti.libelle LIKE @motif ESCAPE N'\\')
      ORDER BY o.cree_le DESC, o.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versOrdre));
}

export async function compteurs(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT o.statut, COUNT(*) AS n FROM marche.ordre o JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    WHERE ${compteVisible('ct')} GROUP BY o.statut`);
  const parStatut = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((o) => [o, STATUTS_ONGLET[o].reduce((s, st) => s + (parStatut[st] ?? 0), 0)])) as Record<Onglet, number>;
}

export async function lireOrdre(ex: Executant, l: Lecteur, id: number, verrou = false): Promise<Ordre> {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(
    `${LISTE.replace('FROM marche.ordre o', `FROM marche.ordre o${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)} AND o.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'ORDRE_INCONNU', 'Ordre introuvable.');
  return versOrdre(r.recordset[0]!);
}

const LIBELLES_EVENEMENT: Record<string, string> = {
  SAISIE: 'Saisie', CORRECTION: 'Correction', VALIDATION: 'Validation', REJET: 'Rejet', TRANSMISSION: 'Transmission au marché',
  EXECUTION: 'Exécution', EXECUTION_ANNULEE: 'Exécution annulée', TRANSACTION_VALIDEE: 'Transaction dénouée',
  ANNULATION: 'Annulation', REVOCATION: 'Révocation', EXPIRATION: 'Expiration',
  FORCAGE: 'Forçage', CLOTURE: 'Clôture',
};

/** Le détail d'un événement repris d'Atlantis est un texte libre, celui d'un événement de l'application un objet JSON. */
function lireDetail(detail: string | null): Record<string, unknown> | null {
  if (!detail) return null;
  try {
    const v: unknown = JSON.parse(detail);
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : { texte: String(v) };
  } catch {
    return { texte: detail };
  }
}

export async function fiche(ex: Executant, l: Lecteur, id: number, login: string) {
  const ordre = await lireOrdre(ex, l, id);
  const ev = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CAST(e.id AS INT) AS id, e.type_evenement AS type, e.statut_avant AS avant, e.statut_apres AS apres, e.detail,
           CONVERT(CHAR(19), e.survenu_le, 126) AS le, u.login, CONCAT(u.prenom, N' ', u.nom) AS nom
    FROM marche.ordre_evenement e LEFT JOIN securite.utilisateur u ON u.id = e.id_utilisateur
    WHERE e.id_ordre = @id ORDER BY e.survenu_le, e.id`);
  const ex2 = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CAST(e.id AS INT) AS id, ${jour('e.date_execution', 'dateExecution')}, CONVERT(CHAR(5), e.heure_execution, 108) AS heure,
           e.quantite, e.cours, e.reference_marche AS referenceMarche, e.contrepartie,
           CAST(op.id AS INT) AS idOperation, op.numero AS operation, op.statut, op.montant_brut AS brut,
           op.interets_courus AS interets, op.total_frais AS frais, op.montant_net AS net, ${jour('op.date_valeur', 'dateValeur')},
           li.reference AS lot, CAST(e.id_lot_import_ligne AS INT) AS idLigneImport
    FROM marche.execution e
    LEFT JOIN tenue.operation op ON op.id = e.id_operation
    LEFT JOIN echange.lot_import li ON li.id = op.id_lot_import
    WHERE e.id_ordre = @id ORDER BY e.date_execution, e.id`);
  const executions = [];
  for (const x of ex2.recordset) {
    executions.push({
      ...x, quantite: Number(x.quantite), cours: Number(x.cours), brut: nombre(x.brut), interets: nombre(x.interets),
      frais: nombre(x.frais), net: nombre(x.net),
      etapes: x.idOperation ? await etapesAffichees(ex, x.idOperation as number) : [],
    });
  }
  const evenements = ev.recordset.map((x) => ({
    ...x, libelle: LIBELLES_EVENEMENT[x.type as string] ?? x.type,
    detail: lireDetail(x.detail as string | null),
  }));
  return {
    ordre,
    evenements,
    executions,
    reservation: await reservationActuelle(ex, id),
    actions: {
      corriger: ['SAISI', 'REJETE'].includes(ordre.statut) && ordre.saisiPar === login,
      valider: ordre.statut === 'SAISI' && ordre.saisiPar !== login,
      transmettre: ordre.statut === 'VALIDE',
      executer: ['TRANSMIS', 'PARTIEL'].includes(ordre.statut),
      annuler: ['SAISI', 'REJETE', 'VALIDE', 'TRANSMIS', 'PARTIEL'].includes(ordre.statut) && ordre.executionsEnCours === 0,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Saisie, correction

export interface SaisieOrdre extends DemandeEstimation {
  validite: (typeof VALIDITES)[number];
  dateValidite: string | null;
  canalReception: (typeof CANAUX)[number];
  heureReception: string | null;
  reference: string | null;
  observation: string | null;
}

async function controler(ex: Executant, l: Lecteur, s: SaisieOrdre, dateSeance: string, idOrdre: number | null) {
  if (!Number.isInteger(s.quantite) || s.quantite <= 0) {
    throw new ErreurMetier(400, 'QUANTITE_INVALIDE', 'La quantité d’un ordre est un nombre entier de titres, supérieur à zéro.');
  }
  if (s.typeOrdre === 'COURS_LIMITE' && s.coursLimite == null) {
    throw new ErreurMetier(400, 'COURS_LIMITE_OBLIGATOIRE', 'Un ordre à cours limité porte son cours limite.');
  }
  if (s.coursLimite != null && s.coursLimite <= 0) throw new ErreurMetier(400, 'COURS_LIMITE_INVALIDE', 'Le cours limite doit être positif.');
  if (s.validite === 'DETERMINEE' && (!s.dateValidite || s.dateValidite < dateSeance)) {
    throw new ErreurMetier(400, 'DATE_VALIDITE_INVALIDE', `Un ordre à date déterminée vaut jusqu’à une date égale ou postérieure à la séance (${dateSeance}).`);
  }
  const coursLimite = AVEC_LIMITE.includes(s.typeOrdre) ? s.coursLimite : null;
  const dispo = await disponibilites(ex, l, s.idCompteTitre, s.idTitre, idOrdre);
  if (dispo.compte.statutCompte !== 'OPERATIONNEL' || dispo.compte.statutEspeces !== 'OPERATIONNEL') {
    throw new ErreurMetier(409, 'COMPTE_INDISPONIBLE', `Le compte ${dispo.compte.numero} n’est pas opérationnel : aucun ordre n’y est accepté (RGM-026).`);
  }
  await controlerInterdiction(ex, s.idCompteTitre, s.sens === 'ACHAT' ? 'ACH' : 'VTT', dateSeance);
  const e = await calculer(ex, { ...s, coursLimite }, dateSeance);
  if (s.sens === 'ACHAT' && e.net > dispo.provision) {
    throw refusAlerte('ALR-021', new ErreurMetier(422, 'PROVISION_INSUFFISANTE',
      `Provision insuffisante : l’achat est estimé à ${fcfa(e.net)} frais compris, pour ${fcfa(dispo.provision)} de disponible (RGM-050).`));
  }
  if (s.sens === 'VENTE' && s.quantite > dispo.titresDisponibles) {
    throw refusPosition(s.quantite, dispo.titresDisponibles, dispo.titresNantis, 'la vente', e.titre.code);
  }
  return { e, coursLimite, dateValidite: s.validite === 'DETERMINEE' ? s.dateValidite : null, compte: dispo.compte };
}

const tauxCourtage = (e: Awaited<ReturnType<typeof calculer>>) => e.frais.lignes.find((x) => x.nature === 'COURTAGE')?.taux ?? null;

async function annoncerValidation(tx: sql.Transaction, auteur: Auteur, o: { id: number; numero: string; idCompteTitre: number }, resume: string) {
  await clore(tx, OBJET, o.id);
  await notifier(tx, { droit: 'ORDRE.BOURSE.VALIDER' }, {
    objet: OBJET, id: o.id, nature: 'A_TRAITER', titre: `Ordre à valider : ${o.numero}`, message: resume,
  }, { sauf: auteur.id, compte: { table: 'tenue.compte_titre', id: o.idCompteTitre } }, auteur.login);
}

const resumeOrdre = (s: { sens: string; quantite: number }, titre: string, compte: string, net: number) =>
  `${s.sens === 'ACHAT' ? 'Achat' : 'Vente'} de ${s.quantite.toLocaleString('fr-FR')} ${titre} · compte ${compte} · ${fcfa(net)} estimés`;

export async function saisir(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieOrdre, idOrdreGroupe: number | null = null) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const { e, coursLimite, dateValidite, compte } = await controler(tx, l, s, seance.dateSeance, null);
  const numero = await prochainNumero(tx, PREFIXE, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('reference', sql.NVarChar(64), s.reference)
    .input('seance', sql.BigInt, seance.id)
    .input('ct', sql.BigInt, s.idCompteTitre)
    .input('titre', sql.BigInt, s.idTitre)
    .input('sens', sql.NVarChar(64), s.sens)
    .input('type', sql.NVarChar(64), s.typeOrdre)
    .input('validite', sql.NVarChar(64), s.validite)
    .input('dvalidite', sql.Date, dateValidite)
    .input('tor', sql.Bit, TOUT_OU_RIEN.includes(s.typeOrdre))
    .input('q', sql.Decimal(18, 6), s.quantite)
    .input('coursRef', sql.Decimal(18, 6), e.titre.dernierCours)
    .input('limite', sql.Decimal(18, 6), coursLimite)
    .input('d', sql.Date, seance.dateSeance)
    .input('heure', sql.NVarChar(8), s.heureReception)
    .input('canal', sql.NVarChar(64), s.canalReception)
    .input('taux', sql.Decimal(12, 6), tauxCourtage(e))
    .input('estime', sql.Decimal(18, 4), e.net)
    .input('obs', sql.NVarChar(4000), s.observation)
    .input('groupe', sql.BigInt, idOrdreGroupe)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.ordre (numero, reference, id_seance, id_compte_titre, id_titre, sens, type_ordre, validite, date_validite,
                                tout_ou_rien, quantite, cours_reference, cours_limite, date_reception, heure_reception,
                                canal_reception, statut, taux_courtage, montant_estime, id_ordre_groupe, observation, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, @reference, @seance, @ct, @titre, @sens, @type, @validite, @dvalidite, @tor, @q, @coursRef, @limite, @d,
              CAST(@heure AS TIME(0)), @canal, N'SAISI', @taux, @estime, @groupe, @obs, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  await inscrireEvenement(tx, id, {
    type: 'SAISIE', avant: null, apres: 'SAISI', idUtilisateur,
    detail: { quantite: s.quantite, coursLimite, montantEstime: e.net, frais: e.frais.total },
  });
  await ajusterReservation(tx, auteur, id);
  await annoncerValidation(tx, auteur, { id, numero, idCompteTitre: s.idCompteTitre }, resumeOrdre(s, e.titre.code, compte.numero, e.net));
  await auditer(tx, {
    idUtilisateur, action: 'ORDRE_SAISI', entite: 'marche.ordre', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero, compte: compte.numero, titre: e.titre.code, sens: s.sens, quantite: s.quantite, montantEstime: e.net },
  });
  return { id, numero, statut: 'SAISI' as const, montantEstime: e.net };
}

/** Correction par son auteur d'un ordre saisi ou rejeté : il repart à la validation, sa réservation est recalculée. */
export async function corriger(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, s: SaisieOrdre) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const o = await lireOrdre(tx, l, id, true);
  if (!['SAISI', 'REJETE'].includes(o.statut)) throw new ErreurMetier(409, 'ORDRE_NON_MODIFIABLE', 'Seul un ordre saisi ou rejeté se corrige.');
  if (o.saisiPar !== auteur.login) throw new ErreurMetier(403, 'ACTION_INTERDITE', 'Seul l’auteur de l’ordre le corrige.');
  if (s.idCompteTitre !== o.idCompteTitre || s.sens !== o.sens) {
    throw new ErreurMetier(400, 'ORDRE_NON_MODIFIABLE', 'Le compte et le sens d’un ordre ne changent pas : annulez-le et saisissez-en un autre.');
  }
  const { e, coursLimite, dateValidite, compte } = await controler(tx, l, s, seance.dateSeance, id);
  await requete(tx)
    .input('id', sql.BigInt, id)
    .input('reference', sql.NVarChar(64), s.reference)
    .input('titre', sql.BigInt, s.idTitre)
    .input('type', sql.NVarChar(64), s.typeOrdre)
    .input('validite', sql.NVarChar(64), s.validite)
    .input('dvalidite', sql.Date, dateValidite)
    .input('tor', sql.Bit, TOUT_OU_RIEN.includes(s.typeOrdre))
    .input('q', sql.Decimal(18, 6), s.quantite)
    .input('coursRef', sql.Decimal(18, 6), e.titre.dernierCours)
    .input('limite', sql.Decimal(18, 6), coursLimite)
    .input('heure', sql.NVarChar(8), s.heureReception)
    .input('canal', sql.NVarChar(64), s.canalReception)
    .input('taux', sql.Decimal(12, 6), tauxCourtage(e))
    .input('estime', sql.Decimal(18, 4), e.net)
    .input('obs', sql.NVarChar(4000), s.observation)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.ordre
      SET reference = @reference, id_titre = @titre, type_ordre = @type, validite = @validite, date_validite = @dvalidite,
          tout_ou_rien = @tor, quantite = @q, cours_reference = @coursRef, cours_limite = @limite,
          heure_reception = CAST(@heure AS TIME(0)), canal_reception = @canal, statut = N'SAISI', taux_courtage = @taux,
          montant_estime = @estime, observation = @obs, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  await inscrireEvenement(tx, id, {
    type: 'CORRECTION', avant: o.statut, apres: 'SAISI', idUtilisateur,
    detail: {
      avant: { titre: o.titre, quantite: o.quantite, coursLimite: o.coursLimite, montantEstime: o.montantEstime },
      apres: { titre: e.titre.code, quantite: s.quantite, coursLimite, montantEstime: e.net },
    },
  });
  await ajusterReservation(tx, auteur, id);
  await annoncerValidation(tx, auteur, { id, numero: o.numero, idCompteTitre: o.idCompteTitre }, resumeOrdre(s, e.titre.code, compte.numero, e.net));
  await auditer(tx, {
    idUtilisateur, action: 'ORDRE_CORRIGE', entite: 'marche.ordre', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero: o.numero, quantite: s.quantite, montantEstime: e.net },
  });
  return { id, numero: o.numero, statut: 'SAISI' as const, montantEstime: e.net };
}

// ---------------------------------------------------------------------------------------------------------------
// Validation, rejet, transmission, annulation

async function changerStatut(
  tx: sql.Transaction, auteur: Auteur, o: Ordre, statut: string, type: string, detail: Record<string, unknown> = {}, champs = '',
  params: (r: sql.Request) => sql.Request = (r) => r,
) {
  await params(requete(tx).input('id', sql.BigInt, o.id).input('statut', sql.NVarChar(32), statut)
    .input('auteur', sql.NVarChar(128), auteur.login)).query(`
      UPDATE marche.ordre SET statut = @statut${champs}, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await inscrireEvenement(tx, o.id, { type, avant: o.statut, apres: statut, detail, idUtilisateur: auteur.id });
}

/** Quatre yeux (RGM-001) : l'auteur ne valide pas son ordre. L'ordre validé est annoncé à ceux qui le transmettent. */
export async function valider(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  await seanceOuverte(tx);
  const o = await lireOrdre(tx, l, id, true);
  if (o.statut !== 'SAISI') throw new ErreurMetier(409, 'ORDRE_NON_MODIFIABLE', 'Seul un ordre saisi, en attente de validation, se valide.');
  if (o.saisiPar === auteur.login) {
    throw refusAlerte('ALR-011', new ErreurMetier(403, 'VALIDATION_INTERDITE', 'L’auteur ne valide pas son propre ordre (RGM-001).'));
  }
  await changerStatut(tx, auteur, o, 'VALIDE', 'VALIDATION');
  await clore(tx, OBJET, id);
  await notifier(tx, { droit: 'ORDRE.BOURSE.TRANSMETTRE' }, {
    objet: OBJET, id, nature: 'A_TRAITER', titre: `Ordre à transmettre : ${o.numero}`,
    message: `${o.sens === 'ACHAT' ? 'Achat' : 'Vente'} de ${o.quantite.toLocaleString('fr-FR')} ${o.titre} · compte ${o.compte}`,
  }, { sauf: auteur.id, compte: { table: 'tenue.compte_titre', id: o.idCompteTitre } }, auteur.login);
  await auditer(tx, {
    idUtilisateur, action: 'ORDRE_VALIDE', entite: 'marche.ordre', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: o.numero },
  });
  return { id, numero: o.numero, statut: 'VALIDE' as const };
}

/** Rejet motivé : l'ordre revient à son auteur, qui le corrige ou l'annule ; la réservation tient jusque-là. */
export async function rejeter(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const o = await lireOrdre(tx, l, id, true);
  if (o.statut !== 'SAISI') throw new ErreurMetier(409, 'ORDRE_NON_MODIFIABLE', 'Seul un ordre en attente de validation se rejette.');
  if (o.saisiPar === auteur.login) {
    throw refusAlerte('ALR-011', new ErreurMetier(403, 'VALIDATION_INTERDITE', 'L’auteur ne se prononce pas sur son propre ordre (RGM-001).'));
  }
  await changerStatut(tx, auteur, o, 'REJETE', 'REJET', { motif });
  await clore(tx, OBJET, id);
  await notifier(tx, { login: o.saisiPar }, {
    objet: OBJET, id, nature: 'INFORMATION', titre: `Rejeté : ordre ${o.numero}`, message: `Motif : ${motif}. À corriger ou annuler.`,
  }, { sauf: auteur.id }, auteur.login);
  await auditer(tx, {
    idUtilisateur, action: 'ORDRE_REJETE', entite: 'marche.ordre', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: o.numero, motif },
  });
  return { id, numero: o.numero, statut: 'REJETE' as const };
}

export interface Transmission {
  modeTransmission: (typeof MODES_TRANSMISSION)[number];
  referenceMarche: string | null;
}

/** Transmission au marché d'un ordre validé (EXF-162). */
export async function transmettre(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, t: Transmission) {
  const idUtilisateur = exigerUtilisateur(auteur);
  await seanceOuverte(tx);
  const o = await lireOrdre(tx, l, id, true);
  if (o.statut !== 'VALIDE') throw new ErreurMetier(409, 'ORDRE_NON_MODIFIABLE', 'Seul un ordre validé se transmet au marché.');
  await changerStatut(tx, auteur, o, 'TRANSMIS', 'TRANSMISSION', { ...t },
    ', mode_transmission = @mode, reference_marche = @ref, transmis_par = @u, transmis_le = SYSUTCDATETIME(), statut_marche = N\'TRANSMIS\'',
    (r) => r.input('mode', sql.NVarChar(32), t.modeTransmission).input('ref', sql.NVarChar(64), t.referenceMarche).input('u', sql.BigInt, idUtilisateur));
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'ORDRE_TRANSMIS', entite: 'marche.ordre', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: o.numero, ...t },
  });
  return { id, numero: o.numero, statut: 'TRANSMIS' as const };
}

/**
 * Annulation motivée (RGM-052) : avant transmission, l'ordre est annulé ; au marché, il est révoqué pour sa quantité
 * restante, les exécutions déjà reçues restant acquises. Une exécution en cours de dénouement se traite d'abord.
 */
export async function annuler(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const o = await lireOrdre(tx, l, id, true);
  const avantMarche = ['SAISI', 'REJETE', 'VALIDE'].includes(o.statut);
  if (!avantMarche && !['TRANSMIS', 'PARTIEL'].includes(o.statut)) {
    throw new ErreurMetier(409, 'ORDRE_NON_MODIFIABLE', 'Cet ordre est terminé : il ne s’annule plus.');
  }
  if (o.executionsEnCours > 0) {
    throw new ErreurMetier(409, 'EXECUTION_EN_COURS', 'Une exécution de cet ordre attend son dénouement : validez-la ou annulez-la d’abord.');
  }
  const type = avantMarche ? 'ANNULATION' : 'REVOCATION';
  await changerStatut(tx, auteur, o, 'ANNULE', type, { motif, quantiteRestante: o.quantiteRestante });
  await ajusterReservation(tx, auteur, id);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: avantMarche ? 'ORDRE_ANNULE' : 'ORDRE_REVOQUE', entite: 'marche.ordre', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: o.numero, motif, quantiteExecutee: o.quantiteExecutee },
  });
  return { id, numero: o.numero, statut: 'ANNULE' as const };
}
