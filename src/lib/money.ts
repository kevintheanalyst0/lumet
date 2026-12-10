// Single source of truth for amounts (ADR-0001): integer centavos, MXN.
// Floats never touch money; text <-> centavos conversion lives only here.

export type Cents = number & { readonly __brand: 'Cents' };

export function cents(n: number): Cents {
  if (!Number.isSafeInteger(n)) throw new RangeError(`Not an integer amount of centavos: ${n}`);
  return n as Cents;
}

export const ZERO = cents(0);

export function add(a: Cents, b: Cents): Cents {
  return cents(a + b);
}

export function sub(a: Cents, b: Cents): Cents {
  return cents(a - b);
}

export function neg(a: Cents): Cents {
  return cents(a === 0 ? 0 : -a);
}

export function sum(values: readonly Cents[]): Cents {
  let total = 0;
  for (const v of values) total += v;
  return cents(total);
}

/**
 * Parses what a person types: "1,234.56", "$ 80", "-50.5", ".5", "1200".
 * Comma is a thousands separator, dot is the decimal mark (es-MX).
 * Returns null for anything ambiguous or with more than two decimals.
 */
export function parseAmount(input: string): Cents | null {
  // Accept "$-5", "-$5" and "-5": drop the currency mark wherever it sits next to the sign.
  const text = input.trim().replace(/^(-?)\s*\$\s*(-?)/, '$1$2').replace(/\s+/g, '');
  const match = /^(-)?(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const [, minus, whole, frac] = match;
  if (whole === undefined && frac === undefined) return null;
  const wholeDigits = (whole ?? '0').replace(/,/g, '');
  const fracDigits = (frac ?? '').padEnd(2, '0');
  const value = Number(wholeDigits) * 100 + Number(fracDigits);
  if (!Number.isSafeInteger(value)) return null;
  return cents(minus ? -value : value);
}

export interface FormatOptions {
  /** Show "+" on positive amounts (for movement rows). */
  plus?: boolean;
  /** Drop ".00" when the amount is whole. */
  compact?: boolean;
}

/** Formats centavos as "$1,234.56" using integer math only. */
export function formatAmount(value: Cents, opts: FormatOptions = {}): string {
  const negative = value < 0;
  const abs = Math.abs(value);
  const frac = abs % 100;
  const whole = (abs - frac) / 100; // exact: abs - frac is a multiple of 100
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const decimals = opts.compact && frac === 0 ? '' : `.${String(frac).padStart(2, '0')}`;
  const sign = negative ? '-' : opts.plus && abs > 0 ? '+' : '';
  return `${sign}$${grouped}${decimals}`;
}
