// Money lent to someone who pays it back later (any time, in parts, cash or transfer). Tracked apart from the
// credit-card flow, which has fixed dates. Each loan ledger is with one person.
import { ZERO, add, neg, type Cents } from '../lib/money';
import { compareMovements } from './balance';
import type { Movement } from './types';

export const isLoanMovement = (m: Pick<Movement, 'type'>): boolean => m.type === 'loan' || m.type === 'repayment';

export interface LoanRow {
  movement: Movement;
  /** Effect on what is owed: a loan raises it, a repayment lowers it. */
  delta: Cents;
  /** What is owed right after this movement. Negative means more was paid back than lent. */
  owedAfter: Cents;
}

/** Chronological rows with the running amount owed. Callers reverse for newest-first display. */
export function loanLedger(movements: readonly Movement[]): LoanRow[] {
  let owed: Cents = ZERO;
  return movements
    .filter(isLoanMovement)
    .sort(compareMovements)
    .map((movement) => {
      const delta = movement.type === 'loan' ? movement.amount : neg(movement.amount);
      owed = add(owed, delta);
      return { movement, delta, owedAfter: owed };
    });
}

export function owedToMe(movements: readonly Movement[]): Cents {
  return loanLedger(movements).at(-1)?.owedAfter ?? ZERO;
}

/** Plain-text statement to paste into a chat: what was lent, what came back, what is still owed. */
export function statementText(rows: readonly LoanRow[], fmt: { date: (iso: string) => string; money: (c: Cents) => string }, today: string): string {
  const lines = [`Estado de préstamos al ${fmt.date(today)}`, ''];
  for (const r of rows) {
    const m = r.movement;
    const what = m.type === 'loan' ? 'Préstamo' : 'Pago recibido';
    const note = m.note ? ` · ${m.note}` : '';
    lines.push(`${fmt.date(m.date)} · ${what}${note}: ${fmt.money(m.amount)}`);
  }
  const owed = rows.at(-1)?.owedAfter ?? ZERO;
  lines.push('', owed < 0 ? `A tu favor: ${fmt.money(neg(owed))}` : `Total que se debe: ${fmt.money(owed)}`);
  return lines.join('\n');
}
