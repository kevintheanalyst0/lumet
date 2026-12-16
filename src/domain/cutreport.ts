// What the monthly workbook says, as plain data: one statement cut seen from the user's side. Pure functions.
// Rules (tested): shared items merge every account that paid them; "own" lists the card items of the cut, paid or
// not (what is already covered is taken off below them), so a past cut reads like the current one; repaid loans disappear (repayments settle the oldest loans first).
import { addDays, type ISODate } from '../lib/date';
import { ZERO, add, cents, sum, type Cents } from '../lib/money';
import type { Settings } from '../data/settings';
import { balances } from './balance';
import { categoryName } from './categories';
import { cardDues } from './dues';
import { loanLedger } from './loans';
import { periodByEnd, periodEndFor, type Period } from './periods';
import { sharedLedger } from './shared';
import { splitPending } from './split';
import type { Account, Category, Movement } from './types';

export interface CutLine {
  date: ISODate;
  concept: string;
  amount: Cents;
}

export interface Previsto {
  name: string;
  amount: Cents;
  day: string;
  via: 'Débito' | 'Tarjeta';
}

export interface CutReport {
  period: Period;
  today: ISODate;
  shared: { items: CutLine[]; total: Cents; received: Cents; pending: Cents; msi: Cents; msiLabel: string };
  loans: { items: CutLine[]; total: Cents };
  /** `total` = all own card charges of the cut; `pending` = what is still to be paid of them; `covered` = the difference. */
  mine: { items: CutLine[]; total: Cents; covered: Cents; pending: Cents; msi: Cents; msiLabel: string };
  /** What the bank asks for by the due date (everything due up to this cut, after payments). */
  cardDue: Cents;
  /** Shared money already received for this cut that the card still asks for. */
  sharedToDeposit: Cents;
  debitBalance: Cents;
  upcoming: Previsto[];
}

export interface CutInput {
  accounts: readonly Account[];
  movements: readonly Movement[];
  categories: readonly Category[];
  settings: Settings;
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const monthOf = (iso: ISODate) => MONTHS[Number(iso.slice(5, 7)) - 1]!;

/** Cut date of the most recent statement that has already closed. */
export function latestClosedCut(today: ISODate, cutDay: number): ISODate {
  // A statement is closed once its cut day has passed, so the latest closed one is the cut before the one carrying today.
  return addDays(periodByEnd(periodEndFor(today, cutDay), { cutDay, payDay: cutDay }).start, -1);
}

function installmentLabel(base: string, names: string[], dates: ISODate[]): string {
  if (dates.length === 0) return base;
  const sorted = [...dates].sort();
  const uniq = [...new Set(names.map((n) => n.replace(/\s*\([^)]*\)\s*$/, '').toLowerCase()))];
  const months = monthOf(sorted[0]!) === monthOf(sorted.at(-1)!) ? monthOf(sorted[0]!) : `${monthOf(sorted[0]!)}–${monthOf(sorted.at(-1)!)}`;
  return `${base}: ${uniq.join(' y ')}, mensualidades ${months}`;
}

/** Cuts that can be exported, newest first: the last closed one, and every earlier one with card or shared items. */
export function exportableCuts(accounts: readonly Account[], movements: readonly Movement[], cfg: { cutDay: number; payDay: number }, today: ISODate): ISODate[] {
  const latest = latestClosedCut(today, cfg.cutDay);
  const cards = accounts.filter((a) => a.kind === 'credit' && !a.archived).flatMap((a) => cardDues(a, movements, cfg, today).periods);
  const withItems = [...cards, ...sharedLedger(accounts, movements, cfg, today).periods].filter((p) => p.items.length > 0).map((p) => p.period.end);
  return [...new Set([latest, ...withItems.filter((end) => end <= latest)])].sort().reverse();
}

export function cutReport(input: CutInput, end: ISODate, today: ISODate): CutReport {
  const { accounts, movements, categories, settings } = input;
  const cfg = { cutDay: settings.cutDay, payDay: settings.payDay };
  const period = periodByEnd(end, cfg);
  const what = (m: Movement) => m.note || categoryName(categories, m.categoryId) || 'Gasto';

  // Shared: every shared expense of the cut, whichever account paid it.
  const ledger = sharedLedger(accounts, movements, cfg, today);
  const sp = ledger.periods.find((p) => p.period.end === end);
  const sharedItems: CutLine[] = (sp?.items ?? []).map((i) => ({
    date: i.date,
    concept: i.kind === 'installment' ? `${what(i.movement)} (mensualidad ${i.index} de ${i.of})` : what(i.movement),
    amount: i.amount,
  }));
  const future = ledger.periods.filter((p) => p.period.end > end).flatMap((p) => p.items.filter((i) => i.kind === 'installment'));
  const sharedMsi = sum(future.map((i) => i.amount));

  // Loans: repayments settle the oldest loans first; what is left is what is still owed.
  const rows = loanLedger(movements);
  let repaid: number = sum(rows.filter((r) => r.movement.type === 'repayment').map((r) => r.movement.amount));
  const loanItems: CutLine[] = [];
  for (const r of rows.filter((x) => x.movement.type === 'loan')) {
    const used = Math.min(repaid, r.movement.amount);
    repaid -= used;
    const left = r.movement.amount - used;
    if (left > 0) loanItems.push({ date: r.movement.date, concept: r.movement.note || 'Préstamo', amount: cents(left) });
  }

  // Own: card items of this cut, plus own upcoming installments.
  const credits = accounts.filter((a) => a.kind === 'credit' && !a.archived);
  const dues = credits.map((a) => cardDues(a, movements, cfg, today));
  const isOwn = (m: Movement) => m.tag !== 'shared';
  const ownItems: CutLine[] = [];
  let ownMsi: Cents = ZERO;
  const ownMsiDates: ISODate[] = [];
  const ownMsiNames: string[] = [];
  for (const d of dues) {
    const cut = d.periods.find((p) => p.period.end === end);
    if (cut) {
      for (const i of cut.items) {
        if (i.kind === 'credit' || !isOwn(i.movement)) continue;
        ownItems.push({ date: i.date, concept: i.kind === 'installment' ? `${what(i.movement)} (mensualidad ${i.index} de ${i.of})` : what(i.movement), amount: i.amount });
      }
    }
    for (const p of d.periods.filter((x) => x.period.end > end)) {
      for (const i of p.items) {
        if (i.kind !== 'installment' || !isOwn(i.movement)) continue;
        ownMsi = add(ownMsi, i.amount);
        ownMsiDates.push(i.date);
        ownMsiNames.push(what(i.movement));
      }
    }
  }
  const cardDue = sum(dues.flatMap((d) => [d.openingPending, ...d.periods.filter((p) => p.period.end <= end).map((p) => p.pending)]));

  // Own, still to pay: what the card asks for, less the part of it that is still to be received for shared card
  // spending of this cut. So "card due = own pending + that part", and a payment already made lowers the own figure.
  const ownTotal = sum(ownItems.map((l) => l.amount));
  const split = splitPending({ pending: cardDue, ownTotal, sharedTotal: sp?.card ?? ZERO, sharedToReceive: sp?.pending ?? ZERO });
  const ownPending = split.own;
  // The card's shared part beyond what is still to come in is money already received and not yet paid to the card.
  const sharedToDeposit = cents(Math.max(0, split.shared - Math.min(sp?.pending ?? ZERO, sp?.card ?? ZERO)));

  const live = accounts.filter((a) => !a.archived);
  const bal = balances(live, movements);
  const debitBalance = sum(live.filter((a) => a.kind === 'debit').map((a) => bal.get(a.id) ?? ZERO));

  const by = (a: CutLine, b: CutLine) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  return {
    period,
    today,
    shared: {
      items: sharedItems.sort(by),
      total: sp?.total ?? ZERO,
      received: sp?.applied ?? ZERO,
      pending: sp?.pending ?? ZERO,
      msi: sharedMsi,
      msiLabel: installmentLabel('Próximos meses (MSI)', future.map((i) => what(i.movement)), future.map((i) => i.date)),
    },
    loans: { items: loanItems.sort(by), total: sum(loanItems.map((l) => l.amount)) },
    mine: { items: ownItems.sort(by), total: ownTotal, covered: cents(ownTotal - ownPending), pending: ownPending, msi: ownMsi, msiLabel: installmentLabel('Próximos meses (MSI)', ownMsiNames, ownMsiDates) },
    cardDue,
    sharedToDeposit,
    debitBalance,
    upcoming: (settings.upcoming ?? []).map((u) => ({
      name: u.name,
      amount: cents(u.amount),
      day: u.day ? `~${u.day} de cada mes` : 'cada mes',
      via: u.via === 'debit' ? 'Débito' : 'Tarjeta',
    })),
  };
}

