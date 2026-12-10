import type { Database, Snapshot } from './database';
import { SCHEMA_VERSION, collectionsAt, type Entity } from './schema';

export const BACKUP_APP = 'lumet';
export const BACKUP_FORMAT_VERSION = 1;
/** Show a reminder when the last backup is older than this many days (or there is none). */
export const BACKUP_REMINDER_DAYS = 14;

export interface BackupFile {
  app: typeof BACKUP_APP;
  formatVersion: number;
  schemaVersion: number;
  exportedAt: string;
  data: Snapshot;
}

export type BackupErrorCode = 'not-json' | 'not-lumet' | 'too-new' | 'malformed';

export class BackupError extends Error {
  constructor(
    readonly code: BackupErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BackupError';
  }
}

export interface LastBackup extends Entity {
  id: 'lastBackup';
  at: string;
}

/**
 * Builds the file in memory without touching the database. The file carries its own
 * "last backup" timestamp so a restored device shows the right date. Call
 * markBackupDone only once the file was really saved or shared.
 */
export async function buildBackup(db: Database, now: Date): Promise<BackupFile> {
  const at = now.toISOString();
  const data = await db.snapshot();
  const meta = (data['meta'] ?? []).filter((r) => r.id !== 'lastBackup');
  meta.push({ id: 'lastBackup', at } as LastBackup);
  data['meta'] = meta;
  return {
    app: BACKUP_APP,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: at,
    data,
  };
}

export async function markBackupDone(db: Database, file: BackupFile): Promise<void> {
  await db.put<LastBackup>('meta', { id: 'lastBackup', at: file.exportedAt });
}

export function serializeBackup(file: BackupFile): string {
  return JSON.stringify(file, null, 2);
}

/** Local-date filename, e.g. lumet-backup-2026-10-27.json */
export function backupFilename(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `lumet-backup-${y}-${m}-${d}.json`;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Validates untrusted text from a file. Never touches the database. */
export function parseBackup(text: string): BackupFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupError('not-json', 'El archivo no es un respaldo válido');
  }
  if (!isObject(raw) || raw['app'] !== BACKUP_APP) {
    throw new BackupError('not-lumet', 'Este archivo no es un respaldo de Lumet');
  }
  const { formatVersion, schemaVersion, exportedAt, data } = raw;
  if (
    !Number.isInteger(formatVersion) ||
    !Number.isInteger(schemaVersion) ||
    typeof exportedAt !== 'string' ||
    Number.isNaN(Date.parse(exportedAt)) ||
    !isObject(data)
  ) {
    throw new BackupError('malformed', 'El respaldo está incompleto o dañado');
  }
  if ((formatVersion as number) > BACKUP_FORMAT_VERSION || (schemaVersion as number) > SCHEMA_VERSION) {
    throw new BackupError('too-new', 'Este respaldo es de una versión más nueva de Lumet. Actualiza la app primero');
  }
  if ((schemaVersion as number) < 1) throw new BackupError('malformed', 'El respaldo está incompleto o dañado');

  const allowed = new Set(collectionsAt(schemaVersion as number));
  const clean: Snapshot = {};
  for (const [name, records] of Object.entries(data)) {
    if (!allowed.has(name) || !Array.isArray(records)) {
      throw new BackupError('malformed', 'El respaldo está incompleto o dañado');
    }
    const ids = new Set<string>();
    for (const r of records) {
      if (!isObject(r) || typeof r['id'] !== 'string' || r['id'] === '' || ids.has(r['id'])) {
        throw new BackupError('malformed', 'El respaldo está incompleto o dañado');
      }
      ids.add(r['id']);
    }
    clean[name] = records as Entity[];
  }
  return {
    app: BACKUP_APP,
    formatVersion: formatVersion as number,
    schemaVersion: schemaVersion as number,
    exportedAt,
    data: clean,
  };
}

/** Counts per collection, so the UI can show "this will replace X with Y" before confirming. */
export function summarize(snapshot: Snapshot): Record<string, number> {
  return Object.fromEntries(Object.entries(snapshot).map(([k, v]) => [k, v.length]));
}

/** Replaces ALL local data with the backup. The caller must have asked for confirmation first. */
export async function restoreBackup(db: Database, file: BackupFile): Promise<void> {
  await db.replaceAll(file.data);
}

export async function getLastBackupAt(db: Database): Promise<Date | undefined> {
  const rec = await db.get<LastBackup>('meta', 'lastBackup');
  return rec ? new Date(rec.at) : undefined;
}

export function daysSince(then: Date, now: Date): number {
  return Math.floor((now.getTime() - then.getTime()) / 86_400_000);
}

export function backupReminderDue(last: Date | undefined, now: Date): boolean {
  return last === undefined || daysSince(last, now) >= BACKUP_REMINDER_DAYS;
}

/** Collections that "add to my data" never touches: the device's own settings and bookkeeping win. */
const DEVICE_ONLY = new Set(['settings', 'meta']);

export interface MergePlan {
  /** Everything after merging (current data + the new records). */
  snapshot: Snapshot;
  /** New records per collection. */
  added: Record<string, number>;
  /** Records in the file that already exist (same id) and are left exactly as they are. */
  existing: number;
  total: number;
}

/**
 * Adds the records of a backup that the device does not have yet (matched by id). Existing records are never
 * overwritten and nothing is deleted, so importing the same file twice adds nothing the second time.
 */
export function planMerge(current: Snapshot, incoming: BackupFile): MergePlan {
  const snapshot: Snapshot = Object.fromEntries(Object.entries(current).map(([k, v]) => [k, [...v]]));
  const added: Record<string, number> = {};
  let existing = 0;
  let total = 0;
  for (const [name, records] of Object.entries(incoming.data)) {
    if (DEVICE_ONLY.has(name)) continue;
    const target = (snapshot[name] ??= []);
    const have = new Set(target.map((r) => r.id));
    for (const r of records) {
      if (have.has(r.id)) {
        existing += 1;
        continue;
      }
      target.push(r);
      have.add(r.id);
      added[name] = (added[name] ?? 0) + 1;
      total += 1;
    }
  }
  return { snapshot, added, existing, total };
}

/** Applies a merge atomically. `check` may veto it (e.g. dangling references) by returning a message. */
export async function mergeBackup(db: Database, incoming: BackupFile, check?: (merged: Snapshot) => string | undefined): Promise<MergePlan> {
  const plan = planMerge(await db.snapshot(), incoming);
  const problem = check?.(plan.snapshot);
  if (problem) throw new BackupError('malformed', problem);
  if (plan.total > 0) await db.replaceAll(plan.snapshot);
  return plan;
}
