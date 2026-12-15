import { describe, expect, it } from 'vitest';
import { prix } from '../src/portefeuille/sdb.js';
import { couponCouru, nominalAmorti, type Obligation } from '../src/portefeuille/valorisation.js';

/** OTA monétaire de 10 000 à 6 % net, coupon annuel, deux échéances ; chacune porte le nominal de la période qu'elle clôt. */
const ota: Obligation = {
  valeurNominale: 10_000, modeAmortissement: 'IFN', typeMarche: 'MARCHE_MONETAIRE', periodicite: 'ANN', tauxNet: 6, tauxIrcm: 0,
  dateJouissance: '2026-01-01',
  echeances: [{ date: '2027-01-01', nominal: 10_000 }, { date: '2028-01-01', nominal: 10_000 }],
};

describe('valorisation d’une obligation, règles d’Atlantis', () => {
  it('coupon couru au prorata des jours de la période, depuis la jouissance puis depuis la dernière échéance', () => {
    expect(couponCouru(ota, '2026-07-02', '2026-07-07')).toBeCloseTo((600 * 182) / 365, 6);
    expect(couponCouru(ota, '2027-04-02', '2027-04-07')).toBeCloseTo((600 * 91) / 365, 6);
  });

  it('le marché financier compte jusqu’à la date de règlement ; l’impôt est retenu', () => {
    const financier = { ...ota, typeMarche: 'MARCHE_FINANCIER', tauxIrcm: 16.5 };
    expect(couponCouru(financier, '2026-07-02', '2026-07-07')).toBeCloseTo(((600 * 187) / 365) * 0.835, 6);
  });

  it('le nombre de jours ne dépasse pas la période ; sans taux ou sans échéance, rien ne court', () => {
    expect(couponCouru(ota, '2026-12-31', '2027-06-30')).toBeCloseTo((600 * 364) / 365, 6);
    expect(couponCouru({ ...ota, tauxNet: null }, '2026-07-02', '2026-07-07')).toBe(0);
    expect(couponCouru({ ...ota, echeances: [] }, '2026-07-02', '2026-07-07')).toBe(0);
  });

  it('seuls l’in fine et le capital constant réduisent le nominal ; le jour de l’échéance, `apres` donne le suivant', () => {
    const cca = { ...ota, modeAmortissement: 'CCA', echeances: [{ date: '2027-01-01', nominal: 10_000 }, { date: '2028-01-01', nominal: 5_000 }] };
    expect(nominalAmorti(cca, '2027-06-01')).toBe(5_000);
    expect(nominalAmorti(cca, '2027-01-01')).toBe(10_000);
    expect(nominalAmorti(cca, '2027-01-01', true)).toBe(5_000);
    expect(nominalAmorti({ ...cca, modeAmortissement: 'ACS' }, '2027-06-01')).toBe(10_000);
  });
});

describe('hiérarchie des prix de valorisation (RGM-073)', () => {
  const obl = { typeTitre: 'OBL', valeurNominale: 10_000, estCote: true, coursSouscription: null };

  it('le cours validé de la séance l’emporte sur le prix théorique de la même séance', () => {
    expect(prix({ ...obl, dernierCours: 9_950, dateCours: '2026-12-14', prixTheorique: 9_800, dateTheorique: '2026-12-14' }, 10_000))
      .toEqual({ cours: 9_950, source: 'COURS' });
  });

  it('à défaut de cours plus récent, le prix théorique validé ; à défaut, le nominal restant', () => {
    expect(prix({ ...obl, dernierCours: 9_950, dateCours: '2026-11-13', prixTheorique: 9_800, dateTheorique: '2026-12-14' }, 10_000))
      .toEqual({ cours: 9_800, source: 'THEORIQUE' });
    expect(prix({ ...obl, estCote: false, dernierCours: null, prixTheorique: 9_800, dateTheorique: '2026-12-14' }, 6_000))
      .toEqual({ cours: 9_800, source: 'THEORIQUE' });
    expect(prix({ ...obl, dernierCours: 9_950, dateCours: '2026-12-14', prixTheorique: 9_800, dateTheorique: '2026-11-13' }, 10_000).source)
      .toBe('COURS');
    expect(prix({ ...obl, estCote: false, dernierCours: null, prixTheorique: null }, 6_000)).toEqual({ cours: 6_000, source: 'NOMINAL' });
  });

  it('un bon reste au nominal', () => {
    expect(prix({ ...obl, typeTitre: 'BON', dernierCours: null, prixTheorique: 9_800, dateTheorique: '2026-12-14' }, 10_000).source).toBe('NOMINAL');
  });
});
