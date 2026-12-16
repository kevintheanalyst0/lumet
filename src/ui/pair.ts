// Two amounts, one above the other, each with its small card saying what it is. The only sum shown is the card's whole debt
// ('total' line on Home), to check it against the bank.
import { formatAmount, type Cents } from '../lib/money';
import { h } from './dom';

export interface PairLine {
  kind: 'mine' | 'shared' | 'plain' | 'total';
  label: string;
  amount: Cents;
  tone?: string;
}

export function pair(lines: readonly (PairLine | null)[], size: 'small' | 'big' = 'small'): HTMLElement {
  return h(
    'span',
    // Not "row": that class is the list row.
    { class: `pair ${size}` },
    ...lines.filter((l): l is PairLine => l !== null).map((l) =>
      h('span', { class: `pair-line ${l.kind}` },
        h('span', { class: `tag ${l.kind === 'total' ? 'plain' : l.kind}` }, l.label),
        h('span', { class: `acc-balance ${l.tone ?? ''}` }, formatAmount(l.amount)))),
  );
}
