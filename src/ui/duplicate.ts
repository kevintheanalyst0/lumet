import { categoryName } from '../domain/categories';
import { findDuplicate, type Candidate } from '../domain/duplicates';
import { formatAmount } from '../lib/money';
import { fromISODate } from '../lib/date';
import type { AppContext } from './context';
import { confirmSheet } from './sheet';

const KIND: Record<string, string> = { expense: 'gasto', income: 'ingreso', transfer: 'transferencia', loan: 'préstamo', repayment: 'pago recibido', reimbursement: 'reembolso' };

/** True when it is fine to save: nothing similar exists, or the user says this one really is another. */
export async function confirmNotDuplicate(ctx: AppContext, c: Candidate): Promise<boolean> {
  const dup = findDuplicate(ctx.data.movements, c);
  if (!dup) return true;
  const what = dup.note || categoryName(ctx.data.categories, dup.categoryId) || KIND[dup.type] || 'movimiento';
  const day = fromISODate(dup.date).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' });
  return confirmSheet({
    title: '¿Ya lo registraste?',
    message: `Ya hay un ${KIND[dup.type] ?? 'movimiento'} de ${formatAmount(dup.amount)} del ${day} en esta cuenta ("${what}"). ¿Este es otro distinto?`,
    confirmLabel: 'Sí, es otro',
  });
}
