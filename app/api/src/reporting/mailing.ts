import type { FastifyBaseLogger } from 'fastify';
import { TAILLE_PAGE } from '../administration/journal.js';
import { enregistrerExecution } from '../administration/supervision.js';
import { enTransaction, requete, sql, type Executant, type Pool } from '../db.js';
import type { Depot } from '../documents/documents.js';
import { enteteEdition } from '../editions/entete.js';
import { MODES_MANDAT } from '../editions/documentsCompte.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { jourDe } from '../noyau/calendrier.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { contient } from '../noyau/recherche.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';
import { contenuArchive, editer } from './bibliotheque.js';
import { ETATS } from './etats.js';
import { dateFr } from './pdf.js';
import { expliquerEchec, type Courriel, type Transport } from './transport.js';

/**
 * Mailing (EXF-270, EXF-271, EXD-017, RGM-076, RGM-077). Un envoi est programmé pour une liste de comptes : message
 * public (le même texte à tous), mail privé (un compte) ou diffusion d'un état (chaque compte reçoit le sien, édité et
 * archivé pour lui). Le serveur envoie chaque minute ce qui est dû ; un destinataire en échec est retenté jusqu'à trois
 * fois, puis l'envoi passe dans « non envoyés », d'où il se relance. Les champs {Titulaire}, {NumeroCompte}, {Societe}
 * et les paramètres de l'état sont remplacés dans l'objet et le message.
 */

export const TYPES_ENVOI = ['PUBLIC', 'PRIVE', 'DIFFUSION'] as const;
export type TypeEnvoi = (typeof TYPES_ENVOI)[number];
export const ONGLETS_MAILING = ['BOITE', 'ENVOYE', 'NON_ENVOYE', 'ANNULE'] as const;
export type OngletMailing = (typeof ONGLETS_MAILING)[number];
const STATUTS: Record<OngletMailing, string[]> = {
  BOITE: ['EN_ATTENTE', 'EN_COURS'], ENVOYE: ['ENVOYE'], NON_ENVOYE: ['NON_ENVOYE'], ANNULE: ['ANNULE'],
};

export const TENTATIVES_MAX = 3;
const TRAITEMENT = 'MAILING';
const PREFIXE = 'MAIL';
/** Un envoi resté « en cours » plus longtemps a été interrompu (serveur arrêté) : il est repris. */
const REPRISE_MINUTES = 15;
const ENVOIS_PAR_TOUR = 20;
const INTERVALLE_MS = 60_000;
const ADRESSE = /^[^\s@;,<>]+@[^\s@;,<>]+\.[^\s@;,<>]+$/;

export type Cible =
  | { comptes: string[] }
  | { tous: true; categorie?: string | null; gestion?: 'MANDAT' | 'LIBRE' | null }
  /** Porteurs d'un événement sur valeur validé (EXF-181), par son numéro. */
  | { evenement: string };

export interface SaisieEnvoi {
  type: TypeEnvoi;
  codeEtat?: string | null;
  parametres?: Record<string, string>;
  objet: string;
  message?: string | null;
  cible: Cible;
  dateEnvoi?: string | null;
  heureEnvoi?: string | null;
}

const exigerUtilisateur = (auteur: Auteur): number => {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  return auteur.id;
};

const heureDe = (instant: Date) =>
  new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Douala', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(instant);

// ---------------------------------------------------------------------------------------------------------------
// Destinataires

interface Destinataire { idCompteTitre: number; numero: string; titulaire: string; email: string; copie: string | null }

/**
 * Comptes visés et leurs adresses : la première adresse du titulaire (principale, puis par rang) reçoit le courriel, les
 * autres sont en copie. « Tous » : comptes clients opérationnels, hors compte propre, que le lecteur voit. Porteurs
 * d'un événement : comptes clients de ses lignes non annulées. Un état joint (relevé, avis) suit le mode d'envoi des
 * avis du compte (RGM-077) : il part par courriel si ce mode est « Email » ou n'est pas renseigné ; les autres comptes
 * sont écartés et listés.
 */
export async function resoudreDestinataires(ex: Executant, l: Lecteur, cible: Cible, o: { avecEtat?: boolean } = {}) {
  const tous = 'tous' in cible;
  const evenement = 'evenement' in cible ? cible.evenement.trim() : null;
  const numeros = 'comptes' in cible ? [...new Set(cible.comptes.map((n) => n.trim()).filter(Boolean))] : [];
  if ('comptes' in cible && !numeros.length) throw new ErreurMetier(400, 'AUCUN_DESTINATAIRE', 'Désignez au moins un compte.');
  if (evenement != null) {
    const e = await requete(ex).input('n', sql.NVarChar(64), evenement).query(`SELECT statut FROM tenue.evenement_valeur WHERE numero = @n`);
    if (!e.recordset.length) throw new ErreurMetier(404, 'EVENEMENT_INCONNU', `Événement ${evenement} introuvable.`);
    if (e.recordset[0]!.statut !== 'VALIDE') throw new ErreurMetier(409, 'EVENEMENT_NON_VALIDE', `L’événement ${evenement} n’est pas validé : ses porteurs ne sont pas arrêtés.`);
  }
  const mode = tous ? 'TOUS' : evenement != null ? 'EVENEMENT' : 'COMPTES';
  const r = await avecLecteur(requete(ex), l)
    .input('mode', sql.NVarChar(16), mode)
    .input('evt', sql.NVarChar(64), evenement)
    .input('numeros', sql.NVarChar(sql.MAX), numeros.join(','))
    .input('cat', sql.NVarChar(16), tous ? (cible.categorie ?? null) : null)
    .input('gestion', sql.NVarChar(16), tous ? (cible.gestion ?? null) : null).query(`
      SELECT CAST(ct.id AS INT) AS id, ct.numero, COALESCE(t.nom_ou_raison_sociale, ct.intitule, ct.numero) AS titulaire,
             IIF(${compteVisible('ct')}, 1, 0) AS visible, ct.mode_envoi_avis AS mode,
             (SELECT lv.libelle FROM referentiel.liste_valeur lv WHERE lv.code_domaine = N'MODE_RECEPTION' AND lv.code = ct.mode_envoi_avis) AS modeLibelle,
             (SELECT STRING_AGG(x.valeur, N';') WITHIN GROUP (ORDER BY x.principal DESC, x.rang, x.id)
              FROM referentiel.tiers_contact x WHERE x.id_tiers = c.id_tiers AND x.type_contact = N'EMAIL') AS emails
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE (@mode = N'TOUS' AND ct.statut = N'OPERATIONNEL' AND ct.id_client IS NOT NULL
             AND (@cat IS NULL AND cc.code <> N'CPR' OR cc.code = @cat)
             AND (@gestion IS NULL
                  OR (@gestion = N'MANDAT' AND ct.mode_gestion IN (${MODES_MANDAT.map((m) => `N'${m}'`).join(', ')}))
                  OR (@gestion = N'LIBRE' AND ISNULL(ct.mode_gestion, N'') NOT IN (${MODES_MANDAT.map((m) => `N'${m}'`).join(', ')}))))
         OR (@mode = N'COMPTES' AND ct.numero IN (SELECT LTRIM(RTRIM(value)) FROM STRING_SPLIT(@numeros, N',')))
         OR (@mode = N'EVENEMENT' AND ct.id_client IS NOT NULL AND ct.id IN (
               SELECT d.id_compte_titre FROM tenue.evenement_valeur_detail d JOIN tenue.evenement_valeur e ON e.id = d.id_evenement_valeur
               WHERE e.numero = @evt AND d.statut <> N'ANNULE'))
      ORDER BY ct.numero`);
  const trouves = r.recordset as {
    id: number; numero: string; titulaire: string; visible: number; emails: string | null; mode: string | null; modeLibelle: string | null;
  }[];
  const retenus: Destinataire[] = [];
  const sansAdresse: { numero: string; titulaire: string }[] = [];
  const autreMode: { numero: string; titulaire: string; mode: string }[] = [];
  for (const x of trouves.filter((x) => x.visible)) {
    if (o.avecEtat && x.mode && x.mode !== 'EMAIL') {
      autreMode.push({ numero: x.numero, titulaire: x.titulaire, mode: x.modeLibelle ?? x.mode });
      continue;
    }
    const adresses = [...new Set((x.emails ?? '').split(/[;,\s]+/).map((a) => a.trim().toLowerCase()).filter((a) => ADRESSE.test(a)))];
    if (!adresses.length) {
      sansAdresse.push({ numero: x.numero, titulaire: x.titulaire });
      continue;
    }
    const copie = adresses.slice(1).join('; ');
    retenus.push({ idCompteTitre: x.id, numero: x.numero, titulaire: x.titulaire, email: adresses[0]!, copie: copie && copie.length <= 600 ? copie : null });
  }
  const vus = new Set(trouves.filter((x) => x.visible).map((x) => x.numero));
  return { retenus, sansAdresse, autreMode, inconnus: numeros.filter((n) => !vus.has(n)) };
}

// ---------------------------------------------------------------------------------------------------------------
// Modèles (RGM-076)

export async function listerModeles(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT m.code, m.libelle, e.code AS codeEtat, e.nom AS etat, CAST(e.actif AS BIT) AS etatActif, m.objet, m.message, m.actif,
           COALESCE(m.modifie_par, m.cree_par) AS modifiePar, CONVERT(CHAR(19), COALESCE(m.modifie_le, m.cree_le), 126) AS modifieLe
    FROM reporting.mail_modele m LEFT JOIN reporting.etat e ON e.id = m.id_etat
    ORDER BY CASE WHEN m.id_etat IS NULL THEN 1 ELSE 0 END, m.libelle`);
  return r.recordset.map((x) => ({
    ...x, actif: Boolean(x.actif), etatActif: x.etatActif == null ? null : Boolean(x.etatActif), disponible: x.codeEtat ? x.codeEtat in ETATS : true,
  })) as {
    code: string; libelle: string; codeEtat: string | null; etat: string | null; etatActif: boolean | null; objet: string | null;
    message: string | null; actif: boolean; disponible: boolean; modifiePar: string | null; modifieLe: string;
  }[];
}

export async function modifierModele(tx: sql.Transaction, auteur: Auteur, code: string, s: { objet: string | null; message: string | null; actif: boolean }) {
  if (!s.objet?.trim() && !s.message?.trim()) throw new ErreurMetier(400, 'MODELE_VIDE', 'Un modèle a un objet ou un message.');
  const r = await requete(tx).input('code', sql.NVarChar(64), code).input('objet', sql.NVarChar(255), s.objet?.trim() || null)
    .input('message', sql.NVarChar(sql.MAX), s.message?.trim() || null).input('actif', sql.Bit, s.actif)
    .input('login', sql.NVarChar(128), auteur.login).query(`
      UPDATE reporting.mail_modele SET objet = @objet, message = @message, actif = @actif, modifie_le = SYSUTCDATETIME(), modifie_par = @login
      OUTPUT CAST(INSERTED.id AS INT) AS id, DELETED.objet AS objetAvant, DELETED.message AS messageAvant, CAST(DELETED.actif AS BIT) AS actifAvant
      WHERE code = @code`);
  const x = r.recordset[0];
  if (!x) throw new ErreurMetier(404, 'MODELE_INCONNU', 'Modèle de courriel introuvable.');
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'MODELE_MAIL_MODIFIE', entite: 'reporting.mail_modele', idEntite: x.id, idConnexion: auteur.idConnexion,
    detail: { code, avant: { objet: x.objetAvant, message: x.messageAvant, actif: x.actifAvant }, apres: s },
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Programmation

async function etatEnvoyable(ex: Executant, code: string) {
  const r = await requete(ex).input('c', sql.NVarChar(64), code).query(`
    SELECT CAST(e.id AS INT) AS id, e.nom, e.envoyable, e.actif,
           (SELECT STRING_AGG(CONCAT(p.nom, N':', p.type_valeur, N':', COALESCE(p.libelle, p.nom)), N'|') FROM reporting.etat_parametre p WHERE p.id_etat = e.id) AS parametres
    FROM reporting.etat e WHERE e.code = @c`);
  const e = r.recordset[0] as { id: number; nom: string; envoyable: boolean; actif: boolean; parametres: string | null } | undefined;
  if (!e) throw new ErreurMetier(404, 'ETAT_INCONNU', 'État introuvable.');
  if (!e.envoyable) throw new ErreurMetier(409, 'ETAT_NON_ENVOYABLE', `L’état « ${e.nom} » ne s’envoie pas par courriel.`);
  if (!e.actif) throw new ErreurMetier(409, 'ETAT_INACTIF', `L’état « ${e.nom} » est désactivé.`);
  if (!(code in ETATS)) throw new ErreurMetier(409, 'ETAT_NON_DISPONIBLE', `L’état « ${e.nom} » n’est pas encore disponible.`);
  const parametres = (e.parametres ?? '').split('|').filter(Boolean).map((p) => {
    const [nom, type, ...libelle] = p.split(':');
    return { nom: nom!, type: type!, libelle: libelle.join(':') };
  });
  return { ...e, parametres };
}

/** Programme un envoi : destinataires figés, état vérifié sur le premier d'entre eux. */
export async function programmer(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieEnvoi) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const objet = s.objet.trim();
  if (!objet) throw new ErreurMetier(400, 'OBJET_REQUIS', 'Renseignez l’objet du courriel.');
  if (s.type === 'DIFFUSION' && !s.codeEtat) throw new ErreurMetier(400, 'ETAT_REQUIS', 'Une diffusion joint un état : choisissez-le.');
  if (s.type === 'PUBLIC' && s.codeEtat) throw new ErreurMetier(400, 'ETAT_INTERDIT', 'Un message public ne joint pas d’état : choisissez une diffusion.');
  if (s.type === 'PRIVE' && !('comptes' in s.cible && s.cible.comptes.length === 1)) {
    throw new ErreurMetier(400, 'UN_SEUL_COMPTE', 'Un mail privé s’adresse à un seul compte.');
  }
  const aujourdhui = jourDe(new Date());
  if (s.dateEnvoi && s.dateEnvoi < aujourdhui) throw new ErreurMetier(400, 'DATE_PASSEE', 'La date d’envoi est passée.');

  let etat: Awaited<ReturnType<typeof etatEnvoyable>> | null = null;
  const parametres: Record<string, string> = {};
  if (s.codeEtat) {
    etat = await etatEnvoyable(tx, s.codeEtat);
    const unePiece = !etat.parametres.some((p) => p.nom === 'NumeroCompte') || etat.parametres.some((p) => p.nom === 'Numero');
    if (s.type !== 'PRIVE' && unePiece) {
      throw new ErreurMetier(400, 'ETAT_D_UN_SEUL_COMPTE', `L’état « ${etat.nom} » désigne une seule pièce : il s’envoie par mail privé.`);
    }
    for (const p of etat.parametres.filter((x) => x.nom !== 'NumeroCompte')) {
      const v = (p.nom === 'Evenement' && 'evenement' in s.cible ? s.cible.evenement : s.parametres?.[p.nom])?.trim();
      if (!v) throw new ErreurMetier(400, 'PARAMETRE_REQUIS', `Renseignez « ${p.libelle} ».`);
      parametres[p.nom] = v;
    }
  }

  const d = await resoudreDestinataires(tx, l, s.cible, { avecEtat: etat != null });
  if (d.inconnus.length) throw new ErreurMetier(404, 'COMPTE_INCONNU', `Compte introuvable : ${d.inconnus.join(', ')}.`);
  if (!d.retenus.length) {
    throw new ErreurMetier(409, 'AUCUN_DESTINATAIRE', d.autreMode.length && !d.sansAdresse.length
      ? `Aucun des comptes visés ne reçoit ses avis par courriel (${[...new Set(d.autreMode.map((x) => x.mode))].join(', ')}).`
      : 'Aucun des comptes visés n’a d’adresse électronique.');
  }
  if (etat) {
    const essai = await ETATS[s.codeEtat!]!.produire(tx, l, { ...parametres, NumeroCompte: d.retenus[0]!.numero });
    const compte = essai.parametres.NumeroCompte;
    if (compte != null && compte !== d.retenus[0]!.numero) {
      throw new ErreurMetier(409, 'ETAT_AUTRE_COMPTE', `Cette pièce concerne le compte ${compte}, pas ${d.retenus[0]!.numero}.`);
    }
  }

  const seance = await requete(tx).query(`
    SELECT TOP (1) CAST(id AS INT) AS id FROM tenue.seance ORDER BY CASE statut WHEN N'OUVERTE' THEN 0 ELSE 1 END, date_seance DESC`);
  const numero = await prochainNumero(tx, PREFIXE, Number(aujourdhui.slice(0, 4)), auteur.login);
  const ins = await requete(tx)
    .input('numero', sql.NVarChar(64), numero)
    .input('s', sql.BigInt, seance.recordset[0]!.id)
    .input('etat', sql.BigInt, etat?.id ?? null)
    .input('objet', sql.NVarChar(255), objet.slice(0, 255))
    .input('message', sql.NVarChar(sql.MAX), s.message?.trim() || null)
    .input('p', sql.NVarChar(sql.MAX), etat ? JSON.stringify(parametres) : null)
    .input('type', sql.NVarChar(32), s.type)
    .input('d', sql.Date, s.dateEnvoi ?? null)
    .input('h', sql.NVarChar(8), s.dateEnvoi && s.heureEnvoi ? s.heureEnvoi : null)
    .input('u', sql.BigInt, idUtilisateur)
    .input('login', sql.NVarChar(128), auteur.login)
    .input('dest', sql.NVarChar(sql.MAX), JSON.stringify(d.retenus)).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO reporting.mail (numero, id_seance, id_etat, objet, message, parametres, type_envoi, date_envoi, heure_envoi, statut, expediteur, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@numero, @s, @etat, @objet, @message, @p, @type, @d, CAST(@h AS TIME(0)), N'EN_ATTENTE', @u, @login);
      INSERT INTO reporting.mail_destinataire (id_mail, id_compte_titre, email, email_copie, cree_par)
      SELECT i.id, j.idCompteTitre, j.email, j.copie, @login
      FROM @ins i CROSS JOIN OPENJSON(@dest) WITH (idCompteTitre BIGINT, email NVARCHAR(600), copie NVARCHAR(600)) j;
      SELECT CAST(id AS INT) AS id FROM @ins;`);
  const id = Number(ins.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur, action: 'MAIL_PROGRAMME', entite: 'reporting.mail', idEntite: id, idConnexion: auteur.idConnexion,
    detail: {
      numero, type: s.type, etat: s.codeEtat ?? null, parametres: etat ? parametres : undefined, destinataires: d.retenus.length,
      sansAdresse: d.sansAdresse.map((x) => x.numero), autreMode: d.autreMode.map((x) => x.numero),
      dateEnvoi: s.dateEnvoi ?? null, heureEnvoi: s.heureEnvoi ?? null,
    },
  });
  return { id, numero, destinataires: d.retenus.length, sansAdresse: d.sansAdresse, autreMode: d.autreMode };
}

// ---------------------------------------------------------------------------------------------------------------
// Lecture

const LISTE = `
  SELECT CAST(m.id AS INT) AS id, m.numero, m.type_envoi AS type, e.code AS codeEtat, e.nom AS etat, m.objet, m.statut,
         ${jour('m.date_envoi', 'dateEnvoi')}, CONVERT(CHAR(5), m.heure_envoi, 108) AS heureEnvoi,
         CONVERT(CHAR(19), m.cree_le, 126) AS creeLe, CONVERT(CHAR(19), m.modifie_le, 126) AS modifieLe,
         COALESCE(NULLIF(LTRIM(CONCAT(u.prenom, N' ', u.nom)), N''), u.login) AS expediteur, u.login AS loginExpediteur,
         (SELECT COUNT(*) FROM reporting.mail_destinataire d WHERE d.id_mail = m.id) AS destinataires,
         (SELECT COUNT(*) FROM reporting.mail_destinataire d WHERE d.id_mail = m.id AND d.statut = N'ENVOYE') AS envoyes,
         (SELECT COUNT(*) FROM reporting.mail_destinataire d WHERE d.id_mail = m.id AND d.statut = N'ECHEC') AS echecs
  FROM reporting.mail m
  LEFT JOIN reporting.etat e ON e.id = m.id_etat
  LEFT JOIN securite.utilisateur u ON u.id = m.expediteur`;

export async function lister(ex: Executant, f: { onglet: OngletMailing; recherche?: string; page: number }) {
  const r = await requete(ex)
    .input('statuts', sql.NVarChar(200), STATUTS[f.onglet].join(','))
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      ${LISTE}
      WHERE m.statut IN (SELECT value FROM STRING_SPLIT(@statuts, N','))
        AND (@motif IS NULL OR m.numero LIKE @motif ESCAPE N'\\' OR m.objet LIKE @motif ESCAPE N'\\')
      ORDER BY m.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset);
}

export async function compteurs(ex: Executant) {
  const r = await requete(ex).query(`SELECT statut, COUNT(*) AS n FROM reporting.mail GROUP BY statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return Object.fromEntries(ONGLETS_MAILING.map((o) => [o, STATUTS[o].reduce((t, s) => t + (n[s] ?? 0), 0)])) as Record<OngletMailing, number>;
}

async function lireEnvoi(ex: Executant, id: number, verrou = false) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(
    `${LISTE.replace('FROM reporting.mail m', `FROM reporting.mail m${verrou ? ' WITH (UPDLOCK, HOLDLOCK)' : ''}`)} WHERE m.id = @id`);
  const m = r.recordset[0];
  if (!m) throw new ErreurMetier(404, 'ENVOI_INCONNU', 'Envoi introuvable.');
  return m as { id: number; numero: string; statut: string; type: TypeEnvoi; objet: string };
}

/** Un envoi et ses destinataires ; l'adresse d'un compte que le lecteur ne voit pas reste masquée. */
export async function fiche(ex: Executant, l: Lecteur, id: number) {
  const m = await lireEnvoi(ex, id);
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT m.message, m.parametres FROM reporting.mail m WHERE m.id = @id;
    SELECT CAST(d.id AS INT) AS id, IIF(${compteVisible('ct')}, 1, 0) AS visible, ct.numero AS compte,
           COALESCE(t.nom_ou_raison_sociale, ct.intitule) AS titulaire, d.email, d.email_copie AS copie, d.statut, d.tentatives,
           CONVERT(CHAR(19), d.envoye_le, 126) AS envoyeLe, CAST(d.id_edition AS INT) AS idEdition, d.erreur
    FROM reporting.mail_destinataire d
    LEFT JOIN tenue.compte_titre ct ON ct.id = d.id_compte_titre
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE d.id_mail = @id ORDER BY ct.numero, d.id;`);
  const [entete, destinataires] = r.recordsets as unknown as Record<string, unknown>[][];
  return {
    ...m,
    message: entete![0]!.message as string | null,
    parametres: entete![0]!.parametres ? JSON.parse(entete![0]!.parametres as string) as Record<string, string> : null,
    destinataires: destinataires!.map(({ visible, ...x }) => (visible
      ? x
      : { ...x, compte: null, titulaire: null, email: null, copie: null, idEdition: null })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Annulation et relance

export async function annuler(tx: sql.Transaction, auteur: Auteur, id: number, motif: string) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const m = await lireEnvoi(tx, id, true);
  if (m.statut !== 'EN_ATTENTE') {
    throw new ErreurMetier(409, 'ENVOI_NON_ANNULABLE', m.statut === 'EN_COURS'
      ? 'L’envoi est en cours : il ne s’annule plus.' : 'Seul un envoi de la boîte d’envoi s’annule.');
  }
  const r = await requete(tx).input('id', sql.BigInt, id).input('login', sql.NVarChar(128), auteur.login).query(`
    UPDATE reporting.mail_destinataire SET statut = N'ANNULE', modifie_le = SYSUTCDATETIME(), modifie_par = @login
    WHERE id_mail = @id AND statut = N'EN_ATTENTE';
    SELECT @@ROWCOUNT AS n;
    UPDATE reporting.mail SET statut = N'ANNULE', modifie_le = SYSUTCDATETIME(), modifie_par = @login WHERE id = @id;`);
  const annules = Number(r.recordset[0]?.n ?? 0);
  await auditer(tx, {
    idUtilisateur, action: 'MAIL_ANNULE', entite: 'reporting.mail', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: m.numero, motif, destinatairesAnnules: annules },
  });
  return { id, numero: m.numero, statut: 'ANNULE' as const };
}

/** Relance des destinataires en échec (RGM-077) : ils repartent au prochain passage, avec trois nouvelles tentatives. */
export async function relancer(tx: sql.Transaction, auteur: Auteur, id: number) {
  const idUtilisateur = exigerUtilisateur(auteur);
  const m = await lireEnvoi(tx, id, true);
  if (m.statut !== 'NON_ENVOYE') throw new ErreurMetier(409, 'ENVOI_NON_RELANCABLE', 'Seul un envoi non envoyé se relance.');
  const r = await requete(tx).input('id', sql.BigInt, id).input('login', sql.NVarChar(128), auteur.login).query(`
    UPDATE reporting.mail_destinataire SET statut = N'EN_ATTENTE', modifie_le = SYSUTCDATETIME(), modifie_par = @login
    WHERE id_mail = @id AND statut = N'ECHEC';
    SELECT @@ROWCOUNT AS n;
    UPDATE reporting.mail SET statut = N'EN_ATTENTE', date_envoi = NULL, heure_envoi = NULL, modifie_le = SYSUTCDATETIME(), modifie_par = @login
    WHERE id = @id;`);
  const relances = Number(r.recordset[0]?.n ?? 0);
  await auditer(tx, {
    idUtilisateur, action: 'MAIL_RELANCE', entite: 'reporting.mail', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: m.numero, destinataires: relances },
  });
  return { id, numero: m.numero, statut: 'EN_ATTENTE' as const, relances };
}

// ---------------------------------------------------------------------------------------------------------------
// Envoi

const echapper = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const remplacer = (s: string, valeurs: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k: string) => valeurs[k] ?? m);

/** Corps du courriel : formule d'appel, message, signature de la société ; le texte d'Atlantis peut contenir des <br/>. */
export function composer(message: string | null, valeurs: Record<string, string>, societe: { raisonSociale: string; telephones: string | null; email: string | null; siteWeb: string | null }) {
  const corps = remplacer((message ?? '').replace(/<br\s*\/?>/gi, '\n'), valeurs).trim();
  const contact = [societe.telephones, societe.email, societe.siteWeb].filter(Boolean).join(' · ');
  const texte = ['Madame, Monsieur,', '', corps, '', 'Cordialement,', societe.raisonSociale, contact].filter((x, i) => i !== 2 || x).join('\n').trim();
  const html = [
    '<p>Madame, Monsieur,</p>',
    corps ? `<p>${echapper(corps).replace(/\n/g, '<br>')}</p>` : '',
    `<p>Cordialement,<br><strong>${echapper(societe.raisonSociale)}</strong>${contact ? `<br><small>${echapper(contact)}</small>` : ''}</p>`,
  ].join('');
  return { texte, html };
}

/** Unité de travail : dans la transaction reçue (essais), sinon dans une transaction à elle. */
const dans = <T>(ex: Executant, travail: (tx: sql.Transaction) => Promise<T>) =>
  ex instanceof sql.Transaction ? travail(ex) : enTransaction(ex as Pool, travail);

interface EnvoiDu {
  id: number; numero: string; codeEtat: string | null; objet: string; message: string | null; parametres: string | null;
  expediteur: number; login: string;
}

/**
 * Réserve l'envoi dû suivant ; un envoi « en cours » abandonné depuis longtemps est repris. Un envoi déjà servi pendant
 * ce passage attend le suivant, pour que ses tentatives restent espacées.
 */
async function reserver(ex: Executant, maintenant: Date, servis: number[]): Promise<EnvoiDu | null> {
  const r = await requete(ex).input('j', sql.Date, jourDe(maintenant)).input('h', sql.NVarChar(8), heureDe(maintenant))
    .input('reprise', sql.Int, REPRISE_MINUTES).input('servis', sql.NVarChar(sql.MAX), servis.join(',')).query(`
      WITH du AS (
        SELECT TOP (1) * FROM reporting.mail WITH (UPDLOCK, READPAST)
        WHERE id NOT IN (SELECT TRY_CAST(value AS BIGINT) FROM STRING_SPLIT(@servis, N',') WHERE value <> N'')
          AND ((statut = N'EN_ATTENTE'
               AND (date_envoi IS NULL OR date_envoi < @j OR (date_envoi = @j AND (heure_envoi IS NULL OR heure_envoi <= CAST(@h AS TIME(0))))))
           OR (statut = N'EN_COURS' AND modifie_le < DATEADD(MINUTE, -@reprise, SYSUTCDATETIME())))
        ORDER BY id)
      UPDATE du SET statut = N'EN_COURS', modifie_le = SYSUTCDATETIME(), modifie_par = N'mailing'
      OUTPUT CAST(INSERTED.id AS INT) AS id, INSERTED.numero, INSERTED.objet, INSERTED.message, INSERTED.parametres,
             CAST(INSERTED.expediteur AS INT) AS expediteur, INSERTED.id_etat AS idEtat;`);
  const m = r.recordset[0];
  if (!m) return null;
  const x = await requete(ex).input('u', sql.BigInt, m.expediteur).input('e', sql.BigInt, m.idEtat).query(`
    SELECT (SELECT login FROM securite.utilisateur WHERE id = @u) AS login, (SELECT code FROM reporting.etat WHERE id = @e) AS code`);
  return { ...m, codeEtat: x.recordset[0]!.code ?? null, login: x.recordset[0]!.login ?? 'mailing' } as EnvoiDu;
}

interface Bilan { numero: string; envoyes: number; echecs: number; enAttente: number; injoignable?: string }

/** Envoie un envoi réservé à ses destinataires en attente, puis fixe son statut. */
async function servir(ex: Executant, transport: Transport, depot: Depot, m: EnvoiDu): Promise<Bilan> {
  const societe = await enteteEdition(ex);
  const de = transport.expediteur ?? societe.email ?? 'ne-pas-repondre@localhost';
  const parametres = m.parametres ? (JSON.parse(m.parametres) as Record<string, string>) : {};
  const auteur: Auteur = { id: m.expediteur, login: m.login };
  const lecteur: Lecteur = { idUtilisateur: m.expediteur, voitSensibles: true };
  const d = await requete(ex).input('m', sql.BigInt, m.id).query(`
    SELECT CAST(d.id AS INT) AS id, d.email, d.email_copie AS copie, d.tentatives, CAST(d.id_edition AS INT) AS idEdition,
           ct.numero, COALESCE(t.nom_ou_raison_sociale, ct.intitule, ct.numero) AS titulaire
    FROM reporting.mail_destinataire d
    JOIN tenue.compte_titre ct ON ct.id = d.id_compte_titre
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    WHERE d.id_mail = @m AND d.statut = N'EN_ATTENTE' ORDER BY d.id`);
  let injoignable: string | undefined;
  for (const x of d.recordset as { id: number; email: string; copie: string | null; tentatives: number; idEdition: number | null; numero: string; titulaire: string }[]) {
    const valeurs: Record<string, string> = {
      Titulaire: x.titulaire, NumeroCompte: x.numero, Societe: societe.raisonSociale,
      ...Object.fromEntries(Object.entries(parametres).map(([k, v]) => [k, /^\d{4}-\d{2}-\d{2}$/.test(v) ? dateFr(v) : v])),
    };
    let definitif = false;
    try {
      const pieces: Courriel['pieces'] = [];
      if (m.codeEtat) {
        let idEdition = x.idEdition;
        if (idEdition == null) {
          try {
            idEdition = await dans(ex, async (tx) => {
              const e = await editer(tx, auteur, lecteur, depot, m.codeEtat!, { ...parametres, NumeroCompte: x.numero });
              await requete(tx).input('d', sql.BigInt, x.id).input('e', sql.BigInt, e.id).query(`
                UPDATE reporting.mail_destinataire SET id_edition = @e, modifie_le = SYSUTCDATETIME(), modifie_par = N'mailing' WHERE id = @d`);
              return e.id;
            });
          } catch (e) {
            definitif = e instanceof ErreurMetier;
            throw e;
          }
        }
        const f = await contenuArchive(ex, depot, idEdition);
        pieces.push({ nom: f.nom, contenu: f.contenu });
      }
      const { texte, html } = composer(m.message, valeurs, societe);
      await transport.envoyer({
        de, a: [x.email], cc: x.copie ? x.copie.split(/;\s*/).filter(Boolean) : [], objet: remplacer(m.objet, valeurs), texte, html, pieces,
      });
      await requete(ex).input('d', sql.BigInt, x.id).query(`
        UPDATE reporting.mail_destinataire
        SET statut = N'ENVOYE', envoye_le = SYSUTCDATETIME(), tentatives = tentatives + 1, erreur = NULL, modifie_le = SYSUTCDATETIME(), modifie_par = N'mailing'
        WHERE id = @d`);
    } catch (e) {
      const { message, reseau } = e instanceof ErreurMetier ? { message: e.message, reseau: false } : expliquerEchec(e);
      if (reseau) {
        // Serveur de messagerie non joint : le destinataire garde ses tentatives, l'envoi attend le prochain passage.
        await requete(ex).input('d', sql.BigInt, x.id).input('erreur', sql.NVarChar(1000), message.slice(0, 1000)).query(`
          UPDATE reporting.mail_destinataire SET erreur = @erreur, modifie_le = SYSUTCDATETIME(), modifie_par = N'mailing' WHERE id = @d`);
        injoignable = message;
        break;
      }
      const echec = definitif || x.tentatives + 1 >= TENTATIVES_MAX;
      await requete(ex).input('d', sql.BigInt, x.id).input('statut', sql.NVarChar(32), echec ? 'ECHEC' : 'EN_ATTENTE')
        .input('erreur', sql.NVarChar(1000), message.slice(0, 1000)).query(`
          UPDATE reporting.mail_destinataire
          SET statut = @statut, tentatives = tentatives + 1, erreur = @erreur, modifie_le = SYSUTCDATETIME(), modifie_par = N'mailing'
          WHERE id = @d`);
    }
  }
  const r = await requete(ex).input('m', sql.BigInt, m.id).query(`
    SELECT SUM(IIF(statut = N'ENVOYE', 1, 0)) AS envoyes, SUM(IIF(statut = N'ECHEC', 1, 0)) AS echecs, SUM(IIF(statut = N'EN_ATTENTE', 1, 0)) AS enAttente
    FROM reporting.mail_destinataire WHERE id_mail = @m`);
  const b: Bilan = { numero: m.numero, injoignable, envoyes: Number(r.recordset[0]!.envoyes ?? 0), echecs: Number(r.recordset[0]!.echecs ?? 0), enAttente: Number(r.recordset[0]!.enAttente ?? 0) };
  const statut = b.enAttente ? 'EN_ATTENTE' : b.echecs ? 'NON_ENVOYE' : 'ENVOYE';
  await dans(ex, async (tx) => {
    await requete(tx).input('m', sql.BigInt, m.id).input('statut', sql.NVarChar(32), statut).query(`
      UPDATE reporting.mail SET statut = @statut, modifie_le = SYSUTCDATETIME(), modifie_par = N'mailing' WHERE id = @m AND statut = N'EN_COURS'`);
    if (statut !== 'EN_ATTENTE') {
      await auditer(tx, {
        idUtilisateur: m.expediteur, action: statut === 'ENVOYE' ? 'MAIL_ENVOYE' : 'MAIL_NON_ENVOYE', entite: 'reporting.mail', idEntite: m.id,
        detail: { numero: m.numero, envoyes: b.envoyes, echecs: b.echecs, transport: transport.mode, redirection: transport.redirection },
      });
    }
  });
  return b;
}

/** Un passage : envoie les envois dus, dans l'ordre de leur programmation. */
export async function traiterBoite(ex: Executant, transport: Transport, depot: Depot, maintenant = new Date()) {
  const bilans: Bilan[] = [];
  const servis: number[] = [];
  for (let i = 0; i < ENVOIS_PAR_TOUR; i++) {
    const m = await reserver(ex, maintenant, servis);
    if (!m) break;
    servis.push(m.id);
    const b = await servir(ex, transport, depot, m);
    bilans.push(b);
    if (b.injoignable) break;
  }
  if (bilans.length) {
    await dans(ex, (tx) => enregistrerExecution(tx, {
      codeTraitement: TRAITEMENT, statut: bilans.some((b) => b.injoignable) ? 'ERREUR' : 'TERMINE', lignesTraitees: bilans.reduce((t, b) => t + b.envoyes + b.echecs, 0),
      compteRendu: bilans.map((b) => `${b.numero} : ${b.envoyes} envoyé(s), ${b.echecs} en échec${b.enAttente ? `, ${b.enAttente} à retenter` : ''}${b.injoignable ? ` (${b.injoignable})` : ''}`).join(' ; '),
      creePar: 'mailing',
    }));
  }
  return bilans;
}

/** Passe chaque minute ; un passage ne démarre pas tant que le précédent travaille. Renvoie l'arrêt. */
export function planifier(pool: Pool, transport: Transport, depot: Depot, journal: Pick<FastifyBaseLogger, 'info' | 'error'>, intervalleMs = INTERVALLE_MS) {
  let enCours = false;
  const tour = async () => {
    if (enCours) return;
    enCours = true;
    try {
      const bilans = await traiterBoite(pool, transport, depot);
      for (const b of bilans) journal.info({ traitement: TRAITEMENT, ...b, transport: transport.mode }, `Mailing : envoi ${b.numero}`);
    } catch (e) {
      journal.error({ err: e, traitement: TRAITEMENT }, 'Mailing : échec du passage');
    } finally {
      enCours = false;
    }
  };
  void tour();
  const minuterie = setInterval(() => void tour(), intervalleMs);
  minuterie.unref();
  return () => clearInterval(minuterie);
}
