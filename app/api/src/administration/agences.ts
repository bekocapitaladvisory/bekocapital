import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { auditer, historiser, type Valeur } from '../securite/depot.js';

export interface Agence {
  id: number;
  code: string;
  libelle: string;
  prefixe: string | null;
  suffixe: string | null;
  longueur: number | null;
  adresse: string | null;
  actif: boolean;
  utilisateurs: number;
}

export type SaisieAgence = Omit<Agence, 'id' | 'actif' | 'utilisateurs'>;

const TABLE = 'referentiel.agence';

const versAgence = (a: Record<string, unknown>): Agence => ({
  id: Number(a.id),
  code: a.code as string,
  libelle: a.libelle as string,
  prefixe: (a.prefixe as string | null) ?? null,
  suffixe: (a.suffixe as string | null) ?? null,
  longueur: (a.longueur as number | null) ?? null,
  adresse: (a.adresse as string | null) ?? null,
  actif: Boolean(a.actif),
  utilisateurs: Number(a.utilisateurs ?? 0),
});

const colonnes = (a: SaisieAgence & { actif?: boolean }): Record<string, Valeur> => ({
  code: a.code,
  libelle: a.libelle,
  prefixe: a.prefixe,
  suffixe: a.suffixe,
  longueur: a.longueur,
  adresse: a.adresse,
  ...(a.actif === undefined ? {} : { actif: a.actif }),
});

export async function listerAgences(ex: Executant): Promise<Agence[]> {
  const r = await requete(ex).query(`
    SELECT a.id, a.code, a.libelle, a.prefixe, a.suffixe, a.longueur, a.adresse, a.actif,
           (SELECT COUNT(*) FROM securite.utilisateur_perimetre p
            WHERE p.type_perimetre = N'AGENCE' AND p.id_perimetre = a.id) AS utilisateurs
    FROM referentiel.agence a
    ORDER BY a.actif DESC, a.code`);
  return r.recordset.map(versAgence);
}

async function agenceVerrouillee(tx: sql.Transaction, id: number): Promise<Agence> {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT id, code, libelle, prefixe, suffixe, longueur, adresse, actif
    FROM referentiel.agence WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'AGENCE_INCONNUE', 'Agence introuvable.');
  return versAgence(r.recordset[0]!);
}

async function refuserCodeExistant(tx: sql.Transaction, code: string, saufId: number | null) {
  const r = await requete(tx).input('code', sql.NVarChar(32), code).input('id', sql.BigInt, saufId).query(`
    SELECT 1 FROM referentiel.agence WITH (UPDLOCK, HOLDLOCK) WHERE code = @code AND (@id IS NULL OR id <> @id)`);
  if (r.recordset.length) throw new ErreurMetier(409, 'CODE_AGENCE_EXISTANT', 'Ce code d’agence est déjà utilisé.');
}

const parametres = (rq: sql.Request, a: SaisieAgence) =>
  rq
    .input('code', sql.NVarChar(32), a.code)
    .input('libelle', sql.NVarChar(255), a.libelle)
    .input('prefixe', sql.NVarChar(16), a.prefixe)
    .input('suffixe', sql.NVarChar(16), a.suffixe)
    .input('longueur', sql.Int, a.longueur)
    .input('adresse', sql.NVarChar(512), a.adresse);

export async function creerAgence(tx: sql.Transaction, auteur: Auteur, a: SaisieAgence): Promise<Agence> {
  await refuserCodeExistant(tx, a.code, null);
  const r = await parametres(requete(tx), a).input('auteur', sql.NVarChar(128), auteur.login).query(`
    INSERT INTO referentiel.agence (code, libelle, prefixe, suffixe, longueur, adresse, cree_par)
    OUTPUT inserted.id
    VALUES (@code, @libelle, @prefixe, @suffixe, @longueur, @adresse, @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'AGENCE_CREEE',
    entite: TABLE,
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: colonnes(a),
  });
  return { ...a, id, actif: true, utilisateurs: 0 };
}

/** Modification d'une agence ; chaque colonne changée est inscrite à l'historique des modifications. */
export async function modifierAgence(tx: sql.Transaction, auteur: Auteur, id: number, a: SaisieAgence & { actif: boolean }) {
  const avant = await agenceVerrouillee(tx, id);
  await refuserCodeExistant(tx, a.code, id);
  const changees = Object.keys(colonnes(a)).filter((c) => String(colonnes(avant)[c] ?? '') !== String(colonnes(a)[c] ?? ''));
  if (!changees.length) return;
  await parametres(requete(tx), a)
    .input('id', sql.BigInt, id)
    .input('actif', sql.Bit, a.actif)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE referentiel.agence
      SET code = @code, libelle = @libelle, prefixe = @prefixe, suffixe = @suffixe, longueur = @longueur,
          adresse = @adresse, actif = @actif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id`);
  const idEvenement = await auditer(tx, {
    idUtilisateur: auteur.id,
    action: avant.actif === a.actif ? 'AGENCE_MODIFIEE' : a.actif ? 'AGENCE_ACTIVEE' : 'AGENCE_DESACTIVEE',
    entite: TABLE,
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { colonnes: changees },
  });
  await historiser(tx, idEvenement, TABLE, id, colonnes({ ...avant }), colonnes(a));
}
