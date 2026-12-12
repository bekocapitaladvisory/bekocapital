import { requete, sql, type Executant, type Pool } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import { auditer, definirMotDePasse, historiser } from '../securite/depot.js';
import { calculerEmpreinte, motDePasseProvisoire } from '../securite/empreinte.js';
import type { Auteur } from '../noyau/auteur.js';

export type { Auteur };

export async function listerUtilisateurs(ex: Executant) {
  const r = await requete(ex).query(`
    DECLARE @jour DATE = CAST(SYSUTCDATETIME() AS DATE);
    SELECT u.id, u.login, u.nom, u.prenom, u.email, u.fonction, u.actif,
           u.doit_changer_mot_de_passe AS doitChangerMotDePasse,
           CASE WHEN u.empreinte_mot_de_passe IS NULL THEN 0 ELSE 1 END AS aUnMotDePasse,
           (SELECT MAX(c.date_connexion) FROM securite.connexion c
            WHERE c.id_utilisateur = u.id AND c.resultat = N'SUCCES') AS derniereConnexion,
           (SELECT up.id AS idAffectation, p.code, p.intitule, up.date_debut AS dateDebut, up.date_fin AS dateFin
            FROM securite.utilisateur_profil up JOIN securite.profil p ON p.id = up.id_profil
            WHERE up.id_utilisateur = u.id AND (up.date_fin IS NULL OR up.date_fin >= @jour)
            ORDER BY p.code FOR JSON PATH) AS profils,
           (SELECT TOP (1) a.id, a.code, a.libelle FROM securite.utilisateur_perimetre pe
            JOIN referentiel.agence a ON a.id = pe.id_perimetre
            WHERE pe.id_utilisateur = u.id AND pe.type_perimetre = N'AGENCE'
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) AS agence
    FROM securite.utilisateur u
    ORDER BY u.actif DESC, u.login`);
  return r.recordset.map((u) => ({
    ...u,
    actif: Boolean(u.actif),
    doitChangerMotDePasse: Boolean(u.doitChangerMotDePasse),
    aUnMotDePasse: Boolean(u.aUnMotDePasse),
    profils: u.profils ? JSON.parse(u.profils) : [],
    agence: u.agence ? JSON.parse(u.agence) : null,
  }));
}

export async function listerProfils(pool: Pool) {
  const r = await pool.request().query(`
    SELECT id, code, intitule, description FROM securite.profil
    WHERE legacy_id_atlantis IS NULL AND extranet = 0 ORDER BY code`);
  return r.recordset;
}

export interface NouvelUtilisateur {
  login: string;
  nom: string;
  prenom?: string | null;
  email?: string | null;
  fonction?: string | null;
}

export async function creerUtilisateur(pool: Pool, auteur: Auteur, u: NouvelUtilisateur) {
  const motDePasse = motDePasseProvisoire();
  const empreinte = await calculerEmpreinte(motDePasse);
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const existe = await new sql.Request(tx).input('login', sql.NVarChar(128), u.login)
      .query(`SELECT 1 FROM securite.utilisateur WITH (UPDLOCK, HOLDLOCK) WHERE login = @login`);
    if (existe.recordset.length) {
      throw new ErreurMetier(409, 'LOGIN_EXISTANT', 'Ce login est déjà utilisé.');
    }
    const r = await new sql.Request(tx)
      .input('login', sql.NVarChar(128), u.login)
      .input('nom', sql.NVarChar(128), u.nom)
      .input('prenom', sql.NVarChar(128), u.prenom ?? null)
      .input('email', sql.NVarChar(255), u.email ?? null)
      .input('fonction', sql.NVarChar(128), u.fonction ?? null)
      .input('e', sql.NVarChar(255), empreinte)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO securite.utilisateur (login, nom, prenom, email, fonction, empreinte_mot_de_passe,
                                          doit_changer_mot_de_passe, cree_le, cree_par)
        OUTPUT inserted.id
        VALUES (@login, @nom, @prenom, @email, @fonction, @e, 1, SYSUTCDATETIME(), @auteur)`);
    const id = Number(r.recordset[0]!.id);
    await new sql.Request(tx).input('id', sql.BigInt, id).input('e', sql.NVarChar(255), empreinte)
      .query(`INSERT INTO securite.historique_mot_de_passe (id_utilisateur, empreinte) VALUES (@id, @e)`);
    await auditer(tx, {
      idUtilisateur: auteur.id,
      action: 'UTILISATEUR_CREE',
      entite: 'securite.utilisateur',
      idEntite: id,
      idConnexion: auteur.idConnexion,
      detail: { login: u.login },
    });
    await tx.commit();
    return { id, motDePasseProvisoire: motDePasse };
  } catch (erreur) {
    await tx.rollback();
    throw erreur;
  }
}

function interdireSurSoiMeme(auteur: Auteur, idUtilisateur: number, action: string) {
  if (auteur.id === idUtilisateur) {
    throw new ErreurMetier(403, 'ACTION_SUR_SOI_MEME', `Un autre administrateur doit ${action} sur votre propre compte.`);
  }
}

export async function attribuerMotDePasseProvisoire(pool: Pool, auteur: Auteur, idUtilisateur: number) {
  interdireSurSoiMeme(auteur, idUtilisateur, 'attribuer un mot de passe provisoire');
  const existe = await pool.request().input('id', sql.BigInt, idUtilisateur)
    .query(`SELECT 1 FROM securite.utilisateur WHERE id = @id`);
  if (!existe.recordset.length) throw new ErreurMetier(404, 'UTILISATEUR_INCONNU', 'Utilisateur introuvable.');
  const motDePasse = motDePasseProvisoire();
  await definirMotDePasse(pool, idUtilisateur, await calculerEmpreinte(motDePasse), true, auteur.login, {
    idUtilisateur: auteur.id,
    action: 'MOT_DE_PASSE_PROVISOIRE',
    entite: 'securite.utilisateur',
    idEntite: idUtilisateur,
    idConnexion: auteur.idConnexion,
  });
  await pool.request().input('id', sql.BigInt, idUtilisateur).query(`
    UPDATE securite.connexion SET date_deconnexion = SYSUTCDATETIME()
    WHERE id_utilisateur = @id AND resultat = N'SUCCES' AND date_deconnexion IS NULL`);
  return { motDePasseProvisoire: motDePasse };
}

export async function affecterProfil(pool: Pool, auteur: Auteur, idUtilisateur: number, codeProfil: string, dateDebut: string) {
  interdireSurSoiMeme(auteur, idUtilisateur, 'modifier les rôles');
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const r = await new sql.Request(tx)
      .input('u', sql.BigInt, idUtilisateur)
      .input('code', sql.NVarChar(32), codeProfil)
      .input('debut', sql.Date, dateDebut)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        DECLARE @p BIGINT = (SELECT id FROM securite.profil WHERE code = @code AND legacy_id_atlantis IS NULL);
        IF @p IS NULL OR NOT EXISTS (SELECT 1 FROM securite.utilisateur WHERE id = @u)
          SELECT CAST(NULL AS BIGINT) AS id, N'INCONNU' AS etat
        ELSE IF EXISTS (SELECT 1 FROM securite.utilisateur_profil WITH (UPDLOCK, HOLDLOCK)
                        WHERE id_utilisateur = @u AND id_profil = @p AND (date_fin IS NULL OR date_fin >= @debut))
          SELECT CAST(NULL AS BIGINT) AS id, N'DEJA_AFFECTE' AS etat
        ELSE
          INSERT INTO securite.utilisateur_profil (id_utilisateur, id_profil, date_debut, cree_le, cree_par)
          OUTPUT inserted.id, N'OK' AS etat
          VALUES (@u, @p, @debut, SYSUTCDATETIME(), @auteur);`);
    const ligne = r.recordset[0]!;
    if (ligne.etat === 'INCONNU') throw new ErreurMetier(404, 'INCONNU', 'Utilisateur ou rôle introuvable.');
    if (ligne.etat === 'DEJA_AFFECTE') throw new ErreurMetier(409, 'DEJA_AFFECTE', 'Ce rôle est déjà attribué sur cette période.');
    await auditer(tx, {
      idUtilisateur: auteur.id,
      action: 'ROLE_ATTRIBUE',
      entite: 'securite.utilisateur_profil',
      idEntite: Number(ligne.id),
      idConnexion: auteur.idConnexion,
      detail: { idUtilisateur, profil: codeProfil, dateDebut },
    });
    await tx.commit();
    return { idAffectation: Number(ligne.id) };
  } catch (erreur) {
    await tx.rollback();
    throw erreur;
  }
}

async function utilisateurVerrouille(tx: sql.Transaction, id: number) {
  const r = await requete(tx).input('id', sql.BigInt, id)
    .query(`SELECT id, login, actif FROM securite.utilisateur WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'UTILISATEUR_INCONNU', 'Utilisateur introuvable.');
  return { login: r.recordset[0]!.login as string, actif: Boolean(r.recordset[0]!.actif) };
}

/**
 * Activation ou désactivation d'un compte (EXF-300). Un compte désactivé ne se connecte plus,
 * et ses sessions ouvertes sont fermées sur-le-champ.
 */
export async function changerActivation(tx: sql.Transaction, auteur: Auteur, idUtilisateur: number, actif: boolean, motif: string) {
  interdireSurSoiMeme(auteur, idUtilisateur, 'changer l’activation');
  const avant = await utilisateurVerrouille(tx, idUtilisateur);
  if (avant.actif === actif) return;
  await requete(tx).input('id', sql.BigInt, idUtilisateur).input('actif', sql.Bit, actif).input('auteur', sql.NVarChar(128), auteur.login)
    .query(`
      UPDATE securite.utilisateur SET actif = @actif, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
      IF @actif = 0
        UPDATE securite.connexion SET date_deconnexion = SYSUTCDATETIME()
        WHERE id_utilisateur = @id AND resultat = N'SUCCES' AND date_deconnexion IS NULL;`);
  const idEvenement = await auditer(tx, {
    idUtilisateur: auteur.id,
    action: actif ? 'UTILISATEUR_ACTIVE' : 'UTILISATEUR_DESACTIVE',
    entite: 'securite.utilisateur',
    idEntite: idUtilisateur,
    idConnexion: auteur.idConnexion,
    detail: { login: avant.login, motif },
  });
  await historiser(tx, idEvenement, 'securite.utilisateur', idUtilisateur, { actif: avant.actif }, { actif });
}

/** Agence de rattachement (EXF-300) : une seule par utilisateur, ou aucune. */
export async function rattacherAgence(tx: sql.Transaction, auteur: Auteur, idUtilisateur: number, idAgence: number | null) {
  await utilisateurVerrouille(tx, idUtilisateur);
  if (idAgence !== null) {
    const a = await requete(tx).input('a', sql.BigInt, idAgence).query(`SELECT actif FROM referentiel.agence WHERE id = @a`);
    if (!a.recordset.length) throw new ErreurMetier(404, 'AGENCE_INCONNUE', 'Agence introuvable.');
    if (!a.recordset[0]!.actif) throw new ErreurMetier(409, 'AGENCE_INACTIVE', 'Cette agence est désactivée.');
  }
  const r = await requete(tx)
    .input('u', sql.BigInt, idUtilisateur)
    .input('a', sql.BigInt, idAgence)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @avant BIGINT = (SELECT TOP (1) id_perimetre FROM securite.utilisateur_perimetre WITH (UPDLOCK, HOLDLOCK)
                               WHERE id_utilisateur = @u AND type_perimetre = N'AGENCE' ORDER BY id);
      IF (@avant IS NULL AND @a IS NOT NULL) OR (@avant IS NOT NULL AND (@a IS NULL OR @a <> @avant))
      BEGIN
        DELETE FROM securite.utilisateur_perimetre WHERE id_utilisateur = @u AND type_perimetre = N'AGENCE';
        IF @a IS NOT NULL
          INSERT INTO securite.utilisateur_perimetre (id_utilisateur, type_perimetre, id_perimetre, cree_par)
          VALUES (@u, N'AGENCE', @a, @auteur);
        SELECT @avant AS avant, CAST(1 AS BIT) AS change;
      END
      ELSE SELECT @avant AS avant, CAST(0 AS BIT) AS change;`);
  const ligne = r.recordset[0]!;
  if (!ligne.change) return;
  await auditer(tx, {
    idUtilisateur: auteur.id,
    action: 'UTILISATEUR_AGENCE',
    entite: 'securite.utilisateur',
    idEntite: idUtilisateur,
    idConnexion: auteur.idConnexion,
    detail: { agenceAvant: ligne.avant === null ? null : Number(ligne.avant), agenceApres: idAgence },
  });
}

export async function cloturerAffectation(pool: Pool, auteur: Auteur, idUtilisateur: number, idAffectation: number, dateFin: string) {
  interdireSurSoiMeme(auteur, idUtilisateur, 'modifier les rôles');
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const r = await new sql.Request(tx)
      .input('a', sql.BigInt, idAffectation)
      .input('u', sql.BigInt, idUtilisateur)
      .input('fin', sql.Date, dateFin)
      .input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE securite.utilisateur_profil
        SET date_fin = @fin, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        OUTPUT inserted.id
        WHERE id = @a AND id_utilisateur = @u AND (date_fin IS NULL OR date_fin > @fin) AND date_debut <= @fin`);
    if (!r.recordset.length) {
      throw new ErreurMetier(404, 'AFFECTATION_INCONNUE', 'Affectation introuvable, déjà close ou date de fin antérieure au début.');
    }
    await auditer(tx, {
      idUtilisateur: auteur.id,
      action: 'ROLE_RETIRE',
      entite: 'securite.utilisateur_profil',
      idEntite: idAffectation,
      idConnexion: auteur.idConnexion,
      detail: { idUtilisateur, dateFin },
    });
    await tx.commit();
  } catch (erreur) {
    await tx.rollback();
    throw erreur;
  }
}
