import { addMonths, daysBetween, TODAY } from './format';
import { solveYield } from './calc';
import type { Instrument } from '../data/mock';

export interface CurvePoint {
  id: string;
  label: string;
  tenor: number;
  rate: number;
  source: string;
  weight: number;
  included: boolean;
}

export interface CurveParams {
  model: 'NS' | 'NSS';
  b0: number;
  b1: number;
  b2: number;
  b3: number;
  l1: number;
  l2: number;
}

export interface CurveFit extends CurveParams {
  rmse: number;
  residuals: { id: string; fitted: number; residual: number }[];
  converged: boolean;
}

const f1 = (t: number, l: number) => {
  const x = t / l;
  return x < 1e-9 ? 1 : (1 - Math.exp(-x)) / x;
};
const f2 = (t: number, l: number) => f1(t, l) - Math.exp(-t / l);

/** R(τ) = β0 + β1·[(1−e^(−τ/λ))/(τ/λ)] + β2·[(1−e^(−τ/λ))/(τ/λ) − e^(−τ/λ)] (+ Svensson β3 term). Spec §6.5. */
export function curveRate(p: CurveParams, t: number): number {
  const base = p.b0 + p.b1 * f1(t, p.l1) + p.b2 * f2(t, p.l1);
  return p.model === 'NSS' ? base + p.b3 * f2(t, p.l2) : base;
}

function solveLinear(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    if (Math.abs(m[piv][c]) < 1e-14) return null;
    [m[c], m[piv]] = [m[piv], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = m[r][c] / m[c][c];
      for (let j = c; j <= n; j++) m[r][j] -= k * m[c][j];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/** Weighted least squares on betas for fixed lambdas. */
function fitBetas(pts: CurvePoint[], l1: number, l2: number | null) {
  const basis = (t: number) => (l2 === null ? [1, f1(t, l1), f2(t, l1)] : [1, f1(t, l1), f2(t, l1), f2(t, l2)]);
  const k = l2 === null ? 3 : 4;
  const ata = Array.from({ length: k }, () => Array(k).fill(0));
  const atb = Array(k).fill(0);
  for (const p of pts) {
    const x = basis(p.tenor);
    for (let i = 0; i < k; i++) {
      atb[i] += p.weight * x[i] * p.rate;
      for (let j = 0; j < k; j++) ata[i][j] += p.weight * x[i] * x[j];
    }
  }
  const beta = solveLinear(ata, atb);
  if (!beta) return null;
  const sse = pts.reduce((s, p) => {
    const x = basis(p.tenor);
    const fit = x.reduce((a, v, i) => a + v * beta[i], 0);
    return s + p.weight * (fit - p.rate) ** 2;
  }, 0);
  return { beta, sse };
}

/**
 * Non-linear least squares: betas are linear given λ, so λ is searched on a grid then refined by golden section.
 * Svensson adds (β3, λ2) for two-hump curves.
 */
export function fitCurve(points: CurvePoint[], model: 'NS' | 'NSS'): CurveFit {
  const pts = points.filter((p) => p.included);
  const minPts = model === 'NS' ? 3 : 4;
  if (pts.length < minPts) {
    return { model, b0: 0, b1: 0, b2: 0, b3: 0, l1: 1, l2: 1, rmse: 0, residuals: [], converged: false };
  }

  let best = { sse: Infinity, beta: [0, 0, 0, 0], l1: 1.5, l2: 5 };
  if (model === 'NS') {
    const evalL = (l: number) => fitBetas(pts, l, null)?.sse ?? Infinity;
    for (let l = 0.2; l <= 8; l += 0.05) {
      const r = fitBetas(pts, l, null);
      if (r && r.sse < best.sse) best = { sse: r.sse, beta: [...r.beta, 0], l1: l, l2: 5 };
    }
    let lo = Math.max(0.05, best.l1 - 0.05);
    let hi = best.l1 + 0.05;
    const g = (Math.sqrt(5) - 1) / 2;
    for (let i = 0; i < 40; i++) {
      const a = hi - g * (hi - lo);
      const b = lo + g * (hi - lo);
      if (evalL(a) < evalL(b)) hi = b;
      else lo = a;
    }
    const l = (lo + hi) / 2;
    const r = fitBetas(pts, l, null);
    if (r && r.sse <= best.sse) best = { sse: r.sse, beta: [...r.beta, 0], l1: l, l2: 5 };
  } else {
    for (let l1 = 0.2; l1 <= 4; l1 += 0.1) {
      for (let l2 = l1 + 0.5; l2 <= 12; l2 += 0.25) {
        const r = fitBetas(pts, l1, l2);
        if (r && r.sse < best.sse) best = { sse: r.sse, beta: r.beta, l1, l2 };
      }
    }
  }

  const params: CurveParams = {
    model, b0: best.beta[0], b1: best.beta[1], b2: best.beta[2], b3: best.beta[3] ?? 0, l1: best.l1, l2: best.l2,
  };
  const residuals = points.map((p) => {
    const fitted = curveRate(params, p.tenor);
    return { id: p.id, fitted, residual: p.rate - fitted };
  });
  const incl = residuals.filter((r) => pts.some((p) => p.id === r.id));
  const rmse = Math.sqrt(incl.reduce((s, r) => s + r.residual ** 2, 0) / incl.length);
  return { ...params, rmse, residuals, converged: Number.isFinite(best.sse) && params.b0 > 0 };
}

export const SEED_POINTS: CurvePoint[] = [
  { id: 'P1', label: 'BTA 13 sem.', tenor: 0.25, rate: 0.038, source: 'Adjudication BEAC 01/10/2026', weight: 1, included: true },
  { id: 'P2', label: 'BTA 26 sem.', tenor: 0.5, rate: 0.0405, source: 'Adjudication BEAC 01/10/2026', weight: 1, included: true },
  { id: 'P3', label: 'BTA 52 sem.', tenor: 1, rate: 0.0455, source: 'Adjudication BEAC 24/09/2026', weight: 1, included: true },
  { id: 'P4', label: 'OTA 2 ans', tenor: 2, rate: 0.054, source: 'Adjudication BEAC 17/09/2026', weight: 1, included: true },
  { id: 'P5', label: 'OTA 3 ans', tenor: 3, rate: 0.059, source: 'Cotation BVMAC 05/10/2026', weight: 0.8, included: true },
  { id: 'P6', label: 'OTA 5 ans', tenor: 5, rate: 0.067, source: 'Adjudication BEAC 10/09/2026', weight: 1, included: true },
  { id: 'P7', label: 'OTA 7 ans', tenor: 7, rate: 0.0705, source: 'Cotation BVMAC 02/10/2026', weight: 0.6, included: true },
  { id: 'P8', label: 'OTA 10 ans', tenor: 10, rate: 0.073, source: 'Adjudication BEAC 27/08/2026', weight: 1, included: true },
];

export const PARAM_HISTORY: (CurveParams & { date: string; rmse: number; by: string })[] = [
  { date: '2026-09-30', model: 'NS', b0: 0.0704, b1: -0.0356, b2: 0.0528, b3: 0, l1: 3.62, l2: 5, rmse: 0.00026, by: 'Paul Mbarga' },
  { date: '2026-10-01', model: 'NS', b0: 0.0702, b1: -0.0353, b2: 0.0533, b3: 0, l1: 3.6, l2: 5, rmse: 0.00025, by: 'Paul Mbarga' },
  { date: '2026-10-02', model: 'NS', b0: 0.0699, b1: -0.0351, b2: 0.0539, b3: 0, l1: 3.58, l2: 5, rmse: 0.00024, by: 'Paul Mbarga' },
  { date: '2026-10-05', model: 'NS', b0: 0.0698, b1: -0.0350, b2: 0.0541, b3: 0, l1: 3.57, l2: 5, rmse: 0.00024, by: 'Paul Mbarga' },
];

/** Credit / sovereign spreads over the Cameroon government curve (parameter table). */
export const SPREADS: Record<string, number> = {
  'État du Cameroun': 0,
  'République Gabonaise': 0.0213,
  'République du Congo': 0.0465,
  'Ciments du Littoral SA': 0.012,
};

export interface BondFlow {
  date: string;
  t: number;
  coupon: number;
  principal: number;
  outstanding: number;
}

/** Cash flows per 100 of nominal from `asOf`, including amortization schedules (spec §5.2.2). */
export function bondFlows(inst: Instrument, asOf = TODAY): BondFlow[] {
  if (!inst.maturity) return [];
  if (inst.type === 'BTA') {
    return [{ date: inst.maturity, t: daysBetween(asOf, inst.maturity) / 365, coupon: 0, principal: 100, outstanding: 100 }];
  }
  if (!inst.rate || !inst.frequency || !inst.issueDate) return [];
  const step = 12 / inst.frequency;
  const dates: string[] = [];
  let d = inst.issueDate;
  while (d < inst.maturity) {
    d = addMonths(d, step);
    dates.push(d > inst.maturity ? inst.maturity : d);
  }
  const deferral = inst.amortization === 'Constant avec différé' ? 2 * inst.frequency : 0;
  const amortizing = inst.amortization === 'In fine' ? 1 : dates.length - deferral;
  let outstanding = 100;
  const out: BondFlow[] = [];
  dates.forEach((date, k) => {
    const coupon = (outstanding * inst.rate!) / inst.frequency!;
    const principal = inst.amortization === 'In fine' ? (k === dates.length - 1 ? 100 : 0) : k >= deferral ? 100 / amortizing : 0;
    if (date > asOf) out.push({ date, t: daysBetween(asOf, date) / 365, coupon, principal, outstanding });
    outstanding -= principal;
  });
  return out;
}

export function accruedPer100(inst: Instrument, asOf = TODAY): number {
  if (inst.type === 'BTA' || !inst.rate || !inst.lastCoupon) return 0;
  const first = bondFlows(inst, asOf)[0];
  const outstanding = first ? first.outstanding : 100;
  return (outstanding * inst.rate * Math.max(0, daysBetween(inst.lastCoupon, asOf))) / 365;
}

export interface BondAnalytics {
  inst: Instrument;
  maturityYears: number;
  zeroRate: number;
  spread: number;
  dirty: number;
  accrued: number;
  clean: number;
  market: number;
  gap: number;
  ytmModel: number;
  ytmMarket: number;
  duration: number;
  sensitivity: number;
  convexity: number;
}

export function analyse(inst: Instrument, curve: CurveParams, asOf = TODAY): BondAnalytics | null {
  if (inst.status !== 'Actif') return null;
  const flows = bondFlows(inst, asOf);
  if (!flows.length) return null;
  const spread = SPREADS[inst.issuer] ?? 0;
  const cf = flows.map((f) => ({ t: f.t, amount: f.coupon + f.principal }));
  const disc = (t: number) => (1 + curveRate(curve, t) + spread) ** -t;
  const dirty = cf.reduce((s, f) => s + f.amount * disc(f.t), 0);
  const accrued = accruedPer100(inst, asOf);
  const clean = dirty - accrued;
  const ytmModel = solveYield(cf, dirty);
  const ytmMarket = solveYield(cf, inst.price + accrued);
  const pv = (r: number) => cf.reduce((s, f) => s + f.amount / (1 + r) ** f.t, 0);
  const p = pv(ytmModel);
  const duration = cf.reduce((s, f) => s + (f.t * f.amount) / (1 + ytmModel) ** f.t, 0) / p;
  const convexity = cf.reduce((s, f) => s + (f.t * (f.t + 1) * f.amount) / (1 + ytmModel) ** (f.t + 2), 0) / p;
  const last = flows[flows.length - 1];
  return {
    inst,
    maturityYears: last.t,
    zeroRate: curveRate(curve, last.t),
    spread,
    dirty,
    accrued,
    clean,
    market: inst.price,
    gap: inst.price - clean,
    ytmModel,
    ytmMarket,
    duration,
    sensitivity: duration / (1 + ytmModel),
    convexity,
  };
}
