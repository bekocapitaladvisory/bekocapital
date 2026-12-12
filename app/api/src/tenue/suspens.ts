import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { contient } from '../noyau/recherche.js';
import { auditer } from '../securite/depot.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { creerContrePassationReprise } from './regularisation.js';

const compteSuspens = `COALESCE(rs.id_compte_titre,
  (SELECT ce.id_compte_titre FROM tenue.compte_especes ce WHERE ce.id = rs.id_compte_especes))`;

export interface FiltreSuspens {
  page: number;
  statut?: 'OUVERT' | 'CLOS';
  origine?: 'REPRISE_ATLANTIS' | 'RELEVE_EXTERNE';
  recherche?: string;
}

export async function listerSuspens(ex: Executant, l: Lecteur, f: FiltreSuspens) {
  const r = await avecLecteur(requete(ex), l)
    .input('statut', sql.NVarChar(16), f.statut ?? null)
    .input('origine', sql.NVarChar(32), f.origine ?? null)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(rs.id AS INT) AS id, rs.origine, rs.statut,
             rs.ecart_montant AS ecartMontant, rs.ecart_quantite AS ecartQuantite,
             CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS numeroCompte,
             ti.code AS codeTitre, ti.libelle AS libelleTitre,
             CAST(o.id AS INT) AS idOperationReprise, o.numero AS operationReprise,
             ${jour('rs.cree_le', 'creeLe')}
      FROM tenue.rapprochement_suspens rs
      JOIN tenue.compte_titre ct ON ct.id = ${compteSuspens}
      LEFT JOIN referentiel.titre ti ON ti.id = rs.id_titre
      LEFT JOIN tenue.operation o ON o.id = rs.id_operation_regularisation
      WHERE ${compteVisible('ct')}
        AND (@statut IS NULL OR rs.statut = @statut)
        AND (@origine IS NULL OR rs.origine = @origine)
        AND (@motif IS NULL OR ct.numero LIKE @motif ESCAPE N'\\' OR ti.code LIKE @motif ESCAPE N'\\'
             OR o.numero LIKE @motif ESCAPE N'\\')
      ORDER BY rs.statut DESC, ct.numero, ti.code
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset);
}

export type SuspensDetail = Record<string, unknown> & {
  id: number;
  statut: string;
  origine: string;
  numeroCompte: string;
  idOperationReprise: number | null;
  contrePassation: Record<string, unknown> | null;
};

async function chargerSuspens(ex: Executant, l: Lecteur, id: number): Promise<SuspensDetail> {
  const r = await avecLecteur(requete(ex), l).input('id', sql.BigInt, id).query(`
    SELECT CAST(rs.id AS INT) AS id, rs.origine, rs.statut,
           rs.ecart_montant AS ecartMontant, rs.ecart_quantite AS ecartQuantite,
           rs.reference_source AS referenceSource, rs.commentaire,
           ${jour('rs.cree_le', 'creeLe')}, ${jour('rs.resolu_le', 'resoluLe')},
           ur.login AS resoluPar,
           CAST(ct.id AS INT) AS idCompteTitre, ct.numero AS numeroCompte,
           CAST(c.id AS INT) AS idClient, c.numero_client AS numeroClient, t.nom_ou_raison_sociale AS client,
           ti.code AS codeTitre, ti.libelle AS libelleTitre,
           CAST(o.id AS INT) AS idOperationReprise, o.numero AS operationReprise, o.statut AS statutReprise,
           (SELECT CAST(op.id AS INT) AS id, op.numero, op.statut, op.libelle, op.cree_par AS creePar
            FROM tenue.operation op
            WHERE op.id_operation_contrepassee = o.id AND op.statut = N'EN_ATTENTE'
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) AS contrePassationJson
    FROM tenue.rapprochement_suspens rs
    JOIN tenue.compte_titre ct ON ct.id = ${compteSuspens}
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
    LEFT JOIN referentiel.titre ti ON ti.id = rs.id_titre
    LEFT JOIN tenue.operation o ON o.id = rs.id_operation_regularisation
    LEFT JOIN securite.utilisateur ur ON ur.id = rs.resolu_par
    WHERE rs.id = @id AND ${compteVisible('ct')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'SUSPENS_INCONNU', 'Suspens introuvable.');
  const ligne = r.recordset[0] as Record<string, unknown>;
  const contrePassationJson = ligne.contrePassationJson as string | null;
  const contrePassation = contrePassationJson ? (JSON.parse(contrePassationJson) as Record<string, unknown>) : null;
  delete ligne.contrePassationJson;
  return { ...ligne, contrePassation } as SuspensDetail;
}

export async function ficheSuspens(ex: Executant, l: Lecteur, id: number) {
  return chargerSuspens(ex, l, id);
}

export async function cloturerSuspens(ex: Executant, auteur: Auteur, l: Lecteur, id: number, commentaire: string) {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  const texte = commentaire.trim();
  if (texte.length < 10) throw new ErreurMetier(400, 'COMMENTAIRE_TROP_COURT', 'Le commentaire doit comporter au moins 10 caractères.');

  const avant = await chargerSuspens(ex, l, id);
  if (avant.statut !== 'OUVERT') {
    throw new ErreurMetier(409, 'SUSPENS_DEJA_CLOS', 'Ce suspens est déjà clos.');
  }

  await requete(ex)
    .input('id', sql.BigInt, id)
    .input('u', sql.BigInt, auteur.id)
    .input('note', sql.NVarChar(sql.MAX), texte)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE tenue.rapprochement_suspens
      SET statut = N'CLOS', resolu_par = @u, resolu_le = SYSUTCDATETIME(),
          commentaire = ISNULL(commentaire + N' ', N'') + @note,
          modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      WHERE id = @id AND statut = N'OUVERT'`);

  await auditer(ex, {
    idUtilisateur: auteur.id,
    action: 'SUSPENS_CLOTURE',
    entite: 'tenue.rapprochement_suspens',
    idEntite: id,
    idConnexion: auteur.idConnexion,
    detail: { numeroCompte: avant.numeroCompte, confirmationAtlantis: true },
  });

  return ficheSuspens(ex, l, id);
}

export async function contrePasserSuspens(ex: Executant, auteur: Auteur, l: Lecteur, id: number, motif: string) {
  const fiche = await chargerSuspens(ex, l, id);
  if (fiche.statut !== 'OUVERT') throw new ErreurMetier(409, 'SUSPENS_DEJA_CLOS', 'Ce suspens est déjà clos.');
  if (fiche.origine !== 'REPRISE_ATLANTIS' || fiche.idOperationReprise == null) {
    throw new ErreurMetier(409, 'SUSPENS_NON_ELIGIBLE', 'Seuls les suspens de reprise Atlantis peuvent être contre-passés.');
  }
  if (fiche.contrePassation) {
    throw new ErreurMetier(409, 'CONTREPASSATION_EN_COURS', 'Une contre-passation est déjà en attente de validation.');
  }
  const op = await creerContrePassationReprise(ex, auteur, Number(fiche.idOperationReprise), motif);
  return { suspens: await ficheSuspens(ex, l, id), operation: op };
}

export async function compteurSuspensOuverts(ex: Executant, l: Lecteur) {
  const r = await avecLecteur(requete(ex), l).query(`
    SELECT COUNT(*) AS n
    FROM tenue.rapprochement_suspens rs
    JOIN tenue.compte_titre ct ON ct.id = ${compteSuspens}
    WHERE rs.statut = N'OUVERT' AND ${compteVisible('ct')}`);
  return { ouverts: Number(r.recordset[0]!.n) };
}