// Calendar dates are plain "YYYY-MM-DD" strings in the device's local time (a purchase made "today" is today
// for the user, whatever UTC says). Never mix them with Date math outside this module.

export type ISODate = string;

export function toISODate(d: Date): ISODate {
  const y = String(d.getFullYear()).padStart(4, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isValidISODate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d;
}

export function fromISODate(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

export function addDays(s: ISODate, days: number): ISODate {
  const d = fromISODate(s);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

/** "Hoy", "Ayer" or e.g. "lun, 27 oct". */
export function formatDay(s: ISODate, today: ISODate): string {
  if (s === today) return 'Hoy';
  if (s === addDays(today, -1)) return 'Ayer';
  return fromISODate(s).toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function daysInMonth(year: number, month0: number): number {
  return new Date(year, month0 + 1, 0).getDate();
}

/** Date in a given month, clamping the day to the month length (31 -> 28/29/30). `month0` may overflow (12 = January next year). */
export function clampedDate(year: number, month0: number, day: number): ISODate {
  const first = new Date(year, month0, 1);
  const y = first.getFullYear();
  const m = first.getMonth();
  return toISODate(new Date(y, m, Math.min(day, daysInMonth(y, m))));
}

/** Same day of the month `n` months later (day clamped, and never drifting: it always starts from `day`). */
export function addMonthsKeepDay(s: ISODate, n: number, day?: number): ISODate {
  const d = fromISODate(s);
  return clampedDate(d.getFullYear(), d.getMonth() + n, day ?? d.getDate());
}
