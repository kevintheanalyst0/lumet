import type { Category, CategoryKind, Movement } from './types';

export const DEFAULT_CATEGORIES: readonly { name: string; kind: CategoryKind }[] = [
  { name: 'Comida', kind: 'expense' },
  { name: 'Transporte', kind: 'expense' },
  { name: 'Salidas', kind: 'expense' },
  { name: 'Hogar', kind: 'expense' },
  { name: 'Salud', kind: 'expense' },
  { name: 'Suscripciones', kind: 'expense' },
  { name: 'Compras', kind: 'expense' },
  { name: 'Otros', kind: 'expense' },
  { name: 'Venta', kind: 'income' },
  { name: 'Otros', kind: 'income' },
];

export function usageCounts(movements: readonly Movement[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const m of movements) if (m.categoryId) counts.set(m.categoryId, (counts.get(m.categoryId) ?? 0) + 1);
  return counts;
}

/** Most used first (so the common choice is one tap), then the user's own order. */
export function sortByUsage(categories: readonly Category[], counts: ReadonlyMap<string, number>): Category[] {
  return [...categories].sort(
    (a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );
}

export function categoryName(categories: readonly Category[], id: string | undefined): string | undefined {
  return id ? categories.find((c) => c.id === id)?.name : undefined;
}
