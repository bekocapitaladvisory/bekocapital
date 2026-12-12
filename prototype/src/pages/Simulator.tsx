import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, FileDown, FileSpreadsheet, GitCompare, Printer, Send, Trash2, XCircle } from 'lucide-react';
import { INSTRUMENTS } from '../data/mock';
import { fdate, num, pct, TODAY, xaf } from '../lib/format';
import { referenceCases, simulateBta, simulateOta, type OtaInput } from '../lib/calc';
import { Badge, Card, Modal, NumInput, PageHead, Seg } from '../components/ui';
import { Letterhead } from '../components/StatementSheet';
import { useStore } from '../state/store';

interface Scenario {
  name: string;
  total: number;
  ytm: number;
  simple: number;
  income: number;
  maturity: string;
}

export default function Simulator() {
  const navigate = useNavigate();
  const { notify } = useStore();
  const [mode, setMode] = useState<'OTA' | 'BTA'>('OTA');
  const [instId, setInstId] = useState('OTA-CM-2031');
  const [ota, setOta] = useState<OtaInput>({
    nominal: 10_000_000, rate: 0.065, frequency: 1, discount: 0.02, lastCoupon: '2026-03-15',
    valueDate: '2026-09-17', maturity: '2031-03-15', base: 365, brokerage: 0.005, vat: 0.1925, withholding: 0.165,
  });
  const [bta, setBta] = useState({
    nominal: 10_000_000, rate: 0.04, weeks: 26, valueDate: TODAY, convention: 'precompte' as 'precompte' | 'infine',
    brokerage: 0.005, vat: 0.1925,
  });
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [sheet, setSheet] = useState(false);
  const [showRef, setShowRef] = useState(true);

  const r = useMemo(() => simulateOta(ota), [ota]);
  const b = useMemo(() => simulateBta(bta), [bta]);
  const refs = useMemo(() => referenceCases(), []);
  const otaList = INSTRUMENTS.filter((i) => (i.type === 'OTA' || i.type === 'OBL') && i.status === 'Actif');
  const btaList = INSTRUMENTS.filter((i) => i.type === 'BTA' && i.status === 'Actif');

  const pickOta = (id: string) => {
    setInstId(id);
    const i = INSTRUMENTS.find((x) => x.id === id);
    if (!i || !i.rate) return;
    setOta((o) => ({
      ...o, rate: i.rate!, frequency: i.frequency ?? 1, lastCoupon: i.lastCoupon ?? o.lastCoupon,
      maturity: i.maturity ?? o.maturity, discount: Math.max(0, (100 - i.price) / 100), valueDate: i.id === 'OTA-CM-2031' ? '2026-09-17' : '2026-10-08',
    }));
  };
  const pickBta = (id: string) => {
    setInstId(id);
    const i = INSTRUMENTS.find((x) => x.id === id);
    if (i?.rate && i.weeks) setBta((x) => ({ ...x, rate: i.rate!, weeks: i.weeks! }));
  };

  const addScenario = () => {
    const name = INSTRUMENTS.find((i) => i.id === instId)?.short ?? 'Titre libre';
    const s: Scenario =
      mode === 'OTA'
        ? { name: `${name} · décote ${num(ota.discount * 100, 2)} %`, total: r.total, ytm: r.ytmExact, simple: r.simpleYield, income: r.netIncome, maturity: ota.maturity }
        : { name: `${name} · ${num(bta.rate * 100, 2)} %`, total: b.total, ytm: b.effectiveYield, simple: bta.rate, income: bta.nominal - b.total, maturity: b.maturity };
    setScenarios((x) => [...x.slice(-3), s]);
    notify('Scénario ajouté à la comparaison.', 'info');
  };

  const toOrder = () => {
    if (mode === 'OTA') {
      navigate(`/app/operations/nouvelle?type=SOUSCRIPTION&titre=${instId}&nominal=${ota.nominal}&prix=${(1 - ota.discount) * 100}`);
    } else {
      navigate(`/app/operations/nouvelle?type=SOUSCRIPTION&titre=${instId}&nominal=${bta.nominal}&prix=${(b.paid / bta.nominal) * 100}`);
    }
  };

  const setO = <K extends keyof OtaInput>(k: K, v: OtaInput[K]) => setOta((o) => ({ ...o, [k]: v }));

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        title="Simulateur d’investissement OTA / BTA"
        sub="Montant à payer, flux futurs et rendement avant souscription. Formules versionnées · moteur v2026.09"
        actions={
          <>
            <Seg value={mode} onChange={(m) => { setMode(m); m === 'OTA' ? pickOta('OTA-CM-2031') : pickBta('BTA-CM-26S'); }} options={[{ value: 'OTA', label: 'OTA · obligations' }, { value: 'BTA', label: 'BTA · bons' }]} />
          </>
        }
      />

      <div className="grid g-sim">
        <Card title="Hypothèses">
          {mode === 'OTA' ? (
            <div className="form-grid">
              <div className="field span-2">
                <label>Titre (référentiel)</label>
                <select className="select" value={instId} onChange={(e) => pickOta(e.target.value)}>
                  {otaList.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
                </select>
              </div>
              <div className="field span-2"><label>Nominal</label><NumInput value={ota.nominal} onChange={(v) => setO('nominal', v)} suffix="XAF" /></div>
              <div className="field"><label>Taux facial</label><NumInput value={ota.rate * 100} onChange={(v) => setO('rate', v / 100)} dec={2} suffix="%" /></div>
              <div className="field"><label>Décote</label><NumInput value={ota.discount * 100} onChange={(v) => setO('discount', v / 100)} dec={2} suffix="%" /></div>
              <div className="field"><label>Dernier coupon</label><input type="date" className="input" value={ota.lastCoupon} onChange={(e) => setO('lastCoupon', e.target.value)} /></div>
              <div className="field"><label>Date de valeur</label><input type="date" className="input" value={ota.valueDate} onChange={(e) => setO('valueDate', e.target.value)} /></div>
              <div className="field"><label>Échéance</label><input type="date" className="input" value={ota.maturity} onChange={(e) => setO('maturity', e.target.value)} /></div>
              <div className="field">
                <label>Périodicité</label>
                <select className="select" value={ota.frequency} onChange={(e) => setO('frequency', Number(e.target.value) as 1 | 2 | 4)}>
                  <option value={1}>Annuelle</option><option value={2}>Semestrielle</option><option value={4}>Trimestrielle</option>
                </select>
              </div>
              <div className="field">
                <label>Base de calcul</label>
                <select className="select" value={ota.base} onChange={(e) => setO('base', Number(e.target.value))}>
                  <option value={365}>Exact/365</option><option value={366}>Exact/366</option><option value={360}>Exact/360</option>
                </select>
              </div>
              <div className="field"><label>Courtage HT</label><NumInput value={ota.brokerage * 100} onChange={(v) => setO('brokerage', v / 100)} dec={2} suffix="%" /></div>
              <div className="field"><label>TVA</label><NumInput value={ota.vat * 100} onChange={(v) => setO('vat', v / 100)} dec={2} suffix="%" /></div>
              <div className="field"><label>Retenue IRCM</label><NumInput value={ota.withholding * 100} onChange={(v) => setO('withholding', v / 100)} dec={2} suffix="%" /></div>
            </div>
          ) : (
            <div className="form-grid">
              <div className="field span-2">
                <label>Titre (référentiel)</label>
                <select className="select" value={instId} onChange={(e) => pickBta(e.target.value)}>
                  {btaList.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
                </select>
              </div>
              <div className="field span-2"><label>Nominal</label><NumInput value={bta.nominal} onChange={(v) => setBta({ ...bta, nominal: v })} suffix="XAF" /></div>
              <div className="field"><label>Taux d’adjudication</label><NumInput value={bta.rate * 100} onChange={(v) => setBta({ ...bta, rate: v / 100 })} dec={2} suffix="%" /></div>
              <div className="field"><label>Durée</label><NumInput value={bta.weeks} onChange={(v) => setBta({ ...bta, weeks: v })} suffix="sem." /></div>
              <div className="field span-2">
                <label>Convention de taux</label>
                <Seg value={bta.convention} onChange={(v) => setBta({ ...bta, convention: v })} options={[{ value: 'precompte', label: 'Taux précompté' }, { value: 'infine', label: 'Taux in fine' }]} />
                <span className="hint">Question ouverte du cahier des charges (§6.3) : les deux conventions sont proposées.</span>
              </div>
              <div className="field span-2"><label>Date de valeur</label><input type="date" className="input" value={bta.valueDate} onChange={(e) => setBta({ ...bta, valueDate: e.target.value })} /></div>
              <div className="field"><label>Courtage HT</label><NumInput value={bta.brokerage * 100} onChange={(v) => setBta({ ...bta, brokerage: v / 100 })} dec={2} suffix="%" /></div>
              <div className="field"><label>TVA</label><NumInput value={bta.vat * 100} onChange={(v) => setBta({ ...bta, vat: v / 100 })} dec={2} suffix="%" /></div>
            </div>
          )}
        </Card>

        <div className="stack">
          <div className="result-hero">
            <div style={{ position: 'relative', zIndex: 1 }}>
              <div className="lbl">Montant total à payer par le client</div>
              <div className="big">{xaf(Math.floor(mode === 'OTA' ? r.total : b.total))}</div>
              <div className="lbl" style={{ marginTop: 4 }}>
                {mode === 'OTA'
                  ? `Prix de soumission + coupon couru (${r.days} j) + commission de courtage TTC`
                  : `Montant payé + commission TTC · remboursement de ${xaf(bta.nominal)} le ${fdate(b.maturity)}`}
              </div>
            </div>
            <div className="row no-print" style={{ position: 'relative', zIndex: 1 }}>
              <button className="btn" onClick={addScenario}><GitCompare /> Comparer</button>
              <button className="btn" onClick={() => setSheet(true)}><FileDown /> Fiche PDF</button>
              <button className="btn gold" onClick={toOrder}><Send /> Transformer en ordre</button>
            </div>
          </div>

          <div className="grid g-2">
            <Card title="Décomposition">
              {mode === 'OTA' ? (
                <div className="breakdown">
                  <span className="muted">Prix de soumission · Nominal × (1 − décote)</span><span className="num">{xaf(r.price)}</span>
                  <span className="muted">Coupon couru · {r.days} j / {ota.base}</span><span className="num">{xaf(r.accrued)}</span>
                  <span className="muted">Commission de courtage HT</span><span className="num">{xaf(r.commissionHT, 2)}</span>
                  <span className="muted">TVA {num(ota.vat * 100, 2)} %</span><span className="num">{xaf(r.vat, 2)}</span>
                  <span className="muted">Commission TTC</span><span className="num">{xaf(r.commissionTTC, 2)}</span>
                  <span className="sep" />
                  <span className="bold">Montant total</span><span className="num bold">{xaf(Math.floor(r.total))}</span>
                </div>
              ) : (
                <div className="breakdown">
                  <span className="muted">Durée · {bta.weeks} semaines</span><span className="num">{b.days} jours</span>
                  <span className="muted">{bta.convention === 'precompte' ? 'Intérêt précompté' : 'Intérêt (in fine)'}</span><span className="num">{xaf(b.interest)}</span>
                  <span className="muted">Montant payé</span><span className="num">{xaf(b.paid)}</span>
                  <span className="muted">Commission HT</span><span className="num">{xaf(b.commissionHT, 2)}</span>
                  <span className="muted">TVA {num(bta.vat * 100, 2)} %</span><span className="num">{xaf(b.vat, 2)}</span>
                  <span className="sep" />
                  <span className="bold">Montant total</span><span className="num bold">{xaf(b.total)}</span>
                </div>
              )}
            </Card>
            <Card title="Rendement">
              {mode === 'OTA' ? (
                <div className="breakdown">
                  <span className="bold">Rendement actuariel exact (TRI)</span><span className="num bold" style={{ color: 'var(--navy-800)', fontSize: 16 }}>{pct(r.ytmExact)}</span>
                  <span className="muted">YTM approché (indicatif)</span><span className="num">{pct(r.ytmApprox)}</span>
                  <span className="muted">Rendement simplifié</span><span className="num">{pct(r.simpleYield)}</span>
                  <span className="sep" />
                  <span className="muted">Durée restante</span><span className="num">{num(r.years, 2)} ans</span>
                  <span className="muted">Duration de Macaulay</span><span className="num">{num(r.duration, 2)} ans</span>
                  <span className="muted">Sensibilité</span><span className="num">{num(r.sensitivity, 2)}</span>
                  <span className="muted">Gain net estimé (après IRCM)</span><span className="num pos bold">{xaf(r.netIncome)}</span>
                </div>
              ) : (
                <div className="breakdown">
                  <span className="bold">Rendement effectif (après frais)</span><span className="num bold" style={{ color: 'var(--navy-800)', fontSize: 16 }}>{pct(b.effectiveYield)}</span>
                  <span className="muted">Taux d’adjudication</span><span className="num">{pct(bta.rate)}</span>
                  <span className="muted">Échéance</span><span className="num">{fdate(b.maturity)}</span>
                  <span className="sep" />
                  <span className="muted">Remboursement à l’échéance</span><span className="num">{xaf(bta.nominal)}</span>
                  <span className="muted">Gain net</span><span className="num pos bold">{xaf(bta.nominal - b.total)}</span>
                </div>
              )}
            </Card>
          </div>

          {mode === 'OTA' && (
            <Card title="Échéancier des flux futurs" actions={<button className="btn sm" onClick={() => notify('Échéancier exporté en Excel (démo).')}><FileSpreadsheet /> Excel</button>} flush>
              <table className="tbl">
                <thead><tr><th>Date</th><th>Flux</th><th className="num">Montant brut</th><th className="num">Net d’IRCM</th></tr></thead>
                <tbody>
                  {r.flows.map((f) => {
                    const coupon = (ota.nominal * ota.rate) / ota.frequency;
                    const capital = f.amount - coupon;
                    return (
                      <tr key={f.date}>
                        <td className="tnum">{fdate(f.date)}</td>
                        <td>{f.label}</td>
                        <td className="num">{num(f.amount)}</td>
                        <td className="num bold">{num(coupon * (1 - ota.withholding) + capital)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}

          {scenarios.length > 0 && (
            <Card title="Comparaison de scénarios" actions={<button className="btn sm ghost" onClick={() => setScenarios([])}><Trash2 /> Vider</button>} flush>
              <table className="tbl">
                <thead><tr><th>Scénario</th><th className="num">Montant à payer</th><th className="num">Rendement</th><th className="num">Simplifié / taux</th><th className="num">Gain net</th><th>Échéance</th></tr></thead>
                <tbody>
                  {scenarios.map((s, i) => {
                    const best = Math.max(...scenarios.map((x) => x.ytm)) === s.ytm;
                    return (
                      <tr key={i}>
                        <td className="cell-title">{s.name} {best && scenarios.length > 1 && <Badge tone="gold">Meilleur rendement</Badge>}</td>
                        <td className="num">{num(s.total)}</td>
                        <td className="num bold">{pct(s.ytm)}</td>
                        <td className="num">{pct(s.simple)}</td>
                        <td className="num pos">{num(s.income)}</td>
                        <td className="tnum">{fdate(s.maturity)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}

          <Card
            title={<div className="row"><h3>Jeu d’essai de référence · cahier des charges §6.7</h3><Badge tone={refs.every((x) => x.ok) ? 'green' : 'red'}>{refs.filter((x) => x.ok).length}/{refs.length} conformes</Badge></div>}
            actions={<button className="btn sm ghost" onClick={() => setShowRef((s) => !s)}>{showRef ? 'Masquer' : 'Afficher'}</button>}
            flush
          >
            {showRef && (
              <table className="tbl">
                <thead><tr><th>Cas</th><th>Hypothèses</th><th className="num">Attendu</th><th className="num">Calculé</th><th /></tr></thead>
                <tbody>
                  {refs.map((x) => (
                    <tr key={x.label}>
                      <td className="cell-title">{x.label}</td>
                      <td className="muted small">{x.hypothesis}</td>
                      <td className="num">{x.expected}</td>
                      <td className="num bold">{x.computed}</td>
                      <td>{x.ok ? <CheckCircle2 size={16} className="pos" /> : <XCircle size={16} className="neg" />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      </div>

      {sheet && (
        <Modal wide className="print-area" onClose={() => setSheet(false)} foot={<><button className="btn" onClick={() => setSheet(false)}>Fermer</button><button className="btn primary" onClick={() => window.print()}><Printer /> Imprimer / PDF</button></>}>
          <div className="sheet">
            <Letterhead title="Fiche de simulation" sub={`${mode === 'OTA' ? 'Obligation du Trésor' : 'Bon du Trésor'} · établie le ${fdate(TODAY)}`} />
            <table>
              <tbody>
                <tr><th>Titre</th><td>{INSTRUMENTS.find((i) => i.id === instId)?.label}</td></tr>
                <tr><th>Nominal</th><td>{xaf(mode === 'OTA' ? ota.nominal : bta.nominal)}</td></tr>
                {mode === 'OTA' ? (
                  <>
                    <tr><th>Taux facial · décote</th><td>{pct(ota.rate)} · {pct(ota.discount)}</td></tr>
                    <tr><th>Prix de soumission</th><td>{xaf(r.price)}</td></tr>
                    <tr><th>Coupon couru ({r.days} j)</th><td>{xaf(r.accrued)}</td></tr>
                    <tr><th>Commission TTC</th><td>{xaf(r.commissionTTC, 2)}</td></tr>
                    <tr><th>Montant total à payer</th><td><b>{xaf(Math.floor(r.total))}</b></td></tr>
                    <tr><th>Rendement actuariel</th><td><b>{pct(r.ytmExact)}</b> (YTM approché {pct(r.ytmApprox)})</td></tr>
                  </>
                ) : (
                  <>
                    <tr><th>Taux · durée</th><td>{pct(bta.rate)} · {bta.weeks} semaines ({bta.convention === 'precompte' ? 'précompté' : 'in fine'})</td></tr>
                    <tr><th>Intérêt</th><td>{xaf(b.interest)}</td></tr>
                    <tr><th>Montant total à payer</th><td><b>{xaf(b.total)}</b></td></tr>
                    <tr><th>Remboursement</th><td>{xaf(bta.nominal)} le {fdate(b.maturity)}</td></tr>
                  </>
                )}
              </tbody>
            </table>
            {mode === 'OTA' && (
              <table>
                <thead><tr><th>Date</th><th>Flux</th><th style={{ textAlign: 'right' }}>Montant brut (XAF)</th></tr></thead>
                <tbody>{r.flows.map((f) => <tr key={f.date}><td>{fdate(f.date)}</td><td>{f.label}</td><td style={{ textAlign: 'right' }}>{num(f.amount)}</td></tr>)}</tbody>
              </table>
            )}
            <div className="foot">
              Simulation indicative, non contractuelle, établie sur la base des hypothèses ci-dessus. Les conditions définitives résultent de l’adjudication et
              de l’avis d’opéré. Taux de TVA et de retenue fiscale paramétrés selon la réglementation en vigueur.
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
