import type { Database, Snapshot } from './database';
import { UnknownCollectionError } from './database';
import { COLLECTIONS, type Entity } from './schema';

/** In-memory Database: used by tests and as the fallback when IndexedDB is unavailable. */
export class MemoryDatabase implements Database {
  private data = new Map<string, Map<string, Entity>>();

  constructor(collections: readonly string[] = COLLECTIONS) {
    for (const c of collections) this.data.set(c, new Map());
  }

  private col(name: string): Map<string, Entity> {
    const c = this.data.get(name);
    if (!c) throw new UnknownCollectionError(name);
    return c;
  }

  async getAll<T extends Entity>(collection: string): Promise<T[]> {
    return [...this.col(collection).values()].map((r) => structuredClone(r) as T);
  }

  async get<T extends Entity>(collection: string, id: string): Promise<T | undefined> {
    const r = this.col(collection).get(id);
    return r === undefined ? undefined : (structuredClone(r) as T);
  }

  async put<T extends Entity>(collection: string, record: T): Promise<void> {
    this.col(collection).set(record.id, structuredClone(record));
  }

  async delete(collection: string, id: string): Promise<void> {
    this.col(collection).delete(id);
  }

  async snapshot(): Promise<Snapshot> {
    const out: Snapshot = {};
    for (const [name, records] of this.data) out[name] = [...records.values()].map((r) => structuredClone(r));
    return out;
  }

  async replaceAll(snapshot: Snapshot): Promise<void> {
    // Validate first so a bad snapshot cannot leave a half-replaced database.
    for (const name of Object.keys(snapshot)) if (!this.data.has(name)) throw new UnknownCollectionError(name);
    const next = new Map<string, Map<string, Entity>>();
    for (const name of this.data.keys()) {
      const m = new Map<string, Entity>();
      for (const r of snapshot[name] ?? []) m.set(r.id, structuredClone(r));
      next.set(name, m);
    }
    this.data = next;
  }
}
