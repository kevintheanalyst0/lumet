import type { Database } from './database';
import type { Entity } from './schema';

/** A recurring expense the user expects next month; only feeds the "gastos previstos" table of the Excel export. */
export interface Upcoming {
  id: string;
  name: string;
  /** Centavos. */
  amount: number;
  /** Approximate day of the month; omitted means "every month". */
  day?: number;
  via: 'debit' | 'card';
}

export interface Settings extends Entity {
  id: 'settings';
  /** Day of month the credit card cuts (period ends that day). */
  cutDay: number;
  /** Day of month the credit card must be paid. */
  payDay: number;
  /** Names of the two expense tags; neutral by default, editable (privacy rules). */
  sharedTagName: string;
  mineTagName: string;
  upcoming?: Upcoming[];
}

export const DEFAULT_SETTINGS: Settings = {
  id: 'settings',
  cutDay: 10,
  payDay: 30,
  sharedTagName: 'Compartido',
  mineTagName: 'Mío',
};

export class InvalidSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSettingsError';
  }
}

export function validateSettings(s: Settings): Settings {
  const day = (n: number) => Number.isInteger(n) && n >= 1 && n <= 31;
  if (!day(s.cutDay)) throw new InvalidSettingsError('El día de corte debe estar entre 1 y 31');
  if (!day(s.payDay)) throw new InvalidSettingsError('El día de pago debe estar entre 1 y 31');
  const shared = s.sharedTagName.trim();
  const mine = s.mineTagName.trim();
  if (!shared || !mine) throw new InvalidSettingsError('Las etiquetas no pueden estar vacías');
  if (shared.toLowerCase() === mine.toLowerCase()) throw new InvalidSettingsError('Las etiquetas deben ser distintas');
  return { ...s, sharedTagName: shared, mineTagName: mine };
}

export async function loadSettings(db: Database): Promise<Settings> {
  const stored = await db.get<Settings>('settings', 'settings');
  return { ...DEFAULT_SETTINGS, ...stored, id: 'settings' };
}

export async function saveSettings(db: Database, s: Settings): Promise<Settings> {
  const valid = validateSettings(s);
  await db.put('settings', valid);
  return valid;
}
