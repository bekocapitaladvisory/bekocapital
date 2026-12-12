import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { auditer, historiser } from '../securite/depot.js';
import { depuisLigne, inserer, mettreAJour, tracerModification, verifierListe, versColonnes, type Correspondance } from './ecriture.js';

/**
 * Paramètres de la société de bourse (EXF-290) : identification (EXD-018), comptes bancaires, personnel (EXF-301)
 * et groupes de clients (EXF-137). Rien ne se supprime : comptes, personnes et groupes se désactivent.
 */
const ETABLISSEMENT = 'referentiel.etablissement';
const COMPTE_BANCAIRE = 'referentiel.compte_bancaire_etablissement';
const PERSONNEL = 'referentiel.personnel';
const GROUPE = 'referentiel.groupe_client';

const IDENTIFICATION: Correspondance = {
  raisonSociale: 'raison_sociale', formeJuridique: 'forme_juridique', numeroAgrement: 'numero_agrement', dateAgrement: 'date_agrement',
  codeDepositaire: 'code_depositaire', codeSociete: 'code_societe', rccm: 'rccm', capitalSocial: 'capital_social', adresse: 'adresse',
  adressePostale: 'adresse_postale', ville: 'ville', telephones: 'telephones', email: 'email', siteWeb: 'site_web', idMarche: 'id_marche',
};

export type SaisieIdentification = {
  raisonSociale: string; formeJuridique: string | null; numeroAgrement: string; dateAgrement: string; codeDepositaire: string;
  codeSociete: string | null; rccm: string | null; capitalSocial: number | null; adresse: string; adressePostale: string; ville: string | null;
  telephones: string | null; email: string | null; siteWeb: string | null; idMarche: number;
};

export async function lireIdentification(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT TOP (1) CAST(e.id AS INT) AS id, ${Object.values(IDENTIFICATION).map((c) => `e.${c}`).join(', ')}, e.code_devise_systeme,
           d.libelle AS devise
    FROM referentiel.etablissement e JOIN referentiel.devise d ON d.code_iso = e.code_devise_systeme ORDER BY e.id`);
  const e = r.recordset[0];
  if (!e) throw new ErreurMetier(404, 'ETABLISSEMENT_INCONNU', 'La société de bourse n’est pas déclarée.');
  return {
    id: e.id as number,
    ...depuisLigne(e, IDENTIFICATION),
    capitalSocial: e.capital_social == null ? null : Number(e.capital_social),
    idMarche: e.id_marche == null ? null : Number(e.id_marche),
    deviseSysteme: e.code_devise_systeme as string,
    libelleDevise: e.devise as string,
  };
}

export async function modifierIdentification(tx: sql.Transaction, auteur: Auteur, s: SaisieIdentification) {
  const { id } = await lireIdentification(tx);
  await verifierListe(tx, 'FORME_JURIDIQUE', s.formeJuridique, 'Forme juridique');
  const m = await requete(tx).input('m', sql.BigInt, s.idMarche).query(`SELECT actif FROM referentiel.marche WHERE id = @m`);
  if (!m.recordset.length) throw new ErreurMetier(400, 'MARCHE_INCONNU', 'Marché inconnu.');
  const valeurs = versColonnes(s, IDENTIFICATION);
  const maj = (await mettreAJour(tx, ETABLISSEMENT, 'id', id, valeurs, auteur))!;
  await tracerModification(tx, auteur, 'ETABLISSEMENT_MODIFIE', ETABLISSEMENT, id,
    [{ table: ETABLISSEMENT, id, avant: maj.avant, apres: valeurs, changees: maj.changees }]);
}

export async function optionsSdb(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, code, libelle, actif FROM referentiel.marche ORDER BY libelle;
    SELECT code, libelle FROM referentiel.liste_valeur WHERE code_domaine = N'FORME_JURIDIQUE' AND actif = 1 ORDER BY COALESCE(ordre, 999), libelle;
    SELECT CAST(s.id AS INT) AS id, s.code, s.raison_sociale FROM referentiel.societe s
    WHERE EXISTS (SELECT 1 FROM referentiel.societe_role r WHERE r.id_societe = s.id AND r.role = N'BANQUE') ORDER BY s.raison_sociale;
    SELECT code_iso, libelle FROM referentiel.devise WHERE actif = 1 ORDER BY CASE WHEN devise_systeme = 1 THEN 0 ELSE 1 END, code_iso;
    SELECT CAST(id AS INT) AS id, numero, libelle FROM compta.compte_general WHERE actif = 1 AND numero LIKE N'5%' ORDER BY numero;
    SELECT CAST(id AS INT) AS id, login, CONCAT(prenom, N' ', nom) AS nom FROM securite.utilisateur ORDER BY nom, prenom;
    SELECT code, libelle FROM referentiel.liste_valeur WHERE code_domaine = N'MODE_GESTION' AND actif = 1 ORDER BY COALESCE(ordre, 999), libelle;`);
  const [marches, formes, banques, devises, comptes, utilisateurs, modes] = r.recordsets as unknown as Record<string, unknown>[][];
  return {
    marches: marches!.map((m) => ({ id: m.id as number, code: m.code as string, libelle: m.libelle as string, actif: Boolean(m.actif) })),
    formesJuridiques: formes!.map((f) => ({ code: f.code as string, libelle: f.libelle as string })),
    banques: banques!.map((b) => ({ id: b.id as number, code: b.code as string, libelle: b.raison_sociale as string })),
    devises: devises!.map((d) => ({ code: d.code_iso as string, libelle: d.libelle as string })),
    comptesGeneraux: comptes!.map((c) => ({ id: c.id as number, numero: c.numero as string, libelle: c.libelle as string })),
    utilisateurs: utilisateurs!.map((u) => ({ id: u.id as number, login: u.login as string, nom: (u.nom as string).trim() })),
    modesGestion: modes!.map((m) => ({ code: m.code as string, libelle: m.libelle as string })),
  };
}

// Comptes bancaires de la société
const COMPTE: Correspondance = {
  idSociete: 'id_societe', numeroCompte: 'numero_compte', iban: 'iban', codeDevise: 'code_devise', idCompteGeneral: 'id_compte_general',
};
export type SaisieCompteBancaire = { idSociete: number; numeroCompte: string; iban: string | null; codeDevise: string; idCompteGeneral: number | null };

export async function listerComptesBancaires(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(c.id AS INT) AS id, CAST(c.id_societe AS INT) AS id_societe, s.code AS banque, s.raison_sociale, c.numero_compte, c.iban,
           c.code_devise, CAST(c.id_compte_general AS INT) AS id_compte_general, g.numero AS compte_general, g.libelle AS libelle_compte, c.actif
    FROM referentiel.compte_bancaire_etablissement c
    JOIN referentiel.societe s ON s.id = c.id_societe
    LEFT JOIN compta.compte_general g ON g.id = c.id_compte_general
    ORDER BY c.actif DESC, s.raison_sociale, c.numero_compte`);
  return r.recordset.map((c) => ({
    id: c.id as number, idSociete: c.id_societe as number, banque: c.banque as string, raisonSociale: c.raison_sociale as string,
    numeroCompte: c.numero_compte as string, iban: c.iban as string | null, codeDevise: c.code_devise as string,
    idCompteGeneral: c.id_compte_general as number | null, compteGeneral: c.compte_general as string | null,
    libelleCompte: c.libelle_compte as string | null, actif: Boolean(c.actif),
  }));
}

async function controlerCompte(ex: Executant, s: SaisieCompteBancaire, id: number | null) {
  const r = await requete(ex).input('s', sql.BigInt, s.idSociete).input('d', sql.NVarChar(3), s.codeDevise)
    .input('g', sql.BigInt, s.idCompteGeneral).input('n', sql.NVarChar(64), s.numeroCompte).input('id', sql.BigInt, id).query(`
      SELECT (SELECT COUNT(*) FROM referentiel.societe_role WHERE id_societe = @s AND role = N'BANQUE') AS banque,
             (SELECT COUNT(*) FROM referentiel.devise WHERE code_iso = @d AND actif = 1) AS devise,
             CASE WHEN @g IS NULL THEN 1 ELSE (SELECT COUNT(*) FROM compta.compte_general WHERE id = @g) END AS general,
             (SELECT COUNT(*) FROM referentiel.compte_bancaire_etablissement WITH (UPDLOCK, HOLDLOCK)
              WHERE id_societe = @s AND numero_compte = @n AND (@id IS NULL OR id <> @id)) AS doublon`);
  const v = r.recordset[0]!;
  if (!v.banque) throw new ErreurMetier(400, 'BANQUE_INCONNUE', 'Choisissez une société de type Banque.');
  if (!v.devise) throw new ErreurMetier(400, 'DEVISE_INCONNUE', 'Devise inconnue ou inactive.');
  if (!v.general) throw new ErreurMetier(400, 'COMPTE_GENERAL_INCONNU', 'Compte général inconnu.');
  if (v.doublon) throw new ErreurMetier(409, 'COMPTE_EXISTANT', `Le compte ${s.numeroCompte} est déjà déclaré pour cette banque.`);
}

export async function creerCompteBancaire(tx: sql.Transaction, auteur: Auteur, s: SaisieCompteBancaire) {
  await controlerCompte(tx, s, null);
  const valeurs = versColonnes(s, COMPTE);
  const id = await inserer(tx, COMPTE_BANCAIRE, valeurs, auteur);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'COMPTE_BANCAIRE_CREE', entite: COMPTE_BANCAIRE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { numero: s.numeroCompte },
  });
  await historiser(tx, idEv, COMPTE_BANCAIRE, id, {}, valeurs);
  return id;
}

export async function modifierCompteBancaire(tx: sql.Transaction, auteur: Auteur, id: number, s: SaisieCompteBancaire & { actif: boolean }) {
  await controlerCompte(tx, s, id);
  const valeurs = versColonnes(s, { ...COMPTE, actif: 'actif' });
  const maj = await mettreAJour(tx, COMPTE_BANCAIRE, 'id', id, valeurs, auteur);
  if (!maj) throw new ErreurMetier(404, 'COMPTE_BANCAIRE_INCONNU', 'Compte bancaire introuvable.');
  const action = !maj.changees.includes('actif') ? 'COMPTE_BANCAIRE_MODIFIE' : s.actif ? 'COMPTE_BANCAIRE_ACTIVE' : 'COMPTE_BANCAIRE_DESACTIVE';
  await tracerModification(tx, auteur, action, COMPTE_BANCAIRE, id, [{ table: COMPTE_BANCAIRE, id, avant: maj.avant, apres: valeurs, changees: maj.changees }],
    { numero: s.numeroCompte });
}

// Personnel
const PERSONNE: Correspondance = { nom: 'nom', prenom: 'prenom', fonction: 'fonction', idUtilisateur: 'id_utilisateur' };
export type SaisiePersonnel = { nom: string; prenom: string | null; fonction: string | null; idUtilisateur: number | null };

export async function listerPersonnel(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(p.id AS INT) AS id, p.nom, p.prenom, p.fonction, CAST(p.id_utilisateur AS INT) AS id_utilisateur, u.login, p.actif
    FROM referentiel.personnel p LEFT JOIN securite.utilisateur u ON u.id = p.id_utilisateur
    ORDER BY p.actif DESC, p.nom, p.prenom`);
  return r.recordset.map((p) => ({
    id: p.id as number, nom: p.nom as string, prenom: p.prenom as string | null, fonction: p.fonction as string | null,
    idUtilisateur: p.id_utilisateur as number | null, login: p.login as string | null, actif: Boolean(p.actif),
  }));
}

async function controlerPersonnel(ex: Executant, s: SaisiePersonnel, id: number | null) {
  if (s.idUtilisateur == null) return;
  const r = await requete(ex).input('u', sql.BigInt, s.idUtilisateur).input('id', sql.BigInt, id).query(`
    SELECT (SELECT COUNT(*) FROM securite.utilisateur WHERE id = @u) AS utilisateur,
           (SELECT TOP (1) CONCAT(prenom, N' ', nom) FROM referentiel.personnel WHERE id_utilisateur = @u AND (@id IS NULL OR id <> @id)) AS deja`);
  if (!r.recordset[0]!.utilisateur) throw new ErreurMetier(400, 'UTILISATEUR_INCONNU', 'Utilisateur interne inconnu.');
  if (r.recordset[0]!.deja) throw new ErreurMetier(409, 'UTILISATEUR_DEJA_LIE', `Cet utilisateur est déjà lié à ${r.recordset[0]!.deja}.`);
}

export async function creerPersonnel(tx: sql.Transaction, auteur: Auteur, s: SaisiePersonnel) {
  await controlerPersonnel(tx, s, null);
  const valeurs = versColonnes(s, PERSONNE);
  const id = await inserer(tx, PERSONNEL, valeurs, auteur);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'PERSONNEL_CREE', entite: PERSONNEL, idEntite: id, idConnexion: auteur.idConnexion, detail: { nom: s.nom },
  });
  await historiser(tx, idEv, PERSONNEL, id, {}, valeurs);
  return id;
}

export async function modifierPersonnel(tx: sql.Transaction, auteur: Auteur, id: number, s: SaisiePersonnel & { actif: boolean }) {
  await controlerPersonnel(tx, s, id);
  const valeurs = versColonnes(s, { ...PERSONNE, actif: 'actif' });
  const maj = await mettreAJour(tx, PERSONNEL, 'id', id, valeurs, auteur);
  if (!maj) throw new ErreurMetier(404, 'PERSONNEL_INCONNU', 'Personne introuvable.');
  const action = !maj.changees.includes('actif') ? 'PERSONNEL_MODIFIE' : s.actif ? 'PERSONNEL_ACTIVE' : 'PERSONNEL_DESACTIVE';
  await tracerModification(tx, auteur, action, PERSONNEL, id, [{ table: PERSONNEL, id, avant: maj.avant, apres: valeurs, changees: maj.changees }],
    { nom: s.nom });
}

// Groupes de clients (EXF-137)
const GROUPE_CHAMPS: Correspondance = { libelle: 'libelle', modeGestion: 'mode_gestion', typePersonne: 'type_personne' };
export type SaisieGroupe = { libelle: string; modeGestion: string | null; typePersonne: 'PP' | 'PM' | null };

export async function listerGroupes(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(g.id AS INT) AS id, g.code, g.libelle, g.mode_gestion, g.type_personne, g.actif,
           (SELECT COUNT(*) FROM referentiel.client c WHERE c.id_groupe_client = g.id) AS clients,
           (SELECT COUNT(*) FROM tenue.compte_titre ct WHERE ct.id_groupe_client = g.id) AS comptes,
           (SELECT COUNT(*) FROM referentiel.apporteur_affaires a WHERE a.id_groupe_client = g.id) AS apporteurs
    FROM referentiel.groupe_client g ORDER BY g.actif DESC, g.libelle`);
  return r.recordset.map((g) => ({
    id: g.id as number, code: g.code as string, libelle: g.libelle as string, modeGestion: g.mode_gestion as string | null,
    typePersonne: g.type_personne as 'PP' | 'PM' | null, actif: Boolean(g.actif),
    clients: Number(g.clients), comptes: Number(g.comptes), apporteurs: Number(g.apporteurs),
  }));
}

export async function creerGroupe(tx: sql.Transaction, auteur: Auteur, code: string, s: SaisieGroupe) {
  const r = await requete(tx).input('c', sql.NVarChar(32), code).query(`SELECT 1 AS ok FROM referentiel.groupe_client WITH (UPDLOCK, HOLDLOCK) WHERE code = @c`);
  if (r.recordset.length) throw new ErreurMetier(409, 'CODE_GROUPE_EXISTANT', `Le groupe ${code} existe déjà.`);
  await verifierListe(tx, 'MODE_GESTION', s.modeGestion, 'Mode de gestion');
  const valeurs = { code, ...versColonnes(s, GROUPE_CHAMPS) };
  const id = await inserer(tx, GROUPE, valeurs, auteur);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'GROUPE_CLIENT_CREE', entite: GROUPE, idEntite: id, idConnexion: auteur.idConnexion, detail: { code },
  });
  await historiser(tx, idEv, GROUPE, id, {}, valeurs);
  return id;
}

export async function modifierGroupe(tx: sql.Transaction, auteur: Auteur, id: number, s: SaisieGroupe & { actif: boolean }) {
  await verifierListe(tx, 'MODE_GESTION', s.modeGestion, 'Mode de gestion');
  const valeurs = versColonnes(s, { ...GROUPE_CHAMPS, actif: 'actif' });
  const maj = await mettreAJour(tx, GROUPE, 'id', id, valeurs, auteur);
  if (!maj) throw new ErreurMetier(404, 'GROUPE_INCONNU', 'Groupe introuvable.');
  const action = !maj.changees.includes('actif') ? 'GROUPE_CLIENT_MODIFIE' : s.actif ? 'GROUPE_CLIENT_ACTIVE' : 'GROUPE_CLIENT_DESACTIVE';
  await tracerModification(tx, auteur, action, GROUPE, id, [{ table: GROUPE, id, avant: maj.avant, apres: valeurs, changees: maj.changees }]);
}
