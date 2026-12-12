import type { Operation, OpType } from '../data/mock';
import { instrumentById, isDebt } from './portfolio';

export type Ledger = 'Clientèle' | 'Propre' | 'Hors bilan';

export const CHART: Record<string, { label: string; ledger: Ledger }> = {
  '4671': { label: 'Clients · fonds en dépôt (comptes espèces)', ledger: 'Clientèle' },
  '5211': { label: 'Banque de règlement · compte clientèle', ledger: 'Clientèle' },
  '4718': { label: 'Liaison clientèle / BEKO · commissions', ledger: 'Clientèle' },
  '4719': { label: 'Liaison BEKO / clientèle · commissions à recevoir', ledger: 'Propre' },
  '7061': { label: 'Commissions de courtage et de placement', ledger: 'Propre' },
  '7062': { label: 'Droits de garde', ledger: 'Propre' },
  '4431': { label: 'État · TVA facturée', ledger: 'Propre' },
  '9011': { label: 'Titres de la clientèle en conservation', ledger: 'Hors bilan' },
  '9021': { label: 'Clientèle · contrepartie des titres conservés', ledger: 'Hors bilan' },
};

type Role = 'total' | 'market' | 'fees' | 'ht' | 'vat' | 'securities';
interface SchemeLine { account: string; side: 'D' | 'C'; role: Role }

/** Posting schemes per operation type: configurable table, not code (spec §5.8). */
export const SCHEMES: Record<OpType, { label: string; lines: SchemeLine[] }> = {
  SOUSCRIPTION: {
    label: 'Souscription / achat',
    lines: [
      { account: '4671', side: 'D', role: 'total' },
      { account: '5211', side: 'C', role: 'market' },
      { account: '4718', side: 'C', role: 'fees' },
      { account: '4719', side: 'D', role: 'fees' },
      { account: '7061', side: 'C', role: 'ht' },
      { account: '4431', side: 'C', role: 'vat' },
      { account: '9011', side: 'D', role: 'securities' },
      { account: '9021', side: 'C', role: 'securities' },
    ],
  },
  VENTE: {
    label: 'Vente / cession',
    lines: [
      { account: '5211', side: 'D', role: 'market' },
      { account: '4671', side: 'C', role: 'total' },
      { account: '4718', side: 'C', role: 'fees' },
      { account: '4719', side: 'D', role: 'fees' },
      { account: '7061', side: 'C', role: 'ht' },
      { account: '4431', side: 'C', role: 'vat' },
      { account: '9021', side: 'D', role: 'securities' },
      { account: '9011', side: 'C', role: 'securities' },
    ],
  },
  VERSEMENT: { label: 'Versement client', lines: [{ account: '5211', side: 'D', role: 'total' }, { account: '4671', side: 'C', role: 'total' }] },
  RETRAIT: { label: 'Retrait / virement client', lines: [{ account: '4671', side: 'D', role: 'total' }, { account: '5211', side: 'C', role: 'total' }] },
  RACHAT_OPCVM: {
    label: 'Rachat de parts OPCVM',
    lines: [
      { account: '5211', side: 'D', role: 'total' },
      { account: '4671', side: 'C', role: 'total' },
      { account: '9021', side: 'D', role: 'securities' },
      { account: '9011', side: 'C', role: 'securities' },
    ],
  },
  FRAIS: {
    label: 'Prélèvement de frais (droits de garde)',
    lines: [
      { account: '4671', side: 'D', role: 'total' },
      { account: '4718', side: 'C', role: 'total' },
      { account: '4719', side: 'D', role: 'total' },
      { account: '7062', side: 'C', role: 'ht' },
      { account: '4431', side: 'C', role: 'vat' },
    ],
  },
};

export const ROLE_LABEL: Record<Role, string> = {
  total: 'Montant total client',
  market: 'Montant de marché (prix + coupon couru)',
  fees: 'Commission TTC',
  ht: 'Commission HT',
  vat: 'TVA',
  securities: 'Valeur des titres',
};

export interface Entry {
  opId: string;
  date: string;
  accountId: string;
  label: string;
  account: string;
  ledger: Ledger;
  debit: number;
  credit: number;
}

export function entriesFor(op: Operation): Entry[] {
  const inst = instrumentById(op.instrumentId);
  const ht = Math.round(op.commissionHT ?? 0);
  const vat = Math.round(op.tva ?? 0);
  const fees = ht + vat;
  const total = Math.round(op.amount);
  const sign = op.type === 'VENTE' ? -1 : 1;
  const market = total - sign * fees;
  const securities = Math.round(inst && op.qty ? (isDebt(inst) ? op.qty : op.qty * (op.price ?? inst.price)) : 0);
  const amount: Record<Role, number> = { total, market, fees, ht, vat, securities };
  const label = `${SCHEMES[op.type].label}${inst ? ` · ${inst.short}` : ''}`;
  return SCHEMES[op.type].lines
    .filter((l) => amount[l.role] !== 0)
    .map((l) => {
      const v = amount[l.role];
      return {
        opId: op.id, date: op.valueDate, accountId: op.accountId, label, account: l.account, ledger: CHART[l.account].ledger,
        debit: l.side === 'D' ? v : 0, credit: l.side === 'C' ? v : 0,
      };
    });
}

export function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map((c) => (typeof c === 'number' ? String(c) : `"${c.replace(/"/g, '""')}"`)).join(';')).join('\n');
}

export function download(name: string, content: string, type = 'text/csv;charset=utf-8') {
  const blob = new Blob(['\ufeff' + content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
