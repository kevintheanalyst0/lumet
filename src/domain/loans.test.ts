import { describe, expect, it } from 'vitest';
import { cents, formatAmount } from '../lib/money';
import { balances, ledger } from './balance';
import { card, cash, debit, mv } from './fixtures';
import { loanLedger, owedToMe, statementText } from './loans';
import { validateMovement } from './validate';
import { categories } from './fixtures';

const loan = (amount: number, date: string, note: string, accountId = 'cash') => mv({ type: 'loan', accountId, amount: cents(amount), date, note });
const back = (amount: number, date: string, accountId = 'debit') => mv({ type: 'repayment', accountId, amount: cents(amount), date });

describe('loan balances', () => {
  const list = [loan(90000, '2026-10-05', 'uno'), loan(30000, '2026-10-05', 'dos'), back(50000, '2026-10-20', 'debit'), loan(10000, '2026-10-25', 'tres')];

  it('what is owed runs up with loans and down with repayments', () => {
    expect(loanLedger(list).map((r) => r.owedAfter)).toEqual([90000, 120000, 70000, 80000]);
    expect(owedToMe(list)).toBe(80000);
    expect(owedToMe([])).toBe(0);
  });
  it('loans are not spending and repayments are not income: only the account they touch changes', () => {
    const accounts = [{ ...cash, openingBalance: cents(200000) }, debit, card];
    const b = balances(accounts, list);
    expect(b.get('cash')).toBe(200000 - 90000 - 30000 - 10000);
    expect(b.get('debit')).toBe(100000 + 50000);
    expect(b.get('card')).toBe(-300000);
  });
  it('the cash ledger shows the loans with the running balance after each', () => {
    const rows = ledger({ ...cash, openingBalance: cents(200000) }, list);
    expect(rows.map((r) => r.balanceAfter)).toEqual([110000, 80000, 70000]);
  });
  it('ignores non-loan movements and keeps order inside a day', () => {
    const e = mv({ type: 'expense', accountId: 'cash', amount: cents(500), date: '2026-10-05' });
    expect(loanLedger([e, ...list]).length).toBe(4);
    expect(loanLedger(list).slice(0, 2).map((r) => r.movement.note)).toEqual(['uno', 'dos']);
  });
  it('over-repaying shows a negative amount owed', () => {
    expect(owedToMe([loan(1000, '2026-10-01', 'x'), back(1500, '2026-10-02')])).toBe(-500);
  });
});

describe('loan validation', () => {
  const ctx = { accounts: [debit, cash, card], categories };
  const base = { type: 'loan' as const, accountId: 'cash', amount: cents(1000), date: '2026-10-05' };
  it('works from cash or debit, with a note, and drops categories, tags and destinations', () => {
    const r = validateMovement({ ...base, note: ' mercado ', categoryId: 'food', tag: 'mine', toAccountId: 'debit' }, ctx);
    expect(r).toEqual({ ok: true, value: { ...base, note: 'mercado' } });
    expect(validateMovement({ ...base, type: 'repayment', accountId: 'debit' }, ctx).ok).toBe(true);
  });
  it('is refused on a credit account and for bad amounts or dates', () => {
    const r = validateMovement({ ...base, accountId: 'card' }, ctx);
    expect(!r.ok && r.error).toContain('débito o efectivo');
    expect(validateMovement({ ...base, amount: null }, ctx).ok).toBe(false);
    expect(validateMovement({ ...base, date: '2026-02-30' }, ctx).ok).toBe(false);
  });
});

describe('statementText', () => {
  it('lists loans and repayments in order and ends with the total owed', () => {
    const rows = loanLedger([loan(90000, '2026-10-05', 'uno'), back(30000, '2026-10-20')]);
    const text = statementText(rows, { date: (d) => d, money: (c) => formatAmount(c) }, '2026-10-27');
    expect(text).toBe(['Estado de préstamos al 2026-10-27', '', '2026-10-05 · Préstamo · uno: $900.00', '2026-10-20 · Pago recibido: $300.00', '', 'Total que se debe: $600.00'].join('\n'));
  });
  it('says when it is in the user favor', () => {
    const rows = loanLedger([loan(1000, '2026-10-01', 'x'), back(1500, '2026-10-02')]);
    expect(statementText(rows, { date: (d) => d, money: (c) => formatAmount(c) }, '2026-10-27')).toContain('A tu favor: $5.00');
  });
});
