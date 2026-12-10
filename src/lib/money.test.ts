import { describe, expect, it } from 'vitest';
import { ZERO, add, cents, formatAmount, neg, parseAmount, sub, sum } from './money';

describe('cents', () => {
  it('accepts integers and rejects fractions / NaN / unsafe values', () => {
    expect(cents(12345)).toBe(12345);
    expect(() => cents(10.5)).toThrow(RangeError);
    expect(() => cents(NaN)).toThrow(RangeError);
    expect(() => cents(Number.MAX_SAFE_INTEGER + 2)).toThrow(RangeError);
  });
});

describe('arithmetic', () => {
  it('is exact where floats are not (0.10 + 0.20 = 0.30)', () => {
    expect(add(cents(10), cents(20))).toBe(cents(30));
    expect(sum([cents(10), cents(20), cents(1)])).toBe(cents(31));
  });
  it('subtracts, negates and has no negative zero', () => {
    expect(sub(cents(100), cents(250))).toBe(cents(-150));
    expect(neg(cents(500))).toBe(cents(-500));
    expect(Object.is(neg(ZERO), 0)).toBe(true);
    expect(sum([])).toBe(ZERO);
  });
});

describe('parseAmount', () => {
  it.each([
    ['1200', 120000],
    ['1,200', 120000],
    ['1,234.56', 123456],
    ['$ 80', 8000],
    ['$80.5', 8050],
    ['.5', 50],
    ['0.05', 5],
    ['-50.25', -5025],
    ['  42  ', 4200],
    ['1,000,000', 100000000],
    ['-$50.25', -5025],
    ['$-50.25', -5025],
  ])('parses %s', (text, expected) => {
    expect(parseAmount(text)).toBe(expected);
  });

  it.each(['', '  ', 'abc', '1.234', '12,34', '1,2345', '--5', '5-', '1..5', '$', '-', '.', '1,000,00', '$--5', '-$-5'])(
    'rejects %j',
    (text) => {
      expect(parseAmount(text)).toBeNull();
    },
  );

  it('rejects values beyond the safe integer range', () => {
    expect(parseAmount('99999999999999999999')).toBeNull();
  });
});

describe('formatAmount', () => {
  it.each([
    [0, '$0.00'],
    [5, '$0.05'],
    [8000, '$80.00'],
    [123456, '$1,234.56'],
    [100000000, '$1,000,000.00'],
    [-5025, '-$50.25'],
  ])('formats %d as %s', (value, expected) => {
    expect(formatAmount(cents(value))).toBe(expected);
  });

  it('supports plus sign and compact whole amounts', () => {
    expect(formatAmount(cents(150000), { plus: true })).toBe('+$1,500.00');
    expect(formatAmount(cents(-18000), { plus: true })).toBe('-$180.00');
    expect(formatAmount(ZERO, { plus: true })).toBe('$0.00');
    expect(formatAmount(cents(150000), { compact: true })).toBe('$1,500');
    expect(formatAmount(cents(150050), { compact: true })).toBe('$1,500.50');
  });

  it('round-trips parse(format(x)) for a spread of values', () => {
    for (const v of [0, 1, 99, 100, 101, 99999, 100000, 123456789, -1, -123456789]) {
      expect(parseAmount(formatAmount(cents(v)))).toBe(v);
    }
  });
});
