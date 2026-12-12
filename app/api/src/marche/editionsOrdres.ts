import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { versCsv, type Colonne } from '../noyau/csv.js';
import { montantEnLettres } from '../noyau/lettres.js';
import { jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { lireFrais, pieceDe } from './operations.js';

/**
 * Éditions du marché secondaire (EXF-160, EXF-164) : avis d'opéré et bordereau de règlement-livraison d'une transaction
 * dénouée, fiche de demande d'ordre, carnet d'ordres (anonyme ou nominatif) et liste des ordres exécutés. Les documents
 * remis au client suivent la règle du reçu de caisse : l'aperçu ne laisse pas de trace, chaque tirage est inscrit au
 * journal d'audit, le premier est l'original, les suivants des duplicatas. Les listes sont tracées avec leurs critères.
 */

export const LIGNES_MAX = 5000;

const nombre = (v: unknown) => (v == null ? null : Number(v));
const texte = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Adresse et téléphone du titulaire, comme sur le reçu de caisse. */
const COORDONNEES = `
  (SELECT TOP (1) CONCAT_WS(N', ', NULLIF(a.adresse, N''), lo.libelle, pa.libelle)
   FROM referentiel.tiers_adresse a
   LEFT JOIN referentiel.localite lo ON lo.id = a.id_localite
   LEFT JOIN referentiel.pays pa ON pa.id = a.id_pays
   WHERE a.id_tiers = t.id
   ORDER BY CASE a.type_adresse WHEN N'POSTALE' THEN 0 WHEN N'GEOGRAPHIQUE' THEN 1 ELSE 2 END, a.id) AS adresse,
  (SELECT STRING_AGG(x.valeur, N' / ') FROM (
     SELECT TOP (2) tc.valeur FROM referentiel.tiers_contact tc
     WHERE tc.id_tiers = t.id AND tc.type_contact IN (N'MOBILE', N'FIXE')
     ORDER BY tc.principal DESC, tc.rang, tc.id) x) AS telephone`;

const tirages = (entite: string, id: string) => `(SELECT COUNT(*) FROM securite.evenement_audit j
  WHERE j.entite = N'${entite}' AND j.id_entite = ${id} AND j.action = @action)`;

async function tracerTirage(ex: Executant, tireur: Auteur, action: string, entite: string, id: number, detail: Record<string, unknown>) {
  await auditer(ex, { idUtilisateur: tireur.id, idConnexion: tireur.idConnexion, action, entite, idEntite: id, detail });
}

// ---------------------------------------------------------------------------------------------------------------
// Avis d'opéré et bordereau de règlement-livraison

export const DOCUMENTS_TRANSACTION = ['AVIS_OPERE', 'BORDEREAU_RL'] as const;
export type DocumentTransaction = (typeof DOCUMENTS_TRANSACTION)[number];

const ACTION_DOCUMENT: Record<DocumentTransaction, string> = {
  AVIS_OPERE: 'AVIS_OPERE_EDITE',
  BORDEREAU_RL: 'BORDEREAU_RL_EDITE',
};

/**
 * Document d'une transaction de bourse dénouée. Avis d'opéré : ce que le client a acheté ou vendu, à quel cours, avec
 * quels frais, pour quel net. Bordereau de règlement-livraison (DVP) : titres livrés contre espèces, à la date de
 * règlement, entre la société et sa contrepartie, avec le compte du client chez le dépositaire central.
 */
export async function documentTransaction(ex: Executant, tireur: Auteur | null, l: Lecteur, id: number, modele: DocumentTransaction) {
  const action = ACTION_DOCUMENT[modele];
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).input('action', sql.NVarChar(64), action).query(`
    SELECT CAST(op.id AS INT) AS id, op.numero, op.statut, ty.code AS type, op.libelle,
           ${jour('op.date_operation', 'dateOperation')}, ${jour('op.date_valeur', 'dateValeur')},
           ${jour('COALESCE(e.date_execution, op.date_effet, op.date_operation)', 'dateExecution')},
           CONVERT(CHAR(5), COALESCE(e.heure_execution, tt.heure_transaction), 108) AS heureExecution,
           op.quantite, op.prix AS cours, op.montant_brut AS brut, ISNULL(op.interets_courus, 0) AS interets,
           ISNULL(op.total_frais, 0) AS frais, op.montant_net AS net, tt.sens, tt.coupon_couru AS couponCouru,
           tt.cours_pourcentage AS coursPourcentage,
           e.reference_marche AS referenceExecution, COALESCE(e.contrepartie, sc.raison_sociale) AS contrepartie,
           o.numero AS ordre, o.reference AS referenceOrdre, o.reference_marche AS referenceMarcheOrdre, o.type_ordre AS typeOrdre,
           tyo.libelle AS typeOrdreLibelle, o.cours_limite AS coursLimite, o.quantite AS quantiteOrdre,
           ${jour('o.date_reception', 'dateReception')}, CONVERT(CHAR(5), o.heure_reception, 108) AS heureReception,
           ct.numero AS compte, ct.intitule, ag.libelle AS agence, ce.numero AS compteEspeces,
           cd.libelle AS compteDepositaire, cd.reference_compte AS referenceDepositaire,
           t.nom_ou_raison_sociale AS client, c.numero_client AS numeroClient,
           ti.code AS titre, ti.code_isin AS isin, ti.libelle AS titreLibelle, ti.type_titre AS typeTitre,
           ti.valeur_nominale AS nominal, m.libelle AS marche,
           COALESCE(sd.sigle, sd.raison_sociale) AS depositaireCentral,
           (SELECT TOP (1) CONCAT(u.prenom, N' ', u.nom) FROM tenue.etape_validation ev
            JOIN securite.utilisateur u ON u.id = ev.valide_par
            WHERE ev.id_operation = op.id AND ev.statut = N'VALIDEE' ORDER BY ev.niveau DESC) AS validePar,
           (SELECT TOP (1) CONVERT(CHAR(19), ev.valide_le, 126) FROM tenue.etape_validation ev
            WHERE ev.id_operation = op.id AND ev.statut = N'VALIDEE' ORDER BY ev.niveau DESC) AS valideLe,
           CAST(CASE WHEN o.legacy_id_atlantis IS NULL THEN 0 ELSE 1 END AS BIT) AS repris,
           ${COORDONNEES},
           ${tirages('tenue.operation', 'op.id')} AS tirages
    FROM tenue.operation op
    JOIN referentiel.type_operation ty ON ty.id = op.id_type_operation
    JOIN marche.transaction_titre tt ON tt.id_operation = op.id AND tt.type_transaction = N'BOURSE'
    LEFT JOIN marche.execution e ON e.id = tt.id_execution
    LEFT JOIN marche.ordre o ON o.id = e.id_ordre
    LEFT JOIN referentiel.liste_valeur tyo ON tyo.code_domaine = N'TYPE_ORDRE' AND tyo.code = o.type_ordre
    LEFT JOIN referentiel.societe sc ON sc.id = tt.id_societe_contrepartie
    JOIN tenue.compte_titre ct ON ct.id = op.id_compte_titre
    LEFT JOIN referentiel.agence ag ON ag.id = ct.id_agence
    LEFT JOIN tenue.compte_especes ce ON ce.id = op.id_compte_especes
    LEFT JOIN tenue.compte_depositaire cd ON cd.id = ct.id_compte_depositaire
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    JOIN referentiel.titre ti ON ti.id = op.id_titre
    LEFT JOIN referentiel.marche m ON m.id = ti.id_marche
    LEFT JOIN referentiel.societe sd ON sd.id = ti.id_societe_depositaire
    WHERE op.id = @id AND ${compteVisible('ct')}`);
  const x = r.recordset[0];
  if (!x) throw new ErreurMetier(404, 'TRANSACTION_INCONNUE', 'Transaction introuvable.');
  if (x.statut !== 'VALIDEE') {
    throw new ErreurMetier(409, 'DOCUMENT_INDISPONIBLE',
      'L’avis d’opéré et le bordereau s’éditent une fois la transaction dénouée : avant, ni les titres ni les espèces n’ont bougé.');
  }
  const exemplaire = Number(x.tirages) + 1;
  if (tireur) await tracerTirage(ex, tireur, action, 'tenue.operation', id, { numero: x.numero, modele, exemplaire });

  const achat = x.sens === 'ACHAT';
  const brut = Number(x.brut);
  const interets = Number(x.interets);
  const net = Number(x.net);
  return {
    modele,
    exemplaire,
    duplicata: exemplaire > 1,
    transaction: {
      id: x.id as number, numero: x.numero as string, sens: x.sens as 'ACHAT' | 'VENTE', libelle: texte(x.libelle),
      dateOperation: x.dateOperation as string, dateExecution: x.dateExecution as string, heureExecution: texte(x.heureExecution),
      // Achat : titres reçus au règlement, espèces débitées à la négociation ; vente : les deux au règlement (comme au dénouement).
      dateReglementTitres: x.dateValeur as string,
      dateReglementEspeces: achat ? x.dateExecution as string : x.dateValeur as string,
      quantite: Number(x.quantite), cours: Number(x.cours), coursPourcentage: nombre(x.coursPourcentage),
      couponCouru: nombre(x.couponCouru), brut, interets, frais: Number(x.frais), net,
      // Montant échangé avec le marché contre les titres : le brut et le coupon couru, hors frais du client (Q-70).
      montantReglement: brut + interets,
      netEnLettres: montantEnLettres(net),
      referenceExecution: texte(x.referenceExecution), contrepartie: texte(x.contrepartie),
      validePar: texte(x.validePar), valideLe: texte(x.valideLe), repris: Boolean(x.repris),
    },
    ordre: x.ordre
      ? {
          numero: x.ordre as string, reference: texte(x.referenceOrdre), referenceMarche: texte(x.referenceMarcheOrdre),
          typeOrdre: texte(x.typeOrdreLibelle) ?? texte(x.typeOrdre), coursLimite: nombre(x.coursLimite), quantite: nombre(x.quantiteOrdre),
          dateReception: texte(x.dateReception), heureReception: texte(x.heureReception),
        }
      : null,
    titulaire: {
      client: texte(x.client), numeroClient: texte(x.numeroClient), compte: x.compte as string, intitule: texte(x.intitule),
      agence: texte(x.agence), compteEspeces: texte(x.compteEspeces), adresse: texte(x.adresse), telephone: texte(x.telephone),
      compteDepositaire: texte(x.compteDepositaire), referenceDepositaire: texte(x.referenceDepositaire),
    },
    titre: {
      code: x.titre as string, isin: texte(x.isin), libelle: x.titreLibelle as string, typeTitre: x.typeTitre as string,
      nominal: nombre(x.nominal), marche: texte(x.marche), depositaireCentral: texte(x.depositaireCentral),
    },
    frais: await lireFrais(ex, id),
    piece: await pieceDe(ex, id),
  };
}

export type DocumentTransactionEdite = Awaited<ReturnType<typeof documentTransaction>>;

// ---------------------------------------------------------------------------------------------------------------
// Fiche de demande d'ordre

const FICHE_ORDRE_EDITEE = 'FICHE_ORDRE_EDITEE';

/**
 * Fiche de demande d'ordre : l'ordre tel que reçu (sens, titre, quantité, conditions, validité, réception), son montant
 * estimé, à signer par le client et par la personne qui l'a reçu. Elle s'édite à tout moment de la vie de l'ordre.
 */
export async function ficheDemandeOrdre(ex: Executant, tireur: Auteur | null, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).input('action', sql.NVarChar(64), FICHE_ORDRE_EDITEE).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, o.reference, o.statut, o.sens, o.type_ordre AS typeOrdre, tyo.libelle AS typeOrdreLibelle,
           o.validite, vo.libelle AS validiteLibelle, ${jour('o.date_validite', 'dateValidite')}, o.tout_ou_rien AS toutOuRien,
           o.quantite, o.quantite_min AS quantiteMin, o.cours_limite AS coursLimite, o.cours_reference AS coursReference,
           o.taux_courtage AS tauxCourtage, o.montant_estime AS montantEstime,
           ${jour('o.date_reception', 'dateReception')}, CONVERT(CHAR(5), o.heure_reception, 108) AS heureReception,
           o.canal_reception AS canal, can.libelle AS canalLibelle, o.observation, o.cree_par AS saisiPar,
           LTRIM(CONCAT(us.prenom, N' ', us.nom)) AS saisiParNom, ${jour('s.date_seance', 'dateSeance')},
           ct.numero AS compte, ct.intitule, ag.libelle AS agence, ce.numero AS compteEspeces,
           t.nom_ou_raison_sociale AS client, c.numero_client AS numeroClient,
           ti.code AS titre, ti.code_isin AS isin, ti.libelle AS titreLibelle, ti.type_titre AS typeTitre, m.libelle AS marche,
           CAST(CASE WHEN o.legacy_id_atlantis IS NULL THEN 0 ELSE 1 END AS BIT) AS repris,
           ${COORDONNEES},
           ${tirages('marche.ordre', 'o.id')} AS tirages
    FROM marche.ordre o
    JOIN tenue.seance s ON s.id = o.id_seance
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    LEFT JOIN referentiel.agence ag ON ag.id = ct.id_agence
    LEFT JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    JOIN referentiel.titre ti ON ti.id = o.id_titre
    LEFT JOIN referentiel.marche m ON m.id = ti.id_marche
    LEFT JOIN securite.utilisateur us ON us.login = o.cree_par
    LEFT JOIN referentiel.liste_valeur tyo ON tyo.code_domaine = N'TYPE_ORDRE' AND tyo.code = o.type_ordre
    LEFT JOIN referentiel.liste_valeur vo ON vo.code_domaine = N'VALIDITE_ORDRE' AND vo.code = o.validite
    LEFT JOIN referentiel.liste_valeur can ON can.code_domaine = N'MODE_RECEPTION' AND can.code = o.canal_reception
    WHERE o.id = @id AND ${compteVisible('ct')}`);
  const x = r.recordset[0];
  if (!x) throw new ErreurMetier(404, 'ORDRE_INCONNU', 'Ordre introuvable.');
  const exemplaire = Number(x.tirages) + 1;
  if (tireur) await tracerTirage(ex, tireur, FICHE_ORDRE_EDITEE, 'marche.ordre', id, { numero: x.numero, exemplaire });
  return {
    exemplaire,
    duplicata: exemplaire > 1,
    ordre: {
      id: x.id as number, numero: x.numero as string, reference: texte(x.reference), statut: x.statut as string,
      sens: x.sens as 'ACHAT' | 'VENTE', typeOrdre: texte(x.typeOrdreLibelle) ?? (x.typeOrdre as string),
      validite: texte(x.validiteLibelle) ?? texte(x.validite), codeValidite: texte(x.validite), dateValidite: texte(x.dateValidite),
      toutOuRien: Boolean(x.toutOuRien), quantite: Number(x.quantite), quantiteMin: nombre(x.quantiteMin),
      coursLimite: nombre(x.coursLimite), coursReference: nombre(x.coursReference), tauxCourtage: nombre(x.tauxCourtage),
      montantEstime: nombre(x.montantEstime), dateReception: texte(x.dateReception) ?? (x.dateSeance as string),
      heureReception: texte(x.heureReception), canal: texte(x.canalLibelle) ?? texte(x.canal), observation: texte(x.observation),
      saisiPar: texte(x.saisiParNom) ?? (x.saisiPar as string), repris: Boolean(x.repris),
    },
    titulaire: {
      client: texte(x.client), numeroClient: texte(x.numeroClient), compte: x.compte as string, intitule: texte(x.intitule),
      agence: texte(x.agence), compteEspeces: texte(x.compteEspeces), adresse: texte(x.adresse), telephone: texte(x.telephone),
    },
    titre: { code: x.titre as string, isin: texte(x.isin), libelle: x.titreLibelle as string, typeTitre: x.typeTitre as string, marche: texte(x.marche) },
  };
}

export type FicheDemandeOrdre = Awaited<ReturnType<typeof ficheDemandeOrdre>>;

// ---------------------------------------------------------------------------------------------------------------
// Carnet d'ordres et ordres exécutés

export interface Periode {
  du: string;
  au: string;
}

/** EN_COURS : ordres encore vivants (à valider, à transmettre, au marché) ; TOUS : y compris les ordres terminés. */
export const ETATS_CARNET = ['EN_COURS', 'TOUS'] as const;
export type EtatCarnet = (typeof ETATS_CARNET)[number];
const STATUTS_EN_COURS = ['SAISI', 'REJETE', 'VALIDE', 'TRANSMIS', 'PARTIEL'];

export interface CriteresCarnet extends Periode {
  etat: EtatCarnet;
  nominatif: boolean;
}

const plafonner = <T>(lignes: T[], quoi: string) => {
  if (lignes.length > LIGNES_MAX) {
    throw new ErreurMetier(400, 'EDITION_TROP_LONGUE', `Plus de ${LIGNES_MAX} ${quoi} sur la période : réduisez-la.`);
  }
  return lignes;
};

/**
 * Carnet d'ordres (EXD-011) : ordres reçus sur la période, rangés par titre puis par sens et par cours limite. Le
 * carnet nominatif porte le compte et le client ; l'autre ne les montre pas, pour être communiqué hors du back office.
 */
export async function carnetOrdres(ex: Executant, l: Lecteur, c: CriteresCarnet) {
  const r = await avecLecteur(requete(ex), l)
    .input('du', sql.Date, c.du).input('au', sql.Date, c.au)
    .input('statuts', sql.NVarChar(200), c.etat === 'EN_COURS' ? STATUTS_EN_COURS.join(',') : null)
    .input('n', sql.Int, LIGNES_MAX + 1).query(`
      SELECT TOP (@n) CAST(o.id AS INT) AS id, o.numero, o.statut, o.statut_marche AS statutMarche, o.sens,
             o.type_ordre AS typeOrdre, tyo.libelle AS typeOrdreLibelle, o.validite, ${jour('o.date_validite', 'dateValidite')},
             ${jour('COALESCE(o.date_reception, s.date_seance)', 'dateReception')}, CONVERT(CHAR(5), o.heure_reception, 108) AS heureReception,
             o.quantite, o.quantite_executee AS quantiteExecutee, o.quantite_restante AS quantiteRestante,
             o.cours_limite AS coursLimite, o.montant_estime AS montantEstime, o.canal_reception AS canal, can.libelle AS canalLibelle,
             o.mode_transmission AS modeTransmission, ct.numero AS compte, t.nom_ou_raison_sociale AS client,
             ti.code AS titre, ti.libelle AS titreLibelle
      FROM marche.ordre o
      JOIN tenue.seance s ON s.id = o.id_seance
      JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      JOIN referentiel.titre ti ON ti.id = o.id_titre
      LEFT JOIN referentiel.liste_valeur tyo ON tyo.code_domaine = N'TYPE_ORDRE' AND tyo.code = o.type_ordre
      LEFT JOIN referentiel.liste_valeur can ON can.code_domaine = N'MODE_RECEPTION' AND can.code = o.canal_reception
      WHERE COALESCE(o.date_reception, s.date_seance) BETWEEN @du AND @au
        AND (@statuts IS NULL OR o.statut IN (SELECT value FROM STRING_SPLIT(@statuts, ',')))
        AND ${compteVisible('ct')}
      ORDER BY ti.code, o.sens,
               CASE WHEN o.sens = N'ACHAT' THEN -ISNULL(o.cours_limite, 1e18) ELSE ISNULL(o.cours_limite, 0) END,
               COALESCE(o.date_reception, s.date_seance), o.heure_reception, o.numero`);
  const lignes = plafonner(r.recordset.map((x) => ({
    id: x.id as number, numero: x.numero as string, statut: x.statut as string, statutMarche: texte(x.statutMarche),
    sens: x.sens as 'ACHAT' | 'VENTE', typeOrdre: texte(x.typeOrdreLibelle) ?? (x.typeOrdre as string), validite: texte(x.validite),
    dateValidite: texte(x.dateValidite), dateReception: x.dateReception as string, heureReception: texte(x.heureReception),
    quantite: Number(x.quantite), quantiteExecutee: Number(x.quantiteExecutee), quantiteRestante: Number(x.quantiteRestante),
    coursLimite: nombre(x.coursLimite), montantEstime: nombre(x.montantEstime), canal: texte(x.canalLibelle) ?? texte(x.canal),
    modeTransmission: texte(x.modeTransmission), titre: x.titre as string, titreLibelle: x.titreLibelle as string,
    ...(c.nominatif ? { compte: x.compte as string, client: texte(x.client) } : {}),
  })), 'ordres');
  const total = (s: 'ACHAT' | 'VENTE') => lignes.filter((x) => x.sens === s).reduce((t, x) => t + x.quantite, 0);
  return {
    criteres: c,
    lignes,
    totaux: { nombre: lignes.length, titres: new Set(lignes.map((x) => x.titre)).size, quantiteAchat: total('ACHAT'), quantiteVente: total('VENTE') },
  };
}

/**
 * Ordres exécutés : chaque exécution reçue sur la période, avec sa transaction et l'état de son dénouement. Les
 * exécutions annulées n'y figurent pas.
 */
export async function ordresExecutes(ex: Executant, l: Lecteur, p: Periode) {
  const r = await avecLecteur(requete(ex), l)
    .input('du', sql.Date, p.du).input('au', sql.Date, p.au).input('n', sql.Int, LIGNES_MAX + 1).query(`
      SELECT TOP (@n) CAST(e.id AS INT) AS id, ${jour('e.date_execution', 'dateExecution')}, CONVERT(CHAR(5), e.heure_execution, 108) AS heure,
             e.reference_marche AS referenceExecution, e.contrepartie, o.numero AS ordre, o.sens,
             ct.numero AS compte, t.nom_ou_raison_sociale AS client, ti.code AS titre,
             e.quantite, e.cours, op.numero AS numeroTransaction, op.statut AS statutTransaction, ${jour('op.date_valeur', 'dateReglement')},
             op.montant_brut AS brut, ISNULL(op.interets_courus, 0) AS interets, ISNULL(op.total_frais, 0) AS frais, op.montant_net AS net
      FROM marche.execution e
      JOIN marche.ordre o ON o.id = e.id_ordre
      JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      JOIN referentiel.titre ti ON ti.id = o.id_titre
      LEFT JOIN tenue.operation op ON op.id = e.id_operation
      WHERE e.date_execution BETWEEN @du AND @au
        AND ISNULL(op.statut, N'') <> N'ANNULEE'
        AND ${compteVisible('ct')}
      ORDER BY e.date_execution, e.heure_execution, ti.code, o.numero, e.id`);
  const lignes = plafonner(r.recordset.map((x) => ({
    id: x.id as number, dateExecution: x.dateExecution as string, heure: texte(x.heure), referenceExecution: texte(x.referenceExecution),
    contrepartie: texte(x.contrepartie), ordre: x.ordre as string, sens: x.sens as 'ACHAT' | 'VENTE', compte: x.compte as string,
    client: texte(x.client), titre: x.titre as string, quantite: Number(x.quantite), cours: Number(x.cours),
    transaction: texte(x.numeroTransaction), statutTransaction: texte(x.statutTransaction), dateReglement: texte(x.dateReglement),
    brut: nombre(x.brut), interets: Number(x.interets), frais: Number(x.frais), net: nombre(x.net),
  })), 'exécutions');
  const somme = (s: 'ACHAT' | 'VENTE', f: (x: (typeof lignes)[number]) => number) =>
    lignes.filter((x) => x.sens === s).reduce((t, x) => t + f(x), 0);
  return {
    criteres: p,
    lignes,
    totaux: {
      nombre: lignes.length,
      achats: { nombre: lignes.filter((x) => x.sens === 'ACHAT').length, brut: somme('ACHAT', (x) => x.brut ?? 0), net: somme('ACHAT', (x) => x.net ?? 0) },
      ventes: { nombre: lignes.filter((x) => x.sens === 'VENTE').length, brut: somme('VENTE', (x) => x.brut ?? 0), net: somme('VENTE', (x) => x.net ?? 0) },
      frais: lignes.reduce((t, x) => t + x.frais, 0),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Traces et fichiers

export type NatureEdition = 'CARNET_ORDRES' | 'CARNET_ORDRES_NOMINATIF' | 'ORDRES_EXECUTES';

/** Liste imprimée (EDITER) ou exportée en CSV (EXPORTER), tracée avec ses critères et son nombre de lignes. */
export async function tracerEdition(ex: Executant, auteur: Auteur, nature: NatureEdition, format: 'ECRAN' | 'CSV',
  criteres: object, lignes: number) {
  await auditer(ex, {
    idUtilisateur: auteur.id,
    idConnexion: auteur.idConnexion,
    action: format === 'CSV' ? 'EXPORTER' : 'EDITER',
    entite: 'marche.ordre',
    detail: { edition: nature, ...criteres, lignes },
  });
}

type Carnet = Awaited<ReturnType<typeof carnetOrdres>>;
type LigneCarnet = Carnet['lignes'][number] & { compte?: string; client?: string | null };
const sensLisible = (s: string) => (s === 'ACHAT' ? 'Achat' : 'Vente');

const COLONNES_CARNET: Colonne<LigneCarnet>[] = [
  { titre: 'Titre', valeur: (x) => x.titre },
  { titre: 'Sens', valeur: (x) => sensLisible(x.sens) },
  { titre: 'N° ordre', valeur: (x) => x.numero },
  { titre: 'Réception', valeur: (x) => x.dateReception },
  { titre: 'Heure', valeur: (x) => x.heureReception },
  { titre: 'Type d’ordre', valeur: (x) => x.typeOrdre },
  { titre: 'Cours limite', valeur: (x) => x.coursLimite },
  { titre: 'Quantité', valeur: (x) => x.quantite },
  { titre: 'Exécutée', valeur: (x) => x.quantiteExecutee },
  { titre: 'Restante', valeur: (x) => x.quantiteRestante },
  { titre: 'Montant estimé', valeur: (x) => x.montantEstime },
  { titre: 'Validité', valeur: (x) => x.validite },
  { titre: 'Fin de validité', valeur: (x) => x.dateValidite },
  { titre: 'Origine', valeur: (x) => x.canal },
  { titre: 'État', valeur: (x) => x.statut },
  { titre: 'Statut BVMAC', valeur: (x) => x.statutMarche },
  { titre: 'Transmission', valeur: (x) => x.modeTransmission },
];

const COLONNES_NOMINATIVES: Colonne<LigneCarnet>[] = [
  { titre: 'Compte', valeur: (x) => x.compte },
  { titre: 'Client', valeur: (x) => x.client },
];

export const carnetEnCsv = (c: Carnet) =>
  versCsv(c.criteres.nominatif ? [...COLONNES_CARNET.slice(0, 3), ...COLONNES_NOMINATIVES, ...COLONNES_CARNET.slice(3)] : COLONNES_CARNET,
    c.lignes as LigneCarnet[]);

type Executes = Awaited<ReturnType<typeof ordresExecutes>>;
const COLONNES_EXECUTES: Colonne<Executes['lignes'][number]>[] = [
  { titre: 'Date d’exécution', valeur: (x) => x.dateExecution },
  { titre: 'Heure', valeur: (x) => x.heure },
  { titre: 'N° ordre', valeur: (x) => x.ordre },
  { titre: 'Référence d’exécution', valeur: (x) => x.referenceExecution },
  { titre: 'Sens', valeur: (x) => sensLisible(x.sens) },
  { titre: 'Titre', valeur: (x) => x.titre },
  { titre: 'Compte', valeur: (x) => x.compte },
  { titre: 'Client', valeur: (x) => x.client },
  { titre: 'Quantité', valeur: (x) => x.quantite },
  { titre: 'Cours', valeur: (x) => x.cours },
  { titre: 'Montant brut', valeur: (x) => x.brut },
  { titre: 'Coupon couru', valeur: (x) => x.interets },
  { titre: 'Frais', valeur: (x) => x.frais },
  { titre: 'Net', valeur: (x) => x.net },
  { titre: 'Transaction', valeur: (x) => x.transaction },
  { titre: 'État', valeur: (x) => x.statutTransaction },
  { titre: 'Règlement', valeur: (x) => x.dateReglement },
  { titre: 'Contrepartie', valeur: (x) => x.contrepartie },
];

export const executesEnCsv = (e: Executes) => versCsv(COLONNES_EXECUTES, e.lignes);
