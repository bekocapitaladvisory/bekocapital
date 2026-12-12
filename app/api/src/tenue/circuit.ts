import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { clore, notifier, type ObjetNotifie } from '../noyau/notifications.js';

/**
 * Circuit de validation d'une opération (RGM-001 à RGM-003) : niveaux posés à la saisie depuis la règle en vigueur,
 * puis un valideur par niveau, qui porte le rôle du niveau, n'est pas l'auteur et n'a validé aucun autre niveau.
 */

const NIVEAUX_PAR_DEFAUT = 2;
const PROFIL_PREMIER_NIVEAU = 'BACK_OFFICE';
const PROFIL_NIVEAUX_SUIVANTS = 'MIDDLE_OFFICE';

export interface Etape { niveau: number; role: string; statut: string; validePar: number | null; motif: string | null }

/** Rôles des niveaux : règle au plus haut seuil atteint ce jour-là, sinon double validation ; le dernier niveau revient au profil de la règle. */
export async function rolesDuCircuit(ex: Executant, type: string, montant: number, date: string) {
  const r = await requete(ex)
    .input('type', sql.NVarChar(64), type)
    .input('montant', sql.Decimal(18, 4), montant)
    .input('date', sql.Date, date).query(`
      SELECT TOP 1 pv.nombre_niveaux AS niveaux, p.code AS profil
      FROM securite.politique_validation pv
      JOIN referentiel.type_operation t ON t.id = pv.id_type_operation
      LEFT JOIN securite.profil p ON p.id = pv.id_profil_requis
      WHERE t.code = @type AND pv.montant_seuil <= @montant
        AND pv.date_debut <= @date AND (pv.date_fin IS NULL OR pv.date_fin >= @date)
      ORDER BY pv.montant_seuil DESC`);
  const regle = r.recordset[0] as { niveaux: number; profil: string | null } | undefined;
  const niveaux = Math.max(1, regle?.niveaux ?? NIVEAUX_PAR_DEFAUT);
  return Array.from({ length: niveaux }, (_, i) =>
    i === niveaux - 1 ? (regle?.profil ?? PROFIL_NIVEAUX_SUIVANTS) : i === 0 ? PROFIL_PREMIER_NIVEAU : PROFIL_NIVEAUX_SUIVANTS);
}

/** (Re)pose les niveaux en attente ; les niveaux au-delà du nouveau circuit passent sans objet. */
export async function poserEtapes(tx: sql.Transaction, auteur: Auteur, idOperation: number, roles: string[]) {
  await requete(tx).input('op', sql.BigInt, idOperation).input('n', sql.TinyInt, roles.length).input('auteur', sql.NVarChar(128), auteur.login)
    .query(`
      UPDATE tenue.etape_validation
      SET statut = CASE WHEN niveau > @n THEN N'SANS_OBJET' ELSE N'EN_ATTENTE' END, valide_par = NULL, valide_le = NULL,
          motif = NULL, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id_operation = @op`);
  for (const [i, role] of roles.entries()) {
    await requete(tx).input('op', sql.BigInt, idOperation).input('niveau', sql.TinyInt, i + 1)
      .input('role', sql.NVarChar(64), role).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE tenue.etape_validation SET role_validateur = @role WHERE id_operation = @op AND niveau = @niveau;
        IF @@ROWCOUNT = 0
          INSERT INTO tenue.etape_validation (id_operation, niveau, role_validateur, statut, cree_par)
          VALUES (@op, @niveau, @role, N'EN_ATTENTE', @auteur);`);
  }
}

export async function lireEtapes(ex: Executant, idOperation: number): Promise<Etape[]> {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).query(`
    SELECT CAST(niveau AS INT) AS niveau, role_validateur AS role, statut, CAST(valide_par AS INT) AS validePar, motif
    FROM tenue.etape_validation WHERE id_operation = @op ORDER BY niveau`);
  return r.recordset as Etape[];
}

/** Étapes avec le nom des valideurs, pour l'affichage. */
export async function etapesAffichees(ex: Executant, idOperation: number) {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).query(`
    SELECT CAST(e.niveau AS INT) AS niveau, e.role_validateur AS role, p.intitule AS roleLibelle, e.statut, e.motif,
           CONVERT(CHAR(19), e.valide_le, 126) AS le, u.login, CONCAT(u.prenom, N' ', u.nom) AS nom
    FROM tenue.etape_validation e
    LEFT JOIN securite.profil p ON p.code = e.role_validateur
    LEFT JOIN securite.utilisateur u ON u.id = e.valide_par
    WHERE e.id_operation = @op AND e.statut <> N'SANS_OBJET'
    ORDER BY e.niveau`);
  return r.recordset as {
    niveau: number; role: string; roleLibelle: string | null; statut: string; motif: string | null;
    le: string | null; login: string | null; nom: string | null;
  }[];
}

/** Niveau que cet utilisateur peut valider, ou une erreur qui dit pourquoi il ne le peut pas. */
export async function controlerValideur(ex: Executant, idUtilisateur: number, saisiPar: string, etapes: Etape[], objet: string) {
  const etape = etapes.find((e) => e.statut === 'EN_ATTENTE');
  if (!etape) throw new ErreurMetier(409, 'OPERATION_NON_MODIFIABLE', 'Aucun niveau de validation n’est en attente.');
  const u = await requete(ex).input('u', sql.BigInt, idUtilisateur).input('role', sql.NVarChar(32), etape.role).query(`
    SELECT u.login,
           CASE WHEN EXISTS (SELECT 1 FROM securite.utilisateur_profil up JOIN securite.profil p ON p.id = up.id_profil
                             WHERE up.id_utilisateur = u.id AND p.code = @role
                               AND up.date_debut <= CAST(GETDATE() AS DATE)
                               AND (up.date_fin IS NULL OR up.date_fin >= CAST(GETDATE() AS DATE))) THEN 1 ELSE 0 END AS porteRole,
           (SELECT intitule FROM securite.profil WHERE code = @role) AS roleLibelle
    FROM securite.utilisateur u WHERE u.id = @u`);
  const v = u.recordset[0] as { login: string; porteRole: number; roleLibelle: string | null } | undefined;
  if (!v) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  if (saisiPar === v.login) {
    throw refusAlerte('ALR-011', new ErreurMetier(403, 'VALIDATION_INTERDITE', `L’auteur ne valide pas sa propre ${objet} (RGM-001).`));
  }
  if (etapes.some((e) => e.statut === 'VALIDEE' && e.validePar === idUtilisateur)) {
    throw new ErreurMetier(403, 'VALIDATION_INTERDITE', `Vous avez déjà validé un niveau de cette ${objet} : un autre valideur est requis.`);
  }
  if (!v.porteRole) {
    throw new ErreurMetier(403, 'ROLE_VALIDATEUR_REQUIS', `Le niveau ${etape.niveau} se valide avec le rôle ${v.roleLibelle ?? etape.role}.`);
  }
  return { niveau: etape.niveau, role: etape.role };
}

// ---------------------------------------------------------------------------------------------------------------
// Notifications du circuit (EXF-310)

async function resume(ex: Executant, idOperation: number) {
  const r = await requete(ex).input('op', sql.BigInt, idOperation).query(`
    SELECT o.numero, ty.libelle AS type, o.montant_brut AS montant, o.cree_par AS saisiPar, CAST(o.id_compte_titre AS INT) AS idCompte,
           ct.numero AS compte, CAST(e.niveau AS INT) AS niveau, e.role_validateur AS role, p.intitule AS roleLibelle,
           (SELECT COUNT(*) FROM tenue.etape_validation x WHERE x.id_operation = o.id AND x.statut <> N'SANS_OBJET') AS niveaux
    FROM tenue.operation o
    JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    LEFT JOIN tenue.compte_titre ct ON ct.id = o.id_compte_titre
    OUTER APPLY (SELECT TOP (1) niveau, role_validateur FROM tenue.etape_validation
                 WHERE id_operation = o.id AND statut = N'EN_ATTENTE' ORDER BY niveau) e
    LEFT JOIN securite.profil p ON p.code = e.role_validateur
    WHERE o.id = @op`);
  return r.recordset[0] as {
    numero: string; type: string; montant: number | null; saisiPar: string; idCompte: number | null; compte: string | null;
    niveau: number | null; role: string | null; roleLibelle: string | null; niveaux: number;
  } | undefined;
}

const montantLisible = (m: number | null) => (m ? `${Number(m).toLocaleString('fr-FR')} FCFA` : null);

/**
 * Le niveau en attente est annoncé aux porteurs de son rôle qui voient le compte ; les annonces du niveau précédent
 * sont closes. À appeler après la saisie, la correction, et chaque validation qui n'est pas la dernière.
 */
export async function annoncerEtape(
  ex: Executant, auteur: Auteur, objet: ObjetNotifie, idObjet: number, idOperation: number, designation?: string,
) {
  await clore(ex, objet, idObjet);
  const o = await resume(ex, idOperation);
  if (!o?.role) return;
  await notifier(ex, { profil: o.role }, {
    objet, id: idObjet, nature: 'A_TRAITER',
    titre: `À valider : ${designation ?? `${o.type} ${o.numero}`}`,
    message: [o.compte && `Compte ${o.compte}`, montantLisible(o.montant),
      o.niveaux > 1 ? `niveau ${o.niveau} sur ${o.niveaux} (${o.roleLibelle ?? o.role})` : null].filter(Boolean).join(' · '),
  }, { sauf: auteur.id, compte: o.idCompte ? { table: 'tenue.compte_titre', id: o.idCompte } : undefined }, auteur.login);
}

/** Issue d'une opération (dernière validation ou rejet) : ses annonces se closent, son auteur est informé. */
export async function annoncerIssue(
  ex: Executant, auteur: Auteur, objet: ObjetNotifie, idObjet: number, idOperation: number, issue: 'VALIDEE' | 'REJETEE',
  { motif, designation }: { motif?: string; designation?: string } = {},
) {
  await clore(ex, objet, idObjet);
  const o = await resume(ex, idOperation);
  if (!o) return;
  await notifier(ex, { login: o.saisiPar }, {
    objet, id: idObjet, nature: 'INFORMATION',
    titre: `${issue === 'VALIDEE' ? 'Validé' : 'Rejeté'} : ${designation ?? `${o.type} ${o.numero}`}`,
    message: issue === 'REJETEE' ? `Motif : ${motif ?? '—'}. À corriger ou annuler.` : [o.compte && `Compte ${o.compte}`, montantLisible(o.montant)].filter(Boolean).join(' · '),
  }, { sauf: auteur.id }, auteur.login);
}
