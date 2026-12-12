import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { contient } from '../noyau/recherche.js';
import { historique } from '../portefeuille/lecture.js';
import { auditer, historiser } from '../securite/depot.js';
import { depuisLigne, inserer, mettreAJour, tracerModification, verifierListe, versColonnes, type Correspondance } from './ecriture.js';

/**
 * Référentiel des sociétés (EXD-022) : contreparties, banques, dépositaires, émetteurs, sociétés de gestion…
 * Une société porte un ou plusieurs rôles, pris dans la liste administrable TYPE_SOCIETE.
 */
const TABLE = 'referentiel.societe';
const SOCIETE: Correspondance = {
  code: 'code', raisonSociale: 'raison_sociale', sigle: 'sigle', codeBanque: 'code_banque', formeJuridique: 'forme_juridique',
  secteurActivite: 'secteur_activite', representant: 'representant', fonctionRepresentant: 'fonction_representant',
  adresse: 'adresse', telephones: 'telephones', email: 'email', siteWeb: 'site_web', idPays: 'id_pays',
  numeroAgrement: 'numero_agrement', dateAgrement: 'date_agrement', actif: 'actif',
};

export type SaisieSociete = Record<string, string | number | boolean | null | string[]> & {
  code: string;
  raisonSociale: string;
  roles: string[];
};

/** Un rôle ne se retire pas tant que des données le supposent : la clause dit où il sert. */
const USAGES_ROLE: Record<string, { clause: string; libelle: string }> = {
  EMETTEUR: {
    libelle: 'des titres ou des spreads sont rattachés à cet émetteur',
    clause: `EXISTS (SELECT 1 FROM referentiel.emetteur e WHERE e.id_societe = @id AND (
               EXISTS (SELECT 1 FROM referentiel.titre t WHERE t.id_emetteur = e.id)
               OR EXISTS (SELECT 1 FROM valorisation.spread_emetteur sp WHERE sp.id_emetteur = e.id)))`,
  },
  DEPOSITAIRE: {
    libelle: 'des titres ou des OPCVM la désignent comme dépositaire',
    clause: `EXISTS (SELECT 1 FROM referentiel.titre t WHERE t.id_societe_depositaire = @id)
             OR EXISTS (SELECT 1 FROM gestion.opcvm o WHERE o.id_societe_depositaire = @id)`,
  },
  BANQUE: {
    libelle: 'des comptes bancaires y sont domiciliés',
    clause: `EXISTS (SELECT 1 FROM referentiel.compte_bancaire_etablissement c WHERE c.id_societe = @id)
             OR EXISTS (SELECT 1 FROM tenue.compte_bancaire_client c WHERE c.id_societe = @id)`,
  },
  BTCC: {
    libelle: 'des comptes titres la désignent comme conservateur',
    clause: `EXISTS (SELECT 1 FROM tenue.compte_titre c WHERE c.id_societe_conservatrice = @id)`,
  },
};

const SELECT = `
  SELECT CAST(s.id AS INT) AS id, ${Object.values(SOCIETE).map((c) => `s.${c}`).join(', ')},
         p.libelle AS pays, lv.libelle AS secteur,
         (SELECT STRING_AGG(r.role, ',') WITHIN GROUP (ORDER BY r.role) FROM referentiel.societe_role r WHERE r.id_societe = s.id) AS roles,
         (SELECT COUNT(*) FROM referentiel.apporteur_affaires a WHERE a.id_societe = s.id) AS apporteurs
  FROM referentiel.societe s
  LEFT JOIN referentiel.pays p ON p.id = s.id_pays
  LEFT JOIN referentiel.liste_valeur lv ON lv.code_domaine = N'SECTEUR_ACTIVITE' AND lv.code = s.secteur_activite`;

const versSociete = (r: Record<string, unknown>) => ({
  id: Number(r.id),
  ...depuisLigne(r, SOCIETE),
  idPays: r.id_pays == null ? null : Number(r.id_pays),
  actif: Boolean(r.actif),
  pays: (r.pays as string | null) ?? null,
  secteur: (r.secteur as string | null) ?? null,
  roles: r.roles ? String(r.roles).split(',') : [],
  apporteurs: Number(r.apporteurs),
});

export async function listerSocietes(ex: Executant, f: { role?: string; recherche?: string }) {
  const r = await requete(ex)
    .input('role', sql.NVarChar(32), f.role ?? null)
    .input('motif', sql.NVarChar(200), contient(f.recherche)).query(`${SELECT}
    WHERE (@role IS NULL OR EXISTS (SELECT 1 FROM referentiel.societe_role r WHERE r.id_societe = s.id AND r.role = @role))
      AND (@motif IS NULL OR s.code LIKE @motif ESCAPE N'\\' OR s.raison_sociale LIKE @motif ESCAPE N'\\'
           OR s.sigle LIKE @motif ESCAPE N'\\' OR s.code_banque LIKE @motif ESCAPE N'\\')
    ORDER BY s.actif DESC, s.raison_sociale`);
  return r.recordset.map(versSociete);
}

export async function ficheSociete(ex: Executant, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`${SELECT} WHERE s.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'SOCIETE_INCONNUE', 'Société introuvable.');
  return versSociete(r.recordset[0]!);
}

/** Rôles proposés (liste TYPE_SOCIETE) et nombre de sociétés par rôle, pour le filtre par type. */
export async function optionsSocietes(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT lv.code, lv.libelle, lv.actif,
           (SELECT COUNT(*) FROM referentiel.societe_role r WHERE r.role = lv.code) AS societes
    FROM referentiel.liste_valeur lv WHERE lv.code_domaine = N'TYPE_SOCIETE' ORDER BY lv.ordre, lv.libelle;
    SELECT code, libelle, actif FROM referentiel.liste_valeur WHERE code_domaine = N'SECTEUR_ACTIVITE' ORDER BY ordre, libelle;
    SELECT code, libelle, actif FROM referentiel.liste_valeur WHERE code_domaine = N'FORME_JURIDIQUE' ORDER BY ordre, libelle;
    SELECT CAST(id AS INT) AS id, libelle FROM referentiel.pays ORDER BY libelle;`);
  const [roles, secteurs, formesJuridiques, pays] = r.recordsets as Record<string, unknown>[][];
  const actif = (l: Record<string, unknown>) => ({ ...l, actif: Boolean(l.actif) });
  return { roles: roles!.map(actif), secteurs: secteurs!.map(actif), formesJuridiques: formesJuridiques!.map(actif), pays };
}

async function controler(ex: Executant, s: SaisieSociete, saufId: number | null) {
  const r = await requete(ex).input('code', sql.NVarChar(32), s.code).input('id', sql.BigInt, saufId).query(`
    SELECT TOP (1) raison_sociale FROM referentiel.societe WITH (UPDLOCK, HOLDLOCK) WHERE code = @code AND (@id IS NULL OR id <> @id)`);
  if (r.recordset.length) {
    throw new ErreurMetier(409, 'CODE_SOCIETE_EXISTANT', `Ce code est déjà celui de la société ${r.recordset[0]!.raison_sociale}.`);
  }
  if (!s.roles.length) throw new ErreurMetier(400, 'ROLE_REQUIS', 'Indiquez au moins un type de société.');
  for (const role of s.roles) await verifierListe(ex, 'TYPE_SOCIETE', role, 'Type de société');
  await verifierListe(ex, 'SECTEUR_ACTIVITE', s.secteurActivite as string | null, 'Secteur d’activité');
  await verifierListe(ex, 'FORME_JURIDIQUE', s.formeJuridique as string | null, 'Forme juridique');
  if (s.idPays != null) {
    const p = await requete(ex).input('p', sql.BigInt, s.idPays).query(`SELECT 1 AS ok FROM referentiel.pays WHERE id = @p`);
    if (!p.recordset.length) throw new ErreurMetier(400, 'PAYS_INCONNU', 'Pays inconnu.');
  }
}

/** Ajoute et retire les rôles ; un émetteur a en plus sa ligne `emetteur`, créée ou retirée avec le rôle. */
async function appliquerRoles(tx: sql.Transaction, auteur: Auteur, id: number, s: SaisieSociete, avant: string[]) {
  const ajoutes = s.roles.filter((r) => !avant.includes(r));
  const retires = avant.filter((r) => !s.roles.includes(r));
  for (const role of retires) {
    const usage = USAGES_ROLE[role];
    if (usage) {
      const u = await requete(tx).input('id', sql.BigInt, id).query(`SELECT CASE WHEN ${usage.clause} THEN 1 ELSE 0 END AS utilise`);
      if (u.recordset[0]!.utilise) {
        throw new ErreurMetier(409, 'ROLE_UTILISE', `Le rôle ${role} ne peut pas être retiré : ${usage.libelle}.`);
      }
    }
    if (role === 'EMETTEUR') await requete(tx).input('id', sql.BigInt, id).query(`DELETE FROM referentiel.emetteur WHERE id_societe = @id`);
    await requete(tx).input('id', sql.BigInt, id).input('role', sql.NVarChar(32), role)
      .query(`DELETE FROM referentiel.societe_role WHERE id_societe = @id AND role = @role`);
  }
  for (const role of ajoutes) {
    await inserer(tx, 'referentiel.societe_role', { id_societe: id, role }, auteur);
    if (role === 'EMETTEUR') {
      await inserer(tx, 'referentiel.emetteur', {
        id_societe: id, secteur_activite: (s.secteurActivite as string | null) ?? null, id_pays: (s.idPays as number | null) ?? null,
      }, auteur);
    }
  }
  return { ajoutes, retires };
}

const sansRoles = ({ roles: _roles, ...s }: SaisieSociete) => s;

export async function creerSociete(tx: sql.Transaction, auteur: Auteur, s: SaisieSociete) {
  await controler(tx, s, null);
  const valeurs = versColonnes({ ...sansRoles(s), actif: true }, SOCIETE);
  const id = await inserer(tx, TABLE, valeurs, auteur);
  await appliquerRoles(tx, auteur, id, s, []);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'SOCIETE_CREEE', entite: TABLE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { code: s.code, raisonSociale: s.raisonSociale, roles: s.roles },
  });
  await historiser(tx, idEv, TABLE, id, {}, { ...valeurs, roles: s.roles.join(', ') });
  return ficheSociete(tx, id);
}

export async function modifierSociete(tx: sql.Transaction, auteur: Auteur, id: number, s: SaisieSociete & { actif: boolean }) {
  const actuelle = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT r.role FROM referentiel.societe s WITH (UPDLOCK, HOLDLOCK)
    LEFT JOIN referentiel.societe_role r ON r.id_societe = s.id WHERE s.id = @id`);
  if (!actuelle.recordset.length) throw new ErreurMetier(404, 'SOCIETE_INCONNUE', 'Société introuvable.');
  const rolesAvant = actuelle.recordset.map((l) => l.role as string | null).filter((r): r is string => Boolean(r)).sort();
  await controler(tx, s, id);

  const valeurs = versColonnes(sansRoles(s), SOCIETE);
  const maj = (await mettreAJour(tx, TABLE, 'id', id, valeurs, auteur))!;
  const roles = await appliquerRoles(tx, auteur, id, s, rolesAvant);
  const rolesApres = [...s.roles].sort();
  const lignes = [{ table: TABLE, id, avant: maj.avant, apres: valeurs, changees: maj.changees }];
  if (roles.ajoutes.length || roles.retires.length) {
    lignes.push({ table: TABLE, id, avant: { roles: rolesAvant.join(', ') }, apres: { roles: rolesApres.join(', ') }, changees: ['roles'] });
  }
  const action = !maj.changees.includes('actif') ? 'SOCIETE_MODIFIEE' : s.actif ? 'SOCIETE_ACTIVEE' : 'SOCIETE_DESACTIVEE';
  await tracerModification(tx, auteur, action, TABLE, id, lignes, { code: s.code, ...roles });
  return ficheSociete(tx, id);
}

export const historiqueSociete = (ex: Executant, id: number, page: number) =>
  historique(ex, page, (r) => r.input('id', sql.BigInt, id), `
    SELECT N'referentiel.societe', @id
    UNION ALL SELECT N'referentiel.emetteur', e.id FROM referentiel.emetteur e WHERE e.id_societe = @id`);
