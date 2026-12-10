// Storage operations for the domain. Rules live in balance.ts / validate.ts; this file only reads and writes.
import type { Database } from '../data/database';
import type { Entity } from '../data/schema';
import { type Cents, cents } from '../lib/money';
import { nextOrder, reorder } from './balance';
import { DEFAULT_CATEGORIES } from './categories';
import type { Account, AccountKind, Category, CategoryKind, Movement, MovementType } from './types';
import type { MovementFields, Validation } from './validate';

export const newId = (): string => crypto.randomUUID();

export interface Snapshot {
  accounts: Account[];
  movements: Movement[];
  categories: Category[];
}

export async function loadAll(db: Database): Promise<Snapshot> {
  const [accounts, movements, categories] = await Promise.all([
    db.getAll<Account>('accounts'),
    db.getAll<Movement>('movements'),
    db.getAll<Category>('categories'),
  ]);
  return {
    accounts: accounts.sort((a, b) => a.sortOrder - b.sortOrder),
    movements,
    categories: categories.sort((a, b) => a.sortOrder - b.sortOrder),
  };
}

interface Flag extends Entity {
  done: true;
}

/** Seeds the default categories exactly once, so ones the user deletes never come back. */
export async function ensureDefaults(db: Database): Promise<void> {
  if (await db.get<Flag>('meta', 'seed-categories')) return;
  let order = 0;
  for (const c of DEFAULT_CATEGORIES) {
    order += 1;
    await db.put<Category>('categories', { id: newId(), name: c.name, kind: c.kind, sortOrder: order });
  }
  await db.put<Flag>('meta', { id: 'seed-categories', done: true });
}

// ---- accounts ----

export interface AccountInput {
  name: string;
  kind: AccountKind;
  /** For credit accounts: what is owed today as a positive number; stored as debt (negative). */
  openingBalance: Cents;
}

export const ACCOUNT_NAME_MAX = 30;

export function validateAccountName(name: string, existing: readonly Account[], ignoreId?: string): Validation<string> {
  const n = name.trim();
  if (!n) return { ok: false, error: 'Ponle un nombre a la cuenta' };
  if (n.length > ACCOUNT_NAME_MAX) return { ok: false, error: `El nombre es muy largo (máx. ${ACCOUNT_NAME_MAX})` };
  const clash = existing.some((a) => a.id !== ignoreId && !a.archived && a.name.toLowerCase() === n.toLowerCase());
  if (clash) return { ok: false, error: 'Ya tienes una cuenta con ese nombre' };
  return { ok: true, value: n };
}

/** Stored opening balance: a credit account's input is a debt, so it is stored negative. */
export function storedOpening(kind: AccountKind, input: Cents): Cents {
  return kind === 'credit' ? cents(input === 0 ? 0 : -Math.abs(input)) : input;
}

export async function createAccount(db: Database, input: AccountInput, existing: readonly Account[]): Promise<Validation<Account>> {
  const name = validateAccountName(input.name, existing);
  if (!name.ok) return name;
  const sortOrder = existing.reduce((max, a) => Math.max(max, a.sortOrder), 0) + 1;
  const account: Account = {
    id: newId(),
    name: name.value,
    kind: input.kind,
    openingBalance: storedOpening(input.kind, input.openingBalance),
    sortOrder,
  };
  await db.put('accounts', account);
  return { ok: true, value: account };
}

export async function updateAccount(
  db: Database,
  account: Account,
  changes: { name: string; openingBalance: Cents },
  existing: readonly Account[],
): Promise<Validation<Account>> {
  const name = validateAccountName(changes.name, existing, account.id);
  if (!name.ok) return name;
  const next: Account = { ...account, name: name.value, openingBalance: storedOpening(account.kind, changes.openingBalance) };
  await db.put('accounts', next);
  return { ok: true, value: next };
}

/** Accounts with history are archived (hidden, history kept), never deleted. */
export async function archiveAccount(db: Database, account: Account, archived: boolean): Promise<void> {
  await db.put('accounts', { ...account, archived });
}

// ---- movements ----

export async function addMovement(db: Database, fields: MovementFields, all: readonly Movement[]): Promise<Movement> {
  const movement: Movement = { ...fields, id: newId(), order: nextOrder(all, fields.date), createdAt: new Date().toISOString() };
  await db.put('movements', movement);
  return movement;
}

export async function updateMovement(db: Database, existing: Movement, fields: MovementFields, all: readonly Movement[]): Promise<Movement> {
  // Moving to another date puts it last on that date; otherwise its position is kept.
  const order = fields.date === existing.date ? existing.order : nextOrder(all, fields.date);
  const next: Movement = { id: existing.id, createdAt: existing.createdAt, order, ...fields };
  await db.put('movements', next);
  return next;
}

export async function deleteMovement(db: Database, id: string): Promise<void> {
  await db.delete('movements', id);
}

export async function moveMovement(db: Database, all: readonly Movement[], accountId: string, id: string, dir: 'up' | 'down'): Promise<boolean> {
  const changed = reorder(all, accountId, id, dir);
  for (const m of changed) await db.put('movements', m);
  return changed.length > 0;
}

// ---- categories ----

export async function addCategory(db: Database, name: string, kind: CategoryKind, existing: readonly Category[]): Promise<Validation<Category>> {
  const n = name.trim();
  if (!n) return { ok: false, error: 'Escribe un nombre' };
  if (n.length > 24) return { ok: false, error: 'El nombre es muy largo (máx. 24)' };
  if (existing.some((c) => c.kind === kind && c.name.toLowerCase() === n.toLowerCase())) return { ok: false, error: 'Esa categoría ya existe' };
  const category: Category = { id: newId(), name: n, kind, sortOrder: existing.reduce((m, c) => Math.max(m, c.sortOrder), 0) + 1 };
  await db.put('categories', category);
  return { ok: true, value: category };
}

export async function renameCategory(db: Database, category: Category, name: string, existing: readonly Category[]): Promise<Validation<Category>> {
  const n = name.trim();
  if (!n) return { ok: false, error: 'Escribe un nombre' };
  if (n.length > 24) return { ok: false, error: 'El nombre es muy largo (máx. 24)' };
  if (existing.some((c) => c.id !== category.id && c.kind === category.kind && c.name.toLowerCase() === n.toLowerCase())) {
    return { ok: false, error: 'Esa categoría ya existe' };
  }
  const next = { ...category, name: n };
  await db.put('categories', next);
  return { ok: true, value: next };
}

/** Movements keep their categoryId; the UI shows them as uncategorized afterwards. */
export async function deleteCategory(db: Database, id: string): Promise<void> {
  await db.delete('categories', id);
}

// ---- remembered choices for the quick-add form ----

export interface Prefs extends Entity {
  id: 'prefs';
  lastAccountId?: string;
  lastType?: MovementType;
}

export async function loadPrefs(db: Database): Promise<Prefs> {
  return (await db.get<Prefs>('meta', 'prefs')) ?? { id: 'prefs' };
}

export async function savePrefs(db: Database, prefs: Prefs): Promise<void> {
  await db.put('meta', prefs);
}

/** Integrity check for merged data: every movement must point at accounts and categories that exist. */
export function checkReferences(snapshot: Record<string, Entity[]>): string | undefined {
  const accounts = new Set((snapshot['accounts'] ?? []).map((a) => a.id));
  const categories = new Set((snapshot['categories'] ?? []).map((c) => c.id));
  for (const m of (snapshot['movements'] ?? []) as Movement[]) {
    if (!accounts.has(m.accountId) || (m.toAccountId && !accounts.has(m.toAccountId))) {
      return 'El archivo trae movimientos de una cuenta que no existe en tu app. No se importó nada.';
    }
    if (m.categoryId && !categories.has(m.categoryId)) {
      return 'El archivo trae movimientos con una categoría que no existe en tu app. No se importó nada.';
    }
  }
  return undefined;
}
