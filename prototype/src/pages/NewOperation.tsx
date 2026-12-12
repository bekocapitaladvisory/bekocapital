import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Info, Send } from 'lucide-react';
import { CLIENTS, HOUSE_ACCOUNT_ID, INSTRUMENTS, OP_LABEL, type OpType } from '../data/mock';
import { runChecks, useStore } from '../state/store';
import { daysBetween, fdate, num, TODAY, xaf } from '../lib/format';
import { instrumentById, isDebt } from '../lib/portfolio';
import { Banner, Card, Checks, NumInput, PageHead } from '../components/ui';

const TYPES: OpType[] = ['SOUSCRIPTION', 'VENTE', 'VERSEMENT', 'RETRAIT', 'RACHAT_OPCVM'];
const VAT = 0.1925;

export default function NewOperation() {
  const { accounts, createOperation, user } = useStore();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const clientAccounts = accounts.filter((a) => a.id !== HOUSE_ACCOUNT_ID);
  const [type, setType] = useState<OpType>((params.get('type') as OpType) ?? 'SOUSCRIPTION');
  const [accountId, setAccountId] = useState(params.get('compte') ?? 'CT-0001-01');
  const [instrumentId, setInstrumentId] = useState(params.get('titre') ?? 'OTA-CM-2031');
  const [qty, setQty] = useState(Number(params.get('nominal') ?? 10_000_000));
  const [price, setPrice] = useState(Number(params.get('prix') ?? 98));
  const [amount, setAmount] = useState(1_000_000);
  const [brokerage, setBrokerage] = useState(0.5);
  const [tradeDate, setTradeDate] = useState(TODAY);
  const [valueDate, setValueDate] = useState('2026-10-08');
  const [comment, setComment] = useState('');

  const acc = accounts.find((a) => a.id === accountId);
  const client = CLIENTS.find((c) => c.id === acc?.clientId);
  const inst = instrumentById(instrumentId);
  const withTitle = type === 'SOUSCRIPTION' || type === 'VENTE' || type === 'RACHAT_OPCVM';
  const instruments = INSTRUMENTS.filter((i) => (type === 'RACHAT_OPCVM' ? i.type === 'OPCVM' : true));

  const calc = useMemo(() => {
    if (!withTitle || !inst) return { gross: amount, accrued: 0, ht: 0, vat: 0, total: amount };
    const gross = isDebt(inst) ? (qty * price) / 100 : qty * price;
    let accrued = 0;
    if ((inst.type === 'OTA' || inst.type === 'OBL') && inst.lastCoupon && inst.rate) {
      accrued = (qty * inst.rate * Math.max(0, daysBetween(inst.lastCoupon, valueDate))) / 365;
    }
    const ht = type === 'RACHAT_OPCVM' ? 0 : (gross * brokerage) / 100;
    const vat = ht * VAT;
    const total = type === 'SOUSCRIPTION' ? gross + accrued + ht + vat : gross + accrued - ht - vat;
    return { gross, accrued, ht, vat, total };
  }, [withTitle, inst, qty, price, valueDate, brokerage, type, amount]);

  const draft = {
    type, accountId, instrumentId: withTitle ? instrumentId : undefined, qty: withTitle ? qty : undefined,
    amount: Math.round(calc.total), tradeDate, valueDate,
  };
  const checks = runChecks(draft, accounts);
  const blocking = checks.filter((c) => !c.ok);

  const pos = acc?.positions.find((p) => p.instrumentId === instrumentId);
  const cashOut = type === 'SOUSCRIPTION' || type === 'RETRAIT';
  const cashAfter = (acc?.cash ?? 0) + (cashOut ? -1 : 1) * calc.total;
  const qtyAfter = withTitle ? (pos?.qty ?? 0) + (type === 'SOUSCRIPTION' ? qty : -qty) : 0;
  const cmpAfter = type === 'SOUSCRIPTION' && pos ? (pos.qty * pos.cmp + qty * price) / (pos.qty + qty) : type === 'SOUSCRIPTION' ? price : pos?.cmp ?? 0;

  const submit = () => {
    const id = createOperation({
      ...draft,
      price: withTitle ? price : undefined,
      accrued: Math.round(calc.accrued),
      commissionHT: Math.round(calc.ht),
      tva: Math.round(calc.vat),
      comment: comment || undefined,
    });
    navigate(`/app/validation?op=${id}`);
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        title="Nouvelle opération"
        sub="Saisie guidée avec contrôles en temps réel. L’opération n’impacte les positions qu’après validation N2."
      />
      <div className="grid split-detail" style={{ gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr)', alignItems: 'start' }}>
        <Card title="Saisie">
          <div className="form-grid">
            <div className="field span-2">
              <label>Type d’opération</label>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`btn sm ${type === t ? 'primary' : ''}`}
                    onClick={() => {
                      setType(t);
                      if (t === 'RACHAT_OPCVM') { setInstrumentId('OPCVM-BKT'); setQty(100); setPrice(11_245); }
                      if (t === 'SOUSCRIPTION' || t === 'VENTE') { setInstrumentId('OTA-CM-2031'); setQty(10_000_000); setPrice(98); }
                    }}
                  >
                    {OP_LABEL[t]}
                  </button>
                ))}
              </div>
            </div>
            <div className="field span-2">
              <label>Compte-titres</label>
              <select className="select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {clientAccounts.map((a) => {
                  const c = CLIENTS.find((x) => x.id === a.clientId);
                  return <option key={a.id} value={a.id}>{a.id} · {c?.name} · {xaf(a.cash)}</option>;
                })}
              </select>
              <span className="hint">Le compte propre BEKO n’est pas proposé : ségrégation des avoirs clients (REG-12).</span>
            </div>

            {withTitle && (
              <>
                <div className="field span-2">
                  <label>Titre</label>
                  <select
                    className="select"
                    value={instrumentId}
                    onChange={(e) => {
                      setInstrumentId(e.target.value);
                      const i = instrumentById(e.target.value);
                      if (i) setPrice(i.price);
                      if (i && !isDebt(i)) setQty(100);
                    }}
                  >
                    {instruments.map((i) => <option key={i.id} value={i.id}>{i.label} · {i.isin} {i.status !== 'Actif' ? `(${i.status})` : ''}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>{inst && isDebt(inst) ? 'Nominal (XAF)' : 'Quantité (parts / actions)'}</label>
                  <NumInput value={qty} onChange={setQty} />
                </div>
                <div className="field">
                  <label>{inst && isDebt(inst) ? 'Prix (% du nominal)' : type === 'RACHAT_OPCVM' ? 'Valeur liquidative (XAF)' : 'Cours (XAF)'}</label>
                  <NumInput value={price} onChange={setPrice} dec={inst && isDebt(inst) ? 2 : 0} suffix={inst && isDebt(inst) ? '%' : 'XAF'} />
                  {inst && isDebt(inst) && <span className="hint">Décote : {num(100 - price, 2)} %</span>}
                </div>
                {type !== 'RACHAT_OPCVM' && (
                  <div className="field">
                    <label>Courtage HT</label>
                    <NumInput value={brokerage} onChange={setBrokerage} dec={2} suffix="%" />
                    <span className="hint">TVA {num(VAT * 100, 2)} % · grille tarifaire Cameroun</span>
                  </div>
                )}
              </>
            )}
            {!withTitle && (
              <div className="field">
                <label>Montant (XAF)</label>
                <NumInput value={amount} onChange={setAmount} suffix="XAF" />
              </div>
            )}
            <div className="field">
              <label>Date d’opération</label>
              <input type="date" className="input" value={tradeDate} onChange={(e) => setTradeDate(e.target.value)} />
            </div>
            <div className="field">
              <label>Date de valeur</label>
              <input type="date" className="input" value={valueDate} onChange={(e) => setValueDate(e.target.value)} />
            </div>
            <div className="field span-2">
              <label>Commentaire / pièce justificative</label>
              <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder={type === 'RETRAIT' ? 'Ordre de virement signé du …' : 'Bulletin de souscription n° …'} />
            </div>
          </div>
        </Card>

        <div className="stack">
          <Card title="Aperçu des impacts" actions={<span className="xs muted">avant validation</span>}>
            <div className="breakdown">
              {withTitle && (
                <>
                  <span className="muted">Montant brut</span><span className="num">{xaf(calc.gross)}</span>
                  {calc.accrued > 0 && <><span className="muted">Coupon couru ({inst?.lastCoupon && daysBetween(inst.lastCoupon, valueDate)} j)</span><span className="num">{xaf(calc.accrued)}</span></>}
                  {calc.ht > 0 && <><span className="muted">Courtage HT</span><span className="num">{xaf(calc.ht)}</span><span className="muted">TVA</span><span className="num">{xaf(calc.vat, 2)}</span></>}
                  <span className="sep" />
                </>
              )}
              <span className="bold">{cashOut ? 'Montant total à débiter' : 'Montant net à créditer'}</span>
              <span className="num bold" style={{ fontSize: 16 }}>{xaf(calc.total)}</span>
            </div>
            <div className="impact" style={{ marginTop: 14 }}>
              <div className="impact-box">
                <div className="lbl">Espèces</div>
                <div className={`val ${cashAfter < 0 ? 'neg' : ''}`}>{num(acc?.cash ?? 0)} <ArrowRight size={13} /> {num(cashAfter)}</div>
                <div className="xs muted">{cashOut ? '−' : '+'} {xaf(calc.total)}</div>
              </div>
              {withTitle && inst && (
                <div className="impact-box">
                  <div className="lbl">Titres · {inst.short}</div>
                  <div className="val">{num(pos?.qty ?? 0)} <ArrowRight size={13} /> {num(qtyAfter)}</div>
                  <div className="xs muted">CMP {isDebt(inst) ? `${num(cmpAfter, 3)} %` : xaf(cmpAfter)} {type !== 'SOUSCRIPTION' ? '(inchangé à la vente)' : ''}</div>
                </div>
              )}
            </div>
          </Card>

          <Card title="Contrôles bloquants" actions={blocking.length ? <span className="neg small bold">{blocking.length} anomalie(s)</span> : <span className="pos small bold">Conforme</span>}>
            <Checks checks={checks} />
            {client && <div className="xs muted" style={{ marginTop: 8 }}>Client : {client.name} · KYC {client.kyc.toLowerCase()} · valeur au {fdate(valueDate)}</div>}
          </Card>

          {blocking.length > 0 && (
            <Banner tone="danger">
              Saisie impossible tant que les contrôles ne sont pas levés.
              {blocking.some((b) => b.label.startsWith('Provision')) && ' Une dérogation peut être demandée à la direction.'}
            </Banner>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <span className="xs muted row" style={{ gap: 5, marginRight: 'auto' }}><Info size={13} /> Saisi par {user.name}. Un autre utilisateur devra valider (quatre yeux).</span>
            <button className="btn" onClick={() => navigate(-1)}>Annuler</button>
            <button className="btn gold" disabled={blocking.length > 0} onClick={submit}><Send /> Soumettre en validation</button>
          </div>
        </div>
      </div>
    </div>
  );
}
