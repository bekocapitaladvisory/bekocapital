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
import { arrondiFcfa, tauxIrcm } from './fiscalite.js';

/**
 * Événements sur valeurs autres que les échéances obligataires (EXF-180, RGM-060 à RGM-063) : paiement de dividende,
 * remboursement de bon, attribution gratuite, fractionnement. Le back office saisit l'en-tête ; les porteurs à la date
 * de référence (mouvements en date de valeur) sont répartis automatiquement. L'événement suit le circuit par son
 * opération (EVT_*, sans compte). À la dernière validation, en une transaction : contrôle d'égalité entre les montants
 * reçus et la répartition (RGM-061), puis pour chaque porteur une opération validée avec ses mouvements et sa pièce.
 *  - Dividende : brut au prorata, IRCM retenu au taux du jour de paiement (RGM-063), net crédité (PDV, SC_PDV).
 *  - Remboursement de bon : toute la position sort à la valeur nominale, le capital est crédité (REB, SC_REB).
 *  - Attribution gratuite : N titres pour M détenus, partie entière livrée sans coût, rompus payés au prix de
 *    référence si l'émetteur les règle (ATG, SC_ATG pour les rompus).
 *  - Fractionnement : chaque titre devient k titres, coût conservé, nominal du titre divisé par k (FRA, sans pièce).
 */

export const TYPES = ['DIVIDENDE', 'REMBOURSEMENT_BON', 'ATTRIBUTION_GRATUITE', 'FRACTIONNEMENT'] as const;
export type TypeEvenement = (typeof TYPES)[number];

export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const CONFIG: Record<TypeEvenement, { prefixe: string; enveloppe: string; operation: string; designation: string; typesTitre: string[] }> = {
  DIVIDENDE: { prefixe: 'DIV', enveloppe: 'EVT_DIVIDENDE', operation: 'PDV', designation: 'dividende', typesTitre: ['ACT', 'OPC'] },
  REMBOURSEMENT_BON: { prefixe: 'BON', enveloppe: 'EVT_REMB_BON', operation: 'REB', designation: 'remboursement de bon', typesTitre: ['BON'] },
  ATTRIBUTION_GRATUITE: { prefixe: 'AGR', enveloppe: 'EVT_ATTRIBUTION', operation: 'ATG', designation: 'attribution gratuite', typesTitre: ['ACT'] },
  FRACTIONNEMENT: { prefixe: 'FRA', enveloppe: 'EVT_FRACTIONNEMENT', operation: 'FRA', designation: 'fractionnement', typesTitre: ['ACT'] },
};
const PREFIXE_OPERATION = 'MVT';
const OBJET = 'EVENEMENT_VALEUR';
/** Bons proposés jusqu'à un mois après la séance : l'émetteur paie parfois avant l'échéance. */
const JOURS_ANTICIPATION = 31;

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

const fcfa = (m: number) => `${m.toLocaleString('fr-FR')} FCFA`;
const nombre = (v: unknown) => (v == null ? null : Number(v));

async function seanceOuverte(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const s = r.recordset[0] as { id: number; dateSeance: string } | undefined;
  if (!s) {
    throw refusAlerte('ALR-007', new ErreurMetier(409, 'SEANCE_FERMEE',
      'Aucune séance n’est ouverte : aucun événement ne peut être préparé ni validé (RGM-015).'));
  }
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Titres proposés

interface Titre {
  id: number; code: string; libelle: string; typeTitre: string; valeurNominale: number | null; dateFin: string | null; statut: string;
}

async function lireTitre(ex: Executant, id: number): Promise<Titre> {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CAST(id AS INT) AS id, code, libelle, type_titre AS typeTitre, valeur_nominale AS valeurNominale,
           ${jour('date_fin', 'dateFin')}, statut
    FROM referentiel.titre WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  const t = r.recordset[0]!;
  return { ...(t as Titre), valeurNominale: nombre(t.valeurNominale) };
}

/**
 * Titres sur lesquels préparer un événement du type : ceux qui ont des porteurs, du bon type. Pour un bon : échéance
 * jusqu'à un mois après la séance, sans remboursement en cours ni fait.
 */
export async function candidats(ex: Executant, type: TypeEvenement) {
  const seance = await seanceOuverte(ex);
  const types = CONFIG[type].typesTitre.map((t) => `N'${t}'`).join(', ');
  const bon = type === 'REMBOURSEMENT_BON';
  const r = await requete(ex).input('d', sql.Date, seance.dateSeance).input('j', sql.Int, JOURS_ANTICIPATION).query(`
    SELECT CAST(ti.id AS INT) AS id, ti.code, ti.libelle, ti.type_titre AS typeTitre, ti.valeur_nominale AS valeurNominale,
           ${jour('ti.date_fin', 'dateFin')}, h.porteurs, h.quantite
    FROM referentiel.titre ti
    CROSS APPLY (SELECT COUNT(*) AS porteurs, SUM(p.quantite) AS quantite FROM tenue.position p
                 WHERE p.id_titre = ti.id AND p.quantite > 0) h
    WHERE ti.type_titre IN (${types}) AND h.porteurs > 0
      ${bon ? `AND ti.date_fin IS NOT NULL AND ti.date_fin <= DATEADD(DAY, @j, @d)
      AND NOT EXISTS (SELECT 1 FROM tenue.evenement_valeur e WHERE e.id_titre = ti.id
                      AND e.type_evenement = N'REMBOURSEMENT_BON' AND e.statut <> N'ANNULE')` : ''}
    ORDER BY ${bon ? 'ti.date_fin, ' : ''}ti.code`);
  return {
    seance: seance.dateSeance,
    titres: r.recordset.map((x) => ({
      ...(x as { id: number; code: string; libelle: string; typeTitre: string; dateFin: string | null }),
      valeurNominale: nombre(x.valeurNominale), porteurs: Number(x.porteurs), quantite: Number(x.quantite),
      aVenir: bon && x.dateFin != null && (x.dateFin as string) > seance.dateSeance,
    })),
    banques: (await listerBanques(ex, seance.dateSeance)).filter((b) => b.actif).map((b) => ({
      id: b.id, libelle: b.libelle, sigle: b.sigle, compteGeneral: b.compteGeneral,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Répartition entre les porteurs (RGM-060, RGM-121)

interface Porteur { idCompteTitre: number; quantite: number; resident: boolean | null }

/**
 * Porteurs du titre à la date de référence, en date de valeur : la veille du détachement pour un dividende, une
 * attribution ou un fractionnement (le titre s'échange sans le droit à partir du détachement) ; le jour de l'échéance
 * pour un bon.
 */
async function porteurs(ex: Executant, idTitre: number, date: string, inclus: boolean): Promise<Porteur[]> {
  const r = await requete(ex).input('titre', sql.BigInt, idTitre).input('d', sql.Date, date).query(`
    SELECT CAST(mt.id_compte_titre AS INT) AS idCompteTitre, MAX(CAST(c.resident AS INT)) AS resident,
           SUM(CASE mt.sens WHEN N'CREDIT' THEN mt.quantite ELSE -mt.quantite END) AS quantite
    FROM tenue.mouvement_titre mt
    JOIN tenue.compte_titre ct ON ct.id = mt.id_compte_titre
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    WHERE mt.id_titre = @titre AND mt.date_valeur ${inclus ? '<=' : '<'} @d
    GROUP BY mt.id_compte_titre
    HAVING SUM(CASE mt.sens WHEN N'CREDIT' THEN mt.quantite ELSE -mt.quantite END) > 0
    ORDER BY mt.id_compte_titre`);
  return r.recordset.map((x) => ({
    idCompteTitre: x.idCompteTitre as number, quantite: Number(x.quantite), resident: x.resident == null ? null : x.resident === 1,
  }));
}

/** Paramètres de l'en-tête, communs à la préparation et à la correction. */
export interface Parametres {
  /** Date de détachement (dividende, attribution, fractionnement) ; ignorée pour un bon, qui part de son échéance. */
  dateReference: string | null;
  dateValeur: string;
  libelle: string | null;
  exercice: string | null;
  dividendeUnitaire: number | null;
  /** Attribution : quantiteAttribuee titres nouveaux pour quantiteBase titres détenus. */
  quantiteAttribuee: number | null;
  quantiteBase: number | null;
  prixRompu: number | null;
  paiementRompus: boolean;
  coefficient: number | null;
  /** Montant reçu de l'émetteur (dividende brut, capital du bon, rompus) ; à défaut, celui de la répartition. */
  montantRecu: number | null;
  idBanque: number | null;
}

export interface Saisie extends Parametres {
  type: TypeEvenement;
  idTitre: number;
}

interface Ligne {
  porteur: Porteur;
  quantiteApres: number;
  quantiteAttribuee: number | null;
  quantiteAmortie: number | null;
  rompu: number | null;
  montantRompu: number | null;
  valeurNominale: number | null;
  tauxIrcm: number | null;
  brut: number;
  ircm: number;
  net: number;
}

const ENTIER = 1e-9;

/** Contrôle des paramètres propres au type ; renvoie la date de référence et le sens de l'inclusion. */
function controler(type: TypeEvenement, t: Titre, p: Parametres): { reference: string; inclus: boolean } {
  if (!CONFIG[type].typesTitre.includes(t.typeTitre)) {
    throw new ErreurMetier(400, 'TITRE_INADAPTE',
      `Un ${CONFIG[type].designation} ne porte que sur un titre de type ${CONFIG[type].typesTitre.join(' ou ')} : ${t.code} est de type ${t.typeTitre}.`);
  }
  if (type === 'REMBOURSEMENT_BON') {
    if (t.dateFin == null) throw new ErreurMetier(409, 'ECHEANCE_INCONNUE', `Le bon ${t.code} n’a pas de date d’échéance dans sa fiche.`);
    if (!t.valeurNominale || t.valeurNominale <= 0) {
      throw new ErreurMetier(409, 'NOMINAL_INCONNU', `Le bon ${t.code} n’a pas de valeur nominale dans sa fiche.`);
    }
    return { reference: t.dateFin, inclus: true };
  }
  if (!p.dateReference) throw new ErreurMetier(400, 'DATE_REFERENCE_REQUISE', 'La date de détachement est obligatoire.');
  if (type === 'DIVIDENDE' && !(p.dividendeUnitaire && p.dividendeUnitaire > 0)) {
    throw new ErreurMetier(400, 'DIVIDENDE_REQUIS', 'Le dividende brut par titre est obligatoire et positif.');
  }
  if (type === 'ATTRIBUTION_GRATUITE') {
    if (!(p.quantiteAttribuee && p.quantiteAttribuee > 0 && Number.isInteger(p.quantiteAttribuee))
      || !(p.quantiteBase && p.quantiteBase > 0 && Number.isInteger(p.quantiteBase))) {
      throw new ErreurMetier(400, 'PARITE_INVALIDE', 'La parité se donne en nombres entiers : N titres nouveaux pour M titres détenus.');
    }
    if (p.paiementRompus && !(p.prixRompu && p.prixRompu > 0)) {
      throw new ErreurMetier(400, 'PRIX_ROMPU_REQUIS', 'Le prix de référence des rompus est obligatoire quand l’émetteur les paie.');
    }
  }
  if (type === 'FRACTIONNEMENT' && !(p.coefficient && p.coefficient >= 2 && Number.isInteger(p.coefficient))) {
    throw new ErreurMetier(400, 'COEFFICIENT_INVALIDE', 'Le coefficient de fractionnement est un nombre entier de 2 au moins : chaque titre en devient k.');
  }
  return { reference: p.dateReference, inclus: false };
}

async function repartir(ex: Executant, type: TypeEvenement, t: Titre, p: Parametres, liste: Porteur[]): Promise<Ligne[]> {
  const lignes: Ligne[] = [];
  const taux = new Map<string, number>();
  for (const x of liste) {
    const q = x.quantite;
    const base: Ligne = {
      porteur: x, quantiteApres: q, quantiteAttribuee: null, quantiteAmortie: null, rompu: null, montantRompu: null,
      valeurNominale: null, tauxIrcm: null, brut: 0, ircm: 0, net: 0,
    };
    if (type === 'DIVIDENDE') {
      const cle = String(x.resident);
      if (!taux.has(cle)) {
        taux.set(cle, await tauxIrcm(ex, { typeOperation: 'PDV', typeTitre: t.typeTitre, resident: x.resident, date: p.dateValeur }));
      }
      const brut = arrondiFcfa(q * p.dividendeUnitaire!);
      const ircm = arrondiFcfa((brut * taux.get(cle)!) / 100);
      lignes.push({ ...base, tauxIrcm: taux.get(cle)!, brut, ircm, net: brut - ircm });
    } else if (type === 'REMBOURSEMENT_BON') {
      const capital = arrondiFcfa(q * t.valeurNominale!);
      lignes.push({ ...base, quantiteAmortie: q, quantiteApres: 0, valeurNominale: t.valeurNominale, brut: capital, net: capital });
    } else if (type === 'ATTRIBUTION_GRATUITE') {
      const droits = (q * p.quantiteAttribuee!) / p.quantiteBase!;
      const attribuee = Math.floor(droits + ENTIER);
      const rompu = Math.max(0, Math.round((droits - attribuee) * 1e6) / 1e6);
      const montant = p.paiementRompus ? arrondiFcfa(rompu * p.prixRompu!) : 0;
      lignes.push({
        ...base, quantiteAttribuee: attribuee, quantiteApres: q + attribuee, rompu, montantRompu: montant, brut: montant, net: montant,
      });
    } else {
      const attribuee = q * (p.coefficient! - 1);
      lignes.push({ ...base, quantiteAttribuee: attribuee, quantiteApres: q + attribuee });
    }
  }
  return lignes;
}

/** Montant attendu de l'émetteur : brut des dividendes, capital des bons, rompus payés. */
const attendu = (lignes: Ligne[]) => lignes.reduce((s, l) => s + l.brut, 0);

async function ecrireLignes(tx: sql.Transaction, auteur: Auteur, idEvenement: number, lignes: Ligne[]) {
  await requete(tx).input('ev', sql.BigInt, idEvenement).query(`
    DELETE FROM tenue.evenement_valeur_detail WHERE id_evenement_valeur = @ev AND statut = N'EN_ATTENTE' AND id_operation IS NULL`);
  for (const l of lignes) {
    await requete(tx)
      .input('ev', sql.BigInt, idEvenement)
      .input('ct', sql.BigInt, l.porteur.idCompteTitre)
      .input('avant', sql.Decimal(18, 6), l.porteur.quantite)
      .input('amortie', sql.Decimal(18, 6), l.quantiteAmortie)
      .input('attribuee', sql.Decimal(18, 6), l.quantiteAttribuee)
      .input('apres', sql.Decimal(18, 6), l.quantiteApres)
      .input('rompu', sql.Decimal(18, 6), l.rompu)
      .input('montantRompu', sql.Decimal(18, 4), l.montantRompu)
      .input('vn', sql.Decimal(18, 6), l.valeurNominale)
      .input('capital', sql.Decimal(18, 4), l.quantiteAmortie != null ? l.brut : null)
      .input('brut', sql.Decimal(18, 4), l.brut)
      .input('frais', sql.Decimal(18, 4), l.ircm)
      .input('net', sql.Decimal(18, 4), l.net)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.evenement_valeur_detail (id_evenement_valeur, id_compte_titre, quantite_avant, quantite_a_amortir,
          quantite_amortie, quantite_attribuee, quantite_apres, rompu, montant_rompu, valeur_nominale, capital_attendu, capital,
          montant_brut, total_frais, montant_net, statut, cree_par)
        VALUES (@ev, @ct, @avant, @amortie, @amortie, @attribuee, @apres, @rompu, @montantRompu, @vn, @capital, @capital,
          @brut, @frais, @net, N'EN_ATTENTE', @auteur)`);
  }
}

/** En-tête : paramètres, totaux attendus, montant reçu, et le montant de l'opération enveloppe. */
async function ecrireEnTete(
  tx: sql.Transaction, auteur: Auteur, id: number, idOperation: number, type: TypeEvenement, t: Titre,
  ref: { reference: string }, p: Parametres, lignes: Ligne[], libelle: string,
) {
  const total = attendu(lignes);
  const recu = type === 'FRACTIONNEMENT' ? null : p.montantRecu ?? total;
  const bon = type === 'REMBOURSEMENT_BON';
  const fra = type === 'FRACTIONNEMENT';
  const atg = type === 'ATTRIBUTION_GRATUITE';
  await requete(tx)
    .input('id', sql.BigInt, id)
    .input('op', sql.BigInt, idOperation)
    .input('libelle', sql.NVarChar(255), libelle.slice(0, 255))
    .input('ref', sql.Date, ref.reference)
    .input('dv', sql.Date, p.dateValeur)
    .input('exercice', sql.NVarChar(32), type === 'DIVIDENDE' ? p.exercice : null)
    .input('dividende', sql.Decimal(18, 6), type === 'DIVIDENDE' ? p.dividendeUnitaire : null)
    .input('vn', sql.Decimal(18, 6), bon || fra ? t.valeurNominale : null)
    .input('base', sql.Decimal(18, 6), atg ? p.quantiteBase : lignes.reduce((s, l) => s + l.porteur.quantite, 0))
    .input('attribuee', sql.Decimal(18, 6), atg ? p.quantiteAttribuee : null)
    .input('coef', sql.Decimal(18, 6), fra ? p.coefficient : null)
    .input('prix', sql.Decimal(18, 6), atg ? p.prixRompu : null)
    .input('rompus', sql.Bit, atg ? p.paiementRompus : null)
    .input('capitalAttendu', sql.Decimal(18, 4), bon ? total : null)
    .input('capitalRecu', sql.Decimal(18, 4), bon ? recu : null)
    .input('montantAttendu', sql.Decimal(18, 4), bon || fra ? null : total)
    .input('montantRecu', sql.Decimal(18, 4), bon || fra ? null : recu)
    .input('banque', sql.BigInt, fra ? null : p.idBanque)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.evenement_valeur
      SET libelle = @libelle, date_detachement = @ref, date_paiement = @dv, date_valeur = @dv, exercice = @exercice,
          dividende_unitaire = @dividende, valeur_nominale = @vn, quantite_base = @base, quantite_attribuee = @attribuee,
          coefficient = @coef, prix_attribution = @prix, paiement_rompus_automatique = @rompus,
          capital_attendu = @capitalAttendu, capital_recu = @capitalRecu, montant_attendu = @montantAttendu, montant_recu = @montantRecu,
          id_societe = @banque, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id;
      UPDATE tenue.operation SET montant_brut = ISNULL(@capitalRecu, @montantRecu), montant_net = ISNULL(@capitalRecu, @montantRecu),
             date_valeur = @dv, libelle = @libelle
      WHERE id = @op;`);
  return recu ?? 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Listes et fiche

const STATUT = `COALESCE(o.statut, CASE e.statut WHEN N'VALIDE' THEN N'VALIDEE' WHEN N'ANNULE' THEN N'ANNULEE' ELSE N'EN_ATTENTE' END)`;

const LISTE = `
  SELECT CAST(e.id AS INT) AS id, e.numero, e.type_evenement AS type, x.statut, CAST(e.id_titre AS INT) AS idTitre, ti.code AS titre,
         ti.libelle AS titreLibelle, ti.type_titre AS typeTitre, ${jour('e.date_operation', 'dateOperation')},
         ${jour('e.date_detachement', 'dateReference')}, ${jour('e.date_valeur', 'dateValeur')}, e.libelle, e.exercice,
         e.dividende_unitaire AS dividendeUnitaire, e.valeur_nominale AS valeurNominale, e.quantite_base AS quantiteBase,
         e.quantite_attribuee AS quantiteAttribuee, e.coefficient, e.prix_attribution AS prixRompu,
         e.paiement_rompus_automatique AS paiementRompus,
         COALESCE(e.capital_attendu, e.montant_attendu) AS montantAttendu, COALESCE(e.capital_recu, e.montant_recu) AS montantRecu,
         e.motif_annulation AS motifAnnulation, CAST(e.id_societe AS INT) AS idBanque, COALESCE(so.sigle, so.raison_sociale) AS banque,
         (SELECT COUNT(*) FROM tenue.evenement_valeur_detail d WHERE d.id_evenement_valeur = e.id AND d.statut <> N'ANNULE') AS porteurs,
         COALESCE(o.cree_par, e.cree_par) AS saisiPar, CAST(e.id_operation AS INT) AS idOperation,
         CAST(CASE WHEN e.legacy_id_atlantis IS NULL THEN 0 ELSE 1 END AS BIT) AS repris
  FROM tenue.evenement_valeur e
  JOIN referentiel.titre ti ON ti.id = e.id_titre
  LEFT JOIN tenue.operation o ON o.id = e.id_operation
  LEFT JOIN referentiel.societe so ON so.id = e.id_societe
  CROSS APPLY (SELECT ${STATUT} AS statut) x
  WHERE e.type_evenement IN (${TYPES.map((t) => `N'${t}'`).join(', ')})`;

const versEvenement = (x: Record<string, unknown>) => ({
  ...x,
  dividendeUnitaire: nombre(x.dividendeUnitaire), valeurNominale: nombre(x.valeurNominale), quantiteBase: nombre(x.quantiteBase),
  quantiteAttribuee: nombre(x.quantiteAttribuee), coefficient: nombre(x.coefficient), prixRompu: nombre(x.prixRompu),
  paiementRompus: x.paiementRompus == null ? null : Boolean(x.paiementRompus),
  montantAttendu: nombre(x.montantAttendu), montantRecu: nombre(x.montantRecu), repris: Boolean(x.repris),
});

export async function lister(ex: Executant, f: { type: TypeEvenement; onglet: Onglet; recherche?: string; page: number }) {
  const r = await requete(ex)
    .input('type', sql.NVarChar(32), f.type)
    .input('onglet', sql.NVarChar(32), f.onglet)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
        AND e.type_evenement = @type AND x.statut = @onglet
        AND (@motif IS NULL OR e.numero LIKE @motif ESCAPE N'\\' OR ti.code LIKE @motif ESCAPE N'\\'
             OR ti.libelle LIKE @motif ESCAPE N'\\' OR e.libelle LIKE @motif ESCAPE N'\\')
      ORDER BY e.date_operation DESC, e.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versEvenement));
}

/** Nombre d'événements par type et par onglet. */
export async function compteurs(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT e.type_evenement AS type, x.statut, COUNT(*) AS n FROM tenue.evenement_valeur e
    LEFT JOIN tenue.operation o ON o.id = e.id_operation
    CROSS APPLY (SELECT ${STATUT} AS statut) x
    WHERE e.type_evenement IN (${TYPES.map((t) => `N'${t}'`).join(', ')})
    GROUP BY e.type_evenement, x.statut`);
  return Object.fromEntries(TYPES.map((t) => [t, Object.fromEntries(ONGLETS.map((o) => [
    o, Number(r.recordset.find((x) => x.type === t && x.statut === o)?.n ?? 0),
  ]))])) as Record<TypeEvenement, Record<Onglet, number>>;
}

interface Evenement {
  id: number; numero: string; type: TypeEvenement; statut: Onglet; idTitre: number; titre: string; idOperation: number | null;
  saisiPar: string; dateReference: string | null; dateValeur: string | null; libelle: string | null; idBanque: number | null;
  coefficient: number | null; valeurNominale: number | null; montantRecu: number | null; repris: boolean;
}

async function lireEvenement(ex: Executant, id: number, verrou = false): Promise<Evenement> {
  const r = await requete(ex).input('id', sql.BigInt, id).query(
    `${LISTE.replace('FROM tenue.evenement_valeur e', `FROM tenue.evenement_valeur e${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)} AND e.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'EVENEMENT_INCONNU', 'Événement sur valeur introuvable.');
  return versEvenement(r.recordset[0]!) as unknown as Evenement;
}

/** Lignes des porteurs. Un compte que le lecteur ne voit pas garde ses montants, sans numéro ni client. */
async function lireLignes(ex: Executant, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(d.id AS INT) AS id, CAST(d.id_compte_titre AS INT) AS idCompteTitre,
           CASE WHEN ${compteVisible('ct')} THEN ct.numero END AS compte,
           CASE WHEN ${compteVisible('ct')} THEN t.nom_ou_raison_sociale END AS client,
           d.quantite_avant AS quantiteAvant, d.quantite_attribuee AS quantiteAttribuee, d.quantite_amortie AS quantiteAmortie,
           d.quantite_apres AS quantiteApres, d.rompu, d.montant_rompu AS montantRompu, d.montant_brut AS brut,
           d.total_frais AS retenue, d.montant_net AS net, d.cmp_avant AS cmpAvant, d.cmp_apres AS cmpApres, d.statut,
           o.numero AS operation
    FROM tenue.evenement_valeur_detail d
    JOIN tenue.compte_titre ct ON ct.id = d.id_compte_titre
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    LEFT JOIN tenue.operation o ON o.id = d.id_operation
    WHERE d.id_evenement_valeur = @id AND d.statut <> N'ANNULE'
    ORDER BY ct.numero`);
  return r.recordset.map((x) => ({
    ...x,
    quantiteAvant: Number(x.quantiteAvant), quantiteAttribuee: nombre(x.quantiteAttribuee), quantiteAmortie: nombre(x.quantiteAmortie),
    quantiteApres: nombre(x.quantiteApres), rompu: nombre(x.rompu), montantRompu: nombre(x.montantRompu),
    brut: Number(x.brut ?? 0), retenue: Number(x.retenue ?? 0), net: Number(x.net ?? 0), cmpAvant: nombre(x.cmpAvant), cmpApres: nombre(x.cmpApres),
  })) as {
    id: number; idCompteTitre: number; compte: string | null; client: string | null; quantiteAvant: number;
    quantiteAttribuee: number | null; quantiteAmortie: number | null; quantiteApres: number | null; rompu: number | null;
    montantRompu: number | null; brut: number; retenue: number; net: number; cmpAvant: number | null; cmpApres: number | null;
    statut: string; operation: string | null;
  }[];
}

/** Écart entre le montant reçu de l'émetteur et la répartition (RGM-061) ; toujours nul pour un fractionnement. */
async function ecart(ex: Executant, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT ecart_total AS ecart FROM tenue.v_evenement_valeur_egalite WHERE id_evenement_valeur = @id`);
  return Number(r.recordset[0]?.ecart ?? 0);
}

export async function fiche(ex: Executant, l: Lecteur, id: number) {
  const e = await lireEvenement(ex, id);
  const lignes = await lireLignes(ex, l, id);
  let possible: { niveau: number; role: string } | null = null;
  let refus: string | null = null;
  if (e.statut === 'EN_ATTENTE' && e.idOperation == null) {
    refus = 'Événement repris d’Atlantis en attente : annulez-le, puis préparez-le dans l’application.';
  } else if (e.statut === 'EN_ATTENTE') {
    try {
      possible = await controlerValideur(ex, l.idUtilisateur, e.saisiPar, await lireEtapes(ex, e.idOperation!), 'préparation');
    } catch (err) {
      if (!(err instanceof ErreurMetier)) throw err;
      refus = err.message;
    }
  }
  const totaux = lignes.reduce((s, x) => ({
    quantiteAvant: s.quantiteAvant + x.quantiteAvant, quantiteAttribuee: s.quantiteAttribuee + (x.quantiteAttribuee ?? 0),
    quantiteApres: s.quantiteApres + (x.quantiteApres ?? 0), rompu: s.rompu + (x.rompu ?? 0),
    brut: s.brut + x.brut, retenue: s.retenue + x.retenue, net: s.net + x.net,
  }), { quantiteAvant: 0, quantiteAttribuee: 0, quantiteApres: 0, rompu: 0, brut: 0, retenue: 0, net: 0 });
  return {
    evenement: e,
    lignes,
    totaux: { ...totaux, rompu: Math.round(totaux.rompu * 1e6) / 1e6 },
    ecart: await ecart(ex, id),
    etapes: e.idOperation ? await etapesAffichees(ex, e.idOperation) : [],
    validation: { possible, refus },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Préparation, correction, validation, rejet, annulation

async function controlerBanque(ex: Executant, idBanque: number | null, date: string) {
  if (idBanque == null) return;
  const banque = (await listerBanques(ex, date)).find((b) => b.id === idBanque && b.actif);
  if (!banque) throw new ErreurMetier(400, 'BANQUE_INCONNUE', 'Banque inconnue ou désactivée dans la liste des sociétés.');
  if (banque.idCompteGeneral == null) {
    throw new ErreurMetier(409, 'BANQUE_SANS_COMPTE_GENERAL',
      `La comptabilité n’a pas encore relié ${banque.sigle ?? banque.libelle} à un compte de trésorerie (Paramètres SDB, onglet Banques).`);
  }
}

/** Un seul événement non annulé par titre et date de détachement (par titre pour un bon). */
async function controlerDoublon(ex: Executant, type: TypeEvenement, idTitre: number, reference: string, sauf: number | null) {
  const r = await requete(ex).input('type', sql.NVarChar(32), type).input('titre', sql.BigInt, idTitre)
    .input('d', sql.Date, reference).input('sauf', sql.BigInt, sauf).query(`
      SELECT TOP (1) numero FROM tenue.evenement_valeur
      WHERE type_evenement = @type AND id_titre = @titre AND statut <> N'ANNULE' AND (@sauf IS NULL OR id <> @sauf)
        AND (@type = N'REMBOURSEMENT_BON' OR date_detachement = @d)`);
  if (r.recordset.length) {
    throw new ErreurMetier(409, 'EVENEMENT_EN_COURS', `L’événement ${r.recordset[0]!.numero as string} existe déjà pour ce titre à cette date.`);
  }
}

const libelleParDefaut = (type: TypeEvenement, t: Titre, p: Parametres) => {
  switch (type) {
    case 'DIVIDENDE': return `Dividende${p.exercice ? ` exercice ${p.exercice}` : ''} \\ ${t.code}`;
    case 'REMBOURSEMENT_BON': return `Remboursement du bon \\ ${t.code}`;
    case 'ATTRIBUTION_GRATUITE': return `Attribution gratuite ${p.quantiteAttribuee} pour ${p.quantiteBase} \\ ${t.code}`;
    default: return `Fractionnement par ${p.coefficient} \\ ${t.code}`;
  }
};

export async function preparer(tx: sql.Transaction, auteur: Auteur, s: Saisie) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const t = await lireTitre(tx, s.idTitre);
  const ref = controler(s.type, t, s);
  await controlerDoublon(tx, s.type, t.id, ref.reference, null);
  if (s.type !== 'FRACTIONNEMENT') await controlerBanque(tx, s.idBanque, seance.dateSeance);
  const liste = await porteurs(tx, t.id, ref.reference, ref.inclus);
  if (!liste.length) {
    throw new ErreurMetier(409, 'AUCUN_PORTEUR', `Aucun compte ne détenait ${t.code} ${ref.inclus ? 'au' : 'la veille du'} ${ref.reference}.`);
  }
  const lignes = await repartir(tx, s.type, t, s, liste);
  const cfg = CONFIG[s.type];
  const numero = await prochainNumero(tx, cfg.prefixe, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const libelle = s.libelle ?? libelleParDefaut(s.type, t, s);

  const op = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(64), cfg.enveloppe)
    .input('seance', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance)
    .input('dv', sql.Date, s.dateValeur)
    .input('libelle', sql.NVarChar(255), libelle.slice(0, 255))
    .input('titre', sql.BigInt, t.id)
    .input('q', sql.Decimal(18, 6), liste.reduce((x, p) => x + p.quantite, 0))
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle,
                                   reference, id_titre, quantite, canal, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @d, @dv, N'EN_ATTENTE', @libelle, @numero, @titre, @q, N'GUICHET', @auteur
      FROM referentiel.type_operation t WHERE t.code = @type;
      SELECT CAST(id AS INT) AS id FROM @ins`);
  if (!op.recordset.length) throw new ErreurMetier(409, 'TYPE_OPERATION_ABSENT', `Le type d’opération ${cfg.enveloppe} n’est pas installé (etl/58).`);
  const idOperation = Number(op.recordset[0]!.id);

  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('type', sql.NVarChar(32), s.type)
    .input('titre', sql.BigInt, t.id)
    .input('seance', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance)
    .input('op', sql.BigInt, idOperation)
    .input('coef', sql.Decimal(18, 6), s.type === 'FRACTIONNEMENT' ? s.coefficient : null)
    .input('base', sql.Decimal(18, 6), s.type === 'ATTRIBUTION_GRATUITE' ? s.quantiteBase : null)
    .input('attribuee', sql.Decimal(18, 6), s.type === 'ATTRIBUTION_GRATUITE' ? s.quantiteAttribuee : null)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.evenement_valeur (numero, type_evenement, id_titre, id_seance, date_operation, coefficient, quantite_base,
                                          quantite_attribuee, statut, id_operation, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, @type, @titre, @seance, @d, @coef, @base, @attribuee, N'EN_ATTENTE', @op, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  await ecrireLignes(tx, auteur, id, lignes);
  const recu = await ecrireEnTete(tx, auteur, id, idOperation, s.type, t, ref, s, lignes, libelle);

  const roles = await rolesDuCircuit(tx, cfg.enveloppe, recu, seance.dateSeance);
  await poserEtapes(tx, auteur, idOperation, roles);
  await annoncerEtape(tx, auteur, OBJET, id, idOperation, `${cfg.designation} ${numero} (${t.code})`);
  await auditer(tx, {
    idUtilisateur, action: 'EVENEMENT_VALEUR_PREPARE', entite: 'tenue.evenement_valeur', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion,
    detail: { numero, type: s.type, titre: t.code, reference: ref.reference, porteurs: liste.length, attendu: attendu(lignes), recu },
  });
  return { id, numero, statut: 'EN_ATTENTE' as const, porteurs: liste.length, niveaux: roles.length };
}

function exigerAuteur(e: Evenement, auteur: Auteur) {
  if (e.saisiPar !== auteur.login) throw new ErreurMetier(403, 'ACTION_INTERDITE', 'Seul l’auteur de la préparation la corrige ou l’annule.');
}

/**
 * Correction par son auteur d'un événement rejeté, ou en attente sans validation : l'en-tête est ressaisi, les porteurs
 * relus à la date de référence et la répartition refaite ; le circuit repart du premier niveau.
 */
export async function corriger(tx: sql.Transaction, auteur: Auteur, id: number, p: Parametres) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const ev = await lireEvenement(tx, id, true);
  if (ev.idOperation == null) throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Un événement repris d’Atlantis ne se corrige pas.');
  exigerAuteur(ev, auteur);
  const etapes = await lireEtapes(tx, ev.idOperation);
  if (ev.statut !== 'REJETEE' && !(ev.statut === 'EN_ATTENTE' && !etapes.some((x) => x.statut === 'VALIDEE'))) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seul un événement rejeté, ou en attente sans aucune validation, se corrige.');
  }
  const t = await lireTitre(tx, ev.idTitre);
  const ref = controler(ev.type, t, p);
  await controlerDoublon(tx, ev.type, t.id, ref.reference, id);
  if (ev.type !== 'FRACTIONNEMENT') await controlerBanque(tx, p.idBanque, seance.dateSeance);
  const liste = await porteurs(tx, t.id, ref.reference, ref.inclus);
  if (!liste.length) {
    throw new ErreurMetier(409, 'AUCUN_PORTEUR', `Aucun compte ne détenait ${t.code} ${ref.inclus ? 'au' : 'la veille du'} ${ref.reference}.`);
  }
  const lignes = await repartir(tx, ev.type, t, p, liste);
  await ecrireLignes(tx, auteur, id, lignes);
  const recu = await ecrireEnTete(tx, auteur, id, ev.idOperation, ev.type, t, ref, p, lignes, p.libelle ?? ev.libelle ?? libelleParDefaut(ev.type, t, p));
  await requete(tx).input('op', sql.BigInt, ev.idOperation).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.operation SET statut = N'EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op`);
  const roles = await rolesDuCircuit(tx, CONFIG[ev.type].enveloppe, recu, seance.dateSeance);
  await poserEtapes(tx, auteur, ev.idOperation, roles);
  await annoncerEtape(tx, auteur, OBJET, id, ev.idOperation, `${CONFIG[ev.type].designation} ${ev.numero}`);
  await auditer(tx, {
    idUtilisateur, action: 'EVENEMENT_VALEUR_CORRIGE', entite: 'tenue.evenement_valeur', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion,
    detail: { numero: ev.numero, avant: { recu: ev.montantRecu, reference: ev.dateReference }, apres: { recu, reference: ref.reference }, porteurs: liste.length },
  });
  return { id, numero: ev.numero, statut: 'EN_ATTENTE' as const, porteurs: liste.length };
}

export async function valider(tx: sql.Transaction, auteur: Auteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const ev = await lireEvenement(tx, id, true);
  if (ev.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'L’événement n’est pas en attente de validation.');
  if (ev.idOperation == null) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Événement repris d’Atlantis : annulez-le, puis préparez-le dans l’application.');
  }
  const etapes = await lireEtapes(tx, ev.idOperation);
  const { niveau } = await controlerValideur(tx, idUtilisateur, ev.saisiPar, etapes, 'préparation');
  const dernier = !etapes.some((x) => x.statut === 'EN_ATTENTE' && x.niveau > niveau);

  let bilan: Bilan | null = null;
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
  const designation = `${CONFIG[ev.type].designation} ${ev.numero}`;
  if (dernier) await annoncerIssue(tx, auteur, OBJET, id, ev.idOperation, 'VALIDEE', { designation });
  else await annoncerEtape(tx, auteur, OBJET, id, ev.idOperation, designation);
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'EVENEMENT_VALEUR_VALIDE' : 'EVENEMENT_VALEUR_NIVEAU_VALIDE', entite: 'tenue.evenement_valeur',
    idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: ev.numero, type: ev.type, niveau, ...(bilan ?? {}) },
  });
  return { id, numero: ev.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau, ...(bilan ? { bilan } : {}) };
}

interface Bilan { operations: number; brut: number; retenue: number; net: number; titres: number }

interface LigneAValider {
  id: number; idCompteTitre: number; compte: string; statutCompte: string; idCompteEspeces: number | null; idTiers: number | null;
  resident: boolean | null; quantiteAvant: number; amortie: number; attribuee: number; brut: number; retenue: number; net: number;
  position: number;
}

/** RGM-062 : en une transaction, tous les porteurs reçoivent leur opération, leurs mouvements et leur pièce. */
async function comptabiliser(tx: sql.Transaction, auteur: Auteur, seance: { id: number; dateSeance: string }, ev: Evenement): Promise<Bilan> {
  const e = await ecart(tx, ev.id);
  if (e !== 0) {
    throw new ErreurMetier(422, 'EVENEMENT_DESEQUILIBRE',
      `La répartition n’est pas égale au montant reçu de l’émetteur (RGM-061) : écart de ${fcfa(e)}. Corrigez le montant reçu.`);
  }
  const titre = await lireTitre(tx, ev.idTitre);
  const tresorerie = ev.idBanque != null ? await compteDeLaBanque(tx, ev.idBanque, seance.dateSeance) : null;
  if (ev.idBanque != null && tresorerie == null) {
    throw new ErreurMetier(409, 'BANQUE_SANS_COMPTE_GENERAL', 'La banque de l’événement n’est plus reliée à un compte de trésorerie.');
  }
  const r = await requete(tx).input('id', sql.BigInt, ev.id).input('titre', sql.BigInt, ev.idTitre).query(`
    SELECT CAST(d.id AS INT) AS id, CAST(d.id_compte_titre AS INT) AS idCompteTitre, ct.numero AS compte, ct.statut AS statutCompte,
           CAST(ce.id AS INT) AS idCompteEspeces, CAST(t.id AS INT) AS idTiers, c.resident,
           d.quantite_avant AS quantiteAvant, ISNULL(d.quantite_amortie, 0) AS amortie, ISNULL(d.quantite_attribuee, 0) AS attribuee,
           ISNULL(d.montant_brut, 0) AS brut, ISNULL(d.total_frais, 0) AS retenue, ISNULL(d.montant_net, 0) AS net,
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
    ...x, quantiteAvant: Number(x.quantiteAvant), amortie: Number(x.amortie), attribuee: Number(x.attribuee), brut: Number(x.brut),
    retenue: Number(x.retenue), net: Number(x.net), position: Number(x.position),
  })) as LigneAValider[];

  const cfg = CONFIG[ev.type];
  const bilan: Bilan = { operations: 0, brut: 0, retenue: 0, net: 0, titres: 0 };
  for (const x of lignes) {
    const especes = x.net > 0;
    const titres = ev.type === 'REMBOURSEMENT_BON' ? x.amortie : x.attribuee;
    if (!especes && titres <= 0) {
      await requete(tx).input('d', sql.BigInt, x.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.evenement_valeur_detail SET statut = N'VALIDE', sans_flux_financier = 1, modifie_le = SYSUTCDATETIME(),
               modifie_par = @auteur WHERE id = @d`);
      continue;
    }
    if (x.statutCompte === 'CLOTURE') {
      throw new ErreurMetier(409, 'COMPTE_INDISPONIBLE', `Le compte ${x.compte} est clôturé : il ne peut plus recevoir cet événement.`);
    }
    if (especes && x.idCompteEspeces == null) throw new ErreurMetier(409, 'COMPTE_ESPECES_INCONNU', `Le compte ${x.compte} n’a pas de compte espèces en XAF.`);
    if (ev.type === 'REMBOURSEMENT_BON' && x.amortie > x.position) {
      throw new ErreurMetier(409, 'POSITION_INSUFFISANTE',
        `Le compte ${x.compte} ne détient plus que ${x.position.toLocaleString('fr-FR')} ${titre.code} sur ${x.amortie.toLocaleString('fr-FR')} à rembourser.`);
    }

    const numero = await prochainNumero(tx, PREFIXE_OPERATION, Number(seance.dateSeance.slice(0, 4)), auteur.login);
    const libelle = ev.libelle ?? libelleParDefaut(ev.type, titre, {} as Parametres);
    const prix = ev.type === 'REMBOURSEMENT_BON' ? titre.valeurNominale : titres > 0 ? 0 : null;
    const ins = await requete(tx)
      .input('numero', sql.NVarChar(64), numero)
      .input('type', sql.NVarChar(64), cfg.operation)
      .input('seance', sql.BigInt, seance.id)
      .input('d', sql.Date, seance.dateSeance)
      .input('dv', sql.Date, ev.dateValeur)
      .input('libelle', sql.NVarChar(255), libelle.slice(0, 255))
      .input('reference', sql.NVarChar(64), ev.numero)
      .input('ct', sql.BigInt, x.idCompteTitre)
      .input('ce', sql.BigInt, especes ? x.idCompteEspeces : null)
      .input('titre', sql.BigInt, ev.idTitre)
      .input('q', sql.Decimal(18, 6), titres > 0 ? titres : x.quantiteAvant)
      .input('prix', sql.Decimal(18, 6), prix)
      .input('brut', sql.Decimal(18, 4), x.brut)
      .input('frais', sql.Decimal(18, 4), x.retenue)
      .input('net', sql.Decimal(18, 4), x.net)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        DECLARE @ins TABLE (id BIGINT);
        INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle, reference,
                                     id_compte_titre, id_compte_especes, id_titre, quantite, prix, montant_brut, total_frais, montant_net,
                                     canal, cree_par)
        OUTPUT INSERTED.id INTO @ins
        SELECT @numero, t.id, @seance, @d, @dv, N'VALIDEE', @libelle, @reference, @ct, @ce, @titre, @q, @prix, @brut, @frais, @net,
               N'GUICHET', @auteur
        FROM referentiel.type_operation t WHERE t.code = @type;
        SELECT CAST(id AS INT) AS id FROM @ins`);
    if (!ins.recordset.length) throw new ErreurMetier(409, 'TYPE_OPERATION_ABSENT', `Le type d’opération ${cfg.operation} n’est pas installé.`);
    const idOp = Number(ins.recordset[0]!.id);

    let cmpAvant: number | null = null;
    let cmpApres: number | null = null;
    if (titres > 0) {
      const sens = ev.type === 'REMBOURSEMENT_BON' ? 'DEBIT' : 'CREDIT';
      cmpAvant = await lireCmp(tx, x.idCompteTitre, ev.idTitre);
      await requete(tx).input('op', sql.BigInt, idOp).input('seance', sql.BigInt, seance.id).input('ct', sql.BigInt, x.idCompteTitre)
        .input('titre', sql.BigInt, ev.idTitre).input('sens', sql.NVarChar(8), sens).input('q', sql.Decimal(18, 6), titres)
        .input('prix', sql.Decimal(18, 6), prix).input('dv', sql.Date, ev.dateValeur).input('auteur', sql.NVarChar(128), auteur.login).query(`
          INSERT INTO tenue.mouvement_titre (id_operation, id_seance, id_compte_titre, id_titre, sens, quantite, prix_unitaire, date_valeur, cree_par)
          VALUES (@op, @seance, @ct, @titre, @sens, @q, @prix, @dv, @auteur)`);
      await recalculerPosition(tx, x.idCompteTitre, ev.idTitre);
      await appliquerPrixRevient(tx, x.idCompteTitre, ev.idTitre, { sens, quantite: titres, prix });
      cmpApres = await lireCmp(tx, x.idCompteTitre, ev.idTitre);
    }

    if (especes) {
      const mouvements = [
        { sens: 'CREDIT', montant: x.brut, composante: ev.type === 'ATTRIBUTION_GRATUITE' ? 'ROMPU' : 'PRINCIPAL' },
        { sens: 'DEBIT', montant: x.retenue, composante: 'IRCM' },
      ].filter((m) => m.montant > 0);
      for (const m of mouvements) {
        await requete(tx).input('op', sql.BigInt, idOp).input('seance', sql.BigInt, seance.id).input('ce', sql.BigInt, x.idCompteEspeces)
          .input('sens', sql.NVarChar(8), m.sens).input('m', sql.Decimal(18, 4), m.montant).input('dv', sql.Date, ev.dateValeur)
          .input('composante', sql.NVarChar(32), m.composante).input('auteur', sql.NVarChar(128), auteur.login).query(`
            INSERT INTO tenue.mouvement_especes (id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, composante, cree_par)
            VALUES (@op, @seance, @ce, @sens, @m, @dv, @composante, @auteur)`);
      }
      if (x.retenue > 0) {
        await requete(tx).input('op', sql.BigInt, idOp).input('base', sql.Decimal(18, 4), x.brut)
          .input('taux', sql.Decimal(12, 6), x.brut > 0 ? Math.round((x.retenue / x.brut) * 1e8) / 1e6 : null)
          .input('m', sql.Decimal(18, 4), x.retenue).input('auteur', sql.NVarChar(128), auteur.login).query(`
            INSERT INTO tenue.operation_frais (id_operation, nature_frais, base, taux, montant, cree_par)
            VALUES (@op, N'IRCM', @base, @taux, @m, @auteur)`);
      }
      await recalculerSoldeEspeces(tx, x.idCompteEspeces!);
      await genererPieceOperation(tx, auteur, {
        idOperation: idOp,
        codeTypeOperation: cfg.operation,
        dateEcriture: seance.dateSeance,
        montants: { TRESORERIE: x.brut, PRINCIPAL: x.net, IRCM: x.retenue, COMMISSION: 0 },
        idTiers: x.idTiers,
        nonResident: x.resident === false,
        idCompteTresorerie: tresorerie,
        libelle: `${numero} ${libelle}`,
        numeroPiece: ev.numero,
        reference: numero,
      });
    }

    await requete(tx).input('d', sql.BigInt, x.id).input('op', sql.BigInt, idOp).input('avant', sql.Decimal(18, 6), cmpAvant)
      .input('apres', sql.Decimal(18, 6), cmpApres).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.evenement_valeur_detail
        SET statut = N'VALIDE', id_operation = @op, cmp_avant = @avant, cmp_apres = @apres, rompu_paye = CASE WHEN montant_rompu > 0 THEN 1 ELSE 0 END,
            modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id = @d`);
    bilan.operations += 1;
    bilan.brut += x.brut;
    bilan.retenue += x.retenue;
    bilan.net += x.net;
    bilan.titres += titres;
  }

  if (ev.type === 'FRACTIONNEMENT' && titre.valeurNominale != null && ev.coefficient) {
    await requete(tx).input('t', sql.BigInt, ev.idTitre).input('vn', sql.Decimal(18, 6), titre.valeurNominale / ev.coefficient)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE referentiel.titre SET valeur_nominale = @vn, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @t`);
  }
  return bilan;
}

async function lireCmp(ex: Executant, idCompteTitre: number, idTitre: number) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).input('titre', sql.BigInt, idTitre).query(`
    SELECT cmp FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @titre`);
  return nombre(r.recordset[0]?.cmp);
}

/** Rejet motivé : l'événement revient à son auteur, qui le corrige ou l'annule (EXF-021). */
export async function rejeter(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const ev = await lireEvenement(tx, id, true);
  if (ev.statut !== 'EN_ATTENTE' || ev.idOperation == null) {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'L’événement n’est pas en attente de validation.');
  }
  const { niveau } = await controlerValideur(tx, idUtilisateur, ev.saisiPar, await lireEtapes(tx, ev.idOperation), 'préparation');
  await requete(tx).input('op', sql.BigInt, ev.idOperation).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'REJETEE', valide_par = @u, valide_le = SYSUTCDATETIME(), motif = @motif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      UPDATE tenue.operation SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;`);
  await annoncerIssue(tx, auteur, OBJET, id, ev.idOperation, 'REJETEE', { motif, designation: `${CONFIG[ev.type].designation} ${ev.numero}` });
  await auditer(tx, {
    idUtilisateur, action: 'EVENEMENT_VALEUR_REJETE', entite: 'tenue.evenement_valeur', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: ev.numero, niveau, motif },
  });
  return { id, numero: ev.numero, statut: 'REJETEE' as const };
}

/** Annulation motivée : par son auteur, d'un événement rejeté ou en attente sans validation ; ou d'un événement repris en attente. */
export async function annuler(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const ev = await lireEvenement(tx, id, true);
  if (ev.statut !== 'EN_ATTENTE' && ev.statut !== 'REJETEE') {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seul un événement en attente ou rejeté s’annule.');
  }
  if (ev.idOperation != null) {
    exigerAuteur(ev, auteur);
    if (ev.statut === 'EN_ATTENTE' && (await lireEtapes(tx, ev.idOperation)).some((x) => x.statut === 'VALIDEE')) {
      throw new ErreurMetier(409, 'ANNULATION_INTERDITE', 'Un événement déjà validé en partie ne s’annule pas.');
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
    idUtilisateur, action: 'EVENEMENT_VALEUR_ANNULE', entite: 'tenue.evenement_valeur', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: ev.numero, motif, repris: ev.repris },
  });
  return { id, numero: ev.numero, statut: 'ANNULEE' as const };
}
