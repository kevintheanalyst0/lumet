import { ACCOUNT_KIND_LABEL, type Account, type AccountKind } from '../../domain/types';
import { archiveAccount, createAccount, updateAccount } from '../../domain/repo';
import { ZERO, parseAmount, type Cents } from '../../lib/money';
import type { AppContext } from '../context';
import { field, segmented } from '../controls';
import { compact, h } from '../dom';
import { plainAmount } from '../format';
import { confirmSheet, showSheet, toast } from '../sheet';

const KINDS = (Object.keys(ACCOUNT_KIND_LABEL) as AccountKind[]).map((value) => ({ value, label: ACCOUNT_KIND_LABEL[value] }));

/** Create (no `existing`) or edit an account. The kind is fixed after creation because it defines what the balance means. */
export function openAccountSheet(ctx: AppContext, existing?: Account): void {
  let kind: AccountKind = existing?.kind ?? 'debit';
  const name = h('input', { type: 'text', placeholder: 'Ej. Débito, Efectivo…', maxlength: 30, value: existing?.name ?? '', autocomplete: 'off' });
  const opening = h('input', {
    type: 'text', inputmode: 'decimal', placeholder: '0.00', autocomplete: 'off',
    value: existing ? plainAmount((existing.kind === 'credit' ? -existing.openingBalance : existing.openingBalance) as Cents) : '',
  });
  const openingLabel = h('span', { class: 'field-label' });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const hasHistory = existing ? ctx.data.movements.some((m) => m.accountId === existing.id || m.toAccountId === existing.id) : false;

  const refreshLabel = () => {
    openingLabel.textContent = existing && hasHistory
      ? kind === 'credit' ? 'Lo que debías antes del primer movimiento' : 'Saldo antes del primer movimiento'
      : kind === 'credit' ? 'Lo que debes hoy' : 'Saldo de hoy';
  };

  showSheet(existing ? 'Editar cuenta' : 'Nueva cuenta', (close) => {
    const kindControl = existing
      ? h('p', { class: 'muted fixed-kind' }, `Tipo: ${ACCOUNT_KIND_LABEL[existing.kind]}`)
      : segmented(KINDS, kind, (v) => { kind = v; refreshLabel(); }, 'Tipo de cuenta');
    refreshLabel();

    const save = async () => {
      error.textContent = '';
      const raw = opening.value.trim();
      const parsed = raw === '' ? ZERO : parseAmount(raw);
      if (parsed === null) { error.textContent = 'El monto no es válido'; return; }
      const r = existing
        ? await updateAccount(ctx.db, existing, { name: name.value, openingBalance: parsed }, ctx.data.accounts)
        : await createAccount(ctx.db, { name: name.value, kind, openingBalance: parsed }, ctx.data.accounts);
      if (!r.ok) { error.textContent = r.error; return; }
      if (!existing) ctx.selectedAccountId = r.value.id;
      await ctx.reload();
      toast('Guardado');
      close();
    };

    return compact([
      kindControl,
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Nombre'), name),
      h('label', { class: 'field' }, openingLabel, opening),
      error,
      h('button', { type: 'button', class: 'btn primary', onclick: save }, 'Guardar'),
      existing
        ? h('button', { type: 'button', class: 'btn plain danger-text', onclick: async () => {
            const ok = await confirmSheet({
              title: 'Archivar cuenta',
              message: 'La cuenta se oculta pero conserva todo su historial. Puedes restaurarla desde Ajustes.',
              confirmLabel: 'Archivar',
              destructive: true,
            });
            if (!ok) return;
            await archiveAccount(ctx.db, existing, true);
            if (ctx.selectedAccountId === existing.id) ctx.selectedAccountId = undefined;
            await ctx.reload();
            toast('Cuenta archivada');
            close();
          } }, 'Archivar cuenta')
        : null,
    ]);
  });
  requestAnimationFrame(() => name.focus());
}
