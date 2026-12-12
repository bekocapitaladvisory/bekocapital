import { useMemo, useState } from 'react';
import { CheckCircle2, FileText, Printer, Scale, Send } from 'lucide-react';
import { CLIENTS, type Account } from '../data/mock';
import { useStore } from '../state/store';
import { usePersist } from '../lib/persist';
import { addDays, daysBetween, fdate, num, pct, splitPercent, TODAY, xaf } from '../lib/format';
import { ASSET_CLASSES, CLASS_COLORS, instrumentById, isDebt, lineAccrued, lineValue, totals, type AssetClass } from '../lib/portfolio';
import { analyse, fitCurve, SEED_POINTS } from '../lib/pricing';
import { Badge, Banner, Card, Modal, PageHead, Seg } from '../components/ui';
import LineChart from '../components/Chart';
import { Letterhead } from '../components/StatementSheet';

const FUND = {
  name: 'FCP Beko Trésor',
  isin: 'CM000FCPBKT1',
  type: 'FCP obligataire · titres publics CEMAC',
  depositary: 'Afriland First Bank',
  units: 154_596,
  cash: 18_000_000,
  mgmtFee: 0.015,
  depFee: 0.001,
  otherLiabilities: 150_000,
  lastFeeDate: '2026-09-30',
  hurdle: 0.05,
  perfFee: 0.1,
  navYearStart: 10_820,
  navPrev: 11_245,
  holdings: [
    { instrumentId: 'OTA-CM-2031', qty: 600_000_000 },
    { instrumentId: 'OTA-CM-2029', qty: 400_000_000 },
    { instrumentId: 'BTA-CM-26S', qty: 300_000_000 },
    { instrumentId: 'BTA-CM-52S', qty: 200_000_000 },
    { instrumentId: 'OBL-CDL-2030', qty: 200_000_000 },
  ],
};

interface Flow { id: string; client: string; kind: 'Souscription' | 'Rachat'; units: number; channel: string }
const SEED_FLOWS: Flow[] = [
  { id: 'SR-1021', client: 'Mutuelle des Enseignants du Centre', kind: 'Souscription', units: 2_000, channel: 'Intranet' },
  { id: 'SR-1022', client: 'M. KAMGA Jean-Pierre', kind: 'Souscription', units: 50, channel: 'Intranet' },
  { id: 'OP-2026-001844', client: 'Mme NGO BASSONG Hélène', kind: 'Rachat', units: 100, channel: 'Extranet' },
];

type Model = 'Prudent' | 'Équilibré' | 'Dynamique';
const MODELS: Record<Model, Record<AssetClass, number>> = {
  Prudent: { Espèces: 5, 'Bons du Trésor': 40, Obligations: 50, Actions: 0, OPCVM: 5 },
  Équilibré: { Espèces: 5, 'Bons du Trésor': 20, Obligations: 50, Actions: 20, OPCVM: 5 },
  Dynamique: { Espèces: 5, 'Bons du Trésor': 10, Obligations: 35, Actions: 45, OPCVM: 5 },
};
const VEHICLE: Partial<Record<AssetClass, string>> = {
  'Bons du Trésor': 'BTA-CM-52S',
  Obligations: 'OTA-CM-2031',
  Actions: 'ACT-CDS',
  OPCVM: 'OPCVM-BKT',
};
const MANDATES = [
  { id: 'MG-001', accountId: 'CT-0001-01', model: 'Prudent' as Model, since: '2024-01-15' },
  { id: 'MG-002', accountId: 'CT-0002-01', model: 'Équilibré' as Model, since: '2023-03-01' },
  { id: 'MG-003', accountId: 'CT-0005-01', model: 'Prudent' as Model, since: '2022-02-03' },
];
const TOLERANCE = 5;
const BROKERAGE = 0.005;
const VAT = 0.1925;

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function navHistory(today: number) {
  const anchors: [string, number][] = [['2025-10-06', 10_700], ['2025-12-31', FUND.navYearStart], ['2026-10-05', FUND.navPrev], [TODAY, today]];
  const r = rng(42);
  const out: { date: string; nav: number }[] = [];
  for (let k = 0; k < anchors.length - 1; k++) {
    const [d0, v0] = anchors[k];
    const [d1, v1] = anchors[k + 1];
    const span = daysBetween(d0, d1);
    for (let d = 0; d < span; d += 7) {
      const noise = d === 0 ? 0 : (r() - 0.5) * 9;
      out.push({ date: addDays(d0, d), nav: v0 + ((v1 - v0) * d) / span + noise });
    }
  }
  out.push({ date: TODAY, nav: today });
  return out;
}

function computeNav() {
  const lines = FUND.holdings.map((h) => {
    const inst = instrumentById(h.instrumentId)!;
    const p = { instrumentId: h.instrumentId, qty: h.qty, blocked: 0, cmp: inst.price };
    return { inst, qty: h.qty, value: lineValue(p, inst), accrued: lineAccrued(p, inst) };
  });
  const securities = lines.reduce((s, l) => s + l.value, 0);
  const accrued = lines.reduce((s, l) => s + l.accrued, 0);
  const gross = securities + accrued + FUND.cash;
  const days = daysBetween(FUND.lastFeeDate, TODAY);
  const mgmt = (gross * FUND.mgmtFee * days) / 365;
  const dep = (gross * FUND.depFee * days) / 365;
  const net = gross - mgmt - dep - FUND.otherLiabilities;
  return { lines, securities, accrued, gross, mgmt, dep, other: FUND.otherLiabilities, net, nav: net / FUND.units, days };
}

type NavStatus = 'CALCULEE' | 'VALIDEE' | 'PUBLIEE';

export default function AssetManagement() {
  const [tab, setTab] = usePersist<'opcvm' | 'mandats'>('am.tab', 'opcvm');
  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        crumb={<><span>Phase 2</span><span>›</span><span>FON-09</span></>}
        title="Gestion d’actifs"
        sub="OPCVM (valeur liquidative, souscriptions-rachats, ratios, frais, performance) et mandats de gestion (portefeuilles modèles, rééquilibrage)"
        actions={<Seg value={tab} onChange={setTab} options={[{ value: 'opcvm', label: 'OPCVM · FCP Beko Trésor' }, { value: 'mandats', label: 'Mandats de gestion' }]} />}
      />
      {tab === 'opcvm' ? <Fund /> : <Mandates />}
    </div>
  );
}

function Fund() {
  const { user, notify } = useStore();
  const [status, setStatus] = usePersist<{ s: NavStatus; by: string; at: string; validatedBy?: string }>('am.nav', { s: 'CALCULEE', by: 'Marie Atangana', at: `${fdate(TODAY)} 17:42` });
  const [flows] = usePersist<Flow[]>('am.flows', SEED_FLOWS);
  const [report, setReport] = useState(false);
  const n = useMemo(computeNav, []);
  const history = useMemo(() => navHistory(n.nav), [n.nav]);
  const curve = useMemo(() => fitCurve(SEED_POINTS, 'NS'), []);

  const dayChange = n.nav / FUND.navPrev - 1;
  const ytd = n.nav / FUND.navYearStart - 1;
  const oneYear = n.nav / history[0].nav - 1;
  const hurdleYtd = (FUND.hurdle * daysBetween('2025-12-31', TODAY)) / 365;
  const perfProvision = Math.max(0, (ytd - hurdleYtd) * n.net * FUND.perfFee);

  const byIssuer = new Map<string, number>();
  let publicDebt = 0;
  let wDuration = 0;
  for (const l of n.lines) {
    byIssuer.set(l.inst.issuer, (byIssuer.get(l.inst.issuer) ?? 0) + l.value + l.accrued);
    if (l.inst.type === 'OTA' || l.inst.type === 'BTA') publicDebt += l.value + l.accrued;
    const a = analyse(l.inst, curve);
    if (a) wDuration += a.sensitivity * (l.value + l.accrued);
  }
  const maxPrivate = Math.max(...[...byIssuer.entries()].filter(([k]) => !k.startsWith('État') && !k.startsWith('République')).map(([, v]) => v));
  const ratios = [
    { label: 'Titres publics CEMAC', rule: '≥ 60 % de l’actif', value: publicDebt / n.gross, limit: 0.6, min: true },
    { label: 'Un même émetteur privé', rule: '≤ 15 % de l’actif', value: maxPrivate / n.gross, limit: 0.15, min: false },
    { label: 'Liquidités', rule: '≥ 2 % de l’actif', value: FUND.cash / n.gross, limit: 0.02, min: true },
    { label: 'Emprunts d’espèces', rule: '≤ 10 % de l’actif net', value: 0, limit: 0.1, min: false },
    { label: 'Sensibilité du portefeuille', rule: '≤ 4,00', value: wDuration / (n.gross - FUND.cash), limit: 4, min: false, plain: true },
  ].map((r) => {
    const breach = r.min ? r.value < r.limit : r.value > r.limit;
    const near = !breach && (r.min ? r.value < r.limit * 1.15 : r.value > r.limit * 0.8);
    return { ...r, breach, near };
  });

  const subs = flows.filter((f) => f.kind === 'Souscription').reduce((s, f) => s + f.units, 0);
  const reds = flows.filter((f) => f.kind === 'Rachat').reduce((s, f) => s + f.units, 0);

  const validate = () => {
    if (user.role !== 'MO') return notify('La validation de la VL relève du middle office (contrôle).', 'warn');
    if (status.by === user.name) return notify('Quatre yeux : vous avez calculé cette VL.', 'warn');
    setStatus({ ...status, s: 'VALIDEE', validatedBy: user.name });
    notify('VL validée. Souscriptions et rachats du jour exécutés à cette valeur.');
  };
  const publish = () => {
    setStatus({ ...status, s: 'PUBLIEE' });
    notify('VL publiée : extranet, site BEKO, BVMAC et dépositaire de l’OPCVM notifiés.');
  };

  return (
    <>
      <div className="grid g-4">
        <div className="card kpi accent">
          <div className="kpi-label">Valeur liquidative du {fdate(TODAY)}</div>
          <div className="kpi-value">{num(n.nav, 2)}<small>XAF</small></div>
          <div className="kpi-foot">{dayChange >= 0 ? '+' : ''}{num(dayChange * 100, 3)} % vs {num(FUND.navPrev, 2)} la veille</div>
        </div>
        <div className="card kpi"><div className="kpi-label">Actif net</div><div className="kpi-value">{num(n.net / 1e9, 3)}<small>Md XAF</small></div><div className="kpi-foot">{num(FUND.units)} parts en circulation</div></div>
        <div className="card kpi"><div className="kpi-label">Performance depuis le 01/01</div><div className="kpi-value pos">+{num(ytd * 100, 2)} %</div><div className="kpi-foot">1 an glissant +{num(oneYear * 100, 2)} %</div></div>
        <div className={`card kpi ${ratios.some((r) => r.breach) ? 'danger' : ''}`}>
          <div className="kpi-label">Ratios réglementaires</div>
          <div className={`kpi-value ${ratios.some((r) => r.breach) ? 'neg' : ''}`}>{ratios.filter((r) => !r.breach).length} / {ratios.length}</div>
          <div className="kpi-foot">{ratios.filter((r) => r.breach).length} dépassement · {ratios.filter((r) => r.near).length} proche de la limite</div>
        </div>
      </div>

      <div className="grid g-main" style={{ alignItems: 'start' }}>
        <Card
          title="Calcul de la valeur liquidative"
          flush
          actions={
            <>
              {status.s === 'CALCULEE' && <><Badge tone="amber" dot>Calculée par {status.by}</Badge><button className="btn sm gold" onClick={validate}><CheckCircle2 /> Valider (N2)</button></>}
              {status.s === 'VALIDEE' && <><Badge tone="blue" dot>Validée par {status.validatedBy}</Badge><button className="btn sm primary" onClick={publish}><Send /> Publier</button></>}
              {status.s === 'PUBLIEE' && <Badge tone="green" dot>Publiée · {status.validatedBy}</Badge>}
            </>
          }
        >
          <table className="tbl dense">
            <thead><tr><th>Composante</th><th className="num">Nominal / qté</th><th className="num">Cours</th><th className="num">Valeur</th><th className="num">Coupon couru</th><th className="num">% actif</th></tr></thead>
            <tbody>
              {n.lines.map((l) => (
                <tr key={l.inst.id}>
                  <td><div className="cell-title">{l.inst.short}</div><div className="cell-sub">{l.inst.issuer}</div></td>
                  <td className="num">{num(l.qty)}</td>
                  <td className="num">{num(l.inst.price, 2)} %</td>
                  <td className="num">{num(l.value)}</td>
                  <td className="num">{num(l.accrued)}</td>
                  <td className="num">{num(((l.value + l.accrued) / n.gross) * 100, 2)} %</td>
                </tr>
              ))}
              <tr><td>Liquidités · {FUND.depositary}</td><td /><td /><td className="num">{num(FUND.cash)}</td><td /><td className="num">{num((FUND.cash / n.gross) * 100, 2)} %</td></tr>
              <tr><td className="bold">Actif brut</td><td /><td /><td className="num bold" colSpan={2}>{num(n.gross)}</td><td className="num">100,00 %</td></tr>
              <tr><td className="muted">− Frais de gestion courus ({num(FUND.mgmtFee * 100, 2)} %/an · {n.days} j)</td><td /><td /><td className="num neg" colSpan={2}>−{num(n.mgmt)}</td><td /></tr>
              <tr><td className="muted">− Frais du dépositaire ({num(FUND.depFee * 100, 2)} %/an · {n.days} j)</td><td /><td /><td className="num neg" colSpan={2}>−{num(n.dep)}</td><td /></tr>
              <tr><td className="muted">− Autres passifs (commissaire aux comptes, COSUMAF)</td><td /><td /><td className="num neg" colSpan={2}>−{num(n.other)}</td><td /></tr>
            </tbody>
            <tfoot>
              <tr><td>Actif net</td><td /><td /><td className="num" colSpan={2}>{num(n.net)}</td><td /></tr>
              <tr><td>÷ Parts en circulation</td><td /><td /><td className="num" colSpan={2}>{num(FUND.units)}</td><td /></tr>
              <tr><td>Valeur liquidative</td><td /><td /><td className="num" colSpan={2} style={{ fontSize: 15 }}>{num(n.nav, 2)} XAF</td><td /></tr>
            </tfoot>
          </table>
        </Card>

        <div className="stack">
          <Card title="Ratios et limites du prospectus" flush>
            {ratios.map((r) => (
              <div key={r.label} className="alert-item" style={{ alignItems: 'center' }}>
                <div className="grow">
                  <div className="small bold">{r.label}</div>
                  <div className="xs muted">{r.rule}</div>
                </div>
                <div className="tnum bold">{r.plain ? num(r.value, 2) : pct(r.value)}</div>
                <Badge tone={r.breach ? 'red' : r.near ? 'amber' : 'green'} dot>{r.breach ? 'Dépassement' : r.near ? 'Proche' : 'Conforme'}</Badge>
              </div>
            ))}
          </Card>
          {ratios.some((r) => r.breach) && (
            <Banner tone="danger">
              Ratio de liquidités sous le minimum. Alerte transmise au gérant et au RCCI ; régularisation attendue sous 5 jours ouvrés
              (par exemple, encaissement du BTA 26 semaines ou réduction des souscriptions de titres).
            </Banner>
          )}
          <Card title="Frais">
            <div className="breakdown">
              <span className="muted">Frais de gestion du jour</span><span className="tnum">{xaf((n.gross * FUND.mgmtFee) / 365)}</span>
              <span className="muted">Frais du dépositaire du jour</span><span className="tnum">{xaf((n.gross * FUND.depFee) / 365)}</span>
              <span className="muted">Objectif de performance (prorata)</span><span className="tnum">{num(hurdleYtd * 100, 2)} %</span>
              <span className="muted">Performance depuis le 01/01</span><span className="tnum">{num(ytd * 100, 2)} %</span>
              <div className="sep" />
              <b>Provision commission de surperformance ({num(FUND.perfFee * 100, 0)} %)</b><b className="tnum">{xaf(perfProvision)}</b>
            </div>
          </Card>
        </div>
      </div>

      <div className="grid g-main" style={{ alignItems: 'start' }}>
        <Card
          title="Évolution de la valeur liquidative"
          actions={<button className="btn sm" onClick={() => setReport(true)}><FileText /> Rapport aux porteurs</button>}
        >
          <LineChart
            height={250}
            series={[
              { id: 'nav', label: 'VL', color: '#14315E', points: history.map((h) => ({ x: daysBetween(history[0].date, h.date), y: h.nav })), area: true },
              { id: 'bm', label: 'Indice (BTA 52 sem. + 0,5 %)', color: '#C9A23F', dashed: true, points: history.map((h) => { const d = daysBetween(history[0].date, h.date); return { x: d, y: history[0].nav * (1 + 0.0495 * d / 365) }; }) },
            ]}
            xTicks={[0, 87, 178, 268, 365]}
            xFmt={(d) => { const iso = addDays(history[0].date, d); return `${iso.slice(5, 7)}/${iso.slice(2, 4)}`; }}
            hoverFmt={(d) => fdate(addDays(history[0].date, d))}
            yFmt={(v) => num(v, 0)}
          />
        </Card>
        <Card title={`Souscriptions et rachats · VL du ${fdate(TODAY)}`} flush>
          <table className="tbl dense">
            <thead><tr><th>Réf.</th><th>Porteur · sens</th><th className="num">Parts</th><th className="num">Montant</th></tr></thead>
            <tbody>
              {flows.map((f) => (
                <tr key={f.id}>
                  <td className="mono">{f.id}{f.channel === 'Extranet' && <div><Badge tone="violet">Extranet</Badge></div>}</td>
                  <td className="small">{f.client}<div style={{ marginTop: 3 }}><Badge tone={f.kind === 'Souscription' ? 'blue' : 'gold'}>{f.kind}</Badge></div></td>
                  <td className="num">{num(f.units)}</td>
                  <td className="num">{num(f.units * n.nav)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={2}>Solde net</td><td className="num">{subs - reds >= 0 ? '+' : ''}{num(subs - reds)}</td><td className="num">{num((subs - reds) * n.nav)}</td></tr></tfoot>
          </table>
          <div className="xs muted" style={{ padding: '10px 18px 14px' }}>
            Ordres centralisés avant 12 h, exécutés sur la VL du jour (prix inconnu). {status.s === 'CALCULEE' ? 'En attente de validation de la VL.' : 'Exécutés · avis transmis aux porteurs.'}
          </div>
        </Card>
      </div>

      {report && <HolderReport n={n} ytd={ytd} oneYear={oneYear} onClose={() => setReport(false)} />}
    </>
  );
}

function HolderReport({ n, ytd, oneYear, onClose }: { n: ReturnType<typeof computeNav>; ytd: number; oneYear: number; onClose: () => void }) {
  const classes = new Map<string, number>();
  for (const l of n.lines) {
    const k = l.inst.type === 'BTA' ? 'Bons du Trésor' : l.inst.type === 'OTA' ? 'Obligations du Trésor' : 'Obligations privées';
    classes.set(k, (classes.get(k) ?? 0) + l.value + l.accrued);
  }
  classes.set('Liquidités', FUND.cash);
  const entries = [...classes.entries()];
  const pcts = splitPercent(entries.map(([, v]) => v), 2);
  return (
    <Modal onClose={onClose} wide className="print-area" title="Rapport aux porteurs" foot={<><button className="btn" onClick={onClose}>Fermer</button><button className="btn primary" onClick={() => window.print()}><Printer /> Imprimer / PDF</button></>}>
      <div className="sheet">
        <Letterhead title="Rapport aux porteurs" sub={`${FUND.name} · ${FUND.isin} · au ${fdate(TODAY)}`} />
        <table>
          <tbody>
            <tr><td>Catégorie</td><td style={{ textAlign: 'right' }}>{FUND.type}</td></tr>
            <tr><td>Dépositaire</td><td style={{ textAlign: 'right' }}>{FUND.depositary}</td></tr>
            <tr><td>Valeur liquidative</td><td style={{ textAlign: 'right' }}>{num(n.nav, 2)} XAF</td></tr>
            <tr><td>Actif net</td><td style={{ textAlign: 'right' }}>{num(n.net)} XAF</td></tr>
            <tr><td>Performance depuis le 01/01 · 1 an</td><td style={{ textAlign: 'right' }}>+{num(ytd * 100, 2)} % · +{num(oneYear * 100, 2)} %</td></tr>
          </tbody>
        </table>
        <table>
          <thead><tr><th>Composition</th><th style={{ textAlign: 'right' }}>Montant (XAF)</th><th style={{ textAlign: 'right' }}>Poids</th></tr></thead>
          <tbody>
            {entries.map(([k, v], i) => <tr key={k}><td>{k}</td><td style={{ textAlign: 'right' }}>{num(v)}</td><td style={{ textAlign: 'right' }}>{num(pcts[i], 2)} %</td></tr>)}
            <tr><td><b>Actif brut</b></td><td style={{ textAlign: 'right' }}><b>{num(n.gross)}</b></td><td style={{ textAlign: 'right' }}><b>100,00 %</b></td></tr>
          </tbody>
        </table>
        <div className="foot">Les performances passées ne préjugent pas des performances futures. Document établi par BEKO Capital Advisory, société de gestion, et transmis au dépositaire de l’OPCVM.</div>
      </div>
    </Modal>
  );
}

interface Trade { instrumentId: string; side: 'ACHAT' | 'VENTE'; qty: number; amount: number; cls: AssetClass }

function proposal(acc: Account, model: Model): Trade[] {
  const t = totals([acc]);
  const trades: Trade[] = [];
  for (const cls of ASSET_CLASSES) {
    const vehicle = VEHICLE[cls];
    if (!vehicle) continue;
    const inst = instrumentById(vehicle)!;
    const target = (MODELS[model][cls] / 100) * t.total;
    const diff = target - t.byClass[cls];
    if (Math.abs(diff) < t.total * 0.01) continue;
    if (diff < 0) {
      const held = acc.positions.find((p) => {
        const i = instrumentById(p.instrumentId);
        if (!i) return false;
        return (cls === 'Actions' && i.type === 'ACT') || (cls === 'OPCVM' && i.type === 'OPCVM') || (cls === 'Bons du Trésor' && i.type === 'BTA') || (cls === 'Obligations' && (i.type === 'OTA' || i.type === 'OBL'));
      });
      if (!held) continue;
      const hi = instrumentById(held.instrumentId)!;
      const unit = isDebt(hi) ? hi.price / 100 : hi.price;
      const step = isDebt(hi) ? 1_000_000 : 1;
      const qty = Math.min(held.qty - held.blocked, Math.round(-diff / unit / step) * step);
      if (qty > 0) trades.push({ instrumentId: hi.id, side: 'VENTE', qty, amount: qty * unit, cls });
    } else {
      const unit = isDebt(inst) ? inst.price / 100 : inst.price;
      const step = isDebt(inst) ? 1_000_000 : 1;
      const qty = Math.round(diff / unit / step) * step;
      if (qty > 0) trades.push({ instrumentId: inst.id, side: 'ACHAT', qty, amount: qty * unit, cls });
    }
  }
  return trades.sort((a, b) => (a.side === b.side ? 0 : a.side === 'VENTE' ? -1 : 1));
}

function Mandates() {
  const { accounts, createOperation, notify } = useStore();
  const [sel, setSel] = usePersist('am.mandate', 'MG-001');
  const [sent, setSent] = usePersist<Record<string, string[]>>('am.sent', {});
  const m = MANDATES.find((x) => x.id === sel)!;
  const acc = accounts.find((a) => a.id === m.accountId)!;
  const client = CLIENTS.find((c) => c.id === acc.clientId)!;
  const t = totals([acc]);
  const actual = splitPercent(ASSET_CLASSES.map((c) => t.byClass[c]), 2);
  const trades = proposal(acc, m.model);

  const drift = (a: Account, model: Model) => {
    const tt = totals([a]);
    const p = splitPercent(ASSET_CLASSES.map((c) => tt.byClass[c]), 2);
    return Math.max(...ASSET_CLASSES.map((c, i) => Math.abs(p[i] - MODELS[model][c])));
  };

  const send = () => {
    const ids = trades.map((tr) => {
      const inst = instrumentById(tr.instrumentId)!;
      const price = inst.price;
      const accrued = (inst.type === 'OTA' || inst.type === 'OBL') && inst.rate && inst.lastCoupon ? (tr.qty * inst.rate * daysBetween(inst.lastCoupon, addDays(TODAY, 2))) / 365 : 0;
      const ht = tr.amount * BROKERAGE;
      const tva = ht * VAT;
      const isFund = inst.type === 'OPCVM';
      const amount = tr.side === 'ACHAT' ? tr.amount + accrued + ht + tva : isFund ? tr.amount : tr.amount + accrued - ht - tva;
      return createOperation({
        type: tr.side === 'ACHAT' ? 'SOUSCRIPTION' : isFund ? 'RACHAT_OPCVM' : 'VENTE',
        accountId: acc.id,
        instrumentId: inst.id,
        qty: tr.qty,
        price,
        accrued: Math.round(accrued),
        commissionHT: isFund ? undefined : Math.round(ht),
        tva: isFund ? undefined : Math.round(tva),
        amount: Math.round(amount),
        tradeDate: TODAY,
        valueDate: addDays(TODAY, 2),
        comment: `Ordre de gestion · rééquilibrage du mandat ${m.id} (${m.model})`,
      });
    });
    setSent((s) => ({ ...s, [m.id]: ids }));
    notify(`${ids.length} ordres de gestion transmis à la corbeille de validation (N1 / N2).`);
  };

  return (
    <>
      <div className="grid g-3">
        {MANDATES.map((x) => {
          const a = accounts.find((y) => y.id === x.accountId)!;
          const c = CLIENTS.find((y) => y.id === a.clientId)!;
          const d = drift(a, x.model);
          return (
            <button
              key={x.id}
              type="button"
              className="card kpi"
              style={{ textAlign: 'left', cursor: 'pointer', borderColor: x.id === sel ? 'var(--navy-700)' : undefined, boxShadow: x.id === sel ? '0 0 0 3px rgba(27,55,101,0.12)' : undefined }}
              onClick={() => setSel(x.id)}
            >
              <div className="row-between"><span className="kpi-label">{x.id} · profil {x.model}</span><Badge tone={d > TOLERANCE ? 'red' : 'green'} dot>{d > TOLERANCE ? `Écart ${num(d, 1)} pts` : 'Dans la tolérance'}</Badge></div>
              <div className="bold" style={{ marginTop: 8 }}>{c.name}</div>
              <div className="kpi-foot">{a.id} · {xaf(totals([a]).total)} · depuis le {fdate(x.since)}</div>
            </button>
          );
        })}
      </div>

      <div className="grid g-main" style={{ alignItems: 'start' }}>
        <Card title={`Allocation réelle vs portefeuille modèle « ${m.model} »`} flush actions={<span className="xs muted">Tolérance ±{TOLERANCE} pts par classe</span>}>
          <table className="tbl">
            <thead><tr><th>Classe d’actifs</th><th className="num">Valeur</th><th className="num">Réel</th><th className="num">Cible</th><th className="num">Écart</th><th style={{ width: '34%' }}>Réel / cible</th></tr></thead>
            <tbody>
              {ASSET_CLASSES.map((c, i) => {
                const gap = actual[i] - MODELS[m.model][c];
                return (
                  <tr key={c}>
                    <td><span className="row"><span className="swatch" style={{ background: CLASS_COLORS[c] }} />{c}</span></td>
                    <td className="num">{num(t.byClass[c])}</td>
                    <td className="num">{num(actual[i], 2)} %</td>
                    <td className="num">{num(MODELS[m.model][c], 2)} %</td>
                    <td className="num"><Badge tone={Math.abs(gap) > TOLERANCE ? 'red' : 'green'}>{gap >= 0 ? '+' : ''}{num(gap, 2)}</Badge></td>
                    <td>
                      <div style={{ position: 'relative', height: 10, background: '#eef0f3', borderRadius: 5 }}>
                        <div style={{ width: `${Math.min(100, actual[i])}%`, height: 10, background: CLASS_COLORS[c], borderRadius: 5 }} />
                        <div style={{ position: 'absolute', top: -3, left: `${MODELS[m.model][c]}%`, width: 2, height: 16, background: 'var(--text)' }} title="Cible" />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr><td>Total</td><td className="num">{num(t.total)}</td><td className="num">100,00 %</td><td className="num">100,00 %</td><td colSpan={2} /></tr></tfoot>
          </table>
        </Card>

        <Card
          title="Proposition de rééquilibrage"
          flush
          actions={
            sent[m.id] ? <Badge tone="green" dot>Transmis · {sent[m.id].length} ordres</Badge> : (
              <button className="btn sm primary" disabled={!trades.length} onClick={send}><Scale /> Transmettre les ordres</button>
            )
          }
        >
          {trades.length === 0 ? (
            <div className="card-body"><Banner tone="ok">Portefeuille conforme au modèle : aucun ordre nécessaire.</Banner></div>
          ) : (
            <table className="tbl dense">
              <thead><tr><th>Sens</th><th>Titre</th><th className="num">Quantité</th><th className="num">Montant</th></tr></thead>
              <tbody>
                {trades.map((tr) => (
                  <tr key={tr.instrumentId + tr.side}>
                    <td><Badge tone={tr.side === 'ACHAT' ? 'blue' : 'gold'}>{tr.side === 'ACHAT' ? 'Achat' : 'Vente'}</Badge></td>
                    <td><div className="cell-title">{instrumentById(tr.instrumentId)!.short}</div><div className="cell-sub">{tr.cls}</div></td>
                    <td className="num">{num(tr.qty)}</td>
                    <td className="num">{num(tr.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="xs muted" style={{ padding: '10px 18px 14px' }}>
            Mandant : {client.name} · {client.extra['Profil investisseur'] ?? `profil ${m.model}`}. Montants hors coupon couru et frais. Les ordres passent par le circuit de
            validation N1 / N2 et les contrôles de provision avant exécution. {sent[m.id] && <>Réf. : {sent[m.id].join(', ')}.</>}
          </div>
        </Card>
      </div>
    </>
  );
}

