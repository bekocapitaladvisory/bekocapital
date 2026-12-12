import { addMonths, daysBetween } from './format';
import type { Instrument } from '../data/mock';

export interface Flow {
  date: string;
  t: number;
  amount: number;
  label: string;
}

/** Solves Σ cf / (1+r)^t = price. Newton-Raphson with bisection fallback (spec §6.4, precision 1e-8). */
export function solveYield(flows: { t: number; amount: number }[], price: number): number {
  const f = (r: number) => flows.reduce((s, x) => s + x.amount / (1 + r) ** x.t, 0) - price;
  const df = (r: number) => flows.reduce((s, x) => s - (x.t * x.amount) / (1 + r) ** (x.t + 1), 0);

  let r = 0.05;
  for (let i = 0; i < 60; i++) {
    const fr = f(r);
    const d = df(r);
    if (!Number.isFinite(fr) || d === 0) break;
    const next = r - fr / d;
    if (Math.abs(next - r) < 1e-10) return next;
    r = next;
    if (r <= -0.99 || r > 2) break;
  }

  let lo = -0.5;
  let hi = 1;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-10) break;
  }
  return (lo + hi) / 2;
}

export function couponDates(inst: Instrument, after: string): string[] {
  if (!inst.maturity || !inst.frequency || !inst.lastCoupon) return [];
  const step = 12 / inst.frequency;
  const out: string[] = [];
  let d = inst.lastCoupon;
  while (d < inst.maturity) {
    d = addMonths(d, step);
    if (d > after) out.push(d);
  }
  return out;
}

export interface OtaInput {
  nominal: number;
  rate: number;
  frequency: 1 | 2 | 4;
  discount: number;
  lastCoupon: string;
  valueDate: string;
  maturity: string;
  base: number;
  brokerage: number;
  vat: number;
  withholding: number;
}

export interface OtaResult {
  days: number;
  price: number;
  accrued: number;
  commissionHT: number;
  vat: number;
  commissionTTC: number;
  total: number;
  years: number;
  simpleYield: number;
  ytmApprox: number;
  ytmExact: number;
  duration: number;
  sensitivity: number;
  flows: Flow[];
  netIncome: number;
}

export function simulateOta(i: OtaInput): OtaResult {
  const days = Math.max(0, daysBetween(i.lastCoupon, i.valueDate));
  const price = i.nominal * (1 - i.discount);
  const accrued = (i.nominal * i.rate * days) / i.base;
  const commissionHT = price * i.brokerage;
  const vat = commissionHT * i.vat;
  const commissionTTC = commissionHT + vat;
  const total = price + accrued + commissionTTC;

  const step = 12 / i.frequency;
  const dates: string[] = [];
  let d = i.lastCoupon;
  while (d < i.maturity) {
    d = addMonths(d, step);
    if (d > i.valueDate) dates.push(d > i.maturity ? i.maturity : d);
  }
  const grossCoupon = (i.nominal * i.rate) / i.frequency;
  const flows: Flow[] = dates.map((date, k) => {
    const last = k === dates.length - 1;
    return {
      date,
      t: daysBetween(i.valueDate, date) / 365,
      amount: grossCoupon + (last ? i.nominal : 0),
      label: last ? 'Dernier coupon + remboursement du capital' : 'Coupon',
    };
  });

  const years = daysBetween(i.valueDate, i.maturity) / 365;
  const dirty = price + accrued;
  const ytmExact = flows.length ? solveYield(flows, dirty) : 0;
  const C = i.nominal * i.rate;
  const ytmApprox = years > 0 ? (C + (i.nominal - price) / years) / ((i.nominal + price) / 2) : 0;
  const simpleYield = years > 0 ? i.rate + i.discount / years : i.rate;

  const pv = flows.reduce((s, f) => s + f.amount / (1 + ytmExact) ** f.t, 0);
  const duration = pv ? flows.reduce((s, f) => s + (f.t * f.amount) / (1 + ytmExact) ** f.t, 0) / pv : 0;
  const sensitivity = duration / (1 + ytmExact);

  const couponsGross = flows.reduce((s, f) => s + grossCoupon * (f.amount > 0 ? 1 : 0), 0);
  const netIncome = couponsGross * (1 - i.withholding) + (i.nominal - price) - accrued - commissionTTC;

  return {
    days, price, accrued, commissionHT, vat, commissionTTC, total, years,
    simpleYield, ytmApprox, ytmExact, duration, sensitivity, flows, netIncome,
  };
}

export interface BtaInput {
  nominal: number;
  rate: number;
  weeks: number;
  valueDate: string;
  convention: 'precompte' | 'infine';
  brokerage: number;
  vat: number;
}

export interface BtaResult {
  days: number;
  interest: number;
  paid: number;
  commissionHT: number;
  vat: number;
  commissionTTC: number;
  total: number;
  maturity: string;
  effectiveYield: number;
}

export function simulateBta(i: BtaInput): BtaResult {
  const days = i.weeks * 7;
  const paid =
    i.convention === 'precompte'
      ? i.nominal - (i.nominal * i.rate * days) / 360
      : i.nominal / (1 + (i.rate * days) / 360);
  const interest = i.nominal - paid;
  const commissionHT = paid * i.brokerage;
  const vat = commissionHT * i.vat;
  const commissionTTC = commissionHT + vat;
  const total = paid + commissionTTC;
  const maturity = new Date(Date.UTC(+i.valueDate.slice(0, 4), +i.valueDate.slice(5, 7) - 1, +i.valueDate.slice(8, 10) + days))
    .toISOString()
    .slice(0, 10);
  const effectiveYield = ((i.nominal - total) / total) * (360 / days);
  return { days, interest, paid, commissionHT, vat, commissionTTC, total, maturity, effectiveYield };
}

export interface ReferenceCase {
  label: string;
  hypothesis: string;
  expected: string;
  computed: string;
  ok: boolean;
}

/** Jeu d'essai de référence, cahier des charges §6.7. */
export function referenceCases(): ReferenceCase[] {
  const fmt0 = (n: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n);
  const fmt2 = (n: number) =>
    new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

  const days = daysBetween('2026-03-15', '2026-09-17');
  const cc = (10_000_000 * 0.065 * days) / 365;
  const price = 10_000_000 * (1 - 0.02);
  const ht = price * 0.005;
  const vat = ht * 0.1925;
  const ttc = ht + vat;
  const total = price + cc + ttc;
  const btaInt = (10_000_000 * 0.04 * 182) / 360;
  const simple = 0.065 + 0.02 / 5;
  const ytmA = (650 + (10_000 - 9_800) / 5) / ((10_000 + 9_800) / 2);
  const flows = [1, 2, 3, 4, 5].map((t) => ({ t, amount: 650 + (t === 5 ? 10_000 : 0) }));
  const exact = solveYield(flows, 9_800);

  const row = (label: string, hypothesis: string, expected: string, computed: string): ReferenceCase => ({
    label, hypothesis, expected, computed, ok: expected === computed,
  });

  return [
    row('Coupon couru OTA', `10 000 000 · 6,5 % · ${days} j · base 365`, `${fmt0(331_233)} XAF`, `${fmt0(Math.round(cc))} XAF`),
    row('Prix de soumission', '10 000 000 · décote 2 %', `${fmt0(9_800_000)} XAF`, `${fmt0(price)} XAF`),
    row('Commission TTC', '0,5 % HT + TVA 19,25 %', `${fmt2(58_432.5)} XAF`, `${fmt2(ttc)} XAF`),
    row('Montant total à payer', 'Prix + coupon couru + commission TTC', `${fmt0(10_189_665)} XAF`, `${fmt0(Math.floor(total))} XAF`),
    row('Intérêt précompté BTA', '10 000 000 · 4 % · 26 sem. · base 360', `${fmt0(202_222)} XAF`, `${fmt0(Math.round(btaInt))} XAF`),
    row('Montant payé BTA', 'Nominal − intérêt précompté', `${fmt0(9_797_778)} XAF`, `${fmt0(Math.round(10_000_000 - btaInt))} XAF`),
    row('Rendement simplifié', 'Coupon 6,5 % · décote 2 % · 5 ans', '6,90 %', `${fmt2(simple * 100)} %`),
    row('YTM approché', 'C 650 · FV 10 000 · PV 9 800 · t 5', '6,97 %', `${fmt2(ytmA * 100)} %`),
    row('Rendement actuariel exact', 'Mêmes données, coupons annuels', '6,99 %', `${fmt2(exact * 100)} %`),
  ];
}
