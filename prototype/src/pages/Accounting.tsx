import { useMemo, useState } from 'react';
import { CheckCircle2, Download, FileText, Printer, Receipt, Undo2 } from 'lucide-react';
import { CLIENTS, HOUSE_ACCOUNT_ID, type Account } from '../data/mock';
import { useStore } from '../state/store';
import { usePersist } from '../lib/persist';
import { fdate, nowStamp, num, TODAY, xaf } from '../lib/format';
import { totals } from '../lib/portfolio';
import { CHART, download, entriesFor, ROLE_LABEL, SCHEMES, toCsv, type Ledger } from '../lib/accounting';
import { Badge, Banner, Card, Modal, PageHead, Seg } from '../components/ui';
import { Letterhead } from '../components/StatementSheet';

const PERIOD = { label: 'T3 2026', from: '2026-07-01', to: '2026-09-30', days: 92 };
const RATES = { Retail: 0.001, Institutionnel: 0.00075 };
const MIN_FEE = 30_000;
const VAT = 0.1925;
const FIRST_INVOICE = 412;
const FIRST_CREDIT = 13;

interface Invoice {
  accountId: string;
  client: string;
  segment: 'Retail' | 'Institutionnel';
  base: number;
  rate: number;
  computed: number;
  ht: number;
  vat: number;
  ttc: number;
  minApplied: boolean;
}
interface Credit { id: string; invoice: string; ht: number; vat: number; reason: string; at: string; by: string }
interface Billing { issued: boolean; issuedBy?: string; snapshot?: Invoice[]; numbers: Record<string, string>; debited: Record<string, string>; credits: Credit[] }

function buildInvoices(accounts: Account[]): Invoice[] {
  return accounts
    .filter((a) => a.id !== HOUSE_ACCOUNT_ID)
    .map((a) => ({ a, c: CLIENTS.find((c) => c.id === a.clientId)!, t: totals([a]) }))
    .filter(({ t }) => t.securities > 0)
    .map(({ a, c, t }) => {
      const rate = RATES[c.segment];
      const computed = (t.securities * rate * PERIOD.days) / 365;
      const ht = Math.round(Math.max(computed, MIN_FEE));
      const vat = Math.round(ht * VAT);
      return { accountId: a.id, client: c.name, segment: c.segment, base: t.securities, rate, computed, ht, vat, ttc: ht + vat, minApplied: computed < MIN_FEE };
    });
}

type Tab = 'factures' | 'journal' | 'balance' | 'schemas' | 'exports';

export default function Accounting() {
  const { accounts, operations, user, notify, book } = useStore();
  const [tab, setTab] = usePersist<Tab>('cpt.tab', 'factures');
  const [ledger, setLedger] = usePersist<'Tous' | Ledger>('cpt.ledger', 'Tous');
  const [billing, setBilling] = usePersist<Billing>('cpt.billing', { issued: false, numbers: {}, debited: {}, credits: [] });
  const [view, setView] = useState<Invoice | null>(null);
  const [crediting, setCrediting] = useState<Invoice | null>(null);

  const draft = useMemo(() => buildInvoices(accounts), [accounts]);
  const invoices = billing.snapshot ?? draft;
  const booked = operations.filter((o) => o.status === 'COMPTABILISEE');
  const entries = useMemo(() => booked.flatMap(entriesFor).sort((a, b) => b.date.localeCompare(a.date) || a.opId.localeCompare(b.opId)), [booked]);
  const shown = ledger === 'Tous' ? entries : entries.filter((e) => e.ledger === ledger);
  const balance = useMemo(() => {
    const m = new Map<string, { d: number; c: number }>();
    for (const e of entries) {
      const x = m.get(e.account) ?? { d: 0, c: 0 };
      x.d += e.debit;
      x.c += e.credit;
      m.set(e.account, x);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [entries]);
  const sum = (arr: { debit: number; credit: number }[]) => arr.reduce((s, e) => ({ d: s.d + e.debit, c: s.c + e.credit }), { d: 0, c: 0 });
  const ledgerTotals = (['Clientèle', 'Propre', 'Hors bilan'] as Ledger[]).map((l) => ({ l, ...sum(entries.filter((e) => e.ledger === l)) }));
  const allBalanced = ledgerTotals.every((t) => t.d === t.c);

  const totalHT = invoices.reduce((s, i) => s + i.ht, 0);
  const totalTTC = invoices.reduce((s, i) => s + i.ttc, 0);
  const creditHT = billing.credits.reduce((s, c) => s + c.ht, 0);

  const issue = () => {
    const numbers = Object.fromEntries(invoices.map((inv, k) => [inv.accountId, `FA-2026-${String(FIRST_INVOICE + k).padStart(4, '0')}`]));
    setBilling((b) => ({ ...b, issued: true, issuedBy: user.name, snapshot: invoices, numbers }));
    notify(`${invoices.length} factures émises (FA-2026-0${FIRST_INVOICE} à FA-2026-0${FIRST_INVOICE + invoices.length - 1}) · numérotation continue.`);
  };
  const debit = () => {
    const done: Record<string, string> = {};
    let skipped = 0;
    for (const inv of invoices) {
      if (billing.debited[inv.accountId]) continue;
      const acc = accounts.find((a) => a.id === inv.accountId)!;
      if (acc.cash < inv.ttc) {
        skipped += 1;
        continue;
      }
      done[inv.accountId] = book(
        {
          type: 'FRAIS', accountId: inv.accountId, amount: inv.ttc, commissionHT: inv.ht, tva: inv.vat, tradeDate: TODAY, valueDate: TODAY,
          comment: `Droits de garde ${PERIOD.label} · facture ${billing.numbers[inv.accountId]}`,
          history: [
            { at: nowStamp(), who: billing.issuedBy ?? user.name, action: `Facture ${billing.numbers[inv.accountId]} émise` },
            { at: nowStamp(), who: user.name, action: 'Prélèvement automatique sur le compte espèces · comptabilisation' },
          ],
        },
        user.id,
      );
    }
    setBilling((b) => ({ ...b, debited: { ...b.debited, ...done } }));
    notify(`${Object.keys(done).length} prélèvements comptabilisés${skipped ? ` · ${skipped} en attente (provision insuffisante)` : ''}.`, skipped ? 'warn' : 'ok');
  };

  const exportJournal = () => {
    download(`journal_${TODAY}.csv`, toCsv([['Date', 'Pièce', 'Comptabilité', 'Compte', 'Libellé compte', 'Compte client', 'Libellé', 'Débit', 'Crédit'], ...entries.map((e) => [fdate(e.date), e.opId, e.ledger, e.account, CHART[e.account].label, e.accountId, e.label, e.debit, e.credit])]));
    notify('Journal exporté (CSV, séparateur point-virgule).', 'info');
  };
  const exportBalance = () => {
    download(`balance_${TODAY}.csv`, toCsv([['Compte', 'Libellé', 'Comptabilité', 'Débit', 'Crédit', 'Solde'], ...balance.map(([acc, x]) => [acc, CHART[acc].label, CHART[acc].ledger, x.d, x.c, x.d - x.c])]));
    notify('Balance exportée (CSV).', 'info');
  };
  const exportInvoices = () => {
    download(`factures_${PERIOD.label.replace(' ', '_')}.csv`, toCsv([['Numéro', 'Compte', 'Client', 'Base', 'Taux', 'HT', 'TVA', 'TTC'], ...invoices.map((i) => [billing.numbers[i.accountId] ?? 'Brouillon', i.accountId, i.client, Math.round(i.base), i.rate, i.ht, i.vat, i.ttc])]));
    notify('Registre des factures exporté (CSV).', 'info');
  };
  const exportSage = () => {
    download(`export_compta_${TODAY}.txt`, entries.map((e) => [e.date.replace(/-/g, ''), 'OPT', e.account.padEnd(8, '0'), e.opId, e.label.slice(0, 35).padEnd(35, ' '), String(e.debit).padStart(14, '0'), String(e.credit).padStart(14, '0')].join('|')).join('\n'), 'text/plain;charset=utf-8');
    notify('Fichier d’import au format du logiciel comptable généré (gabarit paramétrable).', 'info');
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        crumb={<><span>Phase 2</span><span>›</span><span>FON-08</span></>}
        title="Comptabilité & facturation"
        sub="Écritures générées automatiquement selon des schémas SYSCOHADA paramétrables · comptabilité clientèle séparée de la comptabilité propre"
        actions={<button className="btn" onClick={exportJournal}><Download /> Exporter le journal</button>}
      />

      <div className="grid g-4">
        <div className="card kpi"><div className="kpi-label">Écritures du jour</div><div className="kpi-value">{entries.length}</div><div className="kpi-foot">{booked.length} opérations comptabilisées</div></div>
        <div className={`card kpi ${allBalanced ? '' : 'danger'}`}>
          <div className="kpi-label">Équilibre débit / crédit</div>
          <div className={`kpi-value ${allBalanced ? 'pos' : 'neg'}`} style={{ fontSize: 19 }}>{allBalanced ? 'Équilibré' : 'Déséquilibre'}</div>
          <div className="kpi-foot">Vérifié par comptabilité</div>
        </div>
        <div className="card kpi"><div className="kpi-label">Droits de garde {PERIOD.label} (HT)</div><div className="kpi-value">{num(totalHT - creditHT)}<small>XAF</small></div><div className="kpi-foot">{invoices.length} factures · {billing.credits.length} avoir(s)</div></div>
        <div className="card kpi accent"><div className="kpi-label">TVA collectée sur la période</div><div className="kpi-value">{num(invoices.reduce((s, i) => s + i.vat, 0) - billing.credits.reduce((s, c) => s + c.vat, 0))}<small>XAF</small></div><div className="kpi-foot">Taux {num(VAT * 100, 2)} % · Cameroun</div></div>
      </div>

      <Card flush>
        <div className="tabs">
          {([['factures', 'Facturation', invoices.length], ['journal', 'Journal', entries.length], ['balance', 'Balance', balance.length], ['schemas', 'Schémas comptables', Object.keys(SCHEMES).length], ['exports', 'Exports', null]] as [Tab, string, number | null][]).map(([k, l, c]) => (
            <button key={k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}{c !== null && <span className="count">{c}</span>}</button>
          ))}
        </div>

        {tab === 'factures' && (
          <>
            <div className="card-body row-between" style={{ flexWrap: 'wrap', borderBottom: '1px solid var(--border)' }}>
              <div className="small">
                <b>Droits de garde {PERIOD.label}</b> · du {fdate(PERIOD.from)} au {fdate(PERIOD.to)} ({PERIOD.days} j) · base : encours titres à date ·
                taux retail {num(RATES.Retail * 100, 3)} %/an, institutionnel {num(RATES.Institutionnel * 100, 3)} %/an · minimum {xaf(MIN_FEE)} HT par trimestre
              </div>
              <div className="row">
                {!billing.issued && <button className="btn primary" onClick={issue}><Receipt /> Émettre les factures</button>}
                {billing.issued && Object.keys(billing.debited).length < invoices.length && <button className="btn gold" onClick={debit}>Prélever sur les comptes espèces</button>}
                {billing.issued && Object.keys(billing.debited).length === invoices.length && <Badge tone="green" dot>Toutes prélevées</Badge>}
              </div>
            </div>
            <div className="table-wrap">
              <table className="tbl dense">
                <thead><tr><th>Facture</th><th>Client · compte</th><th className="num">Encours de base</th><th className="num">Taux</th><th className="num">Calcul</th><th className="num">HT · TVA</th><th className="num">TTC</th><th>Statut</th><th /></tr></thead>
                <tbody>
                  {invoices.map((i) => {
                    const no = billing.numbers[i.accountId];
                    const debited = billing.debited[i.accountId];
                    const acc = accounts.find((a) => a.id === i.accountId)!;
                    const credited = billing.credits.filter((c) => c.invoice === no);
                    return (
                      <tr key={i.accountId}>
                        <td className="mono">{no ?? <span className="muted">Brouillon</span>}</td>
                        <td><div className="cell-title">{i.client}</div><div className="cell-sub mono">{i.accountId} · {i.segment}</div></td>
                        <td className="num">{num(i.base)}</td>
                        <td className="num">{num(i.rate * 100, 3)} %</td>
                        <td className="num">{num(i.computed)}{i.minApplied && <div className="cell-sub">minimum appliqué</div>}</td>
                        <td className="num">{num(i.ht)}<div className="cell-sub">TVA {num(i.vat)}</div></td>
                        <td className="num bold">{num(i.ttc)}</td>
                        <td>
                          {!no ? <Badge tone="grey">À émettre</Badge>
                            : debited ? <><Badge tone="green" dot>Prélevée</Badge><div className="cell-sub mono">{debited}</div></>
                              : acc.cash < i.ttc && billing.issued ? <Badge tone="red" dot>Provision insuffisante</Badge>
                                : <Badge tone="blue" dot>Émise</Badge>}
                          {credited.length > 0 && <div style={{ marginTop: 3 }}><Badge tone="amber">Avoir {credited.map((c) => c.id).join(', ')}</Badge></div>}
                        </td>
                        <td className="num">
                          <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                            <button className="btn sm ghost" onClick={() => setView(i)} title="Voir la facture"><FileText /></button>
                            {no && <button className="btn sm ghost" onClick={() => setCrediting(i)} title="Émettre un avoir"><Undo2 /></button>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot><tr><td colSpan={5}>Total</td><td className="num">{num(totalHT)}</td><td className="num">{num(invoices.reduce((s, i) => s + i.vat, 0))}</td><td className="num">{num(totalTTC)}</td><td colSpan={2} /></tr></tfoot>
              </table>
            </div>
            {billing.credits.length > 0 && (
              <div className="card-body">
                <div className="bold small" style={{ marginBottom: 8 }}>Avoirs</div>
                <table className="tbl dense">
                  <thead><tr><th>Avoir</th><th>Facture</th><th>Motif</th><th className="num">HT</th><th className="num">TVA</th><th>Émis par</th></tr></thead>
                  <tbody>{billing.credits.map((c) => <tr key={c.id}><td className="mono">{c.id}</td><td className="mono">{c.invoice}</td><td className="small">{c.reason}</td><td className="num">−{num(c.ht)}</td><td className="num">−{num(c.vat)}</td><td className="small">{c.by} · {c.at}</td></tr>)}</tbody>
                </table>
              </div>
            )}
          </>
        )}

        {tab === 'journal' && (
          <>
            <div className="card-body row-between" style={{ borderBottom: '1px solid var(--border)' }}>
              <Seg value={ledger} onChange={setLedger} options={[{ value: 'Tous', label: 'Toutes' }, { value: 'Clientèle', label: 'Clientèle' }, { value: 'Propre', label: 'Propre BEKO' }, { value: 'Hors bilan', label: 'Titres (hors bilan)' }]} />
              <span className="xs muted">Les écritures sont générées à la validation N2 et ne sont jamais modifiées : annulation par contre-passation.</span>
            </div>
            <div className="table-wrap">
              <table className="tbl dense">
                <thead><tr><th>Date valeur</th><th>Pièce</th><th>Comptabilité</th><th>Compte</th><th>Libellé</th><th>Compte client</th><th className="num">Débit</th><th className="num">Crédit</th></tr></thead>
                <tbody>
                  {shown.map((e, i) => (
                    <tr key={i} style={i > 0 && shown[i - 1].opId !== e.opId ? { borderTop: '2px solid var(--border)' } : undefined}>
                      <td className="tnum small">{fdate(e.date)}</td>
                      <td className="mono">{e.opId}</td>
                      <td><Badge tone={e.ledger === 'Clientèle' ? 'blue' : e.ledger === 'Propre' ? 'gold' : 'grey'}>{e.ledger}</Badge></td>
                      <td><span className="mono bold">{e.account}</span> <span className="small muted">{CHART[e.account].label}</span></td>
                      <td className="small">{e.label}</td>
                      <td className="mono">{e.accountId}</td>
                      <td className="num">{e.debit ? num(e.debit) : ''}</td>
                      <td className="num">{e.credit ? num(e.credit) : ''}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr><td colSpan={6}>Total</td><td className="num">{num(sum(shown).d)}</td><td className="num">{num(sum(shown).c)}</td></tr></tfoot>
              </table>
            </div>
          </>
        )}

        {tab === 'balance' && (
          <div className="card-body stack" style={{ gap: 14 }}>
            <div className="grid g-3">
              {ledgerTotals.map((t) => (
                <div key={t.l} className="impact-box">
                  <div className="lbl">Comptabilité {t.l.toLowerCase()}</div>
                  <div className="val">{num(t.d)}</div>
                  <div className="xs" style={{ marginTop: 4 }}>{t.d === t.c ? <span className="pos row" style={{ gap: 4 }}><CheckCircle2 size={13} /> Débit = crédit</span> : <span className="neg">Écart {num(t.d - t.c)}</span>}</div>
                </div>
              ))}
            </div>
            <table className="tbl dense">
              <thead><tr><th>Compte</th><th>Libellé</th><th>Comptabilité</th><th className="num">Débit</th><th className="num">Crédit</th><th className="num">Solde</th></tr></thead>
              <tbody>
                {balance.map(([acc, x]) => (
                  <tr key={acc}>
                    <td className="mono bold">{acc}</td>
                    <td>{CHART[acc].label}</td>
                    <td><Badge tone={CHART[acc].ledger === 'Clientèle' ? 'blue' : CHART[acc].ledger === 'Propre' ? 'gold' : 'grey'}>{CHART[acc].ledger}</Badge></td>
                    <td className="num">{num(x.d)}</td>
                    <td className="num">{num(x.c)}</td>
                    <td className={`num bold ${x.d - x.c < 0 ? 'neg' : ''}`}>{num(x.d - x.c)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={3}>Total</td><td className="num">{num(sum(entries).d)}</td><td className="num">{num(sum(entries).c)}</td><td className="num">{num(sum(entries).d - sum(entries).c)}</td></tr></tfoot>
            </table>
            <Banner tone="info">Les comptes 4718 / 4719 assurent la liaison : les commissions prélevées sur les fonds clients sont transférées à la comptabilité propre de BEKO, sans jamais mélanger les deux.</Banner>
          </div>
        )}

        {tab === 'schemas' && (
          <div className="card-body stack" style={{ gap: 14 }}>
            <Banner tone="info">Schémas paramétrables par l’administrateur métier, versionnés et soumis à validation (version 3 du 01/09/2026). Plan de comptes indicatif, à aligner sur le plan comptable BEKO.</Banner>
            <div className="grid g-2">
              {Object.entries(SCHEMES).map(([k, s]) => (
                <div key={k} className="impact-box">
                  <div className="row-between"><b className="small">{s.label}</b><span className="mono xs muted">{k}</span></div>
                  <table className="tbl dense" style={{ marginTop: 8 }}>
                    <tbody>
                      {s.lines.map((l, i) => (
                        <tr key={i}>
                          <td style={{ width: 30 }}><Badge tone={l.side === 'D' ? 'navy' : 'grey'}>{l.side}</Badge></td>
                          <td className="mono bold" style={{ width: 50 }}>{l.account}</td>
                          <td className="small">{CHART[l.account].label}</td>
                          <td className="xs muted">{ROLE_LABEL[l.role]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'exports' && (
          <div className="card-body grid g-2">
            {[
              { t: 'Journal des opérations', d: `${entries.length} écritures · CSV`, f: exportJournal },
              { t: 'Balance générale', d: `${balance.length} comptes · CSV`, f: exportBalance },
              { t: `Registre des factures ${PERIOD.label}`, d: `${invoices.length} factures · CSV`, f: exportInvoices },
              { t: 'Import logiciel comptable', d: 'Fichier à largeur fixe · gabarit paramétrable', f: exportSage },
            ].map((x) => (
              <div key={x.t} className="impact-box row-between">
                <div><div className="bold small">{x.t}</div><div className="xs muted">{x.d}</div></div>
                <button className="btn sm" onClick={x.f}><Download /> Télécharger</button>
              </div>
            ))}
          </div>
        )}
      </Card>

      {view && <InvoiceSheet inv={view} no={billing.numbers[view.accountId]} onClose={() => setView(null)} />}
      {crediting && (
        <CreditModal
          inv={crediting}
          onClose={() => setCrediting(null)}
          onSave={(ht, reason) => {
            const id = `AV-2026-${String(FIRST_CREDIT + billing.credits.length).padStart(4, '0')}`;
            const vat = Math.round(ht * VAT);
            setBilling((b) => ({ ...b, credits: [...b.credits, { id, invoice: b.numbers[crediting.accountId], ht, vat, reason, at: nowStamp(), by: user.name }] }));
            setCrediting(null);
            notify(`Avoir ${id} émis sur ${billing.numbers[crediting.accountId]} · ${xaf(ht + vat)} TTC.`);
          }}
        />
      )}
    </div>
  );
}

function InvoiceSheet({ inv, no, onClose }: { inv: Invoice; no?: string; onClose: () => void }) {
  return (
    <Modal onClose={onClose} wide className="print-area" title={no ? `Facture ${no}` : 'Aperçu de facture'} foot={<><button className="btn" onClick={onClose}>Fermer</button><button className="btn primary" onClick={() => window.print()}><Printer /> Imprimer / PDF</button></>}>
      <div className="sheet">
        <Letterhead title="Facture" sub={`${no ?? 'Brouillon'} · émise le ${fdate(TODAY)}`} />
        <div className="row-between" style={{ alignItems: 'flex-start' }}>
          <div><div className="bold">{inv.client}</div><div className="xs muted">Compte-titres {inv.accountId}</div></div>
          <div className="small" style={{ textAlign: 'right' }}>Période du {fdate(PERIOD.from)} au {fdate(PERIOD.to)}<br />N° contribuable BEKO : M032100012345B</div>
        </div>
        <table>
          <thead><tr><th>Désignation</th><th style={{ textAlign: 'right' }}>Base</th><th style={{ textAlign: 'right' }}>Taux</th><th style={{ textAlign: 'right' }}>Montant HT</th></tr></thead>
          <tbody>
            <tr>
              <td>Droits de garde {PERIOD.label} · {PERIOD.days} jours{inv.minApplied ? ' (minimum forfaitaire)' : ''}</td>
              <td style={{ textAlign: 'right' }}>{num(inv.base)}</td>
              <td style={{ textAlign: 'right' }}>{num(inv.rate * 100, 3)} %/an</td>
              <td style={{ textAlign: 'right' }}>{num(inv.ht)}</td>
            </tr>
          </tbody>
        </table>
        <table>
          <tbody>
            <tr><td>Total HT</td><td style={{ textAlign: 'right' }}>{num(inv.ht)} XAF</td></tr>
            <tr><td>TVA {num(VAT * 100, 2)} %</td><td style={{ textAlign: 'right' }}>{num(inv.vat)} XAF</td></tr>
            <tr><td><b>Total TTC · prélevé sur votre compte espèces</b></td><td style={{ textAlign: 'right' }}><b>{num(inv.ttc)} XAF</b></td></tr>
          </tbody>
        </table>
        <div className="foot">Droits de garde = max(encours × taux × durée / 365 ; minimum forfaitaire). Facture à numérotation continue, archivée et non modifiable ; toute correction donne lieu à un avoir.</div>
      </div>
    </Modal>
  );
}

function CreditModal({ inv, onClose, onSave }: { inv: Invoice; onClose: () => void; onSave: (ht: number, reason: string) => void }) {
  const [ht, setHt] = useState(inv.ht);
  const [reason, setReason] = useState('');
  const ok = ht > 0 && ht <= inv.ht && reason.trim().length >= 10;
  return (
    <Modal onClose={onClose} title="Émettre un avoir" foot={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" disabled={!ok} onClick={() => onSave(ht, reason.trim())}>Émettre l’avoir</button></>}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="small">{inv.client} · facture de {xaf(inv.ht)} HT</div>
        <div className="field"><label>Montant HT de l’avoir</label><input className="input num" value={num(ht)} onChange={(e) => setHt(Number(e.target.value.replace(/\D/g, '')) || 0)} /></div>
        <div className="field">
          <label>Motif (obligatoire)</label>
          <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. : tarif préférentiel convenu, non appliqué à la facturation" />
          <span className="hint">Au moins 10 caractères. L’avoir est tracé et la facture d’origine reste inchangée.</span>
        </div>
      </div>
    </Modal>
  );
}
