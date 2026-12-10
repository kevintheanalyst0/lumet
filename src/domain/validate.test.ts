import { describe, expect, it } from 'vitest';
import { cents } from '../lib/money';
import { DEFAULT_CATEGORIES, sortByUsage, usageCounts, categoryName } from './categories';
import { card, cash, categories, debit, food, fun, mv, sale } from './fixtures';
import { NOTE_MAX, defaultTag, isTaggable, validateMovement, type MovementDraft } from './validate';

const ctx = { accounts: [debit, cash, card], categories };
const base: MovementDraft = { type: 'expense', accountId: 'debit', amount: cents(1000), date: '2026-10-27' };
const err = (d: Partial<MovementDraft>, c = ctx) => {
  const r = validateMovement({ ...base, ...d }, c);
  return r.ok ? null : r.error;
};

describe('validateMovement', () => {
  it('accepts a minimal expense and returns normalized fields', () => {
    expect(validateMovement(base, ctx)).toEqual({ ok: true, value: { type: 'expense', accountId: 'debit', amount: 1000, date: '2026-10-27', tag: 'mine' } });
  });
  it.each([null, cents(0), cents(-5)])('rejects amount %s', (amount) => {
    expect(err({ amount })).toBe('Escribe un monto mayor a cero');
  });
  it('rejects invalid dates and unknown accounts', () => {
    expect(err({ date: '2026-02-30' })).toBe('La fecha no es válida');
    expect(err({ accountId: 'ghost' })).toBe('Elige una cuenta');
  });
  it('archived accounts are refused unless an existing movement keeps using them', () => {
    const archived = { accounts: [{ ...debit, archived: true }, cash, card], categories };
    expect(err({}, archived)).toBe('Elige una cuenta');
    expect(err({}, { ...archived, allowArchived: ['debit'] } as never)).toBeNull();
  });
  it('transfers need a different, existing destination and ignore categories', () => {
    expect(err({ type: 'transfer' })).toBe('Elige la cuenta destino');
    expect(err({ type: 'transfer', toAccountId: 'debit' })).toBe('El origen y el destino deben ser distintos');
    const ok = validateMovement({ ...base, type: 'transfer', toAccountId: 'cash', categoryId: food.id, tag: 'mine' }, ctx);
    expect(ok).toEqual({ ok: true, value: { type: 'transfer', accountId: 'debit', toAccountId: 'cash', amount: 1000, date: '2026-10-27' } });
  });
  it('non-transfers drop a stray destination', () => {
    const r = validateMovement({ ...base, toAccountId: 'cash' }, ctx);
    expect(r.ok && r.value.toAccountId).toBeFalsy();
  });
  it('category must exist and match the movement kind', () => {
    expect(err({ categoryId: sale.id })).toBe('La categoría no corresponde');
    expect(err({ categoryId: 'ghost' })).toBe('La categoría no corresponde');
    expect(err({ type: 'income', categoryId: food.id })).toBe('La categoría no corresponde');
    expect(err({ categoryId: food.id })).toBeNull();
  });
  it('tag exists on credit and debit expenses only; card defaults to shared, debit to mine, cash has none', () => {
    const onCard = validateMovement({ ...base, accountId: 'card' }, ctx);
    expect(onCard.ok && onCard.value.tag).toBe('shared');
    const mine = validateMovement({ ...base, accountId: 'card', tag: 'mine' }, ctx);
    expect(mine.ok && mine.value.tag).toBe('mine');
    const onDebit = validateMovement(base, ctx);
    expect(onDebit.ok && onDebit.value.tag).toBe('mine');
    const debitShared = validateMovement({ ...base, tag: 'shared' }, ctx);
    expect(debitShared.ok && debitShared.value.tag).toBe('shared');
    const onCash = validateMovement({ ...base, accountId: 'cash', tag: 'shared' }, ctx);
    expect(onCash.ok && onCash.value.tag).toBeUndefined();
    const income = validateMovement({ ...base, type: 'income', accountId: 'card', tag: 'mine' }, ctx);
    expect(income.ok && income.value.tag).toBeUndefined();
    expect([isTaggable('credit'), isTaggable('debit'), isTaggable('cash')]).toEqual([true, true, false]);
    expect([defaultTag('credit'), defaultTag('debit')]).toEqual(['shared', 'mine']);
  });
  it('trims notes, drops empty ones and caps the length', () => {
    const r = validateMovement({ ...base, note: '  pan  ' }, ctx);
    expect(r.ok && r.value.note).toBe('pan');
    const empty = validateMovement({ ...base, note: '   ' }, ctx);
    expect(empty.ok && 'note' in empty.value).toBe(false);
    expect(err({ note: 'x'.repeat(NOTE_MAX + 1) })).toContain('muy larga');
  });
});

describe('installments (meses sin intereses)', () => {
  const card10 = { ...ctx, cutDay: 10 };
  const plan = { count: 6, firstCharge: '2026-11-10' };
  it('keeps a valid plan on a credit expense', () => {
    const r = validateMovement({ ...base, accountId: 'card', installments: plan }, card10);
    expect(r.ok && r.value.installments).toEqual(plan);
  });
  it('drops the plan anywhere it does not apply (debit, income, transfer)', () => {
    const onDebit = validateMovement({ ...base, installments: plan }, card10);
    expect(onDebit.ok && onDebit.value.installments).toBeUndefined();
    const income = validateMovement({ ...base, type: 'income', accountId: 'card', installments: plan }, card10);
    expect(income.ok && income.value.installments).toBeUndefined();
  });
  it.each([
    [{ count: 1, firstCharge: '2026-11-10' }, 'entre 2 y 48'],
    [{ count: 49, firstCharge: '2026-11-10' }, 'entre 2 y 48'],
    [{ count: 2.5, firstCharge: '2026-11-10' }, 'entre 2 y 48'],
    [{ count: 6, firstCharge: '2026-02-30' }, 'no es válida'],
    [{ count: 6, firstCharge: '2026-10-10' }, 'antes de la compra'],
    [{ count: 6, firstCharge: '2026-11-11' }, 'fecha de corte'],
  ])('rejects %j', (installments, message) => {
    const r = validateMovement({ ...base, accountId: 'card', installments }, card10);
    expect(!r.ok && r.error).toContain(message);
  });
  it('does not check the cut date when none is given', () => {
    expect(validateMovement({ ...base, accountId: 'card', installments: { count: 6, firstCharge: '2026-11-11' } }, ctx).ok).toBe(true);
  });
});

describe('reimbursement (money received to cover shared spending)', () => {
  const r = { type: 'reimbursement' as const, accountId: 'debit', amount: cents(265800), date: '2026-10-31' };
  it('lands in debit or cash and drops category, tag, destination and plan', () => {
    const ok = validateMovement({ ...r, note: ' corte oct ', categoryId: food.id, tag: 'shared', toAccountId: 'cash' }, ctx);
    expect(ok).toEqual({ ok: true, value: { ...r, note: 'corte oct' } });
    expect(validateMovement({ ...r, accountId: 'cash' }, ctx).ok).toBe(true);
  });
  it('is refused on a credit account and with a bad amount', () => {
    const bad = validateMovement({ ...r, accountId: 'card' }, ctx);
    expect(!bad.ok && bad.error).toContain('débito o efectivo');
    expect(validateMovement({ ...r, amount: cents(0) }, ctx).ok).toBe(false);
  });
});

describe('categories', () => {
  it('ships the agreed defaults', () => {
    const names = (k: string) => DEFAULT_CATEGORIES.filter((c) => c.kind === k).map((c) => c.name);
    expect(names('expense')).toEqual(['Comida', 'Transporte', 'Salidas', 'Hogar', 'Salud', 'Suscripciones', 'Compras', 'Otros']);
    expect(names('income')).toEqual(['Venta', 'Otros']);
  });
  it('sorts by usage, then by the user order', () => {
    const moves = [
      mv({ type: 'expense', accountId: 'debit', amount: cents(1), date: '2026-10-01', categoryId: fun.id }),
      mv({ type: 'expense', accountId: 'debit', amount: cents(1), date: '2026-10-01', categoryId: fun.id }),
      mv({ type: 'expense', accountId: 'debit', amount: cents(1), date: '2026-10-01', categoryId: food.id }),
    ];
    expect(sortByUsage([food, fun], usageCounts(moves)).map((c) => c.id)).toEqual([fun.id, food.id]);
    expect(sortByUsage([fun, food], new Map()).map((c) => c.id)).toEqual([food.id, fun.id]);
  });
  it('resolves names and tolerates deleted categories', () => {
    expect(categoryName(categories, food.id)).toBe('Comida');
    expect(categoryName(categories, 'ghost')).toBeUndefined();
    expect(categoryName(categories, undefined)).toBeUndefined();
  });
});
