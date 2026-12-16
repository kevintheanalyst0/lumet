// Home answers, in order: what has to be paid now, what is owed on the card in all, what others owe the user and
// what money there is. Statement detail and expected expenses live in Movimientos.
import { backupReminderDue, daysSince, getLastBackupAt } from '../../data/backup';
import { loadCreds } from '../../data/cloud';
import { balances } from '../../domain/balance';
import { cardSplit } from '../../domain/debt';
import { pair } from '../pair';
import { isLoanMovement, owedToMe } from '../../domain/loans';
import { sharedLedger } from '../../domain/shared';
import type { Account } from '../../domain/types';
import { fromISODate, toISODate } from '../../lib/date';
import { ZERO, add, formatAmount, sum, type Cents } from '../../lib/money';
import type { AppContext } from '../context';
import { h } from '../dom';
import { waitingTone } from '../format';
import { payCardButton } from '../settle';
import { openAccountSheet } from '../sheets/account';

/** Don't nag before there is something worth protecting. */
const REMINDER_AFTER_MOVEMENTS = 5;

function shortDate(iso: string, today: string): string {
  const sameYear = iso.slice(0, 4) === today.slice(0, 4);
  return fromISODate(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

export async function homeScreen(ctx: AppContext): Promise<HTMLElement> {
  const { accounts, movements } = ctx.data;
  const live = accounts.filter((a) => !a.archived);
  const viewOnly = loadCreds()?.readOnly === true;
  const now = new Date();
  const today = toISODate(now);

  const last = await getLastBackupAt(ctx.db);
  // With the cloud copy on, the file reminder is noise (a failing upload has its own card below).
  const reminder =
    !loadCreds() && movements.length >= REMINDER_AFTER_MOVEMENTS && backupReminderDue(last, now)
      ? h(
          'button',
          { class: 'card reminder', onclick: () => ctx.go('settings') },
          h('strong', {}, last ? `Último respaldo hace ${daysSince(last, now)} días` : 'Aún no tienes un respaldo'),
          h('span', {}, 'Guarda una copia para no perder tus datos'),
        )
      : null;
  const cloudFailed = loadCreds() ? ctx.cloud.status().error : undefined;
  const cloudCard = cloudFailed
    ? h('button', { class: 'card reminder', onclick: () => ctx.go('settings') }, h('strong', {}, viewOnly ? 'No se pudo actualizar desde la nube' : 'No se pudo subir el respaldo a la nube'), h('span', {}, cloudFailed))
    : null;

  if (live.length === 0) {
    return h(
      'section',
      { class: 'screen' },
      h('h1', { class: 'large-title' }, 'Inicio'),
      h(
        'div',
        { class: 'empty' },
        h('div', { class: 'empty-ring', 'aria-hidden': 'true' }),
        h('p', {}, 'Empieza agregando tus cuentas.'),
        h('p', { class: 'muted' }, 'Por ejemplo, tu débito, tu tarjeta y tu efectivo.'),
        h('button', { class: 'btn primary inline', onclick: () => openAccountSheet(ctx) }, 'Agregar cuenta'),
      ),
    );
  }

  const cards = live.filter((a) => a.kind === 'credit');
  return h(
    'section',
    { class: 'screen' },
    h('h1', { class: 'large-title' }, 'Inicio'),
    reminder,
    cloudCard,
    ...cards.flatMap((card) => cardBlocks(ctx, card, today, { label: cards.length > 1 ? ` · ${card.name}` : '', viewOnly })),
    owedLine(ctx, today),
    balanceStrip(ctx, live),
  );
}

/** Due now and the whole debt, for one credit card. */
function cardBlocks(ctx: AppContext, card: Account, today: string, opts: { label: string; viewOnly: boolean }): (Node | null)[] {
  const { movements } = ctx.data;
  const cfg = { cutDay: ctx.settings.cutDay, payDay: ctx.settings.payDay };
  const split = cardSplit(card, ctx.data.accounts, movements, cfg, today);
  const dues = split.dues;
  const openPeriod = (end: string) => () => { ctx.selectedAccountId = card.id; ctx.filter = { period: end, tag: 'all' }; ctx.go('movements'); };
  // Everything the card says is owed, installments not yet charged included: the figure to compare with the bank.
  const debt = add(dues.openingPending, sum(dues.periods.filter((p) => p.pending > 0).map((p) => p.pending)));

  // 1) Now: closed statements still owed (and any debt from before the first movement).
  const overdue = dues.periods.filter((p) => p.status === 'closed' && p.pending > 0);
  const nowAmount = add(dues.openingPending, sum(overdue.map((p) => p.pending)));
  const first = overdue[0];
  const nowNote = first
    ? `${today > first.period.due ? 'Venció' : 'Pagar antes'} ${today > first.period.due ? 'el' : 'del'} ${shortDate(first.period.due, today)}`
    : nowAmount > 0 ? 'Saldo anterior' : 'No hay ningún corte cerrado pendiente';
  const nowCard = h(
    'div',
    { class: 'card now' },
    h(first ? 'button' : 'div', { class: 'now-main', onclick: first ? openPeriod(first.period.end) : null },
      h('span', { class: 'stat-label' }, nowAmount > 0 ? `Por pagar ahora${opts.label}` : `Al día${opts.label}`),
      nowAmount > 0
        ? pair([
            overdue.length > 0 ? { kind: 'mine', label: ctx.settings.mineTagName, amount: split.sumOf(overdue).own, tone: split.sumOf(overdue).own > 0 ? 't-debt' : 't-good' } : null,
            overdue.length > 0 ? { kind: 'shared', label: ctx.settings.sharedTagName, amount: split.sumOf(overdue).shared, tone: split.sumOf(overdue).shared > 0 ? 't-debt' : 't-good' } : null,
            dues.openingPending > 0 ? { kind: 'plain', label: 'Anterior', amount: dues.openingPending, tone: 't-debt' } : null,
          ], 'big')
        : h('span', { class: 'now-amount t-good' }, formatAmount(ZERO)),
      h('span', { class: `muted small${first && today > first.period.due ? ' late' : ''}` }, nowNote)),
    opts.viewOnly ? null : payCardButton(ctx, card, today),
  );

  return [
    nowCard,
    h('div', { class: 'group' },
      h('div', { class: 'row static total-row' },
        h('span', { class: 'acc-name' }, h('span', {}, 'Toda la deuda')),
        pair([
          { kind: 'mine', label: ctx.settings.mineTagName, amount: split.all.own, tone: split.all.own > 0 ? 't-debt' : 't-good' },
          { kind: 'shared', label: ctx.settings.sharedTagName, amount: split.all.shared, tone: split.all.shared > 0 ? 't-debt' : 't-good' },
          dues.openingPending > 0 ? { kind: 'plain', label: 'Anterior', amount: dues.openingPending, tone: 't-debt' } : null,
          { kind: 'total', label: 'Total', amount: debt, tone: debt > 0 ? 't-debt' : 't-good' },
        ]))),
    dues.advance > 0 ? h('p', { class: 'footnote' }, `Pagaste ${formatAmount(dues.advance)} de más; se aplicará a los próximos cortes.`) : null,
  ];
}

/** One line for everything owed to the user: shared spending ready to ask for, plus loans. */
function owedLine(ctx: AppContext, today: string): HTMLElement | null {
  const { movements } = ctx.data;
  const cfg = { cutDay: ctx.settings.cutDay, payDay: ctx.settings.payDay };
  const shared = sharedLedger(ctx.data.accounts, movements, cfg, today);
  const hasShared = shared.periods.some((p) => p.items.length > 0) || shared.received > 0;
  const hasLoans = movements.some(isLoanMovement);
  if (!hasShared && !hasLoans) return null;
  const loans = owedToMe(movements);
  return h('div', { class: 'group owed-line' },
    h('button', { class: 'row due-row', onclick: () => ctx.go('loans') },
      h('span', { class: 'acc-name' }, h('span', {}, 'Me deben')),
      pair([
        hasShared ? { kind: 'shared', label: ctx.settings.sharedTagName, amount: shared.dueNow, tone: waitingTone(shared.dueNow) } : null,
        hasLoans ? { kind: 'plain', label: loans < 0 ? 'A tu favor' : 'Préstamos', amount: Math.abs(loans) as Cents, tone: loans === 0 ? 't-good' : 't-wait' } : null,
      ])));
}

/** The money there is, by kind of account. The card is not here: its debt is shown divided, never as one figure. */
function balanceStrip(ctx: AppContext, live: readonly Account[]): HTMLElement {
  const bal = balances(live, ctx.data.movements);
  const sumOf = (kind: Account['kind']) => live.filter((a) => a.kind === kind).reduce((acc, a) => add(acc, bal.get(a.id) ?? ZERO), ZERO);
  const firstOf = (kind: Account['kind']) => live.find((a) => a.kind === kind);
  const open = (kind: Account['kind']) => () => { ctx.selectedAccountId = firstOf(kind)?.id; ctx.go('movements'); };
  const cells = [
    firstOf('debit') ? { label: 'Débito', value: sumOf('debit'), tone: sumOf('debit') < 0 ? 't-debt' : '', onclick: open('debit') } : null,
    firstOf('cash') ? { label: 'Efectivo', value: sumOf('cash'), tone: sumOf('cash') < 0 ? 't-debt' : '', onclick: open('cash') } : null,
  ].filter((c): c is { label: string; value: Cents; tone: string; onclick: () => void } => c !== null);
  return h('div', { class: 'saldos' }, ...cells.map((c) =>
    h('button', { class: 'card stat', onclick: c.onclick }, h('span', { class: 'stat-label' }, c.label), h('span', { class: `stat-value ${c.tone}` }, formatAmount(c.value)))));
}
