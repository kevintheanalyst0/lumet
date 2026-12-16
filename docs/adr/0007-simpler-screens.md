# ADR-0007 — Simpler screens (2026-11-27)

## Context
Home had grown to about three phone screens, repeated balances, listed every future statement and showed sections full of zeros. The app was not simple or intuitive enough, so the screens were redesigned.

## Decision
- **Home**, top to bottom: what is due now (closed statements still owed, with "Pagué la tarjeta"); the statement in progress and its expected expenses; later statements folded into one line; total debt; one line for what is owed to the user; balances by kind in one row. The accounts list is gone (accounts live in Ajustes).
- The "Préstamos" tab is now **"Me deben"**: shared spending to receive (with "Me pagaron") and cash loans ("Presté" / "Me devolvieron").
- **Movimientos** shows what is left to pay (and what to set aside); the breakdown unfolds.
- **Ajustes** is three folded sections: Tarjeta y previstos, Respaldo y nube, Avanzado (accounts, reconcile, categories, storage).
- What the user leaves unfolded stays so while the app runs (`ui/fold.ts`).

## Addendum: own and shared are never added (2026-11-27)
Own and shared money are separate things; a combined figure means nothing. Wherever a card debt spans both, the screens show two amounts stacked ("Mío" above "Compartido", each with its tag) in the place the total used to be (`ui/pair.ts`, split by `domain/debt.ts`). Debt from before the first movement is its own third line. Home no longer shows a combined card balance, and the card ledger has no running total. This applies to any new screen.

Same day: the add button moved from floating over the content to the middle of the tab bar; a tag tab header shows only its side; the workbook summary lost its combined card line and only lists shared money received but not yet paid to the card, when there is some.

## Addendum: one total for the card debt (2026-12-15)
The owner asked for the card's whole debt as one figure to check it against the bank. Home's "Toda la deuda" keeps both sides and adds a "Total" line. No other screen adds them.

## Addendum: a shorter Home (2026-12-15)
The statement in progress, the expected expenses and the later statements left Home; all three are in Movimientos. Home is: due now, the card's whole debt, what is owed to the user, and balances.
