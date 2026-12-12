import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import { contient } from '../noyau/recherche.js';
import { decouper, historique, jour, lireTout, type Ligne } from './lecture.js';
import { avecLecteur, compteVisible, type Lecteur } from './visibilite.js';

export interface FiltreComptes {
  page: number;
  recherche?: string;
  statut?: string;
  typeCompte?: string;
  /** Tous les comptes d'un client (EXF-126). */
  idClient?: number;
  /** « ouverture » : les plus récemment ouverts d'abord (EXF-126). */
  tri?: 'numero' | 'ouverture';
}

/** Page à lire ; null : toutes les lignes, pour l'export. */
export interface FiltreMouvements {
  page: number | null;
  du?: string;
  au?: string;
  sens?: 'DEBIT' | 'CREDIT';
}

export interface FiltreMouvementsTitres extends FiltreMouvements {
  idTitre?: number;
}

/** Au-delà, l'export est refusé : il faut resserrer les dates. */
export const MAX_EXPORT = 50_000;

export async function listerComptes(ex: Executant, l: Lecteur, f: FiltreComptes) {
  const r = await avecLecteur(requete(ex), l)
    .input('motif', sql.NVarChar(200), contient(f.recherche))
    .input('statut', sql.NVarChar(32), f.statut ?? null)
    .input('type', sql.NVarChar(64), f.typeCompte ?? null)
    .input('client', sql.BigInt, f.idClient ?? null)
    .input('saut', sql.Int, (f.page - 1) * TAILLE_PAGE)
    .input('n', sql.Int, TAILLE_PAGE + 1).query(`
      SELECT CAST(ct.id AS INT) AS id, ct.numero, ct.intitule, ct.type_compte AS typeCompte, cc.libelle AS categorie,
             ct.statut, ${jour('ct.date_ouverture', 'dateOuverture')}, ct.compte_sensible AS sensible,
             CAST(c.id AS INT) AS idClient, c.numero_client AS numeroClient, t.nom_ou_raison_sociale AS client,
             ISNULL((SELECT SUM(se.solde) FROM tenue.compte_especes ce
                     JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id WHERE ce.id_compte_titre = ct.id), 0) AS soldeEspeces,
             (SELECT COUNT(*) FROM tenue.position po WHERE po.id_compte_titre = ct.id AND po.quantite <> 0) AS lignesTitres
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE ${compteVisible('ct')}
        AND (@statut IS NULL OR ct.statut = @statut)
        AND (@type IS NULL OR ct.type_compte = @type)
        AND (@client IS NULL OR ct.id_client = @client)
        AND (@motif IS NULL OR ct.numero LIKE @motif ESCAPE N'\\' OR ct.ancien_numero LIKE @motif ESCAPE N'\\'
             OR ct.intitule LIKE @motif ESCAPE N'\\' OR t.nom_ou_raison_sociale LIKE @motif ESCAPE N'\\'
             OR c.numero_client LIKE @motif ESCAPE N'\\')
      ORDER BY ${f.tri === 'ouverture' ? 'ct.date_ouverture DESC, ct.id DESC' : 'ct.numero'}
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset);
}

export async function valeursFiltresComptes(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT N'statut' AS champ, statut AS valeur FROM tenue.compte_titre GROUP BY statut
    UNION ALL SELECT N'type', type_compte FROM tenue.compte_titre WHERE type_compte IS NOT NULL GROUP BY type_compte
    ORDER BY champ, valeur`);
  const de = (champ: string) => r.recordset.filter((v) => v.champ === champ).map((v) => v.valeur as string);
  return { statuts: de('statut'), types: de('type') };
}

/** Contrôle d'existence et de visibilité : un compte masqué répond comme un compte inconnu. */
async function exigerCompteVisible(ex: Executant, l: Lecteur, id: number) {
  const r = await avecLecteur(requete(ex), l)
    .input('id', sql.BigInt, id)
    .query(`SELECT ct.numero FROM tenue.compte_titre ct WHERE ct.id = @id AND ${compteVisible('ct')}`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'COMPTE_INCONNU', 'Compte introuvable.');
  return r.recordset[0]!.numero as string;
}

export async function ficheCompte(ex: Executant, l: Lecteur, id: number) {
  await exigerCompteVisible(ex, l, id);
  const lignes = await lireTout(ex, (r) => r.input('id', sql.BigInt, id), {
    entete: `
      SELECT CAST(ct.id AS INT) AS id, ct.numero, ct.ancien_numero AS ancienNumero, ct.intitule, ct.type_compte AS typeCompte,
             cc.libelle AS categorie, sg.libelle AS segment, ag.libelle AS agence, ct.mode_gestion AS modeGestion,
             ug.login AS gestionnaire, uc.login AS commercial, aa.nom AS apporteur, cd.libelle AS compteDepositaire,
             so.raison_sociale AS conservateur, ct.numero_convention AS numeroConvention, ct.convention_lue AS conventionLue,
             ct.mode_envoi_avis AS modeEnvoiAvis, ct.mode_detention AS modeDetention, ct.code_devise AS devise,
             ct.consentement_prelevement AS consentementPrelevement, ct.statut, ct.statut_lab_ft AS statutLabFt,
             ${jour('ct.date_ouverture', 'dateOuverture')}, ${jour('ct.date_suspension', 'dateSuspension')},
             ${jour('ct.date_cloture', 'dateCloture')}, ${jour('ct.date_dernier_droit_garde', 'dateDernierDroitGarde')},
             ct.compte_personnel AS comptePersonnel, ct.compte_sensible AS sensible,
             CAST(c.id AS INT) AS idClient, c.numero_client AS numeroClient, t.nom_ou_raison_sociale AS client,
             (SELECT COUNT(*) FROM tenue.rapprochement_suspens rs
              WHERE rs.statut = N'OUVERT' AND (rs.id_compte_titre = ct.id
                    OR rs.id_compte_especes IN (SELECT id FROM tenue.compte_especes WHERE id_compte_titre = ct.id))) AS suspensOuverts
      FROM tenue.compte_titre ct
      JOIN referentiel.categorie_compte cc ON cc.id = ct.id_categorie_compte
      LEFT JOIN referentiel.segment_client sg ON sg.id = ct.id_segment_client
      LEFT JOIN referentiel.agence ag ON ag.id = ct.id_agence
      LEFT JOIN securite.utilisateur ug ON ug.id = ct.id_gestionnaire
      LEFT JOIN securite.utilisateur uc ON uc.id = ct.id_commercial
      LEFT JOIN referentiel.apporteur_affaires aa ON aa.id = ct.id_apporteur_affaires
      LEFT JOIN tenue.compte_depositaire cd ON cd.id = ct.id_compte_depositaire
      LEFT JOIN referentiel.societe so ON so.id = ct.id_societe_conservatrice
      LEFT JOIN referentiel.client c ON c.id = ct.id_client
      LEFT JOIN referentiel.tiers t ON t.id = c.id_tiers
      WHERE ct.id = @id`,
    // Le solde est un cache (RGM-105) : soldeMouvements le recalcule pour montrer un écart éventuel.
    especes: `
      SELECT CAST(ce.id AS INT) AS id, ce.numero, ce.code_devise AS devise, ce.statut,
             ce.decouvert_autorise AS decouvertAutorise, ce.montant_decouvert AS montantDecouvert,
             ISNULL(se.solde, 0) AS solde, ISNULL(se.montant_disponible, 0) AS disponible, ISNULL(se.montant_bloque, 0) AS bloque,
             ISNULL((SELECT SUM(CASE WHEN m.sens = N'CREDIT' THEN m.montant ELSE -m.montant END)
                     FROM tenue.mouvement_especes m WHERE m.id_compte_especes = ce.id), 0) AS soldeMouvements
      FROM tenue.compte_especes ce
      LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
      WHERE ce.id_compte_titre = @id
      ORDER BY ce.code_devise`,
    positions: `
      SELECT CAST(ti.id AS INT) AS idTitre, ti.code, ti.code_isin AS isin, ti.libelle, ti.type_titre AS typeTitre,
             ti.valeur_nominale AS nominal, po.quantite, po.quantite_disponible AS disponible, po.quantite_nantie AS nantie,
             po.cmp, po.cout_acquisition AS coutAcquisition,
             ISNULL((SELECT SUM(CASE WHEN m.sens = N'CREDIT' THEN m.quantite ELSE -m.quantite END)
                     FROM tenue.mouvement_titre m WHERE m.id_compte_titre = po.id_compte_titre AND m.id_titre = po.id_titre), 0)
               AS quantiteMouvements,
             dc.cours_cloture AS dernierCours, dc.cours_cloture_pourcentage AS dernierCoursPourcentage, dc.dateCours
      FROM tenue.position po
      JOIN referentiel.titre ti ON ti.id = po.id_titre
      OUTER APPLY (SELECT TOP (1) co.cours_cloture, co.cours_cloture_pourcentage, ${jour('s.date_seance', 'dateCours')}
                   FROM referentiel.cours_titre co JOIN tenue.seance s ON s.id = co.id_seance
                   WHERE co.id_titre = po.id_titre AND co.valide = 1
                   ORDER BY s.date_seance DESC) dc
      WHERE po.id_compte_titre = @id
      ORDER BY CASE WHEN po.quantite = 0 THEN 1 ELSE 0 END, ti.type_titre, ti.libelle`,
    blocages: `
      SELECT N'TITRES' AS nature, ti.code AS titre, b.quantite_bloquee AS quantite, NULL AS montant, b.motif, b.type_origine AS origine,
             b.cree_le AS creeLe
      FROM tenue.blocage_quantite b JOIN referentiel.titre ti ON ti.id = b.id_titre
      WHERE b.id_compte_titre = @id AND b.actif = 1
      UNION ALL
      SELECT N'ESPECES', NULL, NULL, b.montant_bloque, b.motif, b.type_origine, b.cree_le
      FROM tenue.blocage_especes b JOIN tenue.compte_especes ce ON ce.id = b.id_compte_especes
      WHERE ce.id_compte_titre = @id AND b.actif = 1
      ORDER BY creeLe DESC`,
    bancaires: `
      SELECT so.raison_sociale AS banque, cb.agence_bancaire AS agence, cb.numero_compte AS numero, cb.iban, cb.usage, cb.actif
      FROM tenue.compte_bancaire_client cb
      LEFT JOIN referentiel.societe so ON so.id = cb.id_societe
      WHERE cb.id_compte_titre = @id
      ORDER BY cb.actif DESC, cb.id`,
  });
  const entete = lignes.entete[0]!;
  return {
    ...entete,
    numero: entete.numero as string,
    especes: lignes.especes,
    positions: lignes.positions,
    blocages: lignes.blocages,
    bancaires: lignes.bancaires,
  };
}

const limite = (f: FiltreMouvements) =>
  f.page === null ? { saut: 0, n: MAX_EXPORT + 1 } : { saut: (f.page - 1) * TAILLE_PAGE, n: TAILLE_PAGE + 1 };

function paginer(f: FiltreMouvements, lignes: Ligne[]) {
  if (f.page !== null) return decouper(lignes);
  if (lignes.length > MAX_EXPORT) {
    throw new ErreurMetier(400, 'EXPORT_TROP_VOLUMINEUX', `Plus de ${MAX_EXPORT} lignes : réduisez la période.`);
  }
  return { lignes, suivante: false };
}

/** Le cumul après chaque mouvement porte sur tout l'historique ; les filtres s'appliquent ensuite. */
export async function mouvementsTitres(ex: Executant, l: Lecteur, idCompte: number, f: FiltreMouvementsTitres) {
  await exigerCompteVisible(ex, l, idCompte);
  const { saut, n } = limite(f);
  const r = await requete(ex)
    .input('id', sql.BigInt, idCompte)
    .input('du', sql.Date, f.du ?? null)
    .input('au', sql.Date, f.au ?? null)
    .input('sens', sql.NVarChar(8), f.sens ?? null)
    .input('titre', sql.BigInt, f.idTitre ?? null)
    .input('saut', sql.Int, saut)
    .input('n', sql.Int, n).query(`
      WITH m AS (
        SELECT m.*, SUM(CASE WHEN m.sens = N'CREDIT' THEN m.quantite ELSE -m.quantite END)
                      OVER (PARTITION BY m.id_titre ORDER BY m.date_valeur, m.id ROWS UNBOUNDED PRECEDING) AS quantite_apres
        FROM tenue.mouvement_titre m WHERE m.id_compte_titre = @id)
      SELECT CAST(m.id AS INT) AS id, ${jour('m.date_valeur', 'dateValeur')}, ${jour('s.date_seance', 'dateSeance')},
             o.numero AS operation, tp.code AS codeType, tp.libelle AS typeOperation, o.libelle,
             CAST(ti.id AS INT) AS idTitre, ti.code AS titre, ti.libelle AS libelleTitre,
             m.sens, m.quantite, m.prix_unitaire AS prixUnitaire, m.quantite_apres AS quantiteApres
      FROM m
      JOIN tenue.operation o ON o.id = m.id_operation
      JOIN referentiel.type_operation tp ON tp.id = o.id_type_operation
      JOIN referentiel.titre ti ON ti.id = m.id_titre
      JOIN tenue.seance s ON s.id = m.id_seance
      WHERE (@titre IS NULL OR m.id_titre = @titre)
        AND (@du IS NULL OR m.date_valeur >= @du) AND (@au IS NULL OR m.date_valeur <= @au)
        AND (@sens IS NULL OR m.sens = @sens)
      ORDER BY m.date_valeur DESC, m.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return paginer(f, r.recordset);
}

export async function mouvementsEspeces(ex: Executant, l: Lecteur, idCompte: number, f: FiltreMouvements) {
  await exigerCompteVisible(ex, l, idCompte);
  const { saut, n } = limite(f);
  const r = await requete(ex)
    .input('id', sql.BigInt, idCompte)
    .input('du', sql.Date, f.du ?? null)
    .input('au', sql.Date, f.au ?? null)
    .input('sens', sql.NVarChar(8), f.sens ?? null)
    .input('saut', sql.Int, saut)
    .input('n', sql.Int, n).query(`
      WITH m AS (
        SELECT m.*, SUM(CASE WHEN m.sens = N'CREDIT' THEN m.montant ELSE -m.montant END)
                      OVER (PARTITION BY m.id_compte_especes ORDER BY m.date_valeur, m.id ROWS UNBOUNDED PRECEDING) AS solde_apres
        FROM tenue.mouvement_especes m
        JOIN tenue.compte_especes ce ON ce.id = m.id_compte_especes
        WHERE ce.id_compte_titre = @id)
      SELECT CAST(m.id AS INT) AS id, ce.code_devise AS devise, ${jour('m.date_valeur', 'dateValeur')},
             ${jour('s.date_seance', 'dateSeance')}, o.numero AS operation, tp.code AS codeType, tp.libelle AS typeOperation,
             o.libelle, ti.code AS titre, m.composante, m.sens, m.montant, m.solde_apres AS soldeApres
      FROM m
      JOIN tenue.compte_especes ce ON ce.id = m.id_compte_especes
      JOIN tenue.operation o ON o.id = m.id_operation
      JOIN referentiel.type_operation tp ON tp.id = o.id_type_operation
      LEFT JOIN referentiel.titre ti ON ti.id = o.id_titre
      JOIN tenue.seance s ON s.id = m.id_seance
      WHERE (@du IS NULL OR m.date_valeur >= @du) AND (@au IS NULL OR m.date_valeur <= @au)
        AND (@sens IS NULL OR m.sens = @sens)
      ORDER BY m.date_valeur DESC, m.id DESC
      OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return paginer(f, r.recordset);
}

export async function historiqueCompte(ex: Executant, l: Lecteur, id: number, page: number) {
  await exigerCompteVisible(ex, l, id);
  return historique(ex, page, (r) => r.input('id', sql.BigInt, id), `
    SELECT N'tenue.compte_titre', @id
    UNION ALL SELECT N'tenue.compte_especes', ce.id FROM tenue.compte_especes ce WHERE ce.id_compte_titre = @id
    UNION ALL SELECT N'tenue.compte_bancaire_client', cb.id FROM tenue.compte_bancaire_client cb WHERE cb.id_compte_titre = @id
    UNION ALL SELECT N'tenue.demande_ouverture_compte', d.id FROM tenue.demande_ouverture_compte d WHERE d.id_compte_titre = @id`);
}