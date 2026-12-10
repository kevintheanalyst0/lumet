# ADR-0006 — Expected monthly expenses on the home screen (2026-11-27)

## Context
The "gastos previstos" list existed in Settings and fed the Excel. The app should show what is still to be charged this statement, without creating movements by itself.

## Decision
- Home shows the list for the statement in progress, with a tick, the amount still pending, and (on the phone) editing in place.
- The tick is **derived, never stored** (`domain/expected.ts`): own spending (not shared, not installments) in the period, on debit or card, with the same amount or the item's name in its note. The expected way of paying wins but the other counts. One movement covers one item.
- The user keeps registering each charge; nothing is created automatically.

## Addendum 2026-11-27 — coming statements
Like monthly installments, card items still expected show on the statement in progress and the next six (`projectedCharges`): in Movimientos as faded "Previsto" lines with "A juntar" in the summary, and under each statement on Home. Derived only: balances, debt, cuadre and the Excel do not include them. Debit items are not part of a card statement.

## Consequences
- A coincidence of amount can tick an item wrongly; putting the item's name in the note is the stronger evidence.

## Addendum: Home shows only what is pending (2026-11-27)
Home lists the expected expenses of the statement in progress that have no movement yet ("Falta por cobrarse"), with no ticks, buttons or total, and nothing when all are registered. The list is added to and edited in Ajustes. In the same spirit, the file-backup reminder on Home is not shown while the cloud backup is on (a failing upload has its own card).
