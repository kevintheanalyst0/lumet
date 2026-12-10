// The monthly workbook (Resumen / Compartido / Mío) from a CutReport. Layout, labels and merged cells follow the
// a hand-made template; wording is neutral on purpose (nothing says who the shared sheet is for).
import type { CutLine, CutReport } from '../domain/cutreport';
import { ZERO, type Cents } from '../lib/money';
import { Sheet, buildXlsx, serial, type Cell } from './xlsx';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const day = (iso: string) => Number(iso.slice(8, 10));
const monthName = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1]!;
const longDate = (iso: string) => `${day(iso)} de ${monthName(iso)} de ${iso.slice(0, 4)}`;
const peso = (c: Cents | number): number => Number((c / 100).toFixed(2));

export function rangeText(start: string, end: string): string {
  const from = `${day(start)} de ${monthName(start)}${start.slice(0, 4) === end.slice(0, 4) ? '' : ` de ${start.slice(0, 4)}`}`;
  return `Corte del ${from} al ${longDate(end)}`;
}

/** Excel sheet names: at most 31 characters, none of []:*?/\ ; never empty, never repeated. */
export function sheetNames(shared: string, mine: string): { shared: string; mine: string } {
  const clean = (s: string, fallback: string) => s.replace(/[[\]:*?/\\]/g, '').trim().slice(0, 31) || fallback;
  let a = clean(shared, 'Compartido');
  let b = clean(mine, 'Mío');
  const taken = (x: string, other: string) => [other, 'Resumen'].some((n) => n.toLowerCase() === x.toLowerCase());
  if (taken(a, b)) a = `${a.slice(0, 28)} (1)`;
  if (taken(b, a)) b = `${b.slice(0, 28)} (2)`;
  return { shared: a, mine: b };
}

const ref = (sheet: string, cell: string) => `'${sheet.replace(/'/g, "''")}'!${cell}`;

/** Section band + header + rows + total. An empty table shows one "Sin pendientes" row so the totals still work. */
function block(sh: Sheet, title: string, items: readonly CutLine[], totalLabel: string) {
  sh.row([[title, 'section'], ['', 'section'], ['', 'section']]); sh.merge(0, 2);
  sh.row([['Fecha', 'header'], ['Concepto', 'header'], ['Monto', 'header']]);
  const first = sh.r + 1;
  if (items.length === 0) sh.row([['', 'date'], ['Sin pendientes', 'text'], [0, 'money']]);
  for (const it of items) sh.row([[serial(it.date), 'date'], [it.concept, 'text'], [peso(it.amount), 'money']]);
  const last = sh.r;
  const total = items.reduce((n, i) => n + i.amount, 0);
  const row = sh.row([[totalLabel, 'tlabel'], ['', 'tlabel'], [peso(total), 'tmoney', `SUM(C${first}:C${last})`]]); sh.merge(0, 1);
  sh.blank();
  return { row, total };
}

export interface CutWorkbook {
  bytes: Uint8Array;
  filename: string;
  sheets: readonly Sheet[];
}

export function buildCutWorkbook(r: CutReport, tags: { shared: string; mine: string }): CutWorkbook {
  const names = sheetNames(tags.shared, tags.mine);
  const due = `ANTES DEL ${day(r.period.due)} DE ${monthName(r.period.due).toUpperCase()}`;
  const dueLower = `antes del ${day(r.period.due)} de ${monthName(r.period.due)}`;
  const range = rangeText(r.period.start, r.period.end);

  // ---- Compartido ----
  const c = new Sheet(names.shared, [13, 62, 16]);
  c.row([['Detalle del corte', 'title']], 24); c.merge(0, 2);
  c.row([[range, 'note']]); c.merge(0, 2); c.blank();
  const cre = block(c, 'CRÉDITO', r.shared.items, 'Total crédito');
  let recRow: number | undefined;
  if (r.shared.received > 0) { recRow = c.row([['Ya recibido', 'text'], ['', 'text'], [peso(r.shared.received), 'money']]); c.merge(0, 1); }
  const xfer = c.row([[`POR TRANSFERIR ${due}`, 'tlabel'], ['', 'tlabel'], [peso(r.shared.pending), 'tmoney', recRow ? `C${cre.row}-C${recRow}` : `C${cre.row}`]]); c.merge(0, 1);
  const msi = c.row([[r.shared.msiLabel, 'bold'], ['', 'bold'], [peso(r.shared.msi), 'bmoney']]); c.merge(0, 1); c.blank();
  const loans = block(c, 'PRÉSTAMOS EN EFECTIVO', r.loans.items, 'TOTAL PRÉSTAMOS');

  // ---- Mío ----
  const m = new Sheet(names.mine, [13, 62, 16]);
  m.row([['Lo mío', 'title']], 24); m.merge(0, 2);
  m.row([[range, 'note']]); m.merge(0, 2); m.blank();
  const mine = block(m, 'CRÉDITO', r.mine.items, 'Total de mis cargos');
  let covRow: number | undefined;
  if (r.mine.covered > 0) { covRow = m.row([['Ya cubierto con abonos', 'text'], ['', 'text'], [peso(r.mine.covered), 'money']]); m.merge(0, 1); }
  const minePay = m.row([[`POR PAGAR ${due}`, 'tlabel'], ['', 'tlabel'], [peso(r.mine.pending), 'tmoney', covRow ? `C${mine.row}-C${covRow}` : `C${mine.row}`]]); m.merge(0, 1);
  const mineMsi = m.row([[r.mine.msiLabel, 'bold'], ['', 'bold'], [peso(r.mine.msi), 'bmoney']]); m.merge(0, 1);

  // ---- Resumen ----
  const s = new Sheet('Resumen', [82, 17, 20, 14]);
  const band = (text: string) => { s.row([[text, 'section'], ['', 'section'], ['', 'section'], ['', 'section']]); s.merge(0, 3); };
  s.row([[`Resumen al ${longDate(r.today)}`, 'title']], 26); s.merge(0, 3);
  s.row([[range, 'note']]); s.merge(0, 3); s.blank();
  band('1. CRÉDITO — lo que me deben');
  const s1 = s.row([[`Por cobrar ${dueLower}`, 'text'], [peso(r.shared.pending), 'money', ref(names.shared, `C${xfer}`)]]);
  const s2 = s.row([['Por cobrar en los próximos meses (MSI)', 'text'], [peso(r.shared.msi), 'money', ref(names.shared, `C${msi}`)]]);
  s.row([['Total crédito', 'tlabel'], [peso(r.shared.pending + r.shared.msi), 'tmoney', `B${s1}+B${s2}`]]); s.blank();
  band('2. PRÉSTAMOS EN EFECTIVO — lo que me deben');
  s.row([['Total préstamos', 'tlabel'], [peso(r.loans.total), 'tmoney', ref(names.shared, `C${loans.row}`)]]); s.blank();
  band('3. LO MÍO — lo que me corresponde pagar (crédito)');
  const s3 = s.row([[`Por pagar ${dueLower}`, 'text'], [peso(r.mine.pending), 'money', ref(names.mine, `C${minePay}`)]]);
  const s4 = s.row([['Por pagar en los próximos meses (MSI)', 'text'], [peso(r.mine.msi), 'money', ref(names.mine, `C${mineMsi}`)]]);
  s.row([['Total mío (crédito)', 'tlabel'], [peso(r.mine.pending + r.mine.msi), 'tmoney', `B${s3}+B${s4}`]]);
  // Own and shared are never added. The one shared figure worth a line here is money already in hand that the card still asks for.
  if (r.sharedToDeposit > 0) s.row([[`${names.shared}: ya recibido, falta abonarlo a la tarjeta`, 'bold'], [peso(r.sharedToDeposit), 'bmoney']]);
  s.blank();
  band('4. DÉBITO');
  s.row([[`Saldo en la cuenta (${day(r.today)} de ${monthName(r.today)})`, 'bold'], [peso(r.debitBalance), 'bmoney']]);
  if (r.upcoming.length > 0) {
    s.blank();
    s.row([['Gastos previstos del próximo mes (mis cosas)', 'bold']]); s.merge(0, 3);
    s.row([['Concepto', 'header'], ['Monto', 'header'], ['Día aproximado', 'header'], ['Se paga con', 'header']]);
    const first = s.r + 1;
    for (const u of r.upcoming) s.row([[u.name, 'text'], [peso(u.amount), 'money'], [u.day, 'text'], [u.via, 'text']]);
    const rowsOf = (via: string) => r.upcoming.flatMap((u, i) => (u.via === via ? [first + i] : []));
    const sumFormula = (rows: number[]) => (rows.length ? rows.map((n) => `B${n}`).join('+') : undefined);
    const total = (via: string) => r.upcoming.filter((u) => u.via === via).reduce((n, u) => n + u.amount, 0);
    const line = (label: string, via: string): number => {
      const f = sumFormula(rowsOf(via));
      const cell: Cell = f ? [peso(total(via)), 'bmoney', f] : [0, 'bmoney'];
      return s.row([[label, 'bold'], cell]);
    };
    const rd = line('Con débito (necesito tener este saldo)', 'Débito');
    const rt = line('Con tarjeta', 'Tarjeta');
    s.row([['Total previsto', 'tlabel'], [peso(r.upcoming.reduce((n, u) => n + u.amount, ZERO as number)), 'tmoney', `B${rd}+B${rt}`], ['', 'tlabel'], ['', 'tlabel']]);
  }

  const sheets = [s, c, m];
  return { bytes: buildXlsx(sheets), filename: `cuentas-corte-${r.period.end}.xlsx`, sheets };
}
