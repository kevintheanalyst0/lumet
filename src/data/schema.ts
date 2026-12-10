// Single source of truth for the database shape. To change it: append a migration
// (never edit an old one) and bump nothing by hand; the version is derived.

export interface Migration {
  version: number;
  /** Collections (object stores) that exist from this version on. */
  addCollections: readonly string[];
}

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, addCollections: ['settings', 'meta'] },
  { version: 2, addCollections: ['accounts', 'movements', 'categories'] },
];

export const SCHEMA_VERSION = Math.max(...MIGRATIONS.map((m) => m.version));

export function collectionsAt(version: number): string[] {
  return MIGRATIONS.filter((m) => m.version <= version).flatMap((m) => [...m.addCollections]);
}

export const COLLECTIONS = collectionsAt(SCHEMA_VERSION);

/** Every stored record is an object with a string id. */
export interface Entity {
  id: string;
}
