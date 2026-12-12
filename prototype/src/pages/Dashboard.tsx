import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle, ArrowDownRight, BadgeCheck, Building2, CalendarClock, ClipboardCheck, FileDown, FileSpreadsheet,
  FileText, Landmark, Receipt, RefreshCw, Scale, ShieldAlert, Sparkles, Wallet,
} from 'lucide-react';
import { BREAKS, CLIENTS, HOUSE_ACCOUNT_ID, type Segment } from '../data/mock';
import { useStore } from '../state/store';
import { compact, daysBetween, fdate, num, TODAY, xaf, splitPercent } from '../lib/format';
import { ASSET_CLASSES, CLASS_COLORS, totals, upcomingEvents } from '../lib/portfolio';
import { Badge, Card, Donut, PageHead, Seg } from '../components/ui';

export default function Dashboard() {
  const { accounts, operations, notify } = useStore();
  const navigate = useNavigate();
  const [segment, setSegment] = useState<'Tous' | Segment>('Tous');
  const [spinning, setSpinning] = useState(false);

  const clientAccounts = useMemo(
    () =>
      accounts.filter((a) => {
        if (a.id === HOUSE_ACCOUNT_ID) return false;
        if (segment === 'Tous') return true;
        return CLIENTS.find((c) => c.id === a.clientId)?.segment === segment;
      }),
    [accounts, segment],
  );
  const house = accounts.find((a) => a.id === HOUSE_ACCOUNT_ID)!;
  const t = totals(clientAccounts);
  const houseT = totals([house]);
  const values = ASSET_CLASSES.map((c) => t.byClass[c]);
  const percents = splitPercent(values, 2);
  const events = upcomingEvents(clientAccounts, 120).slice(0, 7);

  const debit = clientAccounts.filter((a) => a.cash < 0);
  const pending = operations.filter((o) => ['SAISIE', 'VALIDEE_N1', 'DEMANDE_CLIENT'].includes(o.status));
  const kyc = CLIENTS.filter((c) => c.kyc !== 'Validé');
  const pep = CLIENTS.filter((c) => c.pep);

  const refresh = () => {
    setSpinning(true);
    setTimeout(() => {
      setSpinning(false);
      notify('Valorisations recalculées sur les cours du 05/10/2026.', 'info');
    }, 700);
  };

  const quick = [
    { label: 'Résumé de séance', icon: Sparkles, to: '/app/validation' },
    { label: 'Transactions', icon: ClipboardCheck, to: '/app/validation' },
    { label: 'Souscriptions', icon: Wallet, to: '/app/operations/nouvelle' },
    { label: 'Événements sur valeurs', icon: CalendarClock, to: '/app/instruments' },
    { label: 'Instruments financiers', icon: Building2, to: '/app/instruments' },
    { label: 'Facturation', icon: Receipt, to: '/app/comptabilite' },
    { label: 'Reporting', icon: Landmark, to: '/app/reporting' },
  ];

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        title="Tableau de bord"
        sub={`Situation consolidée des avoirs clients · arrêté du ${fdate(TODAY)} · devise XAF (Franc CFA)`}
        actions={
          <>
            <Seg
              value={segment}
              onChange={setSegment}
              options={[
                { value: 'Tous', label: 'Tous les clients' },
                { value: 'Retail', label: 'Retail' },
                { value: 'Institutionnel', label: 'Institutionnels' },
              ]}
            />
            <button className="btn" onClick={() => notify('Tableau de bord exporté en PDF (démo).')}><FileDown /> PDF</button>
            <button className="btn" onClick={() => notify('Tableau de bord exporté en Excel (démo).')}><FileSpreadsheet /> Excel</button>
            <button className="btn primary" onClick={refresh}>
              <RefreshCw style={{ animation: spinning ? 'spin 0.7s linear infinite' : undefined }} /> Actualiser
            </button>
          </>
        }
      />

      <div className="grid g-4">
        <div className="card kpi accent">
          <div className="kpi-label">Valorisation globale</div>
          <div className="kpi-value">{num(t.total)}<small>XAF</small></div>
          <div className="kpi-foot">Espèces + titres · {clientAccounts.length} comptes</div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">Valorisation titres</div>
          <div className="kpi-value">{num(t.securities)}<small>XAF</small></div>
          <div className="kpi-foot">+ {xaf(t.accrued)} de coupons courus</div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">Espèces clients</div>
          <div className="kpi-value">{num(t.cash)}<small>XAF</small></div>
          <div className="kpi-foot">{debit.length ? <span className="neg">{debit.length} solde(s) débiteur(s)</span> : 'Aucun solde débiteur'}</div>
        </div>
        <div className="card kpi">
          <div className="kpi-label">En attente de validation</div>
          <div className="kpi-value">{pending.length}<small>opérations</small></div>
          <div className="kpi-foot">
            {pending.filter((o) => o.status === 'SAISIE').length} en N1 · {pending.filter((o) => o.status === 'VALIDEE_N1').length} en N2 ·{' '}
            {pending.filter((o) => o.status === 'DEMANDE_CLIENT').length} demande(s) extranet
          </div>
        </div>
      </div>

      <div className="grid g-main">
        <Card title="Répartition par classe d’actifs" actions={<span className="xs muted">Précision identique graphique / tableau · total 100,00 %</span>}>
          <div className="row" style={{ gap: 32, alignItems: 'center' }}>
            <Donut
              size={210}
              thickness={30}
              slices={ASSET_CLASSES.map((c) => ({ label: c, value: t.byClass[c], color: CLASS_COLORS[c] }))}
              center={
                <div>
                  <div className="xs muted">Total</div>
                  <div className="bold" style={{ fontSize: 19 }}>{compact(t.total)}</div>
                  <div className="xs muted">XAF</div>
                </div>
              }
            />
            <div className="grow">
              <div className="legend-row xs muted" style={{ borderBottom: '1px solid var(--border)' }}>
                <span /><span>CLASSE</span><span className="num">VALEUR (XAF)</span><span className="num" style={{ width: 70 }}>POIDS</span>
              </div>
              {ASSET_CLASSES.map((c, i) => (
                <div className="legend-row" key={c}>
                  <span className="swatch" style={{ background: CLASS_COLORS[c] }} />
                  <span>{c}</span>
                  <span className={`num ${t.byClass[c] < 0 ? 'neg' : ''}`}>{num(t.byClass[c])}</span>
                  <span className="num bold" style={{ width: 70 }}>{num(percents[i], 2)} %</span>
                </div>
              ))}
              <div className="legend-row bold">
                <span /><span>Total</span><span className="num">{num(t.total)}</span>
                <span className="num" style={{ width: 70 }}>{num(percents.reduce((a, b) => a + b, 0), 2)} %</span>
              </div>
            </div>
          </div>
        </Card>

        <Card title="Alertes" actions={<Badge tone="red">{debit.length + kyc.length + BREAKS.length + pep.length}</Badge>} flush>
          {debit.map((a) => {
            const c = CLIENTS.find((x) => x.id === a.clientId)!;
            return (
              <Link to={`/app/clients/${c.id}`} className="alert-item" key={a.id}>
                <div className="alert-icon b-red"><ArrowDownRight /></div>
                <div className="grow">
                  <div className="bold small">Solde espèces débiteur · {xaf(a.cash)}</div>
                  <div className="xs muted">{c.name} · {a.id} · nouvelles sorties bloquées sauf dérogation</div>
                </div>
              </Link>
            );
          })}
          {kyc.map((c) => (
            <Link to={`/app/clients/${c.id}`} className="alert-item" key={c.id}>
              <div className="alert-icon b-amber"><AlertTriangle /></div>
              <div className="grow">
                <div className="bold small">KYC {c.kyc.toLowerCase()}</div>
                <div className="xs muted">
                  {c.name} · {c.kyc === 'Expire bientôt' ? `pièce expire le ${fdate(c.idExpiry)} (J-${daysBetween(TODAY, c.idExpiry)})` : c.extra['Pièce manquante'] ?? 'dossier à compléter'}
                </div>
              </div>
            </Link>
          ))}
          {BREAKS.map((b) => (
            <Link to="/app/rapprochements" className="alert-item" key={b.id}>
              <div className="alert-icon b-blue"><Scale /></div>
              <div className="grow">
                <div className="bold small">Suspens {b.kind.toLowerCase()} · {b.diff}</div>
                <div className="xs muted">{b.counterpart} · {b.label} · {daysBetween(b.since, TODAY)} j</div>
              </div>
            </Link>
          ))}
          {pep.map((c) => (
            <Link to="/app/conformite" className="alert-item" key={c.id}>
              <div className="alert-icon b-violet"><ShieldAlert /></div>
              <div className="grow">
                <div className="bold small">Client PPE · revue renforcée</div>
                <div className="xs muted">{c.name} · risque {c.risk.toLowerCase()}</div>
              </div>
            </Link>
          ))}
        </Card>
      </div>

      <div className="grid g-main">
        <Card
          title="Calendrier des coupons et remboursements"
          actions={<span className="xs muted">120 prochains jours · montants bruts</span>}
          flush
        >
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr><th>Date</th><th>Titre</th><th>Événement</th><th className="num">Comptes</th><th className="num">Montant (XAF)</th></tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={`${e.instrument.id}-${e.date}-${e.kind}`} className="click" onClick={() => navigate('/app/instruments')}>
                    <td className="tnum">
                      <div className="cell-title">{fdate(e.date)}</div>
                      <div className="cell-sub">J-{daysBetween(TODAY, e.date)}</div>
                    </td>
                    <td><div className="cell-title">{e.instrument.short}</div><div className="cell-sub mono">{e.instrument.isin}</div></td>
                    <td><Badge tone={e.kind === 'Coupon' ? 'gold' : 'navy'}>{e.kind}</Badge></td>
                    <td className="num">{e.holders}</td>
                    <td className="num bold">{num(e.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="stack">
          <Card title="Accès rapides">
            <div className="quick" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
              {quick.slice(0, 6).map((q) => (
                <div className="quick-item" key={q.label} onClick={() => navigate(q.to)}>
                  <q.icon /> {q.label}
                </div>
              ))}
            </div>
          </Card>
          <Card title={<div className="row"><h3>Compte propre BEKO</h3><Badge tone="grey">Hors consolidation clients</Badge></div>}>
            <div className="row-between">
              <div>
                <div className="kpi-value" style={{ fontSize: 19, marginTop: 0 }}>{xaf(houseT.total)}</div>
                <div className="xs muted">Espèces {xaf(house.cash)} · Titres {xaf(houseT.securities)}</div>
              </div>
              <BadgeCheck className="pos" />
            </div>
            <div className="xs muted" style={{ marginTop: 10 }}>
              Ségrégation stricte des avoirs (REG-12) : les avoirs propres ne sont jamais additionnés aux avoirs clients.
            </div>
          </Card>
          <div className="row xs muted" style={{ gap: 6 }}><FileText size={13} /> Dernier relevé de masse généré le 01/10/2026 · 214 relevés</div>
        </div>
      </div>
      <style>{'@keyframes spin { to { transform: rotate(360deg); } }'}</style>
    </div>
  );
}
