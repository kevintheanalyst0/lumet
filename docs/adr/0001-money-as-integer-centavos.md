# ADR-0001 — Money is stored as integer centavos

## Context
The whole value of the app is that balances add up. Floating-point arithmetic produces totals like 0.1 + 0.2 ≠ 0.3, which would show phantom differences in the cuadre.

## Decision
Every amount is an integer number of centavos (MXN, single currency in v1). Conversion to and from display text happens only at the UI edge, in one module. No float arithmetic on money anywhere.

## Consequences
- Totals and balances are exact.
- One formatting/parsing module is the single source of truth for amounts.
- Multi-currency would need a currency field later; not needed now.

## Alternatives considered
- Floats: rejected, rounding errors.
- Decimal library: heavier dependency for no gain at this scale.
