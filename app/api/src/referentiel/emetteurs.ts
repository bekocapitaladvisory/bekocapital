import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { contient } from '../noyau/recherche.js';
import { historique } from '../portefeuille/lecture.js';
import { auditer, historiser } from '../securite/depot.js';
import { depuisLigne, inserer, mettreAJour, tracerModification, verifierListe, versColonnes, type Correspondance } from './ecriture.js';

/** Onglet Émetteurs (EXD-021) : la société porte l'identité, `emetteur` son rôle d'émetteur. */
const SOCIETE: Correspondance = {
  code: 'code', raisonSociale: 'raison_sociale', sigle: 'sigle', formeJuridique: 'forme_juridique',
  secteurActivite: 'secteur_activite', representant: 'representant', fonctionRepresentant: 'fonction_representant',
  adresse: 'adresse', telephones: 'telephones', email: 'email', siteWeb: 'site_web', idPays: 'id_pays', actif: 'actif',
};
const EMETTEUR: Correspondance = { secteurActivite: 'secteur_activite', idPays: 'id_pays' };

export type SaisieEmetteur = Record<string, string | number | boolean | null> & { code: string; raisonSociale: string };

const SELECT = `
  SELECT CAST(e.id AS INT) AS id, CAST(s.id AS INT) AS idSociete, ${Object.values(SOCIETE).map((c) => `s.${c}`).join(', ')},
         p.libelle AS pays, lv.libelle AS secteur,
         (SELECT COUNT(*) FROM referentiel.titre t WHERE t.id_emetteur = e.id) AS titres,
         (SELECT COUNT(*) FROM referentiel.titre t WHERE t.id_emetteur = e.id AND t.statut = N'ACTIF') AS titresActifs
  FROM referentiel.emetteur e
  JOIN referentiel.societe s ON s.id = e.id_societe
  LEFT JOIN referentiel.pays p ON p.id = s.id_pays
  LEFT JOIN referentiel.liste_valeur lv ON lv.code_domaine = N'SECTEUR_ACTIVITE' AND lv.code = s.secteur_activite`;

const versEmetteur = (r: Record<string, unknown>) => ({
  id: Number(r.id),
  idSociete: Number(r.idSociete),
  ...depuisLigne(r, SOCIETE),
  actif: Boolean(r.actif),
  pays: (r.pays as string | null) ?? null,
  secteur: (r.secteur as string | null) ?? null,
  titres: Number(r.titres),
  titresActifs: Number(r.titresActifs),
});

export async function listerEmetteurs(ex: Executant, recherche?: string) {
  const r = await requete(ex).input('motif', sql.NVarChar(200), contient(recherche)).query(`${SELECT}
    WHERE @motif IS NULL OR s.code LIKE @motif ESCAPE N'\\' OR s.raison_sociale LIKE @motif ESCAPE N'\\' OR s.sigle LIKE @motif ESCAPE N'\\'
    ORDER BY s.actif DESC, s.raison_sociale`);
  return r.recordset.map(versEmetteur);
}

export async function ficheEmetteur(ex: Executant, id: number) {
  const r = await requete(ex).input('id', sql.BigInt, id).query(`${SELECT} WHERE e.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'EMETTEUR_INCONNU', 'Émetteur introuvable.');
  return versEmetteur(r.recordset[0]!);
}

async function controler(ex: Executant, s: SaisieEmetteur, saufSociete: number | null) {
  const r = await requete(ex).input('code', sql.NVarChar(32), s.code).input('id', sql.BigInt, saufSociete).query(`
    SELECT TOP (1) raison_sociale FROM referentiel.societe WITH (UPDLOCK, HOLDLOCK) WHERE code = @code AND (@id IS NULL OR id <> @id)`);
  if (r.recordset.length) {
    throw new ErreurMetier(409, 'CODE_SOCIETE_EXISTANT', `Ce code est déjà celui de la société ${r.recordset[0]!.raison_sociale}.`);
  }
  await verifierListe(ex, 'SECTEUR_ACTIVITE', s.secteurActivite as string | null, 'Secteur d’activité');
  await verifierListe(ex, 'FORME_JURIDIQUE', s.formeJuridique as string | null, 'Forme juridique');
  if (s.idPays != null) {
    const p = await requete(ex).input('p', sql.BigInt, s.idPays).query(`SELECT 1 AS ok FROM referentiel.pays WHERE id = @p`);
    if (!p.recordset.length) throw new ErreurMetier(400, 'PAYS_INCONNU', 'Pays inconnu.');
  }
}

export async function creerEmetteur(tx: sql.Transaction, auteur: Auteur, s: SaisieEmetteur) {
  await controler(tx, s, null);
  const societe = versColonnes({ ...s, actif: true }, SOCIETE);
  const idSociete = await inserer(tx, 'referentiel.societe', societe, auteur);
  await inserer(tx, 'referentiel.societe_role', { id_societe: idSociete, role: 'EMETTEUR' }, auteur);
  const id = await inserer(tx, 'referentiel.emetteur', { id_societe: idSociete, ...versColonnes(s, EMETTEUR) }, auteur);
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'EMETTEUR_CREE', entite: 'referentiel.emetteur', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { code: s.code, raisonSociale: s.raisonSociale },
  });
  await historiser(tx, idEv, 'referentiel.societe', idSociete, {}, societe);
  return ficheEmetteur(tx, id);
}

export async function modifierEmetteur(tx: sql.Transaction, auteur: Auteur, id: number, s: SaisieEmetteur & { actif: boolean }) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`SELECT id_societe FROM referentiel.emetteur WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'EMETTEUR_INCONNU', 'Émetteur introuvable.');
  const idSociete = Number(r.recordset[0]!.id_societe);
  await controler(tx, s, idSociete);
  const societe = versColonnes(s, SOCIETE);
  const emetteur = versColonnes(s, EMETTEUR);
  const a = (await mettreAJour(tx, 'referentiel.societe', 'id', idSociete, societe, auteur))!;
  const b = (await mettreAJour(tx, 'referentiel.emetteur', 'id', id, emetteur, auteur))!;
  await tracerModification(tx, auteur, a.avant.actif !== s.actif ? (s.actif ? 'EMETTEUR_ACTIVE' : 'EMETTEUR_DESACTIVE') : 'EMETTEUR_MODIFIE',
    'referentiel.emetteur', id, [
      { table: 'referentiel.societe', id: idSociete, avant: a.avant, apres: societe, changees: a.changees },
      { table: 'referentiel.emetteur', id, avant: b.avant, apres: emetteur, changees: b.changees },
    ], { code: s.code });
  return ficheEmetteur(tx, id);
}

export const historiqueEmetteur = (ex: Executant, id: number, page: number) =>
  historique(ex, page, (r) => r.input('id', sql.BigInt, id), `
    SELECT N'referentiel.emetteur', @id
    UNION ALL SELECT N'referentiel.societe', e.id_societe FROM referentiel.emetteur e WHERE e.id = @id`);
