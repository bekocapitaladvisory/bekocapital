import type { Config } from '../config.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { auditer, historiser, type Valeur } from '../securite/depot.js';
import { adresseAutorisee, ipv4VersNombre, normaliserAdresse, type PlageAdresse } from '../securite/plages.js';

export const COMPLEXITES = ['Libre', 'AlphaNum', 'AlphaNumLetMaj', 'AlphaNumCarSpec', 'AlphaNumLetMajCarSpec'] as const;
export type Complexite = (typeof COMPLEXITES)[number];

/**
 * Plancher de robustesse (EXT-010) : une stratégie en dessous ne peut être ni enregistrée ni activée.
 * Les stratégies reprises d'Atlantis qui ne l'atteignent pas restent consultables, signalées non conformes.
 */
export const PLANCHER = {
  longueurMin: 8,
  dureeVieMax: 180,
  tentativesMax: 5,
  historiqueMin: 3,
} as const;

/** Bornes de saisie, au-delà desquelles une valeur n'a pas de sens. */
export const BORNES = {
  longueur: [6, 64],
  dureeVie: [1, 730],
  tentatives: [1, 20],
  historique: [0, 24],
} as const;

export interface SaisiePolitique {
  libelle: string;
  longueurMin: number;
  complexite: Complexite;
  dureeVieJours: number | null;
  tentativesAvantVerrouillage: number | null;
  historique: number | null;
}

export interface Politique extends SaisiePolitique {
  id: number;
  actif: boolean;
  reprise: boolean;
  modifieLe: string | null;
  modifiePar: string | null;
  ecarts: string[];
}

export function ecartsPlancher(p: Omit<SaisiePolitique, 'libelle'>): string[] {
  const ecarts: string[] = [];
  if (p.longueurMin < PLANCHER.longueurMin) ecarts.push(`Longueur minimale d’au moins ${PLANCHER.longueurMin} caractères.`);
  if (p.complexite === 'Libre') ecarts.push('Le mot de passe doit au moins mêler lettres et chiffres.');
  if (p.dureeVieJours == null || p.dureeVieJours > PLANCHER.dureeVieMax) {
    ecarts.push(`Expiration obligatoire, au plus ${PLANCHER.dureeVieMax} jours.`);
  }
  if (p.tentativesAvantVerrouillage == null || p.tentativesAvantVerrouillage > PLANCHER.tentativesMax) {
    ecarts.push(`Verrouillage obligatoire, au plus ${PLANCHER.tentativesMax} tentatives.`);
  }
  if (p.historique == null || p.historique < PLANCHER.historiqueMin) {
    ecarts.push(`Refuser au moins les ${PLANCHER.historiqueMin} derniers mots de passe.`);
  }
  return ecarts;
}

function exigerConforme(p: SaisiePolitique) {
  const ecarts = ecartsPlancher(p);
  if (ecarts.length) throw new ErreurMetier(422, 'POLITIQUE_NON_CONFORME', `Stratégie trop faible : ${ecarts.join(' ')}`);
}

const versPolitique = (l: Record<string, unknown>): Politique => {
  const p = {
    libelle: l.libelle as string,
    longueurMin: Number(l.longueur_min),
    complexite: ((l.complexite as string | null) ?? 'Libre') as Complexite,
    dureeVieJours: l.duree_vie === null ? null : Number(l.duree_vie),
    tentativesAvantVerrouillage: l.tentatives_avant_verrouillage === null ? null : Number(l.tentatives_avant_verrouillage),
    historique: l.historique === null ? null : Number(l.historique),
  };
  return {
    id: Number(l.id),
    ...p,
    actif: Boolean(l.actif),
    reprise: l.legacy_id_atlantis !== null,
    modifieLe: l.modifie_le ? (l.modifie_le as Date).toISOString() : null,
    modifiePar: (l.modifie_par as string | null) ?? null,
    ecarts: ecartsPlancher(p),
  };
};

const COLONNES = `id, libelle, longueur_min, complexite, duree_vie, tentatives_avant_verrouillage, historique,
                  actif, legacy_id_atlantis, modifie_le, modifie_par`;

const colonnesHistorisees = (p: SaisiePolitique | Politique): Record<string, Valeur> => ({
  libelle: p.libelle,
  longueur_min: p.longueurMin,
  complexite: p.complexite,
  duree_vie: p.dureeVieJours,
  tentatives_avant_verrouillage: p.tentativesAvantVerrouillage,
  historique: p.historique,
});

export interface Plage {
  id: number;
  debut: string;
  fin: string;
  actif: boolean;
  adresses: number;
  reprise: boolean;
  modifieLe: string | null;
  modifiePar: string | null;
}

export interface EtatSecurite {
  politiques: Politique[];
  plages: Plage[];
  plancher: typeof PLANCHER;
  controlePlages: boolean;
  adresseCourante: string;
  adresseCouranteAutorisee: boolean;
  comptes: { actifs: number; expires: number; aChanger: number; verrouillageDefinitif: number };
}

export async function lireSecurite(ex: Executant, config: Config, adresse: string): Promise<EtatSecurite> {
  const r = await requete(ex).query(`
    SELECT ${COLONNES} FROM securite.politique_mot_de_passe ORDER BY actif DESC, id;
    SELECT id, adresse_debut, adresse_fin, actif, legacy_id_atlantis, modifie_le, modifie_par
    FROM securite.plage_adresse_autorisee ORDER BY actif DESC, id;
    DECLARE @vie INT = (SELECT TOP (1) duree_vie FROM securite.politique_mot_de_passe WHERE actif = 1 ORDER BY id);
    SELECT COUNT(*) AS actifs,
           SUM(CASE WHEN u.doit_changer_mot_de_passe = 1 THEN 1 ELSE 0 END) AS aChanger,
           SUM(CASE WHEN u.duree_verrouillage IS NULL THEN 1 ELSE 0 END) AS verrouillageDefinitif,
           SUM(CASE WHEN @vie IS NOT NULL AND (h.dernier IS NULL OR DATEADD(DAY, @vie, h.dernier) <= SYSUTCDATETIME())
                    THEN 1 ELSE 0 END) AS expires
    FROM securite.utilisateur u
    OUTER APPLY (SELECT MAX(cree_le) AS dernier FROM securite.historique_mot_de_passe hm WHERE hm.id_utilisateur = u.id) h
    WHERE u.actif = 1 AND u.empreinte_mot_de_passe IS NOT NULL;`);
  const [politiques, plages, comptes] = r.recordsets as unknown as Record<string, unknown>[][];
  const lignesPlages: Plage[] = plages!.map((l) => {
    const debut = ipv4VersNombre(l.adresse_debut as string);
    const fin = ipv4VersNombre(l.adresse_fin as string);
    return {
      id: Number(l.id),
      debut: l.adresse_debut as string,
      fin: l.adresse_fin as string,
      actif: Boolean(l.actif),
      adresses: debut != null && fin != null && fin >= debut ? fin - debut + 1 : 0,
      reprise: l.legacy_id_atlantis !== null,
      modifieLe: l.modifie_le ? (l.modifie_le as Date).toISOString() : null,
      modifiePar: (l.modifie_par as string | null) ?? null,
    };
  });
  const courante = normaliserAdresse(adresse);
  const c = comptes![0]!;
  return {
    politiques: politiques!.map(versPolitique),
    plages: lignesPlages,
    plancher: PLANCHER,
    controlePlages: config.CONTROLE_PLAGES_ADRESSES === 'actif',
    adresseCourante: courante,
    adresseCouranteAutorisee: adresseAutorisee(courante, lignesPlages.filter((p) => p.actif)),
    comptes: {
      actifs: Number(c.actifs ?? 0),
      expires: Number(c.expires ?? 0),
      aChanger: Number(c.aChanger ?? 0),
      verrouillageDefinitif: Number(c.verrouillageDefinitif ?? 0),
    },
  };
}

async function politiqueVerrouillee(tx: sql.Transaction, id: number): Promise<Politique> {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT ${COLONNES} FROM securite.politique_mot_de_passe WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'POLITIQUE_INCONNUE', 'Stratégie de mot de passe introuvable.');
  return versPolitique(r.recordset[0]!);
}

async function libelleLibre(tx: sql.Transaction, libelle: string, id: number | null) {
  const r = await requete(tx)
    .input('l', sql.NVarChar(255), libelle)
    .input('id', sql.BigInt, id)
    .query(`SELECT 1 FROM securite.politique_mot_de_passe WHERE libelle = @l AND (@id IS NULL OR id <> @id)`);
  if (r.recordset.length) throw new ErreurMetier(409, 'POLITIQUE_EN_DOUBLE', 'Une stratégie porte déjà ce libellé.');
}

const entrees = (req: sql.Request, p: SaisiePolitique, auteur: Auteur) =>
  req
    .input('libelle', sql.NVarChar(255), p.libelle)
    .input('longueur', sql.Int, p.longueurMin)
    .input('complexite', sql.NVarChar(64), p.complexite)
    .input('vie', sql.Int, p.dureeVieJours)
    .input('tentatives', sql.Int, p.tentativesAvantVerrouillage)
    .input('historique', sql.Int, p.historique)
    .input('auteur', sql.NVarChar(128), auteur.login);

/** Une nouvelle stratégie est créée inactive : l'activation est un geste distinct. */
export async function creerPolitique(tx: sql.Transaction, auteur: Auteur, saisie: SaisiePolitique): Promise<number> {
  exigerConforme(saisie);
  await libelleLibre(tx, saisie.libelle, null);
  const r = await entrees(requete(tx), saisie, auteur).query(`
    INSERT INTO securite.politique_mot_de_passe
      (libelle, longueur_min, complexite, duree_vie, tentatives_avant_verrouillage, historique, actif, cree_par)
    OUTPUT inserted.id
    VALUES (@libelle, @longueur, @complexite, @vie, @tentatives, @historique, 0, @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'POLITIQUE_MDP_CREEE',
    entite: 'securite.politique_mot_de_passe',
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { ...colonnesHistorisees(saisie) },
  });
  return id;
}

export async function modifierPolitique(tx: sql.Transaction, auteur: Auteur, id: number, saisie: SaisiePolitique) {
  const avant = await politiqueVerrouillee(tx, id);
  exigerConforme(saisie);
  await libelleLibre(tx, saisie.libelle, id);
  await entrees(requete(tx), saisie, auteur).input('id', sql.BigInt, id).query(`
    UPDATE securite.politique_mot_de_passe
    SET libelle = @libelle, longueur_min = @longueur, complexite = @complexite, duree_vie = @vie,
        tentatives_avant_verrouillage = @tentatives, historique = @historique,
        modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @id`);
  const idEvt = await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'POLITIQUE_MDP_MODIFIEE',
    entite: 'securite.politique_mot_de_passe',
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { libelle: saisie.libelle, active: avant.actif },
  });
  await historiser(tx, idEvt, 'securite.politique_mot_de_passe', id, colonnesHistorisees(avant), colonnesHistorisees(saisie));
}

/**
 * Une seule stratégie est active : activer l'une désactive la précédente.
 * Sur demande, tous les comptes actifs devront changer de mot de passe à la prochaine connexion.
 */
export async function activerPolitique(
  tx: sql.Transaction,
  auteur: Auteur,
  id: number,
  forcerChangement: boolean,
): Promise<{ comptesForces: number }> {
  const cible = await politiqueVerrouillee(tx, id);
  if (cible.actif) throw new ErreurMetier(409, 'POLITIQUE_DEJA_ACTIVE', 'Cette stratégie est déjà la stratégie active.');
  if (cible.ecarts.length) {
    throw new ErreurMetier(422, 'POLITIQUE_NON_CONFORME', `Stratégie trop faible pour être activée : ${cible.ecarts.join(' ')}`);
  }
  const r = await requete(tx).input('id', sql.BigInt, id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    DECLARE @prec TABLE (id BIGINT);
    UPDATE securite.politique_mot_de_passe SET actif = 0, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    OUTPUT inserted.id INTO @prec
    WHERE actif = 1;
    UPDATE securite.politique_mot_de_passe SET actif = 1, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @id;
    SELECT id FROM @prec;`);
  const precedentes = r.recordset.map((l) => Number(l.id));

  let comptesForces = 0;
  if (forcerChangement) {
    const f = await requete(tx).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE securite.utilisateur SET doit_changer_mot_de_passe = 1, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE actif = 1 AND empreinte_mot_de_passe IS NOT NULL AND doit_changer_mot_de_passe = 0;
      SELECT @@ROWCOUNT AS n;`);
    comptesForces = Number(f.recordset[0]!.n);
  }
  const idEvt = await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'POLITIQUE_MDP_ACTIVEE',
    entite: 'securite.politique_mot_de_passe',
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { libelle: cible.libelle, precedentes, forcerChangement, comptesForces },
  });
  await historiser(tx, idEvt, 'securite.politique_mot_de_passe', id, { actif: false }, { actif: true });
  return { comptesForces };
}

export interface SaisiePlage {
  debut: string;
  fin: string;
  actif: boolean;
}

function exigerPlageValide(p: SaisiePlage) {
  const debut = ipv4VersNombre(p.debut);
  const fin = ipv4VersNombre(p.fin);
  if (debut == null || fin == null) throw new ErreurMetier(400, 'ADRESSE_INVALIDE', 'Adresses IPv4 attendues, par exemple 192.168.1.10.');
  if (fin < debut) throw new ErreurMetier(400, 'PLAGE_INVERSEE', 'L’adresse de fin précède l’adresse de début.');
}

/** Refuse un changement après lequel l'administrateur lui-même ne pourrait plus se connecter. */
async function exigerAccesConserve(tx: sql.Transaction, config: Config, adresse: string) {
  if (config.CONTROLE_PLAGES_ADRESSES !== 'actif') return;
  const r = await requete(tx).query(`SELECT adresse_debut, adresse_fin FROM securite.plage_adresse_autorisee WHERE actif = 1`);
  const plages: PlageAdresse[] = r.recordset.map((p) => ({ debut: p.adresse_debut, fin: p.adresse_fin }));
  if (!adresseAutorisee(adresse, plages)) {
    throw new ErreurMetier(
      409,
      'AUTO_EXCLUSION',
      `Après ce changement, votre poste (${normaliserAdresse(adresse)}) ne pourrait plus se connecter.`,
    );
  }
}

export async function creerPlage(tx: sql.Transaction, config: Config, auteur: Auteur, adresse: string, p: SaisiePlage) {
  exigerPlageValide(p);
  const r = await requete(tx)
    .input('debut', sql.NVarChar(45), p.debut)
    .input('fin', sql.NVarChar(45), p.fin)
    .input('actif', sql.Bit, p.actif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO securite.plage_adresse_autorisee (adresse_debut, adresse_fin, actif, cree_par)
      OUTPUT inserted.id VALUES (@debut, @fin, @actif, @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await exigerAccesConserve(tx, config, adresse);
  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'PLAGE_IP_CREEE',
    entite: 'securite.plage_adresse_autorisee',
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { ...p },
  });
  return id;
}

export async function modifierPlage(
  tx: sql.Transaction,
  config: Config,
  auteur: Auteur,
  adresse: string,
  id: number,
  p: SaisiePlage,
) {
  exigerPlageValide(p);
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT adresse_debut, adresse_fin, actif FROM securite.plage_adresse_autorisee WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'PLAGE_INCONNUE', 'Plage d’adresses introuvable.');
  const avant = r.recordset[0]!;
  await requete(tx)
    .input('id', sql.BigInt, id)
    .input('debut', sql.NVarChar(45), p.debut)
    .input('fin', sql.NVarChar(45), p.fin)
    .input('actif', sql.Bit, p.actif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE securite.plage_adresse_autorisee
      SET adresse_debut = @debut, adresse_fin = @fin, actif = @actif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  await exigerAccesConserve(tx, config, adresse);
  const idEvt = await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'PLAGE_IP_MODIFIEE',
    entite: 'securite.plage_adresse_autorisee',
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { ...p },
  });
  await historiser(
    tx,
    idEvt,
    'securite.plage_adresse_autorisee',
    id,
    { adresse_debut: avant.adresse_debut, adresse_fin: avant.adresse_fin, actif: Boolean(avant.actif) },
    { adresse_debut: p.debut, adresse_fin: p.fin, actif: p.actif },
  );
}
