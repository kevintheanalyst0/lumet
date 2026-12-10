import { categoryName } from '../../domain/categories';
import { sharedLedger, reportText, type SharedItem } from '../../domain/shared';
import type { Movement } from '../../domain/types';
import { fromISODate, toISODate } from '../../lib/date';
import { formatAmount } from '../../lib/money';
import type { AppContext } from '../context';
import { select } from '../controls';
import { h } from '../dom';
import { waitingTone } from '../format';
import { shareText } from '../share';
import { openMovementSheet } from '../sheets/movement';
import { exportCut } from '../export-cut';

const short = (iso: string, today: string): string => {
  const sameYear = iso.slice(0, 4) === today.slice(0, 4);
  return fromISODate(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
};

/** The statement of shared spending for one cut: itemized card and debit, what was received, what is left to transfer. */
export function reportScreen(ctx: AppContext): HTMLElement {
  const today = toISODate(new Date());
  const cfg = { cutDay: ctx.settings.cutDay, payDay: ctx.settings.payDay };
  const ledger = sharedLedger(ctx.data.accounts, ctx.data.movements, cfg, today);
  const withData = ledger.periods.filter((p) => p.items.length > 0 || p.status === 'open');
  const fallback = [...withData].reverse().find((p) => p.status === 'closed' && p.pending > 0) ?? [...withData].reverse().find((p) => p.status === 'closed') ?? withData.find((p) => p.status === 'open') ?? withData.at(-1);
  const p = withData.find((x) => x.period.end === ctx.reportPeriod) ?? fallback;

  const back = h('button', { class: 'back', onclick: () => ctx.go('home') }, '‹ Inicio');
  if (!p) {
    return h('section', { class: 'screen' }, back, h('h1', { class: 'large-title' }, 'Reporte'),
      h('div', { class: 'empty small-empty' }, h('p', { class: 'muted' }, 'Aún no hay gastos compartidos. Marca como Compartido los gastos de tarjeta o débito que le cobras a alguien.')));
  }

  const describe = (m: Movement) => m.note || categoryName(ctx.data.categories, m.categoryId) || 'Gasto';
  const fmt = { date: (iso: string) => short(iso, today), money: (c: number) => formatAmount(c as never), describe };

  const periodSelect = select(
    [...withData].reverse().map((x) => ({
      value: x.period.end,
      label: `${short(x.period.start, today)} – ${short(x.period.end, today)}${x.status === 'open' ? ' · en curso' : x.status === 'future' ? ' · próximo' : ''}`,
    })),
    p.period.end,
    (v) => { ctx.reportPeriod = v; ctx.go('report'); },
    'Periodo',
  );

  const line = (label: string, value: string, strong = false, tone = '') =>
    h('div', { class: `row static${strong ? ' total-row' : ''}` }, h('span', { class: strong ? '' : 'muted' }, label), h('span', { class: `acc-balance ${tone}` }, value));

  const row = (i: SharedItem) =>
    h(
      'button',
      { class: 'row mv-row two', onclick: () => openMovementSheet(ctx, i.movement, i.movement.accountId) },
      h('span', { class: 'mv-main' }, h('span', { class: 'mv-title' }, describe(i.movement)),
        h('span', { class: 'muted small' }, `${short(i.date, today)}${i.kind === 'installment' ? ` · mensualidad ${i.index} de ${i.of}` : ''}`)),
      h('span', { class: 'mv-amount' }, formatAmount(i.amount)),
    );
  const list = (title: string, items: SharedItem[]) =>
    items.length === 0 ? null : h('div', {}, h('h3', { class: 'group-title' }, title), h('div', { class: 'ledger' }, ...items.map(row)));

  return h(
    'section',
    { class: 'screen' },
    back,
    h('h1', { class: 'large-title' }, 'Reporte'),
    h('div', { class: 'filters' }, periodSelect),
    h(
      'div',
      { class: 'group' },
      p.card > 0 ? line('Tarjeta', formatAmount(p.card)) : null,
      p.debit > 0 ? line('Débito', formatAmount(p.debit)) : null,
      line('Total del periodo', formatAmount(p.total)),
      p.applied > 0 ? line('Ya recibido', `-${formatAmount(p.applied)}`, false, 't-good') : null,
      line('Por transferir', formatAmount(p.pending), true, waitingTone(p.pending)),
    ),
    p.status === 'open' ? h('p', { class: 'footnote' }, 'Este corte sigue abierto: el total puede crecer hasta el día del corte.') : null,
    list('Tarjeta', p.items.filter((i) => i.source === 'card')),
    list('Débito', p.items.filter((i) => i.source === 'debit')),
    h('button', { class: 'btn primary share-btn', onclick: () => void shareText(reportText(p, fmt)) }, 'Compartir reporte'),
    h('button', { class: 'btn plain share-btn', onclick: () => void exportCut(ctx, p.period.end) }, 'Exportar Excel de este corte'),
    h('p', { class: 'footnote' }, 'Lo que recibes se aplica al corte más antiguo primero.'),
  );
}
