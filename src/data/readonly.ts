// View-only devices (ADR-0005 addendum): they show the cloud copy made by the phone and never change it. Writes to the
// data are refused here, in one place, so no screen can forget to check.
import type { Database } from './database';
import type { Entity } from './schema';

export const READ_ONLY_MESSAGE = 'Solo consulta: los cambios se hacen en el teléfono';

export class ReadOnlyError extends Error {
  constructor() {
    super(READ_ONLY_MESSAGE);
    this.name = 'ReadOnlyError';
  }
}

/** Notes that belong to this device (last tab used, last file export) may still be saved. */
const DEVICE_NOTES = new Set(['prefs', 'lastBackup', 'seed-categories']);

export function guardReadOnly(db: Database, isReadOnly: () => boolean): Database {
  const blocked = (collection: string, id: string) => isReadOnly() && !(collection === 'meta' && DEVICE_NOTES.has(id));
  return {
    getAll: (collection) => db.getAll(collection),
    get: (collection, id) => db.get(collection, id),
    put: <T extends Entity>(collection: string, record: T) => (blocked(collection, record.id) ? Promise.reject(new ReadOnlyError()) : db.put(collection, record)),
    delete: (collection, id) => (blocked(collection, id) ? Promise.reject(new ReadOnlyError()) : db.delete(collection, id)),
    snapshot: () => db.snapshot(),
    // Only used to load a whole backup (the cloud refresh); the file import is hidden on a view-only device.
    replaceAll: (snapshot) => db.replaceAll(snapshot),
  };
}
