import { useState } from 'react';
import { Plus } from 'lucide-react';
import { INSTRUMENTS, type Instrument, type InstrumentType } from '../data/mock';
import { useStore } from '../state/store';
import { fdate, num, pct } from '../lib/format';
import { couponDates } from '../lib/calc';
import { isDebt } from '../lib/portfolio';
import { Badge, Card, Drawer, PageHead, Seg } from '../components/ui';

const TYPE_LABEL: Record<InstrumentType, string> = { OTA: 'OTA', BTA: 'BTA', OBL: 'Obligation privée', ACT: 'Action', OPCVM: 'OPCVM' };

export default function Instruments() {
  const { accounts, notify } = useStore();
  const [filter, setFilter] = useState<'all' | InstrumentType>('all');
  const [open, setOpen] = useState<Instrument | null>(null);
  const rows = INSTRUMENTS.filter((i) => filter === 'all' || i.type === filter);
  const outstanding = (id: string) => accounts.reduce((s, a) => s + (a.positions.find((p) => p.instrumentId === id)?.qty ?? 0), 0);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        title="Instruments financiers"
        sub="Référentiel des titres · caractéristiques, échéanciers et historique des prix"
        actions={<button className="btn primary" onClick={() => notify('Création d’un titre : soumise à validation administrateur (démo).', 'info')}><Plus /> Nouveau titre</button>}
      />
      <Card
        flush
        title={
          <Seg
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'Tous' }, { value: 'OTA', label: 'OTA' }, { value: 'BTA', label: 'BTA' },
              { value: 'OBL', label: 'Obligations' }, { value: 'ACT', label: 'Actions' }, { value: 'OPCVM', label: 'OPCVM' },
            ]}
          />
        }
      >
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Instrument</th><th>Type</th><th>Émetteur</th><th>Marché</th><th className="num">Taux</th>
                <th>Échéance</th><th className="num">Cours</th><th className="num">Encours conservé</th><th>Statut</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id} className="click" onClick={() => setOpen(i)}>
                  <td><div className="cell-title">{i.label}</div><div className="cell-sub mono">{i.isin}</div></td>
                  <td><Badge tone={i.type === 'BTA' ? 'gold' : i.type === 'OTA' ? 'navy' : 'grey'}>{TYPE_LABEL[i.type]}</Badge></td>
                  <td>{i.issuer}</td>
                  <td>{i.market}</td>
                  <td className="num">{i.rate ? pct(i.rate) : '—'}</td>
                  <td className="tnum">{fdate(i.maturity)}</td>
                  <td className="num">{isDebt(i) ? `${num(i.price, 2)} %` : num(i.price)}</td>
                  <td className="num">{num(outstanding(i.id))}</td>
                  <td><Badge tone={i.status === 'Actif' ? 'green' : 'grey'} dot>{i.status}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {open && (
        <Drawer onClose={() => setOpen(null)} head={<div><div className="mono muted">{open.isin}</div><h3 style={{ fontSize: 18, marginTop: 4 }}>{open.label}</h3></div>}>
          <dl className="kv">
            <dt>Type</dt><dd>{TYPE_LABEL[open.type]}</dd>
            <dt>Émetteur</dt><dd>{open.issuer} · {open.country}</dd>
            <dt>Marché</dt><dd>{open.market}</dd>
            {open.rate && <><dt>Taux facial</dt><dd>{pct(open.rate)}</dd></>}
            {open.frequency && <><dt>Périodicité</dt><dd>{{ 1: 'Annuelle', 2: 'Semestrielle', 4: 'Trimestrielle' }[open.frequency]}</dd></>}
            {open.basis && <><dt>Base de calcul</dt><dd>{open.basis}</dd></>}
            {open.amortization && <><dt>Amortissement</dt><dd>{open.amortization}</dd></>}
            {open.issueDate && <><dt>Émission / jouissance</dt><dd>{fdate(open.issueDate)}</dd></>}
            {open.maturity && <><dt>Échéance</dt><dd>{fdate(open.maturity)}</dd></>}
            {open.weeks && <><dt>Durée</dt><dd>{open.weeks} semaines</dd></>}
            <dt>Dernier prix</dt><dd>{isDebt(open) ? `${num(open.price, 2)} %` : `${num(open.price)} XAF`}</dd>
            <dt>Source du prix</dt><dd>{open.priceSource}</dd>
            <dt>Statut</dt><dd>{open.status}</dd>
          </dl>
          {open.frequency && open.maturity && (
            <div>
              <div className="bold small" style={{ marginBottom: 8 }}>Échéancier généré (pour 1 000 000 XAF de nominal)</div>
              <table className="tbl">
                <thead><tr><th>Date</th><th>Événement</th><th className="num">Montant brut</th></tr></thead>
                <tbody>
                  {couponDates(open, '2026-01-01').map((d, k, arr) => (
                    <tr key={d}>
                      <td className="tnum">{fdate(d)}</td>
                      <td>{k === arr.length - 1 ? 'Coupon + remboursement' : 'Coupon'}</td>
                      <td className="num">{num((1_000_000 * open.rate!) / open.frequency! + (k === arr.length - 1 ? 1_000_000 : 0))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="xs muted">Toute modification du référentiel est historisée (valeur avant / après) et soumise à double validation.</div>
        </Drawer>
      )}
    </div>
  );
}
