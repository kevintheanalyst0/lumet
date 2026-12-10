import { ledger, touches, type LedgerRow } from '../../domain/balance';
import { categoryName } from '../../domain/categories';
import type { DueItem } from '../../domain/dues';
import { cardSplit } from '../../domain/debt';
import { pair } from '../pair';
import { defaultStatementEnd } from '../../domain/default-period';
import { installmentSchedule } from '../../domain/installments';
import { isLoanMovement } from '../../domain/loans';
import { periodByEnd, periodEndFor, periodStatus, type CutConfig } from '../../domain/periods';
import { isTaggable } from '../../domain/validate';
import type { Account, Movement } from '../../domain/types';
import { formatDay, fromISODate, toISODate } from '../../lib/date';
import { ZERO, formatAmount, sum, type Cents } from '../../lib/money';
import type { AppContext } from '../context';
import { choice, segmented, select } from '../controls';
import { h } from '../dom';
import { fold } from '../fold';
import { balanceText, balanceTone, dueTone, ledgerBalanceText } from '../format';
import { openAccountSheet } from '../sheets/account';
import { openMovementSheet } from '../sheets/movement';
import { openUpcomingSheet } from '../sheets/upcoming';
import { projectedCharges, projectionEnds, type Expected } from '../../domain/expected';
import { loadCreds } from '../../data/cloud';

const short = (iso: string, today: string): string => {
  const sameYear = iso.slice(0, 4) === today.slice(0, 4);
  return fromISODate(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
};

/** What the user says first ("tacos"), then the category underneath. Transfers read as "→ other account". */
function rowText(ctx: AppContext, account: Account, m: Movement): { title: string; sub: string | undefined } {
  if (m.type === 'transfer') {
    const other = ctx.data.accounts.find((a) => a.id === (m.accountId === account.id ? m.toAccountId : m.accountId));
    return { title: m.accountId === account.id ? `Transferencia → ${other?.name ?? '?'}` : `Transferencia ← ${other?.name ?? '?'}`, sub: m.note };
  }
  if (isLoanMovement(m)) {
    const label = m.type === 'loan' ? 'Préstamo' : 'Pago recibido';
    return m.note ? { title: m.note, sub: label } : { title: label, sub: undefined };
  }
  if (m.type === 'reimbursement') return m.note ? { title: m.note, sub: 'Reembolso' } : { title: 'Reembolso', sub: undefined };
  const category = categoryName(ctx.data.categories, m.categoryId);
  if (m.note) return { title: m.note, sub: category ?? 'Sin categoría' };
  return { title: category ?? 'Sin categoría', sub: undefined };
}

const empty = (text: string) => h('div', { class: 'empty small-empty' }, h('p', { class: 'muted' }, text));

export function movementsScreen(ctx: AppContext): HTMLElement {
  const live = ctx.data.accounts.filter((a) => !a.archived);
  if (live.length === 0) {
    return h(
      'section',
      { class: 'screen' },
      h('h1', { class: 'large-title' }, 'Movimientos'),
      h('div', { class: 'empty' }, h('div', { class: 'empty-ring', 'aria-hidden': 'true' }), h('p', {}, 'Agrega una cuenta para empezar.'),
        h('button', { class: 'btn primary inline', onclick: () => openAccountSheet(ctx) }, 'Agregar cuenta')),
    );
  }

  const account = live.find((a) => a.id === ctx.selectedAccountId) ?? live[0]!;
  ctx.selectedAccountId = account.id;
  const { movements } = ctx.data;
  const today = toISODate(new Date());
  const cfg: CutConfig = { cutDay: ctx.settings.cutDay, payDay: ctx.settings.payDay };
  const isCard = account.kind === 'credit';
  const taggable = isTaggable(account.kind);
  const tagName = { shared: ctx.settings.sharedTagName, mine: ctx.settings.mineTagName };
  const setFilter = (next: Partial<AppContext['filter']>) => { ctx.filter = { ...ctx.filter, ...next }; ctx.go('movements'); };

  // ---- which statement periods exist for this account ----
  const split = isCard ? cardSplit(account, ctx.data.accounts, movements, cfg, today) : undefined;
  const dues = split?.dues;
  const ends = new Set<string>(dues ? dues.periods.map((p) => p.period.end) : movements.filter((m) => touches(account.id, m)).map((m) => periodEndFor(m.date, cfg.cutDay)));
  ends.add(periodEndFor(today, cfg.cutDay));
  // Expected monthly charges belong to the (first) card: its coming statements are listed even with nothing on them yet.
  const planned = isCard && live.find((a) => a.kind === 'credit')?.id === account.id ? (ctx.settings.upcoming ?? []) : [];
  if (planned.some((u) => u.via === 'card')) for (const end of projectionEnds(today, cfg)) ends.add(end);
  const periodOptions = [...ends].sort().reverse().map((end) => {
    const p = periodByEnd(end, cfg);
    const st = periodStatus(p, today);
    return { value: end, label: `${short(p.start, today)} – ${short(p.end, today)}${st === 'open' ? ' · en curso' : st === 'future' ? ' · próximo' : ''}` };
  });
  // By default the card opens on what is still owed, else on the statement in progress (debit and cash: always that one).
  const wanted = ctx.filter.period !== 'current' ? ctx.filter.period : dues ? defaultStatementEnd(dues.periods, cfg, today) : periodEndFor(today, cfg.cutDay);
  const period = ends.has(wanted) ? wanted : 'all';
  const tag = taggable ? ctx.filter.tag : 'all';

  // ---- controls ----
  const accountSwitch =
    live.length <= 4
      ? choice(live.map((a) => ({ value: a.id, label: a.name })), account.id, (v) => { ctx.selectedAccountId = v; ctx.filter = { period: 'current', tag: 'all' }; ctx.go('movements'); }, 'Cuenta')
      : select(live.map((a) => ({ value: a.id, label: a.name })), account.id, (v) => { ctx.selectedAccountId = v; ctx.filter = { period: 'current', tag: 'all' }; ctx.go('movements'); }, 'Cuenta');
  const filters = h(
    'div',
    { class: 'filters' },
    taggable
      ? segmented([{ value: 'all', label: 'Todos' }, { value: 'shared', label: tagName.shared }, { value: 'mine', label: tagName.mine }], tag, (v) => setFilter({ tag: v }), 'Filtrar por etiqueta')
      : null,
    select([{ value: 'all', label: 'Todos los periodos' }, ...periodOptions], period, (v) => setFilter({ period: v }), 'Periodo'),
  );

  const balance = ledger(account, movements).at(-1)?.balanceAfter ?? account.openingBalance;
  // Own and shared are two separate things for the user: a card debt is shown as two amounts, never their sum.
  const money = (own: Cents, other: Cents, tone: (amount: Cents) => string) =>
    pair([
      { kind: 'mine', label: tagName.mine, amount: own, tone: tone(own) },
      { kind: 'shared', label: tagName.shared, amount: other, tone: tone(other) },
    ]);
  const head = h(
    'div',
    { class: 'ledger-head' },
    h('span', { class: 'muted' }, isCard ? 'Deuda' : 'Saldo'),
    split && split.dues.owed > 0
      // A tag tab speaks only about its own side.
      ? pair([
          tag === 'shared' ? null : { kind: 'mine', label: tagName.mine, amount: split.all.own, tone: split.all.own > 0 ? 't-debt' : 't-good' },
          tag === 'mine' ? null : { kind: 'shared', label: tagName.shared, amount: split.all.shared, tone: split.all.shared > 0 ? 't-debt' : 't-good' },
          tag === 'all' && split.dues.openingPending > 0 ? { kind: 'plain', label: 'Anterior', amount: split.dues.openingPending, tone: 't-debt' } : null,
        ], 'big')
      : h('div', { class: `big-balance ${balanceTone(account, balance)}` }, balanceText(account, balance)),
  );
  const parts: (Node | null)[] = [h('h1', { class: 'large-title' }, 'Movimientos'), h('div', { class: 'switch' }, accountSwitch), head, filters];

  const tagMatches = (m: Movement) => tag === 'all' || m.tag === tag;
  const dayList = (rows: { date: string; node: Node }[]) => {
    const out: Node[] = [];
    let last = '';
    for (const r of rows) {
      if (r.date !== last) {
        last = r.date;
        out.push(h('h3', { class: 'day-title' }, formatDay(r.date, today)));
      }
      out.push(r.node);
    }
    return out;
  };

  // ---- a card statement: what that cut asks for ----
  if (dues && period !== 'all') {
    const pd = dues.periods.find((p) => p.period.end === period);
    const p = periodByEnd(period, cfg);
    const items = (pd?.items ?? []).filter((i) => (i.kind === 'credit' ? tag === 'all' : tagMatches(i.movement)));
    const shown = sum(items.map((i) => (i.kind === 'credit' ? (-i.amount as Cents) : i.amount)));
    const line = (label: string, value: string, strong = false, tone = '') =>
      h('div', { class: `row static${strong ? ' total-row' : ''}` }, h('span', { class: strong ? '' : 'muted' }, label), h('span', { class: `acc-balance ${tone}` }, value));
    // Expected charges are the user's own spending: they show with no tag filter or under the own tag.
    const expected = tag === 'shared' ? { rows: [], total: ZERO } : projectedCharges(planned, ctx.data.accounts, movements, cfg, today, p.end);
    // Under a tag filter every figure is about that tag only: its share of what the statement still asks.
    const part = pd && split ? split.of(pd) : { own: ZERO, shared: ZERO };
    const status = pd?.status ?? periodStatus(p, today);
    const expectedLine = expected.total > 0 ? line('Previstos sin cobrar', formatAmount(expected.total), false, 't-wait') : null;
    let key: (Node | null)[];
    let detail: (Node | null)[];
    if (tag === 'all') {
      const ownCharges = ((pd?.mine ?? 0) + (pd?.untagged ?? 0)) as Cents;
      const ownCovered = Math.max(0, ownCharges - part.own) as Cents;
      const sharedCovered = Math.max(0, (pd?.shared ?? 0) - part.shared) as Cents;
      const labelled = (label: string, amounts: Node) => h('div', { class: 'row static total-row' }, h('span', {}, label), amounts);
      key = [
        labelled('Por pagar', money(part.own, part.shared, (a) => dueTone(status, a))),
        // Expected charges only add to the own side.
        expected.total > 0 ? labelled('A juntar', money((part.own + expected.total) as Cents, part.shared, () => 't-wait')) : null,
      ];
      detail = [
        ownCovered > 0 || sharedCovered > 0 ? labelled('Cargos', money(ownCharges, pd?.shared ?? ZERO, () => '')) : null,
        ownCovered > 0 || sharedCovered > 0 ? labelled('Ya cubierto', money(ownCovered, sharedCovered, () => 't-good')) : null,
        expectedLine,
      ];
    } else {
      const pending: Cents = tag === 'shared' ? part.shared : (Math.min(part.own, pd?.mine ?? 0) as Cents);
      const covered = Math.max(0, shown - pending) as Cents;
      key = [
        line('Por pagar', formatAmount(pending), true, dueTone(status, pending)),
        expected.total > 0 ? line('A juntar', formatAmount((pending + expected.total) as Cents), true, 't-wait') : null,
      ];
      detail = [
        // The charges are only worth a line when they differ from what is still to be paid.
        shown === pending ? null : line(`Total ${tagName[tag]}`, formatAmount(shown)),
        covered > 0 ? line('Ya cubierto', formatAmount(covered), false, 't-good') : null,
        expectedLine,
      ];
    }
    parts.push(h('h3', { class: 'group-title' }, `Corte ${short(p.end, today)} · pagar antes del ${short(p.due, today)}`), summary(key, detail));
    if (items.length === 0 && expected.rows.length === 0) parts.push(empty('No hay movimientos en este periodo con ese filtro.'));
    else {
      const lines = [
        ...items.map((i) => ({ date: i.date, node: dueRow(ctx, account, i, tagName, account.id) })),
        ...expected.rows.map((r) => ({ date: r.date ?? p.end, node: expectedRow(ctx, r) })),
      ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
      parts.push(
        h(
          'div',
          { class: 'ledger' },
          h('div', { class: 'ledger-cols two', 'aria-hidden': 'true' }, h('span', {}, 'Movimiento'), h('span', {}, 'Monto')),
          ...dayList(lines),
        ),
      );
    }
    return h('section', { class: 'screen' }, ...parts.filter((n): n is Node => n !== null));
  }

  // ---- a ledger with the running saldo (all periods, or one period of debit/cash) ----
  const range = period === 'all' ? undefined : periodByEnd(period, cfg);
  const all = ledger(account, movements);
  const rows = all.filter((r) => tagMatches(r.movement) && (!range || (r.movement.date >= range.start && r.movement.date <= range.end)));

  if (range || tag !== 'all') {
    const inflow = sum(rows.filter((r) => r.delta > 0).map((r) => r.delta));
    const outflow = sum(rows.filter((r) => r.delta < 0).map((r) => (-r.delta as Cents)));
    parts.push(
      h(
        'div',
        { class: 'group' },
        isCard
          ? h('div', { class: 'row static' }, h('span', { class: 'muted' }, `${rows.length} movimientos`), h('span', { class: 'acc-balance' }, formatAmount(outflow)))
          : h('div', { class: 'row static' }, h('span', { class: 'muted' }, `Entró · Salió (${rows.length})`), h('span', { class: 'acc-balance' }, `${formatAmount(inflow)} · ${formatAmount(outflow)}`)),
      ),
    );
  }

  if (rows.length === 0) {
    parts.push(empty(all.length === 0 ? 'Aún no hay movimientos. Toca + para agregar el primero.' : 'No hay movimientos con ese filtro.'));
  } else {
    parts.push(
      h(
        'div',
        { class: 'ledger' },
        // A card has no running column: it would add own and shared debt together.
        h('div', { class: `ledger-cols${isCard ? ' two' : ''}`, 'aria-hidden': 'true' }, h('span', {}, 'Movimiento'), h('span', {}, 'Monto'), isCard ? null : h('span', {}, 'Saldo')),
        ...dayList([...rows].reverse().map((r) => ({ date: r.movement.date, node: ledgerRow(ctx, account, r, tagName) }))),
      ),
    );
  }
  if (period === 'all' && tag === 'all' && !isCard) {
    parts.push(
      h('div', { class: 'group opening' }, h('div', { class: 'row static' }, h('span', { class: 'muted' }, 'Saldo inicial'), h('span', { class: 'muted' }, balanceText(account, account.openingBalance)))),
    );
  }
  return h('section', { class: 'screen' }, ...parts.filter((n): n is Node => n !== null));
}

function ledgerRow(ctx: AppContext, account: Account, r: LedgerRow, tagName: Record<'shared' | 'mine', string>): Node {
  const m = r.movement;
  const rt = rowText(ctx, account, m);
  const plan = installmentSchedule(m);
  const sub = plan.length ? [rt.sub, `${plan.length} pagos de ${formatAmount(plan[0]!.amount)}`].filter(Boolean).join(' · ') : rt.sub;
  return h(
    'button',
    { class: `row mv-row${account.kind === 'credit' ? ' two' : ''}`, onclick: () => openMovementSheet(ctx, m, account.id) },
    h(
      'span',
      { class: 'mv-main' },
      h('span', { class: 'mv-title' }, rt.title, m.tag ? h('span', { class: `tag ${m.tag}` }, tagName[m.tag]) : null, plan.length ? h('span', { class: 'tag msi' }, `${plan.length} MSI`) : null),
      sub ? h('span', { class: 'muted small' }, sub) : null,
    ),
    h('span', { class: `mv-amount ${r.delta >= 0 ? 'pos' : 'neg'}` }, formatAmount(r.delta, { plus: true })),
    account.kind === 'credit' ? null : h('span', { class: 'mv-bal' }, ledgerBalanceText(account, r.balanceAfter)),
  );
}

/** The statement's key figures, with the breakdown folded under them. */
function summary(key: (Node | null)[], detail: (Node | null)[]): Node {
  const rest = detail.filter((n): n is Node => n !== null);
  return h('div', { class: 'group' }, ...key, rest.length > 0 ? fold('breakdown', [h('span', { class: 'action-text' }, 'Desglose')], rest) : null);
}

/** An expected charge that has not happened yet: faded, labelled, and not part of any balance. */
function expectedRow(ctx: AppContext, r: Expected): Node {
  const cells = [
    h('span', { class: 'mv-main' },
      h('span', { class: 'mv-title' }, r.item.name, h('span', { class: 'tag planned' }, 'Previsto')),
      h('span', { class: 'muted small' }, r.date ? 'Fecha aproximada' : 'Cada mes, sin fecha fija')),
    h('span', { class: 'mv-amount' }, formatAmount(r.item.amount as Cents)),
  ];
  return loadCreds()?.readOnly
    ? h('div', { class: 'row static mv-row two expected-row' }, ...cells)
    : h('button', { class: 'row mv-row two expected-row', onclick: () => openUpcomingSheet(ctx, r.item) }, ...cells);
}

/** A line of a card statement: a charge, a monthly share of an installment purchase, or a credit. */
function dueRow(ctx: AppContext, account: Account, i: DueItem, tagName: Record<'shared' | 'mine', string>, viewAccountId: string): Node {
  const m = i.movement;
  const rt = rowText(ctx, account, m);
  const sub = i.kind === 'installment' ? [`Mensualidad ${i.index} de ${i.of}`, rt.sub].filter(Boolean).join(' · ') : rt.sub;
  return h(
    'button',
    { class: 'row mv-row two', onclick: () => openMovementSheet(ctx, m, viewAccountId) },
    h(
      'span',
      { class: 'mv-main' },
      h('span', { class: 'mv-title' }, rt.title, m.tag ? h('span', { class: `tag ${m.tag}` }, tagName[m.tag]) : null),
      sub ? h('span', { class: 'muted small' }, sub) : null,
    ),
    h('span', { class: `mv-amount ${i.kind === 'credit' ? 'pos' : ''}` }, i.kind === 'credit' ? `-${formatAmount(i.amount)}` : formatAmount(i.amount)),
  );
}
