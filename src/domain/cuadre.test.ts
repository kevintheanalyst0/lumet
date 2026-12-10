import { describe, expect, it } from 'vitest';
import { balances } from './balance';
import { ADJUSTMENT_NOTE, adjustmentFor, checkId, compareBalance, explain } from './cuadre';
import type { Account, Movement } from './types';
import { cents } from '../lib/money';

const c = (n: number) => cents(Math.round(n * 100));
const debit = { id: 'd', kind: 'debit' } as Account;
const card = { id: 'k', kind: 'credit' } as Account;
const cash = { id: 'e', kind: 'cash' } as Account;

describe('compareBalance', () => {
  it('debit: match, bank higher, bank lower', () => {
    expect(compareBalance(debit, c(100), c(100))).toMatchObject({ status: 'match', diff: 0 });
    expect(compareBalance(debit, c(100), c(130))).toMatchObject({ status: 'more', diff: c(30) });
    expect(compareBalance(debit, c(100), c(70))).toMatchObject({ status: 'less', diff: c(-30) });
  });
  it('card compares the amount owed, not the signed balance', () => {
    expect(compareBalance(card, c(-500), c(500))).toMatchObject({ status: 'match', app: c(500) });
    expect(compareBalance(card, c(-500), c(650))).toMatchObject({ status: 'more', diff: c(150) });
    expect(compareBalance(card, c(-500), c(400))).toMatchObject({ status: 'less', diff: c(-100) });
    expect(compareBalance(card, c(50), c(0))).toMatchObject({ app: c(-50), status: 'more' }); // in the user's favor
  });
  it('explains the direction in plain words', () => {
    expect(explain(debit, compareBalance(debit, c(100), c(130)))).toContain('más que la app');
    expect(explain(debit, compareBalance(debit, c(100), c(70)))).toContain('menos que la app');
    expect(explain(card, compareBalance(card, c(-500), c(650)))).toContain('debes $150.00 más');
    expect(explain(card, compareBalance(card, c(-500), c(500)))).toBe('Cuadra: la app y el banco dicen lo mismo.');
  });
});

describe('adjustmentFor', () => {
  it('nothing to adjust when it matches', () => {
    expect(adjustmentFor(debit, compareBalance(debit, c(1), c(1)), '2026-11-13')).toBeUndefined();
  });
  it('picks the movement type from the account kind and direction', () => {
    const d = (a: Account, bal: number, bank: number) => adjustmentFor(a, compareBalance(a, c(bal), c(bank)), '2026-11-13')!;
    expect(d(debit, 100, 130)).toMatchObject({ type: 'income', amount: c(30) });
    expect(d(debit, 100, 70)).toMatchObject({ type: 'expense', amount: c(30), tag: 'mine' });
    expect(d(cash, 100, 70)).toMatchObject({ type: 'expense' });
    expect(d(cash, 100, 70).tag).toBeUndefined();
    expect(d(card, -500, 650)).toMatchObject({ type: 'expense', amount: c(150), tag: 'mine' });
    expect(d(card, -500, 400)).toMatchObject({ type: 'income', amount: c(100) });
    expect(d(debit, 100, 130).note).toBe(ADJUSTMENT_NOTE);
  });
  it('applying the adjustment makes every kind of account match the bank', () => {
    for (const [acct, opening, bank] of [[debit, 100, 130], [debit, 100, 70], [cash, 40, 90], [card, -500, 650], [card, -500, 400], [card, 50, 0]] as const) {
      const account = { ...acct, openingBalance: c(opening) } as Account;
      const r = compareBalance(account, balances([account], []).get(account.id)!, c(bank));
      const draft = adjustmentFor(account, r, '2026-11-13')!;
      const m: Movement = { id: 'x', order: 1, createdAt: 'x', ...draft } as Movement;
      const after = balances([account], [m]).get(account.id)!;
      expect(compareBalance(account, after, c(bank)).status, `${account.kind} ${opening}->${bank}`).toBe('match');
    }
  });
  it('check ids are per account', () => {
    expect(checkId('abc')).toBe('cuadre:abc');
  });
});
