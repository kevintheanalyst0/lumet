import { describe, expect, it } from 'vitest';
import { isCutDate, nextPeriodEnd, periodByEnd, periodEndFor, periodOf, periodStatus } from './periods';

const cfg = { cutDay: 10, payDay: 30 };

describe('periodEndFor (cut day 10)', () => {
  it.each([
    ['2026-10-10', '2026-10-10'], // the cut day itself still belongs to the statement that closes that day
    ['2026-10-11', '2026-11-10'],
    ['2026-09-11', '2026-10-10'],
    ['2026-10-01', '2026-10-10'],
    ['2026-12-31', '2027-01-10'],
    ['2026-01-05', '2026-01-10'],
  ])('%s closes on %s', (date, end) => {
    expect(periodEndFor(date, 10)).toBe(end);
  });
});

describe('periodByEnd', () => {
  it('runs from the day after the previous cut and is paid on the pay day of the same month', () => {
    expect(periodByEnd('2026-10-10', cfg)).toEqual({ start: '2026-09-11', end: '2026-10-10', due: '2026-10-30' });
    expect(periodByEnd('2026-11-10', cfg)).toEqual({ start: '2026-10-11', end: '2026-11-10', due: '2026-11-30' });
    expect(periodByEnd('2027-01-10', cfg)).toEqual({ start: '2026-12-11', end: '2027-01-10', due: '2027-01-30' });
  });
  it('clamps a pay day the month does not have (Feb 30 -> Feb 28)', () => {
    expect(periodByEnd('2027-02-10', cfg).due).toBe('2027-02-28');
    expect(periodByEnd('2028-02-10', cfg).due).toBe('2028-02-29');
  });
  it('pays the month after when the pay day is not after the cut day', () => {
    expect(periodByEnd('2026-10-20', { cutDay: 20, payDay: 5 }).due).toBe('2026-11-05');
    expect(periodByEnd('2026-10-10', { cutDay: 10, payDay: 10 }).due).toBe('2026-11-10');
  });
  it('handles a cut day the month lacks (31 -> last day) without gaps or overlaps', () => {
    const feb = periodByEnd(periodEndFor('2027-02-15', 31), { cutDay: 31, payDay: 15 });
    expect(feb).toEqual({ start: '2027-02-01', end: '2027-02-28', due: '2027-03-15' });
    const mar = periodByEnd(nextPeriodEnd('2027-02-28', 31), { cutDay: 31, payDay: 15 });
    expect(mar.start).toBe('2027-03-01');
    expect(mar.end).toBe('2027-03-31');
  });
  it('consecutive periods tile the calendar with no gap or overlap', () => {
    let end = '2026-01-10';
    for (let i = 0; i < 30; i++) {
      const next = nextPeriodEnd(end, 10);
      const a = periodByEnd(end, cfg);
      const b = periodByEnd(next, cfg);
      expect(periodEndFor(b.start, 10)).toBe(next);
      expect(periodEndFor(a.end, 10)).toBe(end);
      expect(periodEndFor(new Date(new Date(b.start + 'T00:00:00').getTime() - 86400000).toISOString().slice(0, 10), 10)).toBe(end);
      end = next;
    }
  });
});

describe('helpers', () => {
  it('isCutDate', () => {
    expect(isCutDate('2026-11-10', 10)).toBe(true);
    expect(isCutDate('2026-11-11', 10)).toBe(false);
    expect(isCutDate('2027-02-28', 31)).toBe(true);
  });
  it('periodOf and status relative to today', () => {
    const p = periodOf('2026-10-14', cfg);
    expect(p.end).toBe('2026-11-10');
    expect(periodStatus(p, '2026-10-27')).toBe('open');
    expect(periodStatus(p, '2026-11-11')).toBe('closed');
    expect(periodStatus(p, '2026-10-10')).toBe('future');
    expect(periodStatus(p, '2026-11-10')).toBe('open'); // the cut day is the last day of the period
  });
});

describe('which payment date a charge falls on', () => {
  it('a charge on the cut day is paid that month; the next day is paid a month later', () => {
    expect(periodOf('2026-11-10', cfg).due).toBe('2026-11-30');
    expect(periodOf('2026-11-11', cfg).due).toBe('2026-12-30');
  });
});
