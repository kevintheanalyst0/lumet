// The two moments that close a statement: the card payment, and money coming in for the shared spending.
import { cardDues } from '../domain/dues';
import type { Account } from '../domain/types';
import type { Cents } from '../lib/money';
import type { AppContext } from './context';
import { h } from './dom';
import { openMovementSheet } from './sheets/movement';

const payer = (ctx: AppContext): Account | undefined => {
  const live = ctx.data.accounts.filter((a) => !a.archived);
  return live.find((a) => a.kind === 'debit') ?? live.find((a) => a.kind === 'cash');
};

/** Opens the card payment, prefilled with the oldest closed statement. Null when there is no account to pay from. */
export function payCard(ctx: AppContext, card: Account, today: string): (() => void) | null {
  const from = payer(ctx);
  if (!from) return null;
  const cfg = { cutDay: ctx.settings.cutDay, payDay: ctx.settings.payDay };
  const oldestClosed = cardDues(card, ctx.data.movements, cfg, today).periods.find((p) => p.status === 'closed' && p.pending > 0);
  return () => openMovementSheet(ctx, undefined, undefined, { type: 'transfer', accountId: from.id, toAccountId: card.id, ...(oldestClosed ? { amount: oldestClosed.pending } : {}), note: 'Pago de tarjeta', title: 'Pagué la tarjeta' });
}

export function receivedButton(ctx: AppContext, dueNow: Cents): HTMLElement | null {
  const into = payer(ctx);
  if (!into || dueNow < 0) return null;
  return h('button', { class: 'btn primary', onclick: () => openMovementSheet(ctx, undefined, undefined, { type: 'reimbursement', accountId: into.id, ...(dueNow > 0 ? { amount: dueNow } : {}), title: 'Me pagaron' }) }, 'Me pagaron');
}
