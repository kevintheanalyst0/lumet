// Which statement the card ledger opens on: the oldest closed one that still owes money (it is the one due first, and
// payments go to it first); with nothing overdue, the statement in progress.
import type { ISODate } from '../lib/date';
import type { PeriodDue } from './dues';
import { periodEndFor, type CutConfig } from './periods';

export function defaultStatementEnd(periods: readonly PeriodDue[], cfg: CutConfig, today: ISODate): ISODate {
  const owing = periods.filter((p) => p.status === 'closed' && p.pending > 0).map((p) => p.period.end).sort()[0];
  return owing ?? periodEndFor(today, cfg.cutDay);
}
