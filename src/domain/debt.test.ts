import { describe, expect, it } from 'vitest';
import { cents } from '../lib/money';
import { cardSplit } from './debt';
import type { Account, Movement } from './types';

const cfg = { cutDay: 10, payDay: 30 };
const card: Account = { id: 'c', name: 'Tarjeta', kind: 'credit', openingBalance: cents(0), sortOrder: 1 };
let n = 0;
const mv = (type: Movement['type'], accountId: string, amount: number, date: string, more: Partial<Movement> = {}): Movement => ({ id: `m${++n}`, order: n, createdAt: '2026-01-01T00:00:00Z', type, accountId, amount: cents(amount), date, ...more });

describe('the card debt, divided', () => {
  const moves = [mv('expense', 'c', 100, '2026-03-05', { tag: 'mine' }), mv('expense', 'c', 200, '2026-03-06', { tag: 'shared' }), mv('expense', 'c', 637, '2026-03-20', { tag: 'mine' }), mv('expense', 'c', 1101, '2026-03-21', { tag: 'shared' })];

  it('adds up by statement and in all, own and shared apart', () => {
    const s = cardSplit(card, [card], moves, cfg, '2026-03-25');
    expect(s.dues.periods.filter((p) => p.pending > 0).map((p) => s.of(p))).toEqual([{ own: cents(100), shared: cents(200) }, { own: cents(637), shared: cents(1101) }]);
    expect(s.all).toEqual({ own: cents(737), shared: cents(1301) });
    expect(s.all.own + s.all.shared).toBe(s.dues.owed);
  });

  it('a paid card divides into nothing', () => {
    const paid = cardSplit(card, [card], [...moves, mv('transfer', 'd', 2038, '2026-03-22', { toAccountId: 'c' })], cfg, '2026-03-25');
    expect(paid.all).toEqual({ own: cents(0), shared: cents(0) });
  });
});
