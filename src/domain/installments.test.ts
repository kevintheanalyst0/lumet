import { describe, expect, it } from 'vitest';
import { cents } from '../lib/money';
import { firstChargeOptions, installmentSchedule, splitAmount } from './installments';

describe('splitAmount', () => {
  it('rounds each share UP to the peso and the last payment takes the difference (as Mexican card issuers do)', () => {
    // Seen on a real statement: 4,143.32 in 6 -> first payment 691.00, 3,452.32 still to pay = 4 x 691.00 + 688.32.
    const parts = splitAmount(cents(414332), 6);
    expect(parts).toEqual([69100, 69100, 69100, 69100, 69100, 68832]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(414332);
    expect(parts.slice(1).reduce((a, b) => a + b, 0)).toBe(345232);
  });
  it('divides evenly when it can and handles tiny totals', () => {
    expect(splitAmount(cents(120000), 12).every((p) => p === 10000)).toBe(true);
    expect(splitAmount(cents(5), 3)).toEqual([1, 1, 3]); // too small to round to pesos: equal centavos
    expect(splitAmount(cents(1000), 1)).toEqual([1000]);
  });
  it('always sums to the total', () => {
    for (const [t, n] of [[999999, 7], [1, 2], [100, 24], [414332, 18]] as const) {
      expect(splitAmount(cents(t), n).reduce((a, b) => a + b, 0)).toBe(t);
    }
  });
});

describe('installmentSchedule', () => {
  it('is empty without a plan', () => {
    expect(installmentSchedule({ amount: cents(1000) })).toEqual([]);
  });
  it('lists one payment per statement starting at the first charge', () => {
    const s = installmentSchedule({ amount: cents(414332), installments: { count: 6, firstCharge: '2026-11-10' } });
    expect(s.map((i) => i.date)).toEqual(['2026-11-10', '2026-12-10', '2027-01-10', '2027-02-10', '2027-03-10', '2027-04-10']);
    expect(s.map((i) => `${i.index}/${i.of}`)).toEqual(['1/6', '2/6', '3/6', '4/6', '5/6', '6/6']);
    expect(s.reduce((a, i) => a + i.amount, 0)).toBe(414332);
  });
  it('never drifts when the cut day is 31', () => {
    const s = installmentSchedule({ amount: cents(4000), installments: { count: 4, firstCharge: '2027-01-31' } });
    expect(s.map((i) => i.date)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  });
});

describe('firstChargeOptions', () => {
  it('offers the statement that carries the purchase, or the next one', () => {
    expect(firstChargeOptions('2026-10-14', 10)).toEqual(['2026-11-10', '2026-12-10']);
    expect(firstChargeOptions('2026-10-05', 10)).toEqual(['2026-10-10', '2026-11-10']);
    expect(firstChargeOptions('2026-10-10', 10)).toEqual(['2026-10-10', '2026-11-10']);
  });
});
