// The ONLY place that turns movements into balances (ADR-0002). Pure functions, no storage, no UI.
import { ZERO, add, neg, sum, type Cents } from '../lib/money';
import { assertNever, type Account, type Movement } from './types';

/** Signed effect of one movement on one account. */
export function effectOn(accountId: string, m: Movement): Cents {
  switch (m.type) {
    case 'expense':
      return m.accountId === accountId ? neg(m.amount) : ZERO;
    case 'income':
      return m.accountId === accountId ? m.amount : ZERO;
    case 'transfer':
      if (m.accountId === accountId) return neg(m.amount);
      return m.toAccountId === accountId ? m.amount : ZERO;
    case 'loan':
      return m.accountId === accountId ? neg(m.amount) : ZERO;
    case 'repayment':
    case 'reimbursement':
      return m.accountId === accountId ? m.amount : ZERO;
    default:
      return assertNever(m.type);
  }
}

export function touches(accountId: string, m: Movement): boolean {
  return m.accountId === accountId || m.toAccountId === accountId;
}

/** Chronological order: date, then position inside the day, then id (stable and deterministic). */
export function compareMovements(a: Movement, b: Movement): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.order !== b.order) return a.order - b.order;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface LedgerRow {
  movement: Movement;
  /** Effect on this account (negative = money out). */
  delta: Cents;
  /** Balance right after this movement. */
  balanceAfter: Cents;
}

/** Chronological rows with the running balance. Callers reverse for newest-first display. */
export function ledger(account: Account, movements: readonly Movement[]): LedgerRow[] {
  let balance: Cents = account.openingBalance;
  return movements
    .filter((m) => touches(account.id, m))
    .sort(compareMovements)
    .map((movement) => {
      const delta = effectOn(account.id, movement);
      balance = add(balance, delta);
      return { movement, delta, balanceAfter: balance };
    });
}

/** Current balance of every account in a single pass. */
export function balances(accounts: readonly Account[], movements: readonly Movement[]): Map<string, Cents> {
  const out = new Map<string, Cents>(accounts.map((a) => [a.id, a.openingBalance]));
  for (const m of movements) {
    const from = out.get(m.accountId);
    if (from !== undefined) out.set(m.accountId, add(from, effectOn(m.accountId, m)));
    if (m.toAccountId !== undefined) {
      const to = out.get(m.toAccountId);
      if (to !== undefined) out.set(m.toAccountId, add(to, effectOn(m.toAccountId, m)));
    }
  }
  return out;
}

export interface Totals {
  /** Debit + cash. */
  have: Cents;
  /** Net amount owed on credit accounts (positive = debt; negative = in the user's favor). */
  owed: Cents;
}

/** Kept separate on purpose: mixing "what I have" with "what I owe" is the confusion this app exists to remove. */
export function totals(accounts: readonly Account[], bal: ReadonlyMap<string, Cents>): Totals {
  const live = accounts.filter((a) => !a.archived);
  const of = (kind: Account['kind'][]) => live.filter((a) => kind.includes(a.kind)).map((a) => bal.get(a.id) ?? ZERO);
  return { have: sum(of(['debit', 'cash'])), owed: neg(sum(of(['credit']))) };
}

/**
 * Swaps the in-day position of a movement with its neighbour on the same account and date.
 * Returns only the movements that changed (empty when there is no neighbour in that direction).
 */
export function reorder(movements: readonly Movement[], accountId: string, id: string, dir: 'up' | 'down'): Movement[] {
  const target = movements.find((m) => m.id === id);
  if (!target) return [];
  const day = movements.filter((m) => m.date === target.date && touches(accountId, m)).sort(compareMovements);
  const i = day.findIndex((m) => m.id === id);
  const j = dir === 'up' ? i - 1 : i + 1;
  const other = day[j];
  if (i < 0 || !other) return [];
  // If two movements share the same order value, spread them so the swap is meaningful.
  const [a, b] = [target, other];
  if (a.order === b.order) {
    return dir === 'up' ? [{ ...a, order: b.order - 1 }] : [{ ...a, order: b.order + 1 }];
  }
  return [
    { ...a, order: b.order },
    { ...b, order: a.order },
  ];
}

/** Position for a new movement: last of its date. */
export function nextOrder(movements: readonly Movement[], date: string): number {
  let max = 0;
  for (const m of movements) if (m.date === date && m.order > max) max = m.order;
  return max + 1;
}
