// The user's monthly expected expenses, ticked off inside a statement period once a matching movement exists.
// Pure functions. Nothing is stored: the tick is derived from the movements every time.
import { addDays, clampedDate, fromISODate, type ISODate } from '../lib/date';
import { ZERO, cents, sum, type Cents } from '../lib/money';
import type { Upcoming } from '../data/settings';
import { nextPeriodEnd, periodByEnd, periodEndFor, type CutConfig, type Period } from './periods';
import type { Account, Movement } from './types';

export interface Expected {
  item: Upcoming;
  /** When it should fall inside the period; omitted when the item has no day. */
  date?: ISODate;
  /** The movement that covers it, when one was registered in the period. */
  movement?: Movement;
}

export interface ExpectedStatus {
  rows: Expected[];
  total: Cents;
  /** Of `total`, what has no movement yet. */
  pending: Cents;
}

/** How many statements after the one in progress show what is expected. */
export const PROJECTION_AHEAD = 6;

/** Cut dates that can show expected charges: the statement in progress and the next ones. */
export function projectionEnds(today: ISODate, cfg: CutConfig): ISODate[] {
  const ends = [periodEndFor(today, cfg.cutDay)];
  for (let i = 0; i < PROJECTION_AHEAD; i++) ends.push(nextPeriodEnd(ends.at(-1)!, cfg.cutDay));
  return ends;
}

/**
 * What the card is still expected to charge on the statement cut on `end`: the card items with no movement yet.
 * Planning only: it never touches balances or debt. A registered charge (either way of paying) removes its item.
 */
export function projectedCharges(items: readonly Upcoming[], accounts: readonly Account[], movements: readonly Movement[], cfg: CutConfig, today: ISODate, end: ISODate): { rows: Expected[]; total: Cents } {
  if (!projectionEnds(today, cfg).includes(end)) return { rows: [], total: ZERO };
  const rows = expectedStatus(items, accounts, movements, periodByEnd(end, cfg)).rows.filter((r) => !r.movement && r.item.via === 'card');
  return { rows, total: sum(rows.map((r) => cents(r.item.amount))) };
}

/** The date with that day of the month inside the period (days are clamped to short months). */
export function dayInPeriod(day: number, period: Period): ISODate {
  const start = fromISODate(period.start);
  for (let offset = 0; offset <= 1; offset++) {
    const candidate = clampedDate(start.getFullYear(), start.getMonth() + offset, day);
    if (candidate >= period.start && candidate <= period.end) return candidate;
  }
  // A day that the period skips (clamping around a short month): show it on the cut date.
  return addDays(period.end, 0);
}

const plain = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

/**
 * A movement covers an item when it is the user's own spending (not shared) in the period, on a debit or credit account,
 * and either has the same amount or its note names the item. The expected way of paying wins, but the other one counts
 * too (an expense can move from debit to the card at any time). One movement covers one item only.
 */
export function expectedStatus(items: readonly Upcoming[], accounts: readonly Account[], movements: readonly Movement[], period: Period): ExpectedStatus {
  const kindOf = new Map(accounts.map((a) => [a.id, a.kind]));
  const candidates = movements.filter(
    (m) => m.type === 'expense' && m.tag !== 'shared' && !m.installments && m.date >= period.start && m.date <= period.end && (kindOf.get(m.accountId) === 'debit' || kindOf.get(m.accountId) === 'credit'),
  );
  const used = new Set<string>();
  const found = new Map<string, Movement>();
  const via = (item: Upcoming) => (item.via === 'card' ? 'credit' : 'debit');
  const named = (item: Upcoming, m: Movement) => plain(m.note ?? '').includes(plain(item.name));
  // Strongest evidence first, so a weak match never takes the movement another item names exactly.
  const passes: ((item: Upcoming, m: Movement) => boolean)[] = [
    (item, m) => m.amount === item.amount && named(item, m),
    (item, m) => named(item, m),
    (item, m) => m.amount === item.amount && kindOf.get(m.accountId) === via(item),
    (item, m) => m.amount === item.amount,
  ];
  for (const matches of passes) {
    for (const item of items) {
      if (found.has(item.id)) continue;
      const hit = candidates.find((m) => !used.has(m.id) && matches(item, m));
      if (hit) { used.add(hit.id); found.set(item.id, hit); }
    }
  }
  const rows: Expected[] = items.map((item) => {
    const movement = found.get(item.id);
    return { item, ...(item.day ? { date: dayInPeriod(item.day, period) } : {}), ...(movement ? { movement } : {}) };
  });
  rows.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
  return {
    rows,
    total: sum(items.map((i) => cents(i.amount))),
    pending: sum(rows.filter((r) => !r.movement).map((r) => cents(r.item.amount))) || ZERO,
  };
}
