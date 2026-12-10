import { isValidISODate } from '../lib/date';
import { MAX_INSTALLMENTS } from './installments';
import { isCutDate } from './periods';
import type { Cents } from '../lib/money';
import type { Account, AccountKind, Category, ExpenseTag, Installments, Movement, MovementType } from './types';

export const NOTE_MAX = 120;

/** Credit and debit expenses can be shared with someone else (cash spending for others is a loan instead). */
export function isTaggable(kind: AccountKind): boolean {
  return kind === 'credit' || kind === 'debit';
}

/** Card spending is mostly shared; debit defaults to the user's own so nothing is billed to anyone by accident. */
export function defaultTag(kind: AccountKind): ExpenseTag {
  return kind === 'credit' ? 'shared' : 'mine';
}

export interface MovementDraft {
  type: MovementType;
  accountId: string;
  toAccountId?: string | undefined;
  /** null when what the user typed could not be parsed. */
  amount: Cents | null;
  date: string;
  categoryId?: string | undefined;
  note?: string | undefined;
  tag?: ExpenseTag | undefined;
  /** Pay-in-installments plan; only kept for expenses on a credit account. */
  installments?: Installments | undefined;
}

export type MovementFields = Omit<Movement, 'id' | 'order' | 'createdAt'>;

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

export interface ValidationContext {
  accounts: readonly Account[];
  categories: readonly Category[];
  /** When given, the first installment must fall on a cut date of this day. */
  cutDay?: number;
  /** Archived accounts an existing movement may keep using while being edited. */
  allowArchived?: readonly string[];
}

/** Checks a draft and returns the normalized fields to store. Messages are shown to the user as-is. */
export function validateMovement(d: MovementDraft, ctx: ValidationContext): Validation<MovementFields> {
  const fail = (error: string): Validation<MovementFields> => ({ ok: false, error });

  if (d.amount === null || d.amount <= 0) return fail('Escribe un monto mayor a cero');
  if (!isValidISODate(d.date)) return fail('La fecha no es válida');

  const usable = (id: string | undefined) => {
    const a = ctx.accounts.find((x) => x.id === id);
    return a && (!a.archived || ctx.allowArchived?.includes(a.id)) ? a : undefined;
  };
  const from = usable(d.accountId);
  if (!from) return fail('Elige una cuenta');

  if ((d.type === 'loan' || d.type === 'repayment') && from.kind === 'credit') {
    return fail('Los préstamos salen y entran en débito o efectivo');
  }
  if (d.type === 'reimbursement' && from.kind === 'credit') {
    return fail('Los reembolsos entran en débito o efectivo');
  }

  let toAccountId: string | undefined;
  if (d.type === 'transfer') {
    const to = usable(d.toAccountId);
    if (!to) return fail('Elige la cuenta destino');
    if (to.id === from.id) return fail('El origen y el destino deben ser distintos');
    toAccountId = to.id;
  }

  let categoryId: string | undefined;
  if ((d.type === 'expense' || d.type === 'income') && d.categoryId) {
    const c = ctx.categories.find((x) => x.id === d.categoryId);
    if (!c || c.kind !== d.type) return fail('La categoría no corresponde');
    categoryId = c.id;
  }

  const note = d.note?.trim() || undefined;
  if (note && note.length > NOTE_MAX) return fail(`La nota es muy larga (máx. ${NOTE_MAX})`);

  const tag: ExpenseTag | undefined = d.type === 'expense' && isTaggable(from.kind) ? (d.tag ?? defaultTag(from.kind)) : undefined;

  let installments: Installments | undefined;
  if (d.type === 'expense' && from.kind === 'credit' && d.installments) {
    const { count, firstCharge } = d.installments;
    if (!Number.isInteger(count) || count < 2 || count > MAX_INSTALLMENTS) return fail(`Los meses deben ser entre 2 y ${MAX_INSTALLMENTS}`);
    if (!isValidISODate(firstCharge)) return fail('La fecha del primer cobro no es válida');
    if (firstCharge < d.date) return fail('El primer cobro no puede ser antes de la compra');
    if (ctx.cutDay !== undefined && !isCutDate(firstCharge, ctx.cutDay)) return fail('El primer cobro debe caer en una fecha de corte');
    installments = { count, firstCharge };
  }

  const value: MovementFields = { type: d.type, accountId: from.id, amount: d.amount, date: d.date };
  if (toAccountId) value.toAccountId = toAccountId;
  if (categoryId) value.categoryId = categoryId;
  if (note) value.note = note;
  if (tag) value.tag = tag;
  if (installments) value.installments = installments;
  return { ok: true, value };
}
