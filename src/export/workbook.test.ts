import { describe, expect, it } from 'vitest';
import { cutReport, latestClosedCut, type CutInput } from '../domain/cutreport';
import { DEFAULT_SETTINGS } from '../data/settings';
import type { Account, Movement } from '../domain/types';
import { cents } from '../lib/money';
import { buildCutWorkbook, rangeText, sheetNames } from './workbook';
import { crc32, unzipStore, zipStore } from './zip';

const peso = (n: number) => cents(Math.round(n * 100));
const card: Account = { id: 'card', name: 'Tarjeta', kind: 'credit', openingBalance: cents(0), sortOrder: 1 };
const debit: Account = { id: 'deb', name: 'Débito', kind: 'debit', openingBalance: peso(1000), sortOrder: 2 };
const cash: Account = { id: 'cash', name: 'Efectivo', kind: 'cash', openingBalance: peso(500), sortOrder: 3 };
let n = 0;
const mv = (m: Partial<Movement> & Pick<Movement, 'type' | 'accountId' | 'amount' | 'date'>): Movement => ({ id: `m${++n}`, order: n, createdAt: '2026-01-01T00:00:00Z', ...m });
const base = (): Movement[] => [
  mv({ type: 'expense', accountId: 'card', amount: peso(1000), date: '2026-11-20', note: 'Pintura', tag: 'shared' }),
  mv({ type: 'expense', accountId: 'card', amount: peso(500.5), date: '2026-11-25', note: 'Herramienta', tag: 'shared' }),
  mv({ type: 'expense', accountId: 'card', amount: peso(250.25), date: '2026-12-05', note: 'Cerrajero', tag: 'shared' }),
  mv({ type: 'expense', accountId: 'deb', amount: peso(120), date: '2026-12-02', note: 'Flete', tag: 'shared' }),
  mv({ type: 'expense', accountId: 'card', amount: peso(99), date: '2026-12-03', note: 'Suscripción A', tag: 'mine' }),
  mv({ type: 'expense', accountId: 'card', amount: peso(1200), date: '2026-11-15', note: 'Mueble', tag: 'shared', installments: { count: 3, firstCharge: '2026-12-10' } }),
  mv({ type: 'loan', accountId: 'cash', amount: peso(300), date: '2026-11-01', note: 'Etiqueta A' }),
  mv({ type: 'loan', accountId: 'cash', amount: peso(200), date: '2026-11-02', note: 'Etiqueta B' }),
];
const input = (movements: Movement[], settings = DEFAULT_SETTINGS): CutInput => ({ accounts: [card, debit, cash], movements, categories: [], settings });
const TODAY = '2026-12-13';
const END = '2026-12-10';
const tags = { shared: 'Compartido', mine: 'Mío' };

const texts = (sheets: ReturnType<typeof buildCutWorkbook>['sheets']) => sheets.flatMap((s) => s.written.filter((c) => typeof c.value === 'string').map((c) => c.value as string));
const cellsOf = (b: ReturnType<typeof buildCutWorkbook>, name: string) => b.sheets.find((s) => s.name === name)!.written;

/** Tiny evaluator for the formulas we write: SUM(C1:C9), A+B, A-B and 'Sheet'!C5 references. */
function evaluate(b: ReturnType<typeof buildCutWorkbook>, sheet: string, formula: string): number {
  const value = (sh: string, a1: string): number => {
    const c = cellsOf(b, sh).find((x) => `${'ABCDEFGH'[x.col]}${x.row}` === a1);
    return typeof c?.value === 'number' ? c.value : c?.formula ? evaluate(b, sh, c.formula) : Number(c?.value ?? 0);
  };
  const sumRange = (sh: string, a: string, z: string) => {
    let t = 0;
    for (let r = Number(a.slice(1)); r <= Number(z.slice(1)); r++) t += value(sh, `${a[0]}${r}`);
    return t;
  };
  const withSheet = formula.replace(/SUM\((?:'([^']+)'!)?([A-H]\d+):([A-H]\d+)\)/g, (_, sh, a, z) => String(sumRange(sh ?? sheet, a, z)))
    .replace(/'([^']+)'!([A-H]\d+)/g, (_, sh, a) => String(value(sh, a)))
    .replace(/(?<![\d.])([A-H]\d+)/g, (_, a) => String(value(sheet, a)));
  return Function(`"use strict"; return (${withSheet});`)() as number;
}

describe('zip', () => {
  it('crc32 matches the standard check value and a zip reads back identically', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const z = unzipStore(zipStore([{ name: 'a.txt', data: 'hola' }, { name: 'b/c.xml', data: '<x/>ñ' }]));
    expect(new TextDecoder().decode(z.get('a.txt'))).toBe('hola');
    expect(new TextDecoder().decode(z.get('b/c.xml'))).toBe('<x/>ñ');
  });
});

describe('cut helpers', () => {
  it('latest closed cut', () => {
    expect(latestClosedCut('2026-11-13', 10)).toBe('2026-11-10');
    expect(latestClosedCut('2026-11-11', 10)).toBe('2026-11-10');
    expect(latestClosedCut('2026-11-10', 10)).toBe('2026-10-10'); // the cut day itself is still open
    expect(latestClosedCut('2027-01-05', 10)).toBe('2026-12-10');
  });
  it('range text and sheet names', () => {
    expect(rangeText('2026-11-11', '2026-12-10')).toBe('Corte del 11 de noviembre al 10 de diciembre de 2026');
    expect(rangeText('2026-12-11', '2027-01-10')).toBe('Corte del 11 de diciembre de 2026 al 10 de enero de 2027');
    expect(sheetNames('A/B', 'Resumen')).toEqual({ shared: 'AB', mine: 'Resumen (2)' });
  });
});

describe('workbook rules', () => {
  const report = () => cutReport(input(base()), END, TODAY);

  it('shared table merges every account that paid it, with the monthly share of the installment purchase', () => {
    const r = report();
    expect(r.shared.items.map((i) => i.concept)).toEqual(['Pintura', 'Herramienta', 'Flete', 'Cerrajero', 'Mueble (mensualidad 1 de 3)']);
    expect(r.shared.total).toBe(peso(2270.75));
    expect(r.shared.pending).toBe(peso(2270.75));
    expect(r.shared.msi).toBe(peso(800));
    expect(r.shared.msiLabel).toBe('Próximos meses (MSI): mueble, mensualidades ene–feb');
  });

  it('the installment label drops a trailing note in parentheses and the card line keeps the template wording', () => {
    const r = cutReport(input([...base(), mv({ type: 'expense', accountId: 'card', amount: peso(900), date: '2026-12-01', note: 'Sofá (MSI pendiente)', tag: 'shared', installments: { count: 3, firstCharge: '2027-01-10' } })]), END, TODAY);
    expect(r.shared.msiLabel).toBe('Próximos meses (MSI): mueble y sofá, mensualidades ene–mar');
    expect(texts(buildCutWorkbook(report(), tags).sheets).join('|')).not.toMatch(/Para saldar|ya recibido, falta abonarlo/); // never a combined figure
  });

  it('"Ya recibido" appears only when something was received', () => {
    const none = buildCutWorkbook(report(), tags);
    expect(texts(none.sheets)).not.toContain('Ya recibido');
    const withPay = buildCutWorkbook(cutReport(input([...base(), mv({ type: 'reimbursement', accountId: 'deb', amount: peso(500), date: '2026-12-11' })]), END, '2026-12-13'), tags);
    expect(texts(withPay.sheets)).toContain('Ya recibido');
    const xfer = cellsOf(withPay, 'Compartido').find((c) => typeof c.value === 'string' && c.value.startsWith('POR TRANSFERIR'))!;
    expect(cellsOf(withPay, 'Compartido').find((c) => c.row === xfer.row && c.col === 2)!.value).toBe(1770.75);
  });

  it('settled loans disappear and a partly repaid loan shows what is left; nothing negative', () => {
    const settled = cutReport(input([...base(), mv({ type: 'repayment', accountId: 'cash', amount: peso(300), date: '2026-11-20' })]), END, TODAY);
    expect(settled.loans.items.map((l) => [l.concept, l.amount])).toEqual([['Etiqueta B', peso(200)]]);
    const partial = cutReport(input([...base(), mv({ type: 'repayment', accountId: 'cash', amount: peso(350), date: '2026-11-20' })]), END, TODAY);
    expect(partial.loans.items.map((l) => [l.concept, l.amount])).toEqual([['Etiqueta B', peso(150)]]);
    expect(report().loans.total).toBe(peso(500));
    for (const r of [settled, partial, report()]) expect(r.loans.items.every((l) => l.amount > 0)).toBe(true);
  });

  it('own table: card items of the cut, never debit movements; a paid statement still lists them, with nothing to pay', () => {
    const r = report();
    expect(r.mine.items.map((i) => i.concept)).toEqual(['Suscripción A']);
    expect(r.mine.total).toBe(peso(99));
    const dueAll = r.cardDue;
    const paid = cutReport(input([...base(), mv({ type: 'transfer', accountId: 'deb', toAccountId: 'card', amount: dueAll, date: '2026-12-12' })]), END, TODAY);
    expect(paid.mine.items).toEqual(r.mine.items);
    expect(paid.mine.pending).toBe(0);
    expect(paid.mine.covered).toBe(paid.mine.total);
    const wb = buildCutWorkbook(paid, tags);
    expect(texts(wb.sheets)).toContain('Suscripción A');
    expect(texts(wb.sheets)).toContain('Ya cubierto con abonos');
  });

  it('own pending takes off what was already paid to the card, in both sheets, and adds up to the bank figure', () => {
    // Card charges of the cut: shared 2150.75 (installment share included), own 99. Still to receive: 2270.75, of which 2150.75 is on the card.
    const due = (moves: Movement[]) => cutReport(input(moves), END, TODAY);
    const none = due(base());
    expect([none.mine.total, none.mine.covered, none.mine.pending]).toEqual([peso(99), peso(0), peso(99)]);
    const part = due([...base(), mv({ type: 'transfer', accountId: 'deb', toAccountId: 'card', amount: peso(40), date: '2026-12-12' })]);
    expect([part.mine.total, part.mine.covered, part.mine.pending]).toEqual([peso(99), peso(40), peso(59)]);
    expect(part.mine.pending + Math.min(part.shared.pending, peso(2150.75))).toBe(part.cardDue);
    const wb = buildCutWorkbook(part, tags);
    const money = (sheet: string, label: string, col: number) => {
      const cell = cellsOf(wb, sheet).find((c) => typeof c.value === 'string' && c.value.startsWith(label))!;
      return cellsOf(wb, sheet).find((c) => c.row === cell.row && c.col === col)!.value;
    };
    expect(money('Mío', 'Total de mis cargos', 2)).toBe(99);
    expect(money('Mío', 'Ya cubierto', 2)).toBe(40);
    expect(money('Mío', 'POR PAGAR', 2)).toBe(59);
    expect(money('Resumen', 'Por pagar antes del', 1)).toBe(59);
    expect(money('Resumen', 'Total mío', 1)).toBe(59 + part.mine.msi / 100);
    for (const s of wb.sheets) for (const c of s.written.filter((x) => x.formula)) expect(evaluate(wb, s.name, c.formula!)).toBeCloseTo(c.value as number, 2);
    expect(texts(buildCutWorkbook(none, tags).sheets)).not.toContain('Ya cubierto con abonos');
  });

  it('shared money received but not sent to the card gets its own line, and own pending stays within own charges', () => {
    const r = cutReport(input([...base(), mv({ type: 'reimbursement', accountId: 'deb', amount: peso(2270.75), date: '2026-12-11' })]), END, TODAY);
    expect(r.shared.pending).toBe(peso(0));
    expect(r.mine.pending).toBe(peso(99));
    expect(r.sharedToDeposit).toBe(peso(2150.75));
    const cells = cellsOf(buildCutWorkbook(r, tags), 'Resumen');
    const label = cells.find((c) => c.value === 'Compartido: ya recibido, falta abonarlo a la tarjeta')!;
    expect(cells.find((c) => c.row === label.row && c.col === 1)!.value).toBe(2150.75);
    expect(report().sharedToDeposit).toBe(peso(0));
  });

  it('card amount due equals the bank figure for the cut (shared + own, after payments)', () => {
    expect(report().cardDue).toBe(peso(2270.75 - 120 + 99)); // the debit-paid item is not on the card
  });

  it('three sheets, named after the tags; the block structure of the template', () => {
    const wb = buildCutWorkbook(report(), { shared: 'Común', mine: 'Propio' });
    expect(wb.sheets.map((s) => s.name)).toEqual(['Resumen', 'Común', 'Propio']);
    const bands = cellsOf(wb, 'Resumen').filter((c) => c.style === 'section' && c.value !== '').map((c) => c.value);
    expect(bands).toEqual(['1. CRÉDITO — lo que me deben', '2. PRÉSTAMOS EN EFECTIVO — lo que me deben', '3. LO MÍO — lo que me corresponde pagar (crédito)', '4. DÉBITO']);
    const tables = cellsOf(wb, 'Común').filter((c) => c.style === 'section' && c.value !== '').map((c) => c.value);
    expect(tables).toEqual(['CRÉDITO', 'PRÉSTAMOS EN EFECTIVO']);
    expect(cellsOf(wb, 'Propio').filter((c) => c.style === 'section' && c.value !== '').map((c) => c.value)).toEqual(['CRÉDITO']);
    expect(wb.filename).toBe('cuentas-corte-2026-12-10.xlsx');
  });

  it('upcoming expenses table feeds block 4 with debit and card subtotals', () => {
    const settings = { ...DEFAULT_SETTINGS, upcoming: [
      { id: 'u1', name: 'Servicio A', amount: 16900, day: 15, via: 'debit' as const },
      { id: 'u2', name: 'Servicio B', amount: 13900, day: 24, via: 'debit' as const },
      { id: 'u3', name: 'Servicio C', amount: 21300, via: 'card' as const },
    ] };
    const wb = buildCutWorkbook(cutReport(input(base(), settings), END, TODAY), tags);
    const t = texts(wb.sheets);
    expect(t).toContain('Gastos previstos del próximo mes (mis cosas)');
    expect(t).toContain('~15 de cada mes');
    expect(t).toContain('cada mes');
    const total = cellsOf(wb, 'Resumen').find((c) => c.value === 'Total previsto')!;
    expect(cellsOf(wb, 'Resumen').find((c) => c.row === total.row && c.col === 1)!.value).toBe(521);
  });

  it('no kinship words or names in anything the app writes', () => {
    const all = texts(buildCutWorkbook(report(), tags).sheets).join(' ').toLowerCase();
    for (const w of ['herman', 'primo', 'tía', 'tia ', 'mamá', 'papá', 'esposa', 'hijo']) expect(all).not.toContain(w);
  });

  it('no text is cut off: merged bands, titles and long labels fit', () => {
    const settings = { ...DEFAULT_SETTINGS, upcoming: [{ id: 'u1', name: 'Servicio de ejemplo largo', amount: 10000, day: 3, via: 'card' as const }] };
    const wb = buildCutWorkbook(cutReport(input(base(), settings), END, TODAY), tags);
    expect(wb.sheets.flatMap((s) => s.cutOff())).toEqual([]);
  });

  it('every formula equals its cached value', () => {
    const wb = buildCutWorkbook(report(), tags);
    for (const s of wb.sheets) {
      for (const c of s.written.filter((x) => x.formula)) {
        expect(evaluate(wb, s.name, c.formula!), `${s.name} row ${c.row}: ${c.formula}`).toBeCloseTo(c.value as number, 2);
      }
    }
  });

  it('writes a real xlsx package: merged cells, formulas, recalculation on open', () => {
    const wb = buildCutWorkbook(report(), tags);
    const z = unzipStore(wb.bytes);
    expect([...z.keys()].sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml']);
    const xml = new TextDecoder().decode(z.get('xl/worksheets/sheet2.xml'));
    expect(xml).toContain('<mergeCell ref="A4:C4"/>');
    expect(xml).toContain('<f>SUM(C');
    expect(new TextDecoder().decode(z.get('xl/workbook.xml'))).toContain('fullCalcOnLoad="1"');
  });
});
