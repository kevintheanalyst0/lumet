import { describe, expect, it } from 'vitest';
import { MemoryDatabase } from '../data/memory';
import { buildBackup, parseBackup, restoreBackup, serializeBackup } from '../data/backup';
import { cents } from '../lib/money';
import { balances, ledger } from './balance';
import {
  addCategory, addMovement, archiveAccount, createAccount, deleteCategory, deleteMovement, ensureDefaults,
  checkReferences, loadAll, loadPrefs, moveMovement, renameCategory, savePrefs, storedOpening, updateAccount, updateMovement, validateAccountName,
} from './repo';
import { validateMovement } from './validate';

async function setup() {
  const db = new MemoryDatabase();
  await ensureDefaults(db);
  const made = async (name: string, kind: 'debit' | 'credit' | 'cash', opening: number) => {
    const { accounts } = await loadAll(db);
    const r = await createAccount(db, { name, kind, openingBalance: cents(opening) }, accounts);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  return { db, made };
}

describe('defaults', () => {
  it('seed once and never bring back deleted categories', async () => {
    const { db } = await setup();
    const first = await loadAll(db);
    expect(first.categories).toHaveLength(10);
    await deleteCategory(db, first.categories[0]!.id);
    await ensureDefaults(db);
    expect((await loadAll(db)).categories).toHaveLength(9);
  });
});

describe('accounts', () => {
  it('credit opening input is stored as debt; others as given', async () => {
    expect(storedOpening('credit', cents(300000))).toBe(-300000);
    expect(storedOpening('credit', cents(-300000))).toBe(-300000);
    expect(storedOpening('credit', cents(0))).toBe(0);
    expect(storedOpening('debit', cents(500))).toBe(500);
    expect(storedOpening('cash', cents(-5))).toBe(-5);
  });
  it('validates names: empty, long, duplicate (case-insensitive, ignoring archived and itself)', async () => {
    const { db, made } = await setup();
    const a = await made('Cuenta A', 'debit', 0);
    const { accounts } = await loadAll(db);
    expect(validateAccountName('  ', accounts).ok).toBe(false);
    expect(validateAccountName('x'.repeat(31), accounts).ok).toBe(false);
    expect(validateAccountName('cuenta a', accounts).ok).toBe(false);
    expect(validateAccountName('cuenta a', accounts, a.id).ok).toBe(true);
    await archiveAccount(db, a, true);
    expect(validateAccountName('cuenta a', (await loadAll(db)).accounts).ok).toBe(true);
  });
  it('update renames and re-bases the opening balance', async () => {
    const { db, made } = await setup();
    const card = await made('Tarjeta', 'credit', 100000);
    const { accounts } = await loadAll(db);
    const r = await updateAccount(db, card, { name: 'Tarjeta 2', openingBalance: cents(250000) }, accounts);
    expect(r.ok && r.value.openingBalance).toBe(-250000);
    expect(r.ok && r.value.name).toBe('Tarjeta 2');
  });
  it('keeps order of creation', async () => {
    const { db, made } = await setup();
    await made('B', 'debit', 0);
    await made('A', 'cash', 0);
    expect((await loadAll(db)).accounts.map((a) => a.name)).toEqual(['B', 'A']);
  });
});

describe('movements end to end', () => {
  it('records, edits, reorders and deletes while balances follow', async () => {
    const { db, made } = await setup();
    const debit = await made('Cuenta A', 'debit', 100000);
    const cash = await made('Efectivo', 'cash', 0);
    const snap0 = await loadAll(db);
    const ctx = { accounts: snap0.accounts, categories: snap0.categories };
    const food = snap0.categories.find((c) => c.name === 'Comida' && c.kind === 'expense')!;
    const must = (v: ReturnType<typeof validateMovement>) => {
      if (!v.ok) throw new Error(v.error);
      return v.value;
    };

    const day = '2026-10-23';
    const inc = await addMovement(db, must(validateMovement({ type: 'income', accountId: debit.id, amount: cents(150000), date: '2026-10-20' }, ctx)), []);
    const e1 = await addMovement(db, must(validateMovement({ type: 'expense', accountId: debit.id, amount: cents(18000), date: day, categoryId: food.id }, ctx)), [inc]);
    const e2 = await addMovement(db, must(validateMovement({ type: 'transfer', accountId: debit.id, toAccountId: cash.id, amount: cents(50000), date: day }, ctx)), [inc, e1]);
    expect([e1.order, e2.order]).toEqual([1, 2]);

    let snap = await loadAll(db);
    expect(ledger(snap.accounts.find((a) => a.id === debit.id)!, snap.movements).map((r) => r.balanceAfter)).toEqual([250000, 232000, 182000]);

    expect(await moveMovement(db, snap.movements, debit.id, e1.id, 'down')).toBe(true);
    snap = await loadAll(db);
    expect(ledger(snap.accounts.find((a) => a.id === debit.id)!, snap.movements).map((r) => r.balanceAfter)).toEqual([250000, 200000, 182000]);
    expect(await moveMovement(db, snap.movements, debit.id, e1.id, 'down')).toBe(false);

    const edited = await updateMovement(db, e1, must(validateMovement({ type: 'expense', accountId: debit.id, amount: cents(20000), date: '2026-10-24', categoryId: food.id }, ctx)), snap.movements);
    expect(edited.id).toBe(e1.id);
    expect(edited.createdAt).toBe(e1.createdAt);
    expect(edited.order).toBe(1);

    await deleteMovement(db, e2.id);
    snap = await loadAll(db);
    expect(balances(snap.accounts, snap.movements).get(debit.id)).toBe(100000 + 150000 - 20000);
    expect(balances(snap.accounts, snap.movements).get(cash.id)).toBe(0);
  });
});

describe('categories CRUD', () => {
  it('adds, renames and rejects duplicates per kind', async () => {
    const { db } = await setup();
    const { categories } = await loadAll(db);
    expect((await addCategory(db, ' Mascotas ', 'expense', categories)).ok).toBe(true);
    expect((await addCategory(db, 'comida', 'expense', categories)).ok).toBe(false);
    expect((await addCategory(db, 'Comida', 'income', categories)).ok).toBe(true);
    expect((await addCategory(db, '', 'expense', categories)).ok).toBe(false);
    const target = categories.find((c) => c.name === 'Hogar')!;
    expect((await renameCategory(db, target, 'Casa', categories)).ok).toBe(true);
    expect((await renameCategory(db, target, 'Salud', categories)).ok).toBe(false);
    expect((await renameCategory(db, target, 'Hogar', categories)).ok).toBe(true);
  });
});

describe('prefs and backups across schema versions', () => {
  it('remembers the last used choices', async () => {
    const { db } = await setup();
    expect(await loadPrefs(db)).toEqual({ id: 'prefs' });
    await savePrefs(db, { id: 'prefs', lastAccountId: 'x', lastType: 'income' });
    expect(await loadPrefs(db)).toEqual({ id: 'prefs', lastAccountId: 'x', lastType: 'income' });
  });
  it('a backup with accounts and movements restores identically', async () => {
    const { db, made } = await setup();
    const a = await made('Cuenta A', 'debit', 5000);
    await addMovement(db, { type: 'expense', accountId: a.id, amount: cents(100), date: '2026-10-01' }, []);
    const file = await buildBackup(db, new Date('2026-10-27T00:00:00Z'));
    const target = new MemoryDatabase();
    await restoreBackup(target, parseBackup(serializeBackup(file)));
    expect((await loadAll(target)).movements).toHaveLength(1);
    expect((await loadAll(target)).accounts[0]!.name).toBe('Cuenta A');
  });
  it('an old v1 backup (settings + meta only) restores into the v2 schema and leaves new collections empty', async () => {
    const v1 = JSON.stringify({
      app: 'lumet', formatVersion: 1, schemaVersion: 1, exportedAt: '2026-10-01T00:00:00.000Z',
      data: { settings: [{ id: 'settings', cutDay: 12 }], meta: [] },
    });
    const db = new MemoryDatabase();
    await db.put('movements', { id: 'old' } as never);
    await restoreBackup(db, parseBackup(v1));
    expect((await db.getAll('settings'))).toHaveLength(1);
    expect(await db.getAll('movements')).toEqual([]);
  });
});

describe('checkReferences', () => {
  const acc = { id: 'a' };
  const cat = { id: 'c' };
  it('accepts consistent data and rejects dangling accounts or categories', () => {
    expect(checkReferences({ accounts: [acc], categories: [cat], movements: [{ id: 'm', accountId: 'a', categoryId: 'c' } as never] })).toBeUndefined();
    expect(checkReferences({ accounts: [acc], categories: [cat], movements: [{ id: 'm', accountId: 'zzz' } as never] })).toContain('cuenta');
    expect(checkReferences({ accounts: [acc], categories: [cat], movements: [{ id: 'm', accountId: 'a', toAccountId: 'zzz' } as never] })).toContain('cuenta');
    expect(checkReferences({ accounts: [acc], categories: [cat], movements: [{ id: 'm', accountId: 'a', categoryId: 'zzz' } as never] })).toContain('categoría');
    expect(checkReferences({})).toBeUndefined();
  });
});
