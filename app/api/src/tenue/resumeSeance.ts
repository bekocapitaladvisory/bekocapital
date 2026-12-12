import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jour } from '../portefeuille/lecture.js';
import { auditer } from '../securite/depot.js';

/**
 * Résumé de séance (EXF-102, RGM-013) : pièce justificative de la journée, par rubriques (courtage, ordres, mouvements
 * d'espèces, transferts, souscriptions, événements sur valeurs, comptes, nantissements). Les lignes sont celles de la
 * liste RESUME_SEANCE_LIGNE, reprise d'Atlantis ; chacune compte des objets (nombre), leur montant et les clients
 * concernés. Générer calcule et remplace les lignes ; valider fige le résumé (le schéma interdit alors de toucher aux
 * lignes) ; annuler la validation le rouvre, par exemple pour rouvrir la séance. Le résumé se valide une fois la séance
 * clôturée, sur des lignes calculées après la clôture, par un autre utilisateur que celui qui l'a généré.
 *
 * Les lignes portent sur les objets rattachés à la séance, dans leur statut au moment du calcul. Le carnet d'ordres
 * se lit dans l'historique des ordres : « avant exécution », les ordres en cours à l'ouverture ou entrés en cours
 * pendant la séance ; « après exécution », ceux qui restent en cours à la fin de la journée (expirations de la clôture
 * comprises), c'est-à-dire à l'ouverture de la séance suivante. « Demande en attente » compte les demandes d'ouverture
 * reçues ce jour ; « Demande en validation » est le stock du moment, comme dans Atlantis.
 */

export const STATUTS = ['ABSENT', 'GENERE', 'VALIDE'] as const;
export type StatutResume = (typeof STATUTS)[number];

/** Rubrique d'une ligne, d'après le début de son code (liste interprétée : les codes ne changent pas). */
const RUBRIQUES: [prefixe: string, rubrique: string][] = [
  ['TRANSACTION', 'COURTAGE'],
  ['CARNET_ORDRE', 'ORDRE'],
  ['ORDRE_', 'ORDRE'],
  ['MOUVEMENT', 'MOUVEMENT'],
  ['TRANSFERT_TITRE', 'TRANSFERT_TITRE'],
  ['SOUSCRIPTION', 'SOUSCRIPTION'],
  ['DIVIDENDE', 'DIVIDENDE'],
  ['REMBOURSEMENT', 'REMBOURSEMENT'],
  ['FRACTIONNEMENT', 'FRACTIONNEMENT'],
  ['ATTRIBUTION', 'ATTRIBUTION'],
  ['COMPTE', 'COMPTE'],
  ['NANTISSEMENT', 'NANTISSEMENT'],
];
/** Rubriques dont les lignes portent un montant ; les autres ne comptent que des objets. */
const AVEC_MONTANT = new Set(['COURTAGE', 'ORDRE', 'MOUVEMENT', 'SOUSCRIPTION', 'DIVIDENDE', 'REMBOURSEMENT', 'ATTRIBUTION']);

export const rubriqueDe = (code: string) => RUBRIQUES.find(([p]) => code.startsWith(p))?.[1] ?? 'AUTRE';

const FORMAT_EXECUTIONS = 'FLX-001';
const ORDRE_EN_COURS = `N'VALIDE', N'TRANSMIS', N'PARTIEL'`;

/**
 * Une ligne de @x par objet et par ligne du résumé à laquelle il contribue. Le nombre compte les objets distincts,
 * le montant somme les montants, les clients sont comptés une fois. Un événement sur valeur apporte une ligne pour
 * lui-même (montant) et une par porteur (client).
 */
const CALCUL = `
  DECLARE @d DATE, @t0 DATETIME2(3), @t1 DATETIME2(3);
  SELECT @d = s.date_seance,
         @t0 = COALESCE(s.ouverte_le, CAST(s.date_seance AS DATETIME2(3))),
         @t1 = COALESCE((SELECT MIN(n.ouverte_le) FROM tenue.seance n WHERE n.date_seance > s.date_seance), SYSUTCDATETIME())
  FROM tenue.seance s WHERE s.id = @s;

  DECLARE @x TABLE (ligne NVARCHAR(64) NOT NULL, objet BIGINT NULL, montant DECIMAL(18, 4) NULL, id_client BIGINT NULL);

  -- Courtage : achats et ventes de la séance.
  INSERT @x (ligne, objet, montant, id_client)
  SELECT v.ligne, o.id, o.montant_brut, ct.id_client
  FROM tenue.operation o
  JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
  LEFT JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
  CROSS APPLY (VALUES
    (CASE WHEN o.statut = N'VALIDEE' THEN N'TRANSACTION' END),
    (CASE WHEN o.statut = N'VALIDEE' THEN IIF(ty.code LIKE N'ACH%', N'TRANSACTION_ACHAT', N'TRANSACTION_VENTE') END),
    (CASE WHEN o.statut = N'ANNULEE' THEN N'TRANSACTION_ANNULEE' END)) v(ligne)
  WHERE o.id_seance = @s AND ty.code IN (N'ACH', N'ACH_NC', N'VTT', N'VTT_NC') AND v.ligne IS NOT NULL;

  -- Lignes du fichier des exécutions : annulées après import, ou jamais exécutées (rejetées, doublons).
  INSERT @x (ligne, objet, montant, id_client)
  SELECT IIF(l.statut = N'ANNULEE', N'TRANSACTION_IMPORTEE_ANNULEE', N'TRANSACTION_IMPORTEE_NON_EXECUTE'), l.id, o.montant_brut, ct.id_client
  FROM echange.lot_import_ligne l
  JOIN echange.lot_import li ON li.id = l.id_lot_import
  JOIN echange.format_fichier f ON f.id = li.id_format_fichier
  LEFT JOIN marche.execution e ON l.type_entite = N'marche.execution' AND e.id = l.id_entite
  LEFT JOIN tenue.operation o ON o.id = e.id_operation
  LEFT JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
  WHERE li.id_seance = @s AND f.code = @formatExecutions AND l.statut IN (N'ANNULEE', N'REJETEE', N'DOUBLON');

  -- Carnet d'ordres, d'après l'historique de chaque ordre (un ordre repris sans historique garde son statut).
  WITH o AS (
    SELECT o.id, o.sens, o.montant_estime, ct.id_client,
           IIF(h.n = 0, o.statut, a.statut) AS etat0, IIF(h.n = 0, o.statut, b.statut) AS etat1,
           h.entre, h.annule, h.clos
    FROM marche.ordre o
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    CROSS APPLY (
      SELECT COUNT(*) AS n,
             MAX(CASE WHEN e.survenu_le > @t0 AND e.survenu_le <= @t1 AND e.statut_apres IN (${ORDRE_EN_COURS}) THEN 1 ELSE 0 END) AS entre,
             MAX(CASE WHEN e.survenu_le > @t0 AND e.survenu_le <= @t1 AND e.statut_apres = N'ANNULE' THEN 1 ELSE 0 END) AS annule,
             MAX(CASE WHEN e.survenu_le > @t0 AND e.survenu_le <= @t1 AND e.statut_apres IN (N'CLOTURE', N'EXPIRE') THEN 1 ELSE 0 END) AS clos
      FROM marche.ordre_evenement e WHERE e.id_ordre = o.id) h
    OUTER APPLY (SELECT TOP (1) e.statut_apres AS statut FROM marche.ordre_evenement e
                 WHERE e.id_ordre = o.id AND e.survenu_le <= @t0 ORDER BY e.survenu_le DESC, e.id DESC) a
    OUTER APPLY (SELECT TOP (1) e.statut_apres AS statut FROM marche.ordre_evenement e
                 WHERE e.id_ordre = o.id AND e.survenu_le <= @t1 ORDER BY e.survenu_le DESC, e.id DESC) b
    WHERE o.date_reception <= @d)
  INSERT @x (ligne, objet, montant, id_client)
  SELECT v.ligne, o.id, o.montant_estime, o.id_client
  FROM o
  CROSS APPLY (VALUES
    (CASE WHEN o.etat0 IN (${ORDRE_EN_COURS}) OR o.entre = 1 THEN N'CARNET_ORDRE_AV' END),
    (CASE WHEN o.etat0 IN (${ORDRE_EN_COURS}) OR o.entre = 1 THEN N'CARNET_ORDRE_' + o.sens + N'_AV' END),
    (CASE WHEN o.etat1 IN (${ORDRE_EN_COURS}) THEN N'CARNET_ORDRE_AP' END),
    (CASE WHEN o.etat1 IN (${ORDRE_EN_COURS}) THEN N'CARNET_ORDRE_' + o.sens + N'_AP' END),
    (CASE WHEN o.clos = 1 THEN N'ORDRE_CLOTURE' END),
    (CASE WHEN o.annule = 1 THEN N'ORDRE_ANNULE' END)) v(ligne)
  WHERE v.ligne IS NOT NULL;

  -- Ordres exécutés pendant la séance : montant des exécutions.
  INSERT @x (ligne, objet, montant, id_client)
  SELECT v.ligne, x.id, x.montant, x.id_client
  FROM (SELECT o.id, o.sens, ct.id_client, SUM(e.quantite * e.cours) AS montant
        FROM marche.execution e
        JOIN tenue.operation op ON op.id = e.id_operation
        JOIN marche.ordre o ON o.id = e.id_ordre
        JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
        WHERE op.id_seance = @s AND op.statut <> N'ANNULEE'
        GROUP BY o.id, o.sens, ct.id_client) x
  CROSS APPLY (VALUES (N'ORDRE_EXECUTE'), (N'ORDRE_EXECUTE_' + x.sens)) v(ligne);

  -- Versements et retraits d'espèces.
  INSERT @x (ligne, objet, montant, id_client)
  SELECT v.ligne, o.id, o.montant_net, ct.id_client
  FROM tenue.operation o
  JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
  LEFT JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
  CROSS APPLY (SELECT CASE o.statut WHEN N'VALIDEE' THEN N'VALIDE' WHEN N'ANNULEE' THEN N'ANNULE' ELSE N'ATTENTE' END AS etat,
                      IIF(ty.code LIKE N'APL%', N'VERSEMENT', N'RETRAIT') AS sens) k
  CROSS APPLY (VALUES (N'MOUVEMENT_' + k.etat), (CASE WHEN k.etat <> N'ANNULE' THEN N'MOUVEMENT_' + k.etat + N'_' + k.sens END)) v(ligne)
  WHERE o.id_seance = @s AND ty.code IN (N'APL', N'APL_AT', N'RTL', N'RTL_AT') AND v.ligne IS NOT NULL;

  -- Transferts de titres : le client est celui du compte débité, ou du compte crédité pour un transfert entrant.
  INSERT @x (ligne, objet, montant, id_client)
  SELECT v.ligne, t.id, NULL, COALESCE(IIF(t.type_transfert = N'ENTRANT', cd.id_client, cs.id_client), cs.id_client, cd.id_client)
  FROM marche.transfert_titre t
  LEFT JOIN tenue.compte_titre cs ON cs.id = t.id_compte_source
  LEFT JOIN tenue.compte_titre cd ON cd.id = t.id_compte_destination
  CROSS APPLY (SELECT CASE t.statut WHEN N'VALIDEE' THEN N'VALIDE' WHEN N'ANNULEE' THEN N'ANNULE' ELSE N'ATTENTE' END AS etat) k
  CROSS APPLY (VALUES (N'TRANSFERT_TITRE_' + k.etat),
                      (CASE WHEN k.etat <> N'ANNULE' AND t.type_transfert IN (N'ENTRANT', N'SORTANT') THEN N'TRANSFERT_TITRE_' + k.etat + N'_' + t.type_transfert END)) v(ligne)
  WHERE t.id_seance = @s AND v.ligne IS NOT NULL;

  -- Souscriptions des clients (lignes), par leur opération ou, sans opération, par leur date.
  INSERT @x (ligne, objet, montant, id_client)
  SELECT CASE l.statut WHEN N'VALIDEE' THEN N'SOUSCRIPTION_VALIDE' WHEN N'ANNULEE' THEN N'SOUSCRIPTION_ANNULE' ELSE N'SOUSCRIPTION_EN_ATTENTE' END,
         l.id, l.montant_brut, ct.id_client
  FROM marche.souscription_ligne l
  LEFT JOIN tenue.operation o ON o.id = l.id_operation
  LEFT JOIN tenue.compte_titre ct ON ct.id = l.id_compte_titre
  WHERE o.id_seance = @s OR (o.id IS NULL AND l.date_operation = @d);

  -- Événements sur valeurs, au statut de leur opération : l'événement (montant), puis ses porteurs (clients).
  WITH e AS (
    SELECT e.id,
           CASE e.type_evenement WHEN N'DIVIDENDE' THEN N'DIVIDENDE' WHEN N'FRACTIONNEMENT' THEN N'FRACTIONNEMENT'
                                 WHEN N'ATTRIBUTION_GRATUITE' THEN N'ATTRIBUTION' ELSE N'REMBOURSEMENT' END
           + CASE COALESCE(o.statut, CASE e.statut WHEN N'VALIDE' THEN N'VALIDEE' WHEN N'ANNULE' THEN N'ANNULEE' END)
               WHEN N'VALIDEE' THEN N'_VALIDE' WHEN N'ANNULEE' THEN N'_ANNULE' ELSE N'_EN_ATTENTE' END AS ligne,
           CASE e.type_evenement
             WHEN N'DIVIDENDE' THEN e.montant_attendu
             WHEN N'ATTRIBUTION_GRATUITE' THEN e.montant_attendu
             WHEN N'FRACTIONNEMENT' THEN NULL
             ELSE COALESCE(e.capital_attendu, 0) + COALESCE(e.interet_attendu, 0) END AS montant
    FROM tenue.evenement_valeur e
    LEFT JOIN tenue.operation o ON o.id = e.id_operation
    WHERE COALESCE(o.id_seance, e.id_seance) = @s)
  INSERT @x (ligne, objet, montant, id_client)
  SELECT e.ligne, e.id, e.montant, NULL FROM e
  UNION ALL
  SELECT e.ligne, NULL, NULL, ct.id_client
  FROM e JOIN tenue.evenement_valeur_detail d ON d.id_evenement_valeur = e.id
  JOIN tenue.compte_titre ct ON ct.id = d.id_compte_titre;

  -- Comptes : demandes reçues, comptes ouverts, suspendus ou clôturés ce jour ; demandes en validation (stock).
  INSERT @x (ligne, objet, montant, id_client)
  SELECT N'COMPTE_OUVERT', ct.id, NULL, ct.id_client FROM tenue.compte_titre ct WHERE ct.date_ouverture = @d
  UNION ALL
  SELECT N'COMPTE_DEMANDE', d.id, NULL, d.id_client FROM tenue.demande_ouverture_compte d WHERE d.date_demande = @d
  UNION ALL
  SELECT N'COMPTE_EN_VALIDATION', d.id, NULL, d.id_client
  FROM tenue.demande_ouverture_compte d WHERE d.statut = N'EN_VALIDATION' AND d.date_demande <= @d
  UNION ALL
  SELECT IIF(c.statut_apres = N'SUSPENDU', N'COMPTE_SUSPENDU', N'COMPTE_CLOTURE'), c.id_compte_titre, NULL, ct.id_client
  FROM tenue.compte_changement_statut c JOIN tenue.compte_titre ct ON ct.id = c.id_compte_titre
  WHERE c.date_effet = @d AND c.statut_apres IN (N'SUSPENDU', N'CLOTURE');

  -- Nantissements : validé s'il a été constitué (actif, mainlevée demandée ou levée).
  INSERT @x (ligne, objet, montant, id_client)
  SELECT CASE WHEN n.statut IN (N'ACTIF', N'MAINLEVEE_EN_ATTENTE', N'LEVE') THEN N'NANTISSEMENT_VALIDE'
              WHEN n.statut = N'ANNULE' THEN N'NANTISSEMENT_ANNULE' ELSE N'NANTISSEMENT_EN_ATTENTE' END,
         n.id, NULL, ct.id_client
  FROM marche.nantissement n JOIN tenue.compte_titre ct ON ct.id = n.id_compte_titre
  WHERE n.id_seance = @s;

  SELECT ligne, COUNT(DISTINCT objet) AS nombre, SUM(montant) AS montant, COUNT(DISTINCT id_client) AS clients
  FROM @x GROUP BY ligne;`;

export interface LigneResume {
  rubrique: string;
  code: string;
  libelle: string;
  ordre: number;
  nombre: number;
  montant: number | null;
  nombreClients: number;
}

/** Lignes du résumé calculées sur l'état présent de la base, dans l'ordre de la liste RESUME_SEANCE_LIGNE. */
export async function calculerLignes(ex: Executant, idSeance: number): Promise<LigneResume[]> {
  const catalogue = await requete(ex).query(`
    SELECT code, libelle, ordre FROM referentiel.liste_valeur
    WHERE code_domaine = N'RESUME_SEANCE_LIGNE' AND actif = 1 ORDER BY ordre, code`);
  const r = await requete(ex).input('s', sql.BigInt, idSeance).input('formatExecutions', sql.NVarChar(64), FORMAT_EXECUTIONS).query(CALCUL);
  const valeurs = new Map(r.recordset.map((x) => [x.ligne as string, x]));
  return catalogue.recordset.map((c, i) => {
    const rubrique = rubriqueDe(c.code as string);
    const v = valeurs.get(c.code as string);
    return {
      rubrique,
      code: c.code as string,
      libelle: c.libelle as string,
      ordre: (c.ordre as number | null) ?? i + 1,
      nombre: v ? Number(v.nombre) : 0,
      montant: AVEC_MONTANT.has(rubrique) ? (v?.montant == null ? 0 : Number(v.montant)) : null,
      nombreClients: v ? Number(v.clients) : 0,
    };
  });
}

export interface Resume {
  idSeance: number;
  dateSeance: string;
  statutSeance: 'OUVERTE' | 'CLOTUREE';
  clotureeLe: Date | null;
  statut: StatutResume;
  genereLe: Date | null;
  generePar: string | null;
  valideLe: Date | null;
  validePar: string | null;
  /** Résumé repris d'Atlantis : il se valide tel quel, il ne se régénère pas. */
  repris: boolean;
  /** Lignes calculées après la clôture : le résumé peut être validé. */
  aJour: boolean;
  /** Édition archivée du résumé validé (bibliothèque d'états, CNF-004). */
  idEdition: number | null;
  rubriques: { code: string; libelle: string; lignes: LigneResume[] }[];
}

interface EnTete {
  idSeance: number; dateSeance: string; statutSeance: 'OUVERTE' | 'CLOTUREE'; clotureeLe: Date | null;
  id: number | null; statut: 'GENERE' | 'VALIDE' | null; genereLe: Date | null; genereParId: number | null; generePar: string | null;
  valideLe: Date | null; validePar: string | null; repris: boolean; idEdition: number | null;
}

async function lireEnTete(ex: Executant, idSeance: number, verrouiller = false): Promise<EnTete> {
  const r = await requete(ex).input('s', sql.BigInt, idSeance).query(`
    SELECT CAST(s.id AS INT) AS idSeance, ${jour('s.date_seance', 'dateSeance')}, s.statut AS statutSeance, s.cloturee_le AS clotureeLe,
           CAST(r.id AS INT) AS id, r.statut, r.genere_le AS genereLe, CAST(r.genere_par AS INT) AS genereParId,
           ug.login AS generePar, r.valide_le AS valideLe, uv.login AS validePar,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM tenue.seance_resume_ligne l WHERE l.id_seance_resume = r.id AND l.legacy_id_atlantis IS NOT NULL)
                     THEN 1 ELSE 0 END AS BIT) AS repris,
           CAST(ed.id AS INT) AS idEdition
    FROM tenue.seance s
    LEFT JOIN tenue.seance_resume r ${verrouiller ? 'WITH (UPDLOCK, HOLDLOCK)' : ''} ON r.id_seance = s.id
    LEFT JOIN reporting.edition ed ON ed.id_document = r.id_document
    LEFT JOIN securite.utilisateur ug ON ug.id = r.genere_par
    LEFT JOIN securite.utilisateur uv ON uv.id = r.valide_par
    WHERE s.id = @s`);
  const e = r.recordset[0] as EnTete | undefined;
  if (!e) throw new ErreurMetier(404, 'SEANCE_INCONNUE', 'Séance introuvable.');
  return { ...e, repris: Boolean(e.repris) };
}

const estAJour = (e: EnTete) =>
  e.statutSeance === 'CLOTUREE' && e.genereLe != null && (e.repris || (e.clotureeLe != null && e.genereLe >= e.clotureeLe));

export async function lireResume(ex: Executant, idSeance: number): Promise<Resume> {
  const e = await lireEnTete(ex, idSeance);
  const lignes = e.id == null ? [] : (await requete(ex).input('r', sql.BigInt, e.id).query(`
    SELECT l.rubrique, l.code_ligne AS code, l.libelle, l.ordre, l.nombre, l.montant, l.nombre_clients AS nombreClients
    FROM tenue.seance_resume_ligne l WHERE l.id_seance_resume = @r ORDER BY l.ordre, l.id`)).recordset.map((l) => ({
    rubrique: l.rubrique as string,
    code: l.code as string,
    libelle: l.libelle as string,
    ordre: Number(l.ordre),
    nombre: Number(l.nombre ?? 0),
    montant: l.montant == null ? null : Number(l.montant),
    nombreClients: Number(l.nombreClients ?? 0),
  }));
  const libelles = await requete(ex).query(`
    SELECT code, libelle FROM referentiel.liste_valeur WHERE code_domaine = N'RESUME_SEANCE_RUBRIQUE'`);
  const libelle = new Map(libelles.recordset.map((x) => [x.code as string, x.libelle as string]));
  const rubriques: Resume['rubriques'] = [];
  for (const l of lignes) {
    let r = rubriques.find((x) => x.code === l.rubrique);
    if (!r) rubriques.push((r = { code: l.rubrique, libelle: libelle.get(l.rubrique) ?? l.rubrique, lignes: [] }));
    r.lignes.push(l);
  }
  return {
    idSeance: e.idSeance,
    dateSeance: e.dateSeance,
    statutSeance: e.statutSeance,
    clotureeLe: e.clotureeLe,
    statut: e.statut ?? 'ABSENT',
    genereLe: e.genereLe,
    generePar: e.generePar,
    valideLe: e.valideLe,
    validePar: e.validePar,
    repris: e.repris,
    aJour: estAJour(e),
    idEdition: e.idEdition ?? null,
    rubriques,
  };
}

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

/** Calcule les lignes et remplace celles du résumé, qu'il soit absent ou seulement généré. */
export async function genererResume(tx: sql.Transaction, auteur: Auteur, idSeance: number): Promise<Resume> {
  const idUtilisateur = exigerUtilisateur(auteur);
  const e = await lireEnTete(tx, idSeance, true);
  if (e.statut === 'VALIDE') {
    throw new ErreurMetier(409, 'RESUME_VALIDE', 'Le résumé de cette séance est validé : annulez d’abord sa validation pour le régénérer.');
  }
  if (e.repris) {
    throw new ErreurMetier(409, 'RESUME_REPRIS', 'Ce résumé a été repris d’Atlantis : il se valide tel quel, il ne se recalcule pas.');
  }
  const lignes = await calculerLignes(tx, idSeance);
  const r = await requete(tx).input('s', sql.BigInt, idSeance).input('u', sql.BigInt, idUtilisateur)
    .input('auteur', sql.NVarChar(128), auteur.login).input('lignes', sql.NVarChar(sql.MAX), JSON.stringify(lignes)).query(`
      DECLARE @id BIGINT = (SELECT id FROM tenue.seance_resume WHERE id_seance = @s);
      IF @id IS NULL
      BEGIN
        INSERT INTO tenue.seance_resume (id_seance, statut, genere_le, genere_par, cree_par)
        VALUES (@s, N'GENERE', SYSUTCDATETIME(), @u, @auteur);
        SET @id = SCOPE_IDENTITY();
      END
      ELSE
        UPDATE tenue.seance_resume SET genere_le = SYSUTCDATETIME(), genere_par = @u, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id = @id;
      DELETE FROM tenue.seance_resume_ligne WHERE id_seance_resume = @id;
      INSERT INTO tenue.seance_resume_ligne (id_seance_resume, rubrique, code_ligne, libelle, ordre, nombre, montant, nombre_clients, cree_par)
      SELECT @id, j.rubrique, j.code, j.libelle, j.ordre, j.nombre, j.montant, j.nombreClients, @auteur
      FROM OPENJSON(@lignes) WITH (rubrique NVARCHAR(64), code NVARCHAR(64), libelle NVARCHAR(255), ordre INT, nombre BIGINT,
                                   montant DECIMAL(18, 4), nombreClients INT) j;
      SELECT CAST(@id AS INT) AS id;`);
  await auditer(tx, {
    idUtilisateur, action: 'RESUME_SEANCE_GENERE', entite: 'tenue.seance_resume', idEntite: Number(r.recordset[0]!.id), idSeance,
    idConnexion: auteur.idConnexion,
    detail: { dateSeance: e.dateSeance, statutSeance: e.statutSeance, regenere: e.id != null },
  });
  return lireResume(tx, idSeance);
}

/** Quatre yeux (RGM-001) sur la pièce justificative : le résumé validé est figé par le schéma (RGM-013). */
export async function validerResume(tx: sql.Transaction, auteur: Auteur, idSeance: number): Promise<Resume> {
  const idUtilisateur = exigerUtilisateur(auteur);
  const e = await lireEnTete(tx, idSeance, true);
  if (e.id == null) throw new ErreurMetier(409, 'RESUME_ABSENT', 'Générez d’abord le résumé de la séance.');
  if (e.statut === 'VALIDE') throw new ErreurMetier(409, 'RESUME_VALIDE', 'Le résumé de cette séance est déjà validé.');
  if (e.statutSeance !== 'CLOTUREE') {
    throw new ErreurMetier(409, 'SEANCE_NON_CLOTUREE', 'Le résumé se valide une fois la séance clôturée : la journée doit être close.');
  }
  if (!estAJour(e)) {
    throw new ErreurMetier(409, 'RESUME_PERIME', 'Le résumé a été généré avant la clôture de la séance : régénérez-le avant de le valider.');
  }
  if (e.genereParId === idUtilisateur) {
    throw new ErreurMetier(403, 'ACTION_INTERDITE', 'Le résumé se valide par un autre utilisateur que celui qui l’a généré.');
  }
  await requete(tx).input('id', sql.BigInt, e.id).input('u', sql.BigInt, idUtilisateur).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.seance_resume SET statut = N'VALIDE', valide_par = @u, valide_le = SYSUTCDATETIME(),
           modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur, action: 'RESUME_SEANCE_VALIDE', entite: 'tenue.seance_resume', idEntite: e.id, idSeance,
    idConnexion: auteur.idConnexion, detail: { dateSeance: e.dateSeance, generePar: e.generePar, genereLe: e.genereLe },
  });
  return lireResume(tx, idSeance);
}

/** Rouvre un résumé validé, motif à l'appui : préalable à la reprise de la séance (RGM-015). */
export async function annulerValidation(tx: sql.Transaction, auteur: Auteur, idSeance: number, motif: string): Promise<Resume> {
  const idUtilisateur = exigerUtilisateur(auteur);
  const e = await lireEnTete(tx, idSeance, true);
  if (e.statut !== 'VALIDE') throw new ErreurMetier(409, 'RESUME_NON_VALIDE', 'Le résumé de cette séance n’est pas validé.');
  await requete(tx).input('id', sql.BigInt, e.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE tenue.seance_resume SET statut = N'GENERE', valide_par = NULL, valide_le = NULL, id_document = NULL,
           modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur, action: 'RESUME_SEANCE_VALIDATION_ANNULEE', entite: 'tenue.seance_resume', idEntite: e.id!, idSeance,
    idConnexion: auteur.idConnexion, detail: { dateSeance: e.dateSeance, motif, valideLe: e.valideLe, validePar: e.validePar },
  });
  return lireResume(tx, idSeance);
}

/** Édition du résumé : tracée au journal d'audit ; un résumé validé se réédite à l'identique depuis ses lignes figées. */
export async function tracerEdition(ex: Executant, auteur: Auteur, idSeance: number): Promise<void> {
  const idUtilisateur = exigerUtilisateur(auteur);
  const e = await lireEnTete(ex, idSeance);
  if (e.id == null) throw new ErreurMetier(409, 'RESUME_ABSENT', 'Générez d’abord le résumé de la séance.');
  await auditer(ex, {
    idUtilisateur, action: 'RESUME_SEANCE_EDITE', entite: 'tenue.seance_resume', idEntite: e.id, idSeance,
    idConnexion: auteur.idConnexion, detail: { dateSeance: e.dateSeance, statut: e.statut, genereLe: e.genereLe },
  });
}
