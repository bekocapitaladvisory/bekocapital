import { requete, sql, type Executant } from '../db.js';
import { ErreurMetier, refusAlerte } from '../erreurs.js';
import { prochainJourOuvre } from '../noyau/calendrier.js';
import { jour } from '../portefeuille/lecture.js';
import { echeancesObligations } from '../portefeuille/sdb.js';
import { couponCouru, JOURS_REGLEMENT, type Obligation } from '../portefeuille/valorisation.js';
import { joursFeries } from '../tenue/seance.js';

/** Titres qui se négocient par ordre de bourse : actions et obligations cotées. */
export const TYPES_NEGOCIABLES = ['ACT', 'OBL'];

export interface TitreNegociable {
  id: number;
  code: string;
  libelle: string;
  typeTitre: string;
  marche: string | null;
  dernierCours: number | null;
  dateCours: string | null;
  obligation: Obligation | null;
}

export async function seanceOuverte(ex: Executant) {
  const r = await requete(ex).query(`
    SELECT CAST(id AS INT) AS id, ${jour('date_seance', 'dateSeance')} FROM tenue.seance WHERE statut = N'OUVERTE'`);
  const s = r.recordset[0] as { id: number; dateSeance: string } | undefined;
  if (!s) {
    throw refusAlerte('ALR-007', new ErreurMetier(409, 'SEANCE_FERMEE', 'Aucune séance n’est ouverte : aucun ordre ni aucune exécution ne peut être enregistré (RGM-015).'));
  }
  return s;
}

/**
 * Titre négociable à une date : actif, coté, action ou obligation, non échu (ALR-038). Dernier cours validé jusqu'à
 * cette date ; pour une obligation, ses taux et son tableau validé, de quoi calculer le coupon couru.
 */
export async function lireTitreNegociable(ex: Executant, idTitre: number, date: string): Promise<TitreNegociable> {
  const r = await requete(ex).input('t', sql.BigInt, idTitre).input('d', sql.Date, date).query(`
    SELECT CAST(ti.id AS INT) AS id, ti.code, ti.libelle, ti.type_titre AS typeTitre, ti.est_cote AS estCote, ti.statut,
           ti.valeur_nominale AS valeurNominale, m.libelle AS marche,
           CASE WHEN ti.date_fin < @d OR ob.date_echeance < @d OR ob.echue = 1 THEN 1 ELSE 0 END AS echu,
           ob.mode_amortissement AS modeAmortissement, ob.type_marche AS typeMarche, ob.periodicite, ob.taux_net AS tauxNet,
           ob.taux_ircm AS tauxIrcm, ${jour('ob.date_jouissance', 'dateJouissance')},
           dc.cours_cloture AS dernierCours, dc.dateCours
    FROM referentiel.titre ti
    LEFT JOIN referentiel.marche m ON m.id = ti.id_marche
    LEFT JOIN referentiel.titre_obligataire ob ON ob.id_titre = ti.id
    OUTER APPLY (SELECT TOP (1) co.cours_cloture, ${jour('s.date_seance', 'dateCours')}
                 FROM referentiel.cours_titre co JOIN tenue.seance s ON s.id = co.id_seance
                 WHERE co.id_titre = ti.id AND co.valide = 1 AND co.cours_cloture > 0 AND s.date_seance <= @d
                 ORDER BY s.date_seance DESC) dc
    WHERE ti.id = @t`);
  const t = r.recordset[0];
  if (!t) throw new ErreurMetier(404, 'TITRE_INCONNU', 'Titre introuvable.');
  if (!TYPES_NEGOCIABLES.includes(t.typeTitre as string) || !t.estCote) {
    throw new ErreurMetier(400, 'TITRE_NON_NEGOCIABLE', `${t.code as string} n’est pas une action ou une obligation cotée : il ne se négocie pas par ordre de bourse.`);
  }
  if (t.statut !== 'ACTIF' || t.echu) {
    throw refusAlerte('ALR-038', new ErreurMetier(409, 'TITRE_INDISPONIBLE', `${t.code as string} est échu ou n’est plus actif : il ne se négocie plus.`));
  }
  const obligation: Obligation | null = t.typeTitre === 'OBL'
    ? {
      valeurNominale: Number(t.valeurNominale ?? 0), modeAmortissement: t.modeAmortissement, typeMarche: t.typeMarche,
      periodicite: t.periodicite, tauxNet: t.tauxNet == null ? null : Number(t.tauxNet), tauxIrcm: t.tauxIrcm == null ? null : Number(t.tauxIrcm),
      dateJouissance: t.dateJouissance, echeances: (await echeancesObligations(ex, [t.id as number])).get(t.id as number) ?? [],
    }
    : null;
  return {
    id: t.id, code: t.code, libelle: t.libelle, typeTitre: t.typeTitre, marche: t.marche ?? null,
    dernierCours: t.dernierCours == null ? null : Number(t.dernierCours), dateCours: t.dateCours ?? null, obligation,
  };
}

/** Date de règlement-livraison : trois jours ouvrés après la négociation, comme Atlantis. */
export async function dateReglement(ex: Executant, date: string) {
  const feries = new Set((await joursFeries(ex, date)).keys());
  let d = date;
  for (let i = 0; i < JOURS_REGLEMENT; i++) d = prochainJourOuvre(d, feries);
  return d;
}

/** Coupon couru par titre à la date de négociation (zéro pour une action), compté jusqu'au règlement. */
export async function couponParTitre(ex: Executant, t: TitreNegociable, date: string) {
  if (!t.obligation) return 0;
  return couponCouru(t.obligation, date, await dateReglement(ex, date));
}
