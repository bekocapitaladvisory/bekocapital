import createGlobe, { type COBEOptions, type Globe } from 'cobe';
import { useEffect, useRef } from 'react';

/** Siège CEMAC, réseau BEKO et places marché ; Amériques pour les flux transatlantiques. */
const HUBS: { lat: number; lon: number; w: number }[] = [
  { lat: 4.05, lon: 9.7, w: 1.2 }, // 0 Douala
  { lat: 3.87, lon: 11.52, w: 1 }, // 1 Yaoundé
  { lat: 6.37, lon: 2.43, w: 0.85 }, // 2 Cotonou
  { lat: 5.36, lon: -4.01, w: 0.9 }, // 3 Abidjan
  { lat: 14.69, lon: -17.44, w: 0.75 }, // 4 Dakar
  { lat: 6.45, lon: 3.39, w: 0.8 }, // 5 Lagos
  { lat: 48.86, lon: 2.35, w: 0.75 }, // 6 Paris
  { lat: 51.51, lon: -0.13, w: 1.05 }, // 7 Londres
  { lat: -26.2, lon: 28.05, w: 1.05 }, // 8 Johannesburg
  { lat: 1.29, lon: 103.85, w: 0.5 }, // 9 Singapour
  { lat: -1.29, lon: 36.82, w: 0.6 }, // 10 Nairobi
  { lat: 40.71, lon: -74.01, w: 0.65 }, // 11 New York
  { lat: 25.76, lon: -80.19, w: 0.7 }, // 12 Miami
  { lat: 19.43, lon: -99.13, w: 0.65 }, // 13 Mexico
  { lat: -23.55, lon: -46.63, w: 0.75 }, // 14 São Paulo
  { lat: -34.61, lon: -58.38, w: 0.7 }, // 15 Buenos Aires
  { lat: 4.71, lon: -74.07, w: 0.6 }, // 16 Bogotá
  { lat: 43.65, lon: -79.38, w: 0.6 }, // 17 Toronto
];

const FLOWS: [number, number][] = [
  // Afrique & Europe (existants)
  [0, 1], [0, 2], [0, 3], [0, 5], [0, 7], [0, 8],
  [1, 4], [2, 5], [3, 6], [6, 7],
  [4, 8], [7, 8], [5, 10], [1, 3], [2, 4],
  // Amérique du Nord
  [11, 12], [11, 13], [11, 17], [12, 13], [13, 17],
  // Amérique du Sud
  [14, 15], [14, 16], [15, 16], [13, 16],
  // Continent → continent (Amériques)
  [12, 14], [11, 14], [12, 15], [13, 14],
  // Atlantique Nord (Europe ↔ Amérique du Nord)
  [7, 11], [7, 12], [6, 11], [6, 12], [7, 17],
  // Atlantique Sud & équatorial (Afrique ↔ Amériques)
  [4, 12], [4, 14], [3, 14], [5, 12], [0, 12], [0, 14],
  [8, 14], [8, 15],
  // Pont transpacifique léger (marché)
  [9, 11], [9, 14],
];

const DEG = Math.PI / 180;
const THETA = 0.22;
const PHI_INITIAL = 0.58;

type XYZ = { x: number; y: number; z: number };
type Proj = { sx: number; sy: number; z: number };

const latLonXYZ = (lat: number, lon: number, r = 1): XYZ => {
  const φ = lat * DEG;
  const λ = lon * DEG;
  return { x: r * Math.cos(φ) * Math.cos(λ), y: r * Math.sin(φ), z: r * Math.cos(φ) * Math.sin(λ) };
};

const rotY = (p: XYZ, a: number): XYZ => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: p.x * c + p.z * s, y: p.y, z: -p.x * s + p.z * c };
};

const rotX = (p: XYZ, a: number): XYZ => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: p.x, y: p.y * c - p.z * s, z: p.y * s + p.z * c };
};

const orienter = (p: XYZ, phi: number) => rotX(rotY(p, phi), THETA);

const hubXYZ = (i: number) => latLonXYZ(HUBS[i]!.lat, HUBS[i]!.lon);

/** Point sur le grand cercle entre deux hubs (t ∈ [0, 1]). */
function surArc(a: number, b: number, t: number): XYZ {
  const p0 = hubXYZ(a);
  const p1 = hubXYZ(b);
  const dot = p0.x * p1.x + p0.y * p1.y + p0.z * p1.z;
  const ω = Math.acos(Math.min(1, Math.max(-1, dot)));
  if (ω < 0.02) return p0;
  const s0 = Math.sin((1 - t) * ω) / Math.sin(ω);
  const s1 = Math.sin(t * ω) / Math.sin(ω);
  return { x: s0 * p0.x + s1 * p1.x, y: s0 * p0.y + s1 * p1.y, z: s0 * p0.z + s1 * p1.z };
}

const OPTIONS_BASE: Omit<COBEOptions, 'width' | 'height' | 'devicePixelRatio' | 'phi'> = {
  theta: THETA,
  dark: 1,
  diffuse: 1.5,
  mapSamples: 28000,
  mapBrightness: 10,
  mapBaseBrightness: 0.05,
  baseColor: [0.05, 0.14, 0.32],
  markerColor: [0.79, 0.64, 0.25],
  glowColor: [0.14, 0.42, 0.88],
  scale: 1.12,
  arcs: [],
  markers: [],
};

type Comete = { edge: number; t: number; speed: number };

function dessinerCometes(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  phi: number,
  cometes: Comete[],
  temps: number,
) {
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) * 0.44;
  const project = (p: XYZ): Proj => {
    const q = orienter(p, phi);
    return { sx: cx + q.x * R, sy: cy - q.y * R, z: q.z };
  };

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R * 1.02, 0, Math.PI * 2);
  ctx.clip();

  for (const c of cometes) {
    const [from, to] = FLOWS[c.edge]!;
    const tête = surArc(from, to, c.t);
    const train = surArc(from, to, Math.max(0, c.t - 0.14 - c.speed * 0.4));
    const t = project(tête);
    const q = project(train);
    if (t.z < 0.06 && q.z < 0.06) continue;
    const visible = t.z > q.z ? t : q;
    const alpha = Math.min(1, Math.max(0.15, visible.z + 0.25));

    const g = ctx.createLinearGradient(q.sx, q.sy, t.sx, t.sy);
    g.addColorStop(0, `rgba(201, 162, 63, 0)`);
    g.addColorStop(0.35, `rgba(201, 162, 63, ${0.35 * alpha})`);
    g.addColorStop(0.85, `rgba(255, 230, 170, ${0.9 * alpha})`);
    g.addColorStop(1, `rgba(255, 252, 240, ${alpha})`);

    ctx.strokeStyle = g;
    ctx.lineWidth = 2.2 + visible.z * 1.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(q.sx, q.sy);
    ctx.lineTo(t.sx, t.sy);
    ctx.stroke();

    const pulse = 0.75 + 0.25 * Math.sin(temps * 6 + c.edge);
    const halo = ctx.createRadialGradient(t.sx, t.sy, 0, t.sx, t.sy, 12 + pulse * 4);
    halo.addColorStop(0, `rgba(255, 248, 220, ${0.95 * alpha * pulse})`);
    halo.addColorStop(0.28, `rgba(255, 210, 120, ${0.55 * alpha})`);
    halo.addColorStop(1, 'rgba(201, 162, 63, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(t.sx, t.sy, 12 + pulse * 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = `rgba(255, 245, 210, ${alpha})`;
    ctx.beginPath();
    ctx.arc(t.sx, t.sy, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Globe COBE + file d’étoiles filantes (transactions) en calque 2D synchronisé sur la rotation.
 */
export default function GlobeConnexion({ className }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fx = useRef<HTMLCanvasElement>(null);
  const globe = useRef<Globe | null>(null);
  const phi = useRef(PHI_INITIAL);

  useEffect(() => {
    const el = canvas.current;
    const overlay = fx.current;
    const wrap = host.current;
    if (!el || !overlay || !wrap) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cometes: Comete[] = FLOWS.map((_, i) => ({
      edge: i,
      t: Math.random(),
      speed: 0.2 + (i % 4) * 0.055,
    }));

    let raf = 0;
    let dpr = 1;
    const temps0 = performance.now();

    const taille = () => {
      const rect = wrap.getBoundingClientRect();
      return Math.max(200, Math.floor(Math.min(rect.width, rect.height)));
    };

    const redimensionnerFx = (side: number) => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      overlay.width = Math.floor(side * dpr);
      overlay.height = Math.floor(side * dpr);
      overlay.style.width = `${side}px`;
      overlay.style.height = `${side}px`;
    };

    const construire = () => {
      globe.current?.destroy();
      const side = taille();
      redimensionnerFx(side);
      const opts: COBEOptions = {
        ...OPTIONS_BASE,
        devicePixelRatio: dpr,
        width: side * 2,
        height: side * 2,
        phi: phi.current,
      };
      globe.current = createGlobe(el, opts);
    };

    const ctx = overlay.getContext('2d');
    if (!ctx) return;

    const animer = (now: number) => {
      const temps = (now - temps0) * 0.001;
      const side = taille();
      if (!reduce) phi.current += 0.0032;

      globe.current?.update({ phi: phi.current });

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!reduce) {
        for (const c of cometes) {
          c.t += c.speed * 0.0042;
          if (c.t > 1) {
            c.t = 0;
            c.speed = 0.18 + Math.random() * 0.14;
          }
        }
      }
      dessinerCometes(ctx, side, side, phi.current, cometes, temps);

      raf = requestAnimationFrame(animer);
    };

    construire();
    const ro = new ResizeObserver(() => construire());
    ro.observe(wrap);
    raf = requestAnimationFrame(animer);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      globe.current?.destroy();
      globe.current = null;
    };
  }, []);

  return (
    <div className={className} ref={host}>
      <canvas ref={fx} className="globe-connexion-fx" aria-hidden />
      <canvas ref={canvas} className="globe-connexion-canvas" aria-hidden />
    </div>
  );
}