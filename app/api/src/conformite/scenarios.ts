import { requete, sql } from '../db.js';
import type { Auteur } from '../noyau/auteur.js';
import { declencher } from '../noyau/alertes.js';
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
 *  - Client politiquement exposé, ou proche d'une telle personne (ALR-104, type OPERATION_CLIENT_PPE d'Atlantis).
 *  - Client placé sous surveillance par la conformité (ALR-108, Q-92).
 *  - Client lié à un pays à risque en vigueur — nationalité, résidence, adresse, provenance ou destination des fonds
 *    (ALR-111).
 *
 * Les seuils sont en XAF : un compte espèces dans une autre devise n'est soumis qu'aux deux derniers.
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
  ppe: boolean;
  surveilleDepuis: string | null;
  paysRisque: string | null;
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
           CAST(cl.id AS INT) AS idClient, t.code AS codeClient,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM referentiel.client_kyc k WHERE k.id_client = cl.id
                                    AND ((k.ppe = 1 AND (k.date_fin_ppe IS NULL OR k.date_fin_ppe >= o.date_operation)) OR k.proche_ppe = 1))
                     THEN 1 ELSE 0 END AS BIT) AS ppe,
           (SELECT ${jour('MIN(s.date_debut)', 'x')} FROM conformite.client_surveillance s WHERE s.id_client = cl.id
              AND s.date_debut <= o.date_operation AND (s.date_fin IS NULL OR s.date_fin >= o.date_operation)) AS surveilleDepuis,
           (SELECT STRING_AGG(p.libelle, N', ') WITHIN GROUP (ORDER BY p.libelle) FROM referentiel.pays p
            WHERE EXISTS (SELECT 1 FROM conformite.element_risque er WHERE er.type_element = N'PAYS' AND er.id_pays = p.id
                            AND er.date_debut <= o.date_operation AND (er.date_fin IS NULL OR er.date_fin >= o.date_operation))
              AND (p.id = cl.id_pays_residence
                   OR p.code_alpha2 IN (SELECT pp.nationalite FROM referentiel.client_personne_physique pp WHERE pp.id_tiers = cl.id_tiers
                                        UNION ALL SELECT pm.nationalite FROM referentiel.client_personne_morale pm WHERE pm.id_tiers = cl.id_tiers)
                   OR p.id IN (SELECT a.id_pays FROM referentiel.tiers_adresse a WHERE a.id_tiers = cl.id_tiers)
                   OR p.id IN (SELECT v.id_pays FROM referentiel.client_kyc k
                               CROSS APPLY (VALUES (k.id_pays_provenance_fonds), (k.id_pays_destination_fonds)) v(id_pays)
                               WHERE k.id_client = cl.id))) AS paysRisque
    FROM tenue.operation o
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    JOIN tenue.compte_especes ce ON ce.id = o.id_compte_especes
    JOIN referentiel.client cl ON cl.id = ct.id_client
    JOIN referentiel.tiers t ON t.id = cl.id_tiers
    WHERE o.id = @op AND o.id_operation_contrepassee IS NULL AND ty.sens_especes IN (N'CREDIT', N'DEBIT')`);
  const m = r.recordset[0];
  return m ? ({ ...m, montant: Number(m.montant), ppe: Boolean(m.ppe) } as Mouvement) : null;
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
}

/** Applique les scénarios au mouvement ; renvoie les alertes levées. */
export async function surveillerMouvement(tx: sql.Transaction, auteur: Auteur, idOperation: number) {
  const m = await lireMouvement(tx, idOperation);
  if (!m) return [];
  const xaf = m.devise === 'XAF';
  const montant = montantLisible(m.montant, m.devise);
  const levees: Levee[] = [];

  for (const s of await scenariosApplicables(tx, m)) {
    if (s.type === 'MONTANT_INHABITUEL' && xaf && s.seuil !== null && m.montant >= s.seuil) {
      levees.push({
        type: s.type, scenario: s, regle: REGLE_PAR_SCENARIO[s.type]!, libelle: s.libelle,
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
          type: s.type, scenario: s, regle: REGLE_PAR_SCENARIO[s.type]!, libelle: s.libelle,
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
          type: s.type, scenario: s, regle: REGLE_PAR_SCENARIO[s.type]!, libelle: s.libelle,
          description: `${m.numero} (${m.typeOperation}) de ${montant} : aucun mouvement d'espèces sur le compte ${m.compte} `
            + `depuis le ${dernier.split('-').reverse().join('/')} (${joursEntre(dernier, m.dateOperation)} jours).`,
          contexte: { dernier, jours: joursEntre(dernier, m.dateOperation) },
        });
      }
    }
  }
  if (m.ppe) {
    levees.push({
      type: TYPE_PPE, scenario: null, regle: REGLE_PPE, libelle: 'Opération d’un client politiquement exposé',
      description: `${m.numero} (${m.typeOperation}) de ${montant} sur le compte ${m.compte} d'un client politiquement exposé, ou proche d'une telle personne.`,
      contexte: { montant: m.montant },
    });
  }
  if (m.surveilleDepuis) {
    levees.push({
      type: TYPE_SURVEILLANCE, scenario: null, regle: REGLE_SURVEILLANCE, libelle: 'Opération d’un client sous surveillance',
      description: `${m.numero} (${m.typeOperation}) de ${montant} sur le compte ${m.compte} d'un client sous surveillance depuis le `
        + `${m.surveilleDepuis.split('-').reverse().join('/')}.`,
      contexte: { montant: m.montant, depuis: m.surveilleDepuis },
    });
  }
  if (m.paysRisque) {
    levees.push({
      type: TYPE_JURIDICTION, scenario: null, regle: REGLE_JURIDICTION, libelle: 'Client lié à une juridiction à risque',
      description: `${m.numero} (${m.typeOperation}) de ${montant} sur le compte ${m.compte} d'un client lié à une juridiction à risque : ${m.paysRisque}.`,
      contexte: { montant: m.montant, pays: m.paysRisque },
    });
  }

  const alertes: { id: number; type: string }[] = [];
  for (const l of levees) {
    const r = await requete(tx)
      .input('client', sql.BigInt, m.idClient)
      .input('scenario', sql.BigInt, l.scenario?.id ?? null)
      .input('type', sql.NVarChar(64), l.type)
      .input('libelle', sql.NVarChar(300), l.libelle)
      .input('op', sql.BigInt, m.id)
      .input('seance', sql.BigInt, m.idSeance)
      .input('description', sql.NVarChar(sql.MAX), l.description)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO conformite.alerte (id_client, id_scenario_alerte, type_alerte, libelle, type_entite, id_entite, id_seance, description, cree_par)
        OUTPUT CAST(INSERTED.id AS INT) AS id
        VALUES (@client, @scenario, @type, @libelle, N'OPERATION', @op, @seance, @description, @auteur)`);
    const id = Number(r.recordset[0]!.id);
    alertes.push({ id, type: l.type });
    await auditer(tx, {
      idUtilisateur: auteur.id, action: 'ALERTE_LABFT_LEVEE', entite: 'conformite.alerte', idEntite: id, idSeance: m.idSeance,
      idConnexion: auteur.idConnexion, detail: { type: l.type, scenario: l.scenario?.code ?? null, operation: m.numero, ...l.contexte },
    });
    await declencher(tx, l.regle, {
      idUtilisateur: auteur.id, idConnexion: auteur.idConnexion, refus: l.type,
      message: `${m.codeClient} · ${l.description}`, objet: { type: 'ALERTE_LABFT', id }, diffusion: 'DESTINATAIRES',
      idCompteTitre: m.idCompteTitre, contexte: { alerteLabFt: id },
    });
  }
  return alertes;
}
