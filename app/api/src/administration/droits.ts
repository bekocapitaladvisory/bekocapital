import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { auditer } from '../securite/depot.js';

export interface DroitProfil {
  code: string;
  codeParent: string | null;
  libelle: string;
  module: string | null;
  /** Une fonctionnalité qui a des enfants regroupe des droits : elle ne s'attribue pas. */
  regroupement: boolean;
  autorise: boolean;
}

/** Droits de l'application (hors écrans Atlantis repris) pour un rôle du cahier des charges. */
export async function droitsProfil(ex: Executant, codeProfil: string): Promise<DroitProfil[]> {
  const r = await requete(ex).input('code', sql.NVarChar(32), codeProfil).query(`
    DECLARE @p BIGINT, @extranet BIT;
    SELECT @p = id, @extranet = extranet FROM securite.profil WHERE code = @code AND legacy_id_atlantis IS NULL;
    SELECT @p AS idProfil;
    SELECT f.code, f.code_parent AS codeParent, f.libelle, f.module,
           CASE WHEN EXISTS (SELECT 1 FROM securite.fonctionnalite e WHERE e.code_parent = f.code) THEN 1 ELSE 0 END AS regroupement,
           CASE WHEN EXISTS (SELECT 1 FROM securite.profil_fonctionnalite pf
                             WHERE pf.id_profil = @p AND pf.id_fonctionnalite = f.id AND pf.autorise = 1) THEN 1 ELSE 0 END AS autorise
    FROM securite.fonctionnalite f
    WHERE @p IS NOT NULL AND f.legacy_id_atlantis IS NULL AND f.extranet = @extranet
    ORDER BY f.module, f.ordre, f.code;`);
  const recordsets = r.recordsets as sql.IRecordSet<Record<string, unknown>>[];
  if (recordsets[0]![0]!.idProfil === null) throw new ErreurMetier(404, 'PROFIL_INCONNU', 'Rôle introuvable.');
  return recordsets[1]!.map((f) => ({
    code: f.code as string,
    codeParent: (f.codeParent as string | null) ?? null,
    libelle: f.libelle as string,
    module: (f.module as string | null) ?? null,
    regroupement: Boolean(f.regroupement),
    autorise: Boolean(f.autorise),
  }));
}

export async function modifierDroit(tx: sql.Transaction, auteur: Auteur, codeProfil: string, codeFonctionnalite: string, autorise: boolean) {
  const r = await requete(tx)
    .input('profil', sql.NVarChar(32), codeProfil)
    .input('f', sql.NVarChar(128), codeFonctionnalite)
    .input('u', sql.BigInt, auteur.id)
    .input('autorise', sql.Bit, autorise)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @p BIGINT, @extranet BIT, @idf BIGINT, @fextranet BIT;
      SELECT @p = id, @extranet = extranet FROM securite.profil WHERE code = @profil AND legacy_id_atlantis IS NULL;
      SELECT @idf = id, @fextranet = extranet FROM securite.fonctionnalite
      WHERE code = @f AND legacy_id_atlantis IS NULL
        AND NOT EXISTS (SELECT 1 FROM securite.fonctionnalite e WHERE e.code_parent = @f);
      IF @p IS NULL OR @idf IS NULL OR @extranet <> @fextranet
        SELECT N'INCONNU' AS etat, CAST(NULL AS BIGINT) AS id;
      ELSE IF EXISTS (SELECT 1 FROM securite.utilisateur_profil up
                      WHERE up.id_utilisateur = @u AND up.id_profil = @p AND up.date_debut <= CAST(SYSUTCDATETIME() AS DATE)
                        AND (up.date_fin IS NULL OR up.date_fin >= CAST(SYSUTCDATETIME() AS DATE)))
        SELECT N'SOI_MEME' AS etat, CAST(NULL AS BIGINT) AS id;
      ELSE IF EXISTS (SELECT 1 FROM securite.profil_fonctionnalite WITH (UPDLOCK, HOLDLOCK) WHERE id_profil = @p AND id_fonctionnalite = @idf)
        UPDATE securite.profil_fonctionnalite
        SET autorise = @autorise, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        OUTPUT CASE WHEN deleted.autorise = inserted.autorise THEN N'INCHANGE' ELSE N'OK' END AS etat, inserted.id
        WHERE id_profil = @p AND id_fonctionnalite = @idf;
      ELSE IF @autorise = 1
        INSERT INTO securite.profil_fonctionnalite (id_profil, id_fonctionnalite, autorise, cree_par)
        OUTPUT N'OK' AS etat, inserted.id
        VALUES (@p, @idf, 1, @auteur);
      ELSE
        SELECT N'INCHANGE' AS etat, CAST(NULL AS BIGINT) AS id;`);
  const ligne = r.recordset[0]!;
  if (ligne.etat === 'INCONNU') throw new ErreurMetier(404, 'DROIT_INCONNU', 'Rôle ou droit introuvable, ou droit non attribuable à ce rôle.');
  if (ligne.etat === 'SOI_MEME') {
    throw new ErreurMetier(403, 'ACTION_SUR_SOI_MEME', 'Un autre administrateur doit modifier les droits d’un rôle que vous détenez.');
  }
  if (ligne.etat === 'INCHANGE') return;
  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: autorise ? 'DROIT_ACCORDE' : 'DROIT_RETIRE',
    entite: 'securite.profil_fonctionnalite',
    idEntite: Number(ligne.id),
    idConnexion: auteur.idConnexion,
    detail: { profil: codeProfil, fonctionnalite: codeFonctionnalite },
  });
}
