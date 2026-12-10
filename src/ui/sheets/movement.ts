import { categoryName, sortByUsage, usageCounts } from '../../domain/categories';
import { reorder } from '../../domain/balance';
import { addMovement, deleteMovement, moveMovement, savePrefs, updateMovement } from '../../domain/repo';
import type { ExpenseTag, Movement, MovementType } from '../../domain/types';
import { defaultTag, isTaggable, validateMovement } from '../../domain/validate';
import { fromISODate, toISODate } from '../../lib/date';
import { formatAmount, parseAmount, type Cents } from '../../lib/money';
import { INSTALLMENT_COUNTS, firstChargeOptions, splitAmount } from '../../domain/installments';
import type { AppContext } from '../context';
import { confirmNotDuplicate } from '../duplicate';
import { choice, chips, field, segmented, select } from '../controls';
import { compact, h } from '../dom';
import { plainAmount } from '../format';
import { confirmSheet, showSheet, toast } from '../sheet';
import { isLoanMovement } from '../../domain/loans';
import { openAccountSheet } from './account';
import { openLoanSheet } from './loan';

const TYPES: { value: MovementType; label: string }[] = [
  { value: 'expense', label: 'Gasto' },
  { value: 'income', label: 'Ingreso' },
  { value: 'transfer', label: 'Transferencia' },
  { value: 'reimbursement', label: 'Reembolso' },
];

/**
 * Quick add (no `existing`) or edit. Opens with the last used account and type, the cursor in the amount and the
 * numeric keypad up, so the common case is: type the amount, tap a category, save.
 * `viewAccountId` is the account whose ledger the user is looking at (used for in-day reordering).
 */
export interface MovementPreset {
  type: MovementType;
  accountId?: string;
  toAccountId?: string;
  amount?: Cents;
  note?: string;
  /** Sheet title, e.g. "Me pagaron". */
  title?: string;
}

export function openMovementSheet(ctx: AppContext, existing?: Movement, viewAccountId?: string, preset?: MovementPreset): void {
  if (existing && isLoanMovement(existing)) {
    openLoanSheet(ctx, existing);
    return;
  }
  const { accounts, categories, movements } = ctx.data;
  const usable = accounts.filter((a) => !a.archived || (existing && (a.id === existing.accountId || a.id === existing.toAccountId)));
  if (usable.length === 0) {
    toast('Primero agrega una cuenta');
    openAccountSheet(ctx);
    return;
  }

  const preferred = (id: string | undefined) => usable.find((a) => a.id === id)?.id;
  const state = {
    type: existing?.type ?? preset?.type ?? ctx.prefs.lastType ?? ('expense' as MovementType),
    accountId: existing?.accountId ?? preferred(preset?.accountId) ?? preferred(viewAccountId) ?? preferred(ctx.prefs.lastAccountId) ?? usable[0]!.id,
    toAccountId: (existing?.toAccountId ?? preset?.toAccountId) as string | undefined,
    categoryId: existing?.categoryId as string | undefined,
    tag: existing?.tag as ExpenseTag | undefined,
    date: existing?.date ?? toISODate(new Date()),
    msi: Boolean(existing?.installments),
    count: existing?.installments?.count ?? 6,
    firstCharge: existing?.installments?.firstCharge ?? '',
  };
  // Until the user picks one, the first payment follows the purchase date (the statement that carries the purchase).
  let firstTouched = Boolean(existing?.installments);
  let tagTouched = Boolean(existing?.tag);
  const cutDay = ctx.settings.cutDay;

  const amount = h('input', {
    type: 'text', inputmode: 'decimal', class: 'amount-input', placeholder: '$0.00', autocomplete: 'off',
    'aria-label': 'Monto', value: existing ? plainAmount(existing.amount) : preset?.amount && preset.amount > 0 ? plainAmount(preset.amount) : '',
  });
  const note = h('input', { type: 'text', maxlength: 120, placeholder: 'Nota (opcional)', autocomplete: 'off', value: existing?.note ?? preset?.note ?? '' });
  const date = h('input', { type: 'date', value: state.date, onchange: () => { state.date = date.value; drawDynamic(); } });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const dynamic = h('div', { class: 'dyn' });
  const msiHint = h('p', { class: 'sheet-text small' });
  const longDay = (iso: string) => fromISODate(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
  const shortDay = (iso: string) => fromISODate(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });

  const updateHint = () => {
    const total = parseAmount(amount.value.trim());
    if (!total || total <= 0 || !state.firstCharge) {
      msiHint.textContent = 'Escribe el monto total de la compra. Se suma completo a tu deuda; cada corte solo pagas una mensualidad.';
      return;
    }
    const shares = splitAmount(total, state.count);
    const last = shares[shares.length - 1]!;
    msiHint.textContent = `Hoy se suma ${formatAmount(total)} a tu deuda. Cada corte pagas ${formatAmount(shares[0]!)}${last !== shares[0] ? ` (la última, ${formatAmount(last)})` : ''}, ${state.count} meses desde el ${longDay(state.firstCharge)}.`;
  };

  const accountOptions = usable.map((a) => ({ value: a.id, label: a.name }));
  const tagNames = { shared: ctx.settings.sharedTagName, mine: ctx.settings.mineTagName };

  const drawDynamic = () => {
    const isTransfer = state.type === 'transfer';
    const isReimbursement = state.type === 'reimbursement';
    // A reimbursement lands in debit or cash, never on a card.
    if (isReimbursement && accounts.find((a) => a.id === state.accountId)?.kind === 'credit') {
      state.accountId = usable.find((a) => a.kind !== 'credit')?.id ?? state.accountId;
    }
    const from = accounts.find((a) => a.id === state.accountId);
    // Until the user picks one, the tag follows the account (card -> shared, debit -> mine).
    if (from && !tagTouched) state.tag = defaultTag(from.kind);
    const tag = state.tag ?? (from ? defaultTag(from.kind) : 'shared');
    const counts = usageCounts(movements);
    const cats = sortByUsage(categories.filter((c) => c.kind === state.type), counts);
    if (!isTransfer && state.categoryId && !cats.some((c) => c.id === state.categoryId)) state.categoryId = undefined;

    const isCreditExpense = state.type === 'expense' && from?.kind === 'credit';
    const accountPool = isReimbursement ? usable.filter((a) => a.kind !== 'credit') : usable;
    const poolOptions = accountPool.map((a) => ({ value: a.id, label: a.name }));
    const options = firstChargeOptions(state.date, cutDay);
    if (!firstTouched) state.firstCharge = options[0];
    const firstItems = [...new Set([...options, state.firstCharge].filter(Boolean))].sort();
    const countItems = [...new Set([...INSTALLMENT_COUNTS, state.count])].sort((a, b) => a - b);

    const accountChoice = accountPool.length <= 4
      ? choice(poolOptions, state.accountId, (v) => { state.accountId = v; drawDynamic(); }, 'Cuenta')
      : select(poolOptions, state.accountId, (v) => { state.accountId = v; drawDynamic(); }, 'Cuenta');

    // Order matters on a phone with the numeric keypad up: category first, then the (usually right) account.
    dynamic.replaceChildren(
      ...compact(
        isTransfer
          ? [
              field('De', select(accountOptions, state.accountId, (v) => { state.accountId = v; drawDynamic(); }, 'Cuenta origen')),
              usable.length < 2
                ? h('p', { class: 'muted' }, 'Necesitas al menos dos cuentas para transferir.')
                : field('A', select(
                    [{ value: '', label: 'Elige…' }, ...accountOptions.filter((o) => o.value !== state.accountId)],
                    state.toAccountId && state.toAccountId !== state.accountId ? state.toAccountId : '',
                    (v) => { state.toAccountId = v || undefined; },
                    'Cuenta destino',
                  )),
              accounts.find((a) => a.id === state.toAccountId)?.kind === 'credit'
                ? h('p', { class: 'sheet-text small' }, 'Pago de tarjeta: baja tu deuda empezando por el corte más antiguo.')
                : null,
            ]
          : isReimbursement
          ? [
              h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Entra a'), accountChoice),
              h('p', { class: 'sheet-text small' }, 'No cuenta como ingreso: baja lo que te deben del corte más antiguo.'),
            ]
          : [
              h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Categoría'),
                cats.length === 0
                  ? h('p', { class: 'muted' }, 'No hay categorías. Agrégalas en Ajustes.')
                  : chips(cats.map((c) => ({ value: c.id, label: c.name })), state.categoryId, (v) => { state.categoryId = v; }, 'Categoría')),
              h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Cuenta'), accountChoice),
              state.type === 'expense' && from && isTaggable(from.kind)
                ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Etiqueta'),
                    segmented([{ value: 'shared', label: tagNames.shared }, { value: 'mine', label: tagNames.mine }], tag, (v) => { state.tag = v; tagTouched = true; }, 'Etiqueta del gasto'))
                : null,
              isCreditExpense
                ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Forma de pago'),
                    segmented([{ value: 'one', label: 'Un pago' }, { value: 'msi', label: 'A meses (MSI)' }], state.msi ? 'msi' : 'one', (v) => { state.msi = v === 'msi'; drawDynamic(); }, 'Forma de pago'))
                : null,
              isCreditExpense && state.msi
                ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Meses'),
                    choice(countItems.map((n) => ({ value: String(n), label: String(n) })), String(state.count), (v) => { state.count = Number(v); updateHint(); }, 'Meses'))
                : null,
              isCreditExpense && state.msi
                ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Primer cobro (fecha de corte)'),
                    choice(firstItems.map((d) => ({ value: d, label: shortDay(d) })), state.firstCharge, (v) => { state.firstCharge = v; firstTouched = true; updateHint(); }, 'Primer cobro'),
                    msiHint)
                : null,
            ],
      ),
    );
    updateHint();
  };
  amount.addEventListener('input', updateHint);
  if (state.type === 'transfer' && state.toAccountId === state.accountId) state.toAccountId = undefined;

  showSheet(existing ? 'Editar movimiento' : (preset?.title ?? 'Nuevo movimiento'), (close) => {
    const save = async () => {
      error.textContent = '';
      const raw = amount.value.trim();
      const parsed = raw === '' ? null : parseAmount(raw);
      if (raw !== '' && parsed === null) { error.textContent = 'El monto no es válido'; return; }
      const checked = validateMovement(
        {
          type: state.type, accountId: state.accountId, toAccountId: state.toAccountId, amount: parsed,
          date: state.date, categoryId: state.categoryId, note: note.value, tag: state.tag,
          installments: state.msi ? { count: state.count, firstCharge: state.firstCharge } : undefined,
        },
        { accounts, categories, cutDay, ...(existing ? { allowArchived: [existing.accountId, ...(existing.toAccountId ? [existing.toAccountId] : [])] } : {}) },
      );
      if (!checked.ok) { error.textContent = checked.error; return; }
      if (!existing && !(await confirmNotDuplicate(ctx, checked.value))) return;
      if (existing) await updateMovement(ctx.db, existing, checked.value, movements);
      else await addMovement(ctx.db, checked.value, movements);
      await savePrefs(ctx.db, { id: 'prefs', lastAccountId: state.accountId, lastType: state.type });
      ctx.selectedAccountId = state.accountId;
      await ctx.reload();
      toast(existing ? 'Cambios guardados' : 'Guardado');
      close();
    };

    const contextAccount = viewAccountId ?? existing?.accountId;
    const canMove = (dir: 'up' | 'down') => (existing && contextAccount ? reorder(movements, contextAccount, existing.id, dir).length > 0 : false);
    const move = (dir: 'up' | 'down') => async () => {
      if (!existing || !contextAccount) return;
      await moveMovement(ctx.db, movements, contextAccount, existing.id, dir);
      await ctx.reload();
      close();
    };

    const form = h('form', { class: 'quick', novalidate: true, onsubmit: (e) => { e.preventDefault(); void save(); } },
      segmented(TYPES, state.type, (v) => { state.type = v; error.textContent = ''; drawDynamic(); }, 'Tipo de movimiento'),
      amount,
      dynamic,
      note,
      field('Fecha', date),
      error,
      h('button', { type: 'submit', class: 'btn primary' }, existing ? 'Guardar cambios' : 'Guardar'),
    );
    drawDynamic();

    const extras = existing
      ? compact([
          canMove('up') || canMove('down')
            ? h('div', { class: 'reorder' }, h('span', { class: 'muted' }, 'Orden dentro del día'),
                h('button', { type: 'button', class: 'mini', disabled: !canMove('up'), onclick: move('up') }, '↑ Antes'),
                h('button', { type: 'button', class: 'mini', disabled: !canMove('down'), onclick: move('down') }, '↓ Después'))
            : null,
          h('button', { type: 'button', class: 'btn plain danger-text', onclick: async () => {
              const label = categoryName(categories, existing.categoryId) ?? (existing.type === 'transfer' ? 'Transferencia' : 'Movimiento');
              const ok = await confirmSheet({ title: 'Eliminar movimiento', message: `${label}: los saldos se recalculan sin él.`, confirmLabel: 'Eliminar', destructive: true });
              if (!ok) return;
              await deleteMovement(ctx.db, existing.id);
              await ctx.reload();
              toast('Movimiento eliminado');
              close();
            } }, 'Eliminar movimiento'),
        ])
      : [];
    return [form, ...extras];
  }, { tall: true });

  if (!existing) requestAnimationFrame(() => amount.focus());
}
