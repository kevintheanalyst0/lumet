import { balances } from '../../domain/balance';
import { ADJUSTMENT_NOTE, adjustmentFor, checkId, compareBalance, explain, type CuadreCheck } from '../../domain/cuadre';
import { addMovement } from '../../domain/repo';
import type { Account } from '../../domain/types';
import { toISODate } from '../../lib/date';
import { ZERO, formatAmount, parseAmount } from '../../lib/money';
import type { AppContext } from '../context';
import { h } from '../dom';
import { showSheet, toast } from '../sheet';

const LABEL: Record<Account['kind'], string> = {
  debit: 'Saldo que ves en el banco',
  cash: 'Efectivo que tienes en la mano',
  credit: 'Lo que el banco dice que debes',
};

/** Type what the bank shows; see if the app agrees; optionally record the difference or just save the check. */
export function openCuadreSheet(ctx: AppContext, account: Account): void {
  const input = h('input', { type: 'text', inputmode: 'decimal', class: 'amount-input', placeholder: '$0.00', autocomplete: 'off', 'aria-label': LABEL[account.kind] });
  const result = h('p', { class: 'sheet-text', role: 'status' });
  const actions = h('div', { class: 'dyn' });
  const error = h('p', { class: 'form-error', role: 'alert' });

  const saveCheck = async (bank: number, diff: number) => {
    const rec: CuadreCheck = { id: checkId(account.id), accountId: account.id, at: new Date().toISOString(), bank, diff };
    await ctx.db.put('meta', rec);
  };

  const draw = () => {
    const raw = input.value.trim();
    const bank = raw === '' ? null : parseAmount(raw);
    actions.replaceChildren();
    result.textContent = '';
    error.textContent = '';
    if (raw !== '' && bank === null) { error.textContent = 'El monto no es válido'; return; }
    if (bank === null) return;
    const balance = balances([account], ctx.data.movements).get(account.id) ?? ZERO;
    const r = compareBalance(account, balance, bank);
    result.textContent = explain(account, r);
    result.className = `sheet-text ${r.status === 'match' ? 'cuadre-ok' : 'cuadre-diff'}`;
    const done = async (adjust: boolean) => {
      const draft = adjust ? adjustmentFor(account, r, toISODate(new Date())) : undefined;
      if (draft) await addMovement(ctx.db, draft, ctx.data.movements);
      await saveCheck(bank, adjust ? 0 : r.diff);
      await ctx.reload();
      toast(r.status === 'match' ? 'Cuadre guardado' : adjust ? 'Diferencia registrada' : 'Revisión guardada');
      close();
    };
    actions.append(
      ...(r.status === 'match'
        ? [h('button', { type: 'button', class: 'btn primary', onclick: () => void done(false) }, 'Guardar revisión')]
        : [
            h('button', { type: 'button', class: 'btn primary', onclick: () => void done(true) }, `Registrar la diferencia (${formatAmount(Math.abs(r.diff) as never)})`),
            h('p', { class: 'sheet-text small' }, `Crea un movimiento "${ADJUSTMENT_NOTE}" de hoy que puedes editar o borrar cuando descubras qué fue.`),
            h('button', { type: 'button', class: 'btn plain', onclick: () => void done(false) }, 'Guardar revisión sin registrar'),
          ]),
    );
  };

  let close: () => void = () => undefined;
  close = showSheet(`Cuadrar ${account.name}`, () => [
    h('p', { class: 'sheet-text' }, `${LABEL[account.kind]}:`),
    input,
    result,
    error,
    actions,
  ]);
  input.addEventListener('input', draw);
  requestAnimationFrame(() => input.focus());
}
