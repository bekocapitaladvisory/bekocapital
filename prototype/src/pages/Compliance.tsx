import { Link } from 'react-router-dom';
import { FileWarning, Radar, ShieldAlert, UserCheck } from 'lucide-react';
import { CLIENTS } from '../data/mock';
import { useStore } from '../state/store';
import { daysBetween, fdate, TODAY } from '../lib/format';
import { Badge, Card, KycBadge, PageHead } from '../components/ui';

const SCENARIOS = [
  { id: 'AL-0091', client: 'C006', rule: 'PPE · opération supérieure à 25 M XAF', detail: 'Demande de retrait de 25 000 000 XAF vers un RIB non enregistré', level: 'Élevé', status: 'En analyse' },
  { id: 'AL-0088', client: 'C002', rule: 'Fractionnement', detail: '3 versements de 4,9 M XAF en 5 jours', level: 'Moyen', status: 'Ouverte' },
  { id: 'AL-0084', client: 'C007', rule: 'Compte inactif réactivé', detail: 'Aucune opération pendant 9 mois puis souscription de 200 M XAF', level: 'Moyen', status: 'Ouverte' },
];

export default function Compliance() {
  const { notify } = useStore();
  const name = (id: string) => CLIENTS.find((c) => c.id === id)?.name;
  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead title="Conformité · LBC-FT" sub="Filtrage, classification du risque, alertes et déclarations de soupçon (ANIF)" />
      <div className="grid g-4">
        <div className="card kpi"><div className="kpi-label"><Radar size={14} /> Filtrage listes de sanctions</div><div className="kpi-value">0</div><div className="kpi-foot">correspondance · dernier passage 06/10/2026 06:00</div></div>
        <div className="card kpi"><div className="kpi-label"><ShieldAlert size={14} /> Alertes ouvertes</div><div className="kpi-value">{SCENARIOS.length}</div><div className="kpi-foot">1 en analyse par la RCCI</div></div>
        <div className="card kpi"><div className="kpi-label"><UserCheck size={14} /> Dossiers KYC à revoir</div><div className="kpi-value">{CLIENTS.filter((c) => c.kyc !== 'Validé').length}</div><div className="kpi-foot">expirations sous 30 jours incluses</div></div>
        <div className="card kpi"><div className="kpi-label"><FileWarning size={14} /> Déclarations de soupçon</div><div className="kpi-value">0</div><div className="kpi-foot">en 2026 · ANIF</div></div>
      </div>

      <Card title="Alertes de surveillance" flush>
        <table className="tbl">
          <thead><tr><th>Alerte</th><th>Client</th><th>Scénario</th><th>Détail</th><th>Niveau</th><th>Statut</th><th /></tr></thead>
          <tbody>
            {SCENARIOS.map((s) => (
              <tr key={s.id}>
                <td className="mono">{s.id}</td>
                <td><Link to={`/app/clients/${s.client}`} className="cell-title">{name(s.client)}</Link></td>
                <td>{s.rule}</td>
                <td className="muted small">{s.detail}</td>
                <td><Badge tone={s.level === 'Élevé' ? 'red' : 'amber'}>{s.level}</Badge></td>
                <td><Badge tone={s.status === 'En analyse' ? 'blue' : 'grey'} dot>{s.status}</Badge></td>
                <td className="num"><button className="btn sm" onClick={() => notify('Dossier d’analyse ouvert (démo).', 'info')}>Analyser</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card title="Revue des dossiers clients" flush>
        <table className="tbl">
          <thead><tr><th>Client</th><th>KYC</th><th>PPE</th><th>Risque</th><th>Pièce</th><th>Prochaine revue</th></tr></thead>
          <tbody>
            {CLIENTS.map((c) => (
              <tr key={c.id}>
                <td><Link to={`/app/clients/${c.id}`} className="cell-title">{c.name}</Link></td>
                <td><KycBadge kyc={c.kyc} /></td>
                <td>{c.pep ? <Badge tone="violet">Oui</Badge> : <span className="faint">Non</span>}</td>
                <td><Badge tone={c.risk === 'Élevé' ? 'red' : c.risk === 'Moyen' ? 'amber' : 'green'}>{c.risk}</Badge></td>
                <td className="small">{c.idDoc}{!c.idExpiry.startsWith('2099') && <div className="xs muted">exp. {fdate(c.idExpiry)} {daysBetween(TODAY, c.idExpiry) < 30 && <b className="neg">· J-{daysBetween(TODAY, c.idExpiry)}</b>}</div>}</td>
                <td className="tnum">{c.risk === 'Élevé' ? '18/04/2027 (annuelle)' : c.risk === 'Moyen' ? '01/2027 (biennale)' : '2028 (triennale)'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
