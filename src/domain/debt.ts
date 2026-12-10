// The user handles own and shared money as two separate things: the card debt is never one figure on screen. This is
// the one place that divides it. Pure functions.
import type { ISODate } from '../lib/date';
import { ZERO, add, sum, type Cents } from '../lib/money';
import { cardDues, type CardDues, type PeriodDue } from './dues';
import type { CutConfig } from './periods';
import { sharedLedger } from './shared';
import { splitPending, type PendingSplit } from './split';
import type { Account, Movement } from './types';

export interface CardSplit {
  dues: CardDues;
  /** What one statement still asks, divided. */
  of(period: PeriodDue): PendingSplit;
  /** The same for several statements together. */
  sumOf(periods: readonly PeriodDue[]): PendingSplit;
  /** Everything still owed on the card, divided. */
  all: PendingSplit;
}

export function cardSplit(card: Account, accounts: readonly Account[], movements: readonly Movement[], cfg: CutConfig, today: ISODate): CardSplit {
  const dues = cardDues(card, movements, cfg, today);
  const shared = sharedLedger(accounts, movements, cfg, today);
  const of = (p: PeriodDue): PendingSplit =>
    splitPending({ pending: p.pending, ownTotal: add(p.mine, p.untagged), sharedTotal: p.shared, sharedToReceive: shared.periods.find((x) => x.period.end === p.period.end)?.pending ?? ZERO });
  const sumOf = (periods: readonly PeriodDue[]): PendingSplit => {
    const parts = periods.map(of);
    return { own: sum(parts.map((p) => p.own)), shared: sum(parts.map((p) => p.shared)) };
  };
  return { dues, of, sumOf, all: sumOf(dues.periods.filter((p) => p.pending > 0)) };
}
