import { describe, expect, it } from 'vitest';
import { cents, formatAmount } from '../lib/money';
import { balances, compareMovements, effectOn, ledger, nextOrder, reorder, totals } from './balance';
import { card, cash, debit, mv } from './fixtures';
import type { Movement } from './types';

const accounts = [debit, cash, card];
const sumOf = (m: Map<string, number>, ids: string[]) => ids.reduce((s, id) => s + (m.get(id) ?? 0), 0);

describe('effectOn', () => {
  it('expense lowers, income raises, only on its own account', () => {
    const e = mv({ type: 'expense', accountId: 'debit', amount: cents(500), date: '2026-10-01' });
    const i = mv({ type: 'income', accountId: 'debit', amount: cents(700), date: '2026-10-01' });
    expect(effectOn('debit', e)).toBe(-500);
    expect(effectOn('debit', i)).toBe(700);
    expect(effectOn('cash', e)).toBe(0);
  });
  it('a transfer is one record with two sides', () => {
    const t = mv({ type: 'transfer', accountId: 'debit', toAccountId: 'cash', amount: cents(500), date: '2026-10-01' });
    expect(effectOn('debit', t)).toBe(-500);
    expect(effectOn('cash', t)).toBe(500);
    expect(effectOn('card', t)).toBe(0);
  });
});

describe('the user scenario: balance after every movement', () => {
  const list: Movement[] = [
    mv({ type: 'income', accountId: 'debit', amount: cents(150000), date: '2026-10-20' }),
    mv({ type: 'expense', accountId: 'debit', amount: cents(18000), date: '2026-10-21' }),
    mv({ type: 'expense', accountId: 'debit', amount: cents(65000), date: '2026-10-23' }),
    mv({ type: 'transfer', accountId: 'debit', toAccountId: 'cash', amount: cents(50000), date: '2026-10-23' }),
  ];
  it('shows 1,000 + 1,500 = 2,500 and the balance after each step', () => {
    const rows = ledger(debit, list);
    expect(rows.map((r) => r.balanceAfter)).toEqual([250000, 232000, 167000, 117000]);
    expect(formatAmount(rows[0]!.balanceAfter)).toBe('$2,500.00');
  });
  it('cash got the withdrawal and it was not an expense', () => {
    const rows = ledger(cash, list);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.balanceAfter).toBe(50000);
  });
});

describe('credit account is debt', () => {
  it('a card expense deepens the debt; paying it from debit shrinks it without being an expense', () => {
    const list: Movement[] = [
      mv({ type: 'expense', accountId: 'card', amount: cents(50000), date: '2026-10-05' }),
      mv({ type: 'transfer', accountId: 'debit', toAccountId: 'card', amount: cents(350000), date: '2026-10-30' }),
    ];
    const b = balances(accounts, list);
    expect(b.get('card')).toBe(0);
    expect(b.get('debit')).toBe(100000 - 350000);
    const t = totals(accounts, b);
    expect(t.owed).toBe(0);
    expect(t.have).toBe(100000 - 350000);
  });
  it('totals keep "have" and "owed" separate and ignore archived accounts', () => {
    const b = balances(accounts, []);
    expect(totals(accounts, b)).toEqual({ have: 100000, owed: 300000 });
    expect(totals([debit, { ...cash, archived: true, openingBalance: cents(999) }, card], balances([debit, cash, card], [])).have).toBe(100000);
  });
  it('overpaying leaves a negative debt (in the user favor)', () => {
    const list = [mv({ type: 'transfer', accountId: 'debit', toAccountId: 'card', amount: cents(310000), date: '2026-10-30' })];
    expect(totals(accounts, balances(accounts, list)).owed).toBe(-10000);
  });
});

describe('editing history recalculates everything after it', () => {
  it('editing and deleting an old movement fixes later balances', () => {
    const a = mv({ type: 'expense', accountId: 'debit', amount: cents(10000), date: '2026-10-01' });
    const b = mv({ type: 'expense', accountId: 'debit', amount: cents(5000), date: '2026-10-02' });
    expect(ledger(debit, [a, b]).map((r) => r.balanceAfter)).toEqual([90000, 85000]);
    expect(ledger(debit, [{ ...a, amount: cents(20000) }, b]).map((r) => r.balanceAfter)).toEqual([80000, 75000]);
    expect(ledger(debit, [b]).map((r) => r.balanceAfter)).toEqual([95000]);
  });
});

describe('ordering inside a day', () => {
  const a = mv({ type: 'expense', accountId: 'debit', amount: cents(100), date: '2026-10-01' });
  const b = mv({ type: 'expense', accountId: 'debit', amount: cents(200), date: '2026-10-01' });
  const c = mv({ type: 'expense', accountId: 'debit', amount: cents(300), date: '2026-10-01' });
  it('sorts by date, then order, then id', () => {
    const earlier = mv({ type: 'expense', accountId: 'debit', amount: cents(1), date: '2026-09-30', order: 999 });
    expect([c, b, a, earlier].sort(compareMovements).map((m) => m.id)).toEqual([earlier.id, a.id, b.id, c.id]);
  });
  it('same-day order changes the running balance but never the final one', () => {
    const before = ledger(debit, [a, b, c]);
    const changed = reorder([a, b, c], 'debit', a.id, 'down');
    const merged = [a, b, c].map((m) => changed.find((x) => x.id === m.id) ?? m);
    const after = ledger(debit, merged);
    expect(after.map((r) => r.movement.id)).toEqual([b.id, a.id, c.id]);
    expect(after.at(-1)!.balanceAfter).toBe(before.at(-1)!.balanceAfter);
    expect(after[0]!.balanceAfter).not.toBe(before[0]!.balanceAfter);
  });
  it('reorder returns nothing at the edges or for unknown ids', () => {
    expect(reorder([a, b, c], 'debit', a.id, 'up')).toEqual([]);
    expect(reorder([a, b, c], 'debit', c.id, 'down')).toEqual([]);
    expect(reorder([a, b, c], 'debit', 'nope', 'up')).toEqual([]);
  });
  it('reorder only considers the same date and account', () => {
    const other = mv({ type: 'expense', accountId: 'cash', amount: cents(1), date: '2026-10-01' });
    const nextDay = mv({ type: 'expense', accountId: 'debit', amount: cents(1), date: '2026-10-02' });
    expect(reorder([a, other, nextDay], 'debit', a.id, 'down')).toEqual([]);
  });
  it('reorder untangles equal order values', () => {
    const x = mv({ type: 'expense', accountId: 'debit', amount: cents(1), date: '2026-10-05', order: 7 });
    const y = mv({ type: 'expense', accountId: 'debit', amount: cents(1), date: '2026-10-05', order: 7 });
    const [first, second] = [x, y].sort(compareMovements) as [Movement, Movement];
    const changed = reorder([x, y], 'debit', first.id, 'down');
    const merged = [x, y].map((m) => changed.find((c) => c.id === m.id) ?? m).sort(compareMovements);
    expect(merged.map((m) => m.id)).toEqual([second.id, first.id]);
  });
  it('nextOrder is last of its date', () => {
    expect(nextOrder([], '2026-10-01')).toBe(1);
    expect(nextOrder([{ ...a, order: 4 }], '2026-10-01')).toBe(5);
    expect(nextOrder([{ ...a, order: 4 }], '2026-10-02')).toBe(1);
  });
});

describe('consistency (property-style, deterministic)', () => {
  // Tiny seeded PRNG so failures are reproducible.
  const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  it('single-pass balances equal the ledger end balance, and money is conserved by transfers', () => {
    const r = rng(42);
    const ids = ['debit', 'cash', 'card'];
    const list: Movement[] = [];
    for (let i = 0; i < 300; i++) {
      const type = (['expense', 'income', 'transfer'] as const)[Math.floor(r() * 3)]!;
      const from = ids[Math.floor(r() * 3)]!;
      const to = ids.filter((x) => x !== from)[Math.floor(r() * 2)]!;
      const day = String(1 + Math.floor(r() * 28)).padStart(2, '0');
      list.push(
        mv({
          type,
          accountId: from,
          ...(type === 'transfer' ? { toAccountId: to } : {}),
          amount: cents(1 + Math.floor(r() * 100000)),
          date: `2026-10-${day}`,
        }),
      );
    }
    const b = balances(accounts, list);
    for (const a of accounts) {
      const rows = ledger(a, list);
      expect(b.get(a.id)).toBe(rows.at(-1)?.balanceAfter ?? a.openingBalance);
    }
    const transfersOnly = list.filter((m) => m.type === 'transfer');
    const tb = balances(accounts, transfersOnly);
    expect(sumOf(tb, ids)).toBe(sumOf(balances(accounts, []), ids));
  });
});
