import type { Account, Client } from '../data/mock';
import { fdate, num, splitPercent, TODAY } from '../lib/format';
import { ASSET_CLASSES, instrumentById, isDebt, lineAccrued, lineValue, totals } from '../lib/portfolio';

export function Letterhead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="sheet-head">
      <div className="row" style={{ gap: 12 }}>
        <div className="brand-mark">B</div>
        <div>
          <div style={{ fontWeight: 700, letterSpacing: '0.05em', color: 'var(--navy-900)' }}>BEKO CAPITAL ADVISORY S.A.</div>
          <div className="xs muted">Société de Bourse agréée COSUMAF-SDB-03/2021</div>
          <div className="xs muted">620, Rue du Gouverneur Carras · Immeuble Grassfields · Bonanjo, Douala</div>
        </div>
      </div>
      <div style={{ textAlign: 'right' }}>
        <h2>{title}</h2>
        <div className="xs muted">{sub}</div>
      </div>
    </div>
  );
}

export default function StatementSheet({ client, account }: { client: Client; account: Account }) {
  const t = totals([account]);
  const percents = splitPercent(ASSET_CLASSES.map((c) => t.byClass[c]), 2);
  return (
    <div className="sheet">
      <Letterhead title="Relevé de portefeuille" sub={`Arrêté au ${fdate(TODAY)} · période du 01/09/2026 au ${fdate(TODAY)}`} />
      <div className="row-between" style={{ alignItems: 'flex-start' }}>
        <div>
          <div className="bold">{client.name}</div>
          <div className="xs muted">{client.city} · {client.email}</div>
        </div>
        <div style={{ textAlign: 'right' }} className="small">
          Compte-titres <b className="mono">{account.id}</b><br />
          Devise : XAF
        </div>
      </div>

      <table>
        <thead><tr><th>Situation globale</th><th style={{ textAlign: 'right' }}>Montant (XAF)</th><th style={{ textAlign: 'right' }}>Poids</th></tr></thead>
        <tbody>
          {ASSET_CLASSES.map((c, i) => (
            <tr key={c}><td>{c}</td><td style={{ textAlign: 'right' }}>{num(t.byClass[c])}</td><td style={{ textAlign: 'right' }}>{num(percents[i], 2)} %</td></tr>
          ))}
          <tr><td><b>Valorisation globale</b></td><td style={{ textAlign: 'right' }}><b>{num(t.total)}</b></td><td style={{ textAlign: 'right' }}><b>100,00 %</b></td></tr>
        </tbody>
      </table>

      <table>
        <thead>
          <tr><th>Titre</th><th style={{ textAlign: 'right' }}>Quantité</th><th style={{ textAlign: 'right' }}>CMP</th><th style={{ textAlign: 'right' }}>Cours</th><th style={{ textAlign: 'right' }}>Coupon couru</th><th style={{ textAlign: 'right' }}>Valorisation nette</th></tr>
        </thead>
        <tbody>
          {account.positions.map((p) => {
            const inst = instrumentById(p.instrumentId)!;
            const debt = isDebt(inst);
            return (
              <tr key={p.instrumentId}>
                <td>{inst.label}<div className="xs muted">{inst.isin}</div></td>
                <td style={{ textAlign: 'right' }}>{num(p.qty)}</td>
                <td style={{ textAlign: 'right' }}>{debt ? `${num(p.cmp, 2)} %` : num(p.cmp)}</td>
                <td style={{ textAlign: 'right' }}>{debt ? `${num(inst.price, 2)} %` : num(inst.price)}</td>
                <td style={{ textAlign: 'right' }}>{num(lineAccrued(p, inst))}</td>
                <td style={{ textAlign: 'right' }}>{num(lineValue(p, inst) + lineAccrued(p, inst))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="foot">
        Les avoirs clients sont conservés séparément des avoirs propres de BEKO Capital Advisory. Les valorisations sont établies sur les derniers cours
        disponibles ou, à défaut, sur le prix théorique issu de la courbe des taux. Document généré automatiquement · archivé et non modifiable.
      </div>
    </div>
  );
}
