import { describe, expect, it } from 'vitest';
import { cents, formatAmount } from '../lib/money';
import { balances } from './balance';
import { mv } from './fixtures';
import { reportText, sharedLedger } from './shared';
import type { Account, Movement } from './types';

const cfg = { cutDay: 10, payDay: 30 };
const today = '2026-11-12';
const card: Account = { id: 'card', name: 'Tarjeta', kind: 'credit', openingBalance: cents(0), sortOrder: 1 };
const debit: Account = { id: 'debit', name: 'Débito', kind: 'debit', openingBalance: cents(0), sortOrder: 2 };
const cash: Account = { id: 'cash', name: 'Efectivo', kind: 'cash', openingBalance: cents(0), sortOrder: 3 };
const accounts = [card, debit, cash];

const cardShared = (amount: number, date: string, note: string, extra: Partial<Movement> = {}) =>
  mv({ type: 'expense', accountId: 'card', amount: cents(amount), date, tag: 'shared', note, ...extra });
const cardMine = (amount: number, date: string) => mv({ type: 'expense', accountId: 'card', amount: cents(amount), date, tag: 'mine' });
const debitShared = (amount: number, date: string, note: string) => mv({ type: 'expense', accountId: 'debit', amount: cents(amount), date, tag: 'shared', note });
const debitMine = (amount: number, date: string) => mv({ type: 'expense', accountId: 'debit', amount: cents(amount), date, tag: 'mine' });
const back = (amount: number, date: string) => mv({ type: 'reimbursement', accountId: 'debit', amount: cents(amount), date });

describe('shared spending per statement', () => {
  const list: Movement[] = [
    cardShared(100000, '2026-09-15', 'a'), cardMine(25000, '2026-09-16'),                        // statement closing Oct 10
    cardShared(200000, '2026-10-12', 'b'), debitShared(30000, '2026-10-22', 'acta'),            // statement closing Nov 10
    debitMine(9000, '2026-10-26'), cardMine(15000, '2026-10-27'),
    cardShared(414332, '2026-10-14', 'c', { installments: { count: 6, firstCharge: '2026-11-10' } }),
  ];

  it('counts only what is tagged shared, from the card and from debit, by statement', () => {
    const l = sharedLedger(accounts, list, cfg, today);
    expect(l.periods.map((p) => p.period.end)).toEqual(['2026-10-10', '2026-11-10', '2026-12-10', '2027-01-10', '2027-02-10', '2027-03-10', '2027-04-10']);
    expect(l.periods[0]).toMatchObject({ card: 100000, debit: 0, total: 100000 });
    expect(l.periods[1]).toMatchObject({ card: 200000 + 69100, debit: 30000, total: 299100 + 0 + 0 });
  });
  it('an installment purchase brings only its monthly share to each statement', () => {
    const l = sharedLedger(accounts, list, cfg, today);
    expect(l.periods.slice(2).map((p) => p.total)).toEqual([69100, 69100, 69100, 69100, 68832]);
  });
  it('own spending never shows up', () => {
    const l = sharedLedger(accounts, list, cfg, today);
    expect(l.periods.flatMap((p) => p.items).every((i) => i.movement.tag === 'shared')).toBe(true);
  });
  it('reimbursements go to the oldest statement first; the rest spills into the next', () => {
    const l = sharedLedger(accounts, [...list, back(100000, '2026-10-20'), back(50000, '2026-10-31')], cfg, today);
    expect(l.periods[0]).toMatchObject({ applied: 100000, pending: 0 });
    expect(l.periods[1]).toMatchObject({ applied: 50000, pending: 299100 - 50000 });
    expect(l.received).toBe(150000);
  });
  it('"due now" is only what closed statements still lack; the open one and upcoming shares are separate', () => {
    const l = sharedLedger(accounts, [...list, back(40000, '2026-10-20')], cfg, '2026-11-12');
    expect(l.dueNow).toBe(100000 - 40000 + 299100); // Oct 10 and Nov 10 statements are closed on Nov 12
    const before = sharedLedger(accounts, list, cfg, '2026-11-05'); // Nov 10 still open
    expect(before.periods[1]!.status).toBe('open');
    expect(before.dueNow).toBe(100000);
  });
  it('paying more than everything shared is an advance and the balance turns negative', () => {
    const l = sharedLedger(accounts, [cardShared(1000, '2026-10-12', 'x'), back(1500, '2026-10-20')], cfg, today);
    expect(l.advance).toBe(500);
    expect(l.owed).toBe(-500);
  });
  it('lists the current statement even when nothing is shared yet', () => {
    const l = sharedLedger(accounts, [], cfg, today);
    expect(l.periods).toHaveLength(1);
    expect(l.owed).toBe(0);
  });
  it('cash expenses and loans are not shared spending', () => {
    const l = sharedLedger(accounts, [mv({ type: 'expense', accountId: 'cash', amount: cents(500), date: '2026-10-12' }), mv({ type: 'loan', accountId: 'cash', amount: cents(900), date: '2026-10-12' })], cfg, today);
    expect(l.owed).toBe(0);
  });
});

describe('the reimbursement is not income and only changes the account it lands in', () => {
  it('raises debit, touches nothing else', () => {
    const b = balances(accounts, [back(265800, '2026-10-31')]);
    expect([b.get('debit'), b.get('card'), b.get('cash')]).toEqual([265800, 0, 0]);
  });
});

describe('what is owed always equals shared spending minus reimbursements (random histories)', () => {
  const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  it('holds for 60 seeded histories', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed);
      const list: Movement[] = [];
      for (let i = 0; i < 4 + Math.floor(r() * 30); i++) {
        const date = `2026-${String(8 + Math.floor(r() * 5)).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`;
        const amount = cents(1 + Math.floor(r() * 200000));
        const k = r();
        if (k < 0.35) list.push(cardShared(amount, date, 'x'));
        else if (k < 0.5) list.push(cardShared(amount, date, 'm', { installments: { count: [3, 6, 12][Math.floor(r() * 3)]!, firstCharge: r() < 0.5 ? '2026-11-10' : '2026-12-10' } }));
        else if (k < 0.65) list.push(debitShared(amount, date, 'd'));
        else if (k < 0.8) list.push(cardMine(amount, date));
        else list.push(back(amount, date));
      }
      const l = sharedLedger(accounts, list, cfg, today);
      const shared = l.periods.reduce((s, p) => s + p.total, 0);
      expect(l.owed, `seed ${seed}`).toBe(shared - l.received);
    }
  });
});

describe('reportText', () => {
  const fmt = { date: (d: string) => d, money: (c: number) => formatAmount(cents(c)), describe: (m: Movement) => m.note ?? 'Gasto' };
  it('itemizes card and debit, then totals, what was received and what is left to transfer', () => {
    const list = [cardShared(100000, '2026-10-12', 'Material'), debitShared(30000, '2026-10-22', 'Acta'), back(20000, '2026-10-31')];
    const p = sharedLedger(accounts, list, cfg, today).periods.find((x) => x.period.end === '2026-11-10')!;
    expect(reportText(p, fmt)).toBe(
      ['Corte 2026-10-11 al 2026-11-10', '', 'TARJETA', '2026-10-12 · Material: $1,000.00', 'Subtotal tarjeta: $1,000.00', '', 'DÉBITO', '2026-10-22 · Acta: $300.00', 'Subtotal débito: $300.00', '', 'Total del periodo: $1,300.00', 'Ya recibido: -$200.00', 'Por transferir: $1,100.00'].join('\n'),
    );
  });
  it('marks installments with their number', () => {
    const list = [cardShared(414332, '2026-10-14', 'Obra', { installments: { count: 6, firstCharge: '2026-11-10' } })];
    const p = sharedLedger(accounts, list, cfg, today).periods.find((x) => x.period.end === '2026-11-10')!;
    expect(reportText(p, fmt)).toContain('Obra (mensualidad 1 de 6): $691.00');
  });
});
