import { Upload } from 'lucide-react';
import { BREAKS } from '../data/mock';
import { useStore } from '../state/store';
import { daysBetween, fdate, TODAY } from '../lib/format';
import { Badge, Banner, Card, PageHead } from '../components/ui';

export default function Reconciliation() {
  const { notify } = useStore();
  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        title="Rapprochements"
        sub="Rapprochement quotidien des positions avec le dépositaire central et des soldes avec les banques"
        actions={<button className="btn" onClick={() => notify('Import du relevé dépositaire (fichier) prévu en phase 2.', 'info')}><Upload /> Importer un relevé</button>}
      />
      <div className="grid g-3">
        <div className="card kpi"><div className="kpi-label">Lignes titres rapprochées</div><div className="kpi-value">27 / 28</div><div className="kpi-foot">Dépositaire central · {fdate(TODAY)}</div></div>
        <div className="card kpi"><div className="kpi-label">Comptes banques rapprochés</div><div className="kpi-value">5 / 6</div><div className="kpi-foot">BICEC, Afriland, SGBC, SCB, Ecobank</div></div>
        <div className="card kpi danger"><div className="kpi-label">Suspens ouverts</div><div className="kpi-value neg">{BREAKS.length}</div><div className="kpi-foot">Le plus ancien : {daysBetween(BREAKS[0].since, TODAY)} jours</div></div>
      </div>
      <Card title="Suspens" flush>
        <table className="tbl">
          <thead><tr><th>Référence</th><th>Nature</th><th>Contrepartie</th><th>Objet</th><th className="num">Écart</th><th>Ouvert le</th><th className="num">Ancienneté</th><th /></tr></thead>
          <tbody>
            {BREAKS.map((b) => (
              <tr key={b.id}>
                <td className="mono">{b.id}</td>
                <td><Badge tone={b.kind === 'Titres' ? 'navy' : 'gold'}>{b.kind}</Badge></td>
                <td>{b.counterpart}</td>
                <td>{b.label}</td>
                <td className="num bold">{b.diff}</td>
                <td className="tnum">{fdate(b.since)}</td>
                <td className="num"><Badge tone={daysBetween(b.since, TODAY) > 2 ? 'red' : 'amber'}>{daysBetween(b.since, TODAY)} j</Badge></td>
                <td className="num"><button className="btn sm" onClick={() => notify('Justification enregistrée · soumise à double contrôle.', 'info')}>Justifier</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Banner tone="info">
        Aucun « forçage » d’écart sans motif : chaque justification est tracée et validée par un second utilisateur. Les positions ne sont jamais modifiées
        directement, uniquement par une opération soumise au circuit N1 / N2.
      </Banner>
    </div>
  );
}
