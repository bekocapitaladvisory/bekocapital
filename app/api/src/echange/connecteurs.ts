import { TAILLE_PAGE } from '../administration/journal.js';
import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { declencher } from '../noyau/alertes.js';
import { prochainNumero } from '../noyau/numerotation.js';
import { decouper, jour } from '../portefeuille/lecture.js';
import type { Lecteur } from '../portefeuille/visibilite.js';
import { saisirCours, type SaisieCours } from '../referentiel/cours.js';
import { auditer } from '../securite/depot.js';
import { optionsSaisie, saisirMouvement } from '../tenue/mouvementsEspeces.js';
import { dateLue, enNombre, importer, RejetLigne, type Fichier, type LigneFichier, type Modele } from './fichiers.js';

/**
 * Connecteurs d'entrée (EXF-212, EXF-144, EXF-222), sur des formats provisoires (Q-58) :
 *  - FLX-007 : cours de la séance ouverte, comme une saisie (validation des cours inchangée) ; variation de plus de
 *    10 % signalée (ALR-078) ;
 *  - FLX-017 : mouvements d'espèces, chacun en attente dans son circuit, comme une saisie au guichet ;
 *  - FLX-010 : relevé de positions du dépositaire central, comparé ligne à ligne aux positions internes ; le
 *    rapprochement ouvre un suspens par écart d'un compte client (ALR-072 à suivre) et signale les lignes sans
 *    contrepartie interne (ALR-075).
 */

export const FORMAT_COURS = 'FLX-007';
export const FORMAT_ESPECES = 'FLX-017';
export const FORMAT_DEPOSITAIRE = 'FLX-010';
const SEUIL_VARIATION = 10;
const PREFIXE_RELEVE = 'REL';

const texte = (v: string | undefined) => (v ?? '').trim() || null;

function nombreFacultatif(l: LigneFichier, m: Modele, cle: string, quoi: string) {
  const v = l.valeurs[cle] ?? '';
  if (v.trim() === '') return null;
  const n = enNombre(v, m.separateurDecimal);
  if (Number.isNaN(n) || n < 0) throw new RejetLigne('REJETEE', `${quoi} illisible : « ${v} ».`);
  return n;
}

async function seance(ex: Executant) {
  const r = await requete(ex).query(`SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const s = r.recordset[0] as { id: number; dateSeance: string } | undefined;
  if (!s) throw new ErreurMetier(409, 'SEANCE_FERMEE', 'Aucune séance n’est ouverte : le fichier ne peut pas être importé.');
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Cours (FLX-007)

export async function importerCours(tx: sql.Transaction, auteur: Auteur, fichier: Fichier) {
  const s = await seance(tx);
  const anormaux: { titre: string; variation: number }[] = [];
  const r = await importer(tx, auteur, {
    code: FORMAT_COURS, idSeance: s.id, dateSeance: s.dateSeance, fichier, action: 'COURS_IMPORTES',
    traiter: async (l, m) => {
      const code = texte(l.valeurs.codeTitre);
      if (!code) throw new RejetLigne('REJETEE', 'Code du titre absent.');
      const t = await requete(tx).input('c', sql.NVarChar(64), code).query(`
        SELECT TOP (1) CAST(t.id AS INT) AS id, t.code,
               (SELECT TOP (1) cp.cours_cloture FROM referentiel.cours_titre cp JOIN tenue.seance sp ON sp.id = cp.id_seance
                WHERE cp.id_titre = t.id AND cp.valide = 1 AND cp.cours_cloture > 0 AND cp.id_seance <> ${s.id}
                ORDER BY sp.date_seance DESC) AS precedent
        FROM referentiel.titre t WHERE t.code = @c OR t.code_isin = @c ORDER BY CASE WHEN t.code = @c THEN 0 ELSE 1 END`);
      const titre = t.recordset[0] as { id: number; code: string; precedent: number | null } | undefined;
      if (!titre) throw new RejetLigne('REJETEE', `Titre ${code} inconnu du référentiel.`);
      const saisie: SaisieCours = {
        idTitre: titre.id,
        coursOuverture: nombreFacultatif(l, m, 'coursOuverture', 'Cours d’ouverture'),
        coursCloture: nombreFacultatif(l, m, 'coursCloture', 'Cours de clôture'),
        coursCloturePourcentage: nombreFacultatif(l, m, 'coursPourcentage', 'Cours en pourcentage'),
        coursHaut: nombreFacultatif(l, m, 'coursHaut', 'Cours le plus haut'),
        coursBas: nombreFacultatif(l, m, 'coursBas', 'Cours le plus bas'),
      };
      await saisirCours(tx, auteur, s.id, [saisie], 'IMPORT');
      const precedent = titre.precedent == null ? null : Number(titre.precedent);
      if (precedent && saisie.coursCloture) {
        const variation = ((saisie.coursCloture - precedent) / precedent) * 100;
        if (Math.abs(variation) > SEUIL_VARIATION) anormaux.push({ titre: titre.code, variation: Math.round(variation * 100) / 100 });
      }
      return { type: 'TITRE', id: titre.id };
    },
  });
  if (anormaux.length) {
    await declencher(tx, 'ALR-078', {
      idUtilisateur: auteur.id ?? null, idConnexion: auteur.idConnexion, refus: 'VARIATION_ANORMALE',
      message: `Lot ${r.reference} : variation de plus de ${SEUIL_VARIATION} % pour ${anormaux.map((x) => `${x.titre} (${x.variation} %)`).join(', ')}. Vérifiez avant de valider les cours.`,
      contexte: { lot: r.reference, titres: anormaux },
    });
  }
  return { ...r, anormaux };
}

/** Échec d'un fichier de cotation (ALR-080), journalisé hors de la transaction refusée. */
export async function signalerEchecCours(ex: Executant, auteur: Auteur, fichier: Fichier, message: string) {
  await declencher(ex, 'ALR-080', {
    idUtilisateur: auteur.id ?? null, idConnexion: auteur.idConnexion, refus: 'IMPORT_COURS_ECHEC',
    message: `Fichier de cours ${fichier.nomFichier} refusé : ${message}`, contexte: { fichier: fichier.nomFichier },
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Mouvements d'espèces (FLX-017)

export async function importerEspeces(tx: sql.Transaction, auteur: Auteur, l: Lecteur, fichier: Fichier) {
  const s = await seance(tx);
  const options = await optionsSaisie(tx);
  return importer(tx, auteur, {
    code: FORMAT_ESPECES, idSeance: s.id, dateSeance: s.dateSeance, fichier, action: 'MOUVEMENTS_ESPECES_IMPORTES',
    traiter: async (x, m, lot) => {
      const numero = texte(x.valeurs.compte);
      if (!numero) throw new RejetLigne('REJETEE', 'Numéro de compte absent.');
      const c = await requete(tx).input('n', sql.NVarChar(64), numero).query(`
        SELECT CAST(ct.id AS INT) AS id, t.nom_ou_raison_sociale AS client FROM tenue.compte_titre ct
        LEFT JOIN referentiel.client cl ON cl.id = ct.id_client LEFT JOIN referentiel.tiers t ON t.id = cl.id_tiers WHERE ct.numero = @n`);
      const compte = c.recordset[0] as { id: number; client: string | null } | undefined;
      if (!compte) throw new RejetLigne('REJETEE', `Compte ${numero} inconnu.`);
      const montant = enNombre(x.valeurs.montant ?? '', m.separateurDecimal);
      if (Number.isNaN(montant) || montant <= 0) throw new RejetLigne('REJETEE', `Montant illisible ou nul : « ${x.valeurs.montant ?? ''} ».`);
      const date = texte(x.valeurs.dateOperation);
      if (date && !dateLue(date)) throw new RejetLigne('REJETEE', `Date illisible : « ${date} » (attendu AAAA-MM-JJ).`);
      const piece = texte(x.valeurs.numeroPiece);
      if (piece) {
        const d = await requete(tx).input('ct', sql.BigInt, compte.id).input('p', sql.NVarChar(64), piece).query(`
          SELECT TOP (1) numero FROM tenue.operation WHERE id_compte_titre = @ct AND numero_piece = @p AND statut <> N'ANNULEE'`);
        if (d.recordset.length) throw new RejetLigne('DOUBLON', `Pièce ${piece} déjà enregistrée sur ${numero} (${d.recordset[0]!.numero as string}).`);
      }
      const banque = texte(x.valeurs.banque);
      const idBanque = banque
        ? options.banques.find((b) => [b.sigle, b.libelle].some((v) => v?.toLowerCase() === banque.toLowerCase()))?.id ?? null
        : null;
      if (banque && idBanque == null) throw new RejetLigne('REJETEE', `Banque « ${banque} » inconnue de la liste des sociétés.`);
      const type = (texte(x.valeurs.typeMouvement) ?? '').toUpperCase();
      const r = await saisirMouvement(tx, auteur, l, {
        type, idCompteTitre: compte.id, montant, modeReglement: (texte(x.valeurs.modeReglement) ?? '').toUpperCase(),
        numeroCheque: texte(x.valeurs.numeroCheque), idBanque, origineFonds: texte(x.valeurs.origineFonds)?.toUpperCase() ?? null,
        numeroPiece: piece, libelle: texte(x.valeurs.libelle) ?? `Import ${fichier.nomFichier}`, dateValeur: date ?? s.dateSeance,
      }, null, { idLot: lot.idLot });
      return { type: 'OPERATION', id: r.id };
    },
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Relevé du dépositaire (FLX-010) et rapprochement

export async function importerReleve(
  tx: sql.Transaction, auteur: Auteur, p: { fichier: Fichier; idSociete: number; dateReleve: string; libelle: string | null },
) {
  const s = await seance(tx);
  if (p.dateReleve > s.dateSeance) throw new ErreurMetier(400, 'DATE_RELEVE_FUTURE', 'La date du relevé ne peut pas dépasser la séance ouverte.');
  const reference = await prochainNumero(tx, PREFIXE_RELEVE, Number(s.dateSeance.slice(0, 4)), auteur.login);
  const ins = await requete(tx).input('ref', sql.NVarChar(64), reference).input('so', sql.BigInt, p.idSociete).input('d', sql.Date, p.dateReleve)
    .input('s', sql.BigInt, s.id).input('lib', sql.NVarChar(255), p.libelle).input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.releve_externe (reference, source, id_societe, date_releve, id_seance, libelle, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins VALUES (@ref, N'DEPOSITAIRE', @so, @d, @s, @lib, N'RECU', @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  const idReleve = Number(ins.recordset[0]!.id);
  const bilan = await importer(tx, auteur, {
    code: FORMAT_DEPOSITAIRE, idSeance: s.id, dateSeance: s.dateSeance, fichier: p.fichier, action: 'RELEVE_DEPOSITAIRE_IMPORTE',
    traiter: async (x, m) => ({ type: 'RELEVE_EXTERNE_LIGNE', id: await ligneReleve(tx, auteur, idReleve, x, m) }),
  });
  await requete(tx).input('id', sql.BigInt, idReleve).input('lot', sql.BigInt, bilan.idLot).query(`
    UPDATE tenue.releve_externe SET id_lot_import = @lot WHERE id = @id`);
  return { idReleve, referenceReleve: reference, ...bilan, ...(await synthese(tx, idReleve)) };
}

/** Une ligne du relevé : compte client (numéro) ou compte du dépositaire (référence, positions cumulées), titre par ISIN ou code. */
async function ligneReleve(tx: sql.Transaction, auteur: Auteur, idReleve: number, x: LigneFichier, m: Modele) {
  const compte = texte(x.valeurs.compte);
  if (!compte) throw new RejetLigne('REJETEE', 'Compte du dépositaire absent.');
  const quantite = enNombre(x.valeurs.quantite ?? '', m.separateurDecimal);
  if (Number.isNaN(quantite) || quantite < 0) throw new RejetLigne('REJETEE', `Quantité illisible : « ${x.valeurs.quantite ?? ''} ».`);
  const disponible = nombreFacultatif(x, m, 'quantiteDisponible', 'Quantité disponible');
  const isin = texte(x.valeurs.codeIsin);
  const symbole = texte(x.valeurs.symbole);
  if (!isin && !symbole) throw new RejetLigne('REJETEE', 'Ni code ISIN ni symbole : le titre ne peut pas être identifié.');

  const r = await requete(tx).input('c', sql.NVarChar(64), compte).input('isin', sql.NVarChar(32), isin).input('sym', sql.NVarChar(64), symbole).query(`
    DECLARE @ct BIGINT = (SELECT TOP (1) id FROM tenue.compte_titre WHERE numero = @c);
    DECLARE @cd BIGINT = CASE WHEN @ct IS NULL THEN (SELECT TOP (1) id FROM tenue.compte_depositaire WHERE reference_compte = @c OR code = @c) END;
    DECLARE @t BIGINT = (SELECT TOP (1) id FROM referentiel.titre
                         WHERE (@isin IS NOT NULL AND code_isin = @isin) OR (@sym IS NOT NULL AND code = @sym)
                         ORDER BY CASE WHEN code_isin = @isin THEN 0 ELSE 1 END);
    SELECT CAST(@ct AS INT) AS ct, CAST(@cd AS INT) AS cd, CAST(@t AS INT) AS t,
           CASE WHEN @t IS NULL THEN NULL
                WHEN @ct IS NOT NULL THEN ISNULL((SELECT quantite FROM tenue.position WHERE id_compte_titre = @ct AND id_titre = @t), 0)
                WHEN @cd IS NOT NULL THEN ISNULL((SELECT SUM(p.quantite) FROM tenue.position p JOIN tenue.compte_titre x ON x.id = p.id_compte_titre
                                                  WHERE x.id_compte_depositaire = @cd AND p.id_titre = @t), 0)
           END AS interne`);
  const m2 = r.recordset[0] as { ct: number | null; cd: number | null; t: number | null; interne: number | null };
  const identifie = m2.t != null && (m2.ct != null || m2.cd != null);
  const interne = identifie ? Number(m2.interne ?? 0) : null;
  const statut = !identifie ? 'NON_IDENTIFIE' : interne === quantite ? 'CONCORDANT' : 'ECART';
  const ins = await requete(tx).input('r', sql.BigInt, idReleve).input('n', sql.Int, x.numero).input('ref', sql.NVarChar(64), compte)
    .input('tit', sql.NVarChar(255), texte(x.valeurs.titulaire)).input('isin', sql.NVarChar(32), isin).input('sym', sql.NVarChar(64), symbole)
    .input('lib', sql.NVarChar(255), texte(x.valeurs.libelleTitre)).input('q', sql.Decimal(18, 6), quantite).input('qd', sql.Decimal(18, 6), disponible)
    .input('cd', sql.BigInt, m2.cd).input('ct', sql.BigInt, m2.ct).input('t', sql.BigInt, m2.t).input('qi', sql.Decimal(18, 6), interne)
    .input('statut', sql.NVarChar(32), statut)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      DECLARE @ins TABLE (id BIGINT);
      INSERT INTO tenue.releve_externe_ligne (id_releve_externe, numero_ligne, reference_compte, titulaire, code_isin, symbole, libelle_titre,
                                              quantite, quantite_disponible, id_compte_depositaire, id_compte_titre, id_titre,
                                              quantite_interne, statut, cree_par)
      OUTPUT INSERTED.id INTO @ins
      VALUES (@r, @n, @ref, @tit, @isin, @sym, @lib, @q, @qd, @cd, @ct, @t, @qi, @statut, @auteur);
      SELECT CAST(id AS INT) AS id FROM @ins`);
  return Number(ins.recordset[0]!.id);
}

async function synthese(ex: Executant, idReleve: number) {
  const r = await requete(ex).input('r', sql.BigInt, idReleve).query(`
    SELECT statut, COUNT(*) AS n FROM tenue.releve_externe_ligne WHERE id_releve_externe = @r GROUP BY statut`);
  const n = Object.fromEntries(r.recordset.map((x) => [x.statut as string, Number(x.n)]));
  return { concordants: n.CONCORDANT ?? 0, ecarts: n.ECART ?? 0, nonIdentifies: n.NON_IDENTIFIE ?? 0 };
}

export async function listerReleves(ex: Executant, page: number) {
  const r = await requete(ex).input('saut', sql.Int, (page - 1) * TAILLE_PAGE).input('n', sql.Int, TAILLE_PAGE + 1).query(`
    SELECT CAST(r.id AS INT) AS id, r.reference, r.statut, ${jour('r.date_releve', 'dateReleve')}, r.libelle, so.raison_sociale AS depositaire,
           li.reference AS lot, li.nom_fichier AS nomFichier, r.cree_par AS par, CONVERT(CHAR(19), r.rapproche_le, 126) AS rapprocheLe,
           (SELECT COUNT(*) FROM tenue.releve_externe_ligne l WHERE l.id_releve_externe = r.id) AS lignes,
           (SELECT COUNT(*) FROM tenue.releve_externe_ligne l WHERE l.id_releve_externe = r.id AND l.statut = N'ECART') AS ecarts,
           (SELECT COUNT(*) FROM tenue.releve_externe_ligne l WHERE l.id_releve_externe = r.id AND l.statut = N'NON_IDENTIFIE') AS nonIdentifies
    FROM tenue.releve_externe r
    JOIN referentiel.societe so ON so.id = r.id_societe
    LEFT JOIN echange.lot_import li ON li.id = r.id_lot_import
    WHERE r.source = N'DEPOSITAIRE'
    ORDER BY r.date_releve DESC, r.id DESC
    OFFSET @saut ROWS FETCH NEXT @n ROWS ONLY`);
  return decouper(r.recordset.map((x) => ({ ...x, lignes: Number(x.lignes), ecarts: Number(x.ecarts), nonIdentifies: Number(x.nonIdentifies) })));
}

export async function ficheReleve(ex: Executant, id: number) {
  const e = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CAST(r.id AS INT) AS id, r.reference, r.statut, ${jour('r.date_releve', 'dateReleve')}, r.libelle, so.raison_sociale AS depositaire,
           li.reference AS lot, CONVERT(CHAR(19), r.rapproche_le, 126) AS rapprocheLe
    FROM tenue.releve_externe r JOIN referentiel.societe so ON so.id = r.id_societe
    LEFT JOIN echange.lot_import li ON li.id = r.id_lot_import WHERE r.id = @id AND r.source = N'DEPOSITAIRE'`);
  if (!e.recordset.length) throw new ErreurMetier(404, 'RELEVE_INCONNU', 'Relevé introuvable.');
  const l = await requete(ex).input('id', sql.BigInt, id).query(`
    SELECT CAST(l.id AS INT) AS id, l.numero_ligne AS ligne, l.reference_compte AS referenceCompte, l.titulaire, l.code_isin AS codeIsin,
           l.symbole, l.libelle_titre AS libelleTitre, l.quantite, l.quantite_disponible AS quantiteDisponible, l.quantite_interne AS quantiteInterne,
           l.ecart_quantite AS ecart, l.statut, ct.numero AS compte, cd.libelle AS compteDepositaire, ti.code AS titre,
           CAST(rs.id AS INT) AS idSuspens
    FROM tenue.releve_externe_ligne l
    LEFT JOIN tenue.compte_titre ct ON ct.id = l.id_compte_titre
    LEFT JOIN tenue.compte_depositaire cd ON cd.id = l.id_compte_depositaire
    LEFT JOIN referentiel.titre ti ON ti.id = l.id_titre
    LEFT JOIN tenue.rapprochement_suspens rs ON rs.id_releve_externe_ligne = l.id
    WHERE l.id_releve_externe = @id
    ORDER BY CASE l.statut WHEN N'NON_IDENTIFIE' THEN 0 WHEN N'ECART' THEN 1 ELSE 2 END, l.numero_ligne`);
  const nombre = (v: unknown) => (v == null ? null : Number(v));
  return {
    releve: e.recordset[0],
    lignes: l.recordset.map((x) => ({
      ...x, quantite: nombre(x.quantite), quantiteDisponible: nombre(x.quantiteDisponible), quantiteInterne: nombre(x.quantiteInterne), ecart: nombre(x.ecart),
    })),
    ...(await synthese(ex, id)),
  };
}

/**
 * Rapprochement : un suspens ouvert par écart d'un compte client ; les écarts au niveau d'un compte du dépositaire
 * (positions cumulées) restent sur le relevé (Q-69). Les lignes non identifiées lèvent ALR-075.
 */
export async function rapprocher(tx: sql.Transaction, auteur: Auteur, id: number) {
  if (auteur.id == null) throw new ErreurMetier(403, 'ACCES_REFUSE', 'Utilisateur inconnu.');
  const e = await requete(tx).input('id', sql.BigInt, id).query(`
    SELECT reference, statut FROM tenue.releve_externe WITH (UPDLOCK, HOLDLOCK) WHERE id = @id AND source = N'DEPOSITAIRE'`);
  const releve = e.recordset[0] as { reference: string; statut: string } | undefined;
  if (!releve) throw new ErreurMetier(404, 'RELEVE_INCONNU', 'Relevé introuvable.');
  if (releve.statut !== 'RECU') throw new ErreurMetier(409, 'RELEVE_DEJA_RAPPROCHE', 'Ce relevé est déjà rapproché ou annulé.');
  const s = await requete(tx).input('id', sql.BigInt, id).input('ref', sql.NVarChar(64), releve.reference).input('u', sql.BigInt, auteur.id)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      INSERT INTO tenue.rapprochement_suspens (origine, id_releve_externe, id_releve_externe_ligne, id_compte_titre, id_titre, ecart_quantite,
                                               reference_source, statut, cree_par)
      SELECT N'RELEVE_EXTERNE', l.id_releve_externe, l.id, l.id_compte_titre, l.id_titre, l.ecart_quantite, @ref, N'OUVERT', @auteur
      FROM tenue.releve_externe_ligne l
      WHERE l.id_releve_externe = @id AND l.statut = N'ECART' AND l.id_compte_titre IS NOT NULL;
      DECLARE @suspens INT = @@ROWCOUNT;
      UPDATE tenue.releve_externe SET statut = N'RAPPROCHE', rapproche_par = @u, rapproche_le = SYSUTCDATETIME(),
             modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @id;
      SELECT @suspens AS suspens`);
  const suspens = Number(s.recordset[0]!.suspens);
  const bilan = await synthese(tx, id);
  if (bilan.nonIdentifies > 0) {
    await declencher(tx, 'ALR-075', {
      idUtilisateur: auteur.id, idConnexion: auteur.idConnexion, refus: 'LIGNE_NON_IDENTIFIEE',
      message: `Relevé ${releve.reference} : ${bilan.nonIdentifies} ligne(s) du dépositaire sans contrepartie interne (compte ou titre inconnu).`,
      contexte: { releve: releve.reference, lignes: bilan.nonIdentifies },
    });
  }
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'RELEVE_RAPPROCHE', entite: 'tenue.releve_externe', idEntite: id, idConnexion: auteur.idConnexion,
    detail: { releve: releve.reference, suspens, ...bilan },
  });
  return { id, reference: releve.reference, suspens, ...bilan };
}

/** Dépositaires proposés pour un relevé : les sociétés actives (le dépositaire central y figure). */
export async function depositaires(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, code, raison_sociale AS raisonSociale, sigle FROM referentiel.societe
    WHERE actif = 1 AND code <> N'BEKO' ORDER BY raison_sociale`);
  return r.recordset as { id: number; code: string; raisonSociale: string; sigle: string | null }[];
}
