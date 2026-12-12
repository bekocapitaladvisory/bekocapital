import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import { arrondiFcfa } from '../tenue/fiscalite.js';

/**
 * Frais d'une négociation en bourse (RGM-080, RGM-115 à RGM-119), prélevés à l'exécution sur le montant de la
 * transaction (cours × quantité, hors coupon couru). Le barème du compte prime sur celui de son groupe, qui prime sur le
 * standard ; une ligne à zéro exonère. Sur une obligation de la BVMAC, le courtage BVMAC de 0,30 % s'ajoute au courtage
 * de la société (décision BEKO du 2 décembre 2026, Q-11). La TVA porte sur la somme des commissions.
 */

/** DCU : frais du dépositaire central, reversés par la société. */
export type NatureFrais = 'COURTAGE' | 'COURTAGE_BVMAC' | 'TVA' | 'COMMISSION' | 'DCU';

export interface LigneFrais {
  nature: NatureFrais;
  idTypeCommission: number | null;
  libelle: string;
  base: number;
  /** En pourcentage. */
  taux: number | null;
  montant: number;
}

export interface Frais {
  lignes: LigneFrais[];
  /** Courtage de la société, hors taxe. */
  commission: number;
  /** Courtage BVMAC, hors taxe. */
  commissionMarche: number;
  tva: number;
  total: number;
}

export interface TitreNegocie {
  typeTitre: string;
  /** Libellé du marché du titre : la BVMAC se reconnaît à son nom tant que BEKO n'a pas codé ses marchés. */
  marche: string | null;
}

const COMMISSION_SOCIETE: Record<string, string> = { ACT: 'COM_COURTAGE_ACTION', OBL: 'COM_COURTAGE_OBLIGATION' };
const COMMISSION_BVMAC = 'COM_BRVM_OBLIGATION';

export const estBvmac = (marche: string | null) => /BVMAC/i.test(marche ?? '');

/** Commission d'un barème à une date, pour une assiette : niveau compte, sinon groupe, sinon standard ; null si aucun. */
async function commission(ex: Executant, code: string, idCompteTitre: number, base: number, date: string) {
  const r = await requete(ex)
    .input('code', sql.NVarChar(64), code)
    .input('ct', sql.BigInt, idCompteTitre)
    .input('base', sql.Decimal(18, 4), base)
    .input('d', sql.Date, date).query(`
      SELECT TOP (1) CAST(tc.id AS INT) AS id, tc.libelle, b.taux, b.frais, b.frais_min AS fraisMin, b.frais_max AS fraisMax
      FROM referentiel.type_commission tc
      JOIN referentiel.bareme_frais b ON b.id_type_commission = tc.id
      JOIN tenue.compte_titre ct ON ct.id = @ct
      WHERE tc.code = @code AND tc.actif = 1 AND b.statut = N'ACTIF'
        AND b.date_debut <= @d AND (b.date_fin IS NULL OR b.date_fin >= @d)
        AND (b.montant_min IS NULL OR b.montant_min <= @base) AND (b.montant_max IS NULL OR b.montant_max > @base)
        AND ((b.niveau = N'COMPTE' AND b.id_compte_titre = ct.id)
             OR (b.niveau = N'GROUPE' AND b.id_groupe_client = ct.id_groupe_client)
             OR b.niveau = N'STANDARD')
      ORDER BY CASE b.niveau WHEN N'COMPTE' THEN 0 WHEN N'GROUPE' THEN 1 ELSE 2 END, b.date_debut DESC`);
  const b = r.recordset[0] as { id: number; libelle: string; taux: number | null; frais: number | null; fraisMin: number | null; fraisMax: number | null } | undefined;
  if (!b) return null;
  const taux = b.taux == null ? null : Number(b.taux);
  let montant = taux != null ? (base * taux) / 100 : Number(b.frais ?? 0);
  if (montant > 0 && b.fraisMin != null) montant = Math.max(montant, Number(b.fraisMin));
  if (b.fraisMax != null) montant = Math.min(montant, Number(b.fraisMax));
  return { idTypeCommission: b.id, libelle: b.libelle, taux, montant: arrondiFcfa(montant) };
}

export async function tauxTva(ex: Executant, date: string) {
  const r = await requete(ex).input('d', sql.Date, date).query(`
    SELECT TOP (1) taux FROM referentiel.taux_fiscal
    WHERE code_taxe = N'TVA' AND id_type_operation IS NULL AND type_titre IS NULL
      AND date_debut <= @d AND (date_fin IS NULL OR date_fin >= @d)
    ORDER BY date_debut DESC`);
  return r.recordset.length ? Number(r.recordset[0]!.taux) : 0;
}

/** Commission de souscription au marché primaire (RGM-114) : BTA, OTA ou action, sur le montant de la souscription. */
const COMMISSION_SOUSCRIPTION: Record<string, string> = { BON: 'COM_COURTAGE_BTA', OBL: 'COM_COURTAGE_OAT', ACT: 'COM_COURTAGE_ACTION' };

/**
 * Une commission du barème (niveau compte, groupe puis standard ; tranche selon l'assiette) et sa TVA. Sans barème
 * applicable, refus ALR-087.
 */
export async function fraisCommission(
  ex: Executant, p: { code: string; idCompteTitre: number; base: number; date: string; quoi: string },
): Promise<Frais> {
  const c = await commission(ex, p.code, p.idCompteTitre, p.base, p.date);
  if (!c) {
    throw refusAlerte('ALR-087', new ErreurMetier(409, 'BAREME_ABSENT',
      `Aucun barème (${p.code}) ne s’applique à ${p.quoi} au ${p.date} : complétez le barème dans Paramètres SDB.`));
  }
  const lignes: LigneFrais[] = c.montant > 0 ? [{ nature: 'COURTAGE', ...c, base: p.base }] : [];
  const taux = c.montant > 0 ? await tauxTva(ex, p.date) : 0;
  const tva = arrondiFcfa((c.montant * taux) / 100);
  if (tva > 0) lignes.push({ nature: 'TVA', idTypeCommission: null, libelle: 'TVA sur commissions', base: c.montant, taux, montant: tva });
  return { lignes, commission: c.montant, commissionMarche: 0, tva, total: c.montant + tva };
}

export const fraisSouscription = (ex: Executant, p: { idCompteTitre: number; typeTitre: string; base: number; date: string }) => {
  const code = COMMISSION_SOUSCRIPTION[p.typeTitre];
  if (!code) throw new ErreurMetier(400, 'TITRE_NON_SOUSCRIPTIBLE', 'Seuls les actions, obligations et bons du Trésor se souscrivent.');
  return fraisCommission(ex, { code, idCompteTitre: p.idCompteTitre, base: p.base, date: p.date, quoi: 'cette souscription' });
};

/**
 * Courtage hors bourse (EXF-171, EXF-173 à EXF-175) : barème de la société selon le type de titre ; au marché
 * monétaire, barème BTA ou OTA. Null : aucun courtage pour ce type de titre.
 */
const COMMISSION_HORS_BOURSE: Record<string, string> = { ACT: 'COM_COURTAGE_ACTION', OBL: 'COM_COURTAGE_OBLIGATION', BON: 'COM_COURTAGE_BTA' };
const COMMISSION_MONETAIRE: Record<string, string> = { BON: 'COM_COURTAGE_BTA', OBL: 'COM_COURTAGE_OAT' };
export const codeCommissionHorsBourse = (typeTitre: string, monetaire = false) =>
  (monetaire ? COMMISSION_MONETAIRE : COMMISSION_HORS_BOURSE)[typeTitre] ?? null;

export async function fraisNegociation(
  ex: Executant, p: { idCompteTitre: number; titre: TitreNegocie; base: number; date: string },
): Promise<Frais> {
  const lignes: LigneFrais[] = [];
  const code = COMMISSION_SOCIETE[p.titre.typeTitre];
  const societe = code ? await commission(ex, code, p.idCompteTitre, p.base, p.date) : null;
  if (code && !societe) {
    throw refusAlerte('ALR-087', new ErreurMetier(409, 'BAREME_ABSENT',
      `Aucun barème de courtage (${code}) ne s’applique à ce compte au ${p.date} : la grille de BEKO vaut à partir du jour ` +
      'd’ouverture de l’application ; sinon, complétez le barème dans Paramètres SDB.'));
  }
  if (societe && societe.montant > 0) lignes.push({ nature: 'COURTAGE', ...societe, base: p.base });
  const marche = p.titre.typeTitre === 'OBL' && estBvmac(p.titre.marche)
    ? await commission(ex, COMMISSION_BVMAC, p.idCompteTitre, p.base, p.date)
    : null;
  if (marche && marche.montant > 0) lignes.push({ nature: 'COURTAGE_BVMAC', ...marche, base: p.base });

  const commissions = lignes.reduce((s, l) => s + l.montant, 0);
  const taux = commissions > 0 ? await tauxTva(ex, p.date) : 0;
  const tva = arrondiFcfa((commissions * taux) / 100);
  if (tva > 0) lignes.push({ nature: 'TVA', idTypeCommission: null, libelle: 'TVA sur commissions', base: commissions, taux, montant: tva });
  return {
    lignes,
    commission: societe?.montant ?? 0,
    commissionMarche: marche?.montant ?? 0,
    tva,
    total: commissions + tva,
  };
}
