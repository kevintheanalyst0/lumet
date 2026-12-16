import {
  BackupError,
  backupFilename,
  buildBackup,
  getLastBackupAt,
  markBackupDone,
  mergeBackup,
  parseBackup,
  planMerge,
  restoreBackup,
  serializeBackup,
  summarize,
  type BackupFile,
} from '../../data/backup';
import { InvalidSettingsError, saveSettings, type Settings } from '../../data/settings';
import { archiveAccount, checkReferences } from '../../domain/repo';
import { ACCOUNT_KIND_LABEL } from '../../domain/types';
import { h } from '../dom';
import type { AppContext } from '../context';
import { confirmSheet, showSheet, toast } from '../sheet';
import { openAccountSheet } from '../sheets/account';
import { openCategorySheet } from '../sheets/category';
import { openCuadreSheet } from '../sheets/cuadre';
import { checkId, type CuadreCheck } from '../../domain/cuadre';
import { fold } from '../fold';
import { openUpcomingSheet } from '../sheets/upcoming';
import { deliverBlob } from '../deliver';
import { exportCut } from '../export-cut';
import { exportableCuts } from '../../domain/cutreport';
import { periodByEnd } from '../../domain/periods';
import { fromISODate, toISODate } from '../../lib/date';
import { select } from '../controls';
import { formatAmount } from '../../lib/money';
import { loadCreds } from '../../data/cloud';
import { ReadOnlyError } from '../../data/readonly';
import { disconnectCloud, formatCloudDate, openCloudSheet, refreshView, restoreFromCloud } from '../sheets/cloud';

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

function dayPicker(value: number, name: string): HTMLSelectElement {
  return h('select', { name, 'aria-label': name }, ...DAYS.map((d) => h('option', { value: d, selected: d === value }, String(d))));
}

const LABELS: Record<string, [string, string]> = { accounts: ['cuenta', 'cuentas'], movements: ['movimiento', 'movimientos'], categories: ['categoría', 'categorías'] };

function describeAdded(added: Record<string, number>): string {
  return Object.entries(added).map(([k, n]) => `${n} ${LABELS[k]?.[n === 1 ? 0 : 1] ?? k}`).join(', ');
}

/** Asks how to import: add to the current data (safe) or replace everything. Resolves undefined on cancel. */
function chooseImport(plan: { total: number; added: Record<string, number>; existing: number }, exportedAt: string): Promise<'merge' | 'replace' | undefined> {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (v: 'merge' | 'replace' | undefined) => {
      if (!answered) {
        answered = true;
        resolve(v);
      }
    };
    const text =
      (plan.total > 0 ? `Trae ${describeAdded(plan.added)} que aún no tienes.` : 'No trae nada nuevo para agregar.') +
      (plan.existing > 0 ? ` (${plan.existing} ya los tienes y no se tocan.)` : '') +
      ` Archivo del ${formatDate(new Date(exportedAt))}.`;
    showSheet(
      'Importar respaldo',
      (close) => [
        h('p', { class: 'sheet-text' }, text),
        h('button', { type: 'button', class: 'btn primary', disabled: plan.total === 0, onclick: () => { answer('merge'); close(); } }, 'Agregar a mis datos'),
        h('p', { class: 'sheet-text small' }, 'No borra nada de lo que ya tienes.'),
        h('button', { type: 'button', class: 'btn plain danger-text', onclick: () => { answer('replace'); close(); } }, 'Reemplazar todo…'),
        h('button', { type: 'button', class: 'btn plain', onclick: () => { answer(undefined); close(); } }, 'Cancelar'),
      ],
      { onClose: () => answer(undefined) },
    );
  });
}

function formatDate(d: Date): string {
  return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' });
}

async function deliverFile(file: BackupFile, now: Date): Promise<boolean> {
  return deliverBlob(new Blob([serializeBackup(file)], { type: 'application/json' }), backupFilename(now));
}

export async function settingsScreen(ctx: AppContext): Promise<HTMLElement> {
  const s = ctx.settings;
  const last = await getLastBackupAt(ctx.db);
  const checks = new Map<string, CuadreCheck>();
  for (const a of ctx.data.accounts) { const c = await ctx.db.get<CuadreCheck>('meta', checkId(a.id)); if (c) checks.set(a.id, c); }
  const checkText = (a: { id: string }): string => {
    const c = checks.get(a.id);
    if (!c) return 'Sin cuadrar';
    const when = formatDate(new Date(c.at));
    return c.diff === 0 ? `Cuadró el ${when}` : `Diferencia pendiente (${when})`;
  };

  const cut = dayPicker(s.cutDay, 'Día de corte');
  const pay = dayPicker(s.payDay, 'Día de pago');
  const shared = h('input', { type: 'text', value: s.sharedTagName, maxlength: 24, 'aria-label': 'Etiqueta compartida' });
  const mine = h('input', { type: 'text', value: s.mineTagName, maxlength: 24, 'aria-label': 'Etiqueta personal' });
  const error = h('p', { class: 'form-error', role: 'alert' });

  const save = async () => {
    error.textContent = '';
    const next: Settings = {
      ...ctx.settings,
      cutDay: Number(cut.value),
      payDay: Number(pay.value),
      sharedTagName: shared.value,
      mineTagName: mine.value,
    };
    try {
      await saveSettings(ctx.db, next);
      await ctx.reload();
      toast('Guardado');
    } catch (e) {
      error.textContent = e instanceof InvalidSettingsError || e instanceof ReadOnlyError ? e.message : 'No se pudo guardar';
    }
  };
  for (const el of [cut, pay, shared, mine]) el.addEventListener('change', save);

  const exportBackup = async () => {
    const now = new Date();
    const file = await buildBackup(ctx.db, now);
    if (await deliverFile(file, now)) {
      await markBackupDone(ctx.db, file);
      toast('Respaldo guardado');
      await ctx.reload();
    }
  };

  const picker = h('input', { type: 'file', accept: 'application/json,.json', class: 'hidden', 'aria-hidden': 'true', tabindex: '-1' });
  picker.addEventListener('change', async () => {
    const chosen = picker.files?.[0];
    picker.value = '';
    if (!chosen) return;
    let backup: BackupFile;
    try {
      backup = parseBackup(await chosen.text());
    } catch (e) {
      toast(e instanceof BackupError ? e.message : 'No se pudo leer el archivo', 'error');
      return;
    }
    const plan = planMerge(await ctx.db.snapshot(), backup);
    const choice = await chooseImport(plan, backup.exportedAt);
    if (choice === 'merge') {
      try {
        await mergeBackup(ctx.db, backup, checkReferences);
        await ctx.reload();
        toast(`Se agregaron ${plan.total} registros`);
      } catch (e) {
        toast(e instanceof BackupError ? e.message : 'No se pudo importar; tus datos siguen intactos', 'error');
      }
    } else if (choice === 'replace') {
      const counts = Object.values(summarize(backup.data)).reduce((a, b) => a + b, 0);
      const ok = await confirmSheet({
        title: 'Reemplazar todo',
        message: `Esto borra TODOS los datos actuales y deja solo los del archivo (${counts} registros). No se puede deshacer.`,
        confirmLabel: 'Sí, reemplazar mis datos',
        destructive: true,
      });
      if (!ok) return;
      try {
        await restoreBackup(ctx.db, backup);
        await ctx.reload();
        toast('Respaldo restaurado');
      } catch {
        toast('No se pudo restaurar; tus datos siguen intactos', 'error');
      }
    }
  });

  const row = (label: string, control: Node) => h('label', { class: 'row' }, h('span', {}, label), control);

  const cardFold = fold('settings-card',
    [h('span', { class: 'acc-name' }, h('span', {}, 'Tarjeta y previstos'), h('span', { class: 'muted small' }, 'Corte, pago, etiquetas y gastos previstos'))],
    [
    h('h3', { class: 'group-title' }, 'Tarjeta de crédito'),
    h('div', { class: 'group' }, row('Día de corte', cut), row('Día de pago', pay)),
    h('h3', { class: 'group-title' }, 'Etiquetas de gasto'),
    h('div', { class: 'group' }, row('Compartido', shared), row('Personal', mine)),
    error,
    h('h3', { class: 'group-title' }, 'Gastos previstos'),
    h(
      'div',
      { class: 'group' },
      ...(ctx.settings.upcoming ?? []).map((u) =>
        h('button', { class: 'row', onclick: () => openUpcomingSheet(ctx, u) }, h('span', {}, u.name), h('span', { class: 'muted' }, `${formatAmount(u.amount as never)} · ${u.via === 'debit' ? 'Débito' : 'Tarjeta'}`))),
      h('button', { class: 'row action', onclick: () => openUpcomingSheet(ctx) }, 'Agregar gasto previsto'),
    ),
    h('p', { class: 'footnote' }, 'Salen en la hoja Resumen del Excel como lo que esperas gastar el próximo mes.'),
    ], false);
  const cutCfg = { cutDay: ctx.settings.cutDay, payDay: ctx.settings.payDay };
  const cuts = exportableCuts(ctx.data.accounts, ctx.data.movements, cutCfg, toISODate(new Date()));
  let excelCut = cuts[0]!;
  const day = (iso: string) => fromISODate(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  const cutSelect = select(
    cuts.map((end) => ({ value: end, label: `${day(periodByEnd(end, cutCfg).start)} – ${day(end)} ${end.slice(0, 4)}` })),
    excelCut,
    (v) => { excelCut = v; },
    'Periodo del Excel',
  );
  const backupFold = fold('settings-backup',
    [h('span', { class: 'acc-name' }, h('span', {}, 'Respaldo y nube'), h('span', { class: 'muted small' }, 'Excel, copias y respaldo en la nube'))],
    [
    h('h3', { class: 'group-title' }, 'Respaldo'),
    h(
      'div',
      { class: 'group' },
      h('div', { class: 'row static' }, h('span', {}, 'Último respaldo'), h('span', { class: 'muted' }, last ? formatDate(last) : 'Nunca')),
      h('label', { class: 'row static' }, h('span', {}, 'Periodo'), cutSelect),
      h('button', { class: 'row action', onclick: () => void exportCut(ctx, excelCut) }, 'Exportar Excel'),
      h('button', { class: 'row action', onclick: exportBackup }, 'Exportar respaldo'),
      loadCreds()?.readOnly ? null : h('button', { class: 'row action', onclick: () => picker.click() }, 'Importar respaldo'),
    ),
    picker,
    h('h3', { class: 'group-title' }, 'Respaldo en la nube'),
    cloudGroup(ctx),
    h('p', { class: 'footnote' }, loadCreds()?.readOnly
      ? 'Este equipo solo consulta la copia que sube tu teléfono. Aquí no se registra ni se edita nada.'
      : 'Tus datos viven en este teléfono. La copia en la nube va cifrada con tu frase; el archivo de respaldo es una segunda copia.'),
    ], loadCreds()?.readOnly === true);
  const moreFold = fold('settings-more',
    [h('span', { class: 'acc-name' }, h('span', {}, 'Avanzado'), h('span', { class: 'muted small' }, 'Cuentas, cuadrar con el banco, categorías'))],
    [
    h('h3', { class: 'group-title' }, 'Cuentas'),
    h(
      'div',
      { class: 'group' },
      ...ctx.data.accounts
        .filter((a) => !a.archived)
        .map((a) => h('button', { class: 'row', onclick: () => openAccountSheet(ctx, a) }, h('span', {}, a.name), h('span', { class: 'muted' }, ACCOUNT_KIND_LABEL[a.kind]))),
      h('button', { class: 'row action', onclick: () => openAccountSheet(ctx) }, 'Agregar cuenta'),
      ...ctx.data.accounts
        .filter((a) => a.archived)
        .map((a) => h('button', { class: 'row', onclick: async () => { await archiveAccount(ctx.db, a, false); await ctx.reload(); toast('Cuenta restaurada'); } },
          h('span', { class: 'muted' }, `${a.name} (archivada)`), h('span', { class: 'action-text' }, 'Restaurar'))),
    ),
    // A computer only looks, so there is nothing to reconcile there.
    ...(loadCreds()?.readOnly || ctx.data.accounts.every((a) => a.archived)
      ? []
      : [
          h('h3', { class: 'group-title' }, 'Cuadrar con el banco'),
          h(
            'div',
            { class: 'group' },
            ...ctx.data.accounts.filter((a) => !a.archived).map((a) => h('button', { class: 'row action cuadre-row', onclick: () => openCuadreSheet(ctx, a) }, h('span', {}, `Cuadrar ${a.name}`), h('span', { class: 'muted small' }, checkText(a)))),
          ),
          h('p', { class: 'footnote' }, 'Escribe lo que dice tu banco y compáralo con lo que calcula la app. Aquí queda cuándo cuadró cada cuenta.'),
        ]),
    h('h3', { class: 'group-title' }, 'Categorías de gasto'),
    h(
      'div',
      { class: 'group' },
      ...ctx.data.categories.filter((c) => c.kind === 'expense').map((c) => h('button', { class: 'row', onclick: () => openCategorySheet(ctx, { existing: c }) }, c.name)),
      h('button', { class: 'row action', onclick: () => openCategorySheet(ctx, { kind: 'expense' }) }, 'Agregar categoría'),
    ),
    h('h3', { class: 'group-title' }, 'Categorías de ingreso'),
    h(
      'div',
      { class: 'group' },
      ...ctx.data.categories.filter((c) => c.kind === 'income').map((c) => h('button', { class: 'row', onclick: () => openCategorySheet(ctx, { existing: c }) }, c.name)),
      h('button', { class: 'row action', onclick: () => openCategorySheet(ctx, { kind: 'income' }) }, 'Agregar categoría'),
    ),
    h('h3', { class: 'group-title' }, 'Almacenamiento'),
    h(
      'div',
      { class: 'group' },
      h(
        'div',
        { class: 'row static' },
        h('span', {}, 'Protegido contra borrado'),
        h('span', { class: 'muted' }, ctx.persistence === 'granted' ? 'Sí' : ctx.persistence === 'denied' ? 'No concedido' : 'No disponible'),
      ),
    ),
    ], false);

  return h(
    'section',
    { class: 'screen' },
    h('h1', { class: 'large-title' }, 'Ajustes'),
    ctx.storage === 'memory'
      ? h('div', { class: 'card warn' }, 'No se pudo abrir el almacenamiento del dispositivo. Lo que captures no se guardará al cerrar la app.')
      : null,
    cardFold,
    backupFold,
    moreFold,
    h('p', { class: 'footnote center' }, `Lumet v${__APP_VERSION__} · build ${__BUILD_ID__}`),
  );
}

function cloudGroup(ctx: AppContext): HTMLElement {
  const creds = loadCreds();
  if (!creds) {
    return h('div', { class: 'group' }, h('button', { class: 'row action', onclick: () => openCloudSheet(ctx) }, 'Activar respaldo en la nube'));
  }
  const st = ctx.cloud.status();
  if (creds.readOnly) {
    return h(
      'div',
      { class: 'group' },
      h('div', { class: 'row static' }, h('span', {}, 'Modo'), h('span', { class: 'muted' }, 'Solo consulta')),
      h('div', { class: 'row static' }, h('span', {}, 'Cuenta'), h('span', { class: 'muted' }, creds.email)),
      h('div', { class: 'row static' }, h('span', {}, 'Datos del'), h('span', { class: 'muted' }, st.dataAt ? formatCloudDate(st.dataAt) : 'Aún no')),
      st.error ? h('div', { class: 'row static' }, h('span', { class: 'form-error' }, st.error)) : null,
      h('button', { class: 'row action', onclick: () => void refreshView(ctx, true) }, 'Actualizar ahora'),
      h('button', { class: 'row action', onclick: () => void disconnectCloud(ctx) }, 'Salir del modo consulta'),
    );
  }
  return h(
    'div',
    { class: 'group' },
    h('div', { class: 'row static' }, h('span', {}, 'Cuenta'), h('span', { class: 'muted' }, creds.email)),
    h('div', { class: 'row static' }, h('span', {}, 'Última subida'), h('span', { class: 'muted' }, st.lastOkAt ? formatCloudDate(st.lastOkAt) : 'Aún no')),
    st.pending && !st.error ? h('div', { class: 'row static' }, h('span', { class: 'muted' }, 'Pendiente de subir: sin conexión. Se sube sola al volver el internet.')) : null,
    st.error ? h('div', { class: 'row static' }, h('span', { class: 'form-error' }, st.error)) : null,
    h('button', { class: 'row action', onclick: async () => { const ok = await ctx.cloud.flush(true); toast(ok ? 'Respaldo subido' : 'No se pudo subir', ok ? 'ok' : 'error'); await ctx.reload(); } }, 'Subir ahora'),
    h('button', { class: 'row action', onclick: () => void restoreFromCloud(ctx, creds) }, 'Restaurar desde la nube'),
    h('button', { class: 'row action', onclick: () => void disconnectCloud(ctx) }, 'Desactivar'),
  );
}
