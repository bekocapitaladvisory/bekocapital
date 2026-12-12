import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, FileCheck2, FileText, Fingerprint, Printer, RotateCcw, Send } from 'lucide-react';
import { CLIENTS, HOUSE_ACCOUNT_ID, type Account } from '../data/mock';
import { useStore } from '../state/store';
import { usePersist } from '../lib/persist';
import { daysBetween, fdate, nowStamp, num, TODAY } from '../lib/format';
import { assetClass, instrumentById, isDebt, lineValue } from '../lib/portfolio';
import { Badge, Banner, Card, Modal, PageHead } from '../components/ui';
import { Letterhead } from '../components/StatementSheet';

type Status = 'A_PRODUIRE' | 'GENERE' | 'VALIDE' | 'TRANSMIS';
type Kind = 'AVOIRS' | 'CAA' | 'IRCM' | 'GENERIC';
interface Report {
  id: string;
  regulator: 'COSUMAF' | 'BEAC' | 'CAA' | 'Dépositaire central' | 'DGI' | 'Clients';
  label: string;
  period: string;
  asOf: string;
  due: string;
  frequency: string;
  kind: Kind;
  status: Status;
  generatedBy?: string;
  generatedAt?: string;
  validatedBy?: string;
  sentAt?: string;
  ack?: string;
  hash?: string;
  snapshot?: Content;
}
interface Content { title: string; columns: string[]; rows: (string | number)[][]; totals?: (string | number)[]; notes: string[] }

const STATUS: Record<Status, { label: string; tone: 'grey' | 'amber' | 'blue' | 'green' }> = {
  A_PRODUIRE: { label: 'À produire', tone: 'grey' },
  GENERE: { label: 'Généré · à valider', tone: 'amber' },
  VALIDE: { label: 'Validé · à transmettre', tone: 'blue' },
  TRANSMIS: { label: 'Transmis · AR archivé', tone: 'green' },
};

const TAXES = [
  { code: 'IRCM-OBL', label: 'IRCM sur intérêts obligataires', rate: 0.165, from: '2024-01-01', country: 'Cameroun' },
  { code: 'TVA', label: 'TVA sur commissions', rate: 0.1925, from: '2009-01-01', country: 'Cameroun' },
  { code: 'IRCM-DIV', label: 'IRCM sur dividendes', rate: 0.165, from: '2024-01-01', country: 'Cameroun' },
  { code: 'TVA-GA', label: 'TVA sur commissions (extension)', rate: 0.18, from: '2025-01-01', country: 'Gabon' },
];

const T2_SNAPSHOT: Content = {
  title: 'État trimestriel des avoirs conservés · T2 2026',
  columns: ['Classe d’actifs', 'Segment', 'Comptes', 'Valorisation (XAF)'],
  rows: [
    ['Obligations', 'Institutionnel', 4, 15_812_400_000], ['Obligations', 'Retail', 3, 557_300_000], ['Bons du Trésor', 'Institutionnel', 3, 3_342_100_000],
    ['Bons du Trésor', 'Retail', 1, 9_950_000], ['Actions', 'Institutionnel', 1, 498_000_000], ['Actions', 'Retail', 2, 14_820_000], ['OPCVM', 'Institutionnel', 1, 216_400_000],
    ['OPCVM', 'Retail', 1, 4_380_000], ['Espèces', 'Tous', 7, 734_600_000],
  ],
  totals: ['Total avoirs clients', '', 7, 21_189_950_000],
  notes: ['Compte propre BEKO exclu (ségrégation REG-12) : 486 250 000 XAF.', 'Valorisation au dernier cours ou au prix théorique de la courbe du 30/06/2026.'],
};

const SEED: Report[] = [
  { id: 'RG-COS-T3', regulator: 'COSUMAF', label: 'État trimestriel des avoirs conservés', period: 'T3 2026', asOf: '2026-09-30', due: '2026-10-15', frequency: 'Trimestrielle', kind: 'AVOIRS', status: 'A_PRODUIRE' },
  { id: 'RG-CAA-09', regulator: 'CAA', label: 'Registre des détenteurs de titres publics camerounais', period: 'Septembre 2026', asOf: '2026-09-30', due: '2026-10-15', frequency: 'Mensuelle', kind: 'CAA', status: 'A_PRODUIRE' },
  { id: 'RG-DGI-IRCM', regulator: 'DGI', label: 'Retenues IRCM sur coupons (prévisionnel)', period: 'Octobre 2026', asOf: '2026-10-31', due: '2026-11-15', frequency: 'Mensuelle', kind: 'IRCM', status: 'A_PRODUIRE' },
  { id: 'RG-DC-09', regulator: 'Dépositaire central', label: 'Rapprochement mensuel des positions', period: 'Septembre 2026', asOf: '2026-09-30', due: '2026-10-07', frequency: 'Mensuelle', kind: 'GENERIC', status: 'GENERE', generatedBy: 'Marie Atangana', generatedAt: '05/10/2026 16:20' },
  { id: 'RG-COS-ACT-09', regulator: 'COSUMAF', label: 'État mensuel d’activité d’intermédiation', period: 'Septembre 2026', asOf: '2026-09-30', due: '2026-10-10', frequency: 'Mensuelle', kind: 'GENERIC', status: 'VALIDE', generatedBy: 'Jean Essomba', generatedAt: '03/10/2026 10:02', validatedBy: 'Esther Njoya' },
  { id: 'RG-BEAC-09', regulator: 'BEAC', label: 'Déclaration des souscriptions aux titres publics', period: 'Septembre 2026', asOf: '2026-09-30', due: '2026-10-10', frequency: 'Mensuelle', kind: 'GENERIC', status: 'TRANSMIS', generatedBy: 'Marie Atangana', generatedAt: '02/10/2026 09:15', validatedBy: 'Paul Mbarga', sentAt: '02/10/2026 11:40', ack: 'BEAC-AR-2026-10-0214' },
  { id: 'RG-COS-T2', regulator: 'COSUMAF', label: 'État trimestriel des avoirs conservés', period: 'T2 2026', asOf: '2026-06-30', due: '2026-07-15', frequency: 'Trimestrielle', kind: 'AVOIRS', status: 'TRANSMIS', generatedBy: 'Marie Atangana', generatedAt: '08/07/2026 14:31', validatedBy: 'Esther Njoya', sentAt: '09/07/2026 09:05', ack: 'COSUMAF-AR-2026-07-0388', snapshot: T2_SNAPSHOT },
  { id: 'RG-IFU-2025', regulator: 'Clients', label: 'Imprimés fiscaux uniques (IFU) · 7 clients', period: 'Année 2025', asOf: '2025-12-31', due: '2026-02-28', frequency: 'Annuelle', kind: 'GENERIC', status: 'TRANSMIS', generatedBy: 'Jean Essomba', generatedAt: '12/02/2026 10:00', validatedBy: 'Esther Njoya', sentAt: '15/02/2026 08:00', ack: 'Publication extranet · 7/7 consultés' },
];

const SCHEDULE = [
  { label: 'Déclaration BEAC des souscriptions', when: 'Le 2 de chaque mois · 08 h 00', channel: 'Portail BEAC (fichier)', on: true },
  { label: 'État mensuel COSUMAF', when: 'Le 5 de chaque mois · 08 h 00', channel: 'E-mail sécurisé + accusé', on: true },
  { label: 'Registre CAA', when: 'Le 10 de chaque mois · 07 h 30', channel: 'Format CAA (fichier)', on: true },
  { label: 'Relevés clients trimestriels', when: '1er jour ouvré du trimestre', channel: 'Extranet + e-mail (P3)', on: false },
];

const clientName = (a: Account) => (a.id === HOUSE_ACCOUNT_ID ? 'BEKO Capital Advisory (compte propre)' : CLIENTS.find((c) => c.id === a.clientId)?.name ?? a.id);

function buildContent(r: Report, accounts: Account[]): Content {
  const clientsOnly = accounts.filter((a) => a.id !== HOUSE_ACCOUNT_ID);
  const house = accounts.find((a) => a.id === HOUSE_ACCOUNT_ID)!;
  if (r.kind === 'AVOIRS') {
    const m = new Map<string, { accounts: Set<string>; value: number }>();
    const add = (cls: string, seg: string, accId: string, v: number) => {
      const k = `${cls}|${seg}`;
      const x = m.get(k) ?? { accounts: new Set(), value: 0 };
      x.accounts.add(accId);
      x.value += v;
      m.set(k, x);
    };
    for (const a of clientsOnly) {
      const seg = CLIENTS.find((c) => c.id === a.clientId)!.segment;
      for (const p of a.positions) {
        const inst = instrumentById(p.instrumentId)!;
        add(assetClass(inst), seg, a.id, lineValue(p, inst));
      }
      if (a.cash) add('Espèces', 'Tous', a.id, a.cash);
    }
    const order = ['Obligations', 'Bons du Trésor', 'Actions', 'OPCVM', 'Espèces'];
    const rows = [...m.entries()]
      .map(([k, v]) => [...k.split('|'), v.accounts.size, Math.round(v.value)] as (string | number)[])
      .sort((a, b) => order.indexOf(a[0] as string) - order.indexOf(b[0] as string) || String(a[1]).localeCompare(String(b[1])));
    const houseValue = house.cash + house.positions.reduce((s, p) => s + lineValue(p, instrumentById(p.instrumentId)!), 0);
    return {
      title: `État trimestriel des avoirs conservés · ${r.period}`,
      columns: ['Classe d’actifs', 'Segment', 'Comptes', 'Valorisation (XAF)'],
      rows,
      totals: ['Total avoirs clients', '', clientsOnly.filter((a) => a.positions.length || a.cash).length, Math.round(rows.reduce((s, x) => s + (x[3] as number), 0))],
      notes: [`Compte propre BEKO exclu (ségrégation REG-12) : ${num(houseValue)} XAF.`, `Valorisation au dernier cours ou au prix théorique de la courbe du ${fdate(r.asOf)}.`],
    };
  }
  if (r.kind === 'CAA') {
    const rows: (string | number)[][] = [];
    for (const inst of ['OTA-CM-2031', 'OTA-CM-2029', 'BTA-CM-26S', 'BTA-CM-52S'].map((id) => instrumentById(id)!)) {
      for (const a of accounts) {
        const p = a.positions.find((x) => x.instrumentId === inst.id);
        if (p) rows.push([inst.isin, inst.short, a.id, clientName(a), a.id === HOUSE_ACCOUNT_ID ? 'Propre' : 'Client', p.qty]);
      }
    }
    return {
      title: `Registre des détenteurs de titres publics camerounais · au ${fdate(r.asOf)}`,
      columns: ['ISIN', 'Titre', 'Compte', 'Détenteur', 'Nature', 'Nominal (XAF)'],
      rows,
      totals: ['Total', '', '', `${rows.length} lignes`, '', rows.reduce((s, x) => s + (x[5] as number), 0)],
      notes: ['Mode de tenue : nominatif administré. Format conforme au gabarit CAA (annexe G, à obtenir auprès de la CAA).'],
    };
  }
  if (r.kind === 'IRCM') {
    const rate = TAXES[0].rate;
    const rows: (string | number)[][] = [];
    for (const a of accounts) {
      for (const p of a.positions) {
        const inst = instrumentById(p.instrumentId)!;
        if (!inst.nextCoupon || !inst.rate || !inst.frequency || !isDebt(inst)) continue;
        if (inst.nextCoupon < '2026-10-01' || inst.nextCoupon > r.asOf) continue;
        const gross = (p.qty * inst.rate) / inst.frequency;
        rows.push([fdate(inst.nextCoupon), inst.short, clientName(a), Math.round(gross), Math.round(gross * rate), Math.round(gross * (1 - rate))]);
      }
    }
    return {
      title: `Retenues IRCM sur coupons · ${r.period}`,
      columns: ['Date de tombée', 'Titre', 'Bénéficiaire', 'Coupon brut', `IRCM ${num(rate * 100, 1)} %`, 'Coupon net'],
      rows,
      totals: ['Total', '', `${rows.length} bénéficiaires`, rows.reduce((s, x) => s + (x[3] as number), 0), rows.reduce((s, x) => s + (x[4] as number), 0), rows.reduce((s, x) => s + (x[5] as number), 0)],
      notes: [`Taux IRCM lu dans la table fiscale datée (code ${TAXES[0].code}, en vigueur depuis le ${fdate(TAXES[0].from)}) · jamais codé en dur (REG-10).`],
    };
  }
  return {
    title: `${r.label} · ${r.period}`,
    columns: ['Rubrique', 'Valeur'],
    rows: [['Période', r.period], ['Date d’arrêté', fdate(r.asOf)], ['Comptes concernés', clientsOnly.length], ['Source', 'Base de production · arrêté figé']],
    notes: ['Gabarit réglementaire paramétrable.'],
  };
}

async function fingerprint(c: Content): Promise<string> {
  const text = JSON.stringify(c);
  if (globalThis.crypto?.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16).padStart(8, '0').repeat(8);
}

export default function Reporting() {
  const { accounts, user, notify } = useStore();
  const [reports, setReports] = usePersist<Report[]>('rep.reports', SEED);
  const [schedule, setSchedule] = usePersist('rep.schedule', SCHEDULE);
  const [open, setOpen] = useState<Report | null>(null);
  const [regen, setRegen] = useState<{ r: Report; hash: string } | null>(null);

  useEffect(() => {
    const missing = reports.filter((r) => r.status !== 'A_PRODUIRE' && !r.hash);
    if (!missing.length) return;
    Promise.all(
      missing.map(async (r) => {
        const snapshot = r.snapshot ?? buildContent(r, accounts);
        return { id: r.id, snapshot, hash: await fingerprint(snapshot) };
      }),
    ).then((done) =>
      setReports((rs) => rs.map((r) => {
        const d = done.find((x) => x.id === r.id);
        return d && !r.hash ? { ...r, snapshot: d.snapshot, hash: d.hash } : r;
      })),
    );
  }, [reports, setReports, accounts]);

  const patch = (id: string, p: Partial<Report>) => setReports((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));

  const generate = async (r: Report) => {
    const snapshot = buildContent(r, accounts);
    const hash = await fingerprint(snapshot);
    patch(r.id, { status: 'GENERE', generatedBy: user.name, generatedAt: nowStamp(), snapshot, hash });
    notify(`${r.label} généré · arrêté figé et empreinte calculée.`);
  };
  const validate = (r: Report) => {
    if (user.role !== 'RCCI' && user.role !== 'MO') return notify('La validation des états réglementaires relève du RCCI ou du middle office.', 'warn');
    if (r.generatedBy === user.name) return notify('Quatre yeux : vous avez généré cet état.', 'warn');
    patch(r.id, { status: 'VALIDE', validatedBy: user.name });
    notify(`${r.label} validé par ${user.name}.`);
  };
  const transmit = (r: Report) => {
    const ack = `${r.regulator.split(' ')[0].toUpperCase()}-AR-2026-10-${String(400 + Math.floor(Math.random() * 500)).padStart(4, '0')}`;
    patch(r.id, { status: 'TRANSMIS', sentAt: nowStamp(), ack });
    notify(`Transmis à ${r.regulator} · accusé de réception ${ack} archivé.`);
  };
  const regenerate = async (r: Report) => {
    const hash = await fingerprint(r.snapshot ?? buildContent(r, accounts));
    setRegen({ r, hash });
  };

  const late = reports.filter((r) => r.status !== 'TRANSMIS' && r.due < TODAY);
  const soon = reports.filter((r) => r.status !== 'TRANSMIS' && r.due >= TODAY && daysBetween(TODAY, r.due) <= 10);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        crumb={<><span>Phase 2</span><span>›</span><span>FON-14</span></>}
        title="Reporting réglementaire"
        sub="États COSUMAF, BEAC, CAA, dépositaire central et déclarations fiscales · génération, double contrôle, transmission et archivage"
      />

      <div className="grid g-4">
        <div className="card kpi"><div className="kpi-label">États de la période</div><div className="kpi-value">{reports.length}</div><div className="kpi-foot">{reports.filter((r) => r.status === 'TRANSMIS').length} transmis</div></div>
        <div className="card kpi"><div className="kpi-label">Échéance sous 10 jours</div><div className="kpi-value">{soon.length}</div><div className="kpi-foot">Prochaine : {soon[0] ? `${fdate([...soon].sort((a, b) => a.due.localeCompare(b.due))[0].due)}` : '—'}</div></div>
        <div className={`card kpi ${late.length ? 'danger' : ''}`}><div className="kpi-label">En retard</div><div className={`kpi-value ${late.length ? 'neg' : ''}`}>{late.length}</div><div className="kpi-foot">Alerte RCCI et direction</div></div>
        <div className="card kpi accent"><div className="kpi-label">Envois planifiés actifs</div><div className="kpi-value">{schedule.filter((s) => s.on).length}</div><div className="kpi-foot">Ordonnanceur de traitements</div></div>
      </div>

      <Card title="Calendrier réglementaire" flush>
        <div className="table-wrap">
          <table className="tbl dense">
            <thead><tr><th>Destinataire</th><th>État · période</th><th>Échéance</th><th>Statut</th><th>Piste · empreinte</th><th /></tr></thead>
            <tbody>
              {reports.map((r) => {
                const d = daysBetween(TODAY, r.due);
                return (
                  <tr key={r.id}>
                    <td><Badge tone="navy">{r.regulator}</Badge></td>
                    <td><div className="cell-title">{r.label}</div><div className="cell-sub">{r.period} · {r.frequency.toLowerCase()} · arrêté au {fdate(r.asOf)}</div></td>
                    <td className="tnum small">
                      {fdate(r.due)}
                      {r.status !== 'TRANSMIS' && <div className={`cell-sub ${d < 0 ? 'neg' : d <= 3 ? 'neg' : ''}`}>{d < 0 ? `${-d} j de retard` : `J−${d}`}</div>}
                    </td>
                    <td><Badge tone={STATUS[r.status].tone} dot>{STATUS[r.status].label}</Badge></td>
                    <td className="xs muted" style={{ maxWidth: 220 }}>
                      {r.generatedBy && <div>Généré · {r.generatedBy} · {r.generatedAt}</div>}
                      {r.validatedBy && <div>Validé · {r.validatedBy}</div>}
                      {r.ack && <div className="pos">AR {r.ack}</div>}
                      {r.hash ? <div className="mono">SHA-256 {r.hash.slice(0, 12)}…</div> : !r.generatedBy && '—'}
                    </td>
                    <td className="num">
                      <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                        {r.status === 'A_PRODUIRE' && <button className="btn sm primary" onClick={() => generate(r)}><FileCheck2 /> Générer</button>}
                        {r.status === 'GENERE' && <button className="btn sm gold" onClick={() => validate(r)}><CheckCircle2 /> Valider</button>}
                        {r.status === 'VALIDE' && <button className="btn sm primary" onClick={() => transmit(r)}><Send /> Transmettre</button>}
                        {r.status === 'TRANSMIS' && r.snapshot && <button className="btn sm" onClick={() => regenerate(r)}><RotateCcw /> Régénérer</button>}
                        {r.status !== 'A_PRODUIRE' && <button className="btn sm ghost" onClick={() => setOpen(r)} title="Aperçu"><FileText /></button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="xs muted" style={{ padding: '10px 18px 14px' }}>
          Le générateur fige l’arrêté (données et paramètres) et calcule une empreinte SHA-256. Un état transmis est archivé, non modifiable, et peut être régénéré à l’identique (REG-11).
          La validation relève du RCCI ou du middle office, distinct de l’auteur.
        </div>
      </Card>

      <div className="grid g-2" style={{ alignItems: 'start' }}>
        <Card title="Paramètres fiscaux datés" flush actions={<span className="xs muted">REG-10 · table, jamais en dur</span>}>
          <table className="tbl dense">
            <thead><tr><th>Code</th><th>Libellé</th><th>Pays</th><th className="num">Taux</th><th>En vigueur depuis</th></tr></thead>
            <tbody>{TAXES.map((t) => <tr key={t.code}><td className="mono">{t.code}</td><td>{t.label}</td><td>{t.country}</td><td className="num bold">{num(t.rate * 100, 2)} %</td><td className="tnum">{fdate(t.from)}</td></tr>)}</tbody>
          </table>
        </Card>
        <Card title="Envois automatiques planifiés" flush>
          {schedule.map((s, i) => (
            <div key={s.label} className="alert-item" style={{ alignItems: 'center' }}>
              <div className="alert-icon" style={{ background: s.on ? 'var(--green-50)' : '#eef0f3', color: s.on ? 'var(--green)' : 'var(--muted)' }}><Clock /></div>
              <div className="grow">
                <div className="small bold">{s.label}</div>
                <div className="xs muted">{s.when} · {s.channel}</div>
              </div>
              <button
                type="button"
                className={`switch ${s.on ? 'on' : ''}`}
                aria-label={`Activer ${s.label}`}
                onClick={() => {
                  setSchedule((x) => x.map((y, j) => (j === i ? { ...y, on: !y.on } : y)));
                  notify(`${s.label} : envoi automatique ${s.on ? 'désactivé' : 'activé'}.`, 'info');
                }}
              />
            </div>
          ))}
        </Card>
      </div>

      {open && <ReportSheet r={open} content={open.snapshot ?? buildContent(open, accounts)} onClose={() => setOpen(null)} />}
      {regen && (
        <Modal onClose={() => setRegen(null)} title="Régénération à l’identique" foot={<button className="btn primary" onClick={() => setRegen(null)}>Fermer</button>}>
          <div className="stack" style={{ gap: 12 }}>
            <div className="small">{regen.r.label} · {regen.r.period} · transmis le {regen.r.sentAt}</div>
            <div className="impact">
              <div className="impact-box"><div className="lbl">Empreinte archivée</div><div className="mono xs" style={{ wordBreak: 'break-all', marginTop: 6 }}>{regen.r.hash}</div></div>
              <div className="impact-box"><div className="lbl">Empreinte régénérée</div><div className="mono xs" style={{ wordBreak: 'break-all', marginTop: 6 }}>{regen.hash}</div></div>
            </div>
            {regen.hash === regen.r.hash ? (
              <Banner tone="ok"><span className="row" style={{ gap: 6 }}><Fingerprint size={15} /> Empreintes identiques : l’état régénéré au {fdate(regen.r.asOf)} est strictement identique à l’état transmis.</span></Banner>
            ) : (
              <Banner tone="danger">Empreintes différentes : écart détecté, investigation requise.</Banner>
            )}
            <div className="xs muted">Les positions ont pu évoluer depuis : la régénération s’appuie sur l’arrêté figé et les paramètres en vigueur à la date d’arrêté.</div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ReportSheet({ r, content, onClose }: { r: Report; content: Content; onClose: () => void }) {
  const fmt = (v: string | number) => (typeof v === 'number' ? num(v) : v);
  const numeric = content.columns.map((_, i) => content.rows.some((row) => typeof row[i] === 'number'));
  return (
    <Modal onClose={onClose} wide className="print-area" title={`${r.regulator} · ${r.label}`} foot={<><button className="btn" onClick={onClose}>Fermer</button><button className="btn primary" onClick={() => window.print()}><Printer /> Imprimer / PDF</button></>}>
      <div className="sheet">
        <Letterhead title={r.regulator} sub={`${r.id} · arrêté au ${fdate(r.asOf)}`} />
        <div className="bold" style={{ marginBottom: 6 }}>{content.title}</div>
        <table>
          <thead><tr>{content.columns.map((c, i) => <th key={c} style={{ textAlign: numeric[i] ? 'right' : 'left' }}>{c}</th>)}</tr></thead>
          <tbody>
            {content.rows.length === 0 && <tr><td colSpan={content.columns.length}>Néant</td></tr>}
            {content.rows.map((row, k) => <tr key={k}>{row.map((v, i) => <td key={i} style={{ textAlign: numeric[i] ? 'right' : 'left' }}>{fmt(v)}</td>)}</tr>)}
            {content.totals && <tr>{content.totals.map((v, i) => <td key={i} style={{ textAlign: numeric[i] ? 'right' : 'left' }}><b>{fmt(v)}</b></td>)}</tr>}
          </tbody>
        </table>
        <div className="foot">
          {content.notes.map((n) => <div key={n}>{n}</div>)}
          {r.hash && <div className="mono" style={{ marginTop: 6 }}>Empreinte SHA-256 : {r.hash}</div>}
          {r.generatedBy && <div>Généré par {r.generatedBy} le {r.generatedAt}{r.validatedBy ? ` · validé par ${r.validatedBy}` : ''}{r.ack ? ` · AR ${r.ack}` : ''}</div>}
        </div>
      </div>
    </Modal>
  );
}
