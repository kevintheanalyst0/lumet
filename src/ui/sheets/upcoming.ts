import type { Upcoming } from '../../data/settings';
import { saveSettings } from '../../data/settings';
import { formatAmount, parseAmount } from '../../lib/money';
import type { AppContext } from '../context';
import { field, segmented } from '../controls';
import { compact, h } from '../dom';
import { plainAmount } from '../format';
import { confirmSheet, showSheet, toast } from '../sheet';

/** Add or edit an expense the user expects next month (feeds the "gastos previstos" table of the Excel). */
export function openUpcomingSheet(ctx: AppContext, existing?: Upcoming): void {
  const state = { via: existing?.via ?? ('debit' as Upcoming['via']) };
  const name = h('input', { type: 'text', maxlength: 40, value: existing?.name ?? '', placeholder: 'Nombre (ej. Suscripción)', autocomplete: 'off', 'aria-label': 'Nombre' });
  const amount = h('input', { type: 'text', inputmode: 'decimal', class: 'amount-input', placeholder: '$0.00', autocomplete: 'off', 'aria-label': 'Monto', value: existing ? plainAmount(existing.amount as never) : '' });
  const day = h('input', { type: 'text', inputmode: 'numeric', maxlength: 2, value: existing?.day ? String(existing.day) : '', placeholder: 'Vacío = cada mes', autocomplete: 'off', 'aria-label': 'Día aproximado' });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const all = ctx.settings.upcoming ?? [];

  const persist = async (next: Upcoming[]) => {
    await saveSettings(ctx.db, { ...ctx.settings, upcoming: next });
    await ctx.reload();
  };

  showSheet(existing ? 'Editar gasto previsto' : 'Nuevo gasto previsto', (close) => compact([
    name,
    amount,
    field('Día aproximado del mes', day),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Se paga con'),
      segmented([{ value: 'debit', label: 'Débito' }, { value: 'card', label: 'Tarjeta' }], state.via, (v) => { state.via = v; }, 'Se paga con')),
    error,
    h('button', { type: 'button', class: 'btn primary', onclick: async () => {
      error.textContent = '';
      const amt = parseAmount(amount.value.trim());
      const d = day.value.trim() === '' ? undefined : Number(day.value);
      if (!name.value.trim()) { error.textContent = 'Escribe un nombre'; return; }
      if (!amt || amt <= 0) { error.textContent = 'Escribe un monto mayor a cero'; return; }
      if (d !== undefined && (!Number.isInteger(d) || d < 1 || d > 31)) { error.textContent = 'El día debe estar entre 1 y 31'; return; }
      const item: Upcoming = { id: existing?.id ?? crypto.randomUUID(), name: name.value.trim(), amount: amt, ...(d ? { day: d } : {}), via: state.via };
      await persist(existing ? all.map((u) => (u.id === existing.id ? item : u)) : [...all, item]);
      toast('Guardado');
      close();
    } }, 'Guardar'),
    existing
      ? h('button', { type: 'button', class: 'btn plain danger-text', onclick: async () => {
          const ok = await confirmSheet({ title: 'Eliminar gasto previsto', message: `${existing.name} (${formatAmount(existing.amount as never)}) saldrá de la tabla del Excel.`, confirmLabel: 'Eliminar', destructive: true });
          if (!ok) return;
          await persist(all.filter((u) => u.id !== existing.id));
          toast('Eliminado');
          close();
        } }, 'Eliminar')
      : null,
  ]));
  requestAnimationFrame(() => name.focus());
}
