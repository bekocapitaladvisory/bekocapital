import { requete, sql } from '../db.js';
import type { Auteur } from '../noyau/auteur.js';
import { declencher } from '../noyau/alertes.js';
import { clientLieAuPays } from './liensRisque.js';
import { jourPrecedent } from '../noyau/calendrier.js';
import { jour } from '../portefeuille/lecture.js';
import { auditer } from '../securite/depot.js';

/**
 * Scénarios LAB-FT (EXF-240, EXF-241, Q-17, Q-90) appliqués à un mouvement d'espèces à sa dernière validation, dans
 * sa transaction : chaque scénario actif à la date de l'opération qui se vérifie lève une alerte dans la corbeille de
 * la conformité (`conformite.alerte`, statut NOUVELLE), et la règle ALR correspondante la signale à ses destinataires.
 * Le client n'en sait rien, ni la personne qui valide : la fenêtre ne va qu'aux profils destinataires de la règle.
 *
 *  - MONTANT_INHABITUEL : montant égal ou supérieur au seuil (ALR-105).
 *  - FRACTIONNEMENT : sur les `periode_jours` derniers jours, plus de `nombre_operations` opérations du même sens,
 *    chacune sous le seuil, dont le cumul l'atteint (ALR-106) ; une seule alerte par client sur la fenêtre.
 *  - COMPTE_INACTIF_REACTIVE : aucun mouvement d'espèces du compte depuis `periode_jours` jours (ALR-100).
 *
 * Les seuils sont en XAF : un compte espèces dans une autre devise n'y est pas soumis.
 *
 * Règles attachées au client ou au compte (`surveillerOperation`), appliquées à la dernière validation de toute
 * opération d'un client — mouvement d'espèces, virement interne (émetteur et bénéficiaires), opération de titres,
 * exécution d'un ordre — une alerte par partie concernée (Q-95) :
 *  - Client politiquement exposé, ou proche d'une telle personne (ALR-104, type OPERATION_CLIENT_PPE d'Atlantis).
 *  - Client placé sous surveillance par la conformité (ALR-108, Q-92).
 *  - Compte sensible (ALR-108) ; compte du personnel (ALR-113).
 *  - Client inscrit au registre des initiés pour le titre de l'opération (ALR-112).
 *  - Client lié à un pays à risque en vigueur — nationalité, résidence, adresse, provenance ou destination des fonds
 *    (ALR-111).
 * Frais, revenus, intérêts, événements sur titres et extournes n'en lèvent pas : ils ne sont pas le fait du client.
 */

export const REGLE_PAR_SCENARIO: Record<string, string> = {
  MONTANT_INHABITUEL: 'ALR-105',
  FRACTIONNEMENT: 'ALR-106',
  COMPTE_INACTIF_REACTIVE: 'ALR-100',
};
export const REGLE_PPE = 'ALR-104';
export const TYPE_PPE = 'OPERATION_CLIENT_PPE';
export const TYPE_SURVEILLANCE = 'OPERATION_CLIENT_SURVEILLE';
export const REGLE_SURVEILLANCE = 'ALR-108';
export const REGLE_JURIDICTION = 'ALR-111';
export const TYPE_JURIDICTION = 'JURIDICTION_RISQUE';
export const TYPE_COMPTE_SENSIBLE = 'OPERATION_COMPTE_SENSIBLE';
export const REGLE_COMPTE_SENSIBLE = 'ALR-108';
export const TYPE_INITIE = 'OPERATION_INITIE';
export const REGLE_INITIE = 'ALR-112';
export const TYPE_PERSONNEL = 'OPERATION_PERSONNEL';
export const REGLE_PERSONNEL = 'ALR-113';

interface Mouvement {
  id: number;
  numero: string;
  idSeance: number;
  dateOperation: string;
  montant: number;
  sens: 'CREDIT' | 'DEBIT';
  idTypeOperation: number;
  typeOperation: string;
  idCompteTitre: number;
  compte: string;
  idCompteEspeces: number;
  devise: string;
  idClient: number;
  codeClient: string;
}

/** Opération vue par les règles attachées au client. */
interface OperationClient {
  id: number;
  numero: string;
  idSeance: number;
  dateOperation: string;
  typeOperation: string;
  montant: number;
  devise: string;
  titre: string | null;
}

/** Client concerné par l'opération, avec ce que les règles lisent de lui et de son compte. */
interface Partie {
  idClient: number;
  codeClient: string;
  idCompteTitre: number;
  compte: string;
  role: 'TITULAIRE' | 'BENEFICIAIRE';
  ppe: boolean;
  surveilleDepuis: string | null;
  paysRisque: string | null;
  sensible: boolean;
  personnel: boolean;
  initie: string | null;
}

interface Scenario {
  id: number;
  code: string;
  libelle: string;
  type: string;
  seuil: number | null;
  periode: number | null;
  nombre: number | null;
}

const montantLisible = (m: number, devise: string) =>
  `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(m).replace(/\u202f|\u00a0/g, ' ')} ${devise}`;

async function lireMouvement(tx: sql.Transaction, idOperation: number): Promise<Mouvement | null> {
  const r = await requete(tx).input('op', sql.BigInt, idOperation).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, CAST(o.id_seance AS INT) AS idSeance, ${jour('o.date_operation', 'dateOperation')},
           o.montant_net AS montant, ty.sens_especes AS sens, CAST(ty.id AS INT) AS idTypeOperation, ty.code AS typeOperation,
           CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, CAST(ce.id AS INT) AS idCompteEspeces, ce.code_devise AS devise,
           CAST(cl.id AS INT) AS idClient, t.code AS codeClient
    FROM tenue.operation o
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    JOIN tenue.compte_especes ce ON ce.id = o.id_compte_especes
    JOIN referentiel.client cl ON cl.id = ct.id_client
    JOIN referentiel.tiers t ON t.id = cl.id_tiers
    WHERE o.id = @op AND o.id_operation_contrepassee IS NULL AND ty.sens_especes IN (N'CREDIT', N'DEBIT')`);
  const m = r.recordset[0];
  return m ? ({ ...m, montant: Number(m.montant) } as Mouvement) : null;
}

/** Opération d'un client (non extournante) et ses parties : titulaire du compte, et bénéficiaires d'un virement interne. */
async function lireParties(tx: sql.Transaction, idOperation: number): Promise<{ op: OperationClient; parties: Partie[] } | null> {
  const r = await requete(tx).input('op', sql.BigInt, idOperation).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, CAST(o.id_seance AS INT) AS idSeance, ${jour('o.date_operation', 'dateOperation')},
           ty.code AS typeOperation, COALESCE(NULLIF(o.montant_net, 0), o.montant_brut, 0) AS montant, ISNULL(o.code_devise, N'XAF') AS devise,
           ti.code AS titre
    FROM tenue.operation o
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    LEFT JOIN referentiel.titre ti ON ti.id = o.id_titre
    WHERE o.id = @op AND o.id_operation_contrepassee IS NULL;

    WITH comptes AS (
      SELECT o.id_compte_titre AS id, N'TITULAIRE' AS role FROM tenue.operation o WHERE o.id = @op AND o.id_compte_titre IS NOT NULL
      UNION
      SELECT ce.id_compte_titre, N'BENEFICIAIRE' FROM tenue.virement_interne v
      JOIN tenue.virement_interne_ligne l ON l.id_virement_interne = v.id
      JOIN tenue.compte_especes ce ON ce.id = l.id_compte_especes_beneficiaire
      WHERE v.id_operation = @op)
    SELECT CAST(cl.id AS INT) AS idClient, t.code AS codeClient, CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte,
           c.role,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM referentiel.client_kyc k WHERE k.id_client = cl.id
                                    AND ((k.ppe = 1 AND (k.date_fin_ppe IS NULL OR k.date_fin_ppe >= o.date_operation)) OR k.proche_ppe = 1))
                     THEN 1 ELSE 0 END AS BIT) AS ppe,
           (SELECT ${jour('MIN(s.date_debut)', 'x')} FROM conformite.client_surveillance s WHERE s.id_client = cl.id
              AND s.date_debut <= o.date_operation AND (s.date_fin IS NULL OR s.date_fin >= o.date_operation)) AS surveilleDepuis,
           (SELECT STRING_AGG(p.libelle, N', ') WITHIN GROUP (ORDER BY p.libelle) FROM referentiel.pays p
            WHERE EXISTS (SELECT 1 FROM conformite.element_risque er WHERE er.type_element = N'PAYS' AND er.id_pays = p.id
                            AND er.date_debut <= o.date_operation AND (er.date_fin IS NULL OR er.date_fin >= o.date_operation))
              AND ${clientLieAuPays('cl', 'p')}) AS paysRisque,
           ISNULL(ct.compte_sensible, 0) AS sensible, ISNULL(ct.compte_personnel, 0) AS personnel,
           (SELECT TOP (1) ISNULL(NULLIF(i.fonction, N''), N'initié') FROM conformite.initie i
            WHERE i.id_tiers = cl.id_tiers AND i.id_titre = o.id_titre
              AND i.date_debut <= o.date_operation AND (i.date_fin IS NULL OR i.date_fin >= o.date_operation)
            ORDER BY i.date_debut DESC) AS initie
    FROM comptes c
    JOIN tenue.operation o ON o.id = @op
    JOIN tenue.compte_titre ct ON ct.id = c.id
    JOIN referentiel.client cl ON cl.id = ct.id_client
    JOIN referentiel.tiers t ON t.id = cl.id_tiers
    ORDER BY CASE c.role WHEN N'TITULAIRE' THEN 0 ELSE 1 END, ct.id;`);
  const [ops, lignes] = r.recordsets as unknown as Record<string, unknown>[][];
  const o = ops![0];
  if (!o) return null;
  const vus = new Set<number>();
  const parties = (lignes as unknown as Partie[]).filter((p) => !vus.has(p.idCompteTitre) && vus.add(p.idCompteTitre))
    .map((p) => ({ ...p, ppe: Boolean(p.ppe), sensible: Boolean(p.sensible), personnel: Boolean(p.personnel) }));
  return { op: { ...(o as unknown as OperationClient), montant: Number(o.montant) }, parties };
}

/** Scénarios en vigueur ce jour pour ce type et ce compte : pour un même code, le seuil propre au compte, puis au type, l'emporte. */
async function scenariosApplicables(tx: sql.Transaction, m: Mouvement): Promise<Scenario[]> {
  const r = await requete(tx).input('d', sql.Date, m.dateOperation).input('type', sql.BigInt, m.idTypeOperation)
    .input('ct', sql.BigInt, m.idCompteTitre).query(`
      SELECT CAST(id AS INT) AS id, code, libelle, type, seuil, periode, nombre FROM (
        SELECT s.id, s.code, s.libelle, s.type_scenario AS type, s.montant_seuil AS seuil, s.periode_jours AS periode,
               s.nombre_operations AS nombre,
               ROW_NUMBER() OVER (PARTITION BY s.code ORDER BY CASE WHEN s.id_compte_titre IS NULL THEN 1 ELSE 0 END,
                                  CASE WHEN s.id_type_operation IS NULL THEN 1 ELSE 0 END, s.date_debut DESC) AS rang
        FROM conformite.scenario_alerte s
        WHERE s.actif = 1 AND s.date_debut <= @d AND (s.date_fin IS NULL OR s.date_fin >= @d)
          AND (s.id_type_operation IS NULL OR s.id_type_operation = @type)
          AND (s.id_compte_titre IS NULL OR s.id_compte_titre = @ct)) x
      WHERE rang = 1`);
  return r.recordset.map((s) => ({
    ...s, seuil: s.seuil === null ? null : Number(s.seuil), periode: s.periode === null ? null : Number(s.periode),
    nombre: s.nombre === null ? null : Number(s.nombre),
  })) as Scenario[];
}

/** Opérations du client, du même sens, validées sur la fenêtre et jamais extournées. */
async function fenetre(tx: sql.Transaction, m: Mouvement, s: Scenario, debut: string) {
  const r = await requete(tx).input('client', sql.BigInt, m.idClient).input('sens', sql.NVarChar(8), m.sens)
    .input('debut', sql.Date, debut).input('fin', sql.Date, m.dateOperation).input('seuil', sql.Decimal(18, 4), s.seuil)
    .input('op', sql.BigInt, m.id).query(`
      SELECT COUNT(*) AS n, ISNULL(SUM(o.montant_net), 0) AS cumul,
             ISNULL(SUM(CASE WHEN o.montant_net >= @seuil THEN 1 ELSE 0 END), 0) AS auDela
      FROM tenue.operation o
      JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation AND ty.sens_especes = @sens
      JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre AND ct.id_client = @client
      JOIN tenue.compte_especes ce ON ce.id = o.id_compte_especes AND ce.code_devise = N'XAF'
      WHERE (o.statut = N'VALIDEE' OR o.id = @op) AND o.id_operation_contrepassee IS NULL
        AND o.date_operation BETWEEN @debut AND @fin
        AND EXISTS (SELECT 1 FROM tenue.mouvement_especes me WHERE me.id_operation = o.id)
        AND NOT EXISTS (SELECT 1 FROM tenue.operation x WHERE x.id_operation_contrepassee = o.id AND x.statut = N'VALIDEE');
      SELECT COUNT(*) AS deja FROM conformite.alerte a
      WHERE a.id_client = @client AND a.type_alerte = N'FRACTIONNEMENT' AND CAST(a.date_alerte AS DATE) >= @debut;`);
  const [c, d] = r.recordsets as unknown as Record<string, number>[][];
  return { n: Number(c![0]!.n), cumul: Number(c![0]!.cumul), auDela: Number(c![0]!.auDela), deja: Number(d![0]!.deja) > 0 };
}

/** Date du dernier mouvement d'espèces du compte avant celui-ci, s'il y en a un. */
async function dernierMouvement(tx: sql.Transaction, m: Mouvement): Promise<string | null> {
  const r = await requete(tx).input('ce', sql.BigInt, m.idCompteEspeces).input('op', sql.BigInt, m.id).query(`
    SELECT ${jour('MAX(s.date_seance)', 'dernier')} FROM tenue.mouvement_especes me
    JOIN tenue.seance s ON s.id = me.id_seance
    WHERE me.id_compte_especes = @ce AND me.id_operation <> @op`);
  return (r.recordset[0]?.dernier as string | null) ?? null;
}

const reculer = (j: string, jours: number) => {
  let d = j;
  for (let i = 0; i < jours; i++) d = jourPrecedent(d);
  return d;
};

const joursEntre = (de: string, a: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);

interface Levee {
  type: string;
  scenario: Scenario | null;
  regle: string;
  libelle: string;
  description: string;
  contexte: Record<string, unknown>;
  partie: { idClient: number; codeClient: string; idCompteTitre: number };
}

/** Applique les scénarios au mouvement d'espèces, puis les règles attachées au client ; renvoie les alertes levées. */
export async function surveillerMouvement(tx: sql.Transaction, auteur: Auteur, idOperation: number) {
  const m = await lireMouvement(tx, idOperation);
  if (!m) return [];
  const xaf = m.devise === 'XAF';
  const montant = montantLisible(m.montant, m.devise);
  const levees: Levee[] = [];
  const partie = { idClient: m.idClient, codeClient: m.codeClient, idCompteTitre: m.idCompteTitre };

  for (const s of await scenariosApplicables(tx, m)) {
    if (s.type === 'MONTANT_INHABITUEL' && xaf && s.seuil !== null && m.montant >= s.seuil) {
      levees.push({
        type: s.type, scenario: s, regle: REGLE_PAR_SCENARIO[s.type]!, libelle: s.libelle, partie,
        description: `${m.numero} (${m.typeOperation}) de ${montant} sur le compte ${m.compte} : seuil de ${montantLisible(s.seuil, 'XAF')} atteint.`,
        contexte: { montant: m.montant, seuil: s.seuil },
      });
    }
    if (s.type === 'FRACTIONNEMENT' && xaf && s.seuil !== null && s.periode && s.nombre && m.montant < s.seuil) {
      const debut = reculer(m.dateOperation, s.periode - 1);
      const f = await fenetre(tx, m, s, debut);
      const sousSeuil = f.n - f.auDela;
      const cumulSous = f.cumul;
      if (!f.deja && f.auDela === 0 && sousSeuil > s.nombre && cumulSous >= s.seuil) {
        levees.push({
          type: s.type, scenario: s, regle: REGLE_PAR_SCENARIO[s.type]!, libelle: s.libelle, partie,
          description: `${sousSeuil} ${m.sens === 'CREDIT' ? 'apports' : 'retraits'} sous le seuil du ${debut.split('-').reverse().join('/')} au `
            + `${m.dateOperation.split('-').reverse().join('/')}, pour ${montantLisible(cumulSous, 'XAF')} au total (seuil ${montantLisible(s.seuil, 'XAF')}) ; `
            + `le dernier est ${m.numero}.`,
          contexte: { operations: sousSeuil, cumul: cumulSous, seuil: s.seuil, depuis: debut },
        });
      }
    }
    if (s.type === 'COMPTE_INACTIF_REACTIVE' && s.periode) {
      const dernier = await dernierMouvement(tx, m);
      if (dernier && joursEntre(dernier, m.dateOperation) > s.periode) {
        levees.push({
          type: s.type, scenario: s, regle: REGLE_PAR_SCENARIO[s.type]!, libelle: s.libelle, partie,
          description: `${m.numero} (${m.typeOperation}) de ${montant} : aucun mouvement d'espèces sur le compte ${m.compte} `
            + `depuis le ${dernier.split('-').reverse().join('/')} (${joursEntre(dernier, m.dateOperation)} jours).`,
          contexte: { dernier, jours: joursEntre(dernier, m.dateOperation) },
        });
      }
    }
  }
  const lu = await lireParties(tx, idOperation);
  if (lu) levees.push(...reglesClient(lu.op, lu.parties));
  return lever(tx, auteur, { id: m.id, numero: m.numero, idSeance: m.idSeance }, levees);
}

/**
 * Règles attachées au client ou au compte, à la dernière validation d'une opération qui n'est pas un mouvement
 * d'espèces du back office (celui-ci passe par `surveillerMouvement`) ; renvoie les alertes levées.
 */
export async function surveillerOperation(tx: sql.Transaction, auteur: Auteur, idOperation: number) {
  const lu = await lireParties(tx, idOperation);
  if (!lu) return [];
  return lever(tx, auteur, lu.op, reglesClient(lu.op, lu.parties));
}

function reglesClient(op: OperationClient, parties: Partie[]): Levee[] {
  const levees: Levee[] = [];
  const montant = op.montant ? ` de ${montantLisible(op.montant, op.devise)}` : '';
  for (const p of parties) {
    const partie = { idClient: p.idClient, codeClient: p.codeClient, idCompteTitre: p.idCompteTitre };
    const objet = `${op.numero} (${op.typeOperation}${op.titre ? `, ${op.titre}` : ''})${montant} `
      + `${p.role === 'BENEFICIAIRE' ? 'au profit du' : 'sur le'} compte ${p.compte}`;
    const commun = { scenario: null, partie };
    if (p.ppe) {
      levees.push({
        ...commun, type: TYPE_PPE, regle: REGLE_PPE, libelle: 'Opération d’un client politiquement exposé',
        description: `${objet} d'un client politiquement exposé, ou proche d'une telle personne.`, contexte: { montant: op.montant },
      });
    }
    if (p.surveilleDepuis) {
      levees.push({
        ...commun, type: TYPE_SURVEILLANCE, regle: REGLE_SURVEILLANCE, libelle: 'Opération d’un client sous surveillance',
        description: `${objet} d'un client sous surveillance depuis le ${p.surveilleDepuis.split('-').reverse().join('/')}.`,
        contexte: { montant: op.montant, depuis: p.surveilleDepuis },
      });
    }
    if (p.paysRisque) {
      levees.push({
        ...commun, type: TYPE_JURIDICTION, regle: REGLE_JURIDICTION, libelle: 'Client lié à une juridiction à risque',
        description: `${objet} d'un client lié à une juridiction à risque : ${p.paysRisque}.`, contexte: { montant: op.montant, pays: p.paysRisque },
      });
    }
    if (p.sensible) {
      levees.push({
        ...commun, type: TYPE_COMPTE_SENSIBLE, regle: REGLE_COMPTE_SENSIBLE, libelle: 'Opération sur un compte sensible',
        description: `${objet}, compte marqué sensible.`, contexte: { montant: op.montant },
      });
    }
    if (p.personnel) {
      levees.push({
        ...commun, type: TYPE_PERSONNEL, regle: REGLE_PERSONNEL, libelle: 'Opération du personnel de la société',
        description: `${objet}, compte du personnel.`, contexte: { montant: op.montant },
      });
    }
    if (p.initie) {
      levees.push({
        ...commun, type: TYPE_INITIE, regle: REGLE_INITIE, libelle: 'Opération d’un initié sur son titre',
        description: `${objet} d'un client inscrit au registre des initiés de ${op.titre} (${p.initie}).`,
        contexte: { montant: op.montant, titre: op.titre, fonction: p.initie },
      });
    }
  }
  return levees;
}

/** Écrit les alertes dans la corbeille, au journal, et les signale aux destinataires de leur règle. */
async function lever(tx: sql.Transaction, auteur: Auteur, op: { id: number; numero: string; idSeance: number }, levees: Levee[]) {
  const alertes: { id: number; type: string }[] = [];
  for (const l of levees) {
    const r = await requete(tx)
      .input('client', sql.BigInt, l.partie.idClient)
      .input('scenario', sql.BigInt, l.scenario?.id ?? null)
      .input('type', sql.NVarChar(64), l.type)
      .input('libelle', sql.NVarChar(300), l.libelle)
      .input('op', sql.BigInt, op.id)
      .input('seance', sql.BigInt, op.idSeance)
      .input('description', sql.NVarChar(sql.MAX), l.description)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO conformite.alerte (id_client, id_scenario_alerte, type_alerte, libelle, type_entite, id_entite, id_seance, description, cree_par)
        OUTPUT CAST(INSERTED.id AS INT) AS id
        VALUES (@client, @scenario, @type, @libelle, N'OPERATION', @op, @seance, @description, @auteur)`);
    const id = Number(r.recordset[0]!.id);
    alertes.push({ id, type: l.type });
    await auditer(tx, {
      idUtilisateur: auteur.id, action: 'ALERTE_LABFT_LEVEE', entite: 'conformite.alerte', idEntite: id, idSeance: op.idSeance,
      idConnexion: auteur.idConnexion, detail: { type: l.type, scenario: l.scenario?.code ?? null, operation: op.numero, ...l.contexte },
    });
    await declencher(tx, l.regle, {
      idUtilisateur: auteur.id, idConnexion: auteur.idConnexion, refus: l.type,
      message: `${l.partie.codeClient} · ${l.description}`, objet: { type: 'ALERTE_LABFT', id }, diffusion: 'DESTINATAIRES',
      idCompteTitre: l.partie.idCompteTitre, contexte: { alerteLabFt: id },
    });
  }
  return alertes;
}
