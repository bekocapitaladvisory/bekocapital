export const TODAY = '2026-10-06';

export function toDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000);
}

export function addDays(iso: string, n: number): string {
  const x = toDate(iso);
  x.setUTCDate(x.getUTCDate() + n);
  return toIso(x);
}

export function addMonths(iso: string, n: number): string {
  const x = toDate(iso);
  const day = x.getUTCDate();
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + n);
  const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
  x.setUTCDate(Math.min(day, last));
  return toIso(x);
}

export function isWeekend(iso: string): boolean {
  const w = toDate(iso).getUTCDay();
  return w === 0 || w === 6;
}

export function fdate(iso?: string): string {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

const formatters = new Map<number, Intl.NumberFormat>();
export function num(n: number, dec = 0): string {
  let f = formatters.get(dec);
  if (!f) {
    f = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    formatters.set(dec, f);
  }
  return f.format(n);
}

export function xaf(n: number, dec = 0): string {
  return `${num(dec === 0 ? Math.round(n) : n, dec)} XAF`;
}

export function pct(ratio: number, dec = 2): string {
  return `${num(ratio * 100, dec)} %`;
}

export function compact(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `${num(n / 1e9, 2)} Md`;
  if (a >= 1e6) return `${num(n / 1e6, 1)} M`;
  return num(n);
}

export function nowStamp(): string {
  const t = new Date();
  const hh = String(t.getHours()).padStart(2, '0');
  const mm = String(t.getMinutes()).padStart(2, '0');
  return `${fdate(TODAY)} ${hh}:${mm}`;
}

/** Percentages that always total exactly 100 at the requested precision (largest remainder). */
export function splitPercent(values: number[], dec = 2): number[] {
  const safe = values.map((v) => Math.max(0, v));
  const total = safe.reduce((a, b) => a + b, 0);
  if (total === 0) return safe.map(() => 0);
  const scale = 100 * 10 ** dec;
  const raw = safe.map((v) => (v / total) * scale);
  const floors = raw.map(Math.floor);
  let rest = scale - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (rest <= 0) break;
    floors[i] += 1;
    rest -= 1;
  }
  return floors.map((f) => f / 10 ** dec);
}
