// Synthetic data for tests only (privacy rule: never real balances, merchants or people).
import { cents } from '../lib/money';
import type { Account, Category, Movement } from './types';

export const debit: Account = { id: 'debit', name: 'Cuenta A', kind: 'debit', openingBalance: cents(100000), sortOrder: 1 };
export const cash: Account = { id: 'cash', name: 'Efectivo', kind: 'cash', openingBalance: cents(0), sortOrder: 2 };
/** Owes 3,000.00 at the start. */
export const card: Account = { id: 'card', name: 'Tarjeta', kind: 'credit', openingBalance: cents(-300000), sortOrder: 3 };

export const food: Category = { id: 'food', name: 'Comida', kind: 'expense', sortOrder: 1 };
export const fun: Category = { id: 'fun', name: 'Salidas', kind: 'expense', sortOrder: 2 };
export const sale: Category = { id: 'sale', name: 'Venta', kind: 'income', sortOrder: 1 };
export const categories = [food, fun, sale];

let n = 0;
export function mv(partial: Partial<Movement> & Pick<Movement, 'type' | 'accountId' | 'amount' | 'date'>): Movement {
  n += 1;
  return { id: `m${String(n).padStart(4, '0')}`, order: n, createdAt: '2026-01-01T00:00:00.000Z', ...partial };
}
