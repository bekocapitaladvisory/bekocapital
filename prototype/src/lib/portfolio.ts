import { daysBetween, TODAY } from './format';
import { INSTRUMENTS, type Account, type Instrument, type Position } from '../data/mock';

export const instrumentById = (id?: string): Instrument | undefined => INSTRUMENTS.find((i) => i.id === id);

export const isDebt = (inst: Instrument) => inst.type === 'OTA' || inst.type === 'BTA' || inst.type === 'OBL';

export type AssetClass = 'Espèces' | 'Actions' | 'Obligations' | 'Bons du Trésor' | 'OPCVM';
export const ASSET_CLASSES: AssetClass[] = ['Espèces', 'Obligations', 'Bons du Trésor', 'Actions', 'OPCVM'];
export const CLASS_COLORS: Record<AssetClass, string> = {
  Espèces: '#9AA6B8',
  Obligations: '#14315E',
  'Bons du Trésor': '#C9A23F',
  Actions: '#2F7D6D',
  OPCVM: '#7C5CBF',
};

export function assetClass(inst: Instrument): AssetClass {
  if (inst.type === 'ACT') return 'Actions';
  if (inst.type === 'BTA') return 'Bons du Trésor';
  if (inst.type === 'OPCVM') return 'OPCVM';
  return 'Obligations';
}

export function lineValue(p: Position, inst: Instrument): number {
  return isDebt(inst) ? (p.qty * inst.price) / 100 : p.qty * inst.price;
}

export function lineCost(p: Position, inst: Instrument): number {
  return isDebt(inst) ? (p.qty * p.cmp) / 100 : p.qty * p.cmp;
}

export function lineAccrued(p: Position, inst: Instrument, asOf = TODAY): number {
  if ((inst.type !== 'OTA' && inst.type !== 'OBL') || !inst.lastCoupon || !inst.rate) return 0;
  const days = Math.max(0, daysBetween(inst.lastCoupon, asOf));
  return (p.qty * inst.rate * days) / 365;
}

export interface Totals {
  cash: number;
  securities: number;
  accrued: number;
  total: number;
  byClass: Record<AssetClass, number>;
}

export function totals(accounts: Account[]): Totals {
  const byClass: Record<AssetClass, number> = { Espèces: 0, Actions: 0, Obligations: 0, 'Bons du Trésor': 0, OPCVM: 0 };
  let cash = 0;
  let securities = 0;
  let accrued = 0;
  for (const a of accounts) {
    cash += a.cash;
    byClass['Espèces'] += a.cash;
    for (const p of a.positions) {
      const inst = instrumentById(p.instrumentId);
      if (!inst) continue;
      const v = lineValue(p, inst);
      securities += v;
      accrued += lineAccrued(p, inst);
      byClass[assetClass(inst)] += v;
    }
  }
  return { cash, securities, accrued, total: cash + securities, byClass };
}

export interface CouponEvent {
  date: string;
  instrument: Instrument;
  kind: 'Coupon' | 'Remboursement';
  amount: number;
  holders: number;
}

export function upcomingEvents(accounts: Account[], horizonDays = 120): CouponEvent[] {
  const map = new Map<string, CouponEvent>();
  for (const a of accounts) {
    for (const p of a.positions) {
      const inst = instrumentById(p.instrumentId);
      if (!inst || inst.status !== 'Actif') continue;
      const push = (date: string, kind: CouponEvent['kind'], amount: number) => {
        const d = daysBetween(TODAY, date);
        if (d < 0 || d > horizonDays) return;
        const key = `${inst.id}-${date}-${kind}`;
        const ev = map.get(key) ?? { date, instrument: inst, kind, amount: 0, holders: 0 };
        ev.amount += amount;
        ev.holders += 1;
        map.set(key, ev);
      };
      if (inst.nextCoupon && inst.rate && inst.frequency) {
        push(inst.nextCoupon, 'Coupon', (p.qty * inst.rate) / inst.frequency);
      }
      if (inst.maturity && isDebt(inst)) push(inst.maturity, 'Remboursement', p.qty);
    }
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}
