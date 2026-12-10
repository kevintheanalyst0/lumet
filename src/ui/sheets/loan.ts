import { addMovement, deleteMovement, updateMovement } from '../../domain/repo';
import type { Movement } from '../../domain/types';
import { validateMovement } from '../../domain/validate';
import { toISODate } from '../../lib/date';
import { parseAmount } from '../../lib/money';
import type { AppContext } from '../context';
import { confirmNotDuplicate } from '../duplicate';
import { choice, field, segmented } from '../controls';
import { compact, h } from '../dom';
import { plainAmount } from '../format';
import { confirmSheet, showSheet, toast } from '../sheet';
import { openAccountSheet } from './account';

type Kind = 'loan' | 'repayment';

/**
 * Register money lent ("Presté") or money that came back ("Me pagaron"). It leaves or enters cash/debit but is
 * neither spending nor income; the reason goes in the note, there is no category.
 */
export function openLoanSheet(ctx: AppContext, existing?: Movement, initialKind: Kind = 'loan'): void {
  const { accounts, categories, movements } = ctx.data;
  const usable = accounts.filter((a) => a.kind !== 'credit' && (!a.archived || (existing && a.id === existing.accountId)));
  if (usable.length === 0) {
    toast('Primero agrega tu efectivo o tu débito');
    openAccountSheet(ctx);
    return;
  }

  const state = {
    kind: (existing?.type === 'repayment' ? 'repayment' : existing ? 'loan' : initialKind) as Kind,
    accountId: existing?.accountId ?? (usable.find((a) => a.kind === 'cash') ?? usable[0]!).id,
    date: existing?.date ?? toISODate(new Date()),
  };

  const amount = h('input', {
    type: 'text', inputmode: 'decimal', class: 'amount-input', placeholder: '$0.00', autocomplete: 'off',
    'aria-label': 'Monto', value: existing ? plainAmount(existing.amount) : '',
  });
  const note = h('input', { type: 'text', maxlength: 120, placeholder: 'Nota (para qué fue)', autocomplete: 'off', value: existing?.note ?? '' });
  const date = h('input', { type: 'date', value: state.date, onchange: () => { state.date = date.value; } });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const accountLabel = h('span', { class: 'field-label' });
  const refreshLabel = () => { accountLabel.textContent = state.kind === 'loan' ? 'Sale de' : 'Entra a'; };
  refreshLabel();

  showSheet(existing ? 'Editar' : state.kind === 'loan' ? 'Nuevo préstamo' : 'Pago recibido', (close) => {
    const save = async () => {
      error.textContent = '';
      const raw = amount.value.trim();
      const parsed = raw === '' ? null : parseAmount(raw);
      if (raw !== '' && parsed === null) { error.textContent = 'El monto no es válido'; return; }
      const checked = validateMovement(
        { type: state.kind, accountId: state.accountId, amount: parsed, date: state.date, note: note.value },
        { accounts, categories, ...(existing ? { allowArchived: [existing.accountId] } : {}) },
      );
      if (!checked.ok) { error.textContent = checked.error; return; }
      if (!existing && !(await confirmNotDuplicate(ctx, checked.value))) return;
      if (existing) await updateMovement(ctx.db, existing, checked.value, movements);
      else await addMovement(ctx.db, checked.value, movements);
      await ctx.reload();
      toast(existing ? 'Cambios guardados' : 'Guardado');
      close();
    };

    const form = h('form', { class: 'quick', novalidate: true, onsubmit: (e) => { e.preventDefault(); void save(); } },
      segmented([{ value: 'loan', label: 'Presté' }, { value: 'repayment', label: 'Me pagaron' }], state.kind, (v) => { state.kind = v; refreshLabel(); }, 'Tipo'),
      amount,
      note,
      h('div', { class: 'field' }, accountLabel, choice(usable.map((a) => ({ value: a.id, label: a.name })), state.accountId, (v) => { state.accountId = v; }, 'Cuenta')),
      field('Fecha', date),
      error,
      h('button', { type: 'submit', class: 'btn primary' }, existing ? 'Guardar cambios' : 'Guardar'),
    );

    return compact([
      form,
      existing
        ? h('button', { type: 'button', class: 'btn plain danger-text', onclick: async () => {
            const ok = await confirmSheet({ title: 'Eliminar', message: 'Lo que te deben se recalcula sin este movimiento.', confirmLabel: 'Eliminar', destructive: true });
            if (!ok) return;
            await deleteMovement(ctx.db, existing.id);
            await ctx.reload();
            toast('Eliminado');
            close();
          } }, 'Eliminar')
        : null,
    ]);
  }, { tall: true });

  if (!existing) requestAnimationFrame(() => amount.focus());
}
