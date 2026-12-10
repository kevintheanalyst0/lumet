# ADR-0002 — Ledger model: derived balances, transfers as one record

## Context
The user reasons by running balance. The bank's app does not show it. Credit accounts hold debt, and moving money between accounts (cash withdrawal, card payment) must not count as spending.

## Decision
- Accounts have an opening balance. **Balance is always derived** (opening + movements); it is never stored as an editable number.
- Movement types: `expense`, `income`, `transfer`, `loan_given`, `loan_repayment`, `reimbursement` (see ADR-0003).
- A **transfer is one record** with a source and a destination account.
- A credit account's balance is negative when money is owed. Paying it from another account is a transfer.
- The running balance shown per row is computed from the ordered movements of that account (date, then insertion order).
- Cuadre checkpoints mark movements before them as verified; they never alter amounts.

## Consequences
- Editing or deleting an old movement automatically fixes every later balance.
- No drift between a stored balance and the movements.
- Ordering within the same day must be deterministic and user-adjustable.

## Alternatives considered
- Storing the balance on every row: fast but breaks when editing history.
- Two linked expense/income rows for a transfer: easy to desync and double-counts in summaries.
