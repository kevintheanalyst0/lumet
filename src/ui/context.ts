import type { CloudClient } from '../data/cloud';
import type { CloudSync } from '../data/cloud-sync';
import type { Database } from '../data/database';
import type { Settings } from '../data/settings';
import type { Prefs, Snapshot } from '../domain/repo';

export type TabId = 'home' | 'movements' | 'loans' | 'settings' | 'report';

/** What the Movimientos tab shows besides the account: a statement period and/or an expense tag. */
export interface LedgerFilter {
  /** 'current' (the default: the card's oldest unpaid statement, else the one in progress), 'all', or a cut date. */
  period: string;
  tag: 'all' | 'shared' | 'mine';
}

export interface AppContext {
  db: Database;
  cloudClient: CloudClient;
  cloud: CloudSync;
  /** 'memory' means IndexedDB was unavailable: nothing will survive closing the app. */
  storage: 'indexeddb' | 'memory';
  persistence: 'granted' | 'denied' | 'unsupported';
  settings: Settings;
  data: Snapshot;
  prefs: Prefs;
  /** Account shown in the Movimientos tab. */
  selectedAccountId: string | undefined;
  filter: LedgerFilter;
  /** Cut shown on Home; the one in progress when unset. */
  homeCut: string | undefined;
  /** Cut date of the period shown in the report screen. */
  reportPeriod: string | undefined;
  /** Re-reads everything from storage and redraws the current screen. */
  reload(): Promise<void>;
  go(tab: TabId): void;
}
