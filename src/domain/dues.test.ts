import { describe, expect, it } from 'vitest';
import { cents } from '../lib/money';
import { balances } from './balance';
import { cardDues } from './dues';
import { mv } from './fixtures';
import type { Account, Movement } from './types';

const cfg = { cutDay: 10, payDay: 30 };
const today = '2026-10-27';
const mkCard = (opening = 0): Account => ({ id: 'card', name: 'Tarjeta', kind: 'credit', openingBalance: cents(opening), sortOrder: 1 });
const charge = (amount: number, date: string, tag?: 'shared' | 'mine', extra: Partial<Movement> = {}) =>
  mv({ type: 'expense', accountId: 'card', amount: cents(amount), date, ...(tag ? { tag } : {}), ...extra });
const pay = (amount: number, date: string) => mv({ type: 'transfer', accountId: 'debit', toAccountId: 'card', amount: cents(amount), date });

// A synthetic scenario: two closed-ish statements, a purchase in 6 installments, no payments yet.
const base: Movement[] = [
  charge(100000, '2026-09-11', 'shared'),
  charge(50000, '2026-09-14', 'mine'),
  charge(20000, '2026-10-04', 'shared'),
  charge(30000, '2026-10-11', 'shared'),
  charge(40000, '2026-10-16', 'mine'),
  charge(414332, '2026-10-14', 'shared', { installments: { count: 6, firstCharge: '2026-11-10' } }),
];

describe('amount due per statement', () => {
  const d = cardDues(mkCard(), base, cfg, today);

  it('lists a statement per cut with only what that statement asks for', () => {
    expect(d.periods.map((p) => p.period.end)).toEqual(['2026-10-10', '2026-11-10', '2026-12-10', '2027-01-10', '2027-02-10', '2027-03-10', '2027-04-10']);
    expect(d.periods.map((p) => p.due)).toEqual([170000, 139100, 69100, 69100, 69100, 69100, 68832]);
  });
  it('a purchase in installments counts only its monthly share, never the whole amount, in a statement', () => {
    const nov = d.periods[1]!;
    expect(nov.items.map((i) => i.kind).sort()).toEqual(['charge', 'charge', 'installment']);
    expect(nov.items.find((i) => i.kind === 'installment')).toMatchObject({ index: 1, of: 6, amount: 69100 });
  });
  it('splits each statement by tag', () => {
    expect(d.periods[0]).toMatchObject({ shared: 120000, mine: 50000, untagged: 0 });
    expect(d.periods[1]).toMatchObject({ shared: 69100 + 30000, mine: 40000 });
  });
  it('knows which statements are closed, open or still to come', () => {
    expect(d.periods.map((p) => p.status)).toEqual(['closed', 'open', 'future', 'future', 'future', 'future', 'future']);
  });
  it('total debt includes every installment still to be charged (it is what the bank shows)', () => {
    expect(d.owed).toBe(170000 + 70000 + 414332);
  });
  it('always lists the statement in progress, even when it is empty', () => {
    const e = cardDues(mkCard(), [], cfg, today);
    expect(e.periods).toHaveLength(1);
    expect(e.periods[0]).toMatchObject({ status: 'open', due: 0, pending: 0 });
    expect(e.owed).toBe(0);
  });
});

describe('payments go to the oldest statement first', () => {
  it('a full payment settles the oldest; the next keeps its amount', () => {
    const d = cardDues(mkCard(), [...base, pay(170000, '2026-10-30')], cfg, today);
    expect(d.periods[0]).toMatchObject({ applied: 170000, pending: 0 });
    expect(d.periods[1]).toMatchObject({ applied: 0, pending: 139100 });
    expect(d.owed).toBe(70000 + 414332);
  });
  it('a partial payment leaves the rest of that statement pending, then spills over', () => {
    const d = cardDues(mkCard(), [...base, pay(100000, '2026-10-30')], cfg, today);
    expect(d.periods[0]).toMatchObject({ applied: 100000, pending: 70000 });
    const more = cardDues(mkCard(), [...base, pay(100000, '2026-10-30'), pay(100000, '2026-11-05')], cfg, today);
    expect(more.periods[0]!.pending).toBe(0);
    expect(more.periods[1]!.pending).toBe(139100 - 30000);
  });
  it('paying more than everything left is an advance, and the debt goes negative', () => {
    const d = cardDues(mkCard(), [charge(1000, '2026-10-01'), pay(1500, '2026-10-02')], cfg, today);
    expect(d.advance).toBe(500);
    expect(d.owed).toBe(-500);
  });
});

describe('opening balance, credits and cash advances', () => {
  it('opening debt is the oldest thing to pay', () => {
    const d = cardDues(mkCard(-50000), [charge(1000, '2026-10-12'), pay(30000, '2026-10-20')], cfg, today);
    expect(d.openingPending).toBe(20000);
    expect(d.periods[0]!.pending).toBe(1000);
    expect(d.owed).toBe(21000);
  });
  it('an opening balance in the user favor is available to pay charges', () => {
    const d = cardDues(mkCard(5000), [charge(1000, '2026-10-12')], cfg, today);
    expect(d.periods[0]!.pending).toBe(0);
    expect(d.advance).toBe(4000);
    expect(d.owed).toBe(-4000);
  });
  it('a refund (income on the card) lowers what the statement asks for', () => {
    const refund = mv({ type: 'income', accountId: 'card', amount: cents(300), date: '2026-10-13' });
    const d = cardDues(mkCard(), [charge(1000, '2026-10-12'), refund], cfg, today);
    expect(d.periods[0]!.due).toBe(700);
  });
  it('a transfer out of the card (cash advance) is a charge', () => {
    const adv = mv({ type: 'transfer', accountId: 'card', toAccountId: 'cash', amount: cents(2000), date: '2026-10-12' });
    expect(cardDues(mkCard(), [adv], cfg, today).periods[0]!.due).toBe(2000);
  });
});

describe('the statements always add up to the ledger debt (property-style, deterministic)', () => {
  const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  it('owed === -(card balance) for many random histories', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = rng(seed);
      const opening = Math.floor((r() - 0.5) * 400000);
      const list: Movement[] = [];
      const n = 5 + Math.floor(r() * 40);
      for (let i = 0; i < n; i++) {
        const day = String(1 + Math.floor(r() * 28)).padStart(2, '0');
        const month = String(8 + Math.floor(r() * 5)).padStart(2, '0');
        const date = `2026-${month}-${day}`;
        const amount = cents(1 + Math.floor(r() * 300000));
        const kind = r();
        if (kind < 0.55) list.push(mv({ type: 'expense', accountId: 'card', amount, date, tag: r() < 0.5 ? 'shared' : 'mine' }));
        else if (kind < 0.7) {
          const count = [3, 6, 12][Math.floor(r() * 3)]!;
          list.push(mv({ type: 'expense', accountId: 'card', amount, date, installments: { count, firstCharge: r() < 0.5 ? '2026-11-10' : '2026-12-10' } }));
        } else if (kind < 0.85) list.push(mv({ type: 'transfer', accountId: 'debit', toAccountId: 'card', amount, date }));
        else if (kind < 0.93) list.push(mv({ type: 'income', accountId: 'card', amount: cents(Math.floor(amount / 10) + 1), date }));
        else list.push(mv({ type: 'transfer', accountId: 'card', toAccountId: 'cash', amount, date }));
      }
      const card = mkCard(opening);
      const dues = cardDues(card, list, cfg, today);
      const ledgerDebt = -(balances([card, { id: 'debit', name: 'D', kind: 'debit', openingBalance: cents(0), sortOrder: 2 }, { id: 'cash', name: 'C', kind: 'cash', openingBalance: cents(0), sortOrder: 3 }], list).get('card') ?? 0);
      expect(dues.owed, `seed ${seed}`).toBe(ledgerDebt);
    }
  });
});
