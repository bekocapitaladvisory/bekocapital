import { TAILLE_PAGE } from '../administration/journal.js';
import { genererPieceVirementInterne } from '../compta/ecritures.js';
import { surveillerOperation } from '../conformite/scenarios.js';
import { controlerInterdiction } from '../conformite/surveillance.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore } from '../noyau/notifications.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { recalculerSoldeEspeces } from './caches.js';
import { annoncerEtape, annoncerIssue } from './circuit.js';
import { comptesSaisissables, situationCompteTitre } from './mouvementsEspeces.js';
import { idSeanceOuverte } from './seance.js';

/** Virement espèce interne (EXF-145) : transfert entre comptes clients, une opération VCC, plusieurs crédits sur le même mouvement. */
export const TYPE_VCC = 'VCC';
const PREFIXE_OP = 'MVT';
const PREFIXE_VIR = 'VIR';
const ORIGINE_BLOCAGE = 'OPERATION';
const NIVEAUX_PAR_DEFAUT = 2;
const PROFIL_PREMIER_NIVEAU = 'BACK_OFFICE';
const PROFIL_NIVEAUX_SUIVANTS = 'MIDDLE_OFFICE';

export const ONGLETS = ['EN_ATTENTE', 'REJETEE', 'VALIDEE', 'ANNULEE'] as const;
export type OngletVirement = (typeof ONGLETS)[number];

export interface LigneVirement {
  idCompteTitre: number;
  idSociete: number | null;
  montant: number;
  frais: number | null;
}

export interface SaisieVirement {
  idCompteTitreEmetteur: number;
  idSocieteEmetteur: number | null;
  libelle: string;
  dateValeur: string;
  numeroPiece: string | null;
  lignes: LigneVirement[];
}

export interface FiltreVirements {
  onglet: OngletVirement;
  recherche?: string;
  page: number;
}

export async function optionsSaisie(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE';
    SELECT CAST(s.id AS INT) AS id, COALESCE(s.sigle, s.raison_sociale) AS libelle
    FROM referentiel.societe s
    WHERE EXISTS (SELECT 1 FROM referentiel.societe_role r WHERE r.id_societe = s.id AND r.role = N'BANQUE')
    ORDER BY libelle;
    SELECT CAST(CASE WHEN EXISTS (SELECT 1 FROM compta.compte_general WHERE numero = N'47310000')
                  AND EXISTS (SELECT 1 FROM compta.journal WHERE code = N'OD') THEN 1 ELSE 0 END AS BIT) AS [schema]`);
  const [seance, banques, schema] = r.recordsets as unknown as [
    { id: number; dateSeance: string }[],
    { id: number; libelle: string }[],
    { schema: boolean }[],
  ];
  return {
    seance: seance.length ? { id: seance[0]!.id, dateSeance: seance[0]!.dateSeance } : null,
    banques,
    schema: Boolean(schema[0]?.schema),
  };
}

export { comptesSaisissables };

const LISTE = `
  SELECT CAST(v.id AS INT) AS id, v.numero, v.statut, CAST(v.id_operation AS INT) AS idOperation, o.numero AS numeroOperation,
         ${jour('o.date_operation', 'dateOperation')}, ${jour('o.date_valeur', 'dateValeur')}, o.libelle,
         v.montant_total AS montant,
         cte.numero AS compteEmetteur, te.nom_ou_raison_sociale AS clientEmetteur,
         se.sigle AS banqueEmetteur, o.cree_par AS saisiPar, v.legacy_id_atlantis AS legacy,
         (SELECT COUNT(*) FROM tenue.virement_interne_ligne l WHERE l.id_virement_interne = v.id) AS lignes,
         (SELECT COUNT(*) FROM tenue.etape_validation e WHERE e.id_operation = o.id AND e.statut <> N'SANS_OBJET') AS niveaux,
         (SELECT COUNT(*) FROM tenue.etape_validation e WHERE e.id_operation = o.id AND e.statut = N'VALIDEE') AS niveauxValides,
         (SELECT TOP 1 e.role_validateur FROM tenue.etape_validation e
          WHERE e.id_operation = o.id AND e.statut = N'EN_ATTENTE' ORDER BY e.niveau) AS roleAttendu
  FROM tenue.virement_interne v
  JOIN tenue.operation o ON o.id = v.id_operation
  JOIN tenue.compte_especes ce ON ce.id = v.id_compte_especes_emetteur
  JOIN tenue.compte_titre cte ON cte.id = ce.id_compte_titre
  LEFT JOIN referentiel.client c ON c.id = cte.id_client
  LEFT JOIN referentiel.tiers te ON te.id = c.id_tiers
  LEFT JOIN referentiel.societe se ON se.id = v.id_societe`;

export async function listerVirements(ex: Executant, l: Lecteur, f: FiltreVirements) {
  const r = await avecLecteur(requete(ex), l)
    .input('onglet', sql.NVarChar(32), f.onglet)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
      WHERE ${compteVisible('cte')}
        AND v.statut = @onglet
        AND (@motif IS NULL OR v.numero LIKE @motif ESCAPE N'\\' OR o.numero LIKE @motif ESCAPE N'\\'
             OR cte.numero LIKE @motif ESCAPE N'\\' OR te.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
             OR o.libelle LIKE @motif ESCAPE N'\\')
      ORDER BY o.date_operation DESC, v.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(
    r.recordset.map((x) => ({
      ...x,
      montant: Number(x.montant),
      lignes: Number(x.lignes),
      legacy: x.legacy != null,
      legacy_id_atlantis: undefined,
    })),
  );
}

export async function compteursVirements(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT v.statut AS onglet, COUNT(*) AS n
    FROM tenue.virement_interne v
    JOIN tenue.compte_especes ce ON ce.id = v.id_compte_especes_emetteur
    JOIN tenue.compte_titre cte ON cte.id = ce.id_compte_titre
    WHERE ${compteVisible('cte')}
    GROUP BY v.statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.onglet as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS.map((s) => [s, n[s] ?? 0])) as Record<OngletVirement, number>;
}

/** Compte d'un virement : il doit être opérationnel (RGM-026). */
async function situationCompte(ex: Executant, l: Lecteur, idCompteTitre: number) {
  const s = await situationCompteTitre(ex, l, idCompteTitre);
  exigerOperationnel(s);
  return s;
}

function exigerOperationnel(s: { numero: string; statutCompte: string; statutEspeces: string }) {
  if (s.statutCompte !== 'OPERATIONNEL' || s.statutEspeces !== 'OPERATIONNEL') {
    throw new ErreurMetier(409, 'COMPTE_INDISPONIBLE', `Le compte ${s.numero} n’est pas opérationnel : aucune opération n’y est acceptée (RGM-026).`);
  }
}

async function verifierBanque(ex: Executant, idSociete: number | null) {
  if (idSociete == null) return;
  const r = await requete(ex).input('id', sql.BigInt, idSociete).query(`
    SELECT 1 FROM referentiel.societe s
    WHERE s.id = @id AND EXISTS (SELECT 1 FROM referentiel.societe_role r WHERE r.id_societe = s.id AND r.role = N'BANQUE')`);
  if (!r.recordset.length) throw new ErreurMetier(400, 'BANQUE_INCONNUE', 'Banque inconnue ou sans rôle banque.');
}

function totalise(lignes: LigneVirement[]) {
  return lignes.reduce((s, l) => s + l.montant + (l.frais ?? 0), 0);
}

async function circuitValidation(tx: sql.Transaction, montant: number, date: string) {
  const r = await requete(tx)
    .input('type', sql.NVarChar(64), TYPE_VCC)
    .input('montant', sql.Decimal(18, 4), montant)
    .input('date', sql.Date, date).query(`
      SELECT TOP 1 pv.nombre_niveaux AS niveaux, p.code AS profil
      FROM securite.politique_validation pv
      JOIN referentiel.type_operation t ON t.id = pv.id_type_operation
      LEFT JOIN securite.profil p ON p.id = pv.id_profil_requis
      WHERE t.code = @type AND pv.montant_seuil <= @montant
        AND pv.date_debut <= @date AND (pv.date_fin IS NULL OR pv.date_fin >= @date)
      ORDER BY pv.montant_seuil DESC`);
  const regle = r.recordset[0] as { niveaux: number; profil: string | null } | undefined;
  const niveaux = Math.max(1, regle?.niveaux ?? NIVEAUX_PAR_DEFAUT);
  return Array.from({ length: niveaux }, (_, i) =>
    i === niveaux - 1 ? (regle?.profil ?? PROFIL_NIVEAUX_SUIVANTS) : i === 0 ? PROFIL_PREMIER_NIVEAU : PROFIL_NIVEAUX_SUIVANTS);
}

async function poserEtapes(tx: sql.Transaction, auteur: Auteur, idOperation: number, roles: string[]) {
  await requete(tx).input('op', sql.BigInt, idOperation).input('n', sql.TinyInt, roles.length).input('auteur', sql.NVarChar(128), auteur.login)
    .query(`
      UPDATE tenue.etape_validation
      SET statut = CASE WHEN niveau > @n THEN N'SANS_OBJET' ELSE N'EN_ATTENTE' END, valide_par = NULL, valide_le = NULL,
          motif = NULL, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op`);
  for (const [i, role] of roles.entries()) {
    await requete(tx).input('op', sql.BigInt, idOperation).input('niveau', sql.TinyInt, i + 1)
      .input('role', sql.NVarChar(64), role).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.etape_validation SET role_validateur = @role WHERE id_operation = @op AND niveau = @niveau;
        IF @@ROWCOUNT = 0
          INSERT INTO tenue.etape_validation (id_operation, niveau, role_validateur, statut, cree_par)
          VALUES (@op, @niveau, @role, N'EN_ATTENTE', @auteur);`);
  }
}

async function reserver(tx: sql.Transaction, auteur: Auteur, op: { id: number; numero: string }, idCompteEspeces: number, montant: number | null) {
  await requete(tx).input('op', sql.BigInt, op.id).input('origine', sql.NVarChar(64), ORIGINE_BLOCAGE)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.blocage_especes SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE type_origine = @origine AND id_origine = @op AND actif = 1`);
  if (montant != null) {
    await requete(tx).input('ce', sql.BigInt, idCompteEspeces).input('m', sql.Decimal(18, 4), montant)
      .input('motif', sql.NVarChar(255), `Virement ${op.numero} en attente de validation`)
      .input('origine', sql.NVarChar(64), ORIGINE_BLOCAGE).input('op', sql.BigInt, op.id)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.blocage_especes (id_compte_especes, montant_bloque, motif, type_origine, id_origine, cree_par)
        VALUES (@ce, @m, @motif, @origine, @op, @auteur)`);
  }
  await recalculerSoldeEspeces(tx, idCompteEspeces);
}

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

async function controlerSaisie(ex: Executant, l: Lecteur, s: SaisieVirement, idVirement: number | null) {
  const opt = await optionsSaisie(ex);
  if (!opt.schema) {
    throw new ErreurMetier(409, 'SCHEMA_COMPTABLE_ABSENT',
      'Le virement interne n’a pas encore de schéma comptable proposé : la validation serait impossible (Q-47).');
  }
  if (!opt.seance) throw refusAlerte('ALR-007', new ErreurMetier(409, 'SEANCE_FERMEE', 'Aucune séance n’est ouverte.'));
  if (!s.lignes.length) throw new ErreurMetier(400, 'LIGNES_MANQUANTES', 'Au moins un bénéficiaire est requis.');
  await verifierBanque(ex, s.idSocieteEmetteur);
  const emetteur = await situationCompte(ex, l, s.idCompteTitreEmetteur);
  for (const idCompteTitre of [s.idCompteTitreEmetteur, ...s.lignes.map((x) => x.idCompteTitre)]) {
    await controlerInterdiction(ex, idCompteTitre, TYPE_VCC, opt.seance.dateSeance);
  }
  const emetteurs = new Set([s.idCompteTitreEmetteur]);
  let total = 0;
  const beneficiaires: { idCompteEspeces: number; idTiers: number | null; montant: number; frais: number; idSociete: number | null }[] = [];
  for (const [i, ligne] of s.lignes.entries()) {
    if (ligne.montant <= 0) throw new ErreurMetier(400, 'MONTANT_INVALIDE', `Ligne ${i + 1} : le montant doit être positif.`);
    if (ligne.frais != null && ligne.frais < 0) throw new ErreurMetier(400, 'FRAIS_INVALIDES', `Ligne ${i + 1} : les frais ne peuvent pas être négatifs.`);
    if (emetteurs.has(ligne.idCompteTitre)) {
      throw new ErreurMetier(400, 'COMPTE_IDENTIQUE', `Ligne ${i + 1} : le bénéficiaire est le même que l’émetteur.`);
    }
    await verifierBanque(ex, ligne.idSociete);
    const ben = await situationCompte(ex, l, ligne.idCompteTitre);
    beneficiaires.push({
      idCompteEspeces: ben.idCompteEspeces,
      idTiers: ben.idTiers,
      montant: ligne.montant,
      frais: ligne.frais ?? 0,
      idSociete: ligne.idSociete,
    });
    total += ligne.montant + (ligne.frais ?? 0);
  }
  if (idVirement == null && total > emetteur.provision) {
    throw refusAlerte('ALR-024', new ErreurMetier(422, 'PROVISION_INSUFFISANTE',
      `Provision insuffisante sur le compte émetteur : ${total.toLocaleString('fr-FR')} FCFA demandés pour ${emetteur.provision.toLocaleString('fr-FR')} FCFA de disponible (ACC-002).`));
  }
  return { emetteur, total, beneficiaires, seance: opt.seance };
}

export async function saisirVirement(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieVirement) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const { emetteur, total, beneficiaires, seance } = await controlerSaisie(tx, l, s, null);
  const numeroVir = await prochainNumero(tx, PREFIXE_VIR, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const numeroOp = await prochainNumero(tx, PREFIXE_OP, Number(seance.dateSeance.slice(0, 4)), auteur.login);

  const insOp = await requete(tx)
    .input('numero', sql.NVarChar(64), numeroOp)
    .input('seance', sql.BigInt, seance.id)
    .input('dop', sql.Date, seance.dateSeance)
    .input('dv', sql.Date, s.dateValeur)
    .input('libelle', sql.NVarChar(255), s.libelle)
    .input('piece', sql.NVarChar(64), s.numeroPiece)
    .input('ct', sql.BigInt, emetteur.idCompteTitre)
    .input('ce', sql.BigInt, emetteur.idCompteEspeces)
    .input('m', sql.Decimal(18, 4), total)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.operation (numero, id_type_operation, id_seance, date_operation, date_valeur, statut, libelle,
                                   numero_piece, id_compte_titre, id_compte_especes, montant_brut, total_frais, montant_net,
                                   code_devise, canal, cree_par)
      OUTPUT INSERTED.id INTO @ins
      SELECT @numero, t.id, @seance, @dop, @dv, N'EN_ATTENTE', @libelle, @piece, @ct, @ce, @m, 0, @m, N'XAF', N'GUICHET', @auteur
      FROM referentiel.type_operation t WHERE t.code = N'VCC';
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idOp = Number(insOp.recordset[0]!.id);

  const insV = await requete(tx)
    .input('op', sql.BigInt, idOp)
    .input('numero', sql.NVarChar(64), numeroVir)
    .input('ce', sql.BigInt, emetteur.idCompteEspeces)
    .input('societe', sql.BigInt, s.idSocieteEmetteur)
    .input('m', sql.Decimal(18, 4), total)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.virement_interne (id_operation, numero, id_compte_especes_emetteur, id_societe, montant_total, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@op, @numero, @ce, @societe, @m, N'EN_ATTENTE', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idVirement = Number(insV.recordset[0]!.id);

  for (const [i, ligne] of s.lignes.entries()) {
    const b = beneficiaires[i]!;
    await requete(tx)
      .input('v', sql.BigInt, idVirement)
      .input('ce', sql.BigInt, b.idCompteEspeces)
      .input('societe', sql.BigInt, ligne.idSociete)
      .input('montant', sql.Decimal(18, 4), ligne.montant)
      .input('frais', sql.Decimal(18, 4), ligne.frais)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.virement_interne_ligne (id_virement_interne, id_compte_especes_beneficiaire, id_societe, montant, frais, cree_par)
        VALUES (@v, @ce, @societe, @montant, @frais, @auteur)`);
  }

  const roles = await circuitValidation(tx, total, seance.dateSeance);
  await poserEtapes(tx, auteur, idOp, roles);
  await reserver(tx, auteur, { id: idOp, numero: numeroOp }, emetteur.idCompteEspeces, total);
  await annoncerEtape(tx, auteur, 'VIREMENT_INTERNE', idVirement, idOp, `virement interne ${numeroVir}`);

  await auditer(tx, {
    idUtilisateur, action: 'VIREMENT_INTERNE_SAISI', entite: 'tenue.virement_interne', idEntite: idVirement,
    idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero: numeroVir, numeroOperation: numeroOp, montant: total, lignes: s.lignes.length, niveaux: roles.length },
  });
  return { id: idVirement, numero: numeroVir, idOperation: idOp, statut: 'EN_ATTENTE' as const, niveaux: roles.length };
}

async function lireEtapes(ex: Executant, idOperation: number) {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).query(`
    SELECT CAST(niveau AS INT) AS niveau, role_validateur AS role, statut, CAST(valide_par AS INT) AS validePar, motif
    FROM tenue.etape_validation WHERE id_operation = @op ORDER BY niveau`);
  return r.recordset as { niveau: number; role: string; statut: string; validePar: number | null; motif: string | null }[];
}

async function controlerValideur(ex: Executant, idUtilisateur: number, saisiPar: string, idOperation: number, etapes: Awaited<ReturnType<typeof lireEtapes>>) {
  const etape = etapes.find((e) => e.statut === 'EN_ATTENTE');
  if (!etape) throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Aucun niveau de validation n’est en attente.');
  const u = await requete(ex).input('u', sql.BigInt, idUtilisateur).input('role', sql.NVarChar(32), etape.role).query(`
    SELECT u.login,
           CASE WHEN EXISTS (SELECT 1 FROM securite.utilisateur_profil up JOIN securite.profil p ON p.id = up.id_profil
                             WHERE up.id_utilisateur = u.id AND p.code = @role
                               AND up.date_debut <= CAST(GETDATE() AS DATE)
                               AND (up.date_fin IS NULL OR up.date_fin >= CAST(GETDATE() AS DATE))) THEN 1 ELSE 0 END AS porteRole,
           (SELECT intitule FROM securite.profil WHERE code = @role) AS roleLibelle
    FROM securite.utilisateur u WHERE u.id = @u`);
  const v = u.recordset[0] as { login: string; porteRole: number; roleLibelle: string | null } | undefined;
  if (!v) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  if (saisiPar === v.login) {
    throw refusAlerte('ALR-011', new ErreurMetier(403, 'VALIDATION_INTERDITE', 'L’auteur de la saisie ne valide pas son propre virement.'));
  }
  if (etapes.some((e) => e.statut === 'VALIDEE' && e.validePar === idUtilisateur)) {
    throw new ErreurMetier(403, 'VALIDATION_INTERDITE', 'Vous avez déjà validé un niveau de ce virement : un autre valideur est requis.');
  }
  if (!v.porteRole) {
    throw new ErreurMetier(403, 'ROLE_VALIDATEUR_REQUIS', `Le niveau ${etape.niveau} se valide avec le rôle ${v.roleLibelle ?? etape.role}.`);
  }
  return { niveau: etape.niveau, role: etape.role };
}

async function comptesGenerauxVirement(tx: sql.Transaction) {
  const r = await requete(tx).query(`
    SELECT MAX(CASE WHEN cg.numero = N'47310000' THEN CAST(cg.id AS INT) END) AS principal,
           MAX(CASE WHEN cg.numero = N'70610010' THEN CAST(cg.id AS INT) END) AS commission,
           MAX(CASE WHEN j.code = N'OD' THEN CAST(j.id AS INT) END) AS journalOd
    FROM compta.compte_general cg
    CROSS JOIN compta.journal j`);
  const c = r.recordset[0] as { principal: number | null; commission: number | null; journalOd: number | null };
  if (!c.principal || !c.journalOd) {
    throw new ErreurMetier(409, 'SCHEMA_COMPTABLE_INCOMPLET', 'Compte 47310000 ou journal OD introuvable pour la pièce du virement.');
  }
  return { idComptePrincipal: c.principal, idCompteCommission: c.commission, idJournal: c.journalOd };
}

export interface FicheVirement {
  virement: Record<string, unknown> & { montant: number; legacy: boolean };
  emetteur: Record<string, unknown> & { solde: number; disponible: number; bloque: number };
  lignes: Record<string, unknown>[];
  etapes: Record<string, unknown>[];
  piece: {
    numero: string;
    journal: string;
    dateEcriture: string;
    statut: string;
    lignes: { compte: string; compteLibelle: string; tiers: string | null; libelle: string | null; debit: number; credit: number }[];
  } | null;
  validation: { possible: { niveau: number; role: string } | null; refus: string | null };
}

export async function ficheVirement(ex: Executant, l: Lecteur, id: number): Promise<FicheVirement> {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    ${LISTE} WHERE v.id = @id;
    SELECT CAST(l.id AS INT) AS id, CAST(l.montant AS DECIMAL(18,4)) AS montant, l.frais,
           ctb.numero AS compte, tb.nom_ou_raison_sociale AS client,
           sb.sigle AS banque,
           se.solde, se.montant_disponible AS disponible
    FROM tenue.virement_interne_ligne l
    JOIN tenue.compte_especes ceb ON ceb.id = l.id_compte_especes_beneficiaire
    JOIN tenue.compte_titre ctb ON ctb.id = ceb.id_compte_titre
    LEFT JOIN referentiel.client cb ON cb.id = ctb.id_client
    LEFT JOIN referentiel.tiers tb ON tb.id = cb.id_tiers
    LEFT JOIN referentiel.societe sb ON sb.id = l.id_societe
    LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ceb.id
    WHERE l.id_virement_interne = @id
    ORDER BY l.id;
    SELECT CAST(e.niveau AS INT) AS niveau, e.role_validateur AS role, p.intitule AS roleLibelle, e.statut, e.motif,
           CONVERT(CHAR(19), e.valide_le, 126) AS le, u.login, CONCAT(u.prenom, N' ', u.nom) AS nom
    FROM tenue.virement_interne v
    JOIN tenue.etape_validation e ON e.id_operation = v.id_operation
    LEFT JOIN securite.profil p ON p.code = e.role_validateur
    LEFT JOIN securite.utilisateur u ON u.id = e.valide_par
    WHERE v.id = @id ORDER BY e.niveau;
    SELECT e.numero, j.code AS journal, ${jour('e.date_ecriture', 'dateEcriture')}, e.statut,
           cg.numero AS compte, cg.libelle AS compteLibelle, ti.nom_ou_raison_sociale AS tiers, l.debit, l.credit, l.libelle
    FROM tenue.virement_interne v
    JOIN compta.ecriture_entete e ON e.id_operation = v.id_operation
    JOIN compta.journal j ON j.id = e.id_journal
    JOIN compta.ecriture_ligne l ON l.id_ecriture_entete = e.id
    JOIN compta.compte_general cg ON cg.id = l.id_compte_general
    LEFT JOIN referentiel.tiers ti ON ti.id = l.id_tiers
    WHERE v.id = @id ORDER BY e.id, l.id;
    SELECT CAST(ce.id AS INT) AS idCompteEspeces, se.solde, se.montant_disponible AS disponible, se.montant_bloque AS bloque
    FROM tenue.virement_interne v
    JOIN tenue.compte_especes ce ON ce.id = v.id_compte_especes_emetteur
    LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
    WHERE v.id = @id`);
  const [entete, lignes, etapes, piece, emetteur] = r.recordsets as unknown as Record<string, unknown>[][];
  if (!entete?.length) throw new ErreurMetier(404, 'VIREMENT_INCONNU', 'Virement introuvable.');
  const v = entete[0]! as Record<string, unknown>;
  let action: { niveau: number; role: string } | null = null;
  let refus: string | null = null;
  if (v.statut === 'EN_ATTENTE') {
    try {
      action = await controlerValideur(ex, l.idUtilisateur, v.saisiPar as string, v.idOperation as number, await lireEtapes(ex, v.idOperation as number));
    } catch (e) {
      if (!(e instanceof ErreurMetier)) throw e;
      refus = e.message;
    }
  }
  const em = emetteur![0]! as Record<string, unknown>;
  return {
    virement: { ...v, montant: Number(v.montant), legacy: v.legacy != null },
    emetteur: {
      ...em,
      solde: Number(em.solde),
      disponible: Number(em.disponible),
      bloque: Number(em.bloque),
    },
    lignes: lignes!.map((x) => ({
      ...x, montant: Number(x.montant), frais: x.frais == null ? null : Number(x.frais),
      solde: Number(x.solde), disponible: Number(x.disponible),
    })),
    etapes: etapes!,
    piece: piece!.length
      ? {
          numero: String(piece![0]!.numero),
          journal: String(piece![0]!.journal),
          dateEcriture: String(piece![0]!.dateEcriture),
          statut: String(piece![0]!.statut),
          lignes: piece!.map((x) => ({
            compte: String(x.compte),
            compteLibelle: String(x.compteLibelle),
            tiers: x.tiers == null ? null : String(x.tiers),
            libelle: x.libelle == null ? null : String(x.libelle),
            debit: Number(x.debit),
            credit: Number(x.credit),
          })),
        }
      : null,
    validation: { possible: action, refus },
  };
}

export async function validerVirement(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const fiche = await ficheVirement(tx, l, id);
  if (fiche.virement.statut !== 'EN_ATTENTE') {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Le virement n’est pas en attente de validation.');
  }
  const idOp = fiche.virement.idOperation as number;
  const etapes = await lireEtapes(tx, idOp);
  const { niveau } = await controlerValideur(tx, idUtilisateur, fiche.virement.saisiPar as string, idOp, etapes);
  const dernier = !etapes.some((e) => e.statut === 'EN_ATTENTE' && e.niveau > niveau);

  let piece: { numero: string } | null = null;
  if (dernier) {
    const r = await requete(tx).input('id', sql.BigInt, id).query(`
      SELECT v.montant_total AS total, CAST(ce.id AS INT) AS idCompteEspecesEmetteur, CAST(ct.id_client AS INT) AS idClient,
             te.id AS idTiersEmetteur, o.numero, o.libelle, o.numero_piece AS numeroPiece,
             ${jour('o.date_operation', 'dateOperation')}, CAST(o.id_seance AS INT) AS idSeance
      FROM tenue.virement_interne v
      JOIN tenue.operation o ON o.id = v.id_operation
      JOIN tenue.compte_especes ce ON ce.id = v.id_compte_especes_emetteur
      JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers te ON te.id = c.id_tiers
      WHERE v.id = @id`);
    const ent = r.recordset[0]!;
    const blocage = await requete(tx).input('op', sql.BigInt, idOp).input('origine', sql.NVarChar(64), ORIGINE_BLOCAGE).query(`
      SELECT ISNULL(SUM(montant_bloque), 0) AS m FROM tenue.blocage_especes WHERE type_origine = @origine AND id_origine = @op AND actif = 1`);
    const dispo = fiche.emetteur.disponible + Number(blocage.recordset[0]!.m);
    if (Number(ent.total) > dispo) {
      throw refusAlerte('ALR-024', new ErreurMetier(422, 'PROVISION_INSUFFISANTE', 'Provision insuffisante sur le compte émetteur à la validation (ACC-002).'));
    }
    const lignesDb = await requete(tx).input('id', sql.BigInt, id).query(`
      SELECT CAST(l.id_compte_especes_beneficiaire AS INT) AS idCompteEspeces, l.montant, ISNULL(l.frais, 0) AS frais,
             c.id_tiers AS idTiers
      FROM tenue.virement_interne_ligne l
      JOIN tenue.compte_especes ce ON ce.id = l.id_compte_especes_beneficiaire
      JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      WHERE l.id_virement_interne = @id`);
    const lignes = lignesDb.recordset as { idCompteEspeces: number; montant: number; frais: number; idTiers: number | null }[];
    const etats = await requete(tx).input('id', sql.BigInt, id).query(`
      SELECT CAST(ct.id AS INT) AS idCompteTitre, ct.numero, ct.statut AS statutCompte, ce.statut AS statutEspeces
      FROM tenue.compte_especes ce JOIN tenue.compte_titre ct ON ct.id = ce.id_compte_titre
      WHERE ce.id IN (SELECT id_compte_especes_emetteur FROM tenue.virement_interne WHERE id = @id
                      UNION SELECT id_compte_especes_beneficiaire FROM tenue.virement_interne_ligne WHERE id_virement_interne = @id)`);
    for (const e of etats.recordset as { idCompteTitre: number; numero: string; statutCompte: string; statutEspeces: string }[]) {
      exigerOperationnel(e);
      await controlerInterdiction(tx, e.idCompteTitre, TYPE_VCC, ent.dateOperation as string);
    }
    const totalFrais = lignes.reduce((s, x) => s + Number(x.frais), 0);
    const idSeance = ent.idSeance as number;
    const dateValeur = fiche.virement.dateValeur as string;

    await requete(tx).input('op', sql.BigInt, idOp).input('seance', sql.BigInt, idSeance)
      .input('ce', sql.BigInt, ent.idCompteEspecesEmetteur).input('m', sql.Decimal(18, 4), ent.total)
      .input('dv', sql.Date, dateValeur).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO tenue.mouvement_especes (id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, composante, cree_par)
        VALUES (@op, @seance, @ce, N'DEBIT', @m, @dv, N'PRINCIPAL', @auteur)`);
    await recalculerSoldeEspeces(tx, ent.idCompteEspecesEmetteur as number);
    for (const ligne of lignes) {
      await requete(tx).input('op', sql.BigInt, idOp).input('seance', sql.BigInt, idSeance)
        .input('ce', sql.BigInt, ligne.idCompteEspeces).input('m', sql.Decimal(18, 4), ligne.montant)
        .input('dv', sql.Date, dateValeur).input('auteur', sql.NVarChar(128), auteur.login).query(`
          INSERT INTO tenue.mouvement_especes (id_operation, id_seance, id_compte_especes, sens, montant, date_valeur, composante, cree_par)
          VALUES (@op, @seance, @ce, N'CREDIT', @m, @dv, N'PRINCIPAL', @auteur)`);
      await recalculerSoldeEspeces(tx, ligne.idCompteEspeces);
    }
    await reserver(tx, auteur, { id: idOp, numero: ent.numero as string }, ent.idCompteEspecesEmetteur as number, null);

    const comptes = await comptesGenerauxVirement(tx);
    if (ent.idTiersEmetteur == null) throw new ErreurMetier(409, 'TIERS_MANQUANT', 'Le compte émetteur n’a pas de tiers pour la pièce comptable.');
    const credits = lignes.map((l) => {
      if (l.idTiers == null) throw new ErreurMetier(409, 'TIERS_MANQUANT', 'Un bénéficiaire n’a pas de tiers pour la pièce comptable.');
      return { idTiers: l.idTiers, montant: Number(l.montant) };
    });
    const p = await genererPieceVirementInterne(tx, auteur, {
      idOperation: idOp,
      dateEcriture: ent.dateOperation as string,
      libelle: `${ent.numero} ${ent.libelle}`,
      numeroPiece: ent.numeroPiece as string | null,
      reference: ent.numero as string,
      idComptePrincipal: comptes.idComptePrincipal,
      idJournal: comptes.idJournal,
      debit: { idTiers: ent.idTiersEmetteur as number, montant: Number(ent.total) },
      credits,
      frais: totalFrais > 0 ? totalFrais : undefined,
      idCompteCommission: totalFrais > 0 ? comptes.idCompteCommission ?? undefined : undefined,
    });
    piece = { numero: p.numero };
    await requete(tx).input('id', sql.BigInt, id).input('u', sql.BigInt, idUtilisateur).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.virement_interne SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  }

  await requete(tx).input('op', sql.BigInt, idOp).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('dernier', sql.Bit, dernier).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.etape_validation
      SET statut = N'VALIDEE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op AND niveau = @niveau;
      IF @dernier = 1 UPDATE tenue.operation SET statut = N'VALIDEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op`);
  if (dernier) await surveillerOperation(tx, auteur, idOp);
  const designation = `virement interne ${fiche.virement.numero as string}`;
  if (dernier) await annoncerIssue(tx, auteur, 'VIREMENT_INTERNE', id, idOp, 'VALIDEE', { designation });
  else await annoncerEtape(tx, auteur, 'VIREMENT_INTERNE', id, idOp, designation);

  await auditer(tx, {
    idUtilisateur, action: dernier ? 'VIREMENT_INTERNE_VALIDE' : 'VIREMENT_INTERNE_NIVEAU_VALIDE',
    entite: 'tenue.virement_interne', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: fiche.virement.numero, niveau, ...(piece ? { piece: piece.numero } : {}) },
  });
  return { id, numero: fiche.virement.numero, statut: dernier ? ('VALIDEE' as const) : ('EN_ATTENTE' as const), niveau, piece: piece?.numero ?? null };
}

export async function rejeterVirement(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const fiche = await ficheVirement(tx, l, id);
  if (fiche.virement.statut !== 'EN_ATTENTE') throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Le virement n’est pas en attente.');
  const idOp = fiche.virement.idOperation as number;
  const etapes = await lireEtapes(tx, idOp);
  const { niveau } = await controlerValideur(tx, idUtilisateur, fiche.virement.saisiPar as string, idOp, etapes);
  await requete(tx).input('op', sql.BigInt, idOp).input('niveau', sql.TinyInt, niveau).input('u', sql.BigInt, idUtilisateur)
    .input('motif', sql.NVarChar(500), motif).input('auteur', sql.NVarChar(128), auteur.login).input('id', sql.BigInt, id).query(`
      UPDATE tenue.etape_validation SET statut = N'REJETEE', valide_par = @u, valide_le = SYSUTCDATETIME(), motif = @motif,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id_operation = @op AND niveau = @niveau;
      UPDATE tenue.operation SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;
      UPDATE tenue.virement_interne SET statut = N'REJETEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
      UPDATE tenue.blocage_especes SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE type_origine = N'OPERATION' AND id_origine = @op AND actif = 1`);
  const ce = fiche.emetteur.idCompteEspeces as number;
  await recalculerSoldeEspeces(tx, ce);
  await annoncerIssue(tx, auteur, 'VIREMENT_INTERNE', id, idOp, 'REJETEE', { motif, designation: `virement interne ${fiche.virement.numero as string}` });
  await auditer(tx, {
    idUtilisateur, action: 'VIREMENT_INTERNE_REJETE', entite: 'tenue.virement_interne', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: fiche.virement.numero, motif },
  });
  return { id, statut: 'REJETEE' as const };
}

export async function annulerVirement(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const fiche = await ficheVirement(tx, l, id);
  if (fiche.virement.saisiPar !== auteur.login) {
    throw new ErreurMetier(403, 'ANNULATION_INTERDITE', 'Seul l’auteur de la saisie annule le virement.');
  }
  if (fiche.virement.statut !== 'EN_ATTENTE' && fiche.virement.statut !== 'REJETEE') {
    throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Seul un virement en attente ou rejeté s’annule.');
  }
  const entame = (await lireEtapes(tx, fiche.virement.idOperation as number)).some((e) => e.statut === 'VALIDEE');
  if (fiche.virement.statut === 'EN_ATTENTE' && entame) {
    throw new ErreurMetier(409, 'ANNULATION_INTERDITE', 'Un virement déjà validé en partie ne s’annule pas.');
  }
  const idOp = fiche.virement.idOperation as number;
  await requete(tx).input('op', sql.BigInt, idOp).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.operation SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @op;
    UPDATE tenue.virement_interne SET statut = N'ANNULEE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
    UPDATE tenue.blocage_especes SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE type_origine = N'OPERATION' AND id_origine = @op AND actif = 1`);
  await recalculerSoldeEspeces(tx, fiche.emetteur.idCompteEspeces as number);
  await clore(tx, 'VIREMENT_INTERNE', id);
  await auditer(tx, {
    idUtilisateur, action: 'VIREMENT_INTERNE_ANNULE', entite: 'tenue.virement_interne', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: fiche.virement.numero },
  });
  return { id, statut: 'ANNULEE' as const };
}