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
import { fraisCommission, tauxTva, type LigneFrais } from './frais.js';
import { seanceOuverte } from './negociation.js';
import {
  annulable, annulerOperations, compteOperationnel, creerOperation, exigerPosition, exigerProvision, exigerUtilisateur, leverReservations,
  lireEtatOperation, lireFrais, marquerValidees, mouvementEspeces, pieceDe, possibiliteValidation, quantiteLisible, rejeterNiveau,
  reserverEspeces, reserverTitres, sommeFrais, validerNiveau, type Seance,
} from './operations.js';

/**
 * Nantissements (EXF-176, RGM-024, RGM-057, RGM-063) : des titres d'un client sont donnés en garantie à un
 * bénéficiaire (banque). À la saisie, ils sont réservés et les frais (commission de la société au barème
 * COM_NANTISSEMENT_SGI sur la valorisation, TVA, frais du dépositaire central) le sont sur le compte espèces. À la
 * validation, l'opération FNT passe les frais (pièce SC_FNT) et les titres deviennent nantis : un blocage d'origine
 * NANTISSEMENT, compté dans la quantité nantie de la position, que seule la mainlevée lève. Toute sortie qui
 * entamerait des titres nantis est refusée (ALR-033). La mainlevée est une opération FDT validée à son tour.
 */

const OBJET = 'NANTISSEMENT';
const PREFIXE = 'NAN';
const PREFIXE_OPERATION = 'NTS';
/** Blocage en vigueur : compté comme quantité nantie (tenue/caches.ts). */
const ORIGINE_NANTI = 'NANTISSEMENT';
/** Réservation pendant la validation : les titres ne sont pas encore nantis. */
const ORIGINE_ATTENTE = 'NANTISSEMENT_ATTENTE';
const ORIGINE_MAINLEVEE = 'MAINLEVEE';
const TOUS: Lecteur = { idUtilisateur: 0, voitSensibles: true };
/** Préavis de l'alerte d'échéance (ALR-035, RGM-063). */
export const PREAVIS_JOURS = 10;

export const ONGLETS = ['EN_ATTENTE', 'ACTIF', 'MAINLEVEE_EN_ATTENTE', 'LEVE', 'REJETE', 'ANNULE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const cleMainlevee = (id: number) => `FDT-NAN-${id}`;
const nombre = (v: unknown) => (v == null ? null : Number(v));

const ENTETE = `
  SELECT CAST(n.id AS INT) AS id, n.numero_instruction AS numero, n.statut, ${jour('n.date_operation', 'dateOperation')},
         ${jour('n.date_fin', 'dateFin')}, ${jour('n.date_mainlevee', 'dateMainlevee')}, n.motif, n.reference_depositaire AS referenceDepositaire,
         n.cree_par AS saisiPar, n.legacy_id_atlantis AS legacy,
         CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, t.nom_ou_raison_sociale AS client,
         CAST(cn.id AS INT) AS idCompteNantissement, cn.numero AS compteNantissement,
         CAST(so.id AS INT) AS idSocieteBeneficiaire, so.raison_sociale AS beneficiaire,
         CASE WHEN n.statut IN (N'ACTIF', N'MAINLEVEE_EN_ATTENTE') AND n.date_fin < CAST(GETDATE() AS DATE) THEN N'ALR-036'
              WHEN n.statut IN (N'ACTIF', N'MAINLEVEE_EN_ATTENTE') AND n.date_fin <= DATEADD(DAY, ${PREAVIS_JOURS}, CAST(GETDATE() AS DATE)) THEN N'ALR-035'
         END AS alerte,
         (SELECT COUNT(*) FROM marche.nantissement_ligne l WHERE l.id_nantissement = n.id) AS lignes,
         (SELECT ISNULL(SUM(l.valorisation), 0) FROM marche.nantissement_ligne l WHERE l.id_nantissement = n.id) AS valorisation
  FROM marche.nantissement n
  JOIN tenue.compte_titre ct ON ct.id = n.id_compte_titre
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
  LEFT JOIN tenue.compte_titre cn ON cn.id = n.id_compte_nantissement
  LEFT JOIN referentiel.societe so ON so.id = n.id_societe_beneficiaire`;

interface Entete {
  id: number; numero: string; statut: Onglet; dateOperation: string; dateFin: string | null; dateMainlevee: string | null; motif: string | null;
  referenceDepositaire: string | null; saisiPar: string; idCompteTitre: number; compte: string; client: string | null;
  idCompteNantissement: number | null; compteNantissement: string | null; idSocieteBeneficiaire: number | null; beneficiaire: string | null;
  alerte: 'ALR-035' | 'ALR-036' | null; lignes: number; valorisation: number; repris: boolean;
}

const versEntete = (x: Record<string, unknown>) => ({
  ...x, lignes: Number(x.lignes), valorisation: Number(x.valorisation), repris: x.legacy != null, legacy: undefined,
}) as unknown as Entete;

export async function lister(ex: Executant, l: Lecteur, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l).input('statut', sql.NVarChar(32), f.onglet).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${ENTETE}
      WHERE n.statut = @statut AND ${compteVisible('ct')}
        AND (@motif IS NULL OR n.numero_instruction LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR so.raison_sociale LIKE @motif ESCAPE N'\\'
             OR n.reference_depositaire LIKE @motif ESCAPE N'\\')
      ORDER BY CASE WHEN n.date_fin IS NULL THEN 1 ELSE 0 END, n.date_fin, n.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map(versEntete));
}

export async function compteurs(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT n.statut, COUNT(*) AS n FROM marche.nantissement n JOIN tenue.compte_titre ct ON ct.id = n.id_compte_titre
    WHERE ${compteVisible('ct')} GROUP BY n.statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((o) => [o, n[o] ?? 0])) as Record<Onglet, number>;
}

async function lireEntete(ex: Executant, l: Lecteur, id: number, verrou = false) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(
    `${ENTETE.replace('FROM marche.nantissement n', `FROM marche.nantissement n${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)}
     WHERE n.id = @id AND ${compteVisible('ct')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'NANTISSEMENT_INCONNU', 'Nantissement introuvable.');
  return versEntete(r.recordset[0]!);
}

interface LigneLue { id: number; idTitre: number; titre: string; titreLibelle: string; quantite: number; cours: number | null; valorisation: number }

async function lireLignes(ex: Executant, id: number) {
  const r = await requete(ex).input('n', sql.BigInt, id).query(`
    SELECT CAST(l.id AS INT) AS id, CAST(ti.id AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle, l.quantite, l.cours,
           ISNULL(l.valorisation, 0) AS valorisation
    FROM marche.nantissement_ligne l JOIN referentiel.titre ti ON ti.id = l.id_titre
    WHERE l.id_nantissement = @n ORDER BY l.id`);
  return r.recordset.map((x) => ({ ...x, quantite: Number(x.quantite), cours: nombre(x.cours), valorisation: Number(x.valorisation) })) as LigneLue[];
}

/** Opération FNT de la constitution (portée par chaque ligne) et opération FDT de la mainlevée en cours ou passée. */
async function operations(ex: Executant, id: number) {
  const r = await requete(ex).input('n', sql.BigInt, id).input('cle', sql.NVarChar(128), cleMainlevee(id)).query(`
    SELECT (SELECT TOP (1) CAST(id_operation AS INT) FROM marche.nantissement_ligne WHERE id_nantissement = @n AND id_operation IS NOT NULL) AS constitution,
           (SELECT TOP (1) CAST(id AS INT) FROM tenue.operation WHERE cle_idempotence = @cle) AS mainlevee`);
  return r.recordset[0] as { constitution: number | null; mainlevee: number | null };
}

export async function fiche(ex: Executant, l: Lecteur, id: number, login: string) {
  const n = await lireEntete(ex, l, id);
  const ops = await operations(ex, id);
  const enCours = n.statut === 'MAINLEVEE_EN_ATTENTE' ? ops.mainlevee : n.statut === 'EN_ATTENTE' ? ops.constitution : null;
  const op = enCours ? await lireEtatOperation(ex, enCours) : null;
  return {
    nantissement: n,
    lignes: await lireLignes(ex, id),
    frais: ops.constitution ? await lireFrais(ex, ops.constitution) : [],
    fraisMainlevee: ops.mainlevee ? await lireFrais(ex, ops.mainlevee) : [],
    etapes: op ? await etapesAffichees(ex, op.id) : ops.constitution ? await etapesAffichees(ex, ops.constitution) : [],
    validation: await possibiliteValidation(ex, l.idUtilisateur, op, 'nantissement'),
    pieces: [ops.constitution ? await pieceDe(ex, ops.constitution) : null, ops.mainlevee ? await pieceDe(ex, ops.mainlevee) : null].filter(Boolean),
    actions: {
      annuler: ['EN_ATTENTE', 'REJETE'].includes(n.statut) && ops.constitution != null && (await annulable(ex, ops.constitution)) && n.saisiPar === login,
      mainlevee: n.statut === 'ACTIF',
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Constitution

export interface SaisieNantissement {
  idCompteTitre: number;
  /** Compte de nantissement ouvert au nom du bénéficiaire (RGM-024), s'il existe. */
  idCompteNantissement: number | null;
  idSocieteBeneficiaire: number;
  dateFin: string | null;
  motif: string;
  referenceDepositaire: string | null;
  fraisDepositaire: number;
  lignes: { idTitre: number; quantite: number; cours: number | null }[];
}

async function coursDe(ex: Executant, idCompteTitre: number, idTitre: number) {
  const r = await requete(ex).input('ct', sql.BigInt, idCompteTitre).input('t', sql.BigInt, idTitre).query(`
    SELECT ti.code, ti.statut,
           (SELECT TOP 1 c.cours_cloture FROM referentiel.cours_titre c WHERE c.id_titre = ti.id AND c.valide = 1 AND c.cours_cloture > 0 ORDER BY c.id_seance DESC) AS cours,
           (SELECT p.cmp FROM tenue.position p WHERE p.id_compte_titre = @ct AND p.id_titre = ti.id) AS cmp
    FROM referentiel.titre ti WHERE ti.id = @t`);
  const t = r.recordset[0];
  if (!t) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  return { code: t.code as string, cours: nombre(t.cours) ?? nombre(t.cmp) };
}

const fraisDcu = (montant: number): LigneFrais[] => montant > 0
  ? [{ nature: 'DCU', idTypeCommission: null, libelle: 'Frais du dépositaire central', base: montant, taux: null, montant: arrondiFcfa(montant) }]
  : [];

/** Saisie : titres réservés (ALR-032, ALR-033) ; opération FNT en attente, ses frais réservés (ALR-021). */
export async function saisir(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieNantissement) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  if (!s.lignes.length) throw new ErreurMetier(400, 'LIGNES_ABSENTES', 'Un nantissement porte au moins une ligne de titres.');
  if (s.dateFin && s.dateFin < seance.dateSeance) throw new ErreurMetier(400, 'DATE_FIN_PASSEE', 'La date de fin du nantissement est déjà passée.');
  if (s.idCompteNantissement === s.idCompteTitre) throw new ErreurMetier(400, 'COMPTES_IDENTIQUES', 'Le compte de nantissement est distinct du compte nanti.');
  const compte = await compteOperationnel(tx, s.idCompteTitre);
  if (!compte.idCompteEspeces) throw new ErreurMetier(409, 'COMPTE_ESPECES_ABSENT', `Le compte ${compte.numero} n’a pas de compte espèces en francs CFA.`);
  const sit = await situationCompteTitre(tx, l, compte.id);

  const lignes = [];
  const titres = new Set<number>();
  for (const x of s.lignes) {
    if (titres.has(x.idTitre)) throw new ErreurMetier(400, 'TITRE_EN_DOUBLE', 'Un titre ne figure qu’une fois par nantissement.');
    titres.add(x.idTitre);
    const t = await coursDe(tx, compte.id, x.idTitre);
    await exigerPosition(tx, compte.id, x.idTitre, x.quantite, 'ce nantissement', t.code);
    const cours = x.cours ?? t.cours;
    if (!cours || cours <= 0) throw new ErreurMetier(400, 'COURS_REQUIS', `Indiquez le cours de ${t.code} : il valorise la garantie.`);
    lignes.push({ ...x, code: t.code, cours, valorisation: arrondiFcfa(cours * x.quantite) });
  }
  const valorisation = lignes.reduce((t, x) => t + x.valorisation, 0);
  const commission = await fraisCommission(tx, {
    code: 'COM_NANTISSEMENT_SGI', idCompteTitre: compte.id, base: valorisation, date: seance.dateSeance, quoi: 'ce nantissement',
  });
  const frais = [...commission.lignes, ...fraisDcu(s.fraisDepositaire)];
  const totalFrais = frais.reduce((t, f) => t + f.montant, 0);
  exigerProvision(totalFrais, sit.provision, 'les frais du nantissement');

  const numero = await prochainNumero(tx, PREFIXE, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx).input('numero', sql.NVarChar(128), numero).input('s', sql.BigInt, seance.id).input('d', sql.Date, seance.dateSeance)
    .input('ct', sql.BigInt, compte.id).input('cn', sql.BigInt, s.idCompteNantissement).input('so', sql.BigInt, s.idSocieteBeneficiaire)
    .input('fin', sql.Date, s.dateFin).input('motif', sql.NVarChar(1000), s.motif).input('ref', sql.NVarChar(128), s.referenceDepositaire)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.nantissement (numero_instruction, id_seance, date_operation, id_compte_titre, id_compte_nantissement, id_societe_beneficiaire,
                                       date_fin, motif, reference_depositaire, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@numero, @s, @d, @ct, @cn, @so, @fin, @motif, @ref, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  const op = await creerOperation(tx, auteur, {
    type: 'FNT', prefixe: PREFIXE_OPERATION, seance, dateValeur: seance.dateSeance, reference: numero, numeroPiece: s.referenceDepositaire,
    libelle: `Nantissement ${numero} : ${lignes.map((x) => `${quantiteLisible(x.quantite)} ${x.code}`).join(', ')}`,
    idCompteTitre: compte.id, idCompteEspeces: compte.idCompteEspeces, idTitre: null, quantite: null, prix: null, brut: valorisation, frais, net: totalFrais,
  });
  for (const x of lignes) {
    await requete(tx).input('n', sql.BigInt, id).input('t', sql.BigInt, x.idTitre).input('q', sql.Decimal(18, 6), x.quantite)
      .input('cours', sql.Decimal(18, 6), x.cours).input('v', sql.Decimal(18, 4), x.valorisation).input('op', sql.BigInt, op.id)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO marche.nantissement_ligne (id_nantissement, id_titre, quantite, cours, valorisation, id_operation, cree_par)
        VALUES (@n, @t, @q, @cours, @v, @op, @auteur)`);
    await reserverTitres(tx, auteur, { idCompteTitre: compte.id, idTitre: x.idTitre, quantite: x.quantite, motif: `Nantissement ${numero} à valider`, origine: ORIGINE_ATTENTE, idOrigine: id });
  }
  await reserverEspeces(tx, auteur, { idCompteEspeces: compte.idCompteEspeces, montant: totalFrais, motif: `Frais du nantissement ${numero}`, origine: ORIGINE_ATTENTE, idOrigine: id });
  await annoncerEtape(tx, auteur, OBJET, id, op.id, `nantissement ${numero}`);
  await auditer(tx, {
    idUtilisateur, action: 'NANTISSEMENT_SAISI', entite: 'marche.nantissement', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero, compte: compte.numero, valorisation, frais: totalFrais, lignes: lignes.length },
  });
  return { id, numero, valorisation, frais: totalFrais };
}

/** Frais débités et pièce (SC_FNT ou SC_FDT), si l'opération en porte. */
async function passerFrais(tx: sql.Transaction, auteur: Auteur, seance: Seance, idOperation: number, type: 'FNT' | 'FDT', n: Entete, libelle: string) {
  const frais = await lireFrais(tx, idOperation);
  const total = frais.reduce((t, f) => t + f.montant, 0);
  if (total <= 0) return;
  const compte = await compteOperationnel(tx, n.idCompteTitre);
  exigerProvision(total, (await situationCompteTitre(tx, TOUS, compte.id)).provision, `les frais ${type === 'FNT' ? 'du nantissement' : 'de la mainlevée'}`);
  await mouvementEspeces(tx, auteur, { idOperation, seance, idCompteEspeces: compte.idCompteEspeces!, sens: 'DEBIT', montant: total, dateValeur: seance.dateSeance });
  await genererPieceOperation(tx, auteur, {
    idOperation, codeTypeOperation: type, dateEcriture: seance.dateSeance,
    montants: { PRINCIPAL: total, COMMISSION: sommeFrais(frais, 'COURTAGE', 'COMMISSION'), COMMISSION_MARCHE: sommeFrais(frais, 'DCU'), TVA: sommeFrais(frais, 'TVA') },
    idTiers: compte.idTiers, nonResident: compte.resident === false, idCompteTresorerie: null,
    libelle: `${n.numero} ${libelle}`, numeroPiece: n.referenceDepositaire ?? n.numero, reference: n.numero,
  });
}

const enAttente = (n: Entete, statut: Onglet) => {
  if (n.statut !== statut) throw new ErreurMetier(409, 'NANTISSEMENT_NON_MODIFIABLE', 'Le nantissement n’est pas dans l’état attendu pour cette action.');
};

/** Validation : au dernier niveau, la réservation devient un nantissement (blocage NANTISSEMENT) et les frais passent. */
export async function valider(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const n = await lireEntete(tx, l, id, true);
  if (n.statut === 'MAINLEVEE_EN_ATTENTE') return validerMainlevee(tx, auteur, seance, n);
  enAttente(n, 'EN_ATTENTE');
  const op = (await operations(tx, id)).constitution!;
  const { dernier, niveau } = await validerNiveau(tx, auteur, [op], 'nantissement');
  if (dernier) {
    await leverReservations(tx, auteur, ORIGINE_ATTENTE, id);
    await marquerValidees(tx, auteur, [op]);
    for (const x of await lireLignes(tx, id)) {
      await exigerPosition(tx, n.idCompteTitre, x.idTitre, x.quantite, 'ce nantissement', x.titre);
      await reserverTitres(tx, auteur, {
        idCompteTitre: n.idCompteTitre, idTitre: x.idTitre, quantite: x.quantite, motif: `Nantis au profit de ${n.beneficiaire ?? 'un bénéficiaire'} (${n.numero})`,
        origine: ORIGINE_NANTI, idOrigine: id,
      });
    }
    await passerFrais(tx, auteur, seance, op, 'FNT', n, 'Frais de nantissement');
    await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.nantissement SET statut = N'ACTIF', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    await annoncerIssue(tx, auteur, OBJET, id, op, 'VALIDEE', { designation: `nantissement ${n.numero}` });
  } else {
    await annoncerEtape(tx, auteur, OBJET, id, op, `nantissement ${n.numero}`);
  }
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'NANTISSEMENT_VALIDE' : 'NANTISSEMENT_NIVEAU_VALIDE', entite: 'marche.nantissement', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: n.numero, niveau },
  });
  return { id, numero: n.numero, statut: dernier ? ('ACTIF' as const) : ('EN_ATTENTE' as const), niveau };
}

export async function rejeter(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const n = await lireEntete(tx, l, id, true);
  const ops = await operations(tx, id);
  if (n.statut === 'MAINLEVEE_EN_ATTENTE') {
    // La mainlevée refusée s'efface : le nantissement reste actif, une nouvelle demande reste possible.
    await rejeterNiveau(tx, auteur, [ops.mainlevee!], motif, 'mainlevée');
    await annulerOperations(tx, auteur, [ops.mainlevee!], motif);
    await leverReservations(tx, auteur, ORIGINE_MAINLEVEE, id);
    await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.nantissement SET statut = N'ACTIF', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    await annoncerIssue(tx, auteur, OBJET, id, ops.mainlevee!, 'REJETEE', { motif, designation: `mainlevée du nantissement ${n.numero}` });
    await auditer(tx, {
      idUtilisateur, action: 'MAINLEVEE_REJETEE', entite: 'marche.nantissement', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: n.numero, motif },
    });
    return { id, numero: n.numero, statut: 'ACTIF' as const };
  }
  enAttente(n, 'EN_ATTENTE');
  await rejeterNiveau(tx, auteur, [ops.constitution!], motif, 'nantissement');
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.nantissement SET statut = N'REJETE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await annoncerIssue(tx, auteur, OBJET, id, ops.constitution!, 'REJETEE', { motif, designation: `nantissement ${n.numero}` });
  await auditer(tx, {
    idUtilisateur, action: 'NANTISSEMENT_REJETE', entite: 'marche.nantissement', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: n.numero, motif },
  });
  return { id, numero: n.numero, statut: 'REJETE' as const };
}

export async function annuler(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const n = await lireEntete(tx, l, id, true);
  if (!['EN_ATTENTE', 'REJETE'].includes(n.statut)) throw new ErreurMetier(409, 'NANTISSEMENT_NON_MODIFIABLE', 'Seul un nantissement en attente ou rejeté s’annule.');
  await annulerOperations(tx, auteur, [(await operations(tx, id)).constitution!], motif);
  await leverReservations(tx, auteur, ORIGINE_ATTENTE, id);
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.nantissement SET statut = N'ANNULE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await clore(tx, OBJET, id);
  await auditer(tx, {
    idUtilisateur, action: 'NANTISSEMENT_ANNULE', entite: 'marche.nantissement', idEntite: id, idConnexion: auteur.idConnexion, detail: { numero: n.numero, motif },
  });
  return { id, numero: n.numero, statut: 'ANNULE' as const };
}

// ---------------------------------------------------------------------------------------------------------------
// Mainlevée

/** Demande de mainlevée : opération FDT en attente ; frais de la société (avec TVA) et du dépositaire réservés. */
export async function demanderMainlevee(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, s: { fraisSdb: number; fraisDepositaire: number }) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const n = await lireEntete(tx, l, id, true);
  enAttente(n, 'ACTIF');
  const compte = await compteOperationnel(tx, n.idCompteTitre);
  const frais: LigneFrais[] = [];
  if (s.fraisSdb > 0) {
    const montant = arrondiFcfa(s.fraisSdb);
    frais.push({ nature: 'COMMISSION', idTypeCommission: null, libelle: 'Frais de mainlevée de la société', base: montant, taux: null, montant });
    const taux = await tauxTva(tx, seance.dateSeance);
    const tva = arrondiFcfa((montant * taux) / 100);
    if (tva > 0) frais.push({ nature: 'TVA', idTypeCommission: null, libelle: 'TVA sur commissions', base: montant, taux, montant: tva });
  }
  frais.push(...fraisDcu(s.fraisDepositaire));
  const total = frais.reduce((t, f) => t + f.montant, 0);
  exigerProvision(total, (await situationCompteTitre(tx, l, compte.id)).provision, 'les frais de la mainlevée');
  const op = await creerOperation(tx, auteur, {
    type: 'FDT', prefixe: PREFIXE_OPERATION, seance, dateValeur: seance.dateSeance, reference: n.numero, numeroPiece: n.referenceDepositaire,
    libelle: `Mainlevée du nantissement ${n.numero}`, idCompteTitre: compte.id, idCompteEspeces: compte.idCompteEspeces, idTitre: null, quantite: null,
    prix: null, brut: n.valorisation, frais, net: total, cle: cleMainlevee(id),
  });
  await reserverEspeces(tx, auteur, { idCompteEspeces: compte.idCompteEspeces!, montant: total, motif: `Frais de mainlevée ${n.numero}`, origine: ORIGINE_MAINLEVEE, idOrigine: id });
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.nantissement SET statut = N'MAINLEVEE_EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await annoncerEtape(tx, auteur, OBJET, id, op.id, `mainlevée du nantissement ${n.numero}`);
  await auditer(tx, {
    idUtilisateur, action: 'MAINLEVEE_DEMANDEE', entite: 'marche.nantissement', idEntite: id, idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero: n.numero, operation: op.numero, frais: total },
  });
  return { id, numero: n.numero, operation: op.numero, frais: total };
}

async function validerMainlevee(tx: sql.Transaction, auteur: Auteur, seance: Seance, n: Entete) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const op = (await operations(tx, n.id)).mainlevee!;
  const { dernier, niveau } = await validerNiveau(tx, auteur, [op], 'mainlevée');
  if (dernier) {
    await leverReservations(tx, auteur, ORIGINE_MAINLEVEE, n.id);
    await leverReservations(tx, auteur, ORIGINE_NANTI, n.id);
    await marquerValidees(tx, auteur, [op]);
    await passerFrais(tx, auteur, seance, op, 'FDT', n, 'Frais de mainlevée');
    await requete(tx).input('id', sql.BigInt, n.id).input('d', sql.Date, seance.dateSeance).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.nantissement SET statut = N'LEVE', date_mainlevee = @d, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    await annoncerIssue(tx, auteur, OBJET, n.id, op, 'VALIDEE', { designation: `mainlevée du nantissement ${n.numero}` });
  } else {
    await annoncerEtape(tx, auteur, OBJET, n.id, op, `mainlevée du nantissement ${n.numero}`);
  }
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'MAINLEVEE_VALIDEE' : 'MAINLEVEE_NIVEAU_VALIDE', entite: 'marche.nantissement', idEntite: n.id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: n.numero, niveau },
  });
  return { id: n.id, numero: n.numero, statut: dernier ? ('LEVE' as const) : ('MAINLEVEE_EN_ATTENTE' as const), niveau };
}
