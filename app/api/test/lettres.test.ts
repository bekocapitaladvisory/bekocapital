import { describe, expect, it } from 'vitest';
import { entierEnLettres, montantEnLettres } from '../src/noyau/lettres.js';

describe('montant en toutes lettres', () => {
  it.each([
    [0, 'zéro'], [1, 'un'], [16, 'seize'], [17, 'dix-sept'], [21, 'vingt et un'], [22, 'vingt-deux'],
    [70, 'soixante-dix'], [71, 'soixante et onze'], [72, 'soixante-douze'], [80, 'quatre-vingts'], [81, 'quatre-vingt-un'],
    [90, 'quatre-vingt-dix'], [91, 'quatre-vingt-onze'], [99, 'quatre-vingt-dix-neuf'],
    [100, 'cent'], [101, 'cent un'], [200, 'deux cents'], [201, 'deux cent un'], [280, 'deux cent quatre-vingts'],
    [1000, 'mille'], [1001, 'mille un'], [2000, 'deux mille'], [80_000, 'quatre-vingt mille'], [200_000, 'deux cent mille'],
    [250_000, 'deux cent cinquante mille'], [1_000_000, 'un million'], [2_000_000, 'deux millions'],
    [200_000_000, 'deux cents millions'], [80_000_000, 'quatre-vingts millions'],
    [1_000_000_000, 'un milliard'], [3_500_000_000, 'trois milliards cinq cents millions'],
    [6_913_800, 'six millions neuf cent treize mille huit cents'],
    [425_886_657, 'quatre cent vingt-cinq millions huit cent quatre-vingt-six mille six cent cinquante-sept'],
  ])('%i', (n, texte) => {
    expect(entierEnLettres(n)).toBe(texte);
  });

  it('devise et centimes', () => {
    expect(montantEnLettres(500_000)).toBe('cinq cent mille francs CFA');
    expect(montantEnLettres(1250.5)).toBe('mille deux cent cinquante francs CFA et cinquante centimes');
    expect(montantEnLettres(-150_000)).toBe('cent cinquante mille francs CFA');
  });

  it('refuse un nombre hors limites', () => {
    expect(() => entierEnLettres(-1)).toThrow(RangeError);
    expect(() => entierEnLettres(1e15)).toThrow(RangeError);
  });
});
