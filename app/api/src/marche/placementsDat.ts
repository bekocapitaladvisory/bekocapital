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
import { seanceOuverte } from './negociation.js';
import {
  compteOperationnel, creerOperation, exigerProvision, exigerUtilisateur, leverReservations, lireEtatOperation,
  marquerValidees, mouvementEspeces, possibiliteValidation, rejeterNiveau, reserverEspeces, validerNiveau, type Seance,
} from './operations.js';

/** Dépôts à terme (EXF-175, EXF-292) : placement des liquidités d'un client auprès d'une banque, avec remboursements partiels ou totaux. */

const OBJET = 'PLACEMENT';
const PREFIXE = 'DAT';
const PREFIXE_OPERATION = 'DPL';
const ORIGINE = 'PLACEMENT';
const TOUS: Lecteur = { idUtilisateur: 0, voitSensibles: true };

export const ONGLETS = ['EN_ATTENTE', 'VALIDE', 'REMBOURSE', 'ANNULE'] as const;
export type Onglet = (typeof ONGLETS)[number];

const ENTETE = `
  SELECT CAST(p.id AS INT) AS id, p.numero, p.statut, ${jour('p.date_operation', 'dateOperation')}, ${jour('p.date_debut', 'dateDebut')},
         ${jour('p.date_fin', 'dateFin')}, p.montant, p.taux_client AS tauxClient, p.libelle, p.cree_par AS saisiPar,
         CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, t.nom_ou_raison_sociale AS client,
         CAST(ti.id AS INT) AS idTitre, ti.code AS titre, CAST(so.id AS INT) AS idSociete, so.raison_sociale AS banque,
         v.capital_rembourse AS capitalRembourse, v.capital_restant AS capitalRestant
  FROM marche.placement_dat p
  JOIN tenue.compte_titre ct ON ct.id = p.id_compte_titre
  JOIN referentiel.titre ti ON ti.id = p.id_titre
  JOIN referentiel.societe so ON so.id = p.id_societe
  LEFT JOIN marche.v_placement_dat_encours v ON v.id_placement_dat = p.id
  LEFT JOIN referentiel.client c ON c.id = ct.id_client
  LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers`;

const ESTDAT = `(ti.type_titre = N'DAT' OR EXISTS (SELECT 1 FROM referentiel.titre_dat d WHERE d.id_titre = ti.id))`;

export async function options(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(ti.id AS INT) AS id, ti.code, ti.libelle FROM referentiel.titre ti
    WHERE ti.statut = N'ACTIF' AND ${ESTDAT} ORDER BY ti.code;
    SELECT CAST(s.id AS INT) AS id, s.code, s.raison_sociale AS libelle FROM referentiel.societe s
    JOIN referentiel.societe_role r ON r.id_societe = s.id AND r.role = N'BANQUE' ORDER BY s.raison_sociale;
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE';`);
  const [titres, banques, seance] = r.recordsets as unknown as Record<string, unknown>[][];
  return { titres, banques, seance: seance!.length ? seance![0] : null };
}

export async function lister(ex: Executant, l: Lecteur, f: { onglet: Onglet; recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l).input('statut', sql.NVarChar(32), f.onglet).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${ENTETE}
      WHERE p.statut = @statut AND ${compteVisible('ct')}
        AND (@motif IS NULL OR p.numero LIKE @motif ESCAPE N'\\' OR ct.numero LIKE @motif ESCAPE N'\\'
             OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\' OR ti.code LIKE @motif ESCAPE N'\\' OR so.raison_sociale LIKE @motif ESCAPE N'\\')
      ORDER BY p.date_operation DESC, p.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({
    ...x, montant: Number(x.montant), tauxClient: Number(x.tauxClient),
    capitalRembourse: Number(x.capitalRembourse ?? 0), capitalRestant: x.capitalRestant == null ? null : Number(x.capitalRestant),
  })));
}

async function lirePlacement(ex: Executant, l: Lecteur, id: number, verrou = false) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    ${ENTETE.replace('FROM marche.placement_dat p', `FROM marche.placement_dat p${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)}
    WHERE p.id = @id AND ${compteVisible('ct')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'PLACEMENT_INCONNU', 'Placement introuvable.');
  const x = r.recordset[0]!;
  return { ...x, montant: Number(x.montant), tauxClient: Number(x.tauxClient), capitalRestant: x.capitalRestant == null ? null : Number(x.capitalRestant) };
}

export async function fiche(ex: Executant, l: Lecteur, id: number, _login: string) {
  const p = await lirePlacement(ex, l, id);
  const remb = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CAST(r.id AS INT) AS id, r.numero, r.statut, ${jour('r.date_operation', 'dateOperation')},
           r.capital_rembourse AS capitalRembourse, r.interets_payes AS interetsPayes, r.montant_ircm AS montantIrcm
    FROM marche.placement_dat_remboursement r WHERE r.id_placement_dat = @id ORDER BY r.date_operation, r.id`);
  const opId = p.statut === 'EN_ATTENTE' ? await idOperationPlacement(ex, id) : undefined;
  const etatOp = opId ? await lireEtatOperation(ex, opId) : null;
  const validation = opId && l.idUtilisateur
    ? await possibiliteValidation(ex, l.idUtilisateur, etatOp, 'placement DAT')
    : { possible: null, refus: null };
  return {
    placement: p,
    remboursements: remb.recordset.map((x) => ({
      ...x, capitalRembourse: Number(x.capitalRembourse), interetsPayes: Number(x.interetsPayes),
      montantIrcm: x.montantIrcm == null ? null : Number(x.montantIrcm),
    })),
    validation,
    etapes: opId ? await etapesAffichees(ex, opId) : [],
  };
}

async function idOperationPlacement(ex: Executant, idPlacement: number) {
  const r = await requete(ex).input('id', sql.BigInt, idPlacement).query(`
    SELECT CAST(COALESCE(p.id_operation, op.id) AS INT) AS id
    FROM marche.placement_dat p
    LEFT JOIN tenue.operation op ON op.reference = p.numero AND op.statut = N'EN_ATTENTE'
    WHERE p.id = @id`);
  return r.recordset[0]?.id as number | undefined;
}

async function idOperationRemboursement(ex: Executant, idRemboursement: number) {
  const r = await requete(ex).input('id', sql.BigInt, idRemboursement).query(`
    SELECT CAST(COALESCE(r.id_operation, op.id) AS INT) AS id
    FROM marche.placement_dat_remboursement r
    LEFT JOIN tenue.operation op ON op.reference = r.numero AND op.statut = N'EN_ATTENTE'
    WHERE r.id = @id`);
  return r.recordset[0]?.id as number | undefined;
}

export interface SaisiePlacement {
  idCompteTitre: number;
  idTitre: number;
  idSociete: number;
  montant: number;
  tauxClient: number;
  dateDebut: string;
  dateFin: string;
  libelle: string | null;
  reconductionTacite?: boolean;
}

export async function saisir(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisiePlacement) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  if (s.dateFin < s.dateDebut) throw new ErreurMetier(400, 'DATES_INVALIDES', 'La date de fin précède la date de début.');
  if (s.montant <= 0) throw new ErreurMetier(400, 'MONTANT_INVALIDE', 'Le montant du placement est positif.');
  const titre = await requete(tx).input('t', sql.BigInt, s.idTitre)
    .query(`SELECT 1 AS ok FROM referentiel.titre ti WHERE ti.id = @t AND ti.statut = N'ACTIF' AND ${ESTDAT}`);
  if (!titre.recordset.length) throw new ErreurMetier(400, 'TITRE_NON_DAT', 'Choisissez un titre DAT actif.');
  const compte = await compteOperationnel(tx, s.idCompteTitre);
  if (!compte.idCompteEspeces) throw new ErreurMetier(409, 'COMPTE_ESPECES_ABSENT', `Le compte ${compte.numero} n’a pas de compte espèces.`);
  const sit = await situationCompteTitre(tx, l, compte.id);
  exigerProvision(s.montant, sit.provision, 'ce placement');
  const numero = await prochainNumero(tx, PREFIXE, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx).input('numero', sql.NVarChar(64), numero).input('s', sql.BigInt, seance.id)
    .input('d', sql.Date, seance.dateSeance).input('ct', sql.BigInt, compte.id).input('titre', sql.BigInt, s.idTitre)
    .input('so', sql.BigInt, s.idSociete).input('m', sql.Decimal(18, 4), s.montant).input('taux', sql.Decimal(12, 6), s.tauxClient)
    .input('debut', sql.Date, s.dateDebut).input('fin', sql.Date, s.dateFin).input('lib', sql.NVarChar(255), s.libelle)
    .input('rec', sql.Bit, s.reconductionTacite ?? false).input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.placement_dat (numero, id_seance, date_operation, id_compte_titre, id_titre, id_societe, montant, taux_client,
                                        date_debut, date_fin, reconduction_tacite, libelle, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, @s, @d, @ct, @titre, @so, @m, @taux, @debut, @fin, @rec, @lib, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const id = Number(ins.recordset[0]!.id);
  const op = await creerOperation(tx, auteur, {
    type: 'DAT_CAP', prefixe: PREFIXE_OPERATION, seance, dateValeur: s.dateDebut, libelle: `Placement ${numero}`, reference: numero,
    idCompteTitre: compte.id, idCompteEspeces: compte.idCompteEspeces, idTitre: s.idTitre, quantite: null, prix: null,
    brut: s.montant, net: s.montant,
  });
  await reserverEspeces(tx, auteur, {
    idCompteEspeces: compte.idCompteEspeces!, montant: s.montant, motif: `Placement ${numero} à valider`, origine: ORIGINE, idOrigine: id,
  });
  await annoncerEtape(tx, auteur, OBJET, id, op.id, `placement ${numero}`);
  await auditer(tx, {
    idUtilisateur, action: 'PLACEMENT_SAISI', entite: 'marche.placement_dat', idEntite: id, idSeance: seance.id,
    idConnexion: auteur.idConnexion, detail: { numero, montant: s.montant },
  });
  return { id, numero };
}

async function denouerPlacement(tx: sql.Transaction, auteur: Auteur, seance: Seance, id: number, op: number, montant: number, compte: Awaited<ReturnType<typeof compteOperationnel>>) {
  await mouvementEspeces(tx, auteur, {
    idOperation: op, seance, idCompteEspeces: compte.idCompteEspeces!, sens: 'DEBIT', montant, dateValeur: seance.dateSeance,
  });
  await genererPieceOperation(tx, auteur, {
    idOperation: op, codeTypeOperation: 'DAT_CAP', dateEcriture: seance.dateSeance, montants: { PRINCIPAL: montant, TRESORERIE: montant },
    idTiers: compte.idTiers, nonResident: compte.resident === false, idCompteTresorerie: null,
    libelle: `Placement dépôt à terme`, numeroPiece: String(op), reference: String(id),
  });
  await requete(tx).input('id', sql.BigInt, id).input('op', sql.BigInt, op).input('u', sql.BigInt, auteur.id)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.placement_dat SET statut = N'VALIDE', id_operation = @op, valide_par = @u, valide_le = SYSUTCDATETIME(),
                                    modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
}

export async function valider(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const p = await lirePlacement(tx, l, id, true);
  if (p.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'PLACEMENT_NON_MODIFIABLE', 'Seul un placement en attente se valide.');
  const op = await idOperationPlacement(tx, id);
  if (!op) throw new ErreurMetier(409, 'OPERATION_ABSENTE', 'Opération du placement introuvable.');
  const { dernier, niveau } = await validerNiveau(tx, auteur, [op], 'placement DAT');
  if (dernier) {
    await leverReservations(tx, auteur, ORIGINE, id);
    await marquerValidees(tx, auteur, [op]);
    const compte = await compteOperationnel(tx, p.idCompteTitre as number);
    exigerProvision(p.montant as number, (await situationCompteTitre(tx, TOUS, compte.id)).provision, 'ce placement');
    await denouerPlacement(tx, auteur, seance, id, op, p.montant as number, compte);
    await clore(tx, OBJET, id);
    await annoncerIssue(tx, auteur, OBJET, id, op, 'VALIDEE', { designation: `placement ${p.numero}` });
  } else {
    await annoncerEtape(tx, auteur, OBJET, id, op, `placement ${p.numero as string}`);
  }
  await auditer(tx, {
    idUtilisateur, action: dernier ? 'PLACEMENT_VALIDE' : 'PLACEMENT_NIVEAU_VALIDE', entite: 'marche.placement_dat', idEntite: id,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero: p.numero, niveau },
  });
  return { id, statut: dernier ? ('VALIDE' as const) : ('EN_ATTENTE' as const), niveau };
}

export async function rejeter(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const p = await lirePlacement(tx, l, id, true);
  if (p.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'PLACEMENT_NON_MODIFIABLE', 'Seul un placement en attente se rejette.');
  const op = await idOperationPlacement(tx, id);
  if (op) await rejeterNiveau(tx, auteur, [op], motif, 'placement DAT');
  await leverReservations(tx, auteur, ORIGINE, id);
  await requete(tx).input('id', sql.BigInt, id).input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.placement_dat SET statut = N'ANNULE', motif_annulation = @motif, annule_le = SYSUTCDATETIME(), annule_par = NULL,
                                    modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await clore(tx, OBJET, id);
  return { id, statut: 'ANNULE' as const };
}

export interface SaisieRemboursement {
  capitalRembourse: number;
  interetsPayes: number;
  montantIrcm?: number | null;
  dateOperation?: string | null;
}

export async function saisirRemboursement(tx: sql.Transaction, auteur: Auteur, l: Lecteur, idPlacement: number, s: SaisieRemboursement) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const p = await lirePlacement(tx, l, idPlacement, true);
  if (p.statut !== 'VALIDE') throw new ErreurMetier(409, 'PLACEMENT_NON_MODIFIABLE', 'Seul un placement validé se rembourse.');
  const capital = arrondiFcfa(s.capitalRembourse);
  const interets = arrondiFcfa(s.interetsPayes);
  const ircm = arrondiFcfa(s.montantIrcm ?? 0);
  if (capital + interets <= 0) throw new ErreurMetier(400, 'REMBOURSEMENT_VIDE', 'Indiquez du capital ou des intérêts à rembourser.');
  const restant = (p.capitalRestant as number) ?? (p.montant as number);
  if (capital > restant) throw new ErreurMetier(422, 'CAPITAL_TROP_ELEVE', `Le capital remboursé dépasse l’encours (${arrondiFcfa(restant)} FCFA).`);
  const net = capital + interets - ircm;
  const compte = await compteOperationnel(tx, p.idCompteTitre as number);
  const numero = await prochainNumero(tx, `${PREFIXE}-R`, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx).input('pl', sql.BigInt, idPlacement).input('numero', sql.NVarChar(64), numero)
    .input('s', sql.BigInt, seance.id).input('d', sql.Date, s.dateOperation ?? seance.dateSeance)
    .input('cap', sql.Decimal(18, 4), capital).input('int', sql.Decimal(18, 4), interets).input('ircm', sql.Decimal(18, 4), ircm)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO marche.placement_dat_remboursement (id_placement_dat, numero, id_seance, date_operation, capital_rembourse, interets_payes, montant_ircm, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@pl, @numero, @s, @d, @cap, @int, @ircm, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idRemb = Number(ins.recordset[0]!.id);
  const op = await creerOperation(tx, auteur, {
    type: 'DAT_INT', prefixe: 'DRM', seance, dateValeur: s.dateOperation ?? seance.dateSeance,
    libelle: `Remboursement ${numero} placement ${p.numero}`, reference: numero,
    idCompteTitre: compte.id, idCompteEspeces: compte.idCompteEspeces, idTitre: p.idTitre as number,
    quantite: null, prix: null, brut: capital + interets, interets, net,
  });
  await annoncerEtape(tx, auteur, OBJET, idPlacement, op.id, `remboursement ${numero}`);
  await auditer(tx, {
    idUtilisateur, action: 'PLACEMENT_REMBOURSEMENT_SAISI', entite: 'marche.placement_dat_remboursement', idEntite: idRemb,
    idSeance: seance.id, idConnexion: auteur.idConnexion, detail: { numero, capital, interets, net },
  });
  return { id: idRemb, numero, idOperation: op };
}

export async function validerRemboursement(tx: sql.Transaction, auteur: Auteur, l: Lecteur, idRemboursement: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const seance = await seanceOuverte(tx);
  const r = await requete(tx).input('id', sql.BigInt, idRemboursement).query(`
    SELECT CAST(r.id AS INT) AS id, r.numero, r.statut, r.capital_rembourse AS capital, r.interets_payes AS interets,
           ISNULL(r.montant_ircm, 0) AS ircm, CAST(r.id_placement_dat AS INT) AS idPlacement,
           CAST(p.id_compte_titre AS INT) AS idCompteTitre, p.numero AS placement
    FROM marche.placement_dat_remboursement r
    JOIN marche.placement_dat p ON p.id = r.id_placement_dat
    WHERE r.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'REMBOURSEMENT_INCONNU', 'Remboursement introuvable.');
  const remb = r.recordset[0]!;
  if (remb.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'REMBOURSEMENT_NON_MODIFIABLE', 'Ce remboursement n’est pas en attente.');
  const op = (await idOperationRemboursement(tx, idRemboursement))!;
  if (!op) throw new ErreurMetier(409, 'OPERATION_ABSENTE', 'Opération du remboursement introuvable.');
  const { dernier, niveau } = await validerNiveau(tx, auteur, [op], 'remboursement DAT');
  if (dernier) {
    await marquerValidees(tx, auteur, [op]);
    const compte = await compteOperationnel(tx, remb.idCompteTitre as number);
    const net = Number(remb.capital) + Number(remb.interets) - Number(remb.ircm);
    await mouvementEspeces(tx, auteur, {
      idOperation: op, seance, idCompteEspeces: compte.idCompteEspeces!, sens: 'CREDIT', montant: net, dateValeur: seance.dateSeance,
    });
    await genererPieceOperation(tx, auteur, {
      idOperation: op, codeTypeOperation: 'DAT_INT', dateEcriture: seance.dateSeance,
      montants: {
        TRESORERIE: net, PRINCIPAL: Number(remb.capital), REVENU: Number(remb.interets),
      },
      idTiers: compte.idTiers, nonResident: compte.resident === false, idCompteTresorerie: null,
      libelle: `Remboursement placement ${remb.placement}`, numeroPiece: remb.numero as string, reference: remb.numero as string,
    });
    await requete(tx).input('id', sql.BigInt, idRemboursement).input('op', sql.BigInt, op).input('u', sql.BigInt, auteur.id)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE marche.placement_dat_remboursement SET statut = N'VALIDE', id_operation = @op, valide_par = @u, valide_le = SYSUTCDATETIME(),
                                                    modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
    const enc = await requete(tx).input('pl', sql.BigInt, remb.idPlacement).query(`
      SELECT capital_restant FROM marche.v_placement_dat_encours WHERE id_placement_dat = @pl`);
    if (Number(enc.recordset[0]?.capital_restant ?? 0) <= 0) {
      await requete(tx).input('pl', sql.BigInt, remb.idPlacement).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE marche.placement_dat SET statut = N'REMBOURSE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @pl`);
    }
    await annoncerIssue(tx, auteur, OBJET, remb.idPlacement as number, op, 'VALIDEE', { designation: `remboursement ${remb.numero}` });
  } else {
    await annoncerEtape(tx, auteur, OBJET, remb.idPlacement as number, op, `remboursement ${remb.numero}`);
  }
  return { id: idRemboursement, statut: dernier ? ('VALIDE' as const) : ('EN_ATTENTE' as const), niveau };
}