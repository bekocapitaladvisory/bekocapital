import { requete, sql, type Executant } from '../db.js';
import { documentCompte } from '../editions/documentsCompte.js';
import { tauxTva } from '../marche/frais.js';
import { jourDe } from '../noyau/calendrier.js';
import { CLASSES_ACTIFS, classeActif, valoriserPositions } from './photographie.js';
import type { Lecteur } from './visibilite.js';

/**
 * Espace client à 360° d'un compte (EXF-125 à EXF-133) : indicateurs de tête, caractéristiques, indicateurs du compte
 * espèces, répartition par classe d'actifs et lignes valorisées, barème applicable. Les ordres, transactions et
 * factures du compte se lisent par leurs listes, filtrées sur le compte.
 */

/** Commissions résumées dans les caractéristiques du compte (EXF-127) ; l'onglet Barème les donne toutes. */
const TAUX_CARACTERISTIQUES = { courtage: 'COM_COURTAGE_ACTION', droitGarde: 'COM_CONSERVATION', gestionMandat: 'COM_GSM' } as const;

const arrondi = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export async function syntheseCompte(ex: Executant, l: Lecteur, idCompte: number) {
  const aujourdhui = jourDe(new Date());
  const doc = await documentCompte(ex, null, l, idCompte, 'AVIS_OUVERTURE', aujourdhui);

  const r = await requete(ex).input('id', sql.BigInt, idCompte).query(`
    SELECT g.libelle AS groupe
    FROM tenue.compte_titre ct
    LEFT JOIN referentiel.client c ON c.id = ct.id_client
    LEFT JOIN referentiel.groupe_client g ON g.id = COALESCE(ct.id_groupe_client, c.id_groupe_client)
    WHERE ct.id = @id;
    SELECT ISNULL(SUM(se.solde), 0) AS solde, ISNULL(SUM(se.montant_disponible), 0) AS disponible,
           ISNULL(SUM(se.montant_bloque), 0) AS bloque,
           ISNULL(SUM(CASE WHEN ce.decouvert_autorise = 1 THEN ISNULL(ce.montant_decouvert, 0) ELSE 0 END), 0) AS decouvert,
           ISNULL((SELECT SUM(b.montant_bloque) FROM tenue.blocage_especes b
                   JOIN tenue.compte_especes x ON x.id = b.id_compte_especes
                   WHERE x.id_compte_titre = @id AND b.actif = 1 AND b.type_origine = N'NANTISSEMENT'), 0) AS nanti
    FROM tenue.compte_especes ce
    LEFT JOIN tenue.solde_especes se ON se.id_compte_especes = ce.id
    WHERE ce.id_compte_titre = @id;
    SELECT ty.sens_especes AS sens, ISNULL(SUM(o.montant_net), 0) AS montant
    FROM tenue.operation o JOIN referentiel.type_operation ty ON ty.id = o.id_type_operation
    WHERE o.id_compte_titre = @id AND o.statut IN (N'EN_ATTENTE', N'REJETEE') AND ty.sens_especes IN (N'CREDIT', N'DEBIT')
    GROUP BY ty.sens_especes;`);
  const [entete, soldes, attente] = r.recordsets as Record<string, unknown>[][];
  const s = soldes![0]!;
  const enAttente = (sens: string) => Number(attente!.find((x) => x.sens === sens)?.montant ?? 0);
  const nanti = Number(s.nanti);
  const especes = {
    solde: Number(s.solde),
    disponible: Number(s.disponible),
    creditEnAttente: enAttente('CREDIT'),
    debitEnAttente: enAttente('DEBIT'),
    bloque: Number(s.bloque) - nanti,
    nanti,
    provision: Number(s.disponible) + Number(s.decouvert),
  };

  const positions = await valoriserPositions(ex, aujourdhui, idCompte);
  const titres = new Map<number, { code: string; libelle: string; isin: string | null; typeTitre: string }>();
  if (positions.length) {
    const t = await requete(ex).input('ids', sql.NVarChar(sql.MAX), positions.map((x) => x.idTitre).join(',')).query(`
      SELECT CAST(id AS INT) AS id, code, libelle, code_isin AS isin, type_titre AS typeTitre FROM referentiel.titre
      WHERE id IN (SELECT CAST(value AS BIGINT) FROM STRING_SPLIT(@ids, ','))`);
    for (const x of t.recordset) titres.set(x.id, x);
  }
  const lignes = positions.map((p) => {
    const t = titres.get(p.idTitre)!;
    const cout = p.coutAcquisition ?? (p.cmp == null ? null : p.cmp * p.quantite);
    return {
      idTitre: p.idTitre, code: t.code, libelle: t.libelle, isin: t.isin, typeTitre: t.typeTitre, classe: classeActif(t.typeTitre),
      quantite: p.quantite, nantie: p.nantie, cmp: p.cmp, cours: p.cours, source: p.source, interets: p.interets,
      valorisation: p.valorisation, cout, plusValue: cout == null ? null : arrondi(p.valorisation - p.interets - cout),
    };
  });
  const valorisationTitres = arrondi(lignes.reduce((t, x) => t + x.valorisation, 0));
  const avecCout = lignes.filter((x) => x.cout != null && x.cout > 0);
  const cout = avecCout.reduce((t, x) => t + x.cout!, 0);
  const plusValue = avecCout.reduce((t, x) => t + x.plusValue!, 0);
  const global = valorisationTitres + especes.solde;

  const repartition = [
    ...CLASSES_ACTIFS.map(([code, libelle]) => ({ code, libelle, valorisation: arrondi(lignes.filter((x) => x.classe === code).reduce((t, x) => t + x.valorisation, 0)) })),
    { code: 'ESPECES', libelle: 'Espèces', valorisation: arrondi(especes.solde) },
  ].filter((x) => x.valorisation !== 0).map((x) => ({ ...x, poids: global ? arrondi((x.valorisation / global) * 100, 2) : 0 }));

  const tarif = (code: string) => {
    const t = doc.tarifs.find((x) => x.code === code);
    if (!t) return null;
    return { taux: t.tranches.length === 1 ? t.tranches[0]!.taux : null, tranches: t.tranches.length, niveau: t.niveau };
  };

  return {
    date: aujourdhui,
    indicateurs: {
      soldeEspeces: especes.solde,
      valorisationTitres,
      valorisationGlobale: arrondi(global),
      plusValue: arrondi(plusValue),
      performance: cout ? arrondi((plusValue / cout) * 100, 2) : null,
      devise: doc.compte.devise,
      profil: doc.profil?.profil ?? doc.mandat.profil ?? null,
      dateProfil: doc.profil?.dateEvaluation ?? null,
    },
    caracteristiques: {
      dateOuverture: doc.compte.dateOuverture,
      typeCompte: doc.compte.typeCompte,
      nature: doc.compte.categorie,
      modeGestion: doc.compte.modeGestionLibelle ?? doc.compte.modeGestion,
      nationalite: doc.titulaire.nationalite,
      groupe: (entete![0]?.groupe as string | null) ?? null,
      courtage: tarif(TAUX_CARACTERISTIQUES.courtage),
      droitGarde: tarif(TAUX_CARACTERISTIQUES.droitGarde),
      gestionMandat: tarif(TAUX_CARACTERISTIQUES.gestionMandat),
      tva: await tauxTva(ex, aujourdhui),
    },
    especes,
    repartition,
    lignes,
    bareme: doc.tarifs,
  };
}

export type SyntheseCompte = Awaited<ReturnType<typeof syntheseCompte>>;
