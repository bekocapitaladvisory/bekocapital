import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { auditer, historiser } from '../securite/depot.js';
import { depuisLigne, inserer, mettreAJour, tracerModification, versColonnes, type Correspondance } from './ecriture.js';

/** Apporteurs d'affaires (EXD-022, EXD-004) : rattachés à une société et à un groupe de clients, choisis sur le compte titre. */
const TABLE = 'referentiel.apporteur_affaires';
const APPORTEUR: Correspondance = {
  nom: 'nom', prenom: 'prenom', idSociete: 'id_societe', idGroupeClient: 'id_groupe_client',
  adresse: 'adresse', telephones: 'telephones', email: 'email', actif: 'actif',
};

export type SaisieApporteur = {
  nom: string;
  prenom: string | null;
  idSociete: number | null;
  idGroupeClient: number | null;
  adresse: string | null;
  telephones: string | null;
  email: string | null;
  actif?: boolean;
};

const SELECT = `
  SELECT CAST(a.id AS INT) AS id, ${Object.values(APPORTEUR).map((c) => `a.${c}`).join(', ')},
         COALESCE(s.sigle, s.raison_sociale) AS societe, g.libelle AS groupe,
         (SELECT COUNT(*) FROM tenue.compte_titre c WHERE c.id_apporteur_affaires = a.id) AS comptes
  FROM referentiel.apporteur_affaires a
  LEFT JOIN referentiel.societe s ON s.id = a.id_societe
  LEFT JOIN referentiel.groupe_client g ON g.id = a.id_groupe_client`;

const versApporteur = (r: Record<string, unknown>) => ({
  id: Number(r.id),
  ...depuisLigne(r, APPORTEUR),
  idSociete: r.id_societe == null ? null : Number(r.id_societe),
  idGroupeClient: r.id_groupe_client == null ? null : Number(r.id_groupe_client),
  actif: Boolean(r.actif),
  societe: (r.societe as string | null) ?? null,
  groupe: (r.groupe as string | null) ?? null,
  comptes: Number(r.comptes),
});

export async function listerApporteurs(ex: Executant) {
  const r = await requete(ex).query(`${SELECT} ORDER BY a.actif DESC, a.nom, a.prenom`);
  return r.recordset.map(versApporteur);
}

export async function ficheApporteur(ex: Executant, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`${SELECT} WHERE a.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'APPORTEUR_INCONNU', 'Apporteur d’affaires introuvable.');
  return versApporteur(r.recordset[0]!);
}

export async function optionsApporteurs(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, code, COALESCE(sigle, raison_sociale) AS libelle, actif FROM referentiel.societe ORDER BY libelle;
    SELECT CAST(id AS INT) AS id, code, libelle FROM referentiel.groupe_client ORDER BY libelle;`);
  const [societes, groupes] = r.recordsets as Record<string, unknown>[][];
  return { societes: societes!.map((s) => ({ ...s, actif: Boolean(s.actif) })), groupes };
}

async function controler(ex: Executant, a: SaisieApporteur) {
  const r = await requete(ex).input('s', sql.BigInt, a.idSociete).input('g', sql.BigInt, a.idGroupeClient).query(`
    SELECT CASE WHEN @s IS NULL OR EXISTS (SELECT 1 FROM referentiel.societe WHERE id = @s) THEN 1 ELSE 0 END AS s,
           CASE WHEN @g IS NULL OR EXISTS (SELECT 1 FROM referentiel.groupe_client WHERE id = @g) THEN 1 ELSE 0 END AS g`);
  const ok = r.recordset[0]!;
  if (!ok.s) throw new ErreurMetier(400, 'SOCIETE_INCONNUE', 'Société introuvable.');
  if (!ok.g) throw new ErreurMetier(400, 'GROUPE_INCONNU', 'Groupe de clients introuvable.');
}

export async function creerApporteur(tx: sql.Transaction, auteur: Auteur, a: SaisieApporteur) {
  await controler(tx, a);
  const valeurs = versColonnes({ ...a, actif: true }, APPORTEUR);
  const id = await inserer(tx, TABLE, valeurs, auteur);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'APPORTEUR_CREE', entite: TABLE, idEntite: id, idConnexion: auteur.idConnexion,
    detail: { nom: a.nom, prenom: a.prenom },
  });
  await historiser(tx, idEv, TABLE, id, {}, valeurs);
  return ficheApporteur(tx, id);
}

/** Un apporteur n'est jamais supprimé : il reste sur les comptes qu'il a apportés ; désactivé, il n'est plus proposé. */
export async function modifierApporteur(tx: sql.Transaction, auteur: Auteur, id: number, a: SaisieApporteur & { actif: boolean }) {
  await controler(tx, a);
  const valeurs = versColonnes(a, APPORTEUR);
  const maj = await mettreAJour(tx, TABLE, 'id', id, valeurs, auteur);
  if (!maj) throw new ErreurMetier(404, 'APPORTEUR_INCONNU', 'Apporteur d’affaires introuvable.');
  const action = !maj.changees.includes('actif') ? 'APPORTEUR_MODIFIE' : a.actif ? 'APPORTEUR_ACTIVE' : 'APPORTEUR_DESACTIVE';
  await tracerModification(tx, auteur, action, TABLE, id, [{ table: TABLE, id, avant: maj.avant, apres: valeurs, changees: maj.changees }]);
  return ficheApporteur(tx, id);
}
