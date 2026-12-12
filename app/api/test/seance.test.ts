import { describe, expect, it } from 'vitest';
import { estWeekEnd, jourDe, prochainJourOuvre } from '../src/noyau/calendrier.js';
import { formaterNumero } from '../src/noyau/numerotation.js';
import { evaluerComptages, type Comptages } from '../src/tenue/seance.js';

describe('calendrier', () => {
  it('le jour de référence est celui de Douala', () => {
    expect(jourDe(new Date('2026-11-25T23:30:00Z'))).toBe('2026-11-26');
    expect(jourDe(new Date('2026-11-25T22:30:00Z'))).toBe('2026-11-25');
  });

  it('reconnaît le week-end', () => {
    expect(estWeekEnd('2026-11-21')).toBe(true);
    expect(estWeekEnd('2026-11-22')).toBe(true);
    expect(estWeekEnd('2026-11-23')).toBe(false);
  });

  it('le prochain jour ouvré saute le week-end et les jours fériés', () => {
    expect(prochainJourOuvre('2026-11-16', new Set())).toBe('2026-11-17');
    expect(prochainJourOuvre('2026-11-20', new Set())).toBe('2026-11-23');
    expect(prochainJourOuvre('2026-12-24', new Set(['2026-12-25']))).toBe('2026-12-28');
  });
});

describe('conditions de clôture (RGM-012)', () => {
  const rien: Comptages = { titresAttendus: 39, coursManquants: 0, coursNonValides: 0, saisiesEnAttente: 0, importeesEnAttente: 0, importeesInvalides: 0 };

  it('autorise la clôture quand toutes les conditions sont remplies', () => {
    const e = evaluerComptages(rien);
    expect(e.autorisee).toBe(true);
    expect(e.conditions.map((c) => c.code)).toEqual([
      'COURS_SAISIS',
      'COURS_VALIDES',
      'TRANSACTIONS_EN_ATTENTE',
      'TRANSACTIONS_IMPORTEES_EN_ATTENTE',
      'TRANSACTIONS_IMPORTEES_INVALIDES',
    ]);
  });

  it('ACC-001 : des cours non saisis refusent la clôture', () => {
    const e = evaluerComptages({ ...rien, coursManquants: 3, coursNonValides: 3 });
    expect(e.autorisee).toBe(false);
    expect(e.conditions.filter((c) => !c.remplie).map((c) => c.code)).toEqual(['COURS_SAISIS', 'COURS_VALIDES']);
  });

  it('une seule opération en attente suffit à refuser', () => {
    expect(evaluerComptages({ ...rien, saisiesEnAttente: 1 }).autorisee).toBe(false);
    expect(evaluerComptages({ ...rien, importeesInvalides: 1 }).autorisee).toBe(false);
  });
});

describe('numérotation (Q-25)', () => {
  it('formate par nature et par année', () => {
    expect(formaterNumero('ORD', 2027, 1)).toBe('ORD-2027-000001');
    expect(formaterNumero('ORD', 2027, 1234567)).toBe('ORD-2027-1234567');
  });
});
