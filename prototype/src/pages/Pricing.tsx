import { useMemo } from 'react';
import { CheckCircle2, Download, RefreshCw, Send } from 'lucide-react';
import { INSTRUMENTS } from '../data/mock';
import { useStore } from '../state/store';
import { usePersist } from '../lib/persist';
import { fdate, nowStamp, num, TODAY } from '../lib/format';
import { analyse, curveRate, fitCurve, PARAM_HISTORY, SEED_POINTS, SPREADS, type CurvePoint } from '../lib/pricing';
import { Badge, Banner, Card, PageHead, Seg } from '../components/ui';
import LineChart from '../components/Chart';

type PubStatus = 'BROUILLON' | 'SOUMISE' | 'PUBLIEE';
interface Publication {
  status: PubStatus;
  submittedBy?: string;
  submittedAt?: string;
  publishedBy?: string;
  publishedAt?: string;
}

const GAP_THRESHOLD = 1;
const bp = (r: number) => `${num(r * 10_000, 0)} pb`;
const p2 = (r: number) => `${num(r * 100, 2)} %`;

export default function Pricing() {
  const { user, notify } = useStore();
  const [points, setPoints] = usePersist<CurvePoint[]>('pricing.points', SEED_POINTS);
  const [model, setModel] = usePersist<'NS' | 'NSS'>('pricing.model', 'NS');
  const [shock, setShock] = usePersist<'0' | '50' | '100' | '200'>('pricing.shock', '100');
  const [pub, setPub] = usePersist<Publication>('pricing.pub', { status: 'BROUILLON' });
  const [retained, setRetained] = usePersist<Record<string, string>>('pricing.retained', {});

  const fit = useMemo(() => fitCurve(points, model), [points, model]);
  const prev = PARAM_HISTORY[PARAM_HISTORY.length - 1];
  const jump = Math.abs(fit.b0 - prev.b0) > 0.0025 || Math.abs(fit.b1 - prev.b1) > 0.005 || (model === 'NS' && Math.abs(fit.l1 - prev.l1) > 0.6);

  const curve = useMemo(() => Array.from({ length: 121 }, (_, i) => ({ x: 0.1 + i * 0.1, y: curveRate(fit, 0.1 + i * 0.1) })), [fit]);
  const prevCurve = useMemo(() => curve.map((p) => ({ x: p.x, y: curveRate(prev, p.x) })), [curve, prev]);

  const bonds = useMemo(
    () => INSTRUMENTS.map((i) => analyse(i, fit)).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => a.maturityYears - b.maturityYears),
    [fit],
  );
  const flagged = bonds.filter((b) => !b.inst.priceSource.startsWith('Prix théorique') && Math.abs(b.gap) > GAP_THRESHOLD);
  const dy = Number(shock) / 10_000;

  const editPoint = (id: string, patch: Partial<CurvePoint>) => {
    setPoints((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    if (pub.status !== 'BROUILLON') setPub({ status: 'BROUILLON' });
  };

  const submit = () => {
    setPub({ status: 'SOUMISE', submittedBy: user.name, submittedAt: nowStamp() });
    notify('Courbe du jour soumise au middle office pour publication.');
  };
  const publish = () => {
    if (user.role !== 'MO') return notify('La publication de la courbe relève du middle office.', 'warn');
    if (pub.submittedBy === user.name) return notify('Quatre yeux : vous avez soumis cette courbe.', 'warn');
    setPub({ ...pub, status: 'PUBLIEE', publishedBy: user.name, publishedAt: nowStamp() });
    setRetained((r) => Object.fromEntries(Object.keys(r).map((k) => [k, 'validé'])));
    notify('Courbe publiée. Les valorisations au modèle et les prix retenus sont validés.');
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        crumb={<><span>Phase 2</span><span>›</span><span>FON-10</span></>}
        title="Pricing & courbe des taux"
        sub={`Courbe des titres publics CEMAC · modèle ${model === 'NS' ? 'Nelson-Siegel' : 'Nelson-Siegel-Svensson'} · séance du ${fdate(TODAY)}`}
        actions={
          <>
            <Seg value={model} onChange={(m) => { setModel(m); setPub({ status: 'BROUILLON' }); }} options={[{ value: 'NS', label: 'Nelson-Siegel' }, { value: 'NSS', label: 'Svensson' }]} />
            <button className="btn" onClick={() => notify('Cours BVMAC du 06/10/2026 importés : 3 lignes mises à jour, 0 rejet.', 'info')}><RefreshCw /> Importer les cours</button>
            {pub.status === 'BROUILLON' && <button className="btn primary" onClick={submit}><Send /> Soumettre la courbe</button>}
            {pub.status === 'SOUMISE' && <button className="btn gold" onClick={publish}><CheckCircle2 /> Publier (N2)</button>}
            {pub.status === 'PUBLIEE' && <Badge tone="green" dot>Publiée par {pub.publishedBy} · {pub.publishedAt}</Badge>}
          </>
        }
      />

      {pub.status === 'SOUMISE' && (
        <Banner tone="info">
          Soumise par <b>{pub.submittedBy}</b> le {pub.submittedAt}. En attente de publication par un utilisateur du middle office différent
          (changez d’utilisateur en haut à droite).
        </Banner>
      )}
      {jump && (
        <Banner tone="warn">
          Variation anormale des paramètres par rapport à la courbe du {fdate(prev.date)} (β0 {bp(fit.b0 - prev.b0)}, β1 {bp(fit.b1 - prev.b1)}).
          Vérifiez les points observés avant de soumettre.
        </Banner>
      )}

      <Card flush>
        <div className="metrics" style={{ gridTemplateColumns: `repeat(${model === 'NS' ? 6 : 8}, 1fr)` }}>
          <div className="metric"><div className="lbl">β0 · niveau long terme</div><div className="val">{p2(fit.b0)}</div></div>
          <div className="metric"><div className="lbl">β1 · pente</div><div className="val">{p2(fit.b1)}</div></div>
          <div className="metric"><div className="lbl">β2 · courbure</div><div className="val">{p2(fit.b2)}</div></div>
          <div className="metric"><div className="lbl">λ · échelle</div><div className="val">{num(fit.l1, 2)}</div></div>
          {model === 'NSS' && <div className="metric"><div className="lbl">β3 · 2ᵉ bosse</div><div className="val">{p2(fit.b3)}</div></div>}
          {model === 'NSS' && <div className="metric"><div className="lbl">λ2</div><div className="val">{num(fit.l2, 2)}</div></div>}
          <div className="metric"><div className="lbl">Écart-type des résidus</div><div className="val">{num(fit.rmse * 10_000, 1)} pb</div></div>
          <div className="metric">
            <div className="lbl">Convergence</div>
            <div className="val" style={{ fontSize: 15, marginTop: 6 }}>
              {fit.converged ? <Badge tone="green" dot>Convergée</Badge> : <Badge tone="red" dot>Non convergée</Badge>}
            </div>
          </div>
        </div>
      </Card>

      <div className="grid g-main" style={{ alignItems: 'start' }}>
        <Card
          title="Courbe estimée et points observés"
          actions={
            <div className="row xs muted" style={{ gap: 14 }}>
              <span className="row" style={{ gap: 5 }}><span className="swatch" style={{ background: 'var(--navy-800)' }} />Courbe du jour</span>
              <span className="row" style={{ gap: 5 }}><span className="swatch" style={{ background: '#C9A23F' }} />Courbe du {fdate(prev.date)}</span>
              <span className="row" style={{ gap: 5 }}><span className="swatch" style={{ background: '#2F7D6D', borderRadius: 5 }} />Observés</span>
            </div>
          }
        >
          <LineChart
            height={430}
            series={[
              { id: 'today', label: 'Jour', color: '#14315E', points: curve, area: true },
              { id: 'prev', label: fdate(prev.date), color: '#C9A23F', points: prevCurve, dashed: true },
            ]}
            dots={points.map((p) => ({ x: p.tenor, y: p.rate, color: '#2F7D6D', label: `${p.label} · ${p2(p.rate)}`, hollow: !p.included }))}
            xTicks={[0.25, 1, 2, 3, 5, 7, 10, 12]}
            xFmt={(v) => (v < 1 ? `${Math.round(v * 12)} m` : `${num(v, 0)} a`)}
            hoverFmt={(v) => `Maturité ${num(v, 1)} an(s)`}
            yFmt={(v) => `${num(v * 100, 2)} %`}
          />
          <div className="xs muted" style={{ marginTop: 8 }}>
            R(τ) = β0 + β1·[(1 − e<sup>−τ/λ</sup>)/(τ/λ)] + β2·[(1 − e<sup>−τ/λ</sup>)/(τ/λ) − e<sup>−τ/λ</sup>]
            {model === 'NSS' && <> + β3·[(1 − e<sup>−τ/λ2</sup>)/(τ/λ2) − e<sup>−τ/λ2</sup>]</>} · moindres carrés non linéaires pondérés
          </div>
        </Card>

        <Card title="Points observés" flush actions={<span className="xs muted">Modifiez un taux : la courbe se recalcule</span>}>
          <table className="tbl dense">
            <thead><tr><th /><th>Point</th><th className="num">Taux</th><th className="num">Poids</th><th className="num">Résidu</th></tr></thead>
            <tbody>
              {points.map((p) => {
                const r = fit.residuals.find((x) => x.id === p.id);
                return (
                  <tr key={p.id} style={{ opacity: p.included ? 1 : 0.5 }}>
                    <td style={{ width: 28 }}>
                      <input type="checkbox" checked={p.included} onChange={(e) => editPoint(p.id, { included: e.target.checked })} aria-label={`Inclure ${p.label}`} />
                    </td>
                    <td>
                      <div className="cell-title">{p.label}</div>
                      <div className="cell-sub">{p.source}</div>
                    </td>
                    <td className="num">
                      <input
                        className="input num"
                        style={{ width: 78, height: 30 }}
                        defaultValue={num(p.rate * 100, 2)}
                        onChange={(e) => {
                          const v = Number(e.target.value.replace(',', '.').replace('%', '').trim());
                          if (e.target.value.trim() && !Number.isNaN(v) && v > 0 && v < 30) editPoint(p.id, { rate: v / 100 });
                        }}
                      />
                    </td>
                    <td className="num">
                      <select className="select" style={{ width: 64, height: 30, padding: '0 6px' }} value={p.weight} onChange={(e) => editPoint(p.id, { weight: Number(e.target.value) })}>
                        {[1, 0.8, 0.6, 0.4].map((w) => <option key={w} value={w}>{num(w, 1)}</option>)}
                      </select>
                    </td>
                    <td className={`num ${r && Math.abs(r.residual) > 0.001 ? 'neg bold' : 'muted'}`}>{r ? `${r.residual >= 0 ? '+' : ''}${num(r.residual * 10_000, 1)} pb` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      </div>

      <Card
        title="Valorisation des titres de taux"
        flush
        actions={
          <>
            <span className="xs muted">Choc de taux parallèle</span>
            <Seg value={shock} onChange={setShock} options={[{ value: '0', label: '0' }, { value: '50', label: '+50 pb' }, { value: '100', label: '+100 pb' }, { value: '200', label: '+200 pb' }]} />
          </>
        }
      >
        {flagged.length > 0 && (
          <div style={{ padding: '12px 18px 0' }}>
            <Banner tone="warn">
              {flagged.length} titre(s) dont l’écart entre prix de marché et prix théorique dépasse le seuil de {num(GAP_THRESHOLD, 2)} point.
              Le prix de marché peut être ancien ou non représentatif : retenez le prix théorique (mark-to-model) sous réserve de validation.
            </Banner>
          </div>
        )}
        <div className="table-wrap">
          <table className="tbl dense">
            <thead>
              <tr>
                <th>Titre</th><th className="num">Mat. rés. · taux</th><th className="num">Prix théorique</th><th className="num">Prix marché</th><th className="num">Écart</th><th className="num">Rdt actuariel</th>
                <th className="num">Duration</th><th className="num">Sensib.</th><th className="num">Convexité</th><th className="num">Choc {shock === '0' ? '' : `+${shock} pb`}</th><th>Prix retenu</th>
              </tr>
            </thead>
            <tbody>
              {bonds.map((b) => {
                const model = b.inst.priceSource.startsWith('Prix théorique');
                const over = !model && Math.abs(b.gap) > GAP_THRESHOLD;
                const impact = -b.sensitivity * dy + 0.5 * b.convexity * dy * dy;
                return (
                  <tr key={b.inst.id}>
                    <td>
                      <div className="cell-title">{b.inst.short}</div>
                      <div className="cell-sub mono">{b.inst.isin}</div>
                    </td>
                    <td className="num">
                      {num(b.maturityYears, 2)} a
                      <div className="cell-sub">{p2(b.zeroRate)}{b.spread ? ` +${bp(b.spread)}` : ''}</div>
                    </td>
                    <td className="num">
                      <b>{num(b.clean, 3)}</b>
                      <div className="cell-sub">{b.accrued ? `CC ${num(b.accrued, 3)}` : 'zéro-coupon'}</div>
                    </td>
                    <td className="num">{model ? <span className="muted">—</span> : num(b.market, 2)}</td>
                    <td className="num">
                      {model ? <span className="muted">—</span> : <Badge tone={over ? 'red' : 'green'}>{b.gap >= 0 ? '+' : ''}{num(b.gap, 2)}</Badge>}
                    </td>
                    <td className="num">{p2(b.ytmModel)}</td>
                    <td className="num">{num(b.duration, 2)}</td>
                    <td className="num">{num(b.sensitivity, 2)}</td>
                    <td className="num">{num(b.convexity, 2)}</td>
                    <td className={`num ${impact < 0 ? 'neg' : 'muted'}`}>{shock === '0' ? '—' : `${num(impact * 100, 2)} %`}</td>
                    <td>
                      {model ? (
                        <Badge tone="violet">Modèle</Badge>
                      ) : retained[b.inst.id] ? (
                        <Badge tone="amber">Modèle · {retained[b.inst.id]}</Badge>
                      ) : over ? (
                        <button
                          className="btn sm"
                          onClick={() => {
                            setRetained((r) => ({ ...r, [b.inst.id]: 'attente N2' }));
                            notify(`${b.inst.short} : prix théorique ${num(b.clean, 3)} proposé, en attente de validation middle office.`);
                          }}
                        >
                          Retenir le modèle
                        </button>
                      ) : (
                        <Badge tone="grey">Marché</Badge>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="xs muted" style={{ padding: '10px 18px 14px' }}>
          Prix en % du nominal, pied de coupon · prix plein = prix pied de coupon + coupon couru · duration de Macaulay, sensibilité = D / (1 + r),
          convexité = Σ t(t+1)·Ct / (1+r)<sup>t+2</sup> / P · impact du choc ≈ −S·Δy + ½·C·Δy² · spreads :{' '}
          {Object.entries(SPREADS).filter(([, v]) => v).map(([k, v]) => `${k} +${bp(v)}`).join(', ')}
        </div>
      </Card>

      <Card title="Historique des paramètres" flush actions={<button className="btn sm" onClick={() => notify('Historique des courbes exporté (CSV).', 'info')}><Download /> Exporter</button>}>
        <table className="tbl dense">
          <thead><tr><th>Date</th><th>Modèle</th><th className="num">β0</th><th className="num">β1</th><th className="num">β2</th><th className="num">λ</th><th className="num">Résidus</th><th>Auteur</th><th>Statut</th></tr></thead>
          <tbody>
            <tr className="selected">
              <td className="tnum bold">{fdate(TODAY)}</td>
              <td>{model === 'NS' ? 'Nelson-Siegel' : 'Svensson'}</td>
              <td className="num">{p2(fit.b0)}</td><td className="num">{p2(fit.b1)}</td><td className="num">{p2(fit.b2)}</td><td className="num">{num(fit.l1, 2)}</td>
              <td className="num">{num(fit.rmse * 10_000, 1)} pb</td>
              <td>{pub.publishedBy ?? pub.submittedBy ?? user.name}</td>
              <td>{pub.status === 'PUBLIEE' ? <Badge tone="green">Publiée</Badge> : pub.status === 'SOUMISE' ? <Badge tone="blue">Soumise</Badge> : <Badge tone="amber">Brouillon</Badge>}</td>
            </tr>
            {[...PARAM_HISTORY].reverse().map((h) => (
              <tr key={h.date}>
                <td className="tnum">{fdate(h.date)}</td>
                <td>Nelson-Siegel</td>
                <td className="num">{p2(h.b0)}</td><td className="num">{p2(h.b1)}</td><td className="num">{p2(h.b2)}</td><td className="num">{num(h.l1, 2)}</td>
                <td className="num">{num(h.rmse * 10_000, 1)} pb</td>
                <td>{h.by}</td>
                <td><Badge tone="green">Publiée</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
