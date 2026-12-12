import { TAILLE_PAGE } from '../administration/journal.js';
import { compteDeLaBanque, listerBanques } from '../compta/banques.js';
import { genererPieceOperation } from '../compta/ecritures.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { appliquerPrixRevient, recalculerPosition, recalculerSoldeEspeces } from './caches.js';
import {
  annoncerEtape, annoncerIssue, controlerValideur, etapesAffichees, lireEtapes, poserEtapes, rolesDuCircuit,
} from './circuit.js';
import { arrondiFcfa } from './fiscalite.js';

/**
 * Paiement d'une échéance obligataire aux porteurs (EXF-180 à EXF-183, RGM-060 à RGM-063) : coupon seul, ou coupon et
 * capital amorti. Le back office choisit l'échéance dans le tableau d'amortissement validé du titre ; les porteurs à
 * la date d'échéance (mouvements en date de valeur) sont répartis au prorata, chaque quantité amortie se corrige ligne
 * à ligne. L'événement suit le circuit par son opération (EVT_ECHEANCE, sans compte). À la dernière validation, en une
 * transaction : contrôle d'égalité avec l'en-tête (RGM-061), puis pour chaque porteur une opération validée — REC s'il
 * y a du capital, PIN sinon — avec ses mouvements titres et espèces et sa pièce comptable, sans IRCM ; l'échéance
 * est marquée remboursée.
 */

export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const TYPE_EVENEMENT = 'REMBOURSEMENT_ECHEANCE';
const TYPE_ENVELOPPE = 'EVT_ECHEANCE';
const PREFIXE_NUMERO = 'ECH';
const PREFIXE_OPERATION = 'MVT';
const OBJET = 'ECHEANCE';
/** Échéances proposées jusqu'à un mois après la séance : l'émetteur paie parfois avant la date. */
const JOURS_ANTICIPATION = 31;

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

const fcfa = (m: number) => `${m.toLocaleString('fr-FR')} FCFA`;

async function seanceOuverte(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const s = r.recordset[0] as { id: number; dateSeance: string } | undefined;
  if (!s) {
    throw refusAlerte('ALR-007', new ErreurMetier(409, 'SEANCE_FERMEE',
      'Aucune séance n’est ouverte : aucune échéance ne peut être préparée ni validée (RGM-015).'));
  }
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Échéances à payer

interface Echeance {
  id: number; numero: number; dateEcheance: string; idTitre: number; titre: string; titreLibelle: string; typeTitre: string;
  nombreTitres: number; titresAmortis: number; valeurNominale: number; interets: number; capitalRembourse: number; rembourse: boolean;
}

const ECHEANCE = `
  SELECT CAST(ec.id AS INT) AS id, ec.numero, ${jour('ec.date_echeance', 'dateEcheance')}, CAST(ti.id AS INT) AS idTitre,
         ti.code AS titre, ti.libelle AS titreLibelle, ti.type_titre AS typeTitre,
         ISNULL(ec.nombre_titres, 0) AS nombreTitres, ISNULL(ec.titres_amortis, 0) AS titresAmortis,
         ISNULL(ec.valeur_nominale, 0) AS valeurNominale, ISNULL(ec.interets, 0) AS interets,
         ISNULL(ec.capital_rembourse, 0) AS capitalRembourse, ec.rembourse
  FROM referentiel.titre_echeancier ec
  JOIN referentiel.titre_tableau_amortissement ta ON ta.id = ec.id_tableau_amortissement AND ta.statut = N'VALIDE'
  JOIN referentiel.titre ti ON ti.id = ta.id_titre`;

const versEcheance = (x: Record<string, unknown>): Echeance => ({
  ...(x as unknown as Echeance),
  nombreTitres: Number(x.nombreTitres), titresAmortis: Number(x.titresAmortis), valeurNominale: Number(x.valeurNominale),
  interets: Number(x.interets), capitalRembourse: Number(x.capitalRembourse), rembourse: Boolean(x.rembourse),
});

async function lireEcheance(ex: Executant, id: number, verrou = false) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(
    `${ECHEANCE.replace('FROM referentiel.titre_echeancier ec', `FROM referentiel.titre_echeancier ec${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)} WHERE ec.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'ECHEANCE_INCONNUE', 'Échéance introuvable dans un tableau d’amortissement validé.');
  return versEcheance(r.recordset[0]!);
}

/** Coupon par titre détenu, et capital par titre amorti (ou par titre détenu quand le nominal s'amortit sans retirer de titres). */
const couponUnitaire = (e: Echeance) => (e.nombreTitres > 0 ? e.interets / e.nombreTitres : 0);

/**
 * Échéances non remboursées des tableaux validés, jusqu'à un mois après la séance, dont le titre a des porteurs et qui
 * n'ont pas d'événement en cours. Une échéance antérieure au dernier événement repris d'Atlantis est signalée : elle
 * a pu être payée hors de l'application (Q-56).
 */
export async function echeancesAPayer(ex: Executant) {
  const seance = await seanceOuverte(ex);
  const r = await requete(ex).input('d', sql.Date, seance.dateSeance).input('j', sql.Int, JOURS_ANTICIPATION).query(`
    DECLARE @reprise DATE = (SELECT MAX(date_operation) FROM tenue.evenement_valeur WHERE legacy_id_atlantis IS NOT NULL);
    SELECT ec.*, h.porteurs, h.quantite FROM (${ECHEANCE}) ec
    CROSS APPLY (SELECT COUNT(*) AS porteurs, SUM(p.quantite) AS quantite FROM tenue.position p
                 WHERE p.id_titre = ec.idTitre AND p.quantite > 0) h
    WHERE ec.rembourse = 0 AND ec.dateEcheance <= DATEADD(DAY, @j, @d) AND h.porteurs > 0
      AND NOT EXISTS (SELECT 1 FROM tenue.evenement_valeur e WHERE e.id_echeance = ec.id AND e.statut <> N'ANNULE')
    ORDER BY ec.dateEcheance, ec.titre;
    SELECT CONVERT(CHAR(10), @reprise, 23) AS reprise;`);
  const [lignes, reprise] = r.recordsets as unknown as Record<string, unknown>[][];
  const dateReprise = (reprise![0]?.reprise as string | null) ?? null;
  return {
    seance: seance.dateSeance,
    echeances: lignes!.map((x) => {
      const e = versEcheance(x);
      return {
        ...e,
        porteurs: Number(x.porteurs),
        quantite: Number(x.quantite),
        couponUnitaire: couponUnitaire(e),
        anterieureReprise: dateReprise != null && e.dateEcheance < dateReprise,
        aVenir: e.dateEcheance > seance.dateSeance,
      };
    }),
    banques: (await listerBanques(ex, seance.dateSeance)).filter((b) => b.actif).map((b) => ({
      id: b.id, libelle: b.libelle, sigle: b.sigle, compteGeneral: b.compteGeneral,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Répartition entre les porteurs (RGM-060)

interface Porteur { idCompteTitre: number; quantite: number }

/** Porteurs du titre à la date d'échéance : somme des mouvements en date de valeur jusqu'à ce jour. */
async function porteurs(ex: Executant, idTitre: number, date: string): Promise<Porteur[]> {
  const r = await requete(ex).input('titre', sql.BigInt, idTitre).input('d', sql.Date, date).query(`
    SELECT CAST(mt.id_compte_titre AS INT) AS idCompteTitre,
           SUM(CASE mt.sens WHEN N'CREDIT' THEN mt.quantite ELSE -mt.quantite END) AS quantite
    FROM tenue.mouvement_titre mt
    WHERE mt.id_titre = @titre AND mt.date_valeur <= @d
    GROUP BY mt.id_compte_titre
    HAVING SUM(CASE mt.sens WHEN N'CREDIT' THEN mt.quantite ELSE -mt.quantite END) > 0
    ORDER BY mt.id_compte_titre`);
  return r.recordset.map((x) => ({ idCompteTitre: x.idCompteTitre as number, quantite: Number(x.quantite) }));
}

const quantiteAAmortir = (e: Echeance, q: number) =>
  e.titresAmortis <= 0 ? 0 : e.titresAmortis >= e.nombreTitres ? q : Math.floor((q * e.titresAmortis) / e.nombreTitres);

/** Montants d'un porteur pour une quantité amortie : capital et coupon, versés sans retenue (l'IRCM ne frappe que les dividendes). */
function montantsPorteur(e: Echeance, p: Porteur, amortie: number) {
  const capital = e.titresAmortis > 0
    ? arrondiFcfa(amortie * e.valeurNominale)
    : e.nombreTitres > 0 ? arrondiFcfa((p.quantite * e.capitalRembourse) / e.nombreTitres) : 0;
  const interet = arrondiFcfa(p.quantite * couponUnitaire(e));
  return {
    capital, interet,
    capitalAttendu: arrondiFcfa(quantiteAAmortir(e, p.quantite) * e.valeurNominale),
    net: capital + interet,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Listes et fiche

const STATUT = `COALESCE(o.statut, CASE e.statut WHEN N'VALIDE' THEN N'VALIDEE' WHEN N'ANNULE' THEN N'ANNULEE' ELSE N'EN_ATTENTE' END)`;

const LISTE = `
  SELECT CAST(e.id AS INT) AS id, e.numero, x.statut, CAST(e.id_titre AS INT) AS idTitre, ti.code AS titre,
         ti.libelle AS titreLibelle, CAST(ec.id AS INT) AS idEcheance, ec.numero AS numeroEcheance,
         ${jour('ec.date_echeance', 'dateEcheance')}, ${jour('e.date_operation', 'dateOperation')}, ${jour('e.date_valeur', 'dateValeur')},
         e.libelle, e.coupon_unitaire AS couponUnitaire, e.valeur_nominale AS valeurNominale, e.quantite_base AS quantiteBase,
         e.capital_attendu AS capitalAttendu, e.capital_recu AS capitalRecu, e.interet_attendu AS interetAttendu,
         e.interet_recu AS interetRecu, e.motif_annulation AS motifAnnulation,
         CAST(e.id_societe AS INT) AS idBanque, COALESCE(so.sigle, so.raison_sociale) AS banque,
         (SELECT COUNT(*) FROM tenue.evenement_valeur_detail d WHERE d.id_evenement_valeur = e.id AND d.statut <> N'ANNULE') AS porteurs,
         COALESCE(o.cree_par, e.cree_par) AS saisiPar, CAST(e.id_operation AS INT) AS idOperation,
         CAST(CASE WHEN e.legacy_id_atlantis IS NULL THEN 0 ELSE 1 END AS BIT) AS repris,
         (SELECT TOP 1 v.role_validateur FROM tenue.etape_validation v
          WHERE v.id_operation = e.id_operation AND v.statut = N'EN_ATTENTE' ORDER BY v.niveau) AS roleAttendu
  FROM tenue.evenement_valeur e
  JOIN referentiel.titre ti ON ti.id = e.id_titre
  LEFT JOIN referentiel.titre_echeancier ec ON ec.id = e.id_echeance
  LEFT JOIN tenue.operation o ON o.id = e.id_operation
  LEFT JOIN referentiel.societe so ON so.id = e.id_societe
  CROSS APPLY (SELECT ${STATUT} AS statut) x
  WHERE e.type_evenement = N'${TYPE_EVENEMENT}'`;

const nombre = (v: unknown) => (v == null ? null : Number(v));
const versEvenement = (x: Record<string, unknown>) => ({
  ...x,
  couponUnitaire: nombre(x.couponUnitaire), valeurNominale: nombre(x.valeurNominale), quantiteBase: nombre(x.quantiteBase),
  capitalAttendu: nombre(x.capitalAttendu), capitalRecu: nombre(x.capitalRecu),
  interetAttendu: nombre(x.interetAttendu), interetRecu: nombre(x.interetRecu),
  repris: Boolean(x.repris),
});

export async function lister(ex: Executant, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await requete(ex)
    .input('onglet', sql.NVarChar(32), f.onglet)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
        AND x.statut = @onglet
        AND (@motif IS NULL OR e.numero LIKE @motif ESCAPE N'\\' OR ti.code LIKE @motif ESCAPE N'\\'
             OR ti.libelle LIKE @motif ESCAPE N'\\' OR e.libelle LIKE @motif ESCAPE N'\\')
      ORDER BY e.date_operation DESC, e.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versEvenement));
}

export async function compteurs(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT x.statut, COUNT(*) AS n FROM tenue.evenement_valeur e
    LEFT JOIN tenue.operation o ON o.id = e.id_operation
    CROSS APPLY (SELECT ${STATUT} AS statut) x
    WHERE e.type_evenement = N'${TYPE_EVENEMENT}'
    GROUP BY x.statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((o) => [o, n[o] ?? 0])) as Record<Onglet, number>;
}

interface Evenement {
  id: number; numero: string; statut: Onglet; idTitre: number; idEcheance: number | null; idOperation: number | null;
  saisiPar: string; capitalRecu: number | null; interetRecu: number | null; dateValeur: string | null; libelle: string | null;
  idBanque: number | null; repris: boolean;
}

async function lireEvenement(ex: Executant, id: number, verrou = false): Promise<Evenement> {
  const r = await requete(ex).input('id', sql.BigInt, id).query(
    `${LISTE.replace('FROM tenue.evenement_valeur e', `FROM tenue.evenement_valeur e${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)} AND e.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'EVENEMENT_INCONNU', 'Paiement d’échéance introuvable.');
  return versEvenement(r.recordset[0]!) as unknown as Evenement;
}

/** Lignes des porteurs. Un compte que le lecteur ne voit pas garde ses montants, sans numéro ni client. */
async function lireLignes(ex: Executant, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(d.id AS INT) AS id, CAST(d.id_compte_titre AS INT) AS idCompteTitre,
           CASE WHEN ${compteVisible('ct')} THEN ct.numero END AS compte,
           CASE WHEN ${compteVisible('ct')} THEN t.nom_ou_raison_sociale END AS client,
           CAST(CASE WHEN ${compteVisible('ct')} THEN 1 ELSE 0 END AS BIT) AS visible,
           d.quantite_avant AS quantiteAvant, d.quantite_a_amortir AS quantiteAAmortir, d.quantite_amortie AS quantiteAmortie,
           d.quantite_apres AS quantiteApres, d.valeur_nominale AS valeurNominale, d.capital_attendu AS capitalAttendu,
           d.capital, d.interet, d.montant_net AS net,
           d.cmp_avant AS cmpAvant, d.cmp_apres AS cmpApres, d.statut, o.numero AS operation
    FROM tenue.evenement_valeur_detail d
    JOIN tenue.compte_titre ct ON ct.id = d.id_compte_titre
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    LEFT JOIN tenue.operation o ON o.id = d.id_operation
    WHERE d.id_evenement_valeur = @id AND d.statut <> N'ANNULE'
    ORDER BY ct.numero`);
  return r.recordset.map((x) => ({
    ...x,
    visible: Boolean(x.visible),
    quantiteAvant: Number(x.quantiteAvant), quantiteAAmortir: nombre(x.quantiteAAmortir), quantiteAmortie: nombre(x.quantiteAmortie),
    quantiteApres: nombre(x.quantiteApres), valeurNominale: nombre(x.valeurNominale), capitalAttendu: nombre(x.capitalAttendu),
    capital: Number(x.capital ?? 0), interet: Number(x.interet ?? 0), net: Number(x.net ?? 0), cmpAvant: nombre(x.cmpAvant), cmpApres: nombre(x.cmpApres),
  })) as {
    id: number; idCompteTitre: number; compte: string | null; client: string | null; visible: boolean; quantiteAvant: number;
    quantiteAAmortir: number | null; quantiteAmortie: number | null; quantiteApres: number | null; valeurNominale: number | null;
    capitalAttendu: number | null; capital: number; interet: number; net: number;
    cmpAvant: number | null; cmpApres: number | null; statut: string; operation: string | null;
  }[];
}

async function ecarts(ex: Executant, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT ecart_capital AS capital, ecart_interet AS interet FROM tenue.v_evenement_valeur_egalite WHERE id_evenement_valeur = @id`);
  const x = r.recordset[0];
  return { capital: Number(x?.capital ?? 0), interet: Number(x?.interet ?? 0) };
}

export async function fiche(ex: Executant, l: Lecteur, id: number) {
  const e = await lireEvenement(ex, id);
  const lignes = await lireLignes(ex, l, id);
  let possible: { niveau: number; role: string } | null = null;
  let refus: string | null = null;
  if (e.statut === 'EN_ATTENTE' && e.idOperation == null) {
    refus = 'Événement repris d’Atlantis en attente : annulez-le, puis préparez le paiement dans l’application.';
  } else if (e.statut === 'EN_ATTENTE') {
    try {
      possible = await controlerValideur(ex, l.idUtilisateur, e.saisiPar, await lireEtapes(ex, e.idOperation!), 'préparation');
    } catch (err) {
      if (!(err instanceof ErreurMetier)) throw err;
      refus = err.message;
    }
  }
  const totaux = lignes.reduce((s, x) => ({
    quantiteAvant: s.quantiteAvant + x.quantiteAvant, quantiteAmortie: s.quantiteAmortie + (x.quantiteAmortie ?? 0),
    capital: s.capital + x.capital, interet: s.interet + x.interet, net: s.net + x.net,
  }), { quantiteAvant: 0, quantiteAmortie: 0, capital: 0, interet: 0, net: 0 });
  return {
    evenement: e,
    lignes,
    totaux,
    ecarts: await ecarts(ex, id),
    etapes: e.idOperation ? await etapesAffichees(ex, e.idOperation) : [],
    validation: { possible, refus },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Préparation, correction, validation, rejet, annulation

export interface Saisie {
  idEcheance: number;
  dateValeur: string;
  libelle: string | null;
  /** Montants reçus de l'émetteur ; à défaut, ceux de la répartition. */
  capitalRecu: number | null;
  interetRecu: number | null;
  idBanque: number | null;
}

async function controlerBanque(ex: Executant, idBanque: number | null, date: string) {
  if (idBanque == null) return;
  const banque = (await listerBanques(ex, date)).find((b) => b.id === idBanque && b.actif);
  if (!banque) throw new ErreurMetier(400, 'BANQUE_INCONNUE', 'Banque inconnue ou désactivée dans la liste des sociétés.');
  if (banque.idCompteGeneral == null) {
    throw new ErreurMetier(409, 'BANQUE_SANS_COMPTE_GENERAL',
      `La comptabilité n’a pas encore relié ${banque.sigle ?? banque.libelle} à un compte de trésorerie (Paramètres SDB, onglet Banques).`);
  }
}

/** Écrit les montants de chaque ligne pour sa quantité amortie, puis les totaux attendus de l'en-tête. */
async function repartir(tx: sql.Transaction, auteur: Auteur, idEvenement: number, e: Echeance, amorties: Map<number, number>) {
  const lignes = await requete(tx).input('id', sql.BigInt, idEvenement).query(`
    SELECT CAST(d.id AS INT) AS id, CAST(d.id_compte_titre AS INT) AS idCompteTitre, d.quantite_avant AS quantite,
           d.quantite_amortie AS amortie
    FROM tenue.evenement_valeur_detail d
    WHERE d.id_evenement_valeur = @id AND d.statut <> N'ANNULE'`);
  let capitalAttendu = 0;
  let interetAttendu = 0;
  for (const x of lignes.recordset) {
    const p: Porteur = { idCompteTitre: x.idCompteTitre as number, quantite: Number(x.quantite) };
    const amortie = amorties.get(x.id as number) ?? Number(x.amortie ?? 0);
    if (amortie < 0 || amortie > p.quantite || !Number.isInteger(amortie)) {
      throw new ErreurMetier(400, 'QUANTITE_AMORTIE_INVALIDE',
        `La quantité amortie doit être un nombre entier de titres, entre 0 et la quantité détenue (${p.quantite.toLocaleString('fr-FR')}).`);
    }
    if (e.titresAmortis <= 0 && amortie > 0) {
      throw new ErreurMetier(400, 'QUANTITE_AMORTIE_INVALIDE', 'Cette échéance n’amortit aucun titre : la quantité amortie reste à zéro.');
    }
    const m = montantsPorteur(e, p, amortie);
    capitalAttendu += m.capital;
    interetAttendu += m.interet;
    await requete(tx)
      .input('id', sql.BigInt, x.id)
      .input('aAmortir', sql.Decimal(18, 6), quantiteAAmortir(e, p.quantite))
      .input('amortie', sql.Decimal(18, 6), amortie)
      .input('apres', sql.Decimal(18, 6), p.quantite - amortie)
      .input('vn', sql.Decimal(18, 6), e.valeurNominale)
      .input('capitalAttendu', sql.Decimal(18, 4), m.capitalAttendu)
      .input('capital', sql.Decimal(18, 4), m.capital)
      .input('interet', sql.Decimal(18, 4), m.interet)
      .input('net', sql.Decimal(18, 4), m.net)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.evenement_valeur_detail
        SET quantite_a_amortir = @aAmortir, quantite_amortie = @amortie, quantite_apres = @apres, valeur_nominale = @vn,
            capital_attendu = @capitalAttendu, capital = @capital, interet = @interet, montant_brut = @net,
            total_frais = 0, montant_net = @net, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id = @id`);
  }
  return { capitalAttendu, interetAttendu };
}

export async function preparer(tx: sql.Transaction, auteur: Auteur, s: Saisie) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const e = await lireEcheance(tx, s.idEcheance, true);
  if (e.rembourse) throw new ErreurMetier(409, 'ECHEANCE_REMBOURSEE', `L’échéance ${e.numero} de ${e.titre} est déjà payée.`);
  const enCours = await requete(tx).input('ec', sql.BigInt, e.id).query(`
    SELECT numero FROM tenue.evenement_valeur WHERE id_echeance = @ec AND statut <> N'ANNULE'`);
  if (enCours.recordset.length) {
    throw new ErreurMetier(409, 'EVENEMENT_EN_COURS', `Le paiement ${enCours.recordset[0]!.numero as string} de cette échéance existe déjà.`);
  }
  if (e.interets <= 0 && e.capitalRembourse <= 0) {
    throw new ErreurMetier(409, 'ECHEANCE_SANS_MONTANT', 'Cette échéance ne porte ni intérêts ni capital à payer.');
  }
  await controlerBanque(tx, s.idBanque, seance.dateSeance);
  const liste = await porteurs(tx, e.idTitre, e.dateEcheance);
  if (!liste.length) throw new ErreurMetier(409, 'AUCUN_PORTEUR', `Aucun compte ne détenait ${e.titre} au ${e.dateEcheance}.`);

  const numero = await prochainNumero(tx, PREFIXE_NUMERO, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const libelle = s.libelle ?? `Échéance du ${e.dateEcheance} \\ ${e.titre}`;
  const quantiteBase = liste.reduce((t, p) => t + p.quantite, 0);
  const op = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(64), TYPE_ENVELOPPE)
    .input('seance', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance)
    .input('dv', sql.Date, s.dateValeur)
    .input('libelle', sql.NVarChar(255), libelle.slice(0, 255))
    .input('titre', sql.BigInt, e.idTitre)
    .input('q', sql.Decimal(18, 6), quantiteBase)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle,
                                   reference, id_titre, quantite, canal, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @d, @dv, N'EN_ATTENTE', @libelle, @numero, @titre, @q, N'GUICHET', @auteur
      FROM referentiel.type_operation t WHERE t.code = @type;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idOperation = Number(op.recordset[0]!.id);

  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(32), TYPE_EVENEMENT)
    .input('titre', sql.BigInt, e.idTitre)
    .input('ec', sql.BigInt, e.id)
    .input('seance', sql.BigInt, seance.id)
    .input('libelle', sql.NVarChar(255), libelle.slice(0, 255))
    .input('d', sql.Date, seance.dateSeance)
    .input('de', sql.Date, e.dateEcheance)
    .input('dv', sql.Date, s.dateValeur)
    .input('vn', sql.Decimal(18, 6), e.valeurNominale)
    .input('coupon', sql.Decimal(18, 6), couponUnitaire(e))
    .input('base', sql.Decimal(18, 6), quantiteBase)
    .input('op', sql.BigInt, idOperation)
    .input('banque', sql.BigInt, s.idBanque)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.evenement_valeur (numero, type_evenement, id_titre, id_echeance, id_seance, libelle, date_operation,
                                          date_detachement, date_paiement, date_valeur, valeur_nominale, coupon_unitaire,
                                          quantite_base, statut, id_operation, id_societe, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, @type, @titre, @ec, @seance, @libelle, @d, @de, @de, @dv, @vn, @coupon, @base, N'EN_ATTENTE', @op, @banque, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);

  for (const p of liste) {
    await requete(tx).input('ev', sql.BigInt, id).input('ct', sql.BigInt, p.idCompteTitre)
      .input('q', sql.Decimal(18, 6), p.quantite).input('amortie', sql.Decimal(18, 6), quantiteAAmortir(e, p.quantite))
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.evenement_valeur_detail (id_evenement_valeur, id_compte_titre, quantite_avant, quantite_amortie, statut, cree_par)
        VALUES (@ev, @ct, @q, @amortie, N'EN_ATTENTE', @auteur)`);
  }
  const attendus = await repartir(tx, auteur, id, e, new Map());
  const capitalRecu = s.capitalRecu ?? attendus.capitalAttendu;
  const interetRecu = s.interetRecu ?? attendus.interetAttendu;
  await ecrireEnTete(tx, auteur, id, idOperation, attendus, capitalRecu, interetRecu);

  const roles = await rolesDuCircuit(tx, TYPE_ENVELOPPE, capitalRecu + interetRecu, seance.dateSeance);
  await poserEtapes(tx, auteur, idOperation, roles);
  await annoncerEtape(tx, auteur, OBJET, id, idOperation, `paiement ${numero} (${e.titre}, échéance du ${e.dateEcheance})`);
  await auditer(tx, {
    idUtilisateur, action: 'ECHEANCE_PREPAREE', entite: 'tenue.evenement_valeur', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion,
    detail: { numero, titre: e.titre, echeance: e.dateEcheance, porteurs: liste.length, capitalRecu, interetRecu },
  });
  return { id, numero, statut: 'EN_ATTENTE' as const, porteurs: liste.length, niveaux: roles.length };
}

async function ecrireEnTete(
  tx: sql.Transaction, auteur: Auteur, id: number, idOperation: number,
  attendus: { capitalAttendu: number; interetAttendu: number }, capitalRecu: number, interetRecu: number,
) {
  await requete(tx)
    .input('id', sql.BigInt, id)
    .input('op', sql.BigInt, idOperation)
    .input('ca', sql.Decimal(18, 4), attendus.capitalAttendu)
    .input('ia', sql.Decimal(18, 4), attendus.interetAttendu)
    .input('cr', sql.Decimal(18, 4), capitalRecu)
    .input('ir', sql.Decimal(18, 4), interetRecu)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.evenement_valeur
      SET capital_attendu = @ca, interet_attendu = @ia, capital_recu = @cr, interet_recu = @ir,
          modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id;
      UPDATE tenue.operation SET montant_brut = @cr + @ir, montant_net = @cr + @ir WHERE id = @op;`);
}

export interface Correction {
  dateValeur: string;
  libelle: string | null;
  capitalRecu: number;
  interetRecu: number;
  idBanque: number | null;
  lignes: { id: number; quantiteAmortie: number }[];
}

function exigerAuteur(e: Evenement, auteur: Auteur) {
  if (e.saisiPar !== auteur.login) throw new ErreurMetier(403, 'ACTION_INTERDITE', 'Seul l’auteur de la préparation la corrige ou l’annule.');
}

/**
 * Correction par son auteur d'un paiement rejeté, ou en attente sans validation : quantités amorties ligne à ligne,
 * montants reçus, date de valeur, banque. La répartition est recalculée et le circuit repart du premier niveau.
 */
export async function corriger(tx: sql.Transaction, auteur: Auteur, id: number, c: Correction) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const ev = await lireEvenement(tx, id, true);
  if (ev.idOperation == null) throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Un événement repris d’Atlantis ne se corrige pas.');
  exigerAuteur(ev, auteur);
  const etapes = await lireEtapes(tx, ev.idOperation);
  if (ev.statut !== 'REJETEE' && !(ev.statut === 'EN_ATTENTE' && !etapes.some((x) => x.statut === 'VALIDEE'))) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seul un paiement rejeté, ou en attente sans aucune validation, se corrige.');
  }
  await controlerBanque(tx, c.idBanque, seance.dateSeance);
  const e = await lireEcheance(tx, ev.idEcheance!);
  const amorties = new Map(c.lignes.map((x) => [x.id, x.quantiteAmortie]));
  const attendus = await repartir(tx, auteur, id, e, amorties);
  await requete(tx)
    .input('id', sql.BigInt, id)
    .input('op', sql.BigInt, ev.idOperation)
    .input('dv', sql.Date, c.dateValeur)
    .input('libelle', sql.NVarChar(255), c.libelle ?? ev.libelle)
    .input('banque', sql.BigInt, c.idBanque)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.evenement_valeur SET date_valeur = @dv, libelle = @libelle, id_societe = @banque WHERE id = @id;
      UPDATE tenue.operation SET statut = N'EN_ATTENTE', date_valeur = @dv, libelle = @libelle,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  await ecrireEnTete(tx, auteur, id, ev.idOperation, attendus, c.capitalRecu, c.interetRecu);
  const roles = await rolesDuCircuit(tx, TYPE_ENVELOPPE, c.capitalRecu + c.interetRecu, seance.dateSeance);
  await poserEtapes(tx, auteur, ev.idOperation, roles);
  await annoncerEtape(tx, auteur, OBJET, id, ev.idOperation, `paiement ${ev.numero}`);
  await auditer(tx, {
    idUtilisateur, action: 'ECHEANCE_CORRIGEE', entite: 'tenue.evenement_valeur', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion,
    detail: {
      numero: ev.numero, avant: { capitalRecu: ev.capitalRecu, interetRecu: ev.interetRecu },
      apres: { capitalRecu: c.capitalRecu, interetRecu: c.interetRecu }, lignes: c.lignes.length,
    },
  });
  return { id, numero: ev.numero, statut: 'EN_ATTENTE' as const };
}

interface LigneAValider {
  id: number; idCompteTitre: number; compte: string; statutCompte: string; idCompteEspeces: number | null;
  idTiers: number | null; resident: boolean | null; quantiteAvant: number; amortie: number; capital: number; interet: number;
  net: number; position: number;
}

export async function valider(tx: sql.Transaction, auteur: Auteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const ev = await lireEvenement(tx, id, true);
  if (ev.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Le paiement n’est pas en attente de validation.');
  if (ev.idOperation == null) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Événement repris d’Atlantis : annulez-le, puis préparez le paiement dans l’application.');
  }
  const etapes = await lireEtapes(tx, ev.idOperation);
  const { niveau } = await controlerValideur(tx, idUtilisateur, ev.saisiPar, etapes, 'préparation');
  const dernier = !etapes.some((x) => x.statut === 'EN_ATTENTE' && x.niveau > niveau);

  let bilan: { operations: number; capital: number; interet: number } | null = null;
  if (dernier) bilan = await comptabiliser(tx, auteur, seance, ev);

  await requete(tx).input('op', sql.BigInt, ev.idOperation).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('dernier', sql.Bit, dernier).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      IF @dernier = 1
      BEGIN
        UPDATE tenue.operation SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;
        UPDATE tenue.evenement_valeur SET statut = N'VALIDE', valide_par = @u, valide_le = SYSUTCDATETIME(),
               modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
      END`);
  if (dernier) await annoncerIssue(tx, auteur, OBJET, id, ev.idOperation, 'VALIDEE', { designation: `paiement ${ev.numero}` });
  else await annoncerEtape(tx, auteur, OBJET, id, ev.idOperation, `paiement ${ev.numero}`);
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'ECHEANCE_VALIDEE' : 'ECHEANCE_NIVEAU_VALIDE', entite: 'tenue.evenement_valeur', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: ev.numero, niveau, ...(bilan ?? {}) },
  });
  return { id, numero: ev.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau, ...(bilan ? { bilan } : {}) };
}

/** RGM-062 : en une transaction, tous les porteurs sont crédités, les positions réduites et les pièces passées. */
async function comptabiliser(tx: sql.Transaction, auteur: Auteur, seance: { id: number; dateSeance: string }, ev: Evenement) {
  const ecart = await ecarts(tx, ev.id);
  if (ecart.capital !== 0 || ecart.interet !== 0) {
    throw new ErreurMetier(422, 'EVENEMENT_DESEQUILIBRE',
      `La répartition n’est pas égale aux montants reçus (RGM-061) : écart de ${fcfa(ecart.capital)} sur le capital et de ` +
      `${fcfa(ecart.interet)} sur les intérêts. Corrigez les quantités amorties ou les montants reçus.`);
  }
  const e = await lireEcheance(tx, ev.idEcheance!, true);
  if (e.rembourse) throw new ErreurMetier(409, 'ECHEANCE_REMBOURSEE', `L’échéance ${e.numero} de ${e.titre} est déjà payée.`);
  const tresorerie = ev.idBanque != null ? await compteDeLaBanque(tx, ev.idBanque, seance.dateSeance) : null;
  if (ev.idBanque != null && tresorerie == null) {
    throw new ErreurMetier(409, 'BANQUE_SANS_COMPTE_GENERAL', 'La banque du paiement n’est plus reliée à un compte de trésorerie.');
  }
  const r = await requete(tx).input('id', sql.BigInt, ev.id).input('titre', sql.BigInt, e.idTitre).query(`
    SELECT CAST(d.id AS INT) AS id, CAST(d.id_compte_titre AS INT) AS idCompteTitre, ct.numero AS compte, ct.statut AS statutCompte,
           CAST(ce.id AS INT) AS idCompteEspeces, CAST(t.id AS INT) AS idTiers, c.resident,
           d.quantite_avant AS quantiteAvant, ISNULL(d.quantite_amortie, 0) AS amortie, ISNULL(d.capital, 0) AS capital,
           ISNULL(d.interet, 0) AS interet, ISNULL(d.montant_net, 0) AS net,
           ISNULL(p.quantite, 0) AS position
    FROM tenue.evenement_valeur_detail d
    JOIN tenue.compte_titre ct ON ct.id = d.id_compte_titre
    OUTER APPLY (SELECT TOP (1) x.id FROM tenue.compte_especes x WHERE x.id_compte_titre = ct.id AND x.code_devise = N'XAF' ORDER BY x.id) ce
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    LEFT JOIN tenue.position p WITH (UPDLOCK, HOLDLOCK) ON p.id_compte_titre = ct.id AND p.id_titre = @titre
    WHERE d.id_evenement_valeur = @id AND d.statut = N'EN_ATTENTE'
    ORDER BY ct.numero`);
  const lignes = r.recordset.map((x) => ({
    ...x, quantiteAvant: Number(x.quantiteAvant), amortie: Number(x.amortie), capital: Number(x.capital), interet: Number(x.interet),
    net: Number(x.net), position: Number(x.position),
  })) as LigneAValider[];

  let bilan = { operations: 0, capital: 0, interet: 0 };
  for (const x of lignes) {
    if (x.statutCompte === 'CLOTURE') {
      throw new ErreurMetier(409, 'COMPTE_INDISPONIBLE', `Le compte ${x.compte} est clôturé : il ne peut plus recevoir ce paiement.`);
    }
    if (x.idCompteEspeces == null) throw new ErreurMetier(409, 'COMPTE_ESPECES_INCONNU', `Le compte ${x.compte} n’a pas de compte espèces en XAF.`);
    if (x.amortie > x.position) {
      throw new ErreurMetier(409, 'POSITION_INSUFFISANTE',
        `Le compte ${x.compte} ne détient plus que ${x.position.toLocaleString('fr-FR')} ${e.titre} : la quantité amortie (${x.amortie.toLocaleString('fr-FR')}) est à corriger.`);
    }
    if (x.capital + x.interet <= 0) {
      await requete(tx).input('d', sql.BigInt, x.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.evenement_valeur_detail SET statut = N'VALIDE', sans_flux_financier = 1, modifie_le = SYSUTCDATETIME(),
               modifie_par = @auteur WHERE id = @d`);
      continue;
    }
    const type = x.capital > 0 ? 'REC' : 'PIN';
    const numero = await prochainNumero(tx, PREFIXE_OPERATION, Number(seance.dateSeance.slice(0, 4)), auteur.login);
    const libelle = `${x.capital > 0 ? 'Remboursement échéance' : 'Paiement intérêts'} du ${e.dateEcheance} \\ ${e.titre}`;
    const ins = await requete(tx)
      .input('numero', sql.NVarChar(64), numero)
      .input('type', sql.NVarChar(64), type)
      .input('seance', sql.BigInt, seance.id)
      .input('d', sql.Date, seance.dateSeance)
      .input('dv', sql.Date, ev.dateValeur)
      .input('libelle', sql.NVarChar(255), libelle.slice(0, 255))
      .input('reference', sql.NVarChar(64), ev.numero)
      .input('ct', sql.BigInt, x.idCompteTitre)
      .input('ce', sql.BigInt, x.idCompteEspeces)
      .input('titre', sql.BigInt, x.amortie > 0 ? e.idTitre : null)
      .input('q', sql.Decimal(18, 6), x.amortie > 0 ? x.amortie : null)
      .input('prix', sql.Decimal(18, 6), x.amortie > 0 ? e.valeurNominale : null)
      .input('brut', sql.Decimal(18, 4), x.capital > 0 ? x.capital : x.interet)
      .input('interets', sql.Decimal(18, 4), x.capital > 0 ? x.interet : null)
      .input('net', sql.Decimal(18, 4), x.net)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        DECLARE @ins TABLE (id BIGINT);
        INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle, reference,
                                     id_compte_titre, id_compte_especes, id_titre, quantite, prix, montant_brut, interets_courus,
                                     total_frais, montant_net, canal, cree_par)
        OUTPUT INSERTED.id INTO @ins
        SELECT @numero, t.id, @seance, @d, @dv, N'VALIDEE', @libelle, @reference, @ct, @ce, @titre, @q, @prix, @brut, @interets,
               0, @net, N'GUICHET', @auteur
        FROM referentiel.type_operation t WHERE t.code = @type;
        SELECT CAST(id AS INT) AS id FROM @ins`);
    const idOp = Number(ins.recordset[0]!.id);

    let cmpAvant: number | null = null;
    let cmpApres: number | null = null;
    if (x.amortie > 0) {
      cmpAvant = await lireCmp(tx, x.idCompteTitre, e.idTitre);
      await requete(tx).input('op', sql.BigInt, idOp).input('seance', sql.BigInt, seance.id).input('ct', sql.BigInt, x.idCompteTitre)
        .input('titre', sql.BigInt, e.idTitre).input('q', sql.Decimal(18, 6), x.amortie).input('prix', sql.Decimal(18, 6), e.valeurNominale)
        .input('dv', sql.Date, ev.dateValeur).input('auteur', sql.NVarChar(128), auteur.login).query(`
          INSERT INTO tenue.mouvement_titre (id_operation, id_seance, id_compte_titre, id_titre, sens, quantite, prix_unitaire, date_valeur, cree_par)
          VALUES (@op, @seance, @ct, @titre, N'DEBIT', @q, @prix, @dv, @auteur)`);
      await recalculerPosition(tx, x.idCompteTitre, e.idTitre);
      await appliquerPrixRevient(tx, x.idCompteTitre, e.idTitre, { sens: 'DEBIT', quantite: x.amortie, prix: e.valeurNominale });
      cmpApres = await lireCmp(tx, x.idCompteTitre, e.idTitre);
    }

    const especes = [
      { montant: x.capital, composante: 'PRINCIPAL' },
      { montant: x.interet, composante: 'INTERETS' },
    ].filter((m) => m.montant > 0);
    for (const m of especes) {
      await requete(tx).input('op', sql.BigInt, idOp).input('seance', sql.BigInt, seance.id).input('ce', sql.BigInt, x.idCompteEspeces)
        .input('m', sql.Decimal(18, 4), m.montant).input('dv', sql.Date, ev.dateValeur)
        .input('composante', sql.NVarChar(32), m.composante).input('auteur', sql.NVarChar(128), auteur.login).query(`
          INSERT INTO tenue.mouvement_especes (id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, composante, cree_par)
          VALUES (@op, @seance, @ce, N'CREDIT', @m, @dv, @composante, @auteur)`);
    }
    await recalculerSoldeEspeces(tx, x.idCompteEspeces);

    await genererPieceOperation(tx, auteur, {
      idOperation: idOp,
      codeTypeOperation: type,
      dateEcriture: seance.dateSeance,
      montants: { TRESORERIE: x.net, PRINCIPAL: x.net, COMMISSION: 0 },
      idTiers: x.idTiers,
      nonResident: x.resident === false,
      idCompteTresorerie: tresorerie,
      libelle: `${numero} ${libelle}`,
      numeroPiece: ev.numero,
      reference: numero,
    });

    await requete(tx).input('d', sql.BigInt, x.id).input('op', sql.BigInt, idOp).input('avant', sql.Decimal(18, 6), cmpAvant)
      .input('apres', sql.Decimal(18, 6), cmpApres).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.evenement_valeur_detail
        SET statut = N'VALIDE', id_operation = @op, cmp_avant = @avant, cmp_apres = @apres, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id = @d`);
    bilan = {
      operations: bilan.operations + 1, capital: bilan.capital + x.capital, interet: bilan.interet + x.interet,
    };
  }

  await requete(tx).input('ec', sql.BigInt, e.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE referentiel.titre_echeancier SET rembourse = 1, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @ec`);
  return bilan;
}

async function lireCmp(ex: Executant, idCompteTitre: number, idTitre: number) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).input('titre', sql.BigInt, idTitre).query(`
    SELECT cmp FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @titre`);
  return nombre(r.recordset[0]?.cmp);
}

/** Rejet motivé : le paiement revient à son auteur, qui le corrige ou l'annule (EXF-021). */
export async function rejeter(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const ev = await lireEvenement(tx, id, true);
  if (ev.statut !== 'EN_ATTENTE' || ev.idOperation == null) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Le paiement n’est pas en attente de validation.');
  }
  const { niveau } = await controlerValideur(tx, idUtilisateur, ev.saisiPar, await lireEtapes(tx, ev.idOperation), 'préparation');
  await requete(tx).input('op', sql.BigInt, ev.idOperation).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'REJETEE', valide_par = @u, valide_le = SYSUTCDATETIME(), motif = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      UPDATE tenue.operation SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  await annoncerIssue(tx, auteur, OBJET, id, ev.idOperation, 'REJETEE', { motif, designation: `paiement ${ev.numero}` });
  await auditer(tx, {
    idUtilisateur, action: 'ECHEANCE_REJETEE', entite: 'tenue.evenement_valeur', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: ev.numero, niveau, motif },
  });
  return { id, numero: ev.numero, statut: 'REJETEE' as const };
}

/**
 * Annulation motivée : par son auteur, d'un paiement rejeté ou en attente sans validation ; ou d'un événement repris
 * d'Atlantis resté en attente, qui occupe son échéance. L'échéance redevient payable.
 */
export async function annuler(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const ev = await lireEvenement(tx, id, true);
  if (ev.statut !== 'EN_ATTENTE' && ev.statut !== 'REJETEE') {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seul un paiement en attente ou rejeté s’annule.');
  }
  if (ev.idOperation != null) {
    exigerAuteur(ev, auteur);
    if (ev.statut === 'EN_ATTENTE' && (await lireEtapes(tx, ev.idOperation)).some((x) => x.statut === 'VALIDEE')) {
      throw new ErreurMetier(409, 'ANNULATION_INTERDITE', 'Un paiement déjà validé en partie ne s’annule pas.');
    }
  }
  await requete(tx).input('id', sql.BigInt, id).input('op', sql.BigInt, ev.idOperation).input('motif', sql.NVarChar(500), motif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.evenement_valeur SET statut = N'ANNULE', motif_annulation = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id;
      UPDATE tenue.evenement_valeur_detail SET statut = N'ANNULE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_evenement_valeur = @id AND statut <> N'VALIDE';
      IF @op IS NOT NULL
      BEGIN
        UPDATE tenue.operation SET statut = N'ANNULEE', motif_annulation = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id = @op;
        UPDATE tenue.etape_validation SET statut = N'SANS_OBJET', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id_operation = @op AND statut = N'EN_ATTENTE';
      END`);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'ECHEANCE_ANNULEE', entite: 'tenue.evenement_valeur', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: ev.numero, motif, repris: ev.repris },
  });
  return { id, numero: ev.numero, statut: 'ANNULEE' as const };
}
