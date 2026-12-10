import { describe, expect, it } from 'vitest';
import { cents } from '../lib/money';
import { defaultStatementEnd } from './default-period';
import { cardDues } from './dues';
import type { Account, Movement } from './types';

const cfg = { cutDay: 10, payDay: 30 };
const card: Account = { id: 'c', name: 'Tarjeta', kind: 'credit', openingBalance: cents(0), sortOrder: 1 };
let n = 0;
const mv = (type: Movement['type'], accountId: string, amount: number, date: string, more: Partial<Movement> = {}): Movement => ({ id: `m${++n}`, order: n, createdAt: '2026-01-01T00:00:00Z', type, accountId, amount: cents(amount), date, ...more });
const pick = (moves: Movement[], today: string) => defaultStatementEnd(cardDues(card, moves, cfg, today).periods, cfg, today);
const charges = [mv('expense', 'c', 1000, '2026-02-05', { tag: 'mine' }), mv('expense', 'c', 2000, '2026-03-05', { tag: 'shared' }), mv('expense', 'c', 500, '2026-03-20', { tag: 'mine' })];
const pay = (amount: number) => mv('transfer', 'd', amount, '2026-03-21', { toAccountId: 'c' });

describe('the statement the card opens on', () => {
  it('is the oldest closed one still owing, whoever the charges belong to', () => {
    expect(pick(charges, '2026-03-25')).toBe('2026-02-10');
    expect(pick([...charges, pay(1000)], '2026-03-25')).toBe('2026-03-10');
    expect(pick([...charges, pay(2999)], '2026-03-25')).toBe('2026-03-10');
  });
  it('is the one in progress when nothing closed is owed', () => {
    expect(pick([...charges, pay(3000)], '2026-03-25')).toBe('2026-04-10');
    expect(pick([], '2026-03-25')).toBe('2026-04-10');
  });
  it('a charge in the open statement does not count as owed yet, not even on the cut day', () => {
    expect(pick([charges[2]!], '2026-04-10')).toBe('2026-04-10');
    expect(pick([charges[2]!], '2026-04-11')).toBe('2026-04-10');
  });
});
