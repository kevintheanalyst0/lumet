// Home answers, in order: what is owed on the card and what has to be paid now, the quick actions, what one cut
// charged, what others owe the user and what money there is. Statement detail and expected expenses live in Movimientos.
import { backupReminderDue, daysSince, getLastBackupAt } from '../../data/backup';
import { loadCreds } from '../../data/cloud';
import { balances } from '../../domain/balance';
import { cardSplit } from '../../domain/debt';
import { cardDues } from '../../domain/dues';
import { periodEndFor } from '../../domain/periods';
import { pair } from '../pair';
import { isLoanMovement, owedToMe } from '../../domain/loans';
import { sharedLedger } from '../../domain/shared';
import type { Account } from '../../domain/types';
import { fromISODate, toISODate } from '../../lib/date';
import { ZERO, add, formatAmount, sum, type Cents } from '../../lib/money';
import type { AppContext } from '../context';
import { h, icon } from '../dom';
import { waitingTone } from '../format';
import { payCard } from '../settle';
import { openMovementSheet } from '../sheets/movement';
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
      homeHeader(ctx),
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
    homeHeader(ctx),
    reminder,
    cloudCard,
    ...cards.flatMap((card) => heroBlocks(ctx, card, today, cards.length > 1 ? ` · ${card.name}` : '')),
    viewOnly ? null : quickActions(ctx, cards, today),
    ...cutBlocks(ctx, cards, today),
    owedLine(ctx, today),
    accountList(ctx, live),
  );
}

const GEAR = '<path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2.2"/><circle cx="8" cy="16" r="2.2"/>';
const cfgOf = (ctx: AppContext) => ({ cutDay: ctx.settings.cutDay, payDay: ctx.settings.payDay });

function homeHeader(ctx: AppContext): HTMLElement {
  return h('header', { class: 'home-head' },
    h('h1', {}, 'Lumet'),
    h('button', { class: 'round', 'aria-label': 'Ajustes', onclick: () => ctx.go('settings') }, icon(GEAR)));
}

/** The dark card: the card's whole debt on top (to compare with the bank), and below it what has to be paid now. */
function heroBlocks(ctx: AppContext, card: Account, today: string, suffix: string): (Node | null)[] {
  const split = cardSplit(card, ctx.data.accounts, ctx.data.movements, cfgOf(ctx), today);
  const dues = split.dues;
  // Everything the card says is owed, installments not yet charged included.
  const debt = add(dues.openingPending, sum(dues.periods.filter((p) => p.pending > 0).map((p) => p.pending)));
  // Now: closed statements still owed (and any debt from before the first movement).
  const overdue = dues.periods.filter((p) => p.status === 'closed' && p.pending > 0);
  const nowAmount = add(dues.openingPending, sum(overdue.map((p) => p.pending)));
  const first = overdue[0];
  const late = !!first && today > first.period.due;

  const column = (label: string, amount: Cents, cls = '') =>
    h('span', { class: 'due' }, h('span', { class: 'due-label' }, label), h('span', { class: `due-value ${cls}` }, formatAmount(amount)));
  const own = first ? split.sumOf(overdue) : null;
  const columns = nowAmount > 0
    ? [
        own ? column(ctx.settings.mineTagName, own.own, late ? 't-debt' : '') : null,
        own ? column(ctx.settings.sharedTagName, own.shared, late ? 't-debt' : '') : null,
        dues.openingPending > 0 ? column('Anterior', dues.openingPending) : null,
      ]
    : [h('span', { class: 'due' }, h('span', { class: 'due-label' }, 'Por pagar'), h('span', { class: 'due-value now-amount t-good' }, formatAmount(ZERO)))];
  const when = first
    ? h('span', { class: 'due' }, h('span', { class: 'due-label' }, late ? 'Venció el' : 'Antes del'), h('span', { class: `due-value${late ? ' t-debt' : ''}` }, shortDate(first.period.due, today)))
    : h('span', { class: 'due' }, h('span', { class: 'due-label' }, nowAmount > 0 ? 'Saldo anterior' : 'Al día'), h('span', { class: 'due-value' }, nowAmount > 0 ? 'Por pagar' : 'Sin pendientes'));

  const open = first ? () => { ctx.selectedAccountId = card.id; ctx.filter = { period: first.period.end, tag: 'all' }; ctx.go('movements'); } : null;
  return [
    h(first ? 'button' : 'div', { class: 'hero now', onclick: open },
      h('span', { class: 'hero-label' }, `Deuda total de la tarjeta${suffix}`),
      h('span', { class: `hero-total${debt > 0 ? '' : ' t-good'}` }, formatAmount(debt)),
      h('span', { class: 'hero-label hero-sub' }, 'Por pagar ahora'),
      h('span', { class: 'dues' }, ...columns, when)),
    dues.advance > 0 ? h('p', { class: 'footnote' }, `Pagaste ${formatAmount(dues.advance)} de más; se aplicará a los próximos cortes.`) : null,
  ];
}

const ACTIONS = {
  expense: '<path d="M7 17 17 7M9 7h8v8"/>',
  income: '<path d="M17 7 7 17M15 17H7V9"/>',
  transfer: '<path d="M4 9h15l-3.5-3.5M20 15H5l3.500 3.500"/>',
  pay: '<rect x="3" y="5.500" width="18" height="13" rx="3"/><path d="M3 10h18"/>',
};

function quickActions(ctx: AppContext, cards: readonly Account[], today: string): HTMLElement {
  const tile = (kind: keyof typeof ACTIONS, label: string, onclick: () => void) =>
    h('button', { class: `act ${kind}`, onclick }, h('span', { class: 'act-icon' }, icon(ACTIONS[kind])), h('span', {}, label));
  // With several cards, "Pagar" goes to the first one with a closed statement still owed.
  const due = cards.find((c) => cardSplit(c, ctx.data.accounts, ctx.data.movements, cfgOf(ctx), today).dues.periods.some((p) => p.status === 'closed' && p.pending > 0));
  const card = due ?? cards[0];
  const pay = card ? payCard(ctx, card, today) : null;
  return h('div', { class: 'acts' },
    tile('expense', 'Gasto', () => openMovementSheet(ctx, undefined, undefined, { type: 'expense' })),
    tile('income', 'Ingreso', () => openMovementSheet(ctx, undefined, undefined, { type: 'income' })),
    tile('transfer', 'Transferir', () => openMovementSheet(ctx, undefined, undefined, { type: 'transfer' })),
    pay ? tile('pay', 'Pagar', pay) : null);
}

/** What one statement charged, own and shared apart, with arrows to look at earlier cuts. */
function cutBlocks(ctx: AppContext, cards: readonly Account[], today: string): (Node | null)[] {
  if (cards.length === 0) return [];
  const cfg = cfgOf(ctx);
  const current = periodEndFor(today, cfg.cutDay);
  const perCard = cards.map((card) => ({ card, periods: cardDues(card, ctx.data.movements, cfg, today).periods }));
  const ends = [...new Set(perCard.flatMap((c) => c.periods.map((p) => p.period.end)))].filter((e) => e <= current).sort();
  const at = Math.max(0, ends.indexOf(ctx.homeCut && ends.includes(ctx.homeCut) ? ctx.homeCut : current));
  const end = ends[at] ?? current;
  const arrow = (to: string | undefined, label: string, path: string) =>
    h('button', { class: 'round', 'aria-label': label, disabled: !to, onclick: () => { ctx.homeCut = to; void ctx.reload(); } }, icon(path));
  const tiles = perCard.map(({ card, periods }) => {
    const p = periods.find((x) => x.period.end === end);
    const tile = (tag: 'mine' | 'shared', name: string, amount: Cents) =>
      h('button', { class: 'card cut-tile', onclick: () => { ctx.selectedAccountId = card.id; ctx.filter = { period: end, tag }; ctx.go('movements'); } },
        h('span', { class: 'cut-label' }, `Gasto · ${name}${cards.length > 1 ? ` · ${card.name}` : ''}`),
        h('span', { class: `cut-value${amount > 0 && p && p.pending > 0 ? ' t-debt' : ''}` }, formatAmount(amount)));
    return h('div', { class: 'cut-pair' },
      tile('mine', ctx.settings.mineTagName, p ? add(p.mine, p.untagged) : ZERO),
      tile('shared', ctx.settings.sharedTagName, p ? p.shared : ZERO));
  });
  return [
    h('div', { class: 'cut-nav' },
      arrow(ends[at - 1], 'Corte anterior', '<path d="m14.500 6-6 6 6 6"/>'),
      h('h2', {}, `Corte al ${fromISODate(end).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}`),
      arrow(ends[at + 1], 'Corte siguiente', '<path d="m9.500 6 6 6-6 6"/>')),
    ...tiles,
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

/** The money there is, by kind of account. The card is not here: its debt is on top. */
function accountList(ctx: AppContext, live: readonly Account[]): HTMLElement | null {
  const bal = balances(live, ctx.data.movements);
  const sumOf = (kind: Account['kind']) => live.filter((a) => a.kind === kind).reduce((acc, a) => add(acc, bal.get(a.id) ?? ZERO), ZERO);
  const firstOf = (kind: Account['kind']) => live.find((a) => a.kind === kind);
  const open = (kind: Account['kind']) => () => { ctx.selectedAccountId = firstOf(kind)?.id; ctx.go('movements'); };
  const kinds = [
    { kind: 'debit' as const, label: 'Débito', svg: '<rect x="3.500" y="6" width="17" height="13" rx="3"/><path d="M15.500 12.500h5"/>' },
    { kind: 'cash' as const, label: 'Efectivo', svg: '<rect x="3" y="7" width="18" height="10" rx="2"/><circle cx="12" cy="12" r="2.300"/>' },
  ].filter((k) => firstOf(k.kind));
  if (kinds.length === 0) return null;
  return h('div', {},
    h('div', { class: 'sec' }, h('span', {}, 'Cuentas'), h('button', { onclick: () => ctx.go('movements') }, 'Ver todas')),
    h('div', { class: 'group saldos' }, ...kinds.map((k) =>
      h('button', { class: 'row stat', onclick: open(k.kind) },
        h('span', { class: `acc-icon ${k.kind}` }, icon(k.svg)),
        h('span', { class: 'stat-label' }, k.label),
        h('span', { class: `stat-value${sumOf(k.kind) < 0 ? ' t-debt' : ''}` }, formatAmount(sumOf(k.kind)))))));
}
