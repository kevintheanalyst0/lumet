// What a credit card asks for, statement by statement. Pure functions; the ledger (balance.ts) stays the source of
// truth for the balance, and this view splits that same debt into the amounts due at each cut.
//
// Invariant (tested): owed === -(card balance), i.e. the periods always add up to the total debt.
import { type ISODate } from '../lib/date';
import { ZERO, add, cents, neg, sum, type Cents } from '../lib/money';
import { compareMovements } from './balance';
import { installmentSchedule } from './installments';
import { periodByEnd, periodEndFor, periodStatus, type CutConfig, type Period, type PeriodStatus } from './periods';
import type { Account, ExpenseTag, Movement } from './types';

export interface DueItem {
  kind: 'charge' | 'installment' | 'credit';
  movement: Movement;
  date: ISODate;
  /** Always positive; `kind` says whether it adds to or lowers what is due. */
  amount: Cents;
  index?: number;
  of?: number;
}

export interface PeriodDue {
  period: Period;
  status: PeriodStatus;
  items: DueItem[];
  /** Regular charges + monthly shares - credits. */
  due: Cents;
  /** Of the charges and shares: by tag. */
  shared: Cents;
  mine: Cents;
  untagged: Cents;
  /** Payments applied to this period (oldest statement first). */
  applied: Cents;
  pending: Cents;
}

export interface CardDues {
  periods: PeriodDue[];
  /** Debt the account started with (before any movement), still unpaid after applying payments. */
  openingPending: Cents;
  /** Payments beyond everything due (an advance). */
  advance: Cents;
  /** Total debt = opening + all periods (including future monthly shares) - payments. Equals -(balance). */
  owed: Cents;
}

function itemsOf(card: Account, movements: readonly Movement[]): { items: DueItem[]; payments: Cents } {
  const items: DueItem[] = [];
  let payments: Cents = ZERO;
  for (const m of [...movements].sort(compareMovements)) {
    if (m.accountId === card.id) {
      if (m.type === 'expense') {
        if (m.installments) {
          for (const i of installmentSchedule(m)) items.push({ kind: 'installment', movement: m, date: i.date, amount: i.amount, index: i.index, of: i.of });
        } else {
          items.push({ kind: 'charge', movement: m, date: m.date, amount: m.amount });
        }
      } else if (m.type === 'income') {
        items.push({ kind: 'credit', movement: m, date: m.date, amount: m.amount });
      } else if (m.type === 'transfer') {
        items.push({ kind: 'charge', movement: m, date: m.date, amount: m.amount }); // cash advance
      }
    } else if (m.type === 'transfer' && m.toAccountId === card.id) {
      payments = add(payments, m.amount);
    }
  }
  return { items, payments };
}

const tagSum = (items: readonly DueItem[], tag: ExpenseTag | undefined): Cents =>
  sum(items.filter((i) => i.kind !== 'credit' && i.movement.tag === tag).map((i) => i.amount));

export function cardDues(card: Account, movements: readonly Movement[], cfg: CutConfig, today: ISODate): CardDues {
  const { items, payments } = itemsOf(card, movements);

  const byEnd = new Map<ISODate, DueItem[]>();
  for (const it of items) {
    const end = periodEndFor(it.date, cfg.cutDay);
    byEnd.set(end, [...(byEnd.get(end) ?? []), it]);
  }
  // The statement in progress is always listed, even when nothing is on it yet.
  const currentEnd = periodEndFor(today, cfg.cutDay);
  if (!byEnd.has(currentEnd)) byEnd.set(currentEnd, []);

  let pool: Cents = add(payments, card.openingBalance > 0 ? card.openingBalance : ZERO);
  const apply = (due: Cents): { applied: Cents; pending: Cents } => {
    if (due <= 0) {
      pool = add(pool, neg(due)); // credits beyond the charges of a statement are available for the next ones
      return { applied: ZERO, pending: ZERO };
    }
    const applied = cents(Math.min(pool, due));
    pool = cents(pool - applied);
    return { applied, pending: cents(due - applied) };
  };

  const opening = apply(card.openingBalance < 0 ? neg(card.openingBalance) : ZERO);

  const periods: PeriodDue[] = [...byEnd.keys()].sort().map((end) => {
    const list = byEnd.get(end)!;
    const due = sum(list.map((i) => (i.kind === 'credit' ? neg(i.amount) : i.amount)));
    const { applied, pending } = apply(due);
    const period = periodByEnd(end, cfg);
    return {
      period,
      status: periodStatus(period, today),
      items: list,
      due,
      shared: tagSum(list, 'shared'),
      mine: tagSum(list, 'mine'),
      untagged: tagSum(list, undefined),
      applied,
      pending,
    };
  });

  const owed = cents(opening.pending + periods.reduce((s, p) => s + p.pending, 0) - pool);
  return { periods, openingPending: opening.pending, advance: pool, owed };
}
