import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { contient } from '../noyau/recherche.js';
import { jour } from '../portefeuille/lecture.js';
import { avecLecteur, clientVisible, type Lecteur } from '../portefeuille/visibilite.js';
import { auditer } from '../securite/depot.js';

/**
 * Registre des initiés (ALR-112, Q-95) : un client inscrit pour un titre, sur une période, lève une alerte à chaque
 * opération validée sur ce titre (scenarios.ts). Une inscription ne s'efface pas : elle se termine à une date, et le
 * journal d'audit garde le motif.
 */

export async function lister(ex: Executant, l: Lecteur, f: { enCours: boolean; recherche?: string }) {
  const r = await avecLecteur(requete(ex), l).input('motif', sql.NVarChar(200), contient(f.recherche)).input('enCours', sql.Bit, f.enCours).query(`
    DECLARE @jour DATE = (SELECT TOP (1) date_seance FROM tenue.seance ORDER BY CASE WHEN statut = N'OUVERTE' THEN 0 ELSE 1 END, date_seance DESC);
    SELECT CAST(i.id AS INT) AS id, CAST(cl.id AS INT) AS idClient, t.code AS codeClient,
           CASE WHEN ${clientVisible('cl')} THEN t.nom_ou_raison_sociale ELSE N'Tiers non visible' END AS nomClient,
           CAST(ti.id AS INT) AS idTitre, ti.code AS codeTitre, ti.libelle AS titre, i.fonction,
           ${jour('i.date_debut', 'dateDebut')}, ${jour('i.date_fin', 'dateFin')},
           CAST(CASE WHEN i.date_debut <= @jour AND (i.date_fin IS NULL OR i.date_fin >= @jour) THEN 1 ELSE 0 END AS BIT) AS enVigueur,
           CONVERT(CHAR(19), i.cree_le, 126) + 'Z' AS creeLe, i.cree_par AS creePar
    FROM conformite.initie i
    JOIN referentiel.tiers t ON t.id = i.id_tiers
    LEFT JOIN referentiel.client cl ON cl.id_tiers = t.id
    JOIN referentiel.titre ti ON ti.id = i.id_titre
    WHERE (@enCours = 0 OR i.date_fin IS NULL OR i.date_fin >= @jour)
      AND (@motif IS NULL OR ti.code LIKE @motif ESCAPE N'\\' OR ti.libelle LIKE @motif ESCAPE N'\\' OR t.code LIKE @motif ESCAPE N'\\'
           OR (${clientVisible('cl')} AND t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'))
    ORDER BY ti.code, t.code, i.date_debut DESC`);
  return r.recordset.map((x) => ({ ...x, enVigueur: Boolean(x.enVigueur) })) as {
    id: number; idClient: number | null; codeClient: string; nomClient: string; idTitre: number; codeTitre: string; titre: string;
    fonction: string | null; dateDebut: string; dateFin: string | null; enVigueur: boolean; creeLe: string; creePar: string | null;
  }[];
}

/** Titres à proposer : tous ceux du référentiel, radiés compris (une inscription peut être ancienne). */
export async function chercherTitres(ex: Executant, recherche: string | undefined) {
  const r = await requete(ex).input('motif', sql.NVarChar(200), contient(recherche)).query(`
    SELECT TOP (30) CAST(id AS INT) AS id, code, libelle FROM referentiel.titre
    WHERE @motif IS NULL OR code LIKE @motif ESCAPE N'\\' OR libelle LIKE @motif ESCAPE N'\\' OR code_isin LIKE @motif ESCAPE N'\\'
    ORDER BY CASE WHEN statut = N'ACTIF' THEN 0 ELSE 1 END, code`);
  return r.recordset as { id: number; code: string; libelle: string }[];
}

export interface SaisieInitie {
  idClient: number;
  idTitre: number;
  fonction: string | null;
  dateDebut: string;
  dateFin: string | null;
}

export async function inscrire(tx: sql.Transaction, auteur: Auteur, l: Lecteur, s: SaisieInitie) {
  if (s.dateFin && s.dateFin < s.dateDebut) throw new ErreurMetier(400, 'DATES_INVALIDES', 'La fin précède le début.');
  const c = await avecLecteur(requete(tx), l).input('c', sql.BigInt, s.idClient).input('t', sql.BigInt, s.idTitre).query(`
    SELECT CAST(cl.id_tiers AS INT) AS idTiers, tr.code AS codeClient, CAST(CASE WHEN ${clientVisible('cl')} THEN 1 ELSE 0 END AS BIT) AS visible,
           (SELECT code FROM referentiel.titre WHERE id = @t) AS titre
    FROM referentiel.client cl JOIN referentiel.tiers tr ON tr.id = cl.id_tiers WHERE cl.id = @c`);
  const x = c.recordset[0] as { idTiers: number; codeClient: string; visible: boolean; titre: string | null } | undefined;
  if (!x || !x.visible) throw new ErreurMetier(404, 'CLIENT_INCONNU', 'Client introuvable.');
  if (!x.titre) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  const chevauche = await requete(tx).input('tiers', sql.BigInt, x.idTiers).input('t', sql.BigInt, s.idTitre)
    .input('d', sql.Date, s.dateDebut).input('f', sql.Date, s.dateFin).query(`
      SELECT 1 AS x FROM conformite.initie WITH (UPDLOCK, HOLDLOCK)
      WHERE id_tiers = @tiers AND id_titre = @t AND (date_fin IS NULL OR date_fin >= @d) AND (@f IS NULL OR date_debut <= @f)`);
  if (chevauche.recordset.length) {
    throw new ErreurMetier(409, 'DEJA_INITIE', `Le client ${x.codeClient} est déjà inscrit comme initié de ${x.titre} sur cette période.`);
  }
  const r = await requete(tx).input('tiers', sql.BigInt, x.idTiers).input('t', sql.BigInt, s.idTitre).input('fonction', sql.NVarChar(255), s.fonction)
    .input('d', sql.Date, s.dateDebut).input('f', sql.Date, s.dateFin).input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO conformite.initie (id_tiers, id_titre, fonction, date_debut, date_fin, cree_par)
      OUTPUT CAST(INSERTED.id AS INT) AS id VALUES (@tiers, @t, @fonction, @d, @f, @auteur)`);
  const id = Number(r.recordset[0]!.id);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'INITIE_INSCRIT', entite: 'conformite.initie', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { client: x.codeClient, titre: x.titre, fonction: s.fonction, dateDebut: s.dateDebut, dateFin: s.dateFin },
  });
  return { id };
}

/** Fin de l'inscription, au plus tôt le jour de début ; le motif va au journal d'audit. */
export async function terminer(tx: sql.Transaction, auteur: Auteur, id: number, dateFin: string, motif: string) {
  const r = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT ${jour('date_debut', 'debut')}, ${jour('date_fin', 'fin')} FROM conformite.initie WITH (UPDLOCK, HOLDLOCK) WHERE id = @id`);
  const i = r.recordset[0] as { debut: string; fin: string | null } | undefined;
  if (!i) throw new ErreurMetier(404, 'INITIE_INCONNU', 'Inscription introuvable.');
  if (dateFin < i.debut) throw new ErreurMetier(400, 'DATES_INVALIDES', `La fin ne peut précéder le début (${i.debut.split('-').reverse().join('/')}).`);
  await requete(tx).input('id', sql.BigInt, id).input('f', sql.Date, dateFin).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE conformite.initie SET date_fin = @f, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'INITIE_TERMINE', entite: 'conformite.initie', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { finPrecedente: i.fin, dateFin, motif },
  });
  return { id };
}
