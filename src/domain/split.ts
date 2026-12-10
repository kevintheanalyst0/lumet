// How what is still pending on a card statement divides between the user's own spending and the shared one. One rule
// for the Excel and for the statement screen: what the card asks = own pending + the shared part still to be received.
import { cents, type Cents } from '../lib/money';

export interface PendingSplit {
  own: Cents;
  shared: Cents;
}

export function splitPending(input: {
  /** What the card still asks for. */
  pending: Cents;
  /** Own charges in scope. */
  ownTotal: Cents;
  /** Shared card charges in scope. */
  sharedTotal: Cents;
  /** Shared money still to be received for them (may include shared spending paid by debit). */
  sharedToReceive: Cents;
}): PendingSplit {
  const onCard = Math.min(input.sharedToReceive, input.sharedTotal);
  // Own: what the card asks less what is still to come in for the shared part; never negative, never above own charges.
  const own = cents(Math.max(0, Math.min(input.ownTotal, input.pending - onCard)));
  // Shared: the rest of what the card asks, never above the shared charges.
  const shared = cents(Math.max(0, Math.min(input.sharedTotal, input.pending - own)));
  return { own, shared };
}
