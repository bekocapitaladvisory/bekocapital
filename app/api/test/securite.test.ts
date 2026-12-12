import { describe, expect, it } from 'vitest';
import { motDePasseProvisoire } from '../src/securite/empreinte.js';
import { adresseAutorisee, normaliserAdresse } from '../src/securite/plages.js';
import { ecartsPolitique, estVerrouille, motDePasseExpire, type PolitiqueMotDePasse } from '../src/securite/politique.js';

const strategie01: PolitiqueMotDePasse = { longueurMin: 6, complexite: 'Libre', dureeVieJours: 180, tentativesAvantVerrouillage: 5, historique: 5 };
const stricte: PolitiqueMotDePasse = { ...strategie01, longueurMin: 8, complexite: 'AlphaNumLetMajCarSpec' };

describe('politique de mot de passe', () => {
  it('Stratégie 01 n’exige que la longueur', () => {
    expect(ecartsPolitique('abcde', strategie01)).toHaveLength(1);
    expect(ecartsPolitique('abcdef', strategie01)).toEqual([]);
  });

  it('la complexité la plus forte exige lettre, chiffre, majuscule et caractère spécial', () => {
    expect(ecartsPolitique('abcdefgh', stricte)).toHaveLength(3);
    expect(ecartsPolitique('Abcdefg1!', stricte)).toEqual([]);
  });

  it('refuse une complexité inconnue', () => {
    expect(() => ecartsPolitique('x', { ...strategie01, complexite: 'Autre' })).toThrow();
  });

  it('le mot de passe provisoire respecte toutes les complexités', () => {
    for (let i = 0; i < 50; i++) expect(ecartsPolitique(motDePasseProvisoire(), stricte)).toEqual([]);
  });

  it('expire après la durée de vie', () => {
    const maintenant = new Date('2026-11-25T12:00:00Z');
    expect(motDePasseExpire(new Date('2026-06-01T00:00:00Z'), strategie01, maintenant)).toBe(false);
    expect(motDePasseExpire(new Date('2026-05-01T00:00:00Z'), strategie01, maintenant)).toBe(true);
    expect(motDePasseExpire(null, strategie01, maintenant)).toBe(true);
  });
});

describe('verrouillage', () => {
  const maintenant = new Date('2026-11-25T12:00:00Z');
  const echecs = (n: number, ecartMinutes = 1) =>
    Array.from({ length: n }, (_, i) => new Date(maintenant.getTime() - (i + 1) * ecartMinutes * 60_000));

  it('verrouille au 5e échec sans durée de verrouillage, jusqu’à réinitialisation', () => {
    expect(estVerrouille({ echecs: echecs(4), dureeVerrouillageMinutes: null }, strategie01, maintenant)).toBe(false);
    expect(estVerrouille({ echecs: echecs(5, 600), dureeVerrouillageMinutes: null }, strategie01, maintenant)).toBe(true);
  });

  it('avec une durée, le verrou tombe après la durée', () => {
    expect(estVerrouille({ echecs: echecs(5), dureeVerrouillageMinutes: 30 }, strategie01, maintenant)).toBe(true);
    const plusTard = new Date(maintenant.getTime() + 31 * 60_000);
    expect(estVerrouille({ echecs: echecs(5), dureeVerrouillageMinutes: 30 }, strategie01, plusTard)).toBe(false);
  });
});

describe('plages d’adresses', () => {
  const plages = [{ debut: '192.168.1.15', fin: '192.168.1.25' }];

  it('accepte une adresse de la plage, y compris encapsulée en IPv6', () => {
    expect(adresseAutorisee('192.168.1.20', plages)).toBe(true);
    expect(adresseAutorisee('::ffff:192.168.1.25', plages)).toBe(true);
  });

  it('refuse hors plage, sans plage ou adresse invalide', () => {
    expect(adresseAutorisee('192.168.1.26', plages)).toBe(false);
    expect(adresseAutorisee('192.168.1.20', [])).toBe(false);
    expect(adresseAutorisee('fe80::1', plages)).toBe(false);
    expect(adresseAutorisee('192.168.1.999', plages)).toBe(false);
  });

  it('ramène la boucle locale IPv6 à 127.0.0.1', () => {
    expect(normaliserAdresse('::1')).toBe('127.0.0.1');
  });
});
