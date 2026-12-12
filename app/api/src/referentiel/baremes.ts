import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier } from '../erreurs.js';
import type { Auteur } from '../noyau/auteur.js';
import { dateSql } from '../noyau/calendrier.js';
import { auditer, historiser } from '../securite/depot.js';
import { inserer } from './ecriture.js';

/**
 * Barèmes tarifaires (EXF-290, EXF-137, RGM-080 à RGM-082). Pour une commission et un niveau (standard, ou groupe de clients),
 * une version est l'ensemble des tranches qui partagent une date d'effet. Un changement de taux crée une version datée
 * d'aujourd'hui ou plus tard et clôt la précédente la veille : le passé ne se réécrit jamais, une facture régénérée
 * relit le taux de son époque. Le barème du compte (niveau COMPTE) se tiendra sur la fiche du compte.
 */
const TABLE = 'referentiel.bareme_frais';

export const PERIODICITES = ['A_L_EXECUTION', 'MENSUELLE', 'TRIMESTRIELLE', 'SEMESTRIELLE', 'ANNUELLE'] as const;
export type Periodicite = (typeof PERIODICITES)[number];

export type Tranche = {
  montantMin: number | null;
  montantMax: number | null;
  taux: number | null;
  frais: number | null;
  fraisMin: number | null;
  fraisMax: number | null;
};

type Version = { dateDebut: string; dateFin: string | null; periodicite: Periodicite | null; tranches: Tranche[] };

const nombre = (v: unknown) => (v == null ? null : Number(v));

/** Cible d'un barème : le niveau standard (idGroupe null) ou un groupe de clients. */
const cible = (idGroupe: number | null) =>
  idGroupe == null ? `b.niveau = N'STANDARD'` : `b.niveau = N'GROUPE' AND b.id_groupe_client = @g`;

async function lignes(ex: Executant, idGroupe: number | null, idTypeCommission: number | null = null) {
  const r = await requete(ex).input('g', sql.BigInt, idGroupe).input('t', sql.BigInt, idTypeCommission).query(`
    SELECT CAST(b.id_type_commission AS INT) AS id_type_commission, b.date_debut, b.date_fin, b.periodicite,
           b.montant_min, b.montant_max, b.taux, b.frais, b.frais_min, b.frais_max
    FROM referentiel.bareme_frais b
    WHERE ${cible(idGroupe)} AND (@t IS NULL OR b.id_type_commission = @t)
    ORDER BY b.id_type_commission, b.date_debut DESC, COALESCE(b.montant_min, -1)`);
  const versions = new Map<number, Version[]>();
  for (const l of r.recordset) {
    const id = l.id_type_commission as number;
    const debut = dateSql(l.date_debut as Date);
    const liste = versions.get(id) ?? [];
    let v = liste.find((x) => x.dateDebut === debut);
    if (!v) {
      v = { dateDebut: debut, dateFin: l.date_fin ? dateSql(l.date_fin as Date) : null, periodicite: l.periodicite as Periodicite | null, tranches: [] };
      liste.push(v);
      versions.set(id, liste);
    }
    v.tranches.push({
      montantMin: nombre(l.montant_min), montantMax: nombre(l.montant_max), taux: nombre(l.taux),
      frais: nombre(l.frais), fraisMin: nombre(l.frais_min), fraisMax: nombre(l.frais_max),
    });
  }
  return versions;
}

const enVigueur = (versions: Version[], jour: string) =>
  versions.find((v) => v.dateDebut <= jour && (v.dateFin == null || v.dateFin >= jour)) ?? null;

/** Barème d'un niveau à une date : version en vigueur, versions programmées et passées ; pour un groupe, le standard qui s'appliquerait. */
export async function listerBaremes(ex: Executant, idGroupe: number | null, jour: string) {
  if (idGroupe != null) {
    const g = await requete(ex).input('g', sql.BigInt, idGroupe).query(`SELECT 1 AS ok FROM referentiel.groupe_client WHERE id = @g`);
    if (!g.recordset.length) throw new ErreurMetier(404, 'GROUPE_INCONNU', 'Groupe introuvable.');
  }
  const types = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, code, libelle, mode_calcul, actif FROM referentiel.type_commission ORDER BY actif DESC, libelle`);
  const propres = await lignes(ex, idGroupe);
  const standard = idGroupe == null ? null : await lignes(ex, null);
  return types.recordset.map((t) => {
    const versions = propres.get(t.id as number) ?? [];
    return {
      id: t.id as number, code: t.code as string, libelle: t.libelle as string, modeCalcul: t.mode_calcul as string, actif: Boolean(t.actif),
      enVigueur: enVigueur(versions, jour),
      aVenir: versions.filter((v) => v.dateDebut > jour).reverse(),
      passees: versions.filter((v) => v.dateFin != null && v.dateFin < jour),
      standard: standard ? enVigueur(standard.get(t.id as number) ?? [], jour) : null,
    };
  });
}

function controlerTranches(mode: string, tranches: Tranche[]) {
  for (const t of tranches) {
    const aTaux = t.taux != null;
    const aFrais = t.frais != null;
    if (mode === 'TAUX' && (!aTaux || aFrais)) throw new ErreurMetier(400, 'MODE_CALCUL', 'Cette commission se calcule en taux : saisissez un taux, sans forfait.');
    if (mode === 'FRAIS' && (!aFrais || aTaux)) throw new ErreurMetier(400, 'MODE_CALCUL', 'Cette commission est un forfait : saisissez un montant, sans taux.');
    if (mode === 'TAUX_OU_FRAIS' && aTaux === aFrais) throw new ErreurMetier(400, 'MODE_CALCUL', 'Saisissez soit un taux, soit un forfait, pour chaque tranche.');
    if (t.fraisMin != null && t.fraisMax != null && t.fraisMin > t.fraisMax) {
      throw new ErreurMetier(400, 'MINIMUM_SUPERIEUR', 'Le minimum de frais dépasse le maximum.');
    }
  }
  if (tranches.length < 2) return;
  const triees = [...tranches].sort((a, b) => (a.montantMin ?? 0) - (b.montantMin ?? 0));
  const premier = triees[0]!.montantMin ?? 0;
  const continues = premier === 0 && triees.every((t, i) => {
    const suivante = triees[i + 1];
    if (t.montantMax != null && t.montantMax <= (t.montantMin ?? 0)) return false;
    return suivante ? t.montantMax === suivante.montantMin : t.montantMax == null;
  });
  if (!continues) {
    throw new ErreurMetier(400, 'TRANCHES_DISCONTINUES', 'Les tranches partent de 0, se suivent sans trou ni chevauchement, et la dernière est ouverte.');
  }
}

async function exigerSansVersionPosterieure(tx: sql.Transaction, idGroupe: number | null, idType: number, dateDebut: string) {
  const r = await requete(tx).input('g', sql.BigInt, idGroupe).input('t', sql.BigInt, idType).input('d', sql.Date, dateDebut).query(`
    SELECT MAX(b.date_debut) AS d FROM referentiel.bareme_frais b WITH (UPDLOCK, HOLDLOCK)
    WHERE ${cible(idGroupe)} AND b.id_type_commission = @t AND b.date_debut >= @d`);
  if (r.recordset[0]!.d) {
    throw new ErreurMetier(409, 'VERSION_POSTERIEURE', `Une version prend effet le ${dateSql(r.recordset[0]!.d as Date)} : annulez-la avant d’en programmer une autre.`);
  }
}

/** Ferme la version en cours la veille de `dateDebut` ; renvoie les lignes closes pour l'historique. */
async function clore(tx: sql.Transaction, auteur: Auteur, idGroupe: number | null, idType: number, dateDebut: string) {
  const r = await requete(tx).input('g', sql.BigInt, idGroupe).input('t', sql.BigInt, idType).input('d', sql.Date, dateDebut)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE b SET date_fin = DATEADD(DAY, -1, @d), modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      OUTPUT CAST(inserted.id AS INT) AS id, deleted.date_fin AS avant, inserted.date_fin AS apres
      FROM referentiel.bareme_frais b
      WHERE ${cible(idGroupe)} AND b.id_type_commission = @t AND b.date_debut < @d AND (b.date_fin IS NULL OR b.date_fin >= @d)`);
  return r.recordset as { id: number; avant: Date | null; apres: Date }[];
}

export type SaisieVersion = {
  idGroupe: number | null;
  idTypeCommission: number;
  dateDebut: string;
  periodicite: Periodicite;
  /** Vide : la commission cesse de s'appliquer à ce niveau (pour un groupe, le standard reprend). */
  tranches: Tranche[];
};

export async function programmerVersion(tx: sql.Transaction, auteur: Auteur, s: SaisieVersion, aujourdhui: string) {
  if (s.dateDebut < aujourdhui) {
    throw new ErreurMetier(400, 'DATE_PASSEE', 'Un barème prend effet aujourd’hui ou plus tard : le passé reste au taux de son époque (RGM-082).');
  }
  const t = await requete(tx).input('t', sql.BigInt, s.idTypeCommission).query(`SELECT code, mode_calcul, actif FROM referentiel.type_commission WHERE id = @t`);
  if (!t.recordset.length) throw new ErreurMetier(404, 'COMMISSION_INCONNUE', 'Commission inconnue.');
  const { code, mode_calcul: mode } = t.recordset[0]! as { code: string; mode_calcul: string };
  if (s.idGroupe != null) {
    const g = await requete(tx).input('g', sql.BigInt, s.idGroupe).query(`SELECT 1 AS ok FROM referentiel.groupe_client WHERE id = @g`);
    if (!g.recordset.length) throw new ErreurMetier(404, 'GROUPE_INCONNU', 'Groupe introuvable.');
  }
  controlerTranches(mode, s.tranches);
  await exigerSansVersionPosterieure(tx, s.idGroupe, s.idTypeCommission, s.dateDebut);
  const closes = await clore(tx, auteur, s.idGroupe, s.idTypeCommission, s.dateDebut);
  if (!s.tranches.length && !closes.length) throw new ErreurMetier(409, 'RIEN_A_ARRETER', 'Aucun barème en vigueur à arrêter à ce niveau.');

  const ids: number[] = [];
  for (const tr of s.tranches) {
    ids.push(await inserer(tx, TABLE, {
      niveau: s.idGroupe == null ? 'STANDARD' : 'GROUPE', id_groupe_client: s.idGroupe, id_type_commission: s.idTypeCommission,
      montant_min: tr.montantMin, montant_max: tr.montantMax, taux: tr.taux, frais: tr.frais, frais_min: tr.fraisMin, frais_max: tr.fraisMax,
      periodicite: s.periodicite, date_debut: s.dateDebut, date_fin: null, statut: 'ACTIF',
    }, auteur));
  }
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: s.tranches.length ? 'BAREME_VERSION_PROGRAMMEE' : 'BAREME_ARRETE', entite: TABLE,
    idEntite: ids[0] ?? closes[0]!.id, idConnexion: auteur.idConnexion,
    detail: { commission: code, idGroupe: s.idGroupe, dateDebut: s.dateDebut, tranches: s.tranches },
  });
  for (const c of closes) {
    await historiser(tx, idEv, TABLE, c.id, { date_fin: c.avant ? dateSql(c.avant) : null }, { date_fin: dateSql(c.apres) });
  }
  for (const [i, id] of ids.entries()) await historiser(tx, idEv, TABLE, id, {}, { ...s.tranches[i], date_debut: s.dateDebut });
}

/** Annule ce qui est programmé à `dateEffet` (une version à venir, ou un arrêt) et rouvre la version qui la précédait. */
export async function annulerProgrammation(tx: sql.Transaction, auteur: Auteur, idGroupe: number | null, idType: number, dateEffet: string, aujourdhui: string) {
  if (dateEffet <= aujourdhui) throw new ErreurMetier(409, 'DEJA_EN_VIGUEUR', 'Cette version a pris effet : elle ne s’annule plus.');
  const apres = await requete(tx).input('g', sql.BigInt, idGroupe).input('t', sql.BigInt, idType).input('d', sql.Date, dateEffet).query(`
    SELECT COUNT(*) AS n FROM referentiel.bareme_frais b WITH (UPDLOCK, HOLDLOCK)
    WHERE ${cible(idGroupe)} AND b.id_type_commission = @t AND b.date_debut > @d`);
  if (apres.recordset[0]!.n) throw new ErreurMetier(409, 'VERSION_POSTERIEURE', 'Annulez d’abord la version programmée après celle-ci.');
  const supprimees = await requete(tx).input('g', sql.BigInt, idGroupe).input('t', sql.BigInt, idType).input('d', sql.Date, dateEffet).query(`
    DELETE b OUTPUT CAST(deleted.id AS INT) AS id, deleted.taux, deleted.frais, deleted.montant_min, deleted.montant_max
    FROM referentiel.bareme_frais b
    WHERE ${cible(idGroupe)} AND b.id_type_commission = @t AND b.date_debut = @d`);
  const rouvertes = await requete(tx).input('g', sql.BigInt, idGroupe).input('t', sql.BigInt, idType).input('d', sql.Date, dateEffet)
    .input('auteur', sql.NVarChar(128), auteur.login).query(`
      UPDATE b SET date_fin = NULL, modifie_le = SYSUTCDATETIME(), modifie_par = @auteur
      OUTPUT CAST(inserted.id AS INT) AS id, deleted.date_fin AS avant
      FROM referentiel.bareme_frais b
      WHERE ${cible(idGroupe)} AND b.id_type_commission = @t AND b.date_fin = DATEADD(DAY, -1, @d)`);
  if (!supprimees.recordset.length && !rouvertes.recordset.length) {
    throw new ErreurMetier(404, 'RIEN_A_ANNULER', 'Rien n’est programmé à cette date.');
  }
  const idEv = await auditer(tx, {
    idUtilisateur: auteur.id, action: 'BAREME_PROGRAMMATION_ANNULEE', entite: TABLE,
    idEntite: (supprimees.recordset[0] ?? rouvertes.recordset[0])!.id as number, idConnexion: auteur.idConnexion,
    detail: { idTypeCommission: idType, idGroupe, dateEffet },
  });
  for (const l of supprimees.recordset) {
    await historiser(tx, idEv, TABLE, l.id as number, { taux: nombre(l.taux), frais: nombre(l.frais), date_debut: dateEffet }, {});
  }
  for (const l of rouvertes.recordset) {
    await historiser(tx, idEv, TABLE, l.id as number, { date_fin: dateSql(l.avant as Date) }, { date_fin: null });
  }
}
