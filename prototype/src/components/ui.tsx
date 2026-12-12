import { useEffect, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { OpStatus, KycStatus, Operation } from '../data/mock';
import { STATUS_LABEL } from '../data/mock';
import { useStore, type Check } from '../state/store';
import { num } from '../lib/format';

type Tone = 'green' | 'red' | 'amber' | 'blue' | 'violet' | 'grey' | 'navy' | 'gold';

export function Badge({ tone = 'grey', dot, children }: { tone?: Tone; dot?: boolean; children: ReactNode }) {
  return (
    <span className={`badge b-${tone}`}>
      {dot && <span className="dot" />}
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: OpStatus }) {
  const tone: Record<OpStatus, Tone> = {
    DEMANDE_CLIENT: 'violet',
    SAISIE: 'amber',
    VALIDEE_N1: 'blue',
    COMPTABILISEE: 'green',
    REJETEE: 'red',
  };
  return <Badge tone={tone[status]} dot>{STATUS_LABEL[status]}</Badge>;
}

export function KycBadge({ kyc }: { kyc: KycStatus }) {
  const tone: Record<KycStatus, Tone> = { Validé: 'green', Incomplet: 'red', 'Expire bientôt': 'amber', Expiré: 'red' };
  return <Badge tone={tone[kyc]} dot>KYC {kyc.toLowerCase()}</Badge>;
}

export function Card({ title, actions, children, flush, className = '' }: {
  title?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-head">
          {typeof title === 'string' ? <h3>{title}</h3> : title}
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      <div className={`card-body ${flush ? 'flush' : ''}`}>{children}</div>
    </section>
  );
}

export function PageHead({ crumb, title, sub, actions }: { crumb?: ReactNode; title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        {crumb && <div className="breadcrumb">{crumb}</div>}
        <h1>{title}</h1>
        {sub && <div className="muted" style={{ marginTop: 4 }}>{sub}</div>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export interface Slice {
  label: string;
  value: number;
  color: string;
}

export function Donut({ slices, size = 190, thickness = 26, center }: { slices: Slice[]; size?: number; thickness?: number; center?: ReactNode }) {
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const total = slices.reduce((s, x) => s + Math.max(0, x.value), 0) || 1;
  let offset = 0;
  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef0f3" strokeWidth={thickness} />
        {slices.map((s) => {
          const len = (Math.max(0, s.value) / total) * c;
          const el = (
            <circle
              key={s.label}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth={thickness}
              strokeDasharray={`${Math.max(0, len - 1.5)} ${c}`}
              strokeDashoffset={-offset}
            />
          );
          offset += len;
          return el;
        })}
      </svg>
      {center && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>{center}</div>
      )}
    </div>
  );
}

export function Drawer({ onClose, head, children, foot }: { onClose: () => void; head: ReactNode; children: ReactNode; foot?: ReactNode }) {
  useEscape(onClose);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer">
        <div className="drawer-head row-between">
          <div className="grow">{head}</div>
          <button className="btn ghost sm" onClick={onClose} aria-label="Fermer"><X /></button>
        </div>
        <div className="drawer-body">{children}</div>
        {foot && <div className="drawer-foot">{foot}</div>}
      </aside>
    </div>
  );
}

export function Modal({ onClose, title, children, foot, wide, className = '' }: {
  onClose: () => void; title?: ReactNode; children: ReactNode; foot?: ReactNode; wide?: boolean; className?: string;
}) {
  useEscape(onClose);
  return (
    <div className="overlay center" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''} ${className}`}>
        {title && <div className="modal-head row-between"><h3 style={{ fontSize: 16 }}>{title}</h3><button className="btn ghost sm no-print" onClick={onClose}><X /></button></div>}
        <div className="modal-body">{children}</div>
        {foot && <div className="modal-foot no-print">{foot}</div>}
      </div>
    </div>
  );
}

function useEscape(fn: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && fn();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [fn]);
}

export function Checks({ checks }: { checks: Check[] }) {
  return (
    <div>
      {checks.map((c) => (
        <div className="check" key={c.label}>
          {c.ok ? <CheckCircle2 className="pos" /> : <XCircle className="neg" />}
          <div className="grow">
            <div className={c.ok ? '' : 'neg bold'}>{c.label}</div>
            {c.detail && <div className="xs muted">{c.detail}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Banner({ tone, children }: { tone: 'warn' | 'danger' | 'info' | 'ok'; children: ReactNode }) {
  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'info' ? Info : AlertTriangle;
  return <div className={`banner ${tone}`}><Icon /><div>{children}</div></div>;
}

export function Toasts() {
  const { toasts } = useStore();
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          {t.tone === 'warn' ? <AlertTriangle /> : t.tone === 'info' ? <Info /> : <CheckCircle2 />}
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)} type="button">
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function NumInput({ value, onChange, suffix, dec = 0 }: { value: number; onChange: (n: number) => void; suffix?: string; dec?: number }) {
  return (
    <div className="input-affix">
      <input
        className="input num"
        value={Number.isFinite(value) ? num(value, dec) : ''}
        onChange={(e) => {
          const raw = e.target.value.replace(/\s|\u202f|\u00a0/g, '').replace(',', '.');
          const n = Number(raw);
          if (!Number.isNaN(n)) onChange(n);
        }}
      />
      {suffix && <span>{suffix}</span>}
    </div>
  );
}

export function Stepper({ op }: { op: Operation }) {
  const labels = ['Saisie', 'Validation N1', 'Validation N2 · comptabilisée'];
  const doneCount: Record<OpStatus, number> = {
    DEMANDE_CLIENT: 0, SAISIE: 1, VALIDEE_N1: 2, COMPTABILISEE: 3, REJETEE: op.n1By ? 2 : 1,
  };
  const done = doneCount[op.status];
  return (
    <div className="stepper">
      {labels.map((l, i) => {
        let cls = '';
        if (i < done) cls = 'done';
        else if (i === done) cls = op.status === 'REJETEE' ? 'fail' : 'current';
        return (
          <div key={l} className="row" style={{ flex: i < 2 ? 1 : undefined, gap: 0 }}>
            <div className={`step ${cls}`}>
              <span className="bullet">{cls === 'done' ? '✓' : cls === 'fail' ? '✕' : i + 1}</span>
              {l}
            </div>
            {i < 2 && <div className={`step-line ${i < done - 1 ? 'done' : ''}`} />}
          </div>
        );
      })}
    </div>
  );
}
