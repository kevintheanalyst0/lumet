import type { Account } from '../domain/types';
import { formatAmount, type Cents } from '../lib/money';

/** "$1,200.00" for debit/cash; "Debes $3,000.00" / "A favor $50.00" for credit. */
export function balanceText(account: Pick<Account, 'kind'>, balance: Cents): string {
  if (account.kind !== 'credit') return formatAmount(balance);
  if (balance < 0) return `Debes ${formatAmount((-balance) as Cents)}`;
  if (balance > 0) return `A favor ${formatAmount(balance)}`;
  return 'Sin deuda';
}

// Colour carries one meaning everywhere: red = owed to the bank (or below zero), green = paid, received or settled,
// orange = still to come (planned, or owed to the user). Ordinary money stays black.
/** What a statement still asks: red once it has closed, black while it can still grow, green when nothing is left. */
export function dueTone(status: 'closed' | 'open' | 'future', pending: number): string {
  if (pending <= 0) return 't-good';
  return status === 'closed' ? 't-debt' : '';
}

/** An account balance: card debt and overdrafts red, a card with nothing owed green. */
export function balanceTone(account: Pick<Account, 'kind'>, balance: number): string {
  if (account.kind !== 'credit') return balance < 0 ? 't-debt' : '';
  return balance < 0 ? 't-debt' : 't-good';
}

/** Money expected to arrive or to be charged: orange while there is some, green when none is left. */
export function waitingTone(amount: number): string {
  return amount > 0 ? 't-wait' : 't-good';
}

/** Plain editable number without the currency mark, e.g. "1,234.50". */
export function plainAmount(value: Cents): string {
  return formatAmount(value).replace('$', '');
}

/** Ledger saldo column: the amount alone ("$1,170.00"); for credit the column header says "Deuda", so no "Debes". */
export function ledgerBalanceText(account: Pick<Account, 'kind'>, balance: Cents): string {
  if (account.kind !== 'credit') return formatAmount(balance);
  if (balance > 0) return `${formatAmount(balance)} a favor`;
  return formatAmount((balance === 0 ? 0 : -balance) as Cents);
}
