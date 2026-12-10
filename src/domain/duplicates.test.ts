import { describe, expect, it } from 'vitest';
import { findDuplicate } from './duplicates';
import type { Movement } from './types';
import { cents } from '../lib/money';

const mv = (m: Partial<Movement>): Movement => ({ id: 'a', type: 'expense', accountId: 'deb', amount: cents(15000), date: '2026-11-13', order: 1, createdAt: 'x', ...m });
const cand = { type: 'expense' as const, accountId: 'deb', amount: cents(15000), date: '2026-11-13' };

describe('findDuplicate', () => {
  it('flags the same amount, day and account', () => {
    expect(findDuplicate([mv({})], cand)?.id).toBe('a');
  });
  it('does not flag a different amount, day or account', () => {
    expect(findDuplicate([mv({ amount: cents(15001) })], cand)).toBeUndefined();
    expect(findDuplicate([mv({ date: '2026-11-12' })], cand)).toBeUndefined();
    expect(findDuplicate([mv({ accountId: 'card' })], cand)).toBeUndefined();
  });
  it('notices the same event typed as a different kind on the same account (a loan and the expense behind it)', () => {
    expect(findDuplicate([mv({ type: 'loan' })], cand)).toBeDefined();
  });
  it('a transfer counts for both of its accounts', () => {
    expect(findDuplicate([mv({ type: 'transfer', accountId: 'cash', toAccountId: 'deb' })], cand)).toBeDefined();
  });
  it('opposite pairs are legitimate', () => {
    expect(findDuplicate([mv({ type: 'income' })], cand)).toBeUndefined();
    expect(findDuplicate([mv({ type: 'loan' })], { ...cand, type: 'repayment' })).toBeUndefined();
    expect(findDuplicate([mv({ type: 'repayment' })], { ...cand, type: 'loan' })).toBeUndefined();
  });
  it('ignores the movement being edited', () => {
    expect(findDuplicate([mv({})], cand, 'a')).toBeUndefined();
  });
});
