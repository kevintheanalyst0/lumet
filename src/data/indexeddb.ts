import type { Database, Snapshot } from './database';
import { UnknownCollectionError } from './database';
import { COLLECTIONS, MIGRATIONS, SCHEMA_VERSION, type Entity } from './schema';

export const DB_NAME = 'lumet';

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

export function openIndexedDb(name = DB_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, SCHEMA_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      // Run every migration newer than what the device already has, in order.
      for (const m of MIGRATIONS) {
        if (m.version <= event.oldVersion) continue;
        for (const c of m.addCollections) {
          if (!db.objectStoreNames.contains(c)) db.createObjectStore(c, { keyPath: 'id' });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database upgrade blocked by another open tab'));
  });
}

export class IndexedDbDatabase implements Database {
  constructor(private readonly db: IDBDatabase) {}

  static async open(name = DB_NAME): Promise<IndexedDbDatabase> {
    return new IndexedDbDatabase(await openIndexedDb(name));
  }

  private check(collection: string): void {
    if (!this.db.objectStoreNames.contains(collection)) throw new UnknownCollectionError(collection);
  }

  async getAll<T extends Entity>(collection: string): Promise<T[]> {
    this.check(collection);
    const tx = this.db.transaction(collection, 'readonly');
    return wrap(tx.objectStore(collection).getAll() as IDBRequest<T[]>);
  }

  async get<T extends Entity>(collection: string, id: string): Promise<T | undefined> {
    this.check(collection);
    const tx = this.db.transaction(collection, 'readonly');
    return wrap(tx.objectStore(collection).get(id) as IDBRequest<T | undefined>);
  }

  async put<T extends Entity>(collection: string, record: T): Promise<void> {
    this.check(collection);
    const tx = this.db.transaction(collection, 'readwrite');
    tx.objectStore(collection).put(record);
    await done(tx);
  }

  async delete(collection: string, id: string): Promise<void> {
    this.check(collection);
    const tx = this.db.transaction(collection, 'readwrite');
    tx.objectStore(collection).delete(id);
    await done(tx);
  }

  async snapshot(): Promise<Snapshot> {
    const names = COLLECTIONS.filter((c) => this.db.objectStoreNames.contains(c));
    const tx = this.db.transaction(names, 'readonly');
    const entries = await Promise.all(
      names.map(async (n) => [n, await wrap(tx.objectStore(n).getAll() as IDBRequest<Entity[]>)] as const),
    );
    return Object.fromEntries(entries);
  }

  async replaceAll(snapshot: Snapshot): Promise<void> {
    for (const name of Object.keys(snapshot)) this.check(name);
    const names = COLLECTIONS.filter((c) => this.db.objectStoreNames.contains(c));
    const tx = this.db.transaction(names, 'readwrite');
    for (const n of names) {
      const store = tx.objectStore(n);
      store.clear();
      for (const r of snapshot[n] ?? []) store.put(r);
    }
    // One transaction: any failure aborts and the previous data stays intact.
    await done(tx);
  }
}
