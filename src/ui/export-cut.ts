import { cutReport } from '../domain/cutreport';
import { toISODate } from '../lib/date';
import { buildCutWorkbook } from '../export/workbook';
import type { AppContext } from './context';
import { deliverBlob } from './deliver';
import { toast } from './sheet';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Builds the monthly workbook for the cut ending on `end` and hands it to the share sheet. */
export async function exportCut(ctx: AppContext, end: string): Promise<void> {
  try {
    const { accounts, movements, categories } = ctx.data;
    const report = cutReport({ accounts, movements, categories, settings: ctx.settings }, end, toISODate(new Date()));
    const wb = buildCutWorkbook(report, { shared: ctx.settings.sharedTagName, mine: ctx.settings.mineTagName });
    if (await deliverBlob(new Blob([wb.bytes as BlobPart], { type: XLSX_MIME }), wb.filename)) toast('Excel listo');
  } catch {
    toast('No se pudo generar el Excel', 'error');
  }
}
