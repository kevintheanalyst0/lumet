import { describe, expect, it } from 'vitest';
import type { CloudCreds, CloudSession } from './cloud';
import { CloudSync, buildPayload, type SyncDeps, type SyncStatus } from './cloud-sync';
import { encryptText } from './crypto';
import { MemoryDatabase } from './memory';
import { ReadOnlyError, guardReadOnly } from './readonly';

const session: CloudSession = { userId: 'u', accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 };
const creds = (readOnly: boolean): CloudCreds => ({ email: 'owner@example.test', session, passphrase: 'a-long-phrase', ...(readOnly ? { readOnly: true } : {}) });

describe('view-only guard', () => {
  it('refuses every change to the data but keeps device notes, and loads a whole backup', async () => {
    let readOnly = true;
    const db = guardReadOnly(new MemoryDatabase(), () => readOnly);
    await expect(db.put('movements', { id: 'm1' })).rejects.toBeInstanceOf(ReadOnlyError);
    await expect(db.put('settings', { id: 'settings' })).rejects.toBeInstanceOf(ReadOnlyError);
    await expect(db.put('meta', { id: 'cuadre:x' })).rejects.toBeInstanceOf(ReadOnlyError);
    await expect(db.delete('movements', 'm1')).rejects.toBeInstanceOf(ReadOnlyError);
    await db.put('meta', { id: 'prefs' });
    await db.replaceAll({ ...(await db.snapshot()), movements: [{ id: 'm2' }] });
    expect(await db.getAll('movements')).toHaveLength(1);
    readOnly = false;
    await db.put('movements', { id: 'm3' });
    expect(await db.getAll('movements')).toHaveLength(2);
  });
});

describe('view-only cloud access', () => {
  async function setup(readOnly: boolean) {
    const source = new MemoryDatabase();
    await source.put('movements', { id: 'm1' });
    const payload = await encryptText(buildPayload(await source.snapshot(), new Date('2026-11-27T12:00:00Z')), 'a-long-phrase');
    const calls = { upload: 0, saved: [] as CloudCreds[] };
    let stored = creds(readOnly);
    let status: SyncStatus = {};
    let updatedAt = '2026-11-27T12:00:00Z';
    const rotated = { ...session, refreshToken: 'r2' };
    const client = {
      fresh: async (s: CloudSession) => (s.refreshToken === 'r' ? rotated : s),
      upload: async () => { calls.upload++; },
      download: async () => ({ payload, updatedAt }),
    };
    const deps: SyncDeps = {
      client: client as unknown as SyncDeps['client'],
      getCreds: () => stored,
      saveCreds: (c) => { stored = c; calls.saved.push(c); },
      snapshot: () => source.snapshot(),
      loadStatus: () => status,
      saveStatus: (next) => { status = next; },
      encrypt: async (plain) => plain,
      setTimer: (fn) => { fn(); return 1; },
    };
    return { sync: new CloudSync(deps), calls, status: () => status, bump: () => { updatedAt = '2026-11-28T12:00:00Z'; } };
  }

  it('never uploads, not even when forced or scheduled', async () => {
    const t = await setup(true);
    t.sync.schedule();
    expect(await t.sync.flush(true)).toBe(false);
    expect(t.calls.upload).toBe(0);
  });

  it('a normal device still uploads', async () => {
    const t = await setup(false);
    expect(await t.sync.flush(true)).toBe(true);
    expect(t.calls.upload).toBe(1);
  });

  it('pull loads the phone copy once, keeps the rotated token and loads again only when the phone uploads a newer one', async () => {
    const t = await setup(true);
    const loaded: number[] = [];
    const apply = async (file: { data: Record<string, unknown[]> }) => { loaded.push(file.data['movements']!.length); };
    expect(await t.sync.pull(apply)).toBe('updated');
    expect(t.calls.saved.at(-1)?.session.refreshToken).toBe('r2');
    expect(t.calls.saved.at(-1)?.readOnly).toBe(true);
    expect(t.status().dataAt).toBe('2026-11-27T12:00:00Z');
    expect(await t.sync.pull(apply)).toBe('same');
    t.bump();
    expect(await t.sync.pull(apply)).toBe('updated');
    expect(loaded).toEqual([1, 1]);
    expect(t.calls.upload).toBe(0);
  });

  it('pull does nothing on a normal device', async () => {
    const t = await setup(false);
    expect(await t.sync.pull(async () => { throw new Error('must not run'); }, true)).toBe('failed');
  });
});
