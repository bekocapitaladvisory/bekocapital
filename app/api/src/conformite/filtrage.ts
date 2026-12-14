import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import { declencher } from '../noyau/alertes.js';
import type { Auteur } from '../noyau/auteur.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { jourDeReference } from './surveillance.js';

/**
 * Filtrage des clients sur les listes de sanctions, de personnes politiquement exposées et la liste interne
 * (EXF-240, ALR-103, Q-17, Q-92). En attendant le fournisseur de listes (Q-17), le rapprochement est fait ici, sur les
 * noms : accents, ponctuation, civilités et formes juridiques retirés, chaque mot comparé (Jaro-Winkler) au mot le plus
 * proche de l'autre nom. Une similarité de 85 % ou plus (ALR-103) est une correspondance, à examiner par la conformité :
 *
 *  - confirmée sur une liste de sanctions : le client est interdit de toute opération (gel des avoirs) ;
 *  - confirmée sur une liste de PPE : le client est marqué politiquement exposé dans son KYC ;
 *  - confirmée sur la liste interne : le client est placé sous surveillance ;
 *  - écartée : homonyme ; la même personne n'est plus signalée pour ce nom de cette liste, même dans ses versions suivantes.
 *
 * Une correspondance en attente ou confirmée sur une liste de sanctions arrête l'ouverture de compte (ALR-103, bloquante).
 * Chaque filtrage d'un client désigné (entrée en relation, demande manuelle) est tracé ; la mise à jour d'une liste ne
 * trace que les clients qu'elle signale.
 */

export const SEUIL_CORRESPONDANCE = 85;
export const REGLE_CORRESPONDANCE = 'ALR-103';
export const TYPE_ALERTE = 'CORRESPONDANCE_LISTE';
export const DECISIONS = ['CONFIRMEE', 'ECARTEE'] as const;
export type Declencheur = 'ENTREE_RELATION' | 'PERIODIQUE' | 'MISE_A_JOUR_LISTE' | 'MANUEL';
const FOURNISSEUR = 'BEKO (rapprochement interne)';

// ---------------------------------------------------------------------------------------------------------------
// Rapprochement des noms

const MOTS_VIDES = new Set([
  'M', 'MR', 'MME', 'MLLE', 'MM', 'DR', 'PR', 'ME', 'MRS', 'MS', 'MISS', 'SIR',
  'SA', 'SARL', 'SAS', 'SASU', 'SNC', 'GIE', 'ETS', 'STE', 'SOCIETE', 'LTD', 'LLC', 'INC', 'PLC', 'GMBH', 'CO', 'CORP',
  'DE', 'DU', 'DES', 'LA', 'LE', 'LES', 'ET', 'AND', 'THE', 'OF',
]);

/** Mots significatifs d'un nom, sans accents ni ponctuation, en majuscules. */
export function mots(nom: string): string[] {
  return nom.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()
    .split(' ').filter((m) => m.length > 1 && !MOTS_VIDES.has(m));
}

/** Clé d'un nom, indépendante de l'ordre des mots : sert à retrouver une décision d'une version de liste à l'autre. */
export const cleNom = (nom: string) => [...mots(nom)].sort().join(' ');

export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const portee = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const vusA = new Array<boolean>(a.length).fill(false);
  const vusB = new Array<boolean>(b.length).fill(false);
  let communs = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - portee); j < Math.min(b.length, i + portee + 1); j++) {
      if (vusB[j] || a[i] !== b[j]) continue;
      vusA[i] = true;
      vusB[j] = true;
      communs++;
      break;
    }
  }
  if (!communs) return 0;
  let transpositions = 0;
  for (let i = 0, j = 0; i < a.length; i++) {
    if (!vusA[i]) continue;
    while (!vusB[j]) j++;
    if (a[i] !== b[j]) transpositions++;
    j++;
  }
  const jaro = (communs / a.length + communs / b.length + (communs - transpositions / 2) / communs) / 3;
  let prefixe = 0;
  while (prefixe < 4 && a[prefixe] === b[prefixe]) prefixe++;
  return jaro + prefixe * 0.1 * (1 - jaro);
}

/**
 * Similarité de deux noms, de 0 à 100 : chaque mot du nom le plus court est apparié au mot restant le plus proche de
 * l'autre ; la moyenne, pondérée par la longueur des mots, est minorée quand l'autre nom a des mots en plus (15 % au
 * plus). Un nom d'un seul mot face à un nom de plusieurs ne dépasse pas 80 : il ne suffit pas à désigner quelqu'un.
 */
export function similarite(nomA: string, nomB: string): number {
  const a = mots(nomA);
  const b = mots(nomB);
  if (!a.length || !b.length) return 0;
  const [court, long] = a.length <= b.length ? [a, b] : [b, a];
  const libres = [...long];
  let somme = 0;
  let poids = 0;
  for (const m of court) {
    let meilleur = 0;
    let rang = -1;
    libres.forEach((x, i) => {
      const s = jaroWinkler(m, x);
      if (s > meilleur) { meilleur = s; rang = i; }
    });
    if (rang >= 0) libres.splice(rang, 1);
    somme += meilleur * m.length;
    poids += m.length;
  }
  let score = (somme / poids) * (0.85 + 0.15 * (court.length / long.length));
  if (court.length === 1 && long.length > 1) score = Math.min(score, 0.8);
  return Math.round(score * 10_000) / 100;
}

// ---------------------------------------------------------------------------------------------------------------
// Filtrage

interface Personne { idTiers: number; idClient: number; code: string; type: 'PP' | 'PM'; noms: string[]; idCompteTitre: number | null }
interface Inscrit { id: number; codeListe: string; typeListe: string; libelleListe: string; type: 'PP' | 'PM'; nom: string; noms: string[] }

async function personnes(ex: Executant, idsTiers: number[] | null): Promise<Personne[]> {
  const r = await requete(ex).input('ids', sql.NVarChar(sql.MAX), idsTiers ? JSON.stringify(idsTiers) : null).query(`
    SELECT CAST(t.id AS INT) AS idTiers, CAST(cl.id AS INT) AS idClient, t.code, t.type_tiers AS type, t.nom_ou_raison_sociale AS nom,
           pp.nom AS nomPp, pp.prenom, pp.nom_jeune_fille AS nomJeuneFille, pm.raison_sociale AS raisonSociale,
           (SELECT TOP (1) CAST(ct.id AS INT) FROM tenue.compte_titre ct WHERE ct.id_client = cl.id ORDER BY ct.id) AS idCompteTitre
    FROM referentiel.client cl
    JOIN referentiel.tiers t ON t.id = cl.id_tiers
    LEFT JOIN referentiel.client_personne_physique pp ON pp.id_tiers = t.id
    LEFT JOIN referentiel.client_personne_morale pm ON pm.id_tiers = t.id
    WHERE (@ids IS NULL AND cl.statut <> N'INACTIF') OR t.id IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
  return r.recordset.map((x) => ({
    idTiers: x.idTiers, idClient: x.idClient, code: x.code, type: x.type === 'PM' ? 'PM' : 'PP', idCompteTitre: x.idCompteTitre,
    noms: [...new Set([x.nom, x.nomPp && `${x.nomPp} ${x.prenom ?? ''}`, x.nomJeuneFille && `${x.nomJeuneFille} ${x.prenom ?? ''}`, x.raisonSociale]
      .filter((n): n is string => Boolean(n && n.trim())))],
  }));
}

/** Personnes inscrites et non radiées des listes actives (d'une liste, ou d'une seule inscription). */
async function inscrits(ex: Executant, cible: { idListe?: number; idEntree?: number }): Promise<Inscrit[]> {
  const r = await requete(ex).input('liste', sql.BigInt, cible.idListe ?? null).input('entree', sql.BigInt, cible.idEntree ?? null).query(`
    SELECT CAST(e.id AS INT) AS id, l.code AS codeListe, l.type_liste AS typeListe, l.libelle AS libelleListe, e.type_personne AS type,
           e.nom_ou_raison_sociale AS nom, e.autres_noms AS autresNoms
    FROM conformite.liste_sanction_entree e
    JOIN conformite.liste_sanction l ON l.id = e.id_liste_sanction AND l.actif = 1
    WHERE (e.date_radiation IS NULL OR e.date_radiation > CAST(GETDATE() AS DATE))
      AND (@liste IS NULL OR l.id = @liste) AND (@entree IS NULL OR e.id = @entree)`);
  return r.recordset.map((x) => ({
    ...x, noms: [x.nom, ...String(x.autresNoms ?? '').split(/[;|\n]/).map((n: string) => n.trim()).filter(Boolean)],
  })) as Inscrit[];
}

/** Ce qui a déjà été signalé à une personne : liste et clé du nom, quelle que soit la version de la liste. */
async function dejaSignales(ex: Executant, idsTiers: number[]) {
  const r = await requete(ex).input('ids', sql.NVarChar(sql.MAX), JSON.stringify(idsTiers)).query(`
    SELECT CAST(f.id_tiers AS INT) AS idTiers, l.code AS codeListe, e.nom_ou_raison_sociale AS nom
    FROM conformite.filtrage_resultat fr
    JOIN conformite.filtrage f ON f.id = fr.id_filtrage
    JOIN conformite.liste_sanction_entree e ON e.id = fr.id_liste_sanction_entree
    JOIN conformite.liste_sanction l ON l.id = e.id_liste_sanction
    WHERE f.id_tiers IN (SELECT CAST(value AS BIGINT) FROM OPENJSON(@ids))`);
  return new Set(r.recordset.map((x) => `${x.idTiers}|${x.codeListe}|${cleNom(x.nom)}`));
}

export function correspondances(p: Personne, liste: Inscrit[]) {
  const trouvees: { inscrit: Inscrit; score: number }[] = [];
  for (const i of liste) {
    if (i.type !== p.type) continue;
    let meilleur = 0;
    for (const a of p.noms) for (const b of i.noms) meilleur = Math.max(meilleur, similarite(a, b));
    if (meilleur >= SEUIL_CORRESPONDANCE) trouvees.push({ inscrit: i, score: meilleur });
  }
  return trouvees.sort((x, y) => y.score - x.score);
}

export interface Demande {
  /** Tiers à filtrer ; aucun : tous les clients actifs ou prospects. */
  idsTiers?: number[];
  declencheur: Declencheur;
  idListe?: number;
  idEntree?: number;
}

/** Filtre des clients et inscrit les correspondances nouvelles, chacune à examiner ; renvoie le bilan. */
export async function filtrer(tx: sql.Transaction, auteur: Auteur, d: Demande) {
  const gens = await personnes(tx, d.idsTiers ?? null);
  const liste = await inscrits(tx, { idListe: d.idListe, idEntree: d.idEntree });
  const connus = gens.length ? await dejaSignales(tx, gens.map((p) => p.idTiers)) : new Set<string>();
  const tracerTout = d.declencheur === 'ENTREE_RELATION' || d.declencheur === 'MANUEL';
  const manuel = d.declencheur === 'MANUEL';
  let signales = 0;
  let total = 0;
  const alertes: number[] = [];

  for (const p of gens) {
    const nouvelles = correspondances(p, liste).filter((c) => !connus.has(`${p.idTiers}|${c.inscrit.codeListe}|${cleNom(c.inscrit.nom)}`));
    if (!nouvelles.length && !tracerTout) continue;
    const f = await requete(tx).input('t', sql.BigInt, p.idTiers).input('decl', sql.NVarChar(32), d.declencheur)
      .input('res', sql.NVarChar(32), nouvelles.length ? 'CORRESPONDANCE' : 'AUCUNE_CORRESPONDANCE')
      .input('fournisseur', sql.NVarChar(128), FOURNISSEUR).input('u', sql.BigInt, manuel ? auteur.id : null)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO conformite.filtrage (id_tiers, declencheur, resultat, fournisseur, effectue_par, cree_par)
        OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@t, @decl, @res, @fournisseur, @u, @auteur)`);
    const idFiltrage = Number(f.recordset[0]!.id);
    if (!nouvelles.length) continue;
    signales++;
    total += nouvelles.length;
    await requete(tx).input('f', sql.BigInt, idFiltrage)
      .input('lignes', sql.NVarChar(sql.MAX), JSON.stringify(nouvelles.map((c) => ({ e: c.inscrit.id, s: c.score }))))
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO conformite.filtrage_resultat (id_filtrage, id_liste_sanction_entree, score, cree_par)
        SELECT @f, e, s, @auteur FROM OPENJSON(@lignes) WITH (e BIGINT, s DECIMAL(5, 2))`);

    const detail = nouvelles.slice(0, 5).map((c) => `${c.inscrit.nom} (${c.inscrit.libelleListe}, ${c.score.toLocaleString('fr-FR')} %)`).join(' ; ');
    const description = `Filtrage ${d.declencheur === 'MISE_A_JOUR_LISTE' ? 'à la mise à jour d’une liste' : d.declencheur === 'ENTREE_RELATION' ? 'à l’entrée en relation' : 'manuel'} : `
      + `${nouvelles.length} correspondance${nouvelles.length > 1 ? 's' : ''} pour ${p.code} — ${detail}${nouvelles.length > 5 ? '…' : ''}.`;
    const a = await requete(tx).input('client', sql.BigInt, p.idClient).input('type', sql.NVarChar(64), TYPE_ALERTE)
      .input('libelle', sql.NVarChar(300), 'Correspondance sur une liste de sanctions ou de PPE').input('description', sql.NVarChar(sql.MAX), description)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO conformite.alerte (id_client, type_alerte, libelle, type_entite, id_entite, id_seance, description, cree_par)
        OUTPUT CAST(INSERTED.id AS INT) AS id
        VALUES (@client, @type, @libelle, N'CLIENT', @client, (SELECT id FROM tenue.seance WHERE statut = N'OUVERTE'), @description, @auteur)`);
    const idAlerte = Number(a.recordset[0]!.id);
    alertes.push(idAlerte);
    await auditer(tx, {
      idUtilisateur: auteur.id, action: 'ALERTE_LABFT_LEVEE', entite: 'conformite.alerte', idEntite: idAlerte, idConnexion: auteur.idConnexion,
      detail: { type: TYPE_ALERTE, client: p.code, filtrage: idFiltrage, correspondances: nouvelles.map((c) => ({ entree: c.inscrit.id, score: c.score })) },
    });
    await declencher(tx, REGLE_CORRESPONDANCE, {
      idUtilisateur: auteur.id, idConnexion: auteur.idConnexion, refus: TYPE_ALERTE, message: description,
      objet: { type: 'ALERTE_LABFT', id: idAlerte }, diffusion: 'DESTINATAIRES', idCompteTitre: p.idCompteTitre ?? undefined,
      contexte: { alerteLabFt: idAlerte },
    });
  }
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'FILTRAGE_LABFT', entite: 'conformite.filtrage', idConnexion: auteur.idConnexion,
    detail: { declencheur: d.declencheur, clients: gens.length, inscrits: liste.length, signales, correspondances: total, liste: d.idListe, entree: d.idEntree },
  });
  return { clients: gens.length, inscrits: liste.length, signales, correspondances: total, alertes };
}

// ---------------------------------------------------------------------------------------------------------------
// Correspondances à examiner

/** DECIDEE : confirmées et écartées. */
export interface FiltreCorrespondances { page: number; decision?: (typeof DECISIONS)[number] | 'EN_ATTENTE' | 'DECIDEE'; recherche?: string; idClient?: number }

export async function listerCorrespondances(ex: Executant, l: Lecteur, f: FiltreCorrespondances) {
  const r = await avecLecteur(requete(ex), l)
    .input('decision', sql.NVarChar(32), f.decision ?? null).input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('client', sql.BigInt, f.idClient ?? null)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(fr.id AS INT) AS id, fr.score, fr.decision, fr.commentaire, CONVERT(CHAR(19), fr.decide_le, 126) + 'Z' AS decideLe,
             LTRIM(CONCAT(ud.prenom, N' ', ud.nom)) AS decidePar, CONVERT(CHAR(19), f.date_filtrage, 126) + 'Z' AS dateFiltrage,
             f.declencheur, CAST(cl.id AS INT) AS idClient, t.code AS codeClient, t.type_tiers AS typePersonne,
             CASE WHEN ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END AS nomClient,
             ${jour('pp.date_naissance', 'dateNaissanceClient')}, pp.lieu_naissance AS lieuNaissanceClient, pp.nationalite AS nationaliteClient,
             CAST(e.id AS INT) AS idEntree, e.nom_ou_raison_sociale AS nomInscrit, e.autres_noms AS autresNoms, e.dates_naissance AS datesNaissance,
             e.lieu_naissance AS lieuNaissance, pe.libelle AS paysInscrit, e.profession, e.reference_externe AS reference,
             ${jour('e.date_inscription', 'dateInscription')}, ls.code AS codeListe, ls.libelle AS libelleListe, ls.type_liste AS typeListe
      FROM conformite.filtrage_resultat fr
      JOIN conformite.filtrage f ON f.id = fr.id_filtrage
      JOIN referentiel.tiers t ON t.id = f.id_tiers
      JOIN referentiel.client cl ON cl.id_tiers = t.id
      LEFT JOIN referentiel.client_personne_physique pp ON pp.id_tiers = t.id
      JOIN conformite.liste_sanction_entree e ON e.id = fr.id_liste_sanction_entree
      JOIN conformite.liste_sanction ls ON ls.id = e.id_liste_sanction
      LEFT JOIN referentiel.pays pe ON pe.id = e.id_pays
      LEFT JOIN securite.utilisateur ud ON ud.id = fr.decide_par
      WHERE (@decision IS NULL OR fr.decision = @decision OR (@decision = N'DECIDEE' AND fr.decision <> N'EN_ATTENTE')) AND (@client IS NULL OR cl.id = @client)
        AND (@motif IS NULL OR t.code LIKE @motif ESCAPE N'\\' OR cl.numero_client LIKE @motif ESCAPE N'\\' OR e.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
             OR (${clientVisible('cl')} AND t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'))
      ORDER BY CASE WHEN fr.decision = N'EN_ATTENTE' THEN 0 ELSE 1 END, f.date_filtrage DESC, fr.score DESC, fr.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({ ...x, score: Number(x.score) })));
}

export async function listerFiltrages(ex: Executant, l: Lecteur, page: number) {
  const r = await avecLecteur(requete(ex), l).input('saut', sql.Int, (page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
    SELECT CAST(f.id AS INT) AS id, CONVERT(CHAR(19), f.date_filtrage, 126) + 'Z' AS date, f.declencheur, f.resultat, f.fournisseur,
           LTRIM(CONCAT(u.prenom, N' ', u.nom)) AS effectuePar, CAST(cl.id AS INT) AS idClient, t.code AS codeClient,
           CASE WHEN ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END AS nomClient,
           (SELECT COUNT(*) FROM conformite.filtrage_resultat fr WHERE fr.id_filtrage = f.id) AS correspondances
    FROM conformite.filtrage f
    JOIN referentiel.tiers t ON t.id = f.id_tiers
    JOIN referentiel.client cl ON cl.id_tiers = t.id
    LEFT JOIN securite.utilisateur u ON u.id = f.effectue_par
    ORDER BY f.date_filtrage DESC, f.id DESC
    OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({ ...x, correspondances: Number(x.correspondances) })));
}

export async function compteurs(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT (SELECT COUNT(*) FROM conformite.filtrage_resultat WHERE decision = N'EN_ATTENTE') AS aExaminer,
           (SELECT ${jour('MAX(date_filtrage)', 'x')} FROM conformite.filtrage) AS dernierFiltrage`);
  return { aExaminer: Number(r.recordset[0]!.aExaminer), dernierFiltrage: (r.recordset[0]!.dernierFiltrage as string | null) ?? null };
}

/** Décision sur une correspondance ; confirmée, elle produit sa mesure (voir l'en-tête). */
export async function decider(tx: sql.Transaction, auteur: Auteur, id: number, decision: (typeof DECISIONS)[number], commentaire: string) {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT fr.decision, CAST(cl.id AS INT) AS idClient, t.code AS codeClient, ls.code AS codeListe, ls.libelle AS libelleListe,
           ls.type_liste AS typeListe, e.nom_ou_raison_sociale AS nom, e.profession
    FROM conformite.filtrage_resultat fr WITH (UPDLOCK, HOLDLOCK)
    JOIN conformite.filtrage f ON f.id = fr.id_filtrage
    JOIN referentiel.client cl ON cl.id_tiers = f.id_tiers
    JOIN referentiel.tiers t ON t.id = f.id_tiers
    JOIN conformite.liste_sanction_entree e ON e.id = fr.id_liste_sanction_entree
    JOIN conformite.liste_sanction ls ON ls.id = e.id_liste_sanction
    WHERE fr.id = @id`);
  const c = r.recordset[0] as {
    decision: string; idClient: number; codeClient: string; codeListe: string; libelleListe: string; typeListe: string; nom: string; profession: string | null;
  } | undefined;
  if (!c) throw new ErreurMetier(404, 'CORRESPONDANCE_INCONNUE', 'Correspondance introuvable.');
  if (c.decision !== 'EN_ATTENTE') throw new ErreurMetier(409, 'DEJA_DECIDEE', 'Cette correspondance a déjà été examinée.');
  await requete(tx).input('id', sql.BigInt, id).input('d', sql.NVarChar(32), decision).input('u', sql.BigInt, auteur.id)
    .input('c', sql.NVarChar(sql.MAX), commentaire).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE conformite.filtrage_resultat SET decision = @d, decide_par = @u, decide_le = SYSUTCDATETIME(), commentaire = @c,
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);

  let mesure: 'INTERDICTION' | 'PPE' | 'SURVEILLANCE' | null = null;
  if (decision === 'CONFIRMEE') {
    const ref = await jourDeReference(tx);
    const motif = `Correspondance confirmée avec « ${c.nom} », ${c.libelleListe} (${c.codeListe}) : ${commentaire}`;
    const q = requete(tx).input('c', sql.BigInt, c.idClient).input('d', sql.Date, ref).input('motif', sql.NVarChar(sql.MAX), motif)
      .input('fonction', sql.NVarChar(255), c.profession?.slice(0, 255) ?? null)
      .input('u', sql.BigInt, auteur.id).input('auteur', sql.NVarChar(128), auteur.login);
    if (c.typeListe === 'SANCTION') {
      mesure = 'INTERDICTION';
      await q.query(`
        IF NOT EXISTS (SELECT 1 FROM conformite.interdiction_operation WITH (UPDLOCK, HOLDLOCK)
                       WHERE id_client = @c AND id_type_operation IS NULL AND (date_fin IS NULL OR date_fin >= @d))
          INSERT INTO conformite.interdiction_operation (id_client, id_type_operation, date_debut, motif, decide_par, cree_par)
          VALUES (@c, NULL, @d, @motif, @u, @auteur)`);
    } else if (c.typeListe === 'PPE') {
      mesure = 'PPE';
      await q.query(`
        IF EXISTS (SELECT 1 FROM referentiel.client_kyc WHERE id_client = @c)
          UPDATE referentiel.client_kyc
          SET ppe = 1, fonction_ppe = COALESCE(fonction_ppe, @fonction), date_debut_ppe = COALESCE(date_debut_ppe, @d), date_fin_ppe = NULL,
              modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
          WHERE id_client = @c
        ELSE INSERT INTO referentiel.client_kyc (id_client, ppe, fonction_ppe, date_debut_ppe, cree_par) VALUES (@c, 1, @fonction, @d, @auteur)`);
    } else {
      mesure = 'SURVEILLANCE';
      await q.query(`
        IF NOT EXISTS (SELECT 1 FROM conformite.client_surveillance WITH (UPDLOCK, HOLDLOCK)
                       WHERE id_client = @c AND (date_fin IS NULL OR date_fin >= @d))
          INSERT INTO conformite.client_surveillance (id_client, date_debut, motif, decide_par, cree_par) VALUES (@c, @d, @motif, @u, @auteur)`);
    }
  }
  await auditer(tx, {
    idUtilisateur: auteur.id, action: decision === 'CONFIRMEE' ? 'CORRESPONDANCE_CONFIRMEE' : 'CORRESPONDANCE_ECARTEE',
    entite: 'conformite.filtrage_resultat', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { client: c.codeClient, liste: c.codeListe, inscrit: c.nom, commentaire, mesure },
  });
  return { id, decision, mesure };
}

// ---------------------------------------------------------------------------------------------------------------
// Entrée en relation

/** Filtrage d'un client à l'envoi de sa demande d'ouverture en validation. */
export async function filtrerEntreeEnRelation(tx: sql.Transaction, auteur: Auteur, idClient: number) {
  const r = await requete(tx).input('c', sql.BigInt, idClient).query(`SELECT CAST(id_tiers AS INT) AS t FROM referentiel.client WHERE id = @c`);
  const idTiers = r.recordset[0]?.t as number | undefined;
  if (idTiers === undefined) return null;
  return filtrer(tx, auteur, { idsTiers: [idTiers], declencheur: 'ENTREE_RELATION' });
}

/** Refuse l'étape tant qu'une correspondance est à examiner, ou confirmée sur une liste de sanctions (ALR-103). */
export async function exigerFiltrageLeve(ex: Executant, idClient: number) {
  const r = await requete(ex).input('c', sql.BigInt, idClient).query(`
    SELECT SUM(CASE WHEN fr.decision = N'EN_ATTENTE' THEN 1 ELSE 0 END) AS enAttente,
           SUM(CASE WHEN fr.decision = N'CONFIRMEE' AND ls.type_liste = N'SANCTION' THEN 1 ELSE 0 END) AS sanctions
    FROM conformite.filtrage_resultat fr
    JOIN conformite.filtrage f ON f.id = fr.id_filtrage
    JOIN referentiel.client cl ON cl.id_tiers = f.id_tiers AND cl.id = @c
    JOIN conformite.liste_sanction_entree e ON e.id = fr.id_liste_sanction_entree
    JOIN conformite.liste_sanction ls ON ls.id = e.id_liste_sanction`);
  const enAttente = Number(r.recordset[0]?.enAttente ?? 0);
  const sanctions = Number(r.recordset[0]?.sanctions ?? 0);
  if (sanctions) {
    throw refusAlerte(REGLE_CORRESPONDANCE, new ErreurMetier(409, 'CLIENT_SUR_LISTE_DE_SANCTIONS',
      'Le client figure sur une liste de sanctions (correspondance confirmée par la conformité) : l’entrée en relation est refusée.'));
  }
  if (enAttente) {
    throw refusAlerte(REGLE_CORRESPONDANCE, new ErreurMetier(409, 'FILTRAGE_A_EXAMINER',
      `Le filtrage LAB-FT du client a relevé ${enAttente} correspondance${enAttente > 1 ? 's' : ''} que la conformité doit d’abord examiner `
      + '(Conformité › Listes et filtrage).'));
  }
}
