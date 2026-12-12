import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { dateSql } from '../noyau/calendrier.js';
import { auditer, historiser } from '../securite/depot.js';
import { calculerEcheancier, reconstituer, type Caracteristiques, type CorrectionEcheance, type LigneEcheancier } from './amortissement.js';

/**
 * Tableau d'amortissement d'une obligation (RGM-083, EXF-297 à EXF-299, EXD-026, RGM-142 à RGM-144) : calculé à partir
 * de la fiche, corrigé si besoin avec un motif, enregistré en brouillon, puis validé par une autre personne (Q-19).
 * La version validée précédente passe à « remplacé ». Dès que le titre a des porteurs ou des échéances traitées,
 * une nouvelle version part du tableau validé et les échéances traitées y restent identiques.
 */
const ENTETE = 'referentiel.titre_tableau_amortissement';

type Ligne = LigneEcheancier & { id: number; rembourse: boolean; utilisee: boolean };

async function lireCaracteristiques(ex: Executant, idTitre: number, verrou = false) {
  const r = await requete(ex).input('id', sql.BigInt, idTitre).query(`
    SELECT t.code, t.type_titre, t.valeur_nominale, o.mode_amortissement, o.periodicite, o.base_calcul_interets,
           o.base_generation_tableau, o.nombre_periodes, o.nombre_differes, o.type_differe, o.repartition_amortissement,
           o.taux_brut, o.date_jouissance, o.date_echeance, o.montant_emis, o.type_coupon,
           CASE WHEN EXISTS (SELECT 1 FROM tenue.position p WHERE p.id_titre = t.id AND p.quantite > 0) THEN 1 ELSE 0 END AS porteurs
    FROM referentiel.titre t ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
    LEFT JOIN referentiel.titre_obligataire o ON o.id_titre = t.id
    WHERE t.id = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  const t = r.recordset[0]!;
  if (t.type_titre !== 'OBL') throw new ErreurMetier(400, 'PAS_UNE_OBLIGATION', 'Seule une obligation a un tableau d’amortissement.');
  const nombre = (v: unknown) => (v === null ? null : Number(v));
  return {
    code: t.code as string,
    porteurs: Boolean(t.porteurs),
    baseGeneration: t.base_generation_tableau as string | null,
    caracteristiques: {
      modeAmortissement: t.mode_amortissement,
      periodicite: t.periodicite,
      baseCalcul: t.base_calcul_interets,
      nombrePeriodes: t.nombre_periodes,
      nombreDifferes: t.nombre_differes,
      typeDiffere: t.type_differe,
      repartition: t.repartition_amortissement,
      tauxBrut: nombre(t.taux_brut),
      dateJouissance: t.date_jouissance ? dateSql(t.date_jouissance) : null,
      dateFin: t.date_echeance ? dateSql(t.date_echeance) : null,
      montantEmis: nombre(t.montant_emis),
      valeurNominale: nombre(t.valeur_nominale),
      typeCoupon: t.type_coupon,
    } as Partial<Caracteristiques>,
  };
}

const enQuantite = (c: Partial<Caracteristiques>) =>
  c.modeAmortissement === 'CTI' || (c.modeAmortissement === 'ACS' && c.repartition === 'QUANTITE');

const ligneDepuis = (e: Record<string, unknown>): Ligne => ({
  id: Number(e.id),
  numero: Number(e.numero),
  dateEcheance: dateSql(e.date_echeance as Date),
  typePeriode: (e.type_periode as LigneEcheancier['typePeriode'] | null) ?? 'NORMALE',
  nombreTitres: Number(e.nombre_titres ?? 0),
  titresAmortis: Number(e.titres_amortis ?? 0),
  valeurNominale: Number(e.valeur_nominale ?? 0),
  capitalDebut: Number(e.capital_debut ?? 0),
  interets: Number(e.interets ?? 0),
  interetsCapitalises: Number(e.interets_capitalises ?? 0),
  capitalRembourse: Number(e.capital_rembourse ?? 0),
  annuite: Number(e.annuite ?? 0),
  capitalRestant: Number(e.capital_restant ?? 0),
  amortissement: Number(e.nombre_titres) ? Math.round((Number(e.capital_rembourse ?? 0) / Number(e.nombre_titres)) * 1e6) / 1e6 : 0,
  rembourse: Boolean(e.rembourse),
  utilisee: Boolean(e.utilisee),
});

const UTILISEE = `CASE WHEN EXISTS (SELECT 1 FROM tenue.evenement_valeur v WHERE v.id_echeance = e.id) THEN 1 ELSE 0 END AS utilisee`;

/** Versions du tableau d'un titre, de la plus récente à la plus ancienne, avec leurs échéances. */
export async function listerTableaux(ex: Executant, idTitre: number) {
  const r = await requete(ex).input('id', sql.BigInt, idTitre).query(`
    SELECT CAST(a.id AS INT) AS id, a.version, a.statut, a.mode_amortissement AS modeAmortissement, a.base_generation AS baseGeneration,
           a.motif, a.genere_par, ug.login AS generePar, uv.login AS validePar, a.valide_le AS valideLe, a.cree_le AS creeLe,
           a.cree_par AS creePar, a.modifie_le AS modifieLe, a.modifie_par AS modifiePar
    FROM ${ENTETE} a
    LEFT JOIN securite.utilisateur ug ON ug.id = a.genere_par
    LEFT JOIN securite.utilisateur uv ON uv.id = a.valide_par
    WHERE a.id_titre = @id ORDER BY a.version DESC;
    SELECT e.*, ${UTILISEE}
    FROM referentiel.titre_echeancier e JOIN ${ENTETE} a ON a.id = e.id_tableau_amortissement
    WHERE a.id_titre = @id ORDER BY e.numero;`);
  const [entetes, lignes] = r.recordsets as Record<string, unknown>[][];
  return entetes!.map(({ genere_par: _g, ...a }) => ({
    ...a,
    echeances: lignes!.filter((l) => Number(l.id_tableau_amortissement) === a.id).map(ligneDepuis),
  }));
}

async function lignesValidees(ex: Executant, idTitre: number, verrou = false) {
  const r = await requete(ex).input('id', sql.BigInt, idTitre).query(`
    SELECT CAST(a.id AS INT) AS id_tableau, a.version, e.*, ${UTILISEE}
    FROM ${ENTETE} a ${verrou ? 'WITH (UPDLOCK, HOLDLOCK)' : ''}
    LEFT JOIN referentiel.titre_echeancier e ON e.id_tableau_amortissement = a.id
    WHERE a.id_titre = @id AND a.statut = N'VALIDE' ORDER BY e.numero`);
  if (!r.recordset.length) return null;
  const lignes = r.recordset.filter((l) => l.id !== null).map(ligneDepuis);
  return {
    idTableau: Number(r.recordset[0]!.id_tableau),
    version: Number(r.recordset[0]!.version),
    lignes,
    traitees: lignes.filter((l) => l.rembourse || l.utilisee),
  };
}

/**
 * Point de départ du bouton « Générer tableau d'amortissement » ; rien n'est enregistré. Sans porteur ni échéance
 * traitée, le tableau est calculé depuis la fiche. Sinon, la génération est refusée au profit d'une révision du
 * tableau validé, dont les échéances traitées sont figées (RGM-144).
 */
export async function calculerTableau(ex: Executant, idTitre: number) {
  const { caracteristiques: c, porteurs } = await lireCaracteristiques(ex, idTitre);
  const valide = await lignesValidees(ex, idTitre);
  if (valide && (porteurs || valide.traitees.length)) {
    return {
      mode: 'REVISION' as const,
      versionSource: valide.version,
      lignes: valide.lignes,
      figees: valide.traitees.map((l) => l.numero),
      alertes: [
        `${porteurs ? 'Le titre a des porteurs' : 'Des échéances ont été traitées'} : seule une nouvelle version du tableau validé (v${valide.version}) est possible ; les échéances traitées restent identiques (RGM-144).`,
      ],
    };
  }
  return { mode: 'GENERATION' as const, versionSource: null, lignes: calculerEcheancier(c as Caracteristiques), figees: [] as number[], alertes: [] as string[] };
}

async function ecrireLignes(tx: sql.Transaction, idTableau: number, lignes: (LigneEcheancier & { rembourse?: boolean })[], auteur: Auteur) {
  await requete(tx)
    .input('t', sql.BigInt, idTableau)
    .input('auteur', sql.NVarChar(128), auteur.login)
    .input('lignes', sql.NVarChar(sql.MAX), JSON.stringify(lignes)).query(`
      INSERT INTO referentiel.titre_echeancier (id_tableau_amortissement, numero, date_echeance, type_periode, nombre_titres, titres_amortis,
        valeur_nominale, capital_debut, interets, interets_capitalises, capital_rembourse, annuite, capital_restant, rembourse, cree_par)
      SELECT @t, numero, dateEcheance, typePeriode, nombreTitres, titresAmortis, valeurNominale, capitalDebut, interets,
             interetsCapitalises, capitalRembourse, annuite, capitalRestant, ISNULL(rembourse, 0), @auteur
      FROM OPENJSON(@lignes) WITH (
        numero INT, dateEcheance DATE, typePeriode NVARCHAR(32), nombreTitres DECIMAL(18, 6), titresAmortis DECIMAL(18, 6),
        valeurNominale DECIMAL(18, 6), capitalDebut DECIMAL(20, 4), interets DECIMAL(20, 4), interetsCapitalises DECIMAL(20, 4),
        capitalRembourse DECIMAL(20, 4), annuite DECIMAL(20, 4), capitalRestant DECIMAL(20, 4), rembourse BIT)`);
}

const identique = (a: LigneEcheancier, b: LigneEcheancier) =>
  a.dateEcheance === b.dateEcheance && a.interets === b.interets && a.interetsCapitalises === b.interetsCapitalises
  && a.capitalRembourse === b.capitalRembourse && a.titresAmortis === b.titresAmortis;

/** Les échéances traitées du tableau validé doivent se retrouver à l'identique, au même rang (RGM-144, ACC-031). */
function controlerFigees(traitees: Ligne[], lignes: LigneEcheancier[]) {
  const modifiees = traitees.filter((p) => {
    const n = lignes.find((l) => l.numero === p.numero);
    return !n || !identique(n, p);
  });
  if (modifiees.length) {
    throw new ErreurMetier(409, 'ECHEANCE_PAYEE_MODIFIEE', 'Ces échéances ont déjà été traitées et doivent rester identiques :',
      modifiees.map((l) => `n° ${l.numero} du ${l.dateEcheance}`));
  }
}

/**
 * Enregistre le tableau (calculé, éventuellement corrigé) comme brouillon ; un brouillon existant est remplacé.
 * Les colonnes dépendantes sont recalculées ici : le client ne transmet que les champs corrigeables. Toute correction,
 * comme tout remplacement d'un tableau validé, exige un motif (EXF-298, EXD-026).
 */
export async function enregistrerBrouillon(tx: sql.Transaction, auteur: Auteur, idTitre: number, saisies: CorrectionEcheance[], motif: string | null) {
  const { code, caracteristiques: c, porteurs, baseGeneration } = await lireCaracteristiques(tx, idTitre, true);
  if (!c.montantEmis || !c.valeurNominale || !c.dateJouissance) {
    throw new ErreurMetier(400, 'CARACTERISTIQUES_INCOMPLETES', 'Montant émis, valeur nominale et date de jouissance sont nécessaires.');
  }
  const valide = await lignesValidees(tx, idTitre, true);
  const revision = Boolean(valide && (porteurs || valide.traitees.length));
  let reference: LigneEcheancier[] = [];
  if (revision) reference = valide!.lignes;
  else {
    try {
      reference = calculerEcheancier(c as Caracteristiques);
    } catch {
      reference = [];
    }
  }
  const lignes = reconstituer(
    { dateJouissance: c.dateJouissance, montantEmis: c.montantEmis, valeurNominale: c.valeurNominale, dateFin: c.dateFin ?? null, quantite: enQuantite(c) },
    saisies.map((s, i) => ({ ...s, typePeriode: reference[i]?.typePeriode })),
  );
  if (valide) controlerFigees(valide.traitees, lignes);

  const corrections = lignes.length !== reference.length
    ? lignes.map((l) => l.numero)
    : lignes.filter((l, i) => !identique(l, reference[i]!) || l.valeurNominale !== reference[i]!.valeurNominale).map((l) => l.numero);
  const motifSaisi = motif?.trim() || null;
  if ((corrections.length || valide) && (!motifSaisi || motifSaisi.length < 10)) {
    throw new ErreurMetier(400, 'MOTIF_REQUIS', valide
      ? 'Un tableau validé existe : indiquez le motif de la nouvelle version (10 caractères au moins).'
      : 'Le tableau a été corrigé : indiquez le motif de la correction (10 caractères au moins).');
  }

  const existant = await requete(tx).input('id', sql.BigInt, idTitre).query(`
    SELECT CAST(id AS INT) AS id, version FROM ${ENTETE} WITH (UPDLOCK, HOLDLOCK) WHERE id_titre = @id AND statut = N'BROUILLON';
    SELECT ISNULL(MAX(version), 0) + 1 AS suivante FROM ${ENTETE} WHERE id_titre = @id;`);
  const [brouillons, suivante] = existant.recordsets as Record<string, unknown>[][];
  let idTableau: number;
  let version: number;
  const entete = { mode: c.modeAmortissement ?? null, base: baseGeneration, motif: motifSaisi };
  if (brouillons!.length) {
    idTableau = Number(brouillons![0]!.id);
    version = Number(brouillons![0]!.version);
    await requete(tx).input('t', sql.BigInt, idTableau).query(`DELETE FROM referentiel.titre_echeancier WHERE id_tableau_amortissement = @t`);
    await requete(tx)
      .input('t', sql.BigInt, idTableau).input('mode', sql.NVarChar(64), entete.mode).input('base', sql.NVarChar(32), entete.base)
      .input('motif', sql.NVarChar(500), entete.motif).input('u', sql.BigInt, auteur.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
        UPDATE ${ENTETE} SET mode_amortissement = @mode, base_generation = @base, motif = @motif, genere_par = @u,
               modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
        WHERE id = @t`);
  } else {
    version = Number(suivante![0]!.suivante);
    const r = await requete(tx)
      .input('id', sql.BigInt, idTitre).input('v', sql.Int, version).input('mode', sql.NVarChar(64), entete.mode)
      .input('base', sql.NVarChar(32), entete.base).input('motif', sql.NVarChar(500), entete.motif)
      .input('u', sql.BigInt, auteur.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
        INSERT INTO ${ENTETE} (id_titre, version, statut, mode_amortissement, base_generation, motif, genere_par, cree_par)
        OUTPUT inserted.id
        VALUES (@id, @v, N'BROUILLON', @mode, @base, @motif, @u, @auteur)`);
    idTableau = Number(r.recordset[0]!.id);
  }
  const figees = new Set(valide?.traitees.map((l) => l.numero));
  await ecrireLignes(tx, idTableau, lignes.map((l) => ({ ...l, rembourse: figees.has(l.numero) })), auteur);

  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'TABLEAU_AMORTISSEMENT_ENREGISTRE', entite: ENTETE, idEntite: idTableau, idConnexion: auteur.idConnexion,
    detail: { titre: code, version, echeances: lignes.length, revision, corrections, motif: entete.motif },
  });
  await historiser(tx, idEv, ENTETE, idTableau, {}, { version, statut: 'BROUILLON', echeances: lignes.length });
  return listerTableaux(tx, idTitre);
}

async function brouillon(tx: sql.Transaction, idTitre: number, idTableau: number) {
  const r = await requete(tx).input('t', sql.BigInt, idTableau).input('id', sql.BigInt, idTitre).query(`
    SELECT a.version, a.statut, a.genere_par, a.cree_par, a.modifie_par, t.code
    FROM ${ENTETE} a WITH (UPDLOCK, HOLDLOCK) JOIN referentiel.titre t ON t.id = a.id_titre
    WHERE a.id = @t AND a.id_titre = @id`);
  if (!r.recordset.length) throw new ErreurMetier(404, 'TABLEAU_INCONNU', 'Tableau d’amortissement introuvable.');
  const a = r.recordset[0]!;
  if (a.statut !== 'BROUILLON') throw new ErreurMetier(409, 'TABLEAU_NON_BROUILLON', 'Seul un brouillon peut être validé ou abandonné.');
  return a;
}

/** Validation par une autre personne que celle qui a généré ou corrigé le brouillon (Q-19, RGM-002). */
export async function validerTableau(tx: sql.Transaction, auteur: Auteur, idTitre: number, idTableau: number) {
  const a = await brouillon(tx, idTitre, idTableau);
  if (Number(a.genere_par) === auteur.id || [a.cree_par, a.modifie_par].includes(auteur.login)) {
    throw refusAlerte('ALR-011', new ErreurMetier(403, 'VALIDATION_INTERDITE', 'Le tableau doit être validé par une autre personne que celle qui l’a généré ou corrigé.'));
  }
  const precedent = await lignesValidees(tx, idTitre, true);
  if (precedent) {
    const nouvelles = (await requete(tx).input('t', sql.BigInt, idTableau)
      .query(`SELECT e.*, 0 AS utilisee FROM referentiel.titre_echeancier e WHERE e.id_tableau_amortissement = @t ORDER BY e.numero`))
      .recordset.map(ligneDepuis);
    // Une échéance a pu être traitée entre l'enregistrement du brouillon et sa validation.
    controlerFigees(precedent.traitees, nouvelles);
    if (precedent.traitees.length) {
      await requete(tx).input('t', sql.BigInt, idTableau).input('n', sql.NVarChar(sql.MAX), JSON.stringify(precedent.traitees.map((p) => p.numero))).query(`
        UPDATE referentiel.titre_echeancier SET rembourse = 1
        WHERE id_tableau_amortissement = @t AND numero IN (SELECT CAST(value AS INT) FROM OPENJSON(@n))`);
    }
    await requete(tx).input('p', sql.BigInt, precedent.idTableau).input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE ${ENTETE} SET statut = N'REMPLACE', modifie_le = SYSUTCDATETIME(), modifie_par = @auteur WHERE id = @p`);
  }
  await requete(tx).input('t', sql.BigInt, idTableau).input('u', sql.BigInt, auteur.id).input('auteur', sql.NVarChar(128), auteur.login).query(`
    UPDATE ${ENTETE} SET statut = N'VALIDE', valide_par = @u, valide_le = SYSUTCDATETIME(), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
    WHERE id = @t`);

  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'TABLEAU_AMORTISSEMENT_VALIDE', entite: ENTETE, idEntite: idTableau, idConnexion: auteur.idConnexion,
    detail: { titre: a.code, version: a.version, remplace: precedent?.version ?? null },
  });
  await historiser(tx, idEv, ENTETE, idTableau, { statut: 'BROUILLON' }, { statut: 'VALIDE' });
  if (precedent) await historiser(tx, idEv, ENTETE, precedent.idTableau, { statut: 'VALIDE' }, { statut: 'REMPLACE' });
  return listerTableaux(tx, idTitre);
}

/** Abandon d'un brouillon : ses lignes et son en-tête sont supprimés, l'abandon reste au journal d'audit. */
export async function abandonnerBrouillon(tx: sql.Transaction, auteur: Auteur, idTitre: number, idTableau: number) {
  const a = await brouillon(tx, idTitre, idTableau);
  await requete(tx).input('t', sql.BigInt, idTableau).query(`
    DELETE FROM referentiel.titre_echeancier WHERE id_tableau_amortissement = @t;
    DELETE FROM ${ENTETE} WHERE id = @t;`);
  await auditer(tx, {
    idUtilisateur: auteur.id, action: 'TABLEAU_AMORTISSEMENT_ABANDONNE', entite: ENTETE, idEntite: idTableau, idConnexion: auteur.idConnexion,
    detail: { titre: a.code, version: a.version },
  });
  return listerTableaux(tx, idTitre);
}
