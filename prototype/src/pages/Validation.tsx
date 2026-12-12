import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, Globe2, Hand, ShieldCheck, X } from 'lucide-react';
import { CLIENTS, OP_LABEL, type Operation } from '../data/mock';
import { accountClient, permission, runChecks, useStore, userName } from '../state/store';
import { fdate, num, xaf } from '../lib/format';
import { instrumentById, isDebt } from '../lib/portfolio';
import { Badge, Banner, Checks, Drawer, Modal, PageHead, Stepper, StatusBadge } from '../components/ui';

type Tab = 'n1' | 'n2' | 'extranet' | 'history';

export default function Validation() {
  const { operations, accounts, user, validate, reject, takeOver } = useStore();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>(user.role === 'MO' ? 'n2' : 'n1');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const openId = params.get('op');
  const open = operations.find((o) => o.id === openId);

  useEffect(() => {
    if (!open) return;
    if (open.status === 'SAISIE') setTab('n1');
    else if (open.status === 'VALIDEE_N1') setTab('n2');
    else if (open.status === 'DEMANDE_CLIENT') setTab('extranet');
    else setTab('history');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  const lists: Record<Tab, Operation[]> = {
    n1: operations.filter((o) => o.status === 'SAISIE'),
    n2: operations.filter((o) => o.status === 'VALIDEE_N1'),
    extranet: operations.filter((o) => o.status === 'DEMANDE_CLIENT'),
    history: operations.filter((o) => o.status === 'COMPTABILISEE' || o.status === 'REJETEE'),
  };
  const tabs: { id: Tab; label: string }[] = [
    { id: 'n1', label: 'À valider N1 · back office' },
    { id: 'n2', label: 'À valider N2 · middle office' },
    { id: 'extranet', label: 'Demandes extranet' },
    { id: 'history', label: 'Traitées' },
  ];

  const close = () => setParams({});
  const perm = open ? permission(open, user, accounts) : null;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <PageHead
        title="Corbeille de validation"
        sub={<>Connecté en tant que <b>{user.name}</b> · {user.roleLabel}. Celui qui saisit ne valide pas. Changez d’utilisateur en haut à droite pour simuler le circuit.</>}
      />

      <section className="card">
        <div className="tabs">
          {tabs.map((t) => (
            <button key={t.id} className={`tab ${tab === t.id ? 'on' : ''}`} onClick={() => setTab(t.id)}>
              {t.label} <span className="count">{lists[t.id].length}</span>
            </button>
          ))}
        </div>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Référence</th><th>Opération</th><th>Client · compte</th><th>Titre</th>
                <th className="num">Montant (XAF)</th><th>Valeur</th><th>Saisi par</th><th>Statut</th><th />
              </tr>
            </thead>
            <tbody>
              {lists[tab].length === 0 && (
                <tr><td colSpan={9} className="muted" style={{ textAlign: 'center', padding: 32 }}>Aucune opération dans cette corbeille.</td></tr>
              )}
              {lists[tab].map((o) => {
                const { client } = accountClient(o.accountId, accounts);
                const p = permission(o, user, accounts);
                return (
                  <tr key={o.id} className={`click ${o.id === openId ? 'selected' : ''}`} onClick={() => setParams({ op: o.id })}>
                    <td className="mono">{o.id}{o.origin === 'EXTRANET' && <div><Badge tone="violet"><Globe2 size={11} /> Extranet</Badge></div>}</td>
                    <td className="cell-title">{OP_LABEL[o.type]}</td>
                    <td><div>{client?.name}</div><div className="cell-sub mono">{o.accountId}</div></td>
                    <td>{instrumentById(o.instrumentId)?.short ?? '—'}</td>
                    <td className="num bold">{num(o.amount)}</td>
                    <td className="tnum">{fdate(o.valueDate)}</td>
                    <td>{userName(o.createdBy)}</td>
                    <td><StatusBadge status={o.status} /></td>
                    <td className="num">
                      {p.action && (
                        <span className={`xs ${p.allowed ? 'pos bold' : 'faint'}`}>{p.allowed ? 'À traiter' : 'Lecture'}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {open && (
        <Drawer
          onClose={close}
          head={
            <div>
              <div className="row" style={{ gap: 8 }}><span className="mono muted">{open.id}</span><StatusBadge status={open.status} /></div>
              <h3 style={{ fontSize: 18, marginTop: 4 }}>{OP_LABEL[open.type]}</h3>
            </div>
          }
          foot={
            perm?.action ? (
              <>
                {!perm.allowed && <span className="xs muted" style={{ marginRight: 'auto', maxWidth: 260 }}>{perm.reason}</span>}
                {perm.action !== 'TAKE' && (
                  <button className="btn danger" disabled={!perm.allowed && !perm.reason?.startsWith('Contrôle')} onClick={() => setRejecting(true)}><X /> Rejeter</button>
                )}
                {perm.action === 'TAKE' ? (
                  <button className="btn primary" disabled={!perm.allowed} onClick={() => takeOver(open.id)}><Hand /> Prendre en charge</button>
                ) : (
                  <button className="btn gold" disabled={!perm.allowed} onClick={() => validate(open.id)}>
                    <Check /> {perm.action === 'N1' ? 'Valider N1' : 'Valider N2 et comptabiliser'}
                  </button>
                )}
              </>
            ) : (
              <button className="btn" onClick={close}>Fermer</button>
            )
          }
        >
          <Stepper op={open} />
          <OperationDetail op={open} />
          {open.status === 'COMPTABILISEE' && (
            <Banner tone="ok">
              Positions et espèces mis à jour. Avis client généré.{' '}
              <a className="bold" style={{ textDecoration: 'underline', cursor: 'pointer' }} onClick={() => navigate(`/app/clients/${accountClient(open.accountId, accounts).client?.id}`)}>Voir le compte</a>
            </Banner>
          )}
          {open.status === 'REJETEE' && <Banner tone="danger"><b>Motif du rejet :</b> {open.rejectReason}</Banner>}
          {open.origin === 'EXTRANET' && open.status === 'DEMANDE_CLIENT' && (
            <Banner tone="info">Demande initiée par le client sur l’extranet. Elle n’a aucun effet tant qu’elle n’est pas prise en charge puis validée N1 et N2 en interne.</Banner>
          )}
          {(open.status === 'SAISIE' || open.status === 'VALIDEE_N1' || open.status === 'DEMANDE_CLIENT') && (
            <div>
              <div className="bold small" style={{ marginBottom: 8 }}>Contrôles au moment de la validation</div>
              <Checks checks={runChecks(open, accounts)} />
            </div>
          )}
          <div>
            <div className="bold small" style={{ marginBottom: 10 }}>Piste d’audit</div>
            <div className="timeline">
              {open.history.map((h, i) => (
                <div className="tl-item" key={i}>
                  <div className="small"><b>{h.who}</b> · {h.action}</div>
                  <div className="xs muted">{h.at}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="row xs muted" style={{ gap: 6 }}><ShieldCheck size={13} /> Journal inaltérable · aucune suppression possible après saisie, annulation par contre-passation uniquement.</div>
        </Drawer>
      )}

      {rejecting && open && (
        <Modal
          title={`Rejeter ${open.id}`}
          onClose={() => setRejecting(false)}
          foot={
            <>
              <button className="btn" onClick={() => setRejecting(false)}>Annuler</button>
              <button
                className="btn danger"
                disabled={reason.trim().length < 10}
                onClick={() => {
                  reject(open.id, reason.trim());
                  setRejecting(false);
                  setReason('');
                }}
              >
                Confirmer le rejet
              </button>
            </>
          }
        >
          <div className="field">
            <label>Motif du rejet (obligatoire)</label>
            <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. : provision insuffisante, pièce justificative manquante…" autoFocus />
            <span className="hint">Minimum 10 caractères. Le motif est visible par le saisisseur et conservé dans la piste d’audit.</span>
          </div>
        </Modal>
      )}
    </div>
  );
}

function OperationDetail({ op }: { op: Operation }) {
  const { accounts } = useStore();
  const { acc, client } = accountClient(op.accountId, accounts);
  const inst = instrumentById(op.instrumentId);
  const gross = inst && op.qty !== undefined && op.price !== undefined ? (isDebt(inst) ? (op.qty * op.price) / 100 : op.qty * op.price) : op.amount;
  const out = op.type === 'SOUSCRIPTION' || op.type === 'RETRAIT';
  return (
    <>
      <dl className="kv">
        <dt>Client</dt><dd>{client?.name} {client && CLIENTS.find((c) => c.id === client.id)?.pep && <Badge tone="violet">PPE</Badge>}</dd>
        <dt>Compte-titres</dt><dd className="mono">{op.accountId}</dd>
        {inst && <><dt>Titre</dt><dd>{inst.label}<div className="xs muted mono">{inst.isin}</div></dd></>}
        {op.qty !== undefined && inst && <><dt>{isDebt(inst) ? 'Nominal' : 'Quantité'}</dt><dd className="tnum">{num(op.qty)}</dd></>}
        {op.price !== undefined && inst && <><dt>Prix</dt><dd className="tnum">{isDebt(inst) ? `${num(op.price, 2)} %` : xaf(op.price)}</dd></>}
        <dt>Date d’opération</dt><dd className="tnum">{fdate(op.tradeDate)}</dd>
        <dt>Date de valeur</dt><dd className="tnum">{fdate(op.valueDate)}</dd>
        {op.comment && <><dt>Commentaire</dt><dd>{op.comment}</dd></>}
      </dl>
      <div className="card" style={{ boxShadow: 'none' }}>
        <div className="card-body">
          <div className="breakdown">
            {inst && <><span className="muted">Montant brut</span><span className="num">{xaf(gross)}</span></>}
            {!!op.accrued && <><span className="muted">Coupon couru</span><span className="num">{xaf(op.accrued)}</span></>}
            {!!op.commissionHT && <><span className="muted">Courtage HT</span><span className="num">{xaf(op.commissionHT)}</span></>}
            {!!op.tva && <><span className="muted">TVA 19,25 %</span><span className="num">{xaf(op.tva)}</span></>}
            <span className="sep" />
            <span className="bold">{out ? 'Débit espèces' : 'Crédit espèces'}</span>
            <span className={`num bold ${out ? 'neg' : 'pos'}`}>{out ? '−' : '+'} {xaf(op.amount)}</span>
            <span className="muted">Solde espèces actuel</span>
            <span className={`num ${acc && acc.cash < 0 ? 'neg' : ''}`}>{xaf(acc?.cash ?? 0)}</span>
          </div>
        </div>
      </div>
    </>
  );
}
