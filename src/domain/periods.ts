// Credit-card statement periods. A period is named by its cut date: it covers the day after the previous cut
// up to and including the cut date, and is due on the pay day. Single source of truth for these dates.
import { addDays, clampedDate, fromISODate, type ISODate } from '../lib/date';

export interface CutConfig {
  /** Day of the month the statement closes. */
  cutDay: number;
  /** Day of the month the statement is paid. */
  payDay: number;
}

export interface Period {
  start: ISODate;
  /** The cut date; identifies the period. */
  end: ISODate;
  due: ISODate;
}

export type PeriodStatus = 'closed' | 'open' | 'future';

const parts = (s: ISODate): [number, number, number] => {
  const d = fromISODate(s);
  return [d.getFullYear(), d.getMonth(), d.getDate()];
};

/** The cut date that falls in the given month (day clamped to the month length). */
export function cutDateIn(year: number, month0: number, cutDay: number): ISODate {
  return clampedDate(year, month0, cutDay);
}

export function isCutDate(date: ISODate, cutDay: number): boolean {
  const [y, m] = parts(date);
  return date === cutDateIn(y, m, cutDay);
}

/** Cut date of the statement that carries a charge made on `date`. */
export function periodEndFor(date: ISODate, cutDay: number): ISODate {
  const [y, m] = parts(date);
  const thisMonth = cutDateIn(y, m, cutDay);
  return date <= thisMonth ? thisMonth : cutDateIn(y, m + 1, cutDay);
}

export function nextPeriodEnd(end: ISODate, cutDay: number): ISODate {
  const [y, m] = parts(end);
  return cutDateIn(y, m + 1, cutDay);
}

export function periodByEnd(end: ISODate, cfg: CutConfig): Period {
  const [y, m] = parts(end);
  const previousCut = cutDateIn(y, m - 1, cfg.cutDay);
  // Paid later in the same month when the pay day is after the cut day, otherwise the month after.
  const due = clampedDate(y, cfg.payDay > cfg.cutDay ? m : m + 1, cfg.payDay);
  return { start: addDays(previousCut, 1), end, due };
}

export function periodOf(date: ISODate, cfg: CutConfig): Period {
  return periodByEnd(periodEndFor(date, cfg.cutDay), cfg);
}

export function periodStatus(p: Period, today: ISODate): PeriodStatus {
  if (today > p.end) return 'closed';
  return today >= p.start ? 'open' : 'future';
}
