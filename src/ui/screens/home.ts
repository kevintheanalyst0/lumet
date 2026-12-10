// Home answers three questions, in order: what has to be paid now, how the statement in progress is going, and what
// comes later. Money owed to the user is one line (its own tab has the detail) and balances sit at the bottom.
import { backupReminderDue, daysSince, getLastBackupAt } from '../../data/backup';
import { loadCreds } from '../../data/cloud';
import { balances } from '../../domain/balance';
import { cardSplit } from '../../domain/debt';
import type { PeriodDue } from '../../domain/dues';
import type { PendingSplit } from '../../domain/split';
import { pair } from '../pair';
import { expectedStatus, projectedCharges, projectionEnds } from '../../domain/expected';
import { isLoanMovement, owedToMe } from '../../domain/loans';
import { periodByEnd, periodEndFor } from '../../domain/periods';
import { sharedLedger } from '../../domain/shared';
import type { Account } from '../../domain/types';
import { fromISODate, toISODate } from '../../lib/date';
import { ZERO, add, formatAmount, sum, type Cents } from '../../lib/money';
import type { AppContext } from '../context';
import { h } from '../dom';
import { fold } from '../fold';
import { dueTone, waitingTone } from '../format';
import { payCardButton } from '../settle';
import { openAccountSheet } from '../sheets/account';

/** Don't nag before there is something worth protecting. */
const REMINDER_AFTER_MOVEMENTS = 5;

function shortDate(iso: string, today: string): string {
  const sameYear = iso.slice(0, 4) === today.slice(0, 4);
  return fromISODate(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

function periodNote(p: PeriodDue, today: string): string {
  const due = shortDate(p.period.due, today);
  if (p.status === 'closed') return today > p.period.due ? `Cerrado · venció el ${due}` : `Cerrado · pagar antes del ${due}`;
  if (p.status === 'open') return `En curso · pagar antes del ${due}`;
  const onlyShares = p.items.length > 0 && p.items.every((i) => i.kind === 'installment');
  return `${onlyShares ? 'Solo mensualidades' : 'Próximo'} · pagar antes del ${due}`;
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
    ...cards.flatMap((card, i) => cardBlocks(ctx, card, today, { first: i === 0, label: cards.length > 1 ? ` · ${card.name}` : '', viewOnly })),
    cards.length === 0 ? expectedGroup(ctx, today) : null,
    owedLine(ctx, today),
    balanceStrip(ctx, live),
  );
}

/** Now / this statement / later, for one credit card. */
function cardBlocks(ctx: AppContext, card: Account, today: string, opts: { first: boolean; label: string; viewOnly: boolean }): (Node | null)[] {
  const { movements } = ctx.data;
  const cfg = { cutDay: ctx.settings.cutDay, payDay: ctx.settings.payDay };
  const split = cardSplit(card, ctx.data.accounts, movements, cfg, today);
  const dues = split.dues;
  // Expected monthly charges sit on the first card.
  const planned = opts.first ? (ctx.settings.upcoming ?? []) : [];
  const expectedOn = (end: string) => projectedCharges(planned, ctx.data.accounts, movements, cfg, today, end).total;

  // Own and shared are two separate things for the user: two amounts everywhere, never their sum.
  const money = (split: PendingSplit, tone: (amount: Cents) => string, size: 'small' | 'big' = 'small') =>
    pair([
      { kind: 'mine', label: ctx.settings.mineTagName, amount: split.own, tone: tone(split.own) },
      { kind: 'shared', label: ctx.settings.sharedTagName, amount: split.shared, tone: tone(split.shared) },
    ], size);
  const openPeriod = (end: string) => () => { ctx.selectedAccountId = card.id; ctx.filter = { period: end, tag: 'all' }; ctx.go('movements'); };
  const periodRow = (p: PeriodDue) => {
    const more = expectedOn(p.period.end);
    return h(
      'button',
      { class: 'row due-row', onclick: openPeriod(p.period.end) },
      h('span', { class: 'acc-name' },
        h('span', {}, `Corte ${shortDate(p.period.end, today)}`),
        h('span', { class: `muted small${p.status === 'closed' && today > p.period.due ? ' late' : ''}` }, periodNote(p, today)),
        // Expected charges are the user's own: they only add to that side.
        more > 0 ? h('span', { class: 'muted small plan-note' }, `${ctx.settings.mineTagName} con previstos: ${formatAmount(add(split.of(p).own, more))}`) : null),
      money(split.of(p), (amount) => dueTone(p.status, amount)),
    );
  };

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

  // 2) The statement in progress, with the expected expenses under it.
  const currentEnd = periodEndFor(today, cfg.cutDay);
  const current = dues.periods.find((p) => p.period.end === currentEnd);

  // 3) Later statements, folded. The next one is listed even if only expected charges are on it.
  const later = dues.periods.filter((p) => p.status === 'future' && p.pending > 0);
  const nextEnd = projectionEnds(today, cfg)[1]!;
  if (expectedOn(nextEnd) > 0 && !later.some((p) => p.period.end === nextEnd)) {
    const existing = dues.periods.find((p) => p.period.end === nextEnd);
    later.push(existing ?? { period: periodByEnd(nextEnd, cfg), status: 'future', items: [], due: ZERO, shared: ZERO, mine: ZERO, untagged: ZERO, applied: ZERO, pending: ZERO });
    later.sort((a, b) => a.period.end.localeCompare(b.period.end));
  }
  const month = (iso: string) => fromISODate(iso).toLocaleDateString('es-MX', { month: 'short' });
  const range = later.length > 1 ? `${month(later[0]!.period.end)} a ${month(later.at(-1)!.period.end)}` : later.length === 1 ? shortDate(later[0]!.period.end, today) : '';

  return [
    nowCard,
    h('h3', { class: 'group-title' }, `Este corte${opts.label}`),
    current ? h('div', { class: 'group current-cut' }, periodRow(current)) : null,
    opts.first ? expectedGroup(ctx, today) : null,
    later.length > 0
      ? fold(`later-${card.id}`,
          [h('span', { class: 'acc-name' }, h('span', {}, 'Próximos cortes'), h('span', { class: 'muted small' }, range)), money(split.sumOf(later), () => '')],
          [h('div', { class: 'group' }, ...later.map(periodRow))])
      : null,
    h('div', { class: 'group' },
      h('div', { class: 'row static total-row' },
        h('span', { class: 'acc-name' }, h('span', {}, 'Toda la deuda')),
        pair([
          { kind: 'mine', label: ctx.settings.mineTagName, amount: split.all.own, tone: split.all.own > 0 ? 't-debt' : 't-good' },
          { kind: 'shared', label: ctx.settings.sharedTagName, amount: split.all.shared, tone: split.all.shared > 0 ? 't-debt' : 't-good' },
          dues.openingPending > 0 ? { kind: 'plain', label: 'Anterior', amount: dues.openingPending, tone: 't-debt' } : null,
        ]))),
    dues.advance > 0 ? h('p', { class: 'footnote' }, `Pagaste ${formatAmount(dues.advance)} de más; se aplicará a los próximos cortes.`) : null,
  ];
}

/**
 * The expected expenses of the statement in progress that have no movement yet; nothing when all are registered.
 * Home only informs: the list itself is added to and edited in Ajustes.
 */
function expectedGroup(ctx: AppContext, today: string): HTMLElement | null {
  const period = periodByEnd(periodEndFor(today, ctx.settings.cutDay), { cutDay: ctx.settings.cutDay, payDay: ctx.settings.payDay });
  const pending = expectedStatus(ctx.settings.upcoming ?? [], ctx.data.accounts, ctx.data.movements, period).rows.filter((r) => !r.movement);
  if (pending.length === 0) return null;
  return h(
    'div',
    { class: 'expected' },
    h('h3', { class: 'group-title' }, 'Falta por cobrarse'),
    h('div', { class: 'group' }, ...pending.map(({ item, date }) =>
      h('div', { class: 'row static due-row' },
        h('span', { class: 'acc-name' },
          h('span', {}, item.name),
          h('span', { class: 'muted small' }, `${date ? `~${shortDate(date, today)}` : 'Cada mes'} · ${item.via === 'card' ? 'Tarjeta' : 'Débito'}`)),
        h('span', { class: 'acc-balance t-wait' }, formatAmount(item.amount as Cents))))),
  );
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
