// "Me deben": one place for everything owed to the user — shared spending to ask for, and cash loans.
import { loadCreds } from '../../data/cloud';
import { isLoanMovement, loanLedger, statementText } from '../../domain/loans';
import { sharedLedger, type SharedPeriod } from '../../domain/shared';
import { formatDay, fromISODate, toISODate } from '../../lib/date';
import { formatAmount, type Cents } from '../../lib/money';
import { pair } from '../pair';
import type { AppContext } from '../context';
import { h } from '../dom';
import { waitingTone } from '../format';
import { openLoanSheet, openPaymentSheet, type OwedSource } from '../sheets/loan';
import { shareText } from '../share';

export function loansScreen(ctx: AppContext): HTMLElement {
  const rows = loanLedger(ctx.data.movements);
  const owed = rows.at(-1)?.owedAfter ?? (0 as Cents);
  const today = toISODate(new Date());
  const accountName = (id: string) => ctx.data.accounts.find((a) => a.id === id)?.name ?? '?';
  const viewOnly = loadCreds()?.readOnly === true;
  const shared = sharedLedger(ctx.data.accounts, ctx.data.movements, { cutDay: ctx.settings.cutDay, payDay: ctx.settings.payDay }, today);
  const hasShared = shared.periods.some((p) => p.items.length > 0) || shared.received > 0;
  const hasLoans = ctx.data.movements.some(isLoanMovement);
  const short = (iso: string) => fromISODate(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', ...(iso.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) });

  const list: Node[] = [];
  let lastDate = '';
  for (const r of [...rows].reverse()) {
    const m = r.movement;
    if (m.date !== lastDate) {
      lastDate = m.date;
      list.push(h('h3', { class: 'day-title' }, formatDay(m.date, today)));
    }
    const label = m.type === 'loan' ? 'Préstamo' : 'Pago recibido';
    list.push(
      h(
        'button',
        { class: 'row mv-row', onclick: () => openLoanSheet(ctx, m) },
        h('span', { class: 'mv-main' }, h('span', { class: 'mv-title' }, m.note || label), h('span', { class: 'muted small' }, `${m.note ? `${label} · ` : ''}${accountName(m.accountId)}`)),
        h('span', { class: `mv-amount ${m.type === 'repayment' ? 'pos' : 'neg'}` }, formatAmount(r.delta, { plus: true })),
        h('span', { class: 'mv-bal' }, formatAmount(r.owedAfter)),
      ),
    );
  }

  const statement = () =>
    statementText(
      rows,
      { date: (iso) => fromISODate(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }), money: (c) => formatAmount(c) },
      today,
    );

  // Shared spending: the statements already closed or in progress that still have something to receive.
  const toShow = shared.periods.filter((p) => p.status !== 'future' && (p.pending > 0 || p.status === 'open'));
  const sharedNote = (p: SharedPeriod) => `${p.status === 'closed' ? 'Cerrado' : p.status === 'open' ? 'En curso' : 'Próximo'} · compartido ${formatAmount(p.total)}${p.applied > 0 ? ` · recibido ${formatAmount(p.applied)}` : ''}`;
  const sharedPart = hasShared
    ? [
        h('h3', { class: 'group-title' }, ctx.settings.sharedTagName),
        h(
          'div',
          { class: 'group shared-owed' },
          ...toShow.map((p) =>
            h('button', { class: 'row due-row', onclick: () => { ctx.reportPeriod = p.period.end; ctx.go('report'); } },
              h('span', { class: 'acc-name' }, h('span', {}, `Corte ${short(p.period.end)}`), h('span', { class: 'muted small' }, sharedNote(p))),
              h('span', { class: `acc-balance ${waitingTone(p.pending)}` }, formatAmount(p.pending)))),
          toShow.length === 0 ? h('div', { class: 'row static' }, h('span', { class: 'muted' }, 'Nada por cobrar')) : null,
          h('div', { class: 'row static total-row' }, h('span', {}, 'Por cobrar ahora'), h('span', { class: `acc-balance ${waitingTone(shared.dueNow)}` }, formatAmount(shared.dueNow))),
        ),
      ]
    : [];

  // Each option says how much is pending, so it is clear which debt a payment belongs to.
  const sources: OwedSource[] = [];
  if (hasShared) sources.push({ type: 'reimbursement', label: `${ctx.settings.sharedTagName} · ${formatAmount(shared.dueNow)}` });
  if (hasLoans) sources.push({ type: 'repayment', label: `Préstamos · ${formatAmount(owed)}` });

  return h(
    'section',
    { class: 'screen' },
    h('h1', { class: 'large-title' }, 'Me deben'),
    // Two different things, side by side but never added: shared spending ready to ask for, and loans.
    h('div', { class: 'card owed' },
      h('span', { class: 'stat-label' }, 'Por cobrar'),
      pair([
        { kind: 'shared', label: ctx.settings.sharedTagName, amount: shared.dueNow, tone: waitingTone(shared.dueNow) },
        { kind: 'plain', label: owed < 0 ? 'A tu favor' : 'Préstamos', amount: Math.abs(owed) as Cents, tone: owed === 0 ? 't-good' : 't-wait' },
      ], 'big')),
    viewOnly || sources.length === 0 ? null : h('button', { class: 'btn primary pay-in', onclick: () => openPaymentSheet(ctx, sources) }, 'Me pagaron'),
    ...sharedPart,
    h('h3', { class: 'group-title' }, hasLoans ? `Préstamos · ${formatAmount(owed)}` : 'Préstamos'),
    viewOnly
      ? null
      : h(
          'div',
          { class: 'loan-actions' },
          h('button', { class: 'btn plain', onclick: () => openLoanSheet(ctx, undefined, 'loan') }, 'Presté dinero'),
        ),
    rows.length === 0
      ? h('div', { class: 'empty small-empty' }, h('p', { class: 'muted' }, 'Aquí llevarás lo que prestas y lo que te pagan, con el saldo después de cada movimiento.'))
      : h(
          'div',
          { class: 'ledger' },
          h('div', { class: 'ledger-cols', 'aria-hidden': 'true' }, h('span', {}, 'Movimiento'), h('span', {}, 'Monto'), h('span', {}, 'Me deben')),
          ...list,
        ),
    rows.length > 0 ? h('button', { class: 'btn plain share-btn', onclick: () => void shareText(statement()) }, 'Compartir estado') : null,
  );
}
