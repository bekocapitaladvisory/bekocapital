import { useMemo, useRef, useState } from 'react';

export interface Series {
  id: string;
  label: string;
  color: string;
  points: { x: number; y: number }[];
  dashed?: boolean;
  area?: boolean;
}

export interface Dot {
  x: number;
  y: number;
  color: string;
  label: string;
  hollow?: boolean;
}

const W = 820;
const PAD = { l: 52, r: 18, t: 14, b: 30 };

function niceTicks(min: number, max: number, count = 5): number[] {
  const span = max - min || Math.abs(max) || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(+v.toFixed(10));
  return out;
}

export default function LineChart({
  series, dots = [], height = 280, xFmt = (v) => String(v), yFmt = (v) => String(v), xTicks, hoverFmt,
}: {
  series: Series[];
  dots?: Dot[];
  height?: number;
  xFmt?: (v: number) => string;
  yFmt?: (v: number) => string;
  xTicks?: number[];
  hoverFmt?: (x: number) => string;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [hx, setHx] = useState<number | null>(null);

  const { xMin, xMax, yMin, yMax } = useMemo(() => {
    const xs = [...series.flatMap((s) => s.points.map((p) => p.x)), ...dots.map((d) => d.x)];
    const ys = [...series.flatMap((s) => s.points.map((p) => p.y)), ...dots.map((d) => d.y)];
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const pad = (hi - lo) * 0.12 || Math.abs(hi) * 0.05 || 1;
    return { xMin: Math.min(...xs), xMax: Math.max(...xs), yMin: lo - pad, yMax: hi + pad };
  }, [series, dots]);

  const sx = (x: number) => PAD.l + ((x - xMin) / (xMax - xMin || 1)) * (W - PAD.l - PAD.r);
  const sy = (y: number) => PAD.t + (1 - (y - yMin) / (yMax - yMin || 1)) * (height - PAD.t - PAD.b);
  const yt = niceTicks(yMin, yMax, 5).filter((v) => v >= yMin && v <= yMax);
  const xt = xTicks ?? niceTicks(xMin, xMax, 8);

  const path = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');

  const nearest = (s: Series, x: number) =>
    s.points.reduce((best, p) => (Math.abs(p.x - x) < Math.abs(best.x - x) ? p : best), s.points[0]);

  const onMove = (e: React.MouseEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((e.clientX - r.left) / r.width) * W;
    if (px < PAD.l || px > W - PAD.r) return setHx(null);
    setHx(xMin + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (xMax - xMin));
  };

  const hoverPts = hx === null ? [] : series.map((s) => ({ s, p: nearest(s, hx) }));
  const hxSnap = hoverPts[0]?.p.x;

  return (
    <div style={{ position: 'relative' }}>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${height}`}
        width="100%"
        style={{ display: 'block' }}
        onMouseMove={onMove}
        onMouseLeave={() => setHx(null)}
      >
        {yt.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} stroke="#eef0f3" />
            <text x={PAD.l - 8} y={sy(v) + 4} fontSize="11" textAnchor="end" fill="#98a1b0">{yFmt(v)}</text>
          </g>
        ))}
        {xt.filter((v) => v >= xMin && v <= xMax).map((v) => (
          <text key={v} x={sx(v)} y={height - 8} fontSize="11" textAnchor="middle" fill="#98a1b0">{xFmt(v)}</text>
        ))}
        <line x1={PAD.l} x2={W - PAD.r} y1={height - PAD.b} y2={height - PAD.b} stroke="#cfd4dc" />

        {series.map((s) =>
          s.area && s.points.length > 1 ? (
            <path
              key={`${s.id}-area`}
              d={`${path(s.points)} L${sx(s.points[s.points.length - 1].x)},${sy(yMin)} L${sx(s.points[0].x)},${sy(yMin)} Z`}
              fill={s.color}
              opacity={0.08}
            />
          ) : null,
        )}
        {series.map((s) => (
          <path key={s.id} d={path(s.points)} fill="none" stroke={s.color} strokeWidth={2.2} strokeDasharray={s.dashed ? '6 5' : undefined} strokeLinejoin="round" />
        ))}
        {dots.map((d) => (
          <circle
            key={d.label}
            cx={sx(d.x)}
            cy={sy(d.y)}
            r={5}
            fill={d.hollow ? '#fff' : d.color}
            stroke={d.color}
            strokeWidth={2}
          >
            <title>{d.label}</title>
          </circle>
        ))}
        {hxSnap !== undefined && (
          <g>
            <line x1={sx(hxSnap)} x2={sx(hxSnap)} y1={PAD.t} y2={height - PAD.b} stroke="#98a1b0" strokeDasharray="3 3" />
            {hoverPts.map(({ s, p }) => (
              <circle key={s.id} cx={sx(p.x)} cy={sy(p.y)} r={4} fill="#fff" stroke={s.color} strokeWidth={2} />
            ))}
          </g>
        )}
      </svg>
      {hxSnap !== undefined && (
        <div
          className="chart-tip"
          style={{ left: `${(sx(hxSnap) / W) * 100}%`, transform: sx(hxSnap) > W * 0.7 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)' }}
        >
          <div className="xs muted">{hoverFmt ? hoverFmt(hxSnap) : xFmt(hxSnap)}</div>
          {hoverPts.map(({ s, p }) => (
            <div key={s.id} className="row small" style={{ gap: 6 }}>
              <span className="swatch" style={{ background: s.color }} />
              <span className="muted">{s.label}</span>
              <b className="tnum" style={{ marginLeft: 'auto' }}>{yFmt(p.y)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
