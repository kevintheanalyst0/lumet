// Cuadre: compare the balance the bank shows with what the app computes. Pure functions (ADR-0002: a cuadre never
// changes existing amounts; the optional adjustment is an ordinary movement).
import type { Entity } from '../data/schema';
import type { ISODate } from '../lib/date';
import { cents, formatAmount, neg, type Cents } from '../lib/money';
import type { Account, Movement } from './types';

export type CuadreStatus = 'match' | 'more' | 'less';

export interface CuadreResult {
  /** What the app says: balance for debit/cash, amount owed for a card. */
  app: Cents;
  bank: Cents;
  /** bank - app. Positive: the bank value is higher than the app's. */
  diff: Cents;
  status: CuadreStatus;
}

export const ADJUSTMENT_NOTE = 'Diferencia sin identificar';

export function appValue(account: Pick<Account, 'kind'>, balance: Cents): Cents {
  return account.kind === 'credit' ? neg(balance) : balance;
}

export function compareBalance(account: Pick<Account, 'kind'>, balance: Cents, bank: Cents): CuadreResult {
  const app = appValue(account, balance);
  const diff = cents(bank - app);
  return { app, bank, diff, status: diff === 0 ? 'match' : diff > 0 ? 'more' : 'less' };
}

export function explain(account: Pick<Account, 'kind'>, r: CuadreResult): string {
  if (r.status === 'match') return 'Cuadra: la app y el banco dicen lo mismo.';
  const x = formatAmount(cents(Math.abs(r.diff)));
  if (account.kind === 'credit') {
    return r.status === 'more'
      ? `El banco dice que debes ${x} más que la app. Falta registrar un cargo.`
      : `El banco dice que debes ${x} menos que la app. Falta registrar un pago, o hay un cargo de más.`;
  }
  return r.status === 'more'
    ? `El banco tiene ${x} más que la app. Falta registrar un ingreso, o hay un gasto de más.`
    : `El banco tiene ${x} menos que la app. Falta registrar un gasto, o hay un ingreso de más.`;
}

export type AdjustmentDraft = Pick<Movement, 'type' | 'accountId' | 'amount' | 'date' | 'note'> & { tag?: 'mine' };

/** The one movement that makes the app agree with the bank; undefined when it already does. */
export function adjustmentFor(account: Pick<Account, 'id' | 'kind'>, r: CuadreResult, date: ISODate): AdjustmentDraft | undefined {
  if (r.status === 'match') return undefined;
  const amount = cents(Math.abs(r.diff));
  // Debit/cash: higher bank = money came in. Card: higher debt = a charge; lower debt = a credit/payment.
  const raises = account.kind === 'credit' ? r.status === 'more' : r.status === 'less';
  const type = account.kind === 'credit' ? (raises ? 'expense' : 'income') : raises ? 'expense' : 'income';
  return { type, accountId: account.id, amount, date, note: ADJUSTMENT_NOTE, ...(type === 'expense' && account.kind !== 'cash' ? { tag: 'mine' as const } : {}) };
}

export interface CuadreCheck extends Entity {
  /** `cuadre:<accountId>` */
  id: string;
  accountId: string;
  /** When the check was saved (ISO datetime). */
  at: string;
  bank: number;
  /** Difference left after the check (0 when it matched or was adjusted). */
  diff: number;
}

export const checkId = (accountId: string): string => `cuadre:${accountId}`;
