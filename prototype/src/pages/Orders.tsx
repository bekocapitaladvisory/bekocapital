import { useMemo, useState } from 'react';
import { Ban, FileText, Play, Plus, Printer, Send, Truck } from 'lucide-react';
import { CLIENTS, HOUSE_ACCOUNT_ID, type Account } from '../data/mock';
import { useStore } from '../state/store';
import { usePersist } from '../lib/persist';
import { addDays, daysBetween, fdate, isWeekend, nowStamp, num, TODAY, xaf } from '../lib/format';
import { instrumentById } from '../lib/portfolio';
import { Badge, Banner, Card, Checks, Drawer, Modal, PageHead, Seg } from '../components/ui';
import { Letterhead } from '../components/StatementSheet';

type Side = 'ACHAT' | 'VENTE';
type Kind = 'MARCHE' | 'LIMITE' | 'MEILLEURE';
type Validity = 'JOUR' | 'DATE' | 'REVOCATION';
type Status = 'RECU' | 'TRANSMIS' | 'PARTIEL' | 'EXECUTE' | 'ALLOUE' | 'REGLE' | 'REVOQUE';

interface Fill { qty: number; price: number; at: string }
interface Order {
  id: string;
  accountId: string;
  instrumentId: string;
  side: Side;
  qty: number;
  kind: Kind;
  limit?: number;
  validity: Validity;
  validUntil?: string;
  channel: 'Intranet' | 'Extranet';
  status: Status;
  fills: Fill[];
  tradeDate: string;
  settleDate?: string;
  adequacyAck?: boolean;
  events: { at: string; who: string; label: string }[];
  bookedOp?: string;
}
interface Level { price: number; qty: number }
type Book = Record<string, { bids: Level[]; asks: Level[]; last: number; prev: number; volume: number }>;

const TRADABLE = ['ACT-PDL', 'ACT-CDS'];
const FEES = { courtage: 0.006, bourse: 0.002, depositaire: 0.001, vat: 0.1925 };
const BAND = 0.075;

const STATUS: Record<Status, { label: string; tone: 'violet' | 'blue' | 'amber' | 'green' | 'navy' | 'grey' | 'red' }> = {
  RECU: { label: 'Reçu · à contrôler', tone: 'violet' },
  TRANSMIS: { label: 'Transmis BVMAC', tone: 'blue' },
  PARTIEL: { label: 'Exécuté partiellement', tone: 'amber' },
  EXECUTE: { label: 'Exécuté · à allouer', tone: 'amber' },
  ALLOUE: { label: 'Alloué · en règlement', tone: 'navy' },
  REGLE: { label: 'Réglé (DVP)', tone: 'green' },
  REVOQUE: { label: 'Révoqué', tone: 'grey' },
};

const SEED_BOOK: Book = {
  'ACT-PDL': {
    last: 44_800, prev: 44_350, volume: 1_240,
    bids: [{ price: 44_700, qty: 150 }, { price: 44_600, qty: 300 }, { price: 44_400, qty: 500 }, { price: 44_200, qty: 420 }, { price: 44_000, qty: 800 }],
    asks: [{ price: 44_900, qty: 120 }, { price: 45_000, qty: 400 }, { price: 45_200, qty: 250 }, { price: 45_500, qty: 600 }, { price: 46_000, qty: 300 }],
  },
  'ACT-CDS': {
    last: 19_750, prev: 19_800, volume: 3_610,
    bids: [{ price: 19_700, qty: 80 }, { price: 19_650, qty: 200 }, { price: 19_600, qty: 350 }, { price: 19_500, qty: 500 }, { price: 19_400, qty: 900 }],
    asks: [{ price: 19_750, qty: 40 }, { price: 19_800, qty: 120 }, { price: 19_900, qty: 300 }, { price: 20_000, qty: 450 }, { price: 20_250, qty: 200 }],
  },
};

const ev = (at: string, who: string, label: string) => ({ at, who, label });
const SEED_ORDERS: Order[] = [
  {
    id: 'ORD-26-0318', accountId: 'CT-0001-01', instrumentId: 'ACT-CDS', side: 'ACHAT', qty: 50, kind: 'LIMITE', limit: 19_800, validity: 'JOUR',
    channel: 'Extranet', status: 'RECU', fills: [], tradeDate: TODAY, adequacyAck: true,
    events: [ev('06/10/2026 08:12', 'Mme NGO BASSONG (extranet)', 'Ordre reçu · authentifié 2FA · avertissement d’adéquation accepté')],
  },
  {
    id: 'ORD-26-0317', accountId: 'CT-0004-01', instrumentId: 'ACT-PDL', side: 'ACHAT', qty: 2_000, kind: 'LIMITE', limit: 44_500, validity: 'JOUR',
    channel: 'Intranet', status: 'TRANSMIS', fills: [], tradeDate: TODAY,
    events: [ev('06/10/2026 07:55', 'Jean Essomba', 'Ordre reçu par téléphone · enregistré'), ev('06/10/2026 08:02', 'Système', 'Contrôles passés'), ev('06/10/2026 08:30', 'Jean Essomba', 'Transmis à la BVMAC')],
  },
  {
    id: 'ORD-26-0316', accountId: 'CT-0002-01', instrumentId: 'ACT-PDL', side: 'VENTE', qty: 100, kind: 'MARCHE', validity: 'JOUR',
    channel: 'Intranet', status: 'EXECUTE', fills: [{ qty: 100, price: 44_800, at: '06/10/2026 10:04' }], tradeDate: TODAY,
    events: [ev('06/10/2026 08:41', 'Marie Atangana', 'Ordre reçu · enregistré'), ev('06/10/2026 08:45', 'Marie Atangana', 'Transmis à la BVMAC'), ev('06/10/2026 10:04', 'BVMAC', 'Exécuté 100 @ 44 800')],
  },
  {
    id: 'ORD-26-0314', accountId: 'CT-0002-01', instrumentId: 'ACT-CDS', side: 'ACHAT', qty: 100, kind: 'LIMITE', limit: 18_900, validity: 'DATE', validUntil: '2026-10-30',
    channel: 'Intranet', status: 'PARTIEL', fills: [{ qty: 60, price: 18_900, at: '02/10/2026 10:12' }], tradeDate: '2026-10-02',
    events: [ev('02/10/2026 09:20', 'Jean Essomba', 'Ordre reçu · enregistré'), ev('02/10/2026 09:24', 'Jean Essomba', 'Transmis à la BVMAC'), ev('02/10/2026 10:12', 'BVMAC', 'Exécuté 60 @ 18 900 · reste 40 en carnet')],
  },
  {
    id: 'ORD-26-0309', accountId: 'CT-0004-01', instrumentId: 'ACT-PDL', side: 'VENTE', qty: 500, kind: 'LIMITE', limit: 45_000, validity: 'JOUR',
    channel: 'Intranet', status: 'ALLOUE', fills: [{ qty: 500, price: 45_100, at: '30/09/2026 10:31' }], tradeDate: '2026-09-30', settleDate: '2026-10-05',
    events: [ev('30/09/2026 09:02', 'Jean Essomba', 'Ordre reçu'), ev('30/09/2026 09:05', 'Jean Essomba', 'Transmis à la BVMAC'), ev('30/09/2026 10:31', 'BVMAC', 'Exécuté 500 @ 45 100'), ev('30/09/2026 14:00', 'Marie Atangana', 'Alloué · avis d’opéré émis'), ev('05/10/2026 16:00', 'Dépositaire central', 'Suspens : espèces contrepartie non reçues')],
  },
  {
    id: 'ORD-26-0288', accountId: 'CT-0001-01', instrumentId: 'ACT-CDS', side: 'ACHAT', qty: 150, kind: 'LIMITE', limit: 18_300, validity: 'JOUR',
    channel: 'Extranet', status: 'REGLE', fills: [{ qty: 150, price: 18_200, at: '15/09/2026 10:20' }], tradeDate: '2026-09-15', settleDate: '2026-09-18', adequacyAck: true,
    events: [ev('15/09/2026 08:05', 'Mme NGO BASSONG (extranet)', 'Ordre reçu'), ev('15/09/2026 10:20', 'BVMAC', 'Exécuté 150 @ 18 200'), ev('18/09/2026 15:00', 'Dépositaire central', 'Dénoué · livraison contre paiement')],
  },
];

const filled = (o: Order) => o.fills.reduce((s, f) => s + f.qty, 0);
const avgPrice = (o: Order) => (filled(o) ? o.fills.reduce((s, f) => s + f.qty * f.price, 0) / filled(o) : 0);
function feesOf(gross: number) {
  const courtage = gross * FEES.courtage;
  const bourse = gross * FEES.bourse;
  const depositaire = gross * FEES.depositaire;
  const ht = courtage + bourse + depositaire;
  const vat = ht * FEES.vat;
  return { courtage, bourse, depositaire, ht, vat, ttc: ht + vat };
}
function settlement(o: Order) {
  const gross = filled(o) * avgPrice(o);
  const f = feesOf(gross);
  return { gross, ...f, net: o.side === 'ACHAT' ? gross + f.ttc : gross - f.ttc };
}
function addBusinessDays(iso: string, n: number) {
  let d = iso;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    if (!isWeekend(d)) left -= 1;
  }
  return d;
}

export default function Orders() {
  const { accounts, user, notify, book: bookOp } = useStore();
  const [orders, setOrders] = usePersist<Order[]>('ord.orders', SEED_ORDERS);
  const [book, setBook] = usePersist<Book>('ord.book', SEED_BOOK);
  const [tab, setTab] = usePersist<'blotter' | 'suspens' | 'market'>('ord.tab', 'blotter');
  const [sel, setSel] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<Order | null>(null);
  const [mkt, setMkt] = usePersist<string>('ord.mkt', 'ACT-CDS');

  const clientName = (accountId: string) =>
    accountId === HOUSE_ACCOUNT_ID ? 'Compte propre BEKO' : CLIENTS.find((c) => c.id === accounts.find((a) => a.id === accountId)?.clientId)?.name ?? accountId;

  const patch = (id: string, fn: (o: Order) => Order) => setOrders((os) => os.map((o) => (o.id === id ? fn(o) : o)));
  const log = (o: Order, label: string, who = user.name) => ({ ...o, events: [...o.events, ev(nowStamp(), who, label)] });

  const suspens = orders.filter((o) => o.status === 'ALLOUE' && o.settleDate && o.settleDate < TODAY);
  const open = orders.filter((o) => ['RECU', 'TRANSMIS', 'PARTIEL'].includes(o.status));

  const transmit = (o: Order) => {
    patch(o.id, (x) => log({ ...x, status: 'TRANSMIS' }, 'Contrôlé et transmis à la BVMAC'));
    notify(`${o.id} transmis à la BVMAC.`);
  };
  const revoke = (o: Order) => {
    patch(o.id, (x) => log({ ...x, status: filled(x) ? 'EXECUTE' : 'REVOQUE' }, filled(x) ? `Solde révoqué · ${num(x.qty - filled(x))} titres retirés du carnet` : 'Ordre révoqué'));
    notify(`${o.id} révoqué.`, 'info');
  };
  const allocate = (o: Order) => {
    const settleDate = addBusinessDays(TODAY, 3);
    patch(o.id, (x) => log({ ...x, status: 'ALLOUE', settleDate }, `Alloué · avis d’opéré émis · règlement le ${fdate(settleDate)}`));
    notify(`${o.id} alloué. Avis d’opéré disponible sur l’extranet du client.`);
  };
  const settle = (o: Order) => {
    const s = settlement(o);
    const opId = bookOp(
      {
        type: o.side === 'ACHAT' ? 'SOUSCRIPTION' : 'VENTE',
        accountId: o.accountId,
        instrumentId: o.instrumentId,
        qty: filled(o),
        price: avgPrice(o),
        commissionHT: s.ht,
        tva: s.vat,
        amount: Math.round(s.net),
        tradeDate: o.tradeDate,
        valueDate: o.settleDate ?? TODAY,
        comment: `Dénouement DVP de l’ordre ${o.id}`,
        history: [
          ...o.events.map((e) => ({ at: e.at, who: e.who, action: e.label })),
          { at: nowStamp(), who: user.name, action: 'Dénouement DVP · comptabilisation' },
        ],
      },
      'u2',
    );
    patch(o.id, (x) => log({ ...x, status: 'REGLE', bookedOp: opId }, `Dénoué (DVP) · ${opId} comptabilisée`));
    notify(`${o.id} réglé. ${opId} comptabilisée : titres et espèces du client mis à jour.`);
  };

  /** Matches open orders against the order book, walking price levels up to the limit. */
  const runSession = () => {
    const nextBook: Book = JSON.parse(JSON.stringify(book));
    let execs = 0;
    const next = orders.map((o) => {
      if (o.status !== 'TRANSMIS' && o.status !== 'PARTIEL') return o;
      const b = nextBook[o.instrumentId];
      const levels = o.side === 'ACHAT' ? b.asks : b.bids;
      let rest = o.qty - filled(o);
      const fills: Fill[] = [];
      for (const lvl of levels) {
        if (rest <= 0) break;
        const crosses = o.kind !== 'LIMITE' || (o.side === 'ACHAT' ? lvl.price <= o.limit! : lvl.price >= o.limit!);
        if (!crosses || lvl.qty <= 0) {
          if (!crosses) break;
          continue;
        }
        const q = Math.min(rest, lvl.qty);
        if (o.kind === 'MEILLEURE' && fills.length && lvl.price !== fills[0].price) break;
        fills.push({ qty: q, price: lvl.price, at: nowStamp() });
        lvl.qty -= q;
        rest -= q;
        b.last = lvl.price;
        b.volume += q;
      }
      const cleaned = { ...b, bids: b.bids.filter((l) => l.qty > 0), asks: b.asks.filter((l) => l.qty > 0) };
      nextBook[o.instrumentId] = cleaned;
      if (!fills.length) return o;
      execs += 1;
      const all = [...o.fills, ...fills];
      const done = all.reduce((s, f) => s + f.qty, 0) >= o.qty;
      return {
        ...o,
        fills: all,
        status: done ? 'EXECUTE' : 'PARTIEL',
        events: [...o.events, ev(nowStamp(), 'BVMAC', `Exécuté ${fills.map((f) => `${num(f.qty)} @ ${num(f.price)}`).join(' + ')}${done ? '' : ` · reste ${num(o.qty - all.reduce((s, f) => s + f.qty, 0))} en carnet`}`)],
      } as Order;
    });
    setOrders(next);
    setBook(nextBook);
    notify(execs ? `Séance BVMAC : ${execs} ordre(s) exécuté(s).` : 'Séance BVMAC : aucun ordre en carnet ne croise le marché.', execs ? 'ok' : 'info');
  };

  const selected = orders.find((o) => o.id === sel);
  const execToday = orders.filter((o) => o.fills.some((f) => f.at.startsWith(fdate(TODAY)))).length;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        crumb={<><span>Phase 2</span><span>›</span><span>FON-06</span></>}
        title="Ordres de bourse"
        sub={`Marché secondaire BVMAC · séance du ${fdate(TODAY)} · réception, contrôle, transmission, exécution, allocation et règlement-livraison`}
        actions={
          <>
            <button className="btn" onClick={runSession}><Play /> Simuler la séance</button>
            <button className="btn primary" onClick={() => setCreating(true)}><Plus /> Nouvel ordre</button>
          </>
        }
      />

      <div className="grid g-4">
        <div className="card kpi"><div className="kpi-label">Ordres en carnet</div><div className="kpi-value">{open.length}</div><div className="kpi-foot">{orders.filter((o) => o.status === 'RECU').length} à contrôler</div></div>
        <div className="card kpi"><div className="kpi-label">Exécutions du jour</div><div className="kpi-value">{execToday}</div><div className="kpi-foot">{orders.filter((o) => o.status === 'EXECUTE').length} à allouer</div></div>
        <div className="card kpi"><div className="kpi-label">En règlement (J+3)</div><div className="kpi-value">{orders.filter((o) => o.status === 'ALLOUE').length}</div><div className="kpi-foot">Livraison contre paiement</div></div>
        <div className={`card kpi ${suspens.length ? 'danger' : ''}`}><div className="kpi-label">Suspens de règlement</div><div className={`kpi-value ${suspens.length ? 'neg' : ''}`}>{suspens.length}</div><div className="kpi-foot">{suspens.length ? `Plus ancien : ${daysBetween(suspens[0].settleDate!, TODAY)} j` : 'Aucun'}</div></div>
      </div>

      <Card flush>
        <div className="tabs">
          <button className={`tab ${tab === 'blotter' ? 'on' : ''}`} onClick={() => setTab('blotter')}>Carnet d’ordres <span className="count">{orders.length}</span></button>
          <button className={`tab ${tab === 'suspens' ? 'on' : ''}`} onClick={() => setTab('suspens')}>Suspens de règlement <span className="count">{suspens.length}</span></button>
          <button className={`tab ${tab === 'market' ? 'on' : ''}`} onClick={() => setTab('market')}>Marché BVMAC</button>
        </div>

        {tab === 'blotter' && (
          <div className="table-wrap">
            <table className="tbl dense">
              <thead><tr><th>Réf.</th><th>Client</th><th>Ordre</th><th className="num">Exécuté / qté</th><th>Conditions</th><th className="num">Prix moyen</th><th>Statut</th><th /></tr></thead>
              <tbody>
                {orders.map((o) => {
                  const inst = instrumentById(o.instrumentId)!;
                  return (
                    <tr key={o.id} className="click" onClick={() => setSel(o.id)}>
                      <td className="mono">{o.id}{o.channel === 'Extranet' && <div><Badge tone="violet">Extranet</Badge></div>}</td>
                      <td><div className="cell-title">{clientName(o.accountId)}</div><div className="cell-sub mono">{o.accountId}</div></td>
                      <td style={{ whiteSpace: 'nowrap' }}><Badge tone={o.side === 'ACHAT' ? 'blue' : 'gold'}>{o.side === 'ACHAT' ? 'Achat' : 'Vente'}</Badge> <span className="cell-title">{inst.short}</span></td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}>{num(filled(o))} / {num(o.qty)}</td>
                      <td className="small" style={{ whiteSpace: 'nowrap' }}>
                        {o.kind === 'LIMITE' ? `Limite ${num(o.limit!)}` : o.kind === 'MARCHE' ? 'Au marché' : 'Meilleure limite'}
                        <div className="cell-sub">{o.validity === 'JOUR' ? 'Jour' : o.validity === 'DATE' ? `Au ${fdate(o.validUntil)}` : 'À révocation'}</div>
                      </td>
                      <td className="num">{filled(o) ? num(avgPrice(o)) : '—'}</td>
                      <td><Badge tone={STATUS[o.status].tone} dot>{STATUS[o.status].label}</Badge></td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                        {o.status === 'RECU' && <button className="btn sm primary" onClick={() => transmit(o)}><Send /> Transmettre</button>}
                        {o.status === 'EXECUTE' && <button className="btn sm primary" onClick={() => allocate(o)}>Allouer</button>}
                        {o.status === 'ALLOUE' && <button className="btn sm" onClick={() => settle(o)}><Truck /> Dénouer DVP</button>}
                        {(o.status === 'REGLE' || o.status === 'ALLOUE') && <button className="btn sm ghost" onClick={() => setNotice(o)}><FileText /></button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'suspens' && (
          <div className="card-body">
            {suspens.length === 0 ? (
              <Banner tone="ok">Aucun suspens de règlement : toutes les opérations échues sont dénouées.</Banner>
            ) : (
              <table className="tbl">
                <thead><tr><th>Ordre</th><th>Client</th><th>Opération</th><th className="num">Montant</th><th>Règlement prévu</th><th className="num">Ancienneté</th><th>Motif</th><th /></tr></thead>
                <tbody>
                  {suspens.map((o) => (
                    <tr key={o.id}>
                      <td className="mono">{o.id}</td>
                      <td>{clientName(o.accountId)}</td>
                      <td>{o.side === 'ACHAT' ? 'Achat' : 'Vente'} {num(filled(o))} {instrumentById(o.instrumentId)!.short}</td>
                      <td className="num">{num(settlement(o).net)}</td>
                      <td className="tnum">{fdate(o.settleDate)}</td>
                      <td className="num"><Badge tone="red">{daysBetween(o.settleDate!, TODAY)} j</Badge></td>
                      <td className="small">{o.events[o.events.length - 1].label}</td>
                      <td className="num">
                        <div className="row" style={{ justifyContent: 'flex-end' }}>
                          <button className="btn sm" onClick={() => notify(`Relance envoyée à la contrepartie et au dépositaire pour ${o.id}.`, 'info')}>Relancer</button>
                          <button className="btn sm primary" onClick={() => settle(o)}>Dénouer</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'market' && (
          <div className="card-body">
            <div className="row" style={{ marginBottom: 14 }}>
              <Seg value={mkt} onChange={setMkt} options={TRADABLE.map((id) => ({ value: id, label: instrumentById(id)!.short }))} />
              <div className="grow" />
              <span className="xs muted">Seuil de réservation ±{num(BAND * 100, 1)} % · cours de référence {num(book[mkt].prev)}</span>
            </div>
            <MarketDepth instId={mkt} book={book} />
          </div>
        )}
      </Card>

      {selected && (
        <Drawer
          onClose={() => setSel(null)}
          head={
            <div>
              <div className="row" style={{ gap: 8 }}><span className="mono bold">{selected.id}</span><Badge tone={STATUS[selected.status].tone} dot>{STATUS[selected.status].label}</Badge></div>
              <div className="small muted" style={{ marginTop: 4 }}>{clientName(selected.accountId)} · {selected.accountId}</div>
            </div>
          }
          foot={
            <>
              {['RECU', 'TRANSMIS', 'PARTIEL'].includes(selected.status) && <button className="btn danger" onClick={() => revoke(selected)}><Ban /> Révoquer</button>}
              <div className="grow" />
              {selected.status === 'RECU' && <button className="btn primary" onClick={() => transmit(selected)}><Send /> Contrôler et transmettre</button>}
              {selected.status === 'EXECUTE' && <button className="btn primary" onClick={() => allocate(selected)}>Allouer et émettre l’avis</button>}
              {selected.status === 'ALLOUE' && <button className="btn primary" onClick={() => settle(selected)}><Truck /> Dénouer (DVP)</button>}
              {(selected.status === 'ALLOUE' || selected.status === 'REGLE') && <button className="btn" onClick={() => setNotice(selected)}><FileText /> Avis d’opéré</button>}
            </>
          }
        >
          <OrderDetail o={selected} />
        </Drawer>
      )}

      {creating && (
        <NewOrder
          orders={orders}
          book={book}
          onClose={() => setCreating(false)}
          onCreate={(o) => {
            setOrders((os) => [o, ...os]);
            setCreating(false);
            setSel(o.id);
            notify(`${o.id} enregistré · contrôles passés. Transmettez-le à la BVMAC.`);
          }}
          nextId={`ORD-26-0${319 + orders.length - SEED_ORDERS.length}`}
        />
      )}
      {notice && <TradeNotice o={notice} client={clientName(notice.accountId)} onClose={() => setNotice(null)} />}
    </div>
  );
}

function MarketDepth({ instId, book }: { instId: string; book: Book }) {
  const b = book[instId];
  const max = Math.max(...b.bids.map((l) => l.qty), ...b.asks.map((l) => l.qty), 1);
  const change = (b.last - b.prev) / b.prev;
  return (
    <div className="grid g-main" style={{ alignItems: 'start' }}>
      <div className="grid g-2" style={{ gap: 12 }}>
        <div>
          <div className="xs muted bold" style={{ marginBottom: 6 }}>ACHAT · demande</div>
          {b.bids.map((l) => (
            <div key={l.price} className="depth-row">
              <div className="depth-bar bid" style={{ width: `${(l.qty / max) * 100}%` }} />
              <span className="tnum">{num(l.qty)}</span><b className="tnum pos">{num(l.price)}</b>
            </div>
          ))}
        </div>
        <div>
          <div className="xs muted bold" style={{ marginBottom: 6 }}>VENTE · offre</div>
          {b.asks.map((l) => (
            <div key={l.price} className="depth-row">
              <div className="depth-bar ask" style={{ width: `${(l.qty / max) * 100}%` }} />
              <b className="tnum neg">{num(l.price)}</b><span className="tnum">{num(l.qty)}</span>
            </div>
          ))}
        </div>
      </div>
      <dl className="kv" style={{ gridTemplateColumns: '150px 1fr' }}>
        <dt>Dernier cours</dt><dd className="tnum bold">{num(b.last)} XAF</dd>
        <dt>Variation</dt><dd className={change >= 0 ? 'pos' : 'neg'}>{change >= 0 ? '+' : ''}{num(change * 100, 2)} %</dd>
        <dt>Volume séance</dt><dd className="tnum">{num(b.volume)} titres</dd>
        <dt>Fourchette</dt><dd className="tnum">{num(b.bids[0]?.price ?? 0)} – {num(b.asks[0]?.price ?? 0)}</dd>
        <dt>Seuils de réservation</dt><dd className="tnum">{num(b.prev * (1 - BAND))} – {num(b.prev * (1 + BAND))}</dd>
      </dl>
    </div>
  );
}

function OrderDetail({ o }: { o: Order }) {
  const inst = instrumentById(o.instrumentId)!;
  const s = settlement(o);
  return (
    <>
      <dl className="kv">
        <dt>Titre</dt><dd>{inst.label} <span className="mono muted">{inst.isin}</span></dd>
        <dt>Sens · quantité</dt><dd>{o.side === 'ACHAT' ? 'Achat' : 'Vente'} · {num(o.qty)} titres</dd>
        <dt>Type</dt><dd>{o.kind === 'LIMITE' ? `À cours limité · ${num(o.limit!)} XAF` : o.kind === 'MARCHE' ? 'Au marché' : 'À la meilleure limite'}</dd>
        <dt>Validité</dt><dd>{o.validity === 'JOUR' ? 'Jour' : o.validity === 'DATE' ? `Jusqu’au ${fdate(o.validUntil)}` : 'À révocation'}</dd>
        <dt>Canal</dt><dd>{o.channel}{o.adequacyAck ? ' · avertissement d’adéquation accepté' : ''}</dd>
        {o.settleDate && <><dt>Règlement-livraison</dt><dd>{fdate(o.settleDate)} · DVP via dépositaire central</dd></>}
      </dl>
      {o.fills.length > 0 && (
        <div>
          <div className="bold small" style={{ marginBottom: 6 }}>Exécutions</div>
          <table className="tbl dense">
            <thead><tr><th>Horodatage</th><th className="num">Quantité</th><th className="num">Prix</th><th className="num">Montant</th></tr></thead>
            <tbody>{o.fills.map((f, i) => <tr key={i}><td className="tnum small">{f.at}</td><td className="num">{num(f.qty)}</td><td className="num">{num(f.price)}</td><td className="num">{num(f.qty * f.price)}</td></tr>)}</tbody>
          </table>
          <div className="breakdown" style={{ marginTop: 12 }}>
            <span className="muted">Montant brut</span><span className="tnum">{xaf(s.gross)}</span>
            <span className="muted">Courtage SDB ({num(FEES.courtage * 100, 2)} %)</span><span className="tnum">{xaf(s.courtage)}</span>
            <span className="muted">Commission BVMAC ({num(FEES.bourse * 100, 2)} %)</span><span className="tnum">{xaf(s.bourse)}</span>
            <span className="muted">Commission dépositaire ({num(FEES.depositaire * 100, 2)} %)</span><span className="tnum">{xaf(s.depositaire)}</span>
            <span className="muted">TVA {num(FEES.vat * 100, 2)} %</span><span className="tnum">{xaf(s.vat)}</span>
            <div className="sep" />
            <b>{o.side === 'ACHAT' ? 'Net à débiter' : 'Net à créditer'}</b><b className="tnum">{xaf(s.net)}</b>
          </div>
        </div>
      )}
      <div>
        <div className="bold small" style={{ marginBottom: 8 }}>Horodatage et piste d’audit</div>
        <div className="timeline">
          {o.events.map((e, i) => (
            <div className="tl-item" key={i}>
              <div className="small">{e.label}</div>
              <div className="xs muted">{e.at} · {e.who}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function NewOrder({ orders, book, onClose, onCreate, nextId }: {
  orders: Order[]; book: Book; onClose: () => void; onCreate: (o: Order) => void; nextId: string;
}) {
  const { accounts, user } = useStore();
  const eligible = accounts.filter((a) => a.id !== HOUSE_ACCOUNT_ID);
  const [accountId, setAccountId] = useState('CT-0001-01');
  const [instrumentId, setInstrumentId] = useState('ACT-CDS');
  const [side, setSide] = useState<Side>('ACHAT');
  const [qty, setQty] = useState(100);
  const [kind, setKind] = useState<Kind>('LIMITE');
  const [limit, setLimit] = useState(19_800);
  const [validity, setValidity] = useState<Validity>('JOUR');
  const [validUntil, setValidUntil] = useState('2026-10-30');
  const [ack, setAck] = useState(false);

  const acc = accounts.find((a) => a.id === accountId) as Account;
  const client = CLIENTS.find((c) => c.id === acc.clientId);
  const b = book[instrumentId];
  const refPrice = kind === 'LIMITE' ? limit : b.prev * (1 + BAND);
  const estimate = qty * refPrice;
  const est = estimate + feesOf(estimate).ttc;
  const reserved = useMemo(
    () => orders
      .filter((o) => o.accountId === accountId && o.side === 'ACHAT' && ['RECU', 'TRANSMIS', 'PARTIEL', 'EXECUTE', 'ALLOUE'].includes(o.status))
      .reduce((s, o) => s + (o.qty - filled(o)) * (o.limit ?? b.prev) + settlement(o).net, 0),
    [orders, accountId, b.prev],
  );
  const pos = acc.positions.find((p) => p.instrumentId === instrumentId);
  const pendingSell = orders.filter((o) => o.accountId === accountId && o.instrumentId === instrumentId && o.side === 'VENTE' && ['RECU', 'TRANSMIS', 'PARTIEL', 'EXECUTE', 'ALLOUE'].includes(o.status)).reduce((s, o) => s + o.qty, 0);
  const availableQty = (pos ? pos.qty - pos.blocked : 0) - pendingSell;
  const prudent = /Prudent/i.test(client?.extra['Profil investisseur'] ?? '');
  const needsAck = side === 'ACHAT' && prudent;

  const checks = [
    { label: 'Compte actif et KYC valide', ok: acc.status === 'Actif' && !!client && client.kyc !== 'Incomplet' && client.kyc !== 'Expiré', detail: client?.kyc },
    { label: 'Quantité positive', ok: qty > 0 },
    ...(kind === 'LIMITE'
      ? [{ label: `Limite dans le seuil de réservation (±${num(BAND * 100, 1)} %)`, ok: Math.abs(limit / b.prev - 1) <= BAND, detail: `Cours de référence ${num(b.prev)} · écart ${num((limit / b.prev - 1) * 100, 2)} %` }]
      : []),
    ...(validity === 'DATE' ? [{ label: 'Date de validité future', ok: validUntil > TODAY }] : []),
    side === 'ACHAT'
      ? { label: 'Provision espèces suffisante', ok: acc.cash - reserved >= est, detail: `Estimation ${xaf(est)} · disponible ${xaf(acc.cash - reserved)}${reserved ? ` (dont ${xaf(reserved)} réservés)` : ''}` }
      : { label: 'Titres disponibles', ok: availableQty >= qty, detail: `Disponible ${num(availableQty)}${pendingSell ? ` après ${num(pendingSell)} en cours de vente` : ''}` },
    ...(needsAck ? [{ label: 'Adéquation : profil prudent · avertissement remis', ok: ack, detail: 'Les actions présentent un risque de perte en capital supérieur au profil déclaré' }] : []),
  ];
  const ok = checks.every((c) => c.ok);

  return (
    <Modal
      onClose={onClose}
      wide
      title="Nouvel ordre de bourse"
      foot={
        <>
          <button className="btn" onClick={onClose}>Annuler</button>
          <button
            className="btn primary"
            disabled={!ok}
            onClick={() =>
              onCreate({
                id: nextId, accountId, instrumentId, side, qty, kind, limit: kind === 'LIMITE' ? limit : undefined, validity,
                validUntil: validity === 'DATE' ? validUntil : undefined, channel: 'Intranet', status: 'RECU', fills: [], tradeDate: TODAY,
                adequacyAck: needsAck ? ack : undefined,
                events: [ev(nowStamp(), user.name, 'Ordre reçu · enregistré'), ev(nowStamp(), 'Système', `Contrôles passés (${checks.length})`)],
              })
            }
          >
            Enregistrer l’ordre
          </button>
        </>
      }
    >
      <div className="grid g-2" style={{ gap: 22, alignItems: 'start' }}>
        <div className="stack" style={{ gap: 14 }}>
          <div className="field">
            <label>Compte client</label>
            <select className="select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {eligible.map((a) => <option key={a.id} value={a.id}>{a.id} · {CLIENTS.find((c) => c.id === a.clientId)?.name}</option>)}
            </select>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Titre</label>
              <select className="select" value={instrumentId} onChange={(e) => { setInstrumentId(e.target.value); setLimit(book[e.target.value].last); }}>
                {TRADABLE.map((id) => <option key={id} value={id}>{instrumentById(id)!.label}</option>)}
              </select>
            </div>
            <div className="field"><label>Sens</label><Seg value={side} onChange={setSide} options={[{ value: 'ACHAT', label: 'Achat' }, { value: 'VENTE', label: 'Vente' }]} /></div>
            <div className="field"><label>Quantité</label><input className="input num" value={num(qty)} onChange={(e) => setQty(Number(e.target.value.replace(/\D/g, '')) || 0)} /></div>
            <div className="field">
              <label>Type d’ordre</label>
              <select className="select" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                <option value="LIMITE">À cours limité</option>
                <option value="MARCHE">Au marché</option>
                <option value="MEILLEURE">À la meilleure limite</option>
              </select>
            </div>
            {kind === 'LIMITE' && <div className="field"><label>Prix limite (XAF)</label><input className="input num" value={num(limit)} onChange={(e) => setLimit(Number(e.target.value.replace(/\D/g, '')) || 0)} /></div>}
            <div className="field">
              <label>Validité</label>
              <select className="select" value={validity} onChange={(e) => setValidity(e.target.value as Validity)}>
                <option value="JOUR">Jour</option>
                <option value="DATE">À date</option>
                <option value="REVOCATION">À révocation</option>
              </select>
            </div>
            {validity === 'DATE' && <div className="field"><label>Jusqu’au</label><input className="input" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></div>}
          </div>
          {needsAck && (
            <label className="row small" style={{ alignItems: 'flex-start' }}>
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} style={{ marginTop: 3 }} />
              <span>Le client ({client?.extra['Profil investisseur']}) a reçu et accepté l’avertissement d’adéquation.</span>
            </label>
          )}
        </div>
        <div className="stack" style={{ gap: 12 }}>
          <div className="impact">
            <div className="impact-box"><div className="lbl">Montant estimé</div><div className="val">{xaf(estimate)}</div></div>
            <div className="impact-box"><div className="lbl">Frais TTC estimés</div><div className="val">{xaf(feesOf(estimate).ttc)}</div></div>
          </div>
          <div className="xs muted">
            {kind === 'LIMITE' ? 'Estimation au prix limite.' : `Ordre sans limite : provision calculée au seuil haut de réservation (${num(b.prev * (1 + BAND))}).`} Meilleure offre {num(b.asks[0]?.price ?? 0)} · meilleure demande {num(b.bids[0]?.price ?? 0)}.
          </div>
          <Checks checks={checks} />
        </div>
      </div>
    </Modal>
  );
}

function TradeNotice({ o, client, onClose }: { o: Order; client: string; onClose: () => void }) {
  const inst = instrumentById(o.instrumentId)!;
  const s = settlement(o);
  return (
    <Modal
      onClose={onClose}
      wide
      className="print-area"
      title="Avis d’opéré"
      foot={<><button className="btn" onClick={onClose}>Fermer</button><button className="btn primary" onClick={() => window.print()}><Printer /> Imprimer / PDF</button></>}
    >
      <div className="sheet">
        <Letterhead title="Avis d’opéré" sub={`Ordre ${o.id} · exécuté sur la BVMAC`} />
        <div className="row-between" style={{ alignItems: 'flex-start' }}>
          <div><div className="bold">{client}</div><div className="xs muted">Compte-titres {o.accountId}</div></div>
          <div className="small" style={{ textAlign: 'right' }}>Date d’opération {fdate(o.tradeDate)}<br />Date de règlement {fdate(o.settleDate)}</div>
        </div>
        <table>
          <thead><tr><th>Sens</th><th>Titre</th><th style={{ textAlign: 'right' }}>Quantité</th><th style={{ textAlign: 'right' }}>Cours moyen</th><th style={{ textAlign: 'right' }}>Montant brut</th></tr></thead>
          <tbody><tr><td>{o.side === 'ACHAT' ? 'Achat' : 'Vente'}</td><td>{inst.label}<div className="xs muted">{inst.isin}</div></td><td style={{ textAlign: 'right' }}>{num(filled(o))}</td><td style={{ textAlign: 'right' }}>{num(avgPrice(o), 2)}</td><td style={{ textAlign: 'right' }}>{num(s.gross)}</td></tr></tbody>
        </table>
        <table>
          <tbody>
            <tr><td>Courtage SDB</td><td style={{ textAlign: 'right' }}>{num(s.courtage)}</td></tr>
            <tr><td>Commission BVMAC</td><td style={{ textAlign: 'right' }}>{num(s.bourse)}</td></tr>
            <tr><td>Commission dépositaire central</td><td style={{ textAlign: 'right' }}>{num(s.depositaire)}</td></tr>
            <tr><td>TVA {num(FEES.vat * 100, 2)} %</td><td style={{ textAlign: 'right' }}>{num(s.vat)}</td></tr>
            <tr><td><b>{o.side === 'ACHAT' ? 'Net à votre débit' : 'Net à votre crédit'}</b></td><td style={{ textAlign: 'right' }}><b>{num(s.net)} XAF</b></td></tr>
          </tbody>
        </table>
        <div className="bold small" style={{ marginTop: 6 }}>Bordereau de règlement-livraison (DVP)</div>
        <table>
          <tbody>
            <tr><td>Livraison titres</td><td style={{ textAlign: 'right' }}>{o.side === 'ACHAT' ? 'Contrepartie → BEKO (compte client)' : 'BEKO (compte client) → contrepartie'} · {num(filled(o))} {inst.short}</td></tr>
            <tr><td>Paiement espèces</td><td style={{ textAlign: 'right' }}>{num(s.gross)} XAF · banque de règlement</td></tr>
            <tr><td>Statut</td><td style={{ textAlign: 'right' }}>{o.status === 'REGLE' ? 'Dénoué' : 'En attente de dénouement'}</td></tr>
          </tbody>
        </table>
        <div className="foot">Exécutions horodatées : {o.fills.map((f) => `${f.at} · ${num(f.qty)} @ ${num(f.price)}`).join(' ; ')}. Document archivé et non modifiable.</div>
      </div>
    </Modal>
  );
}
