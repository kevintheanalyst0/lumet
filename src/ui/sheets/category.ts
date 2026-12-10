import type { Category, CategoryKind } from '../../domain/types';
import { addCategory, deleteCategory, renameCategory } from '../../domain/repo';
import type { AppContext } from '../context';
import { compact, h } from '../dom';
import { confirmSheet, showSheet, toast } from '../sheet';

/** Add (with `kind`) or rename/delete (with `existing`) a category. */
export function openCategorySheet(ctx: AppContext, target: { kind: CategoryKind } | { existing: Category }): void {
  const existing = 'existing' in target ? target.existing : undefined;
  const kind = existing ? existing.kind : (target as { kind: CategoryKind }).kind;
  const name = h('input', { type: 'text', maxlength: 24, value: existing?.name ?? '', placeholder: 'Nombre', autocomplete: 'off' });
  const error = h('p', { class: 'form-error', role: 'alert' });

  showSheet(existing ? 'Editar categoría' : kind === 'expense' ? 'Nueva categoría de gasto' : 'Nueva categoría de ingreso', (close) => compact([
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Nombre'), name),
    error,
    h('button', { type: 'button', class: 'btn primary', onclick: async () => {
      error.textContent = '';
      const r = existing
        ? await renameCategory(ctx.db, existing, name.value, ctx.data.categories)
        : await addCategory(ctx.db, name.value, kind, ctx.data.categories);
      if (!r.ok) { error.textContent = r.error; return; }
      await ctx.reload();
      toast('Guardado');
      close();
    } }, 'Guardar'),
    existing
      ? h('button', { type: 'button', class: 'btn plain danger-text', onclick: async () => {
          const used = ctx.data.movements.filter((m) => m.categoryId === existing.id).length;
          const ok = await confirmSheet({
            title: 'Eliminar categoría',
            message: used > 0 ? `${used} movimientos quedarán sin categoría. Sus montos no cambian.` : 'No tiene movimientos.',
            confirmLabel: 'Eliminar',
            destructive: true,
          });
          if (!ok) return;
          await deleteCategory(ctx.db, existing.id);
          await ctx.reload();
          toast('Categoría eliminada');
          close();
        } }, 'Eliminar categoría')
      : null,
  ]));
  requestAnimationFrame(() => name.focus());
}
