import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { nombre } from '../format';

/** Montant abrégé pour les axes et le centre de l'anneau : 26,90 Md, 7,9 M, 713 k. */
export function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `${nombre(v / 1e9, 2)} Md`;
  if (a >= 1e6) return `${nombre(v / 1e6, 1)} M`;
  if (a >= 1e3) return `${nombre(v / 1e3, 0)} k`;
  return nombre(v, 2);
}

function pasRond(x: number) {
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

/** Graduations rondes couvrant [min, max], environ `n` intervalles. */
function graduations(min: number, max: number, n = 4) {
  if (min === max) [min, max] = min === 0 ? [0, 1] : [min * 0.95, max * 1.05];
  const pas = pasRond((max - min) / n);
  const debut = Math.floor(min / pas) * pas;
  const fin = Math.ceil(max / pas) * pas;
  const t: number[] = [];
  for (let v = debut; v <= fin + pas / 2; v += pas) t.push(Number(v.toPrecision(12)));
  return t;
}

/** Courbe monotone (Fritsch-Carlson) : lissée sans dépasser les points, les paliers restent plats. */
function cheminLisse(p: [number, number][]) {
  const n = p.length;
  if (n < 3) return `M${p.map((q) => q.join(',')).join(' L')}`;
  const pentes = p.slice(0, -1).map((q, i) => (p[i + 1]![1] - q[1]) / (p[i + 1]![0] - q[0] || 1));
  const t = p.map((_, i) => (i === 0 ? pentes[0]! : i === n - 1 ? pentes[n - 2]! : pentes[i - 1]! * pentes[i]! <= 0 ? 0 : (pentes[i - 1]! + pentes[i]!) / 2));
  pentes.forEach((m, i) => {
    if (m === 0) { t[i] = 0; t[i + 1] = 0; return; }
    const a = t[i]! / m, b = t[i + 1]! / m, h = a * a + b * b;
    if (h > 9) { const s = 3 / Math.sqrt(h); t[i] = s * a * m; t[i + 1] = s * b * m; }
  });
  let d = `M${p[0]![0]},${p[0]![1]}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = p[i]!, [x1, y1] = p[i + 1]!, dx = (x1 - x0) / 3;
    d += ` C${x0 + dx},${y0 + t[i]! * dx} ${x1 - dx},${y1 - t[i + 1]! * dx} ${x1},${y1}`;
  }
  return d;
}

/** Largeur réelle du conteneur : le graphique se dessine en pixels, le texte garde sa taille. */
function useLargeur(min = 260) {
  const ref = useRef<HTMLDivElement>(null);
  const [largeur, setLargeur] = useState(min);
  useEffect(() => {
    if (!ref.current) return;
    const o = new ResizeObserver(([e]) => setLargeur(Math.max(min, Math.floor(e!.contentRect.width))));
    o.observe(ref.current);
    return () => o.disconnect();
  }, [min]);
  return { ref, largeur };
}

const MARGE = { haut: 14, droite: 12, bas: 28, gauche: 58 };

export interface Serie {
  nom: string;
  couleur: string;
  valeurs: number[];
  aire?: boolean;
  pointille?: boolean;
}

type Geometrie = { x: (i: number) => number; y: (v: number) => number; pas: number; bas: number; survol: number | null };

/** Cadre commun : graduations, survol avec repère vertical et bulle d'information. */
function Cadre(props: {
  hauteur: number;
  etiquettes: string[];
  graduationsY: number[];
  format: (v: number) => string;
  bulle: (i: number) => ReactNode;
  enfants: (g: Geometrie) => ReactNode;
  barres?: boolean;
}) {
  const { ref, largeur } = useLargeur();
  const [survol, setSurvol] = useState<number | null>(null);
  const n = props.etiquettes.length;
  const l = largeur - MARGE.gauche - MARGE.droite;
  const h = props.hauteur - MARGE.haut - MARGE.bas;
  const [ymin, ymax] = [props.graduationsY[0]!, props.graduationsY.at(-1)!];
  const pas = props.barres ? l / Math.max(n, 1) : l / Math.max(n - 1, 1);
  const x = (i: number) => MARGE.gauche + (props.barres ? pas * (i + 0.5) : n === 1 ? l / 2 : pas * i);
  const y = (v: number) => MARGE.haut + h - ((v - ymin) / (ymax - ymin || 1)) * h;
  const saut = Math.ceil(n / Math.max(2, Math.floor(l / 72)));

  const survoler = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left - MARGE.gauche;
    const i = props.barres ? Math.floor(px / pas) : Math.round(px / (pas || 1));
    setSurvol(i >= 0 && i < n ? i : null);
  };

  return (
    <div ref={ref} className="graphique">
      <svg width={largeur} height={props.hauteur} onMouseMove={survoler} onMouseLeave={() => setSurvol(null)} role="img">
        {props.graduationsY.map((g) => (
          <g key={g}>
            <line x1={MARGE.gauche} x2={largeur - MARGE.droite} y1={y(g)} y2={y(g)} className="graphique-grille" />
            <text x={MARGE.gauche - 10} y={y(g) + 3.5} textAnchor="end" className="graphique-axe">{props.format(g)}</text>
          </g>
        ))}
        {props.etiquettes.map((e, i) => (i % saut === 0 || i === n - 1) && (n - 1 - i >= saut || i === n - 1) && (
          <text key={i} x={x(i)} y={props.hauteur - 8} textAnchor={!props.barres && i === n - 1 && n > 1 ? 'end' : 'middle'} className="graphique-axe">{e}</text>
        ))}
        {survol !== null && !props.barres && (
          <line x1={x(survol)} x2={x(survol)} y1={MARGE.haut} y2={MARGE.haut + h} className="graphique-repere" />
        )}
        {props.enfants({ x, y, pas, bas: MARGE.haut + h, survol })}
      </svg>
      {survol !== null && (
        <div className="chart-tip graphique-bulle" style={{ left: x(survol) > largeur / 2 ? x(survol) - 196 : x(survol) + 14 }}>
          <div className="graphique-bulle-titre">{props.etiquettes[survol]}</div>
          {props.bulle(survol)}
        </div>
      )}
    </div>
  );
}

const LigneBulle = ({ couleur, nom, valeur }: { couleur: string; nom: string; valeur: string }) => (
  <div className="graphique-bulle-ligne">
    <span><i style={{ background: couleur }} />{nom}</span>
    <b>{valeur}</b>
  </div>
);

export function Courbes(props: {
  etiquettes: string[];
  series: Serie[];
  format?: (v: number) => string;
  formatBulle?: (v: number) => string;
  hauteur?: number;
  zero?: boolean;
}) {
  const id = useId().replace(/:/g, '');
  const format = props.format ?? compact;
  const toutes = props.series.flatMap((s) => s.valeurs);
  if (!toutes.length) return <div className="small muted graphique-vide">Aucune donnée sur la période.</div>;
  const gy = graduations(props.zero ? Math.min(0, ...toutes) : Math.min(...toutes), Math.max(...toutes));
  return (
    <Cadre
      hauteur={props.hauteur ?? 240}
      etiquettes={props.etiquettes}
      graduationsY={gy}
      format={format}
      bulle={(i) => props.series.map((s) => (
        <LigneBulle key={s.nom} couleur={s.couleur} nom={s.nom} valeur={(props.formatBulle ?? format)(s.valeurs[i] ?? 0)} />
      ))}
      enfants={({ x, y, bas, survol }) => (
        <>
          <defs>
            {props.series.map((s, k) => (
              <linearGradient key={k} id={`${id}-${k}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={s.couleur} stopOpacity={0.28} />
                <stop offset="100%" stopColor={s.couleur} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          {props.series.map((s, k) => {
            const d = cheminLisse(s.valeurs.map((v, i) => [x(i), y(v)]));
            return (
              <g key={s.nom}>
                {s.aire && s.valeurs.length > 1 && (
                  <path d={`${d} L${x(s.valeurs.length - 1)},${bas} L${x(0)},${bas} Z`} fill={`url(#${id}-${k})`} />
                )}
                <path d={d} fill="none" stroke={s.couleur} strokeWidth={s.pointille ? 1.75 : 2.5} strokeLinecap="round"
                  strokeLinejoin="round" strokeDasharray={s.pointille ? '6 5' : undefined} />
                {survol !== null && s.valeurs[survol] !== undefined && (
                  <circle cx={x(survol)} cy={y(s.valeurs[survol]!)} r={4.5} fill="#fff" stroke={s.couleur} strokeWidth={2.5} />
                )}
              </g>
            );
          })}
        </>
      )}
    />
  );
}

export function Barres(props: {
  etiquettes: string[];
  valeurs: number[];
  couleur: string;
  nom: string;
  format?: (v: number) => string;
  formatBulle?: (v: number) => string;
  detail?: (i: number) => string;
  hauteur?: number;
}) {
  const id = useId().replace(/:/g, '');
  const format = props.format ?? compact;
  const gy = graduations(Math.min(0, ...props.valeurs), Math.max(0, ...props.valeurs));
  return (
    <Cadre
      barres
      hauteur={props.hauteur ?? 240}
      etiquettes={props.etiquettes}
      graduationsY={gy}
      format={format}
      bulle={(i) => (
        <>
          <LigneBulle couleur={props.couleur} nom={props.nom} valeur={(props.formatBulle ?? format)(props.valeurs[i] ?? 0)} />
          {props.detail && <div className="graphique-bulle-detail">{props.detail(i)}</div>}
        </>
      )}
      enfants={({ x, y, pas, survol }) => (
        <>
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={props.couleur} stopOpacity={1} />
              <stop offset="100%" stopColor={props.couleur} stopOpacity={0.55} />
            </linearGradient>
          </defs>
          {props.valeurs.map((v, i) => {
            const l = Math.min(28, pas * 0.56);
            const haut = Math.min(y(v), y(0));
            const h = Math.abs(y(v) - y(0));
            const r = Math.min(6, l / 2, h);
            const x0 = x(i) - l / 2;
            return (
              <g key={i}>
                <rect x={x(i) - pas / 2 + 2} y={14} width={pas - 4} height={y(gy[0]!) - 14} rx={6} className={survol === i ? 'graphique-colonne on' : 'graphique-colonne'} />
                {h > 0 && (
                  <path
                    d={`M${x0},${haut + h} V${haut + r} Q${x0},${haut} ${x0 + r},${haut} H${x0 + l - r} Q${x0 + l},${haut} ${x0 + l},${haut + r} V${haut + h} Z`}
                    fill={`url(#${id})`} opacity={survol === null || survol === i ? 1 : 0.45}
                  />
                )}
              </g>
            );
          })}
        </>
      )}
    />
  );
}

/** Petite courbe sans axe, pour les indicateurs. */
export function Tendance(props: { valeurs: number[]; couleur: string; hauteur?: number }) {
  const id = useId().replace(/:/g, '');
  const { ref, largeur } = useLargeur(60);
  const hauteur = props.hauteur ?? 40;
  const v = props.valeurs;
  if (v.length < 2) return <div ref={ref} style={{ height: hauteur }} />;
  const [min, max] = [Math.min(...v), Math.max(...v)];
  const y = (x: number) => 3 + (hauteur - 6) * (1 - (x - min) / (max - min || 1));
  const x = (i: number) => (i / (v.length - 1)) * (largeur - 4) + 2;
  const d = cheminLisse(v.map((q, i) => [x(i), y(q)]));
  return (
    <div ref={ref} className="tendance">
      <svg width={largeur} height={hauteur} aria-hidden>
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={props.couleur} stopOpacity={0.3} />
            <stop offset="100%" stopColor={props.couleur} stopOpacity={0} />
          </linearGradient>
        </defs>
        <path d={`${d} L${x(v.length - 1)},${hauteur} L${x(0)},${hauteur} Z`} fill={`url(#${id})`} />
        <path d={d} fill="none" stroke={props.couleur} strokeWidth={2} strokeLinecap="round" />
        <circle cx={x(v.length - 1)} cy={y(v.at(-1)!)} r={3} fill={props.couleur} />
      </svg>
    </div>
  );
}

/** Anneau de répartition ; le centre porte le total. Les parts négatives n'y figurent pas, le tableau les montre. */
export function Anneau(props: { parts: { code: string; valeur: number; couleur: string }[]; centre: ReactNode; taille?: number }) {
  const taille = props.taille ?? 168;
  const [survol, setSurvol] = useState<string | null>(null);
  const r = 46;
  const c = 2 * Math.PI * r;
  const positives = props.parts.filter((p) => p.valeur > 0);
  const total = positives.reduce((t, p) => t + p.valeur, 0);
  const ecart = positives.length > 1 ? 2.2 : 0;
  let cumul = 0;
  return (
    <div className="anneau" style={{ width: taille, height: taille }}>
      <svg viewBox="0 0 120 120" width={taille} height={taille} role="img" aria-label="Répartition par classe d’actifs">
        <g transform="rotate(-90 60 60)">
          <circle cx={60} cy={60} r={r} fill="none" stroke="#eef1f6" strokeWidth={11} />
          {total > 0 && positives.map((p) => {
            const l = (p.valeur / total) * c;
            const visible = Math.max(l - ecart, 0.6);
            const arc = (
              <circle key={p.code} cx={60} cy={60} r={r} fill="none" stroke={p.couleur}
                strokeWidth={survol === p.code ? 14 : 11}
                strokeDasharray={`${visible} ${c - visible}`} strokeDashoffset={-(cumul + ecart / 2)}
                onMouseEnter={() => setSurvol(p.code)} onMouseLeave={() => setSurvol(null)} className="anneau-arc" />
            );
            cumul += l;
            return arc;
          })}
        </g>
      </svg>
      <div className="anneau-centre">{props.centre}</div>
    </div>
  );
}
