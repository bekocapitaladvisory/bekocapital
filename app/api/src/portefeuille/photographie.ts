import { requete, sql, type Executant } from '../db.js';
import { prochainJourOuvre } from '../noyau/calendrier.js';
import { joursFeries } from '../tenue/seance.js';
import { jour } from './lecture.js';
import { COLONNES_PRIX, DERNIERS_PRIX, echeancesObligations, prix, type SourceCours } from './sdb.js';
import { couponCouru, JOURS_REGLEMENT, nominalAmorti, type Obligation } from './valorisation.js';

/**
 * Photographie des positions et des soldes à la clôture de séance (RGM-016, CNF-004) : un état arrêté à une séance
 * clôturée se lit dans tenue.snapshot_*, pour être réédité à l'identique quoi qu'il arrive ensuite aux positions.
 * Valorisation du portefeuille SDB (EXF-117) : dernier cours validé au jour ou prix théorique validé plus récent
 * (RGM-073), à défaut prix de souscription ou nominal restant ; coupon couru des obligations arrondi compte par compte, comme Atlantis.
 */
export interface PositionValorisee {
  idCompteTitre: number;
  idTitre: number;
  quantite: number;
  disponible: number;
  nantie: number;
  cmp: number | null;
  coutAcquisition: number | null;
  cours: number;
  source: SourceCours;
  interets: number;
  valorisation: number;
}

const arrondi = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

/** Classes d'actifs des relevés et de l'espace client : familles de types de titre. */
export const CLASSES_ACTIFS: [code: string, libelle: string, types: string[]][] = [
  ['ACTIONS', 'Actions et droits', ['ACT', 'DRO']],
  ['OBLIGATIONS', 'Obligations', ['OBL']],
  ['BONS', 'Bons', ['BON']],
  ['AUTRES', 'Autres titres', []],
];
export const classeActif = (typeTitre: string) => CLASSES_ACTIFS.find(([, , t]) => t.includes(typeTitre))?.[0] ?? 'AUTRES';

/**
 * Colonnes du titre `ti` (et de son volet obligataire `ob`) dont la valorisation a besoin ; la requête joint aussi
 * DERNIERS_PRIX au jour @jour et fournit idCompteTitre, idTitre, quantite, disponible, nantie, cmp, coutAcquisition.
 * Fonction et non constante : sdb.ts, tenue/seance.ts et ce module s'importent en boucle.
 */
export const colonnesValorisation = () => `
           ti.type_titre AS typeTitre, ti.est_cote AS estCote, ti.valeur_nominale AS valeurNominale,
           ti.cours_souscription AS coursSouscription, ob.mode_amortissement AS modeAmortissement, ob.type_marche AS typeMarche,
           ob.periodicite, ob.taux_net AS tauxNet, ob.taux_ircm AS tauxIrcm, ${jour('ob.date_jouissance', 'dateJouissance')},
           ${COLONNES_PRIX}`;

/** Positions non nulles valorisées au jour donné ; tous les comptes, ou un seul. */
export async function valoriserPositions(ex: Executant, aujourdhui: string, idCompteTitre: number | null = null): Promise<PositionValorisee[]> {
  const r = await requete(ex).input('jour', sql.Date, aujourdhui).input('ct', sql.BigInt, idCompteTitre).query(`
    SELECT CAST(po.id_compte_titre AS INT) AS idCompteTitre, CAST(po.id_titre AS INT) AS idTitre, po.quantite,
           po.quantite_disponible AS disponible, po.quantite_nantie AS nantie, po.cmp, po.cout_acquisition AS coutAcquisition,
           ${colonnesValorisation()}
    FROM tenue.position po
    JOIN referentiel.titre ti ON ti.id = po.id_titre
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    ${DERNIERS_PRIX('@jour')}
    WHERE po.quantite <> 0 AND (@ct IS NULL OR po.id_compte_titre = @ct)
    ORDER BY po.id_compte_titre, po.id_titre`);
  return valoriserLignes(ex, aujourdhui, r.recordset);
}

/** Valorise au jour donné des lignes lues avec colonnesValorisation(), quelle que soit la source des quantités. */
export async function valoriserLignes(ex: Executant, aujourdhui: string, lignes: Record<string, unknown>[]): Promise<PositionValorisee[]> {
  const brutes = lignes as (Record<string, unknown> & { idCompteTitre: number; idTitre: number; typeTitre: string })[];
  if (!brutes.length) return [];

  const echeances = await echeancesObligations(ex, [...new Set(brutes.filter((l) => l.typeTitre === 'OBL').map((l) => l.idTitre))]);
  let reglement = aujourdhui;
  const feries = new Set((await joursFeries(ex, aujourdhui)).keys());
  for (let i = 0; i < JOURS_REGLEMENT; i++) reglement = prochainJourOuvre(reglement, feries);

  const num = (v: unknown) => (v == null ? null : Number(v));
  return brutes.map((l) => {
    const valeurNominale = num(l.valeurNominale);
    const obligation: Obligation | null = l.typeTitre === 'OBL'
      ? {
        valeurNominale: valeurNominale ?? 0, modeAmortissement: l.modeAmortissement as string | null, typeMarche: l.typeMarche as string | null,
        periodicite: l.periodicite as string | null, tauxNet: num(l.tauxNet), tauxIrcm: num(l.tauxIrcm),
        dateJouissance: l.dateJouissance as string | null, echeances: echeances.get(l.idTitre) ?? [],
      }
      : null;
    const nominal = obligation ? nominalAmorti(obligation, aujourdhui) : valeurNominale;
    const { cours, source } = prix({
      typeTitre: l.typeTitre, valeurNominale, estCote: Boolean(l.estCote), dernierCours: num(l.dernierCours), coursSouscription: num(l.coursSouscription),
      dateCours: l.dateCours as string | null, prixTheorique: num(l.prixTheorique), dateTheorique: l.dateTheorique as string | null,
    }, nominal ?? 0);
    const quantite = Number(l.quantite);
    const interets = obligation ? Math.round(quantite * couponCouru(obligation, aujourdhui, reglement)) : 0;
    return {
      idCompteTitre: l.idCompteTitre, idTitre: l.idTitre, quantite, disponible: Number(l.disponible), nantie: Number(l.nantie),
      cmp: num(l.cmp), coutAcquisition: num(l.coutAcquisition), cours, source, interets,
      valorisation: arrondi(quantite * cours + interets),
    };
  });
}

/** Photographie de la séance qui se clôture ; une séance rouverte puis clôturée à nouveau est photographiée à nouveau. */
export async function photographierSeance(tx: sql.Transaction, idSeance: number, dateSeance: string) {
  await oublierPhotographie(tx, idSeance);
  const positions = await valoriserPositions(tx, dateSeance);
  const lignes = JSON.stringify(positions.map((p) => ({
    ct: p.idCompteTitre, t: p.idTitre, q: p.quantite, d: p.disponible, n: p.nantie, cmp: p.cmp, cout: p.coutAcquisition,
    cours: p.cours, val: p.valorisation, int: p.interets,
  })));
  const r = await requete(tx).input('s', sql.BigInt, idSeance).input('lignes', sql.NVarChar(sql.MAX), lignes).query(`
    INSERT INTO tenue.snapshot_position (id_seance, id_compte_titre, id_titre, quantite, quantite_disponible, quantite_nantie,
                                         cmp, cout_acquisition, cours, valorisation, interets_courus)
    SELECT @s, j.ct, j.t, j.q, j.d, j.n, j.cmp, j.cout, j.cours, j.val, j.int
    FROM OPENJSON(@lignes) WITH (ct BIGINT, t BIGINT, q DECIMAL(18, 6), d DECIMAL(18, 6), n DECIMAL(18, 6), cmp DECIMAL(18, 6),
                                 cout DECIMAL(18, 4), cours DECIMAL(18, 6), val DECIMAL(20, 4), [int] DECIMAL(18, 4)) j;
    INSERT INTO tenue.snapshot_especes (id_seance, id_compte_especes, solde, montant_disponible)
    SELECT @s, se.id_compte_especes, se.solde, se.montant_disponible FROM tenue.solde_especes se;
    SELECT @@ROWCOUNT AS especes`);
  return { positions: positions.length, especes: Number(r.recordset[0]?.especes ?? 0) };
}

export async function oublierPhotographie(tx: sql.Transaction, idSeance: number) {
  await requete(tx).input('s', sql.BigInt, idSeance).query(`
    DELETE FROM tenue.snapshot_position WHERE id_seance = @s;
    DELETE FROM tenue.snapshot_especes WHERE id_seance = @s;`);
}

/** La séance a-t-elle sa photographie ? Les séances clôturées avant sa mise en service n'en ont pas. */
export async function seancePhotographiee(ex: Executant, idSeance: number) {
  const r = await requete(ex).input('s', sql.BigInt, idSeance).query(`
    SELECT CAST(IIF(EXISTS (SELECT 1 FROM tenue.snapshot_position WHERE id_seance = @s)
                    OR EXISTS (SELECT 1 FROM tenue.snapshot_especes WHERE id_seance = @s), 1, 0) AS BIT) AS ok`);
  return Boolean(r.recordset[0]?.ok);
}
