import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Building, Search, UserPlus, UserRound } from 'lucide-react';
import { CLIENTS, INSTRUMENTS } from '../data/mock';
import { useStore } from '../state/store';
import { num } from '../lib/format';
import { totals } from '../lib/portfolio';
import { Badge, Card, KycBadge, PageHead, Seg } from '../components/ui';

export default function Clients() {
  const { accounts, notify } = useStore();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [kind, setKind] = useState<'all' | 'PP' | 'PM'>('all');

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return CLIENTS.filter((c) => kind === 'all' || c.kind === kind)
      .map((c) => {
        const accs = accounts.filter((a) => a.clientId === c.id);
        return { c, accs, t: totals(accs) };
      })
      .filter(({ c, accs }) => {
        if (!needle) return true;
        const isinHit = INSTRUMENTS.filter((i) => i.isin.toLowerCase().includes(needle)).map((i) => i.id);
        return (
          c.name.toLowerCase().includes(needle) ||
          c.idDoc.toLowerCase().includes(needle) ||
          c.id.toLowerCase().includes(needle) ||
          accs.some((a) => a.id.toLowerCase().includes(needle) || a.positions.some((p) => isinHit.includes(p.instrumentId)))
        );
      });
  }, [q, kind, accounts]);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        title="Clients & comptes"
        sub="Référentiel clients, dossiers KYC et comptes-titres"
        actions={<button className="btn primary" onClick={() => notify('Ouverture de compte : le compte restera bloqué jusqu’à validation du KYC.', 'info')}><UserPlus /> Nouveau client</button>}
      />
      <Card
        flush
        title={
          <div className="row" style={{ gap: 12 }}>
            <div className="search" style={{ width: 360 }}>
              <Search size={16} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, n° de compte, pièce d’identité, ISIN…" autoFocus />
            </div>
            <Seg
              value={kind}
              onChange={setKind}
              options={[
                { value: 'all', label: 'Tous' },
                { value: 'PP', label: 'Personnes physiques' },
                { value: 'PM', label: 'Personnes morales' },
              ]}
            />
          </div>
        }
        actions={<span className="small muted">{rows.length} client(s)</span>}
      >
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Client</th><th>Segment</th><th>KYC</th><th>Risque LBC-FT</th><th>Comptes</th>
                <th className="num">Espèces (XAF)</th><th className="num">Valorisation (XAF)</th><th>Gestionnaire</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ c, accs, t }) => (
                <tr key={c.id} className="click" onClick={() => navigate(`/app/clients/${c.id}`)}>
                  <td>
                    <div className="row" style={{ gap: 10 }}>
                      <div className="avatar" style={{ background: c.kind === 'PM' ? 'var(--navy-700)' : '#e8edf5', color: c.kind === 'PM' ? '#fff' : 'var(--navy-800)' }}>
                        {c.kind === 'PM' ? <Building size={15} /> : <UserRound size={15} />}
                      </div>
                      <div>
                        <div className="cell-title">{c.name} {c.pep && <Badge tone="violet">PPE</Badge>}</div>
                        <div className="cell-sub">{c.id} · {c.city} · {c.idDoc}</div>
                      </div>
                    </div>
                  </td>
                  <td>{c.segment}</td>
                  <td><KycBadge kyc={c.kyc} /></td>
                  <td><Badge tone={c.risk === 'Élevé' ? 'red' : c.risk === 'Moyen' ? 'amber' : 'green'}>{c.risk}</Badge></td>
                  <td className="mono">{accs.map((a) => a.id).join(', ')}</td>
                  <td className={`num ${t.cash < 0 ? 'neg bold' : ''}`}>{num(t.cash)}</td>
                  <td className="num bold">{num(t.total)}</td>
                  <td className="muted">{c.advisor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
