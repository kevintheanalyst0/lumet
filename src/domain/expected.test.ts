import { describe, expect, it } from 'vitest';
import type { Upcoming } from '../data/settings';
import { cents } from '../lib/money';
import { dayInPeriod, expectedStatus, projectedCharges, projectionEnds } from './expected';
import { periodOf } from './periods';
import type { Account, Movement } from './types';

const cfg = { cutDay: 10, payDay: 30 };
const period = periodOf('2026-03-20', cfg); // 11 Mar - 10 Apr
const accounts: Account[] = [
  { id: 'c', name: 'Tarjeta', kind: 'credit', openingBalance: cents(0), sortOrder: 1 },
  { id: 'd', name: 'Débito', kind: 'debit', openingBalance: cents(0), sortOrder: 2 },
  { id: 'e', name: 'Efectivo', kind: 'cash', openingBalance: cents(0), sortOrder: 3 },
];
const items: Upcoming[] = [
  { id: 'a', name: 'Servicio A', amount: 10000, day: 1, via: 'card' },
  { id: 'b', name: 'Servicio B', amount: 15000, day: 15, via: 'card' },
  { id: 'x', name: 'Servicio X', amount: 8000, via: 'debit' },
];
let n = 0;
const spend = (accountId: string, amount: number, date: string, more: Partial<Movement> = {}): Movement => ({ id: `m${++n}`, order: n, createdAt: '2026-01-01T00:00:00Z', type: 'expense', accountId, amount: cents(amount), date, tag: 'mine', ...more });

describe('expected expenses', () => {
  it('places each day inside the period, whichever month it falls in', () => {
    expect(dayInPeriod(15, period)).toBe('2026-03-15');
    expect(dayInPeriod(1, period)).toBe('2026-04-01');
    expect(dayInPeriod(31, periodOf('2026-02-20', cfg))).toBe('2026-02-28');
  });

  it('with nothing registered everything is pending, ordered by date with the undated last', () => {
    const s = expectedStatus(items, accounts, [], period);
    expect(s.rows.map((r) => r.item.id)).toEqual(['b', 'a', 'x']);
    expect([s.total, s.pending]).toEqual([cents(33000), cents(33000)]);
  });

  it('ticks by the same amount, also when it was paid the other way, and only inside the period', () => {
    const s = expectedStatus(items, accounts, [spend('d', 15000, '2026-03-16'), spend('c', 10000, '2026-03-09')], period);
    expect(s.rows.filter((r) => r.movement).map((r) => r.item.id)).toEqual(['b']);
    expect(s.pending).toBe(cents(18000));
  });

  it('ticks by name when the price changed', () => {
    const s = expectedStatus(items, accounts, [spend('c', 16900, '2026-03-16', { note: 'servicio b' })], period);
    expect(s.rows.find((r) => r.item.id === 'b')?.movement).toBeDefined();
  });

  it('projects card items on the statement in progress and the next six, never earlier or later', () => {
    const today = '2026-03-20';
    const ends = projectionEnds(today, cfg);
    expect([ends[0], ends[1], ends.length, ends.at(-1)]).toEqual(['2026-04-10', '2026-05-10', 7, '2026-10-10']);
    const next = projectedCharges(items, accounts, [], cfg, today, '2026-05-10');
    expect(next.rows.map((r) => [r.item.id, r.date])).toEqual([['b', '2026-04-15'], ['a', '2026-05-01']]); // the debit item is not on the card
    expect(next.total).toBe(cents(25000));
    expect(projectedCharges(items, accounts, [], cfg, today, '2026-03-10').rows).toEqual([]);
    expect(projectedCharges(items, accounts, [], cfg, today, '2026-11-10').rows).toEqual([]);
  });

  it('a registered charge leaves the projection of its statement only', () => {
    const today = '2026-03-20';
    const moves = [spend('c', 15000, '2026-03-16')];
    expect(projectedCharges(items, accounts, moves, cfg, today, '2026-04-10').total).toBe(cents(10000));
    expect(projectedCharges(items, accounts, moves, cfg, today, '2026-05-10').total).toBe(cents(25000));
  });

  it('ignores shared spending, cash, payments and installment purchases; one movement covers one item', () => {
    const twins: Upcoming[] = [items[0]!, { ...items[0]!, id: 'a2', name: 'Otro' }];
    const moves = [
      spend('c', 10000, '2026-03-12', { tag: 'shared' }),
      spend('e', 10000, '2026-03-12'),
      spend('c', 10000, '2026-03-12', { installments: { count: 3, firstCharge: '2026-04-10' } }),
      { ...spend('d', 10000, '2026-03-12'), type: 'transfer' as const, toAccountId: 'c' },
      spend('c', 10000, '2026-03-13'),
    ];
    const s = expectedStatus(twins, accounts, moves, period);
    expect(s.rows.filter((r) => r.movement)).toHaveLength(1);
    expect(s.pending).toBe(cents(10000));
  });
});
