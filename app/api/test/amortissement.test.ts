import { describe, expect, it } from 'vitest';
import { ajouterMois, calculerEcheancier, reconstituer, type Caracteristiques, type LigneEcheancier } from '../src/referentiel/amortissement.js';
import { ErreurMetier } from '../src/erreurs.js';

/** Base commune des critères d'acceptation ACC-023 à ACC-028. */
const base: Caracteristiques = {
  modeAmortissement: 'IFN', periodicite: 'ANN', baseCalcul: '30_360', nombrePeriodes: 5, nombreDifferes: 0, typeDiffere: 'PARTIEL',
  tauxBrut: 7, dateJouissance: '2026-01-15', dateFin: '2031-01-15', montantEmis: 10_000_000_000, valeurNominale: 10_000,
};
const codeErreur = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof ErreurMetier) return e.code;
    throw e;
  }
  return 'AUCUNE_ERREUR';
};
const colonne = (l: LigneEcheancier[], c: keyof LigneEcheancier) => l.map((x) => x[c]);
const somme = (l: LigneEcheancier[], c: 'interets' | 'capitalRembourse' | 'annuite' | 'interetsCapitalises') => l.reduce((s, x) => s + x[c], 0);
const saisiesDe = (l: LigneEcheancier[]) => l.map(({ dateEcheance, interets, interetsCapitalises, capitalRembourse, titresAmortis, valeurNominale, typePeriode }) =>
  ({ dateEcheance, interets, interetsCapitalises, capitalRembourse, titresAmortis, valeurNominale, typePeriode }));

describe('tableau d’amortissement : critères d’acceptation ACC-023 à ACC-029', () => {
  it('ACC-023 (et ACC-021) : in fine', () => {
    const l = calculerEcheancier(base);
    expect(colonne(l, 'interets')).toEqual(Array(5).fill(700_000_000));
    expect(colonne(l, 'capitalRembourse')).toEqual([0, 0, 0, 0, 10_000_000_000]);
    expect(l[4]).toMatchObject({ annuite: 10_700_000_000, capitalRestant: 0, titresAmortis: 1_000_000 });
    expect(somme(l, 'interets')).toBe(3_500_000_000);
    expect(somme(l, 'annuite')).toBe(13_500_000_000);
    expect(colonne(l, 'typePeriode')).toEqual(Array(5).fill('NORMALE'));
    expect(colonne(l, 'dateEcheance')).toEqual(['2027-01-15', '2028-01-15', '2029-01-15', '2030-01-15', '2031-01-15']);
  });

  it('ACC-024 : amortissement constant sur la valeur nominale', () => {
    const l = calculerEcheancier({ ...base, modeAmortissement: 'CCA' });
    expect(colonne(l, 'valeurNominale')).toEqual([10_000, 8_000, 6_000, 4_000, 2_000]);
    expect(colonne(l, 'capitalRembourse')).toEqual(Array(5).fill(2_000_000_000));
    expect(colonne(l, 'annuite')).toEqual([2_700_000_000, 2_560_000_000, 2_420_000_000, 2_280_000_000, 2_140_000_000]);
    expect(colonne(l, 'nombreTitres')).toEqual(Array(5).fill(1_000_000));
    expect(colonne(l, 'amortissement')).toEqual(Array(5).fill(2_000));
    expect(somme(l, 'interets')).toBe(2_100_000_000);
  });

  it('ACC-025 : amortissement constant, 1 différé partiel', () => {
    const l = calculerEcheancier({ ...base, modeAmortissement: 'CCA', nombreDifferes: 1 });
    expect(colonne(l, 'typePeriode')).toEqual(['DIFFERE_PARTIEL', 'NORMALE', 'NORMALE', 'NORMALE', 'NORMALE']);
    expect(colonne(l, 'capitalRembourse')).toEqual([0, 2_500_000_000, 2_500_000_000, 2_500_000_000, 2_500_000_000]);
    expect(colonne(l, 'annuite')).toEqual([700_000_000, 3_200_000_000, 3_025_000_000, 2_850_000_000, 2_675_000_000]);
    expect(somme(l, 'interets')).toBe(2_450_000_000);
  });

  it('ACC-026 : annuités constantes', () => {
    const l = calculerEcheancier({ ...base, modeAmortissement: 'ACS', repartition: 'NOMINAL' });
    expect(colonne(l, 'interets')).toEqual([700_000_000, 578_276_514, 448_032_384, 308_671_165, 159_554_660]);
    expect(colonne(l, 'capitalRembourse')).toEqual([1_738_906_944, 1_860_630_430, 1_990_874_560, 2_130_235_779, 2_279_352_287]);
    expect(colonne(l, 'annuite')).toEqual([2_438_906_944, 2_438_906_944, 2_438_906_944, 2_438_906_944, 2_438_906_947]);
    expect(somme(l, 'interets')).toBe(2_194_534_723);
    expect(colonne(l, 'nombreTitres')).toEqual(Array(5).fill(1_000_000));
  });

  it('ACC-027 : annuités constantes, 1 différé partiel', () => {
    const l = calculerEcheancier({ ...base, modeAmortissement: 'ACS', repartition: 'NOMINAL', nombreDifferes: 1 });
    expect(colonne(l, 'annuite')).toEqual([700_000_000, 2_952_281_167, 2_952_281_167, 2_952_281_167, 2_952_281_165]);
    expect(colonne(l, 'capitalRestant')).toEqual([10_000_000_000, 7_747_718_833, 5_337_777_984, 2_759_141_276, 0]);
    expect(somme(l, 'interets')).toBe(2_509_124_666);
  });

  it('ACC-028 : annuités constantes, 1 différé total', () => {
    const l = calculerEcheancier({ ...base, modeAmortissement: 'ACS', repartition: 'NOMINAL', nombreDifferes: 1, typeDiffere: 'TOTAL' });
    expect(l[0]).toMatchObject({ typePeriode: 'DIFFERE_TOTAL', interets: 700_000_000, interetsCapitalises: 700_000_000, annuite: 0, capitalRestant: 10_700_000_000 });
    expect(colonne(l, 'interets')).toEqual([700_000_000, 749_000_000, 580_304_141, 399_799_571, 206_659_682]);
    expect(colonne(l, 'capitalRembourse')).toEqual([0, 2_409_940_848, 2_578_636_707, 2_759_141_277, 2_952_281_168]);
    expect(colonne(l, 'annuite')).toEqual([0, 3_158_940_848, 3_158_940_848, 3_158_940_848, 3_158_940_850]);
    expect(somme(l, 'capitalRembourse')).toBe(10_700_000_000);
    expect(somme(l, 'interets')).toBe(2_635_763_394);
    expect(l[1]!.valeurNominale).toBe(10_700); // valeur nominale de référence relevée d'autant (RGM-137)
  });

  it('ACC-029 : mode quantité, 45 410 titres sur 3 échéances', () => {
    const l = calculerEcheancier({ ...base, modeAmortissement: 'CTI', nombrePeriodes: 3, dateFin: '2029-01-15', montantEmis: 454_100_000 });
    expect(colonne(l, 'titresAmortis')).toEqual([15_136, 15_136, 15_138]);
    expect(colonne(l, 'nombreTitres')).toEqual([45_410, 30_274, 15_138]);
    expect(colonne(l, 'valeurNominale')).toEqual([10_000, 10_000, 10_000]);
    expect(somme(l, 'capitalRembourse')).toBe(454_100_000);
  });

  it('annuités constantes réparties sur la quantité : titres entiers, reliquat reporté', () => {
    const l = calculerEcheancier({ ...base, modeAmortissement: 'ACS', repartition: 'QUANTITE' });
    expect(l.every((x) => Number.isInteger(x.titresAmortis) && x.capitalRembourse === x.titresAmortis * 10_000)).toBe(true);
    expect(l.reduce((s, x) => s + x.titresAmortis, 0)).toBe(1_000_000);
    expect(l.slice(0, 4).every((x) => Math.abs(x.annuite - 2_438_906_944) < 10_000)).toBe(true);
  });
});

describe('tableau d’amortissement : règles RGM-132 à RGM-143', () => {
  it('bases Exact : jours réels de la période / base', () => {
    const semestre = { ...base, periodicite: 'SEM', nombrePeriodes: 2, tauxBrut: 6.5, dateJouissance: '2023-08-16', dateFin: '2024-08-16', montantEmis: 7_000_000_000 };
    expect(colonne(calculerEcheancier({ ...semestre, baseCalcul: 'EXACT_365' }), 'interets')).toEqual([229_369_863, 226_876_712]); // 184 et 182 jours
    expect(colonne(calculerEcheancier({ ...semestre, baseCalcul: 'EXACT_360' }), 'interets')).toEqual([232_555_556, 230_027_778]);
    expect(colonne(calculerEcheancier({ ...semestre, baseCalcul: '30_360' }), 'interets')).toEqual([227_500_000, 227_500_000]);
  });

  it('zéro-coupon sans intérêts ; dates en fin de mois', () => {
    expect(calculerEcheancier({ ...base, typeCoupon: 'ZERO_COUPON' }).every((x) => x.interets === 0)).toBe(true);
    expect(ajouterMois('2024-01-31', 1)).toBe('2024-02-29');
    expect(ajouterMois('2023-11-30', 3)).toBe('2024-02-29');
  });

  it('in fine : différé forcé à 0, différé total refusé (RGM-143)', () => {
    expect(calculerEcheancier({ ...base, nombreDifferes: 2 }).every((x) => x.typePeriode === 'NORMALE')).toBe(true);
    expect(codeErreur(() => calculerEcheancier({ ...base, nombreDifferes: 2, typeDiffere: 'TOTAL' }))).toBe('DIFFERE_TOTAL_IN_FINE');
  });

  it('refuse des caractéristiques incomplètes ou incohérentes', () => {
    expect(codeErreur(() => calculerEcheancier({ ...base, tauxBrut: null as unknown as number }))).toBe('CARACTERISTIQUES_INCOMPLETES');
    expect(codeErreur(() => calculerEcheancier({ ...base, baseCalcul: null as unknown as string }))).toBe('CARACTERISTIQUES_INCOMPLETES');
    expect(codeErreur(() => calculerEcheancier({ ...base, modeAmortissement: 'CCA', nombreDifferes: 5 }))).toBe('PERIODES_INCOHERENTES');
    expect(codeErreur(() => calculerEcheancier({ ...base, montantEmis: 10_005_000 + 0.5 }))).toBe('NOMBRE_TITRES_NON_ENTIER');
    expect(codeErreur(() => calculerEcheancier({ ...base, periodicite: 'BIM' }))).toBe('PERIODICITE_NON_GEREE');
    expect(codeErreur(() => calculerEcheancier({ ...base, dateFin: '2031-01-16' }))).toBe('DATE_FIN_INCOHERENTE');
  });
});

describe('tableau d’amortissement : corrections (EXF-298, RGM-142)', () => {
  const cca = { ...base, modeAmortissement: 'CCA' };
  const contexte = { ...cca, quantite: false };

  it('recalcule les colonnes dépendantes d’un tableau corrigé', () => {
    const saisies = saisiesDe(calculerEcheancier(cca));
    saisies[0]!.interets = 650_000_000;
    const l = reconstituer(contexte, saisies);
    expect(l[0]!.annuite).toBe(2_650_000_000);
    expect(l.at(-1)!.capitalRestant).toBe(0);
  });

  it('ACC-030 : un déséquilibre est refusé, avec l’échéance en cause', () => {
    const saisies = saisiesDe(calculerEcheancier(cca)).map((s, i) => (i === 4 ? { ...s, capitalRembourse: 1_000_000_000 } : s));
    try {
      reconstituer(contexte, saisies);
      expect.unreachable();
    } catch (e) {
      expect((e as ErreurMetier).code).toBe('TABLEAU_INCOHERENT');
      expect((e as ErreurMetier).details).toEqual([expect.stringContaining('Échéance 5 : le capital restant doit être nul')]);
    }
    expect(codeErreur(() => reconstituer(contexte, saisiesDe(calculerEcheancier(cca)).map((s, i) => (i === 2 ? { ...s, dateEcheance: '2027-01-01' } : s)))))
      .toBe('TABLEAU_INCOHERENT');
    expect(codeErreur(() => reconstituer(contexte, saisiesDe(calculerEcheancier(cca)).map((s, i) => (i === 4 ? { ...s, dateEcheance: '2031-02-15' } : s)))))
      .toBe('TABLEAU_INCOHERENT');
  });

  it('mode quantité : les titres amortis doivent totaliser les titres émis', () => {
    const cti = { ...cca, modeAmortissement: 'CTI' };
    const saisies = saisiesDe(calculerEcheancier(cti)).map((s, i) => (i === 0 ? { ...s, titresAmortis: 199_999 } : s));
    expect(codeErreur(() => reconstituer({ ...cti, quantite: true }, saisies))).toBe('TABLEAU_INCOHERENT');
  });

  it('différé total : Σ capital remboursé = montant émis + Σ intérêts capitalisés', () => {
    const acs = { ...base, modeAmortissement: 'ACS', repartition: 'NOMINAL', nombreDifferes: 1, typeDiffere: 'TOTAL' };
    const l = reconstituer({ ...acs, quantite: false }, saisiesDe(calculerEcheancier(acs)));
    expect(l[0]!.typePeriode).toBe('DIFFERE_TOTAL');
    expect(l.at(-1)!.capitalRestant).toBe(0);
  });
});
