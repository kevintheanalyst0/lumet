import { describe, expect, it } from 'vitest';
import {
  BackupError,
  mergeBackup,
  planMerge,
  backupFilename,
  backupReminderDue,
  buildBackup,
  markBackupDone,
  daysSince,
  getLastBackupAt,
  parseBackup,
  restoreBackup,
  serializeBackup,
  summarize,
} from './backup';
import { MemoryDatabase } from './memory';
import { DEFAULT_SETTINGS, saveSettings } from './settings';

const NOW = new Date('2026-10-27T18:00:00.000Z');

async function seeded() {
  const db = new MemoryDatabase();
  await saveSettings(db, { ...DEFAULT_SETTINGS, cutDay: 12, sharedTagName: 'Hogar' });
  await db.put('meta', { id: 'note', text: 'synthetic' } as never);
  return db;
}

describe('backup round trip', () => {
  it('export -> serialize -> parse -> restore into an empty db is identical', async () => {
    const source = await seeded();
    const file = await buildBackup(source, NOW);
    const text = serializeBackup(file);
    await markBackupDone(source, file); // the app does this after the file is really saved

    const target = new MemoryDatabase();
    await restoreBackup(target, parseBackup(text));
    expect(await target.snapshot()).toEqual(await source.snapshot());
  });

  it('restore replaces existing data instead of merging', async () => {
    const source = await seeded();
    const text = serializeBackup(await buildBackup(source, NOW));
    const target = new MemoryDatabase();
    await target.put('meta', { id: 'old' } as never);
    await restoreBackup(target, parseBackup(text));
    expect(await target.get('meta', 'old')).toBeUndefined();
  });

  it('building a backup does not touch the database until it is marked done', async () => {
    const source = await seeded();
    const before = await source.snapshot();
    const file = await buildBackup(source, NOW);
    expect(await source.snapshot()).toEqual(before);
    expect(await getLastBackupAt(source)).toBeUndefined();
    await markBackupDone(source, file);
    expect(await getLastBackupAt(source)).toEqual(NOW);
  });

  it('the file carries its own timestamp, readable after restore', async () => {
    const file = await buildBackup(await seeded(), NOW);
    expect(file.exportedAt).toBe(NOW.toISOString());
    const target = new MemoryDatabase();
    await restoreBackup(target, file);
    expect(await getLastBackupAt(target)).toEqual(NOW);
  });

  it('a second backup replaces the previous timestamp instead of duplicating it', async () => {
    const source = await seeded();
    await markBackupDone(source, await buildBackup(source, NOW));
    const later = new Date('2026-11-05T10:00:00.000Z');
    const file = await buildBackup(source, later);
    expect(file.data['meta']?.filter((r) => r.id === 'lastBackup')).toHaveLength(1);
    expect(file.exportedAt).toBe(later.toISOString());
  });

  it('summarize counts records per collection', async () => {
    const file = await buildBackup(await seeded(), NOW);
    expect(summarize(file.data)).toEqual({ settings: 1, meta: 2, accounts: 0, movements: 0, categories: 0 });
  });
});

describe('parseBackup rejects bad input without side effects', () => {
  const good = async () => JSON.parse(serializeBackup(await buildBackup(await seeded(), NOW)));
  const code = (text: string) => {
    try {
      parseBackup(text);
    } catch (e) {
      return e instanceof BackupError ? e.code : 'other';
    }
    return 'accepted';
  };

  it('not JSON', () => expect(code('{oops')).toBe('not-json'));
  it('other app', () => expect(code(JSON.stringify({ app: 'other' }))).toBe('not-lumet'));
  it('array root', () => expect(code('[]')).toBe('not-lumet'));

  it('newer schema or format', async () => {
    const f = await good();
    expect(code(JSON.stringify({ ...f, schemaVersion: 99 }))).toBe('too-new');
    expect(code(JSON.stringify({ ...f, formatVersion: 99 }))).toBe('too-new');
  });

  it('malformed pieces', async () => {
    const f = await good();
    expect(code(JSON.stringify({ ...f, exportedAt: 'nope' }))).toBe('malformed');
    expect(code(JSON.stringify({ ...f, data: [] }))).toBe('malformed');
    expect(code(JSON.stringify({ ...f, data: { bogus: [] } }))).toBe('malformed');
    expect(code(JSON.stringify({ ...f, data: { meta: {} } }))).toBe('malformed');
    expect(code(JSON.stringify({ ...f, data: { meta: [{ nope: 1 }] } }))).toBe('malformed');
    expect(code(JSON.stringify({ ...f, data: { meta: [{ id: 'a' }, { id: 'a' }] } }))).toBe('malformed');
    expect(code(JSON.stringify({ ...f, schemaVersion: 0 }))).toBe('malformed');
  });

  it('accepts a valid file', async () => {
    expect(code(JSON.stringify(await good()))).toBe('accepted');
  });
});

describe('reminder and filename', () => {
  it('daysSince counts whole days', () => {
    expect(daysSince(new Date('2026-10-01T00:00:00Z'), new Date('2026-10-15T23:59:00Z'))).toBe(14);
  });
  it('reminder is due when never backed up or after 14 days', () => {
    expect(backupReminderDue(undefined, NOW)).toBe(true);
    expect(backupReminderDue(new Date('2026-10-20T00:00:00Z'), NOW)).toBe(false);
    expect(backupReminderDue(new Date('2026-10-13T00:00:00Z'), NOW)).toBe(true);
  });
  it('filename uses the local date', () => {
    expect(backupFilename(new Date(2026, 0, 5, 23, 30))).toBe('lumet-backup-2026-01-05.json');
  });
});

describe('merge ("add to my data")', () => {
  const file = (data: Record<string, { id: string; [k: string]: unknown }[]>) =>
    parseBackup(JSON.stringify({ app: 'lumet', formatVersion: 1, schemaVersion: 2, exportedAt: '2026-10-27T00:00:00.000Z', data }));

  it('adds only records the device does not have, never overwrites, never deletes', async () => {
    const db = new MemoryDatabase();
    await db.put('accounts', { id: 'a1', name: 'Mine' } as never);
    await db.put('movements', { id: 'old', note: 'keep me' } as never);
    const incoming = file({ accounts: [{ id: 'a1', name: 'THEIRS' }, { id: 'a2', name: 'New' }], movements: [{ id: 'm1' }, { id: 'old', note: 'changed' }] });
    const plan = await mergeBackup(db, incoming);
    expect(plan.added).toEqual({ accounts: 1, movements: 1 });
    expect(plan.existing).toBe(2);
    expect(await db.get('accounts', 'a1')).toEqual({ id: 'a1', name: 'Mine' });
    expect(await db.get('movements', 'old')).toEqual({ id: 'old', note: 'keep me' });
    expect(await db.get('movements', 'm1')).toEqual({ id: 'm1' });
  });

  it('is idempotent: the same file twice adds nothing the second time', async () => {
    const db = new MemoryDatabase();
    const incoming = file({ accounts: [{ id: 'a2' }], movements: [{ id: 'm1' }, { id: 'm2' }] });
    expect((await mergeBackup(db, incoming)).total).toBe(3);
    expect((await mergeBackup(db, incoming)).total).toBe(0);
    expect(await db.getAll('movements')).toHaveLength(2);
  });

  it('leaves the device settings and bookkeeping alone', async () => {
    const db = new MemoryDatabase();
    await db.put('settings', { id: 'settings', cutDay: 12 } as never);
    await db.put('meta', { id: 'lastBackup', at: 'mine' } as never);
    await mergeBackup(db, file({ settings: [{ id: 'settings', cutDay: 1 }], meta: [{ id: 'lastBackup', at: 'theirs' }, { id: 'other' }], accounts: [{ id: 'a' }] }));
    expect(await db.get('settings', 'settings')).toEqual({ id: 'settings', cutDay: 12 });
    expect(await db.get('meta', 'lastBackup')).toEqual({ id: 'lastBackup', at: 'mine' });
    expect(await db.get('meta', 'other')).toBeUndefined();
  });

  it('a vetoed merge changes nothing', async () => {
    const db = new MemoryDatabase();
    await db.put('accounts', { id: 'a1' } as never);
    const before = await db.snapshot();
    await expect(mergeBackup(db, file({ movements: [{ id: 'm1' }] }), () => 'nope')).rejects.toBeInstanceOf(BackupError);
    expect(await db.snapshot()).toEqual(before);
  });

  it('planMerge does not mutate the current snapshot', async () => {
    const current = { accounts: [{ id: 'a1' }], meta: [], settings: [], movements: [], categories: [] };
    const copy = JSON.parse(JSON.stringify(current));
    planMerge(current, file({ accounts: [{ id: 'a2' }] }));
    expect(current).toEqual(copy);
  });
});
