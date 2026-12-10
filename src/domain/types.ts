import type { Cents } from '../lib/money';
import type { ISODate } from '../lib/date';
import type { Entity } from '../data/schema';

export type AccountKind = 'debit' | 'credit' | 'cash';

export interface Account extends Entity {
  name: string;
  kind: AccountKind;
  /**
   * Balance before the first movement. For a credit account this is what is owed today, entered as a
   * negative number (debt). Always edited together with its meaning; never the current balance.
   */
  openingBalance: Cents;
  sortOrder: number;
  archived?: boolean;
}

/**
 * `loan`: money lent (leaves a debit/cash account, someone owes it back). `repayment`: money coming back.
 * `reimbursement`: money received to cover shared spending (card or debit expenses tagged shared). It raises the
 * account it lands in but is NOT income and is excluded from "what I really spent" (ADR-0003).
 * None of these is spending or income. Every `switch` over this is exhaustive on purpose.
 */
export type MovementType = 'expense' | 'income' | 'transfer' | 'loan' | 'repayment' | 'reimbursement';

/** Expense tag for card spending: shared with someone else vs. the user's own. Display names live in Settings. */
export type ExpenseTag = 'shared' | 'mine';

/** Pay-in-installments plan (meses sin intereses). The whole purchase counts as debt on its date; only the monthly share is due each period. */
export interface Installments {
  /** Number of monthly payments. */
  count: number;
  /** Cut date of the statement that carries the first payment; the rest follow month by month. */
  firstCharge: ISODate;
}

export interface Movement extends Entity {
  type: MovementType;
  /** Source account (the only account for expense/income). */
  accountId: string;
  /** Destination account, transfers only. */
  toAccountId?: string;
  /** Always positive; the type decides the direction. */
  amount: Cents;
  date: ISODate;
  /** Position inside the same date (ascending). Reorderable. */
  order: number;
  categoryId?: string;
  note?: string;
  /** Only on expenses charged to a credit or debit account. */
  tag?: ExpenseTag;
  /** Only on expenses charged to a credit account. */
  installments?: Installments;
  createdAt: string;
}

export type CategoryKind = 'expense' | 'income';

export interface Category extends Entity {
  name: string;
  kind: CategoryKind;
  sortOrder: number;
}

export const ACCOUNT_KIND_LABEL: Record<AccountKind, string> = {
  debit: 'Débito',
  credit: 'Crédito',
  cash: 'Efectivo',
};

export function assertNever(x: never): never {
  throw new Error(`Unhandled case: ${String(x)}`);
}
