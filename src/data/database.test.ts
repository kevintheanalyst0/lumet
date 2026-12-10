import { describe, expect, it } from 'vitest';
import { MemoryDatabase } from './memory';
import { UnknownCollectionError, type Database } from './database';
import { COLLECTIONS, MIGRATIONS, SCHEMA_VERSION, collectionsAt } from './schema';
import { DEFAULT_SETTINGS, InvalidSettingsError, loadSettings, saveSettings } from './settings';

// The same contract suite is meant to run against IndexedDbDatabase in a real browser (smoke test).
export function databaseContract(name: string, make: () => Promise<Database>) {
  describe(`Database contract: ${name}`, () => {
    it('put/get/getAll/delete', async () => {
      const db = await make();
      await db.put('meta', { id: 'a', n: 1 } as never);
      await db.put('meta', { id: 'b', n: 2 } as never);
      expect(await db.get('meta', 'a')).toEqual({ id: 'a', n: 1 });
      expect(await db.getAll('meta')).toHaveLength(2);
      await db.delete('meta', 'a');
      expect(await db.get('meta', 'a')).toBeUndefined();
    });

    it('put overwrites by id', async () => {
      const db = await make();
      await db.put('meta', { id: 'a', n: 1 } as never);
      await db.put('meta', { id: 'a', n: 9 } as never);
      expect(await db.getAll('meta')).toEqual([{ id: 'a', n: 9 }]);
    });

    it('rejects unknown collections', async () => {
      const db = await make();
      await expect(db.getAll('nope')).rejects.toBeInstanceOf(UnknownCollectionError);
    });

    it('snapshot -> replaceAll round-trips identically', async () => {
      const a = await make();
      await a.put('meta', { id: 'x', v: [1, 2, 3] } as never);
      await a.put('settings', { id: 'settings', cutDay: 5 } as never);
      const snap = await a.snapshot();

      const b = await make();
      await b.put('meta', { id: 'stale' } as never);
      await b.replaceAll(snap);
      expect(await b.snapshot()).toEqual(snap);
      expect(await b.get('meta', 'stale')).toBeUndefined();
    });

    it('replaceAll with an unknown collection changes nothing', async () => {
      const db = await make();
      await db.put('meta', { id: 'keep' } as never);
      await expect(db.replaceAll({ meta: [], bogus: [] })).rejects.toBeInstanceOf(UnknownCollectionError);
      expect(await db.get('meta', 'keep')).toEqual({ id: 'keep' });
    });

    it('does not leak references between caller and store', async () => {
      const db = await make();
      const rec = { id: 'r', list: [1] };
      await db.put('meta', rec as never);
      rec.list.push(2);
      expect(await db.get('meta', 'r')).toEqual({ id: 'r', list: [1] });
    });
  });
}

databaseContract('MemoryDatabase', async () => new MemoryDatabase());

describe('schema', () => {
  it('derives the version from migrations and migrations are strictly increasing', () => {
    expect(SCHEMA_VERSION).toBe(MIGRATIONS.at(-1)?.version);
    const versions = MIGRATIONS.map((m) => m.version);
    expect(versions).toEqual([...versions].sort((x, y) => x - y));
    expect(new Set(versions).size).toBe(versions.length);
    expect(versions[0]).toBe(1);
  });
  it('collectionsAt accumulates', () => {
    expect(collectionsAt(1)).toEqual(['settings', 'meta']);
    expect(collectionsAt(2)).toEqual(['settings', 'meta', 'accounts', 'movements', 'categories']);
    expect(COLLECTIONS).toEqual(collectionsAt(SCHEMA_VERSION));
  });
});

describe('settings', () => {
  it('returns neutral defaults when nothing is stored', async () => {
    const db = new MemoryDatabase();
    expect(await loadSettings(db)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.sharedTagName).toBe('Compartido');
    expect(DEFAULT_SETTINGS.mineTagName).toBe('Mío');
  });
  it('saves, trims and reloads', async () => {
    const db = new MemoryDatabase();
    await saveSettings(db, { ...DEFAULT_SETTINGS, cutDay: 15, sharedTagName: '  Casa ' });
    const s = await loadSettings(db);
    expect(s.cutDay).toBe(15);
    expect(s.sharedTagName).toBe('Casa');
  });
  it.each([
    { cutDay: 0 },
    { cutDay: 32 },
    { payDay: 1.5 },
    { sharedTagName: '  ' },
    { mineTagName: 'compartido' },
  ])('rejects invalid input %j', async (patch) => {
    const db = new MemoryDatabase();
    await expect(saveSettings(db, { ...DEFAULT_SETTINGS, ...patch })).rejects.toBeInstanceOf(InvalidSettingsError);
    expect(await loadSettings(db)).toEqual(DEFAULT_SETTINGS);
  });
});
