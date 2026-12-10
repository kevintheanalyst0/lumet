import type { Entity } from './schema';

/** Full copy of the data, used by backup/restore. Collection name -> records. */
export type Snapshot = Record<string, Entity[]>;

export interface Database {
  getAll<T extends Entity>(collection: string): Promise<T[]>;
  get<T extends Entity>(collection: string, id: string): Promise<T | undefined>;
  put<T extends Entity>(collection: string, record: T): Promise<void>;
  delete(collection: string, id: string): Promise<void>;
  /** Reads every collection in one consistent pass. */
  snapshot(): Promise<Snapshot>;
  /** Replaces ALL data with the snapshot, atomically: either everything lands or nothing changes. */
  replaceAll(snapshot: Snapshot): Promise<void>;
}

export class UnknownCollectionError extends Error {
  constructor(collection: string) {
    super(`Unknown collection: ${collection}`);
    this.name = 'UnknownCollectionError';
  }
}
