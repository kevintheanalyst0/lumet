import { describe, expect, it } from 'vitest';
import { addDays, formatDay, fromISODate, isValidISODate, toISODate } from './date';

describe('date helpers', () => {
  it('formats local dates without UTC drift', () => {
    expect(toISODate(new Date(2026, 9, 27, 23, 59))).toBe('2026-10-27');
    expect(toISODate(new Date(2026, 0, 1, 0, 0))).toBe('2026-01-01');
  });
  it('validates real calendar dates only', () => {
    expect(isValidISODate('2026-02-28')).toBe(true);
    expect(isValidISODate('2028-02-29')).toBe(true);
    expect(isValidISODate('2026-02-29')).toBe(false);
    expect(isValidISODate('2026-13-01')).toBe(false);
    expect(isValidISODate('2026-1-1')).toBe(false);
    expect(isValidISODate('nope')).toBe(false);
  });
  it('round-trips and adds days across month and year ends', () => {
    expect(toISODate(fromISODate('2026-10-27'))).toBe('2026-10-27');
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });
  it('labels today and yesterday', () => {
    expect(formatDay('2026-10-27', '2026-10-27')).toBe('Hoy');
    expect(formatDay('2026-10-26', '2026-10-27')).toBe('Ayer');
    expect(formatDay('2026-10-20', '2026-10-27')).toMatch(/20/);
  });
});
