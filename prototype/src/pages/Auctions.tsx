import { useMemo, useState } from 'react';
import { ArrowRight, Download, FileText, Gavel, Plus, Printer, Send, Upload } from 'lucide-react';
import { CLIENTS, HOUSE_ACCOUNT_ID } from '../data/mock';
import { useStore } from '../state/store';
import { usePersist } from '../lib/persist';
import { addDays, fdate, nowStamp, num, TODAY, xaf } from '../lib/format';
import { Badge, Banner, Card, Checks, Modal, PageHead, Seg } from '../components/ui';
import { Letterhead } from '../components/StatementSheet';

interface Bid {
  id: string;
  accountId: string;
  nominal: number;
  rate: number;
  receivedAt: string;
  channel: 'Intranet' | 'Extranet';
  refused?: string;
}

interface Result {
  marginal: number;
  ratio: number;
  weighted: number;
  offered: number;
  totalBids: number;
  served: number;
}

type Phase = 0 | 1 | 2 | 3;
const PHASES = ['Collecte des souscriptions', 'Soumission globale', 'Résultats & allocation', 'Règlement & avis'];

const AUCTION = {
  code: 'ADJ-2026-BTA26-41',
  label: 'BTA Cameroun 26 semaines',
  date: '2026-10-08',
  valueDate: '2026-10-12',
  weeks: 26,
  offered: 15_000_000_000,
  close: '08/10/2026 à 10 h 00',
  unit: 1_000_000,
};
const DAYS = AUCTION.weeks * 7;
const COMMISSION = 0.0025;
const VAT = 0.1925;

const SEED_BIDS: Bid[] = [
  { id: 'S-01', accountId: 'CT-0003-01', nominal: 400_000_000, rate: 0.04, receivedAt: '05/10/2026 09:14', channel: 'Intranet' },
  { id: 'S-02', accountId: 'CT-0004-01', nominal: 180_000_000, rate: 0.041, receivedAt: '05/10/2026 11:02', channel: 'Intranet' },
  { id: 'S-03', accountId: 'CT-0001-01', nominal: 5_000_000, rate: 0.0405, receivedAt: '05/10/2026 18:40', channel: 'Extranet' },
  { id: 'S-04', accountId: 'CT-0006-01', nominal: 40_000_000, rate: 0.041, receivedAt: '06/10/2026 08:31', channel: 'Intranet' },
  { id: 'S-05', accountId: 'CT-0005-01', nominal: 90_000_000, rate: 0.0415, receivedAt: '06/10/2026 09:05', channel: 'Intranet' },
  { id: 'S-06', accountId: HOUSE_ACCOUNT_ID, nominal: 300_000_000, rate: 0.0405, receivedAt: '06/10/2026 09:20', channel: 'Intranet' },
  {
    id: 'S-07', accountId: 'CT-0007-01', nominal: 250_000_000, rate: 0.04, receivedAt: '06/10/2026 09:48', channel: 'Intranet',
    refused: 'Provision espèces insuffisante (solde débiteur)',
  },
];

const RESULT: Result = { marginal: 0.041, ratio: 0.573, weighted: 0.0402, offered: AUCTION.offered, totalBids: 31_400_000_000, served: AUCTION.offered };

const price = (nominal: number, rate: number) => nominal * (1 - (rate * DAYS) / 360);
const fees = (amount: number, accountId: string) => {
  const ht = accountId === HOUSE_ACCOUNT_ID ? 0 : amount * COMMISSION;
  return { ht, vat: ht * VAT, ttc: ht * (1 + VAT) };
};
const blocked = (b: Bid) => {
  const p = price(b.nominal, b.rate);
  return p + fees(p, b.accountId).ttc;
};

interface Allocation {
  bid: Bid;
  served: number;
  status: 'Servie' | 'Servie partiellement' | 'Non servie' | 'Refusée';
  paid: number;
  fee: ReturnType<typeof fees>;
  debit: number;
  refund: number;
}

/** Bids below the marginal rate are fully served; at the marginal rate, pro-rata (or arrival order), rounded to the unit with largest remainder. */
function allocate(bids: Bid[], r: Result, method: 'prorata' | 'priorite'): Allocation[] {
  const live = bids.filter((b) => !b.refused);
  const atMarginal = live.filter((b) => Math.abs(b.rate - r.marginal) < 1e-9);
  const levelTotal = atMarginal.reduce((s, b) => s + b.nominal, 0);
  const levelServed = Math.floor((levelTotal * r.ratio) / AUCTION.unit) * AUCTION.unit;
  const servedAt = new Map<string, number>();

  if (method === 'prorata') {
    const raw = atMarginal.map((b) => ({ b, units: (b.nominal / levelTotal) * (levelServed / AUCTION.unit) }));
    const floors = raw.map((x) => Math.floor(x.units));
    let rest = levelServed / AUCTION.unit - floors.reduce((a, c) => a + c, 0);
    raw
      .map((x, i) => ({ i, frac: x.units - Math.floor(x.units) }))
      .sort((a, b) => b.frac - a.frac)
      .forEach(({ i }) => {
        if (rest > 0) {
          floors[i] += 1;
          rest -= 1;
        }
      });
    raw.forEach((x, i) => servedAt.set(x.b.id, floors[i] * AUCTION.unit));
  } else {
    let left = levelServed;
    for (const b of [...atMarginal].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))) {
      const s = Math.min(b.nominal, left);
      servedAt.set(b.id, s);
      left -= s;
    }
  }

  return bids.map((bid) => {
    const block = bid.refused ? 0 : blocked(bid);
    let served = 0;
    if (!bid.refused) served = bid.rate < r.marginal - 1e-9 ? bid.nominal : servedAt.get(bid.id) ?? 0;
    const paid = price(served, bid.rate);
    const fee = fees(paid, bid.accountId);
    const debit = served ? paid + fee.ttc : 0;
    const status: Allocation['status'] = bid.refused
      ? 'Refusée'
      : served === bid.nominal
        ? 'Servie'
        : served > 0
          ? 'Servie partiellement'
          : 'Non servie';
    return { bid, served, status, paid, fee, debit, refund: block - debit };
  });
}

function PhaseStepper({ phase, onPick }: { phase: Phase; onPick: (p: Phase) => void }) {
  return (
    <div className="stepper">
      {PHASES.map((l, i) => (
        <div key={l} className="row" style={{ flex: i < PHASES.length - 1 ? 1 : undefined, gap: 0 }}>
          <button
            type="button"
            className={`step ${i < phase ? 'done' : i === phase ? 'current' : ''}`}
            style={{ background: 'none', border: 0, cursor: i <= phase ? 'pointer' : 'default', padding: 0 }}
            onClick={() => i <= phase && onPick(i as Phase)}
          >
            <span className="bullet">{i < phase ? '✓' : i + 1}</span>
            {l}
          </button>
          {i < PHASES.length - 1 && <div className={`step-line ${i < phase ? 'done' : ''}`} />}
        </div>
      ))}
    </div>
  );
}

export default function Auctions() {
  const { accounts, user, notify } = useStore();
  const [bids, setBids] = usePersist<Bid[]>('adj.bids', SEED_BIDS);
  const [phase, setPhase] = usePersist<Phase>('adj.phase', 0);
  const [reached, setReached] = usePersist<Phase>('adj.reached', 0);
  const [method, setMethod] = usePersist<'prorata' | 'priorite'>('adj.method', 'prorata');
  const [submission, setSubmission] = usePersist<{ by?: string; at?: string; sentBy?: string; sentAt?: string }>('adj.sub', {});
  const [settled, setSettled] = usePersist('adj.settled', false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<Allocation | null>(null);

  const go = (p: Phase) => {
    setPhase(p);
    if (p > reached) setReached(p);
  };

  const clientOf = (accountId: string) => {
    if (accountId === HOUSE_ACCOUNT_ID) return 'BEKO Capital Advisory (compte propre)';
    const acc = accounts.find((a) => a.id === accountId);
    return CLIENTS.find((c) => c.id === acc?.clientId)?.name ?? accountId;
  };

  const live = bids.filter((b) => !b.refused);
  const totalNominal = live.reduce((s, b) => s + b.nominal, 0);
  const totalBlocked = live.reduce((s, b) => s + blocked(b), 0);
  const levels = useMemo(() => {
    const m = new Map<number, { nominal: number; count: number; house: number }>();
    for (const b of live) {
      const l = m.get(b.rate) ?? { nominal: 0, count: 0, house: 0 };
      l.nominal += b.nominal;
      l.count += 1;
      if (b.accountId === HOUSE_ACCOUNT_ID) l.house += b.nominal;
      m.set(b.rate, l);
    }
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [live]);
  const alloc = useMemo(() => allocate(bids, RESULT, method), [bids, method]);
  const servedTotal = alloc.reduce((s, a) => s + a.served, 0);
  const refundTotal = alloc.reduce((s, a) => s + a.refund, 0);
  const debitTotal = alloc.reduce((s, a) => s + (a.bid.accountId === HOUSE_ACCOUNT_ID ? 0 : a.debit), 0);

  const submit = () => {
    setSubmission({ by: user.name, at: nowStamp() });
    notify('Soumission globale préparée. Transmission soumise à validation du middle office.');
  };
  const transmit = () => {
    if (user.role !== 'MO') return notify('La transmission à la BEAC relève du middle office.', 'warn');
    if (submission.by === user.name) return notify('Quatre yeux : vous avez préparé cette soumission.', 'warn');
    setSubmission((s) => ({ ...s, sentBy: user.name, sentAt: nowStamp() }));
    notify('Soumission transmise via le SVT partenaire · accusé de réception BEAC n° 2026-10-41-0087.');
    go(2);
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        crumb={<><span>Phase 2</span><span>›</span><span>FON-07</span></>}
        title="Marché primaire & adjudications"
        sub="Collecte des souscriptions clients, soumission globale, allocation automatique des résultats et restitution des fonds non servis"
        actions={<button className="btn" onClick={() => notify('Calendrier des émissions BEAC 2026 importé · 14 adjudications à venir.', 'info')}><Download /> Calendrier BEAC</button>}
      />

      <div className="grid g-3">
        {[
          { code: AUCTION.code, label: AUCTION.label, date: AUCTION.date, amount: AUCTION.offered, status: <Badge tone="gold" dot>En cours</Badge>, active: true },
          { code: 'ADJ-2026-OTA5-43', label: 'OTA Cameroun 6,75 % 5 ans', date: '2026-10-22', amount: 40_000_000_000, status: <Badge tone="blue" dot>Collecte ouverte</Badge> },
          { code: 'ADJ-2026-BTA52-39', label: 'BTA Cameroun 52 semaines', date: '2026-09-24', amount: 20_000_000_000, status: <Badge tone="green" dot>Alloué · réglé</Badge> },
        ].map((a) => (
          <button
            key={a.code}
            type="button"
            className="card kpi"
            style={{ textAlign: 'left', cursor: 'pointer', borderColor: a.active ? 'var(--gold)' : undefined, boxShadow: a.active ? '0 0 0 3px rgba(201,162,63,0.15)' : undefined }}
            onClick={() => !a.active && notify(`${a.label} : dossier consultable en lecture (démonstration centrée sur l’adjudication en cours).`, 'info')}
          >
            <div className="row-between"><span className="kpi-label"><Gavel size={14} /> {fdate(a.date)}</span>{a.status}</div>
            <div className="bold" style={{ marginTop: 8 }}>{a.label}</div>
            <div className="kpi-foot">{a.code} · montant offert {num(a.amount / 1e9, 0)} Md XAF</div>
          </button>
        ))}
      </div>

      <Card>
        <div className="row-between" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
          <div>
            <div className="bold">{AUCTION.label} · {AUCTION.code}</div>
            <div className="xs muted">
              Adjudication du {fdate(AUCTION.date)} · clôture {AUCTION.close} · jouissance {fdate(AUCTION.valueDate)} · échéance {fdate(addDays(AUCTION.valueDate, DAYS))} ·
              soumissions en taux (précompté, base 360) · adjudication à taux multiples
            </div>
          </div>
          <Badge tone="navy">Offert {xaf(AUCTION.offered)}</Badge>
        </div>
        <PhaseStepper phase={phase} onPick={(p) => p <= reached && setPhase(p)} />
      </Card>

      {phase === 0 && (
        <>
          <div className="grid g-4">
            <div className="card kpi"><div className="kpi-label">Souscriptions retenues</div><div className="kpi-value">{live.length}</div><div className="kpi-foot">{bids.length - live.length} refusée(s) au contrôle</div></div>
            <div className="card kpi"><div className="kpi-label">Nominal demandé</div><div className="kpi-value">{num(totalNominal)}<small>XAF</small></div><div className="kpi-foot">{num((totalNominal / AUCTION.offered) * 100, 1)} % du montant offert</div></div>
            <div className="card kpi"><div className="kpi-label">Fonds bloqués</div><div className="kpi-value">{num(totalBlocked)}<small>XAF</small></div><div className="kpi-foot">Prix au taux proposé + commission TTC</div></div>
            <div className="card kpi accent"><div className="kpi-label">Clôture de la collecte</div><div className="kpi-value" style={{ fontSize: 19 }}>{AUCTION.close}</div><div className="kpi-foot">Extranet fermé 2 h avant</div></div>
          </div>
          <Card
            title="Souscriptions clients"
            flush
            actions={
              <>
                <button className="btn sm" onClick={() => setAdding(true)}><Plus /> Saisir une souscription</button>
                <button className="btn sm primary" onClick={() => go(1)}>Préparer la soumission <ArrowRight /></button>
              </>
            }
          >
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>Réf.</th><th>Client · compte</th><th>Canal</th><th>Reçue le</th><th className="num">Nominal</th><th className="num">Taux proposé</th><th className="num">Prix équivalent</th><th className="num">Fonds bloqués</th><th>Contrôles</th></tr></thead>
                <tbody>
                  {bids.map((b) => (
                    <tr key={b.id} style={{ opacity: b.refused ? 0.65 : 1 }}>
                      <td className="mono">{b.id}</td>
                      <td>
                        <div className="cell-title">{clientOf(b.accountId)}</div>
                        <div className="cell-sub mono">{b.accountId}</div>
                      </td>
                      <td><Badge tone={b.channel === 'Extranet' ? 'violet' : 'grey'}>{b.channel}</Badge></td>
                      <td className="tnum small">{b.receivedAt}</td>
                      <td className="num bold">{num(b.nominal)}</td>
                      <td className="num">{num(b.rate * 100, 2)} %</td>
                      <td className="num">{num(100 - b.rate * DAYS / 3.6, 4)} %</td>
                      <td className="num">{b.refused ? '—' : num(blocked(b))}</td>
                      <td>
                        {b.refused ? <><Badge tone="red" dot>Refusée</Badge><div className="cell-sub">{b.refused}</div></>
                          : b.accountId === HOUSE_ACCOUNT_ID ? <Badge tone="gold">Compte propre · ségrégué</Badge>
                            : <Badge tone="green" dot>Provision bloquée</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {phase === 1 && (
        <div className="grid g-main" style={{ alignItems: 'start' }}>
          <Card title="Soumission globale par niveau de taux" flush>
            <table className="tbl">
              <thead><tr><th className="num">Taux</th><th className="num">Nb</th><th className="num">Nominal</th><th className="num">dont compte propre</th><th className="num">Cumul</th><th style={{ width: '32%' }}>Demande</th></tr></thead>
              <tbody>
                {levels.map(([rate, l], i) => (
                  <tr key={rate}>
                    <td className="num bold">{num(rate * 100, 2)} %</td>
                    <td className="num">{l.count}</td>
                    <td className="num">{num(l.nominal)}</td>
                    <td className="num">{l.house ? num(l.house) : '—'}</td>
                    <td className="num">{num(levels.slice(0, i + 1).reduce((s, [, x]) => s + x.nominal, 0))}</td>
                    <td>
                      <div style={{ height: 8, background: '#eef0f3', borderRadius: 4 }}>
                        <div style={{ width: `${(l.nominal / totalNominal) * 100}%`, height: 8, background: 'var(--navy-800)', borderRadius: 4 }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td className="num">Total</td><td className="num">{live.length}</td><td className="num">{num(totalNominal)}</td><td className="num">{num(levels.reduce((s, [, l]) => s + l.house, 0))}</td><td colSpan={2} /></tr></tfoot>
            </table>
          </Card>
          <Card title="Transmission">
            <div className="stack" style={{ gap: 12 }}>
              <dl className="kv" style={{ gridTemplateColumns: '150px 1fr' }}>
                <dt>Canal</dt><dd>SVT partenaire · Afriland First Bank (paramétrable)</dd>
                <dt>Format</dt><dd>Fichier de soumission BEAC</dd>
                <dt>Comptes</dt><dd>Clientèle et compte propre ventilés séparément</dd>
                <dt>Préparée par</dt><dd>{submission.by ? `${submission.by} · ${submission.at}` : '—'}</dd>
                <dt>Transmise par</dt><dd>{submission.sentBy ? `${submission.sentBy} · ${submission.sentAt}` : '—'}</dd>
              </dl>
              {!submission.by && <button className="btn primary block" onClick={submit}><FileText /> Générer la soumission</button>}
              {submission.by && !submission.sentBy && (
                <>
                  <Banner tone="info">Transmission soumise au middle office. Changez d’utilisateur pour <b>Paul Mbarga</b>.</Banner>
                  <button className="btn gold block" onClick={transmit}><Send /> Valider et transmettre (N2)</button>
                </>
              )}
              {submission.sentBy && <button className="btn primary block" onClick={() => go(2)}>Résultats de l’adjudication <ArrowRight /></button>}
            </div>
          </Card>
        </div>
      )}

      {phase === 2 && (
        <>
          {!submission.sentBy ? (
            <Banner tone="warn">La soumission doit être transmise avant l’import des résultats.</Banner>
          ) : (
            <>
              <Card flush>
                <div className="metrics" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
                  <div className="metric"><div className="lbl">Montant servi (marché)</div><div className="val">{num(RESULT.served / 1e9, 0)} Md</div></div>
                  <div className="metric"><div className="lbl">Demande totale (marché)</div><div className="val">{num(RESULT.totalBids / 1e9, 1)} Md</div></div>
                  <div className="metric"><div className="lbl">Taux marginal</div><div className="val">{num(RESULT.marginal * 100, 2)} %</div></div>
                  <div className="metric"><div className="lbl">Taux moyen pondéré</div><div className="val">{num(RESULT.weighted * 100, 2)} %</div></div>
                  <div className="metric"><div className="lbl">Service au taux marginal</div><div className="val">{num(RESULT.ratio * 100, 1)} %</div></div>
                </div>
              </Card>
              <Card
                title="Allocation automatique aux clients"
                flush
                actions={
                  <>
                    <span className="xs muted">Au taux marginal</span>
                    <Seg value={method} onChange={setMethod} options={[{ value: 'prorata', label: 'Prorata' }, { value: 'priorite', label: 'Priorité d’arrivée' }]} />
                    <button className="btn sm" onClick={() => notify('Résultats BEAC réimportés · aucun écart avec l’import précédent.', 'info')}><Upload /> Réimporter</button>
                    <button className="btn sm primary" onClick={() => go(3)}>Règlement <ArrowRight /></button>
                  </>
                }
              >
                <div className="table-wrap">
                  <table className="tbl">
                    <thead><tr><th>Réf.</th><th>Client</th><th className="num">Taux</th><th className="num">Demandé</th><th className="num">Servi</th><th className="num">Taux de service</th><th>Statut</th></tr></thead>
                    <tbody>
                      {alloc.map((a) => (
                        <tr key={a.bid.id}>
                          <td className="mono">{a.bid.id}</td>
                          <td><div className="cell-title">{clientOf(a.bid.accountId)}</div><div className="cell-sub mono">{a.bid.accountId}</div></td>
                          <td className="num">{num(a.bid.rate * 100, 2)} %</td>
                          <td className="num">{num(a.bid.nominal)}</td>
                          <td className="num bold">{num(a.served)}</td>
                          <td className="num">{a.bid.refused ? '—' : `${num((a.served / a.bid.nominal) * 100, 1)} %`}</td>
                          <td>
                            <Badge tone={a.status === 'Servie' ? 'green' : a.status === 'Servie partiellement' ? 'amber' : a.status === 'Refusée' ? 'red' : 'grey'} dot>{a.status}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot><tr><td colSpan={3}>Total BEKO</td><td className="num">{num(totalNominal)}</td><td className="num">{num(servedTotal)}</td><td className="num">{num((servedTotal / totalNominal) * 100, 1)} %</td><td /></tr></tfoot>
                  </table>
                </div>
                <div className="xs muted" style={{ padding: '10px 18px 14px' }}>
                  Soumissions sous le taux marginal servies en totalité, au-dessus non servies. Au taux marginal, le montant servi est réparti
                  {method === 'prorata' ? ' au prorata des montants demandés' : ' par ordre d’arrivée'} puis arrondi à {num(AUCTION.unit)} XAF ; le reliquat d’arrondi
                  est attribué au plus fort reste. Chaque souscription servie l’est à son propre taux (taux multiples).
                </div>
              </Card>
            </>
          )}
        </>
      )}

      {phase === 3 && (
        <>
          <div className="grid g-3">
            <div className="card kpi"><div className="kpi-label">Montant débité aux clients</div><div className="kpi-value">{num(debitTotal)}<small>XAF</small></div><div className="kpi-foot">Prix précompté + commission TTC · hors compte propre</div></div>
            <div className="card kpi"><div className="kpi-label">Fonds restitués</div><div className="kpi-value pos">{num(refundTotal)}<small>XAF</small></div><div className="kpi-foot">Fonds bloqués non utilisés · déblocage J</div></div>
            <div className="card kpi accent"><div className="kpi-label">Règlement-livraison</div><div className="kpi-value" style={{ fontSize: 19 }}>{fdate(AUCTION.valueDate)}</div><div className="kpi-foot">{settled ? 'Écritures générées · en attente de date de valeur' : 'À comptabiliser'}</div></div>
          </div>
          <Card
            title="Règlement et avis de souscription"
            flush
            actions={
              settled ? <Badge tone="green" dot>Comptabilisé</Badge> : (
                <button
                  className="btn sm primary"
                  onClick={() => {
                    setSettled(true);
                    notify(`Allocations comptabilisées · ${alloc.filter((a) => a.served).length} avis de souscription générés et publiés sur l’extranet.`);
                  }}
                >
                  Comptabiliser et générer les avis
                </button>
              )
            }
          >
            <div className="table-wrap">
              <table className="tbl dense">
                <thead><tr><th>Client</th><th className="num">Servi</th><th className="num">Prix</th><th className="num">Montant payé</th><th className="num">Commission TTC</th><th className="num">Débit total</th><th className="num">Restitution</th><th /></tr></thead>
                <tbody>
                  {alloc.filter((a) => !a.bid.refused).map((a) => (
                    <tr key={a.bid.id}>
                      <td><div className="cell-title">{clientOf(a.bid.accountId)}</div><div className="cell-sub mono">{a.bid.id} · {a.bid.accountId}</div></td>
                      <td className="num">{num(a.served)}</td>
                      <td className="num">{a.served ? `${num(100 - a.bid.rate * DAYS / 3.6, 4)} %` : '—'}</td>
                      <td className="num">{num(a.paid)}</td>
                      <td className="num">{num(a.fee.ttc)}</td>
                      <td className="num bold">{num(a.debit)}</td>
                      <td className="num pos">{a.refund > 0.5 ? num(a.refund) : '—'}</td>
                      <td className="num">{a.served > 0 && <button className="btn sm" onClick={() => setNotice(a)}><FileText /> Avis</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {adding && <AddBid bids={bids} onClose={() => setAdding(false)} onAdd={(b) => { setBids((x) => [...x, b]); setAdding(false); notify(`Souscription ${b.id} enregistrée · fonds bloqués.`); }} nextId={`S-${String(bids.length + 1).padStart(2, '0')}`} />}
      {notice && <Notice a={notice} client={clientOf(notice.bid.accountId)} onClose={() => setNotice(null)} />}
    </div>
  );
}

function AddBid({ bids, onClose, onAdd, nextId }: { bids: Bid[]; onClose: () => void; onAdd: (b: Bid) => void; nextId: string }) {
  const { accounts } = useStore();
  const [accountId, setAccountId] = useState('CT-0006-01');
  const [nominal, setNominal] = useState(5_000_000);
  const [rate, setRate] = useState(4.05);
  const acc = accounts.find((a) => a.id === accountId);
  const client = CLIENTS.find((c) => c.id === acc?.clientId);
  const bid: Bid = { id: nextId, accountId, nominal, rate: rate / 100, receivedAt: nowStamp(), channel: 'Intranet' };
  const need = blocked(bid);
  const alreadyBlocked = bids.filter((b) => b.accountId === accountId && !b.refused).reduce((s, b) => s + blocked(b), 0);
  const available = (acc?.cash ?? 0) - alreadyBlocked;
  const checks = [
    { label: 'Compte actif et KYC valide', ok: acc?.status === 'Actif' && (accountId === HOUSE_ACCOUNT_ID || (!!client && client.kyc !== 'Incomplet' && client.kyc !== 'Expiré')) },
    { label: `Nominal multiple de ${num(AUCTION.unit)} XAF`, ok: nominal > 0 && nominal % AUCTION.unit === 0 },
    { label: 'Taux proposé entre 2 % et 8 %', ok: rate >= 2 && rate <= 8 },
    {
      label: 'Provision espèces suffisante',
      ok: available >= need,
      detail: `Besoin ${xaf(need)} · disponible ${xaf(available)}${alreadyBlocked ? ` (dont ${xaf(alreadyBlocked)} déjà bloqués)` : ''}`,
    },
  ];
  const ok = checks.every((c) => c.ok);
  return (
    <Modal
      onClose={onClose}
      title="Saisir une souscription"
      foot={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" disabled={!ok} onClick={() => onAdd(bid)}>Enregistrer et bloquer les fonds</button></>}
    >
      <div className="stack" style={{ gap: 14 }}>
        <div className="field">
          <label>Compte</label>
          <select className="select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.id} · {a.id === HOUSE_ACCOUNT_ID ? 'Compte propre BEKO' : CLIENTS.find((c) => c.id === a.clientId)?.name}
              </option>
            ))}
          </select>
        </div>
        <div className="form-grid">
          <div className="field"><label>Nominal (XAF)</label><input className="input num" value={num(nominal)} onChange={(e) => setNominal(Number(e.target.value.replace(/\D/g, '')) || 0)} /></div>
          <div className="field"><label>Taux proposé (%)</label><input className="input num" value={String(rate).replace('.', ',')} onChange={(e) => setRate(Number(e.target.value.replace(',', '.')) || 0)} /></div>
        </div>
        <div className="xs muted">Prix équivalent {num(100 - (rate / 100) * DAYS / 3.6, 4)} % · fonds à bloquer {xaf(need)}</div>
        <Checks checks={checks} />
      </div>
    </Modal>
  );
}

function Notice({ a, client, onClose }: { a: Allocation; client: string; onClose: () => void }) {
  return (
    <Modal
      onClose={onClose}
      wide
      className="print-area"
      title="Avis de souscription"
      foot={<><button className="btn" onClick={onClose}>Fermer</button><button className="btn primary" onClick={() => window.print()}><Printer /> Imprimer / PDF</button></>}
    >
      <div className="sheet">
        <Letterhead title="Avis de souscription" sub={`${AUCTION.code} · adjudication du ${fdate(AUCTION.date)}`} />
        <div className="row-between" style={{ alignItems: 'flex-start' }}>
          <div><div className="bold">{client}</div><div className="xs muted">Compte {a.bid.accountId}</div></div>
          <div className="small" style={{ textAlign: 'right' }}>Édité le {fdate(TODAY)}<br />Référence {a.bid.id}</div>
        </div>
        <table>
          <tbody>
            <tr><td>Titre</td><td style={{ textAlign: 'right' }}>{AUCTION.label} · échéance {fdate(addDays(AUCTION.valueDate, DAYS))}</td></tr>
            <tr><td>Nominal demandé · taux proposé</td><td style={{ textAlign: 'right' }}>{num(a.bid.nominal)} XAF · {num(a.bid.rate * 100, 2)} %</td></tr>
            <tr><td><b>Nominal servi</b></td><td style={{ textAlign: 'right' }}><b>{num(a.served)} XAF</b></td></tr>
            <tr><td>Intérêt précompté ({DAYS} jours, base 360)</td><td style={{ textAlign: 'right' }}>{num(a.served - a.paid)} XAF</td></tr>
            <tr><td>Montant payé</td><td style={{ textAlign: 'right' }}>{num(a.paid)} XAF</td></tr>
            <tr><td>Commission de souscription HT ({num(COMMISSION * 100, 2)} %) · TVA {num(VAT * 100, 2)} %</td><td style={{ textAlign: 'right' }}>{num(a.fee.ht)} · {num(a.fee.vat)} XAF</td></tr>
            <tr><td><b>Montant débité · valeur {fdate(AUCTION.valueDate)}</b></td><td style={{ textAlign: 'right' }}><b>{num(a.debit)} XAF</b></td></tr>
            <tr><td>Fonds bloqués restitués</td><td style={{ textAlign: 'right' }}>{num(Math.max(0, a.refund))} XAF</td></tr>
          </tbody>
        </table>
        <div className="foot">Titres inscrits en compte à la date de règlement. Avis généré automatiquement, archivé et non modifiable.</div>
      </div>
    </Modal>
  );
}
