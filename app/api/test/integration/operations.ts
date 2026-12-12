import { requete, sql } from '../../src/db.js';
import { ErreurMetier } from '../../src/erreurs.js';
import type { Auteur } from '../../src/noyau/auteur.js';
import type { Lecteur } from '../../src/portefeuille/visibilite.js';
import type * as mvt from '../../src/tenue/mouvementsEspeces.js';

/** Code de l'erreur métier levée, ou AUCUNE_ERREUR. */
export const code = async (promesse: Promise<unknown>) => {
  try {
    await promesse;
  } catch (e) {
    if (e instanceof ErreurMetier) return e.code;
    throw e;
  }
  return 'AUCUNE_ERREUR';
};

/** L'erreur métier levée elle-même, pour lire son code d'alerte. */
export const erreurMetier = async (promesse: Promise<unknown>) => {
  try {
    await promesse;
  } catch (e) {
    if (e instanceof ErreurMetier) return e;
    throw e;
  }
  return null;
};

/** Utilisateurs d'essai qui portent le seul rôle demandé depuis aujourd'hui (la fiche de BEKO n'a qu'un back office). */
export async function porteurs(tx: sql.Transaction, profil: string, n: number): Promise<Auteur[]> {
  const auteurs: Auteur[] = [];
  for (let i = 1; i <= n; i++) {
    const login = `essai.${profil.toLowerCase()}.${i}`;
    const r = await requete(tx).input('login', sql.NVarChar(128), login).input('p', sql.NVarChar(32), profil).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO securite.utilisateur (login, nom, cree_par) OUTPUT INSERTED.id INTO @ins VALUES (@login, N'Essai', N'essai');
      INSERT INTO securite.utilisateur_profil (id_utilisateur, id_profil, date_debut, cree_par)
      SELECT i.id, p.id, CAST(GETDATE() AS DATE), N'essai' FROM @ins i CROSS JOIN securite.profil p WHERE p.code = @p;
      SELECT CAST(id AS INT) AS id FROM @ins`);
    auteurs.push({ id: Number(r.recordset[0]!.id), login });
  }
  return auteurs;
}

export const lecteurDe = (a: Auteur): Lecteur => ({ idUtilisateur: a.id!, voitSensibles: true });

/** Passe les apports et retraits à deux niveaux, comme BEKO le fera avec une seconde personne au back office. */
export async function deuxNiveaux(tx: sql.Transaction) {
  await requete(tx).query(`
    UPDATE pv SET nombre_niveaux = 2
    FROM securite.politique_validation pv JOIN referentiel.type_operation t ON t.id = pv.id_type_operation
    WHERE t.code IN (N'APL', N'RTL')`);
}

/** Compte ouvert dont le disponible permet un retrait de test. */
export async function compteProvisionne(tx: sql.Transaction, minimum: number) {
  const r = await requete(tx).input('m', sql.Decimal(18, 4), minimum).query(`
    SELECT TOP (1) CAST(ct.id AS INT) AS idCompteTitre, CAST(ce.id AS INT) AS idCompteEspeces,
           se.solde, se.montant_disponible AS disponible, se.montant_bloque AS bloque
    FROM tenue.compte_titre ct
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF'
    JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
    WHERE ct.statut = N'OPERATIONNEL' AND ce.statut = N'OPERATIONNEL' AND ce.decouvert_autorise = 0
      AND se.montant_disponible >= @m
    ORDER BY se.montant_disponible`);
  const c = r.recordset[0];
  if (!c) throw new Error('Aucun compte assez provisionné pour l’essai.');
  return { ...c, solde: Number(c.solde), disponible: Number(c.disponible), bloque: Number(c.bloque) } as {
    idCompteTitre: number; idCompteEspeces: number; solde: number; disponible: number; bloque: number;
  };
}

export const saisie = (idCompteTitre: number, type: 'APL' | 'RTL', montant: number): mvt.SaisieMouvement => ({
  type, idCompteTitre, montant, modeReglement: 'ESP', numeroCheque: null, idBanque: null,
  origineFonds: 'EPARGNE', numeroPiece: 'REC-001', libelle: `Recette ${type}`, dateValeur: '2026-11-16',
});
