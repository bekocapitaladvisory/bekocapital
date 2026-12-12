import { Fragment, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronRight, FileDown, FileText, Lock, Plus, Printer } from 'lucide-react';
import { CLIENTS, DOCUMENTS, OP_LABEL, PAST_MOVEMENTS } from '../data/mock';
import { useStore, userName } from '../state/store';
import { fdate, num, TODAY, xaf } from '../lib/format';
import { assetClass, instrumentById, isDebt, lineAccrued, lineCost, lineValue, totals } from '../lib/portfolio';
import { Badge, Banner, Card, KycBadge, Modal, PageHead, StatusBadge } from '../components/ui';
import StatementSheet from '../components/StatementSheet';

type Tab = 'positions' | 'titres' | 'especes' | 'releves' | 'documents' | 'historique';

export default function ClientDetail() {
  const { id } = useParams();
  const { accounts, operations, notify } = useStore();
  const navigate = useNavigate();
  const client = CLIENTS.find((c) => c.id === id);
  const accs = accounts.filter((a) => a.clientId === id);
  const [accId, setAccId] = useState(accs[0]?.id);
  const [tab, setTab] = useState<Tab>('positions');
  const [statement, setStatement] = useState(false);

  if (!client) return <div>Client introuvable.</div>;
  const acc = accs.find((a) => a.id === accId) ?? accs[0];
  const t = totals(acc ? [acc] : []);
  const accOps = operations.filter((o) => o.accountId === acc?.id);
  const titleOps = accOps.filter((o) => o.instrumentId);
  const cashOps = accOps.filter((o) => o.status === 'COMPTABILISEE');

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'positions', label: 'Positions', count: acc?.positions.length },
    { id: 'titres', label: 'Opérations titres', count: titleOps.length },
    { id: 'especes', label: 'Opérations espèces' },
    { id: 'releves', label: 'Relevés' },
    { id: 'documents', label: 'Documents', count: 4 },
    { id: 'historique', label: 'Historique' },
  ];

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        crumb={<><Link to="/app/clients">Clients & comptes</Link><ChevronRight size={12} />{client.id}</>}
        title={<span className="row" style={{ gap: 10 }}>{client.name} {client.pep && <Badge tone="violet">PPE</Badge>}</span>}
        sub={<span className="row" style={{ gap: 8 }}><KycBadge kyc={client.kyc} /> {client.kind === 'PP' ? 'Personne physique' : 'Personne morale'} · {client.segment} · client depuis le {fdate(client.since)}</span>}
        actions={
          <>
            <button className="btn" onClick={() => setStatement(true)}><Printer /> Relevé de portefeuille</button>
            <button
              className="btn primary"
              disabled={!acc || acc.status !== 'Actif'}
              onClick={() => navigate(`/app/operations/nouvelle?compte=${acc?.id}`)}
            >
              <Plus /> Nouvelle opération
            </button>
          </>
        }
      />

      {client.kyc === 'Incomplet' && (
        <Banner tone="danger">
          <b>Ouverture bloquée.</b> Le compte {acc?.id} reste « en attente KYC » tant que le dossier n’est pas complet et validé.
          Pièce manquante : {client.extra['Pièce manquante']}.
        </Banner>
      )}
      {client.kyc === 'Expire bientôt' && (
        <Banner tone="warn">La pièce d’identité expire le <b>{fdate(client.idExpiry)}</b>. Après cette date, les nouvelles sorties seront bloquées.</Banner>
      )}
      {acc && acc.cash < 0 && (
        <Banner tone="danger">
          Solde espèces débiteur de <b>{xaf(acc.cash)}</b>. Toute nouvelle sortie (achat, retrait) est bloquante sauf dérogation validée par la direction.
        </Banner>
      )}

      <div className="grid split-detail" style={{ gridTemplateColumns: '280px minmax(0, 1fr)', alignItems: 'start' }}>
        <div className="stack">
          <Card title="Identité & KYC">
            <dl className="kv" style={{ gridTemplateColumns: '120px 1fr' }}>
              <dt>Pièce</dt><dd>{client.idDoc}</dd>
              <dt>Expiration</dt><dd>{client.idExpiry.startsWith('2099') ? '—' : fdate(client.idExpiry)}</dd>
              <dt>Ville</dt><dd>{client.city}</dd>
              <dt>Téléphone</dt><dd>{client.phone}</dd>
              <dt>E-mail</dt><dd style={{ wordBreak: 'break-all' }}>{client.email}</dd>
              <dt>Résidence fiscale</dt><dd>{client.taxResidence}</dd>
              <dt>Risque LBC-FT</dt><dd><Badge tone={client.risk === 'Élevé' ? 'red' : client.risk === 'Moyen' ? 'amber' : 'green'}>{client.risk}</Badge></dd>
              {Object.entries(client.extra).map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>))}
              <dt>Chargé</dt><dd>{client.advisor}</dd>
            </dl>
          </Card>
          <Card title="Comptes-titres" flush>
            {accs.map((a) => {
              const at = totals([a]);
              return (
                <div
                  key={a.id}
                  className="alert-item"
                  style={{ cursor: 'pointer', background: a.id === acc?.id ? 'var(--navy-100)' : undefined }}
                  onClick={() => setAccId(a.id)}
                >
                  <div className="grow">
                    <div className="row-between">
                      <span className="mono bold">{a.id}</span>
                      <Badge tone={a.status === 'Actif' ? 'green' : 'amber'}>{a.status}</Badge>
                    </div>
                    <div className="xs muted">{a.label} · {a.type}</div>
                    <div className="small bold tnum" style={{ marginTop: 4 }}>{xaf(at.total)}</div>
                  </div>
                </div>
              );
            })}
          </Card>
        </div>

        {acc && (
          <div className="stack">
            <div className="grid g-4">
              <div className="card kpi accent"><div className="kpi-label">Valorisation globale</div><div className="kpi-value">{num(t.total)}<small>XAF</small></div></div>
              <div className="card kpi"><div className="kpi-label">Titres</div><div className="kpi-value">{num(t.securities)}<small>XAF</small></div></div>
              <div className={`card kpi ${acc.cash < 0 ? 'danger' : ''}`}><div className="kpi-label">Espèces</div><div className={`kpi-value ${acc.cash < 0 ? 'neg' : ''}`}>{num(acc.cash)}<small>XAF</small></div></div>
              <div className="card kpi"><div className="kpi-label">Coupons courus</div><div className="kpi-value">{num(t.accrued)}<small>XAF</small></div></div>
            </div>

            <section className="card">
              <div className="tabs">
                {tabs.map((x) => (
                  <button key={x.id} className={`tab ${tab === x.id ? 'on' : ''}`} onClick={() => setTab(x.id)}>
                    {x.label} {x.count !== undefined && <span className="count">{x.count}</span>}
                  </button>
                ))}
              </div>

              {tab === 'positions' && (
                <div className="table-wrap">
                  <table className="tbl dense">
                    <thead>
                      <tr>
                        <th>Instrument</th><th className="num">Qté / nominal</th><th className="num">Disponible</th>
                        <th className="num">Cours / CMP</th><th className="num">Valorisation</th><th className="num">Coupon couru</th><th className="num">+/− latente</th>
                      </tr>
                    </thead>
                    <tbody>
                      {acc.positions.length === 0 && (
                        <tr><td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 28 }}>Aucune position.</td></tr>
                      )}
                      {acc.positions.map((p) => {
                        const inst = instrumentById(p.instrumentId)!;
                        const debt = isDebt(inst);
                        const v = lineValue(p, inst);
                        const pl = v - lineCost(p, inst);
                        return (
                          <tr key={p.instrumentId}>
                            <td>
                              <div className="cell-title">{inst.short}</div>
                              <div className="cell-sub mono">{inst.isin}</div>
                            </td>
                            <td className="num">{num(p.qty)}</td>
                            <td className="num">
                              {num(p.qty - p.blocked)}
                              {p.blocked > 0 && (
                                <div className="cell-sub row" style={{ justifyContent: 'flex-end', gap: 4 }}><Lock size={11} />{num(p.blocked)} bloqués</div>
                              )}
                            </td>
                            <td className="num">
                              {debt ? `${num(inst.price, 2)} %` : num(inst.price)}
                              <div className="cell-sub">CMP {debt ? `${num(p.cmp, 2)} %` : num(p.cmp)}</div>
                            </td>
                            <td className="num bold">{num(v)}</td>
                            <td className="num">{num(lineAccrued(p, inst))}</td>
                            <td className={`num ${pl > 0 ? 'pos' : pl < 0 ? 'neg' : 'muted'}`}>{pl > 0 ? '+' : ''}{num(pl)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {acc.positions.length > 0 && (
                      <tfoot>
                        <tr>
                          <td colSpan={4}>Total titres</td>
                          <td className="num">{num(t.securities)}</td>
                          <td className="num">{num(t.accrued)}</td>
                          <td />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}

              {tab === 'titres' && (
                <div className="table-wrap">
                  <table className="tbl">
                    <thead><tr><th>Référence</th><th>Opération</th><th>Titre</th><th>Date valeur</th><th className="num">Montant (XAF)</th><th>Statut</th></tr></thead>
                    <tbody>
                      {titleOps.map((o) => (
                        <tr key={o.id} className="click" onClick={() => navigate(`/app/validation?op=${o.id}`)}>
                          <td className="mono">{o.id}</td>
                          <td>{OP_LABEL[o.type]}</td>
                          <td>{instrumentById(o.instrumentId)?.short}</td>
                          <td className="tnum">{fdate(o.valueDate)}</td>
                          <td className="num">{num(o.amount)}</td>
                          <td><StatusBadge status={o.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'especes' && (
                <div className="table-wrap">
                  <table className="tbl">
                    <thead><tr><th>Date</th><th>Libellé</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
                    <tbody>
                      {cashOps.map((o) => {
                        const out = o.type === 'SOUSCRIPTION' || o.type === 'RETRAIT';
                        return (
                          <tr key={o.id}>
                            <td className="tnum">{fdate(o.valueDate)}</td>
                            <td>{OP_LABEL[o.type]}{o.instrumentId ? ` · ${instrumentById(o.instrumentId)?.short}` : ''} <span className="mono faint">{o.id}</span></td>
                            <td className="num neg">{out ? num(o.amount) : ''}</td>
                            <td className="num pos">{!out ? num(o.amount) : ''}</td>
                          </tr>
                        );
                      })}
                      {PAST_MOVEMENTS.filter((m) => m.accountId === acc.id && m.cash !== 0).map((m) => (
                        <tr key={m.label}>
                          <td className="tnum">{fdate(m.date)}</td>
                          <td>{m.label}</td>
                          <td className="num neg">{m.cash < 0 ? num(-m.cash) : ''}</td>
                          <td className="num pos">{m.cash > 0 ? num(m.cash) : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'releves' && (
                <div className="card-body stack">
                  <div className="row">
                    <button className="btn primary" onClick={() => setStatement(true)}><Printer /> Générer le relevé au {fdate(TODAY)}</button>
                    <button className="btn" onClick={() => notify('Relevé exporté en Excel (démo).')}><FileDown /> Excel / CSV</button>
                  </div>
                  <table className="tbl">
                    <thead><tr><th>Période</th><th>Généré le</th><th>Envoi</th><th /></tr></thead>
                    <tbody>
                      {['Septembre 2026', 'Août 2026', 'T2 2026'].map((p, i) => (
                        <tr key={p}>
                          <td>{p}</td>
                          <td className="tnum">{['01/10/2026', '01/09/2026', '01/07/2026'][i]}</td>
                          <td><Badge tone="green">Envoyé · e-mail sécurisé</Badge></td>
                          <td className="num"><button className="btn sm" onClick={() => setStatement(true)}><FileText /> Ouvrir</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'documents' && (
                <div className="table-wrap">
                  <table className="tbl">
                    <thead><tr><th>Document</th><th>Rattaché à</th><th>Ajouté le</th><th>Statut</th></tr></thead>
                    <tbody>
                      <tr><td>{client.idDoc}</td><td>Client</td><td>{fdate(client.since)}</td><td><Badge tone={client.kyc === 'Incomplet' ? 'amber' : 'green'}>{client.kyc === 'Incomplet' ? 'Reçu · à valider' : 'Validé'}</Badge></td></tr>
                      <tr><td>Convention de compte-titres signée</td><td>{acc.id}</td><td>{fdate(acc.opened)}</td><td><Badge tone="green">Validé</Badge></td></tr>
                      <tr><td>Questionnaire d’adéquation investisseur</td><td>Client</td><td>{fdate(client.since)}</td><td><Badge tone="green">Validé</Badge></td></tr>
                      {DOCUMENTS.slice(0, 1).map((d) => (
                        <tr key={d.id}><td>{d.label}</td><td>{acc.id}</td><td>{fdate(d.date)}</td><td><Badge tone="grey">Archivé · non modifiable</Badge></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'historique' && (
                <div className="card-body">
                  <div className="timeline">
                    {accOps.flatMap((o) => o.history.map((h) => ({ ...h, op: o.id }))).slice(0, 12).map((h, i) => (
                      <div className="tl-item" key={i}>
                        <div className="small"><b>{h.who}</b> · {h.action} · <span className="mono">{h.op}</span></div>
                        <div className="xs muted">{h.at}</div>
                      </div>
                    ))}
                    <div className="tl-item">
                      <div className="small"><b>{client.advisor}</b> · Mise à jour fiche client · téléphone (avant : +237 6•• •• •• 11 → après : {client.phone})</div>
                      <div className="xs muted">12/08/2026 10:22 · validé par {userName('u3')}</div>
                    </div>
                    <div className="tl-item">
                      <div className="small"><b>Système</b> · Ouverture du compte {acc.id}</div>
                      <div className="xs muted">{fdate(acc.opened)} 09:00</div>
                    </div>
                  </div>
                </div>
              )}
            </section>
            <div className="xs muted">
              Plus/moins-values latentes calculées sur le CMP · coupons courus au {fdate(TODAY)} · banque de règlement : {acc.bank}
            </div>
          </div>
        )}
      </div>

      {statement && acc && (
        <Modal
          wide
          className="print-area"
          onClose={() => setStatement(false)}
          foot={<><button className="btn" onClick={() => setStatement(false)}>Fermer</button><button className="btn primary" onClick={() => window.print()}><Printer /> Imprimer / PDF</button></>}
        >
          <StatementSheet client={client} account={acc} />
        </Modal>
      )}
    </div>
  );
}
