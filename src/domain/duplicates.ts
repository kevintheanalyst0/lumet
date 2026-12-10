// A guard against registering the same event twice: same amount, same day and a shared account with a movement that
// already exists. Opposite pairs (income/expense, loan/repayment) are legitimate and never flagged.
import type { Cents } from '../lib/money';
import type { ISODate } from '../lib/date';
import type { Movement, MovementType } from './types';

export interface Candidate {
  type: MovementType;
  accountId: string;
  toAccountId?: string | undefined;
  amount: Cents;
  date: ISODate;
}

const OPPOSITE: Partial<Record<MovementType, MovementType>> = { income: 'expense', expense: 'income', loan: 'repayment', repayment: 'loan' };

export function findDuplicate(movements: readonly Movement[], c: Candidate, ignoreId?: string): Movement | undefined {
  const mine = new Set([c.accountId, ...(c.toAccountId ? [c.toAccountId] : [])]);
  return movements.find((m) => {
    if (m.id === ignoreId || m.amount !== c.amount || m.date !== c.date) return false;
    if (OPPOSITE[c.type] === m.type) return false;
    return mine.has(m.accountId) || (m.toAccountId !== undefined && mine.has(m.toAccountId));
  });
}
