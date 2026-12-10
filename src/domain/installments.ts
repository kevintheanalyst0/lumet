// "Meses sin intereses": the whole purchase is debt on its date, but each statement only asks for one monthly share.
import { addMonthsKeepDay, type ISODate } from '../lib/date';
import { cents, type Cents } from '../lib/money';
import { periodEndFor, nextPeriodEnd } from './periods';
import type { Movement } from './types';

export const INSTALLMENT_COUNTS = [3, 6, 9, 12, 18, 24] as const;
export const MAX_INSTALLMENTS = 48;

export interface Installment {
  /** 1-based position. */
  index: number;
  of: number;
  /** Cut date of the statement carrying this payment. */
  date: ISODate;
  amount: Cents;
}

/**
 * Splits exactly. The issuer rounds each monthly share UP to the whole peso and the last payment takes the difference
 * (seen on a real statement: 4,143.32 in 6 -> 691.00 x 5 and 688.32 at the end). When that cannot work (tiny
 * totals) it falls back to equal centavos with the leftover on the last payment.
 */
export function splitAmount(total: Cents, count: number): Cents[] {
  const share = Math.ceil(total / count / 100) * 100;
  if (count > 1 && share * (count - 1) < total) {
    return Array.from({ length: count }, (_, i) => cents(i === count - 1 ? total - share * (count - 1) : share));
  }
  if (count === 1) return [cents(total)];
  const base = Math.floor(total / count);
  const rest = total - base * count;
  return Array.from({ length: count }, (_, i) => cents(i === count - 1 ? base + rest : base));
}

export function installmentSchedule(m: Pick<Movement, 'amount' | 'installments'>): Installment[] {
  const plan = m.installments;
  if (!plan) return [];
  const day = Number(plan.firstCharge.slice(8, 10));
  return splitAmount(m.amount, plan.count).map((amount, i) => ({
    index: i + 1,
    of: plan.count,
    date: addMonthsKeepDay(plan.firstCharge, i, day),
    amount,
  }));
}

/** The two statements where the first payment can reasonably land: the one carrying the purchase, or the next. */
export function firstChargeOptions(purchaseDate: ISODate, cutDay: number): [ISODate, ISODate] {
  const first = periodEndFor(purchaseDate, cutDay);
  return [first, nextPeriodEnd(first, cutDay)];
}
