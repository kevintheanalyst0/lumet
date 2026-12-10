# ADR-0003 — Reimbursements are tied to a billing period and are not income

## Context
Part of the credit-card spending can be shared and later repaid. The repayment arrives in the debit account, then the card is paid from it. Counting the repayment as income and the card payment as spending would make the numbers meaningless.

## Decision
- A `reimbursement` movement credits an account and is linked to one **billing period** of a credit account.
- Billing periods derive from the card's cut day (configurable; default period runs from day after cut to the cut day). Period calculation lives in one module.
- Reimbursements are excluded from income totals. Movements tagged `Compartido` are excluded from "what I really spent"; movements tagged `Mío` are included.
- Per period the app shows: shared total, reimbursed so far, pending. Wording is neutral: "Total del periodo", "Recibido", "Pendiente". It never names who pays.

## Consequences
- Two clear views: money that passed through the card vs. what the user actually spent.
- Partial reimbursements work (several per period).

## Alternatives considered
- Treat as income: distorts every summary.
- Net it against the card payment automatically: hides real movements and breaks the cuadre.
