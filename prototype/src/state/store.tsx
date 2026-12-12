import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  ACCOUNTS, CLIENTS, SEED_OPERATIONS, USERS,
  type Account, type Operation, type User,
} from '../data/mock';
import { nowStamp, xaf } from '../lib/format';
import { instrumentById, isDebt } from '../lib/portfolio';

export interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'warn' | 'info';
}

export interface Check {
  label: string;
  ok: boolean;
  detail?: string;
}

interface Store {
  user: User;
  setUserId: (id: string) => void;
  accounts: Account[];
  operations: Operation[];
  toasts: Toast[];
  notify: (text: string, tone?: Toast['tone']) => void;
  createOperation: (op: Omit<Operation, 'id' | 'status' | 'history' | 'createdBy' | 'origin'>) => string;
  createClientRequest: (op: Omit<Operation, 'id' | 'status' | 'history' | 'createdBy' | 'origin'>) => string;
  takeOver: (id: string) => void;
  validate: (id: string) => void;
  reject: (id: string, reason: string) => void;
  /** Books an operation already validated upstream (e.g. a DVP-settled stock trade) and applies it to positions. */
  book: (op: Omit<Operation, 'id' | 'status' | 'origin' | 'createdBy'>, createdBy: string) => string;
}

const Ctx = createContext<Store | null>(null);

export const userName = (id?: string) =>
  id === 'CLIENT' ? 'Client (extranet)' : USERS.find((u) => u.id === id)?.name ?? '—';

export function accountClient(accountId: string, accounts: Account[]) {
  const acc = accounts.find((a) => a.id === accountId);
  return { acc, client: CLIENTS.find((c) => c.id === acc?.clientId) };
}

/** Blocking controls applied at entry and again at each validation (spec §5.4). */
export function runChecks(op: Pick<Operation, 'type' | 'accountId' | 'instrumentId' | 'qty' | 'amount' | 'tradeDate' | 'valueDate'>, accounts: Account[]): Check[] {
  const { acc, client } = accountClient(op.accountId, accounts);
  const inst = instrumentById(op.instrumentId);
  const checks: Check[] = [];
  checks.push({
    label: 'Compte actif',
    ok: acc?.status === 'Actif',
    detail: acc ? acc.status : 'Compte introuvable',
  });
  checks.push({
    label: 'Dossier KYC valide',
    ok: !!client && client.kyc !== 'Incomplet' && client.kyc !== 'Expiré',
    detail: client?.kyc,
  });
  checks.push({
    label: 'Montant / quantité positifs',
    ok: op.amount > 0 && (op.qty === undefined || op.qty > 0),
  });
  checks.push({
    label: 'Date de valeur ≥ date d’opération',
    ok: op.valueDate >= op.tradeDate,
  });
  const vd = new Date(op.valueDate + 'T00:00:00Z').getUTCDay();
  checks.push({ label: 'Date de valeur : jour ouvré', ok: vd !== 0 && vd !== 6 });

  if (op.type === 'SOUSCRIPTION' || op.type === 'VENTE' || op.type === 'RACHAT_OPCVM') {
    checks.push({
      label: 'Titre actif',
      ok: inst?.status === 'Actif',
      detail: inst ? inst.status : 'Aucun titre',
    });
  }
  if (op.type === 'SOUSCRIPTION' || op.type === 'RETRAIT') {
    const cash = acc?.cash ?? 0;
    checks.push({
      label: 'Provision espèces suffisante',
      ok: cash >= op.amount,
      detail: `Solde ${xaf(cash)}`,
    });
  }
  if (op.type === 'VENTE' || op.type === 'RACHAT_OPCVM') {
    const pos = acc?.positions.find((p) => p.instrumentId === op.instrumentId);
    const available = pos ? pos.qty - pos.blocked : 0;
    checks.push({
      label: 'Quantité disponible suffisante',
      ok: available >= (op.qty ?? 0),
      detail: `Disponible ${new Intl.NumberFormat('fr-FR').format(available)}`,
    });
  }
  return checks;
}

export type Action = 'TAKE' | 'N1' | 'N2';

export function permission(op: Operation, user: User, accounts: Account[]): { action: Action | null; allowed: boolean; reason?: string } {
  if (op.status === 'DEMANDE_CLIENT') {
    return user.role === 'BO'
      ? { action: 'TAKE', allowed: true }
      : { action: 'TAKE', allowed: false, reason: 'Prise en charge réservée au back office' };
  }
  const blocking = runChecks(op, accounts).filter((c) => !c.ok);
  if (op.status === 'SAISIE') {
    if (user.role !== 'BO') return { action: 'N1', allowed: false, reason: 'La validation N1 relève du back office' };
    if (op.createdBy === user.id) return { action: 'N1', allowed: false, reason: 'Quatre yeux : vous avez saisi cette opération' };
    if (blocking.length) return { action: 'N1', allowed: false, reason: `Contrôle bloquant : ${blocking[0].label}` };
    return { action: 'N1', allowed: true };
  }
  if (op.status === 'VALIDEE_N1') {
    if (user.role !== 'MO') return { action: 'N2', allowed: false, reason: 'La validation N2 relève du middle office' };
    if (op.createdBy === user.id || op.n1By === user.id) {
      return { action: 'N2', allowed: false, reason: 'Quatre yeux : vous êtes déjà intervenu sur cette opération' };
    }
    if (blocking.length) return { action: 'N2', allowed: false, reason: `Contrôle bloquant : ${blocking[0].label}` };
    return { action: 'N2', allowed: true };
  }
  return { action: null, allowed: false };
}

function applyToAccounts(accounts: Account[], op: Operation): Account[] {
  return accounts.map((a) => {
    if (a.id !== op.accountId) return a;
    const next: Account = { ...a, positions: a.positions.map((p) => ({ ...p })) };
    const inst = instrumentById(op.instrumentId);
    switch (op.type) {
      case 'VERSEMENT':
        next.cash += op.amount;
        break;
      case 'RETRAIT':
      case 'FRAIS':
        next.cash -= op.amount;
        break;
      case 'SOUSCRIPTION': {
        next.cash -= op.amount;
        if (!inst || !op.qty || op.price === undefined) break;
        const pos = next.positions.find((p) => p.instrumentId === inst.id);
        if (pos) {
          pos.cmp = (pos.qty * pos.cmp + op.qty * op.price) / (pos.qty + op.qty);
          pos.qty += op.qty;
        } else {
          next.positions.push({ instrumentId: inst.id, qty: op.qty, blocked: 0, cmp: op.price });
        }
        break;
      }
      case 'VENTE':
      case 'RACHAT_OPCVM': {
        next.cash += op.amount;
        const pos = next.positions.find((p) => p.instrumentId === op.instrumentId);
        if (pos && op.qty) pos.qty -= op.qty;
        next.positions = next.positions.filter((p) => p.qty > 0);
        break;
      }
    }
    return next;
  });
}

let seq = 1846;

export function StoreProvider({ children }: { children: ReactNode }) {
  const [userId, setUserId] = useState('u1');
  const [accounts, setAccounts] = useState<Account[]>(() => ACCOUNTS.map((a) => ({ ...a, positions: a.positions.map((p) => ({ ...p })) })));
  const [operations, setOperations] = useState<Operation[]>(SEED_OPERATIONS);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const user = USERS.find((u) => u.id === userId)!;

  const notify = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  const createOperation: Store['createOperation'] = (op) => {
    const id = `OP-2026-00${seq++}`;
    setOperations((ops) => [
      {
        ...op, id, status: 'SAISIE', origin: 'INTRANET', createdBy: user.id,
        history: [{ at: nowStamp(), who: user.name, action: 'Saisie de l’opération' }],
      },
      ...ops,
    ]);
    return id;
  };

  const createClientRequest: Store['createClientRequest'] = (op) => {
    const id = `OP-2026-00${seq++}`;
    setOperations((ops) => [
      {
        ...op, id, status: 'DEMANDE_CLIENT', origin: 'EXTRANET', createdBy: 'CLIENT',
        history: [{ at: nowStamp(), who: 'Mme NGO BASSONG (extranet)', action: 'Demande transmise · authentifiée 2FA' }],
      },
      ...ops,
    ]);
    return id;
  };

  const update = (id: string, fn: (op: Operation) => Operation) =>
    setOperations((ops) => ops.map((o) => (o.id === id ? fn(o) : o)));

  const takeOver = (id: string) => {
    update(id, (o) => ({
      ...o, status: 'SAISIE', createdBy: user.id,
      history: [...o.history, { at: nowStamp(), who: user.name, action: 'Prise en charge · saisie au nom du client' }],
    }));
    notify(`${id} pris en charge. Un autre gestionnaire doit valider en N1.`);
  };

  const validate = (id: string) => {
    const op = operations.find((o) => o.id === id);
    if (!op) return;
    const perm = permission(op, user, accounts);
    if (!perm.allowed) {
      notify(perm.reason ?? 'Action non autorisée', 'warn');
      return;
    }
    if (op.status === 'SAISIE') {
      update(id, (o) => ({
        ...o, status: 'VALIDEE_N1', n1By: user.id,
        history: [...o.history, { at: nowStamp(), who: user.name, action: 'Validation N1' }],
      }));
      notify(`${id} validée N1. Transmise au middle office.`);
    } else if (op.status === 'VALIDEE_N1') {
      const booked: Operation = {
        ...op, status: 'COMPTABILISEE', n2By: user.id,
        history: [...op.history, { at: nowStamp(), who: user.name, action: 'Validation N2 · comptabilisation' }],
      };
      update(id, () => booked);
      setAccounts((acc) => applyToAccounts(acc, booked));
      notify(`${id} comptabilisée. Positions, espèces et avis client mis à jour.`);
    }
  };

  const reject = (id: string, reason: string) => {
    update(id, (o) => ({
      ...o, status: 'REJETEE', rejectReason: reason,
      history: [...o.history, { at: nowStamp(), who: user.name, action: `Rejet ${o.status === 'VALIDEE_N1' ? 'N2' : 'N1'}` }],
    }));
    notify(`${id} rejetée. Motif tracé dans l’historique.`, 'warn');
  };

  const book: Store['book'] = (op, createdBy) => {
    const id = `OP-2026-00${seq++}`;
    const booked: Operation = { ...op, id, status: 'COMPTABILISEE', origin: 'INTRANET', createdBy, n2By: user.id };
    setOperations((ops) => [booked, ...ops]);
    setAccounts((acc) => applyToAccounts(acc, booked));
    return id;
  };

  const value = useMemo<Store>(
    () => ({
      user, setUserId, accounts, operations, toasts, notify,
      createOperation, createClientRequest, takeOver, validate, reject, book,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, accounts, operations, toasts],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider missing');
  return s;
}

export function opDebtValue(qty: number, price: number, instId?: string) {
  const inst = instrumentById(instId);
  if (!inst) return 0;
  return isDebt(inst) ? (qty * price) / 100 : qty * price;
}
