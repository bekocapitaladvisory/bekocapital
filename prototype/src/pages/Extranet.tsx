import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Download, FileText, LogOut, Lock, MessageSquare, Send, ShieldCheck } from 'lucide-react';
import { CLIENTS, DOCUMENTS, OP_LABEL, PAST_MOVEMENTS, type OpStatus, type OpType } from '../data/mock';
import { useStore } from '../state/store';
import { fdate, num, pct, splitPercent, TODAY, xaf } from '../lib/format';
import { simulateBta, simulateOta } from '../lib/calc';
import { ASSET_CLASSES, CLASS_COLORS, instrumentById, isDebt, lineAccrued, lineCost, lineValue, totals, upcomingEvents } from '../lib/portfolio';
import { Badge, Banner, Card, Donut, Modal, NumInput, Toasts } from '../components/ui';

const ACCOUNT = 'CT-0001-01';
type Tab = 'home' | 'moves' | 'docs' | 'sim' | 'requests';
type Lang = 'fr' | 'en';

const T: Record<Lang, Record<string, string>> = {
  fr: {
    home: 'Mon portefeuille', moves: 'Mouvements', docs: 'Documents', sim: 'Simuler', requests: 'Mes demandes',
    hello: 'Bonjour', total: 'Valorisation globale', cash: 'Espèces disponibles', secs: 'Titres', accrued: 'Coupons courus',
    alloc: 'Répartition', positions: 'Mes positions', newReq: 'Nouvelle demande', logout: 'Déconnexion',
  },
  en: {
    home: 'My portfolio', moves: 'Transactions', docs: 'Documents', sim: 'Simulate', requests: 'My requests',
    hello: 'Good morning', total: 'Total value', cash: 'Available cash', secs: 'Securities', accrued: 'Accrued coupons',
    alloc: 'Allocation', positions: 'My holdings', newReq: 'New request', logout: 'Sign out',
  },
};

const CLIENT_STATUS: Record<OpStatus, { label: string; tone: 'violet' | 'blue' | 'green' | 'red' }> = {
  DEMANDE_CLIENT: { label: 'Reçue', tone: 'violet' },
  SAISIE: { label: 'En cours de traitement', tone: 'blue' },
  VALIDEE_N1: { label: 'En cours de traitement', tone: 'blue' },
  COMPTABILISEE: { label: 'Exécutée', tone: 'green' },
  REJETEE: { label: 'Refusée', tone: 'red' },
};

export default function Extranet() {
  const { accounts, operations, createClientRequest, notify } = useStore();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('home');
  const [lang, setLang] = useState<Lang>('fr');
  const [reqOpen, setReqOpen] = useState(false);
  const t = T[lang];

  const client = CLIENTS.find((c) => c.id === 'C001')!;
  const acc = accounts.find((a) => a.id === ACCOUNT)!;
  const tot = totals([acc]);
  const percents = splitPercent(ASSET_CLASSES.map((c) => tot.byClass[c]), 2);
  const myOps = operations.filter((o) => o.accountId === ACCOUNT);

  return (
    <div className="ext">
      <header className="ext-top">
        <div className="ext-top-inner">
          <div className="row" style={{ gap: 10 }}>
            <div className="brand-mark" style={{ width: 32, height: 32, fontSize: 16 }}>B</div>
            <div>
              <div className="brand-name" style={{ fontSize: 13 }}>BEKO CAPITAL</div>
              <div className="brand-sub">Espace client</div>
            </div>
          </div>
          <nav className="ext-nav">
            {(['home', 'moves', 'docs', 'sim', 'requests'] as Tab[]).map((x) => (
              <button key={x} className={tab === x ? 'on' : ''} onClick={() => setTab(x)}>{t[x]}</button>
            ))}
          </nav>
          <div className="grow" />
          <div className="lang">
            <button className={lang === 'fr' ? 'on' : ''} onClick={() => setLang('fr')}>FR</button>
            <button className={lang === 'en' ? 'on' : ''} onClick={() => setLang('en')}>EN</button>
          </div>
          <Bell size={18} style={{ color: '#b5c0d4' }} />
          <button className="btn sm" style={{ background: 'transparent', color: '#fff', borderColor: 'rgba(255,255,255,0.25)' }} onClick={() => navigate('/')}>
            <LogOut /> {t.logout}
          </button>
        </div>
      </header>

      <div className="ext-hero">
        <div className="ext-body stack" style={{ gap: 18 }}>
          <div className="row-between" style={{ color: '#fff' }}>
            <div>
              <div style={{ color: '#a9b5ca', fontSize: 13 }}>{t.hello},</div>
              <h1 className="serif" style={{ fontSize: 26 }}>Hélène Ngo Bassong</h1>
              <div style={{ color: '#a9b5ca', fontSize: 12.5 }} className="row"><Lock size={12} /> Compte-titres {ACCOUNT} · connexion sécurisée 2FA · {fdate(TODAY)}</div>
            </div>
            <button className="btn gold" onClick={() => setReqOpen(true)}><Send /> {t.newReq}</button>
          </div>

          {tab === 'home' && (
            <>
              <div className="grid g-4">
                <div className="card kpi accent" style={{ background: 'var(--navy-800)' }}><div className="kpi-label">{t.total}</div><div className="kpi-value">{num(tot.total)}<small>XAF</small></div></div>
                <div className="card kpi"><div className="kpi-label">{t.cash}</div><div className="kpi-value">{num(acc.cash)}<small>XAF</small></div></div>
                <div className="card kpi"><div className="kpi-label">{t.secs}</div><div className="kpi-value">{num(tot.securities)}<small>XAF</small></div></div>
                <div className="card kpi"><div className="kpi-label">{t.accrued}</div><div className="kpi-value">{num(tot.accrued)}<small>XAF</small></div></div>
              </div>
              <div className="grid split-detail" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.8fr)', alignItems: 'start' }}>
                <Card title={t.alloc}>
                  <div className="stack" style={{ alignItems: 'center' }}>
                    <Donut size={180} slices={ASSET_CLASSES.map((c) => ({ label: c, value: tot.byClass[c], color: CLASS_COLORS[c] }))} />
                    <div style={{ width: '100%' }}>
                      {ASSET_CLASSES.map((c, i) => tot.byClass[c] !== 0 && (
                        <div className="legend-row" key={c} style={{ gridTemplateColumns: '12px 1fr auto' }}>
                          <span className="swatch" style={{ background: CLASS_COLORS[c] }} /><span>{c}</span><span className="num bold">{num(percents[i], 2)} %</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>
                <Card title={t.positions} flush>
                  <div className="table-wrap">
                    <table className="tbl">
                      <thead><tr><th>Titre</th><th className="num">Quantité</th><th className="num">Prix de revient</th><th className="num">Cours</th><th className="num">Valeur</th><th className="num">Gain latent</th></tr></thead>
                      <tbody>
                        {acc.positions.map((p) => {
                          const inst = instrumentById(p.instrumentId)!;
                          const debt = isDebt(inst);
                          const v = lineValue(p, inst);
                          const pl = v - lineCost(p, inst);
                          return (
                            <tr key={p.instrumentId}>
                              <td><div className="cell-title">{inst.short}</div><div className="cell-sub">{inst.issuer}{lineAccrued(p, inst) > 0 && ` · coupon couru ${xaf(lineAccrued(p, inst))}`}</div></td>
                              <td className="num">{num(p.qty)}</td>
                              <td className="num">{debt ? `${num(p.cmp, 2)} %` : num(p.cmp)}</td>
                              <td className="num">{debt ? `${num(inst.price, 2)} %` : num(inst.price)}</td>
                              <td className="num bold">{num(v)}</td>
                              <td className={`num ${pl >= 0 ? 'pos' : 'neg'}`}>{pl >= 0 ? '+' : ''}{num(pl)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </div>
              <Card title="Prochaines échéances">
                <div className="grid g-3">
                  {upcomingEvents([acc], 400).slice(0, 2).map((e) => (
                    <div key={`${e.instrument.id}-${e.kind}`}>
                      <div className="xs muted">{fdate(e.date)}</div>
                      <div className="bold">{e.kind} {e.instrument.short}</div>
                      <div className="tnum">{xaf(e.amount)}{e.kind === 'Coupon' ? ' brut' : ''}</div>
                    </div>
                  ))}
                  <div><div className="xs muted">01/11/2026</div><div className="bold">Relevé mensuel d’octobre</div><div className="muted small">Envoi automatique par e-mail sécurisé</div></div>
                </div>
              </Card>
            </>
          )}

          {tab === 'moves' && (
            <Card title={t.moves} actions={<button className="btn sm" onClick={() => notify('Export CSV téléchargé (démo).')}><Download /> CSV</button>} flush>
              <table className="tbl">
                <thead><tr><th>Date</th><th>Opération</th><th className="num">Montant (XAF)</th><th>Statut</th></tr></thead>
                <tbody>
                  {myOps.map((o) => {
                    const out = o.type === 'SOUSCRIPTION' || o.type === 'RETRAIT';
                    return (
                      <tr key={o.id}>
                        <td className="tnum">{fdate(o.valueDate)}</td>
                        <td>{OP_LABEL[o.type]}{o.instrumentId ? ` · ${instrumentById(o.instrumentId)?.short}` : ''}</td>
                        <td className={`num ${out ? '' : 'pos'}`}>{out ? '−' : '+'}{num(o.amount)}</td>
                        <td><Badge tone={CLIENT_STATUS[o.status].tone}>{CLIENT_STATUS[o.status].label}</Badge></td>
                      </tr>
                    );
                  })}
                  {PAST_MOVEMENTS.filter((m) => m.accountId === ACCOUNT && m.cash !== 0).map((m) => (
                    <tr key={m.label}>
                      <td className="tnum">{fdate(m.date)}</td><td>{m.label}</td>
                      <td className={`num ${m.cash > 0 ? 'pos' : ''}`}>{m.cash > 0 ? '+' : '−'}{num(Math.abs(m.cash))}</td>
                      <td><Badge tone="green">Exécutée</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {tab === 'docs' && (
            <Card title={t.docs} flush>
              <table className="tbl">
                <thead><tr><th>Date</th><th>Document</th><th>Type</th><th /></tr></thead>
                <tbody>
                  {DOCUMENTS.map((d) => (
                    <tr key={d.id}>
                      <td className="tnum">{fdate(d.date)}</td>
                      <td className="row"><FileText size={15} className="muted" /> {d.label}</td>
                      <td><Badge tone="grey">{d.type}</Badge></td>
                      <td className="num"><button className="btn sm" onClick={() => notify(`${d.label} · téléchargement (démo).`)}><Download /> PDF</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {tab === 'sim' && <ClientSimulator onSubscribe={() => setReqOpen(true)} />}

          {tab === 'requests' && (
            <Card title={t.requests} flush>
              <table className="tbl">
                <thead><tr><th>Référence</th><th>Demande</th><th className="num">Montant (XAF)</th><th>Date</th><th>Suivi</th></tr></thead>
                <tbody>
                  {myOps.filter((o) => o.origin === 'EXTRANET').map((o) => (
                    <tr key={o.id}>
                      <td className="mono">{o.id}</td>
                      <td>{OP_LABEL[o.type]}{o.instrumentId ? ` · ${instrumentById(o.instrumentId)?.short}` : ''}</td>
                      <td className="num">{num(o.amount)}</td>
                      <td className="tnum">{fdate(o.tradeDate)}</td>
                      <td><Badge tone={CLIENT_STATUS[o.status].tone} dot>{CLIENT_STATUS[o.status].label}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          <div className="row xs muted" style={{ gap: 14, justifyContent: 'center' }}>
            <span className="row" style={{ gap: 5 }}><ShieldCheck size={13} /> Toute demande est validée par BEKO avant exécution</span>
            <span className="row" style={{ gap: 5 }}><MessageSquare size={13} /> Messagerie sécurisée avec votre conseiller · {client.advisor}</span>
          </div>
        </div>
      </div>

      {reqOpen && (
        <RequestModal
          cash={acc.cash}
          bank={acc.bank}
          onClose={() => setReqOpen(false)}
          onSubmit={(op) => {
            const id = createClientRequest(op);
            setReqOpen(false);
            setTab('requests');
            notify(`Demande ${id} transmise. Elle sera traitée par le back office puis validée par le middle office.`);
          }}
        />
      )}
      <Toasts />
    </div>
  );
}

function ClientSimulator({ onSubscribe }: { onSubscribe: () => void }) {
  const [kind, setKind] = useState<'OTA' | 'BTA'>('OTA');
  const [amount, setAmount] = useState(5_000_000);
  const ota = useMemo(() => simulateOta({
    nominal: amount, rate: 0.065, frequency: 1, discount: 0.02, lastCoupon: '2026-03-15', valueDate: '2026-10-08',
    maturity: '2031-03-15', base: 365, brokerage: 0.005, vat: 0.1925, withholding: 0.165,
  }), [amount]);
  const bta = useMemo(() => simulateBta({ nominal: amount, rate: 0.04, weeks: 26, valueDate: '2026-10-08', convention: 'precompte', brokerage: 0.005, vat: 0.1925 }), [amount]);
  return (
    <div className="grid g-2" style={{ alignItems: 'start' }}>
      <Card title="Simuler un placement">
        <div className="stack">
          <div className="space-choice">
            <button className={`space-opt ${kind === 'OTA' ? 'on' : ''}`} onClick={() => setKind('OTA')}>
              <div className="bold">OTA Cameroun 6,50 % 2031</div><div className="xs muted">Obligation · coupon annuel · 4,4 ans</div>
            </button>
            <button className={`space-opt ${kind === 'BTA' ? 'on' : ''}`} onClick={() => setKind('BTA')}>
              <div className="bold">BTA Cameroun 26 semaines</div><div className="xs muted">Bon du Trésor · intérêt précompté</div>
            </button>
          </div>
          <div className="field"><label>Montant nominal souhaité</label><NumInput value={amount} onChange={setAmount} suffix="XAF" /></div>
          <div className="xs muted">Simulation indicative. Les conditions définitives figurent sur l’avis d’opéré.</div>
        </div>
      </Card>
      <Card title="Résultat">
        <div className="breakdown">
          <span className="muted">Vous payez aujourd’hui</span><span className="num bold" style={{ fontSize: 18 }}>{xaf(Math.floor(kind === 'OTA' ? ota.total : bta.total))}</span>
          {kind === 'OTA' ? (
            <>
              <span className="muted">Coupons annuels (brut)</span><span className="num">{xaf(amount * 0.065)}</span>
              <span className="muted">Remboursement le 15/03/2031</span><span className="num">{xaf(amount)}</span>
              <span className="muted">Rendement actuariel</span><span className="num bold">{pct(ota.ytmExact)}</span>
            </>
          ) : (
            <>
              <span className="muted">Remboursement le {fdate(bta.maturity)}</span><span className="num">{xaf(amount)}</span>
              <span className="muted">Gain net</span><span className="num pos">{xaf(amount - bta.total)}</span>
              <span className="muted">Rendement effectif</span><span className="num bold">{pct(bta.effectiveYield)}</span>
            </>
          )}
        </div>
        <button className="btn gold block" style={{ marginTop: 16 }} onClick={onSubscribe}><Send /> Demander cette souscription</button>
      </Card>
    </div>
  );
}

function RequestModal({ cash, bank, onClose, onSubmit }: {
  cash: number;
  bank: string;
  onClose: () => void;
  onSubmit: (op: { type: OpType; accountId: string; instrumentId?: string; qty?: number; price?: number; amount: number; tradeDate: string; valueDate: string; accrued?: number; commissionHT?: number; tva?: number }) => void;
}) {
  const [type, setType] = useState<'SOUSCRIPTION' | 'RACHAT_OPCVM' | 'RETRAIT'>('SOUSCRIPTION');
  const [inst, setInst] = useState<'OTA-CM-2031' | 'BTA-CM-26S'>('OTA-CM-2031');
  const [value, setValue] = useState(type === 'RACHAT_OPCVM' ? 50 : 5_000_000);
  const [otp, setOtp] = useState(false);

  const preview = useMemo(() => {
    if (type === 'RETRAIT') return { amount: value, price: undefined as number | undefined, accrued: 0, ht: 0, vat: 0 };
    if (type === 'RACHAT_OPCVM') return { amount: value * 11_245, price: 11_245, accrued: 0, ht: 0, vat: 0 };
    if (inst === 'OTA-CM-2031') {
      const r = simulateOta({ nominal: value, rate: 0.065, frequency: 1, discount: 0.02, lastCoupon: '2026-03-15', valueDate: '2026-10-08', maturity: '2031-03-15', base: 365, brokerage: 0.005, vat: 0.1925, withholding: 0.165 });
      return { amount: Math.floor(r.total), price: 98, accrued: Math.round(r.accrued), ht: Math.round(r.commissionHT), vat: Math.round(r.vat) };
    }
    const b = simulateBta({ nominal: value, rate: 0.04, weeks: 26, valueDate: '2026-10-08', convention: 'precompte', brokerage: 0.005, vat: 0.1925 });
    return { amount: Math.round(b.total), price: (b.paid / value) * 100, accrued: 0, ht: Math.round(b.commissionHT), vat: Math.round(b.vat) };
  }, [type, inst, value]);

  const insufficient = (type === 'SOUSCRIPTION' || type === 'RETRAIT') && preview.amount > cash;

  return (
    <Modal
      title={otp ? 'Confirmez avec votre code' : 'Nouvelle demande'}
      onClose={onClose}
      foot={
        otp ? (
          <>
            <button className="btn" onClick={() => setOtp(false)}>Retour</button>
            <button
              className="btn gold"
              onClick={() =>
                onSubmit({
                  type,
                  accountId: ACCOUNT,
                  instrumentId: type === 'SOUSCRIPTION' ? inst : type === 'RACHAT_OPCVM' ? 'OPCVM-BKT' : undefined,
                  qty: type === 'RETRAIT' ? undefined : value,
                  price: preview.price,
                  amount: preview.amount,
                  accrued: preview.accrued,
                  commissionHT: preview.ht,
                  tva: preview.vat,
                  tradeDate: TODAY,
                  valueDate: '2026-10-08',
                })
              }
            >
              <ShieldCheck /> Confirmer la demande
            </button>
          </>
        ) : (
          <>
            <button className="btn" onClick={onClose}>Annuler</button>
            <button className="btn primary" disabled={insufficient || value <= 0} onClick={() => setOtp(true)}>Continuer</button>
          </>
        )
      }
    >
      {otp ? (
        <div className="stack">
          <div className="muted small">Un code à 6 chiffres a été envoyé au +237 6•• •• •• 78.</div>
          <div className="otp">{'731 905'.replace(' ', '').split('').map((d, i) => <input key={i} value={d} readOnly />)}</div>
          <Banner tone="info">Votre demande sera contrôlée puis validée par deux collaborateurs BEKO avant exécution. Vous suivrez son avancement dans « Mes demandes ».</Banner>
        </div>
      ) : (
        <div className="stack">
          <div className="field">
            <label>Type de demande</label>
            <select className="select" value={type} onChange={(e) => { const v = e.target.value as typeof type; setType(v); setValue(v === 'RACHAT_OPCVM' ? 50 : v === 'RETRAIT' ? 1_000_000 : 5_000_000); }}>
              <option value="SOUSCRIPTION">Souscrire à un titre du Trésor</option>
              <option value="RACHAT_OPCVM">Rachat de parts FCP Beko Trésor</option>
              <option value="RETRAIT">Virement vers mon compte bancaire</option>
            </select>
          </div>
          {type === 'SOUSCRIPTION' && (
            <div className="field">
              <label>Titre</label>
              <select className="select" value={inst} onChange={(e) => setInst(e.target.value as typeof inst)}>
                <option value="OTA-CM-2031">OTA Cameroun 6,50 % 2026-2031</option>
                <option value="BTA-CM-26S">BTA Cameroun 26 semaines</option>
              </select>
            </div>
          )}
          <div className="field">
            <label>{type === 'RACHAT_OPCVM' ? 'Nombre de parts' : type === 'RETRAIT' ? 'Montant' : 'Nominal'}</label>
            <NumInput value={value} onChange={setValue} suffix={type === 'RACHAT_OPCVM' ? 'parts' : 'XAF'} />
            {type === 'RETRAIT' && <span className="hint">Vers le RIB enregistré : {bank}</span>}
          </div>
          <div className="breakdown">
            <span className="muted">{type === 'SOUSCRIPTION' ? 'Montant estimé à débiter' : 'Montant estimé'}</span>
            <span className="num bold">{xaf(preview.amount)}</span>
            <span className="muted">Espèces disponibles</span><span className="num">{xaf(cash)}</span>
          </div>
          {insufficient && <Banner tone="danger">Espèces insuffisantes. Effectuez d’abord un versement depuis votre banque.</Banner>}
        </div>
      )}
    </Modal>
  );
}
