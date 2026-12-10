// What is owed to the user for spending shared with someone else, statement period by period: shared card spending
// (charges and monthly shares of installment purchases) plus shared debit spending, against the reimbursements received.
// Reimbursements go to the oldest statement first, like card payments do. Pure functions.
//
// Invariant (tested): owed === (sum of all shared items) - (sum of all reimbursements).
import type { ISODate } from '../lib/date';
import { ZERO, add, cents, sum, type Cents } from '../lib/money';
import { compareMovements } from './balance';
import { cardDues } from './dues';
import { periodByEnd, periodEndFor, periodStatus, type CutConfig, type Period, type PeriodStatus } from './periods';
import type { Account, Movement } from './types';

export interface SharedItem {
  source: 'card' | 'debit';
  kind: 'charge' | 'installment';
  movement: Movement;
  date: ISODate;
  /** Positive. */
  amount: Cents;
  index?: number;
  of?: number;
}

export interface SharedPeriod {
  period: Period;
  status: PeriodStatus;
  items: SharedItem[];
  card: Cents;
  debit: Cents;
  /** card + debit. */
  total: Cents;
  /** Reimbursements applied to this period (oldest first). */
  applied: Cents;
  pending: Cents;
}

export interface SharedLedger {
  periods: SharedPeriod[];
  /** All reimbursements received. */
  received: Cents;
  /** Reimbursements beyond everything shared so far (an advance). */
  advance: Cents;
  /** What to ask for now: pending of statements already closed. */
  dueNow: Cents;
  /** All pending, including the open statement and upcoming monthly shares. Negative when paid ahead. */
  owed: Cents;
}

export function sharedLedger(accounts: readonly Account[], movements: readonly Movement[], cfg: CutConfig, today: ISODate): SharedLedger {
  const items: SharedItem[] = [];

  for (const a of accounts.filter((x) => x.kind === 'credit')) {
    for (const p of cardDues(a, movements, cfg, today).periods) {
      for (const i of p.items) {
        if (i.kind === 'credit' || i.movement.tag !== 'shared') continue;
        items.push({ source: 'card', kind: i.kind, movement: i.movement, date: i.date, amount: i.amount, ...(i.index ? { index: i.index, of: i.of! } : {}) });
      }
    }
  }
  const debitIds = new Set(accounts.filter((x) => x.kind === 'debit').map((x) => x.id));
  for (const m of [...movements].sort(compareMovements)) {
    if (m.type === 'expense' && m.tag === 'shared' && debitIds.has(m.accountId)) {
      items.push({ source: 'debit', kind: 'charge', movement: m, date: m.date, amount: m.amount });
    }
  }

  const byEnd = new Map<ISODate, SharedItem[]>();
  for (const it of items) {
    const end = periodEndFor(it.date, cfg.cutDay);
    byEnd.set(end, [...(byEnd.get(end) ?? []), it]);
  }
  const currentEnd = periodEndFor(today, cfg.cutDay);
  if (!byEnd.has(currentEnd)) byEnd.set(currentEnd, []);

  const received = sum(movements.filter((m) => m.type === 'reimbursement').map((m) => m.amount));
  let pool: Cents = received;

  const periods: SharedPeriod[] = [...byEnd.keys()].sort().map((end) => {
    const list = byEnd.get(end)!.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const card = sum(list.filter((i) => i.source === 'card').map((i) => i.amount));
    const debit = sum(list.filter((i) => i.source === 'debit').map((i) => i.amount));
    const total = add(card, debit);
    const applied = cents(Math.min(pool, total));
    pool = cents(pool - applied);
    const period = periodByEnd(end, cfg);
    return { period, status: periodStatus(period, today), items: list, card, debit, total, applied, pending: cents(total - applied) };
  });

  const dueNow = sum(periods.filter((p) => p.status === 'closed').map((p) => p.pending));
  const owed = cents(periods.reduce((s, p) => s + p.pending, 0) - pool);
  return { periods, received, advance: pool, dueNow, owed: owed === 0 ? ZERO : owed };
}

export interface ReportFormat {
  date: (iso: ISODate) => string;
  money: (c: Cents) => string;
  /** Text for one movement: the user's note, else its category. */
  describe: (m: Movement) => string;
}

/** Plain text of one period to paste into a chat: itemized card and debit spending, totals and what is left to transfer. */
export function reportText(p: SharedPeriod, fmt: ReportFormat): string {
  const line = (i: SharedItem) => {
    const what = fmt.describe(i.movement);
    const label = i.kind === 'installment' ? `${what} (mensualidad ${i.index} de ${i.of})` : what;
    return `${fmt.date(i.date)} · ${label}: ${fmt.money(i.amount)}`;
  };
  const section = (title: string, list: SharedItem[], subtotal: Cents) =>
    list.length === 0 ? [] : [title, ...list.map(line), `Subtotal ${title.toLowerCase()}: ${fmt.money(subtotal)}`, ''];

  const lines = [
    `Corte ${fmt.date(p.period.start)} al ${fmt.date(p.period.end)}`,
    '',
    ...section('TARJETA', p.items.filter((i) => i.source === 'card'), p.card),
    ...section('DÉBITO', p.items.filter((i) => i.source === 'debit'), p.debit),
    `Total del periodo: ${fmt.money(p.total)}`,
  ];
  if (p.applied > 0) lines.push(`Ya recibido: -${fmt.money(p.applied)}`);
  lines.push(`Por transferir: ${fmt.money(p.pending)}`);
  return lines.join('\n');
}
