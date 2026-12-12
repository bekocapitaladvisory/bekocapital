import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import * as ordres from './ordres.js';
import { seanceOuverte } from './negociation.js';

/**
 * Ordres groupés (EXF-160) : un même ordre de bourse réparti sur les comptes d'un groupe de clients, d'un mode de
 * gestion, d'un profil investisseur ou d'un type de client. Chaque compte reçoit son ordre dans marche.ordre, relié par
 * id_ordre_groupe ; la validation et la transmission se font sur l'ensemble.
 */

const PREFIXE = 'OGP';

export interface CriteresGroupe {
  idGroupeClient?: number | null;
  modeGestion?: string | null;
  profilInvestissement?: string | null;
  idTypeClient?: number | null;
}

const auMoinsUnCritere = (c: CriteresGroupe) =>
  c.idGroupeClient != null || c.modeGestion != null || c.profilInvestissement != null || c.idTypeClient != null;

/** Comptes opérationnels visibles qui répondent aux critères (intersection des filtres renseignés). */
export async function comptesEligibles(ex: Executant, l: Lecteur, c: CriteresGroupe) {
  if (!auMoinsUnCritere(c)) {
    throw new ErreurMetier(400, 'CRITERES_GROUPE_VIDES', 'Indiquez au moins un critère : groupe, mode de gestion, profil ou type de client.');
  }
  const r = await avecLecteur(requete(ex), l)
    .input('groupe', sql.BigInt, c.idGroupeClient ?? null)
    .input('mode', sql.NVarChar(64), c.modeGestion ?? null)
    .input('profil', sql.NVarChar(64), c.profilInvestissement ?? null)
    .input('typeClient', sql.BigInt, c.idTypeClient ?? null).query(`
    SELECT DISTINCT CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS compte, t.nom_ou_raison_sociale AS client,
           gc.code AS groupeClient, ct.mode_gestion AS modeGestion, cpi.profil_resultat AS profilInvestissement
    FROM tenue.compte_titre ct
    JOIN referentiel.client cl ON cl.id = ct.id_client
    JOIN referentiel.tiers t ON t.id = cl.id_tiers
    LEFT JOIN referentiel.groupe_client gc ON gc.id = cl.id_groupe_client
    OUTER APPLY (SELECT TOP (1) profil_resultat FROM tenue.compte_profil_investissement cpi0
                 WHERE cpi0.id_compte_titre = ct.id ORDER BY cpi0.date_evaluation DESC) cpi
    WHERE ct.statut = N'OPERATIONNEL' AND ${compteVisible('ct')}
      AND (@groupe IS NULL OR cl.id_groupe_client = @groupe)
      AND (@mode IS NULL OR ct.mode_gestion = @mode)
      AND (@profil IS NULL OR cpi.profil_resultat = @profil)
      AND (@typeClient IS NULL OR cl.id_type_client = @typeClient)
    ORDER BY ct.numero`);
  return r.recordset;
}

export interface LigneGroupe {
  idCompteTitre: number;
  quantite: number;
}

export interface SaisieGroupe extends CriteresGroupe {
  libelle: string | null;
  ordre: Omit<ordres.SaisieOrdre, 'idCompteTitre'>;
  /** Une ligne par compte ; si absent, la même quantite s'applique à tous les comptes éligibles. */
  lignes?: LigneGroupe[];
}

const LISTE_GROUPE = `
  SELECT CAST(g.id AS INT) AS id, g.numero, g.libelle, g.statut, g.sens, ${jour('s.date_seance', 'dateSeance')},
         CAST(g.id_titre AS INT) AS idTitre, ti.code AS titre, ti.libelle AS titreLibelle,
         gc.code AS groupeClient, g.mode_gestion AS modeGestion, g.profil_investissement AS profilInvestissement,
         CAST(g.id_type_client AS INT) AS idTypeClient, tc.code AS typeClient,
         g.cree_par AS saisiPar, CONVERT(CHAR(19), g.cree_le, 126) AS saisiLe,
         (SELECT COUNT(*) FROM marche.ordre o WHERE o.id_ordre_groupe = g.id) AS ordres,
         (SELECT COUNT(*) FROM marche.ordre o WHERE o.id_ordre_groupe = g.id AND o.statut = N'SAISI') AS ordresASaisir
  FROM marche.ordre_groupe g
  JOIN tenue.seance s ON s.id = g.id_seance
  JOIN referentiel.titre ti ON ti.id = g.id_titre
  LEFT JOIN referentiel.groupe_client gc ON gc.id = g.id_groupe_client
  LEFT JOIN referentiel.type_client tc ON tc.id = g.id_type_client`;

async function lireGroupe(ex: Executant, l: Lecteur, id: number, verrou = false) {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    ${LISTE_GROUPE.replace('FROM marche.ordre_groupe g', `FROM marche.ordre_groupe g${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)}
    WHERE g.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'GROUPE_ORDRE_INCONNU', 'Ordre groupé introuvable.');
  return r.recordset[0] as Record<string, unknown>;
}

async function idsOrdres(ex: Executant, idGroupe: number, statuts?: string[]) {
  const r = await requete(ex).input('g', sql.BigInt, idGroupe).input('statuts', sql.NVarChar(200), statuts?.join(',') ?? null).query(`
    SELECT CAST(id AS INT) AS id FROM marche.ordre
    WHERE id_ordre_groupe = @g AND (@statuts IS NULL OR statut IN (SELECT value FROM STRING_SPLIT(@statuts, ',')))
    ORDER BY id`);
  return r.recordset.map((x) => Number(x.id));
}

export async function lister(ex: Executant, l: Lecteur, f: { recherche?: string; page: number }) {
  const r = await avecLecteur(requete(ex), l).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
    ${LISTE_GROUPE}
    WHERE EXISTS (SELECT 1 FROM marche.ordre o JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
                  WHERE o.id_ordre_groupe = g.id AND ${compteVisible('ct')})
      AND (@motif IS NULL OR g.numero LIKE @motif ESCAPE N'\\' OR g.libelle LIKE @motif ESCAPE N'\\'
           OR ti.code LIKE @motif ESCAPE N'\\' OR gc.code LIKE @motif ESCAPE N'\\')
    ORDER BY g.cree_le DESC, g.id DESC
    OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({ ...x, ordres: Number(x.ordres), ordresASaisir: Number(x.ordresASaisir) })));
}

export async function fiche(ex: Executant, l: Lecteur, id: number, login: string) {
  const g = await lireGroupe(ex, l, id);
  const lignes = await requete(ex).input('g', sql.BigInt, id).query(`
    SELECT CAST(o.id AS INT) AS id, o.numero, o.statut, o.quantite, o.montant_estime AS montantEstime,
           ct.numero AS compte, t.nom_ou_raison_sociale AS client
    FROM marche.ordre o
    JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE o.id_ordre_groupe = @g ORDER BY ct.numero`);
  const statut = g.statut as string;
  return {
    groupe: g,
    ordres: lignes.recordset.map((x) => ({ ...x, quantite: Number(x.quantite), montantEstime: x.montantEstime == null ? null : Number(x.montantEstime) })),
    actions: {
      valider: statut === 'SAISI' && Number(g.ordresASaisir) > 0,
      transmettre: statut === 'VALIDE',
      annuler: ['SAISI', 'VALIDE'].includes(statut),
    },
  };
}

/** Crée l'en-tête groupé et un ordre par compte ; le premier échec de contrôle annule toute la saisie. */
export async function saisir(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieGroupe) {
  if (!auMoinsUnCritere(s)) {
    throw new ErreurMetier(400, 'CRITERES_GROUPE_VIDES', 'Indiquez au moins un critère de ciblage des comptes.');
  }
  const seance = await seanceOuverte(tx);
  const eligibles = await comptesEligibles(tx, l, s);
  if (eligibles.length < 2) {
    throw new ErreurMetier(409, 'GROUPE_ORDRE_TROP_PETIT', 'Un ordre groupé concerne au moins deux comptes opérationnels.');
  }
  const parCompte = new Map<number, number>();
  const idsEligibles = new Set(eligibles.map((e) => e.idCompteTitre as number));
  if (s.lignes?.length) {
    for (const lg of s.lignes) {
      if (!idsEligibles.has(lg.idCompteTitre)) {
        throw new ErreurMetier(400, 'COMPTE_HORS_CRITERES', `Le compte ${lg.idCompteTitre} ne correspond pas aux critères.`);
      }
      parCompte.set(lg.idCompteTitre, lg.quantite);
    }
    if (parCompte.size < 2) {
      throw new ErreurMetier(409, 'GROUPE_ORDRE_TROP_PETIT', 'Un ordre groupé concerne au moins deux comptes.');
    }
  } else {
    for (const e of eligibles) parCompte.set(e.idCompteTitre as number, s.ordre.quantite);
  }

  const numero = await prochainNumero(tx, PREFIXE, Number(seance.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('seance', sql.BigInt, seance.id)
    .input('libelle', sql.NVarChar(255), s.libelle)
    .input('titre', sql.BigInt, s.ordre.idTitre)
    .input('sens', sql.NVarChar(64), s.ordre.sens)
    .input('groupe', sql.BigInt, s.idGroupeClient ?? null)
    .input('mode', sql.NVarChar(64), s.modeGestion ?? null)
    .input('profil', sql.NVarChar(64), s.profilInvestissement ?? null)
    .input('typeClient', sql.BigInt, s.idTypeClient ?? null)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
    DECLARE @ins TABLE (id BIGINT);
    INSERT INTO marche.ordre_groupe (numero, id_seance, libelle, id_titre, sens, id_groupe_client, mode_gestion, profil_investissement, id_type_client, statut, cree_par)
    OUTPUT INSERTED.id INTO @ins
    VALUES (@numero, @seance, @libelle, @titre, @sens, @groupe, @mode, @profil, @typeClient, N'SAISI', @auteur);
    SELECT CAST(id AS INT) AS id FROM @ins`);
  const idGroupe = Number(ins.recordset[0]!.id);

  const crees = [];
  for (const [idCompteTitre, quantite] of parCompte) {
    const o = await ordres.saisir(tx, auteur, l, { ...s.ordre, idCompteTitre, quantite }, idGroupe);
    crees.push(o);
  }

  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'ORDRE_GROUPE_SAISI', entite: 'marche.ordre_groupe', idEntite: idGroupe,
    idSeance: seance.id, idConnexion: auteur.idConnexion,
    detail: { numero, comptes: crees.length, sens: s.ordre.sens, titre: s.ordre.idTitre },
  });
  return { id: idGroupe, numero, statut: 'SAISI' as const, ordres: crees };
}

export async function valider(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number) {
  const g = await lireGroupe(tx, l, id, true);
  if (g.statut !== 'SAISI') throw new ErreurMetier(409, 'GROUPE_ORDRE_NON_MODIFIABLE', 'Seul un ordre groupé saisi se valide.');
  const ids = await idsOrdres(tx, id, ['SAISI']);
  if (!ids.length) throw new ErreurMetier(409, 'GROUPE_ORDRE_VIDE', 'Aucun ordre en attente de validation dans ce groupe.');
  for (const idOrdre of ids) await ordres.valider(tx, auteur, l, idOrdre);
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.ordre_groupe SET statut = N'VALIDE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'ORDRE_GROUPE_VALIDE', entite: 'marche.ordre_groupe', idEntite: id,
    idConnexion: auteur.idConnexion, detail: { numero: g.numero, ordres: ids.length },
  });
  return { id, statut: 'VALIDE' as const };
}

export async function transmettre(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, mode: ordres.Transmission) {
  const g = await lireGroupe(tx, l, id, true);
  if (g.statut !== 'VALIDE') throw new ErreurMetier(409, 'GROUPE_ORDRE_NON_MODIFIABLE', 'Seul un ordre groupé validé se transmet.');
  const ids = await idsOrdres(tx, id, ['VALIDE']);
  for (const idOrdre of ids) await ordres.transmettre(tx, auteur, l, idOrdre, mode);
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.ordre_groupe SET statut = N'TRANSMIS', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  return { id, statut: 'TRANSMIS' as const };
}

export async function annuler(tx: sql.Transaction, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const g = await lireGroupe(tx, l, id, true);
  if (!['SAISI', 'VALIDE'].includes(g.statut as string)) {
    throw new ErreurMetier(409, 'GROUPE_ORDRE_NON_MODIFIABLE', 'Seuls un ordre groupé saisi ou validé s’annule.');
  }
  const ids = await idsOrdres(tx, id);
  for (const idOrdre of ids) {
    try {
      await ordres.annuler(tx, auteur, l, idOrdre, motif);
    } catch (err) {
      if (!(err instanceof ErreurMetier) || err.code !== 'ORDRE_NON_MODIFIABLE') throw err;
    }
  }
  await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE marche.ordre_groupe SET statut = N'ANNULE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  return { id, statut: 'ANNULE' as const };
}