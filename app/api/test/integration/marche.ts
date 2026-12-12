import { requete, sql } from '../../src/db.js';
import { mouvementEspeces, pieceDe } from './fixtures-evenements.js';

/**
 * La grille de BEKO vaut à partir du jour d'ouverture de l'application (etl/43_bareme_beko.sql) ; la séance ouverte de la
 * base d'essai est la dernière journée reprise. L'essai avance la grille et la TVA à cette séance.
 */
export async function grilleEnVigueur(tx: sql.Transaction, date: string) {
  await requete(tx).input('d', sql.Date, date).query(`
    UPDATE referentiel.bareme_frais SET date_debut = @d WHERE date_debut > @d;
    UPDATE referentiel.taux_fiscal SET date_debut = @d WHERE code_taxe = N'TVA' AND date_debut > @d;`);
}

/** Compte au barème standard (ni groupe exonéré, ni ligne propre), crédité pour l'essai ; rang : le n-ième. */
export async function compteStandard(tx: sql.Transaction, especes: number, date: string, rang = 0) {
  const r = await requete(tx).input('rang', sql.Int, rang).query(`
    SELECT CAST(ct.id AS INT) AS idCompteTitre, CAST(ce.id AS INT) AS idCompteEspeces, ct.numero
    FROM tenue.compte_titre ct
    JOIN tenue.compte_especes ce ON ce.id_compte_titre = ct.id AND ce.code_devise = N'XAF' AND ce.statut = N'OPERATIONNEL'
    JOIN referentiel.client c ON c.id = ct.id_client
    WHERE ct.statut = N'OPERATIONNEL' AND c.id_tiers IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM referentiel.bareme_frais b WHERE b.niveau = N'GROUPE' AND b.id_groupe_client = ct.id_groupe_client)
      AND NOT EXISTS (SELECT 1 FROM referentiel.bareme_frais b WHERE b.niveau = N'COMPTE' AND b.id_compte_titre = ct.id)
    ORDER BY ct.id OFFSET @rang ROWS FETCH NEXT 1 ROWS ONLY`);
  const c = r.recordset[0] as { idCompteTitre: number; idCompteEspeces: number; numero: string };
  if (especes > 0) await mouvementEspeces(tx, c.idCompteTitre, c.idCompteEspeces, 'CREDIT', especes, date);
  return c;
}

/** Titre coté de la BVMAC avec un cours validé : action, ou obligation au tableau validé. */
export async function titreBvmac(tx: sql.Transaction, type: 'ACT' | 'OBL') {
  const r = await requete(tx).input('type', sql.NVarChar(8), type).query(`
    SELECT TOP (1) CAST(ti.id AS INT) AS id, ti.code, ti.valeur_nominale AS nominal FROM referentiel.titre ti
    JOIN referentiel.marche m ON m.id = ti.id_marche
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    WHERE ti.type_titre = @type AND ti.est_cote = 1 AND ti.statut = N'ACTIF' AND m.libelle LIKE N'%BVMAC%'
      AND ISNULL(ob.echue, 0) = 0 AND (ti.date_fin IS NULL OR ti.date_fin > '2027-01-01')
      AND EXISTS (SELECT 1 FROM referentiel.cours_titre c WHERE c.id_titre = ti.id AND c.valide = 1 AND c.cours_cloture > 0)
      AND (@type = N'ACT' OR EXISTS (SELECT 1 FROM referentiel.titre_tableau_amortissement a WHERE a.id_titre = ti.id AND a.statut = N'VALIDE'))
    ORDER BY ti.code`);
  return r.recordset[0] as { id: number; code: string; nominal: number };
}

export async function equilibre(tx: sql.Transaction, idOperation: number) {
  const lignes = await pieceDe(tx, idOperation);
  return { lignes, debit: lignes.reduce((s, l) => s + l.debit, 0), credit: lignes.reduce((s, l) => s + l.credit, 0) };
}

export async function position(tx: sql.Transaction, ct: number, t: number) {
  const r = await requete(tx).input('ct', sql.BigInt, ct).input('t', sql.BigInt, t).query(`
    SELECT quantite, quantite_disponible AS disponible, cmp FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @t`);
  const p = r.recordset[0];
  return { quantite: Number(p?.quantite ?? 0), disponible: Number(p?.disponible ?? 0), cmp: p?.cmp == null ? null : Number(p.cmp) };
}
