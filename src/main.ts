import './styles.css';
import type { Database } from './data/database';
import { IndexedDbDatabase } from './data/indexeddb';
import { MemoryDatabase } from './data/memory';
import { requestPersistence } from './data/persist';
import { loadSettings } from './data/settings';
import { ensureDefaults, loadAll, loadPrefs } from './domain/repo';
import { h, icon } from './ui/dom';
import type { AppContext, TabId } from './ui/context';
import { homeScreen } from './ui/screens/home';
import { movementsScreen } from './ui/screens/movements';
import { openLoanSheet } from './ui/sheets/loan';
import { openMovementSheet } from './ui/sheets/movement';
import { CloudClient, loadCreds, saveCreds } from './data/cloud';
import { CloudSync, type SyncStatus } from './data/cloud-sync';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from './data/cloud-config';
import { loansScreen } from './ui/screens/loans';
import { reportScreen } from './ui/screens/report';
import { settingsScreen } from './ui/screens/settings';
import { toast } from './ui/sheet';
import { guardStartup } from './ui/startup-guard';
import { READ_ONLY_MESSAGE, ReadOnlyError, guardReadOnly } from './data/readonly';
import { formatCloudDate, refreshView, takeConnectNotice } from './ui/sheets/cloud';

const TABS: { id: TabId; label: string; svg: string }[] = [
  { id: 'home', label: 'Inicio', svg: '<path d="M4 11.5 12 5l8 6.5"/><path d="M6 10v9h12v-9"/>' },
  { id: 'movements', label: 'Movimientos', svg: '<path d="M5 7h14M5 12h14M5 17h9"/>' },
  { id: 'loans', label: 'Me deben', svg: '<path d="M7 8h11l-3-3M17 16H6l3 3"/>' },
  { id: 'settings', label: 'Ajustes', svg: '<path d="M5 8h9M18 8h1M5 16h1M10 16h9"/><circle cx="16" cy="8" r="2"/><circle cx="8" cy="16" r="2"/>' },
];

async function openDatabase(): Promise<{ db: Database; storage: AppContext['storage'] }> {
  try {
    return { db: await IndexedDbDatabase.open(), storage: 'indexeddb' };
  } catch {
    return { db: new MemoryDatabase(), storage: 'memory' };
  }
}

async function start(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;

  const { db: rawDb, storage } = await openDatabase();
  await ensureDefaults(rawDb);
  const isViewOnly = () => loadCreds()?.readOnly === true;
  const db = guardReadOnly(rawDb, isViewOnly);
  // A refused change on a view-only device is explained instead of failing silently.
  window.addEventListener('unhandledrejection', (e) => {
    if (e.reason instanceof ReadOnlyError) { e.preventDefault(); toast(READ_ONLY_MESSAGE, 'error'); }
  });
  const fromHash = location.hash.slice(1);
  let current: TabId = TABS.some((t) => t.id === fromHash) ? (fromHash as TabId) : 'home';

  const view = h('main', { id: 'view' });
  const nav = h('nav', { class: 'tabbar', 'aria-label': 'Secciones' });
  const fab = h('button', { class: 'fab', 'aria-label': 'Agregar movimiento', onclick: () => (current === 'loans' ? openLoanSheet(ctx) : openMovementSheet(ctx, undefined, current === 'movements' ? ctx.selectedAccountId : undefined)) }, '+');

  const cloudClient = new CloudClient({ url: SUPABASE_URL, key: SUPABASE_PUBLISHABLE_KEY });
  const STATUS_KEY = 'lumet.cloud.status';
  const cloud = new CloudSync({
    client: cloudClient,
    getCreds: () => loadCreds(),
    saveCreds: (c) => saveCreds(c),
    snapshot: () => db.snapshot(),
    loadStatus: (): SyncStatus => { try { return JSON.parse(localStorage.getItem(STATUS_KEY) ?? '{}') as SyncStatus; } catch { return {}; } },
    saveStatus: (st) => { try { localStorage.setItem(STATUS_KEY, JSON.stringify(st)); } catch { /* status is only informative */ } },
    onChange: () => { if (current === 'settings' || current === 'home') void render(); },
  });

  window.addEventListener('online', () => cloud.schedule());
  cloud.schedule(); // anything left pending from a previous session

  const ctx: AppContext = {
    db,
    cloudClient,
    cloud,
    storage,
    persistence: 'unsupported',
    settings: await loadSettings(db),
    data: await loadAll(db),
    prefs: await loadPrefs(db),
    selectedAccountId: undefined,
    filter: { period: 'current', tag: 'all' },
    reportPeriod: undefined,
    async reload() {
      [ctx.settings, ctx.data, ctx.prefs] = await Promise.all([loadSettings(db), loadAll(db), loadPrefs(db)]);
      await render();
      cloud.schedule();
    },
    go(tab) {
      current = tab;
      void render();
    },
  };

  async function render(): Promise<void> {
    const scroll = view.scrollTop;
    const screen =
      current === 'home'
        ? await homeScreen(ctx)
        : current === 'settings'
          ? await settingsScreen(ctx)
          : current === 'movements'
            ? movementsScreen(ctx)
            : current === 'report'
              ? reportScreen(ctx)
              : loansScreen(ctx);
    if (isViewOnly()) {
      const at = cloud.status().dataAt;
      screen.prepend(h('div', { class: 'view-only' },
        h('span', {}, `Solo consulta${at ? ` · datos del ${formatCloudDate(at)}` : ''}`),
        h('button', { type: 'button', onclick: () => void refreshView(ctx, true) }, 'Actualizar')));
    }
    view.replaceChildren(screen);
    fab.hidden = isViewOnly();
    view.scrollTop = scroll;
    const tabs = TABS.map((t) =>
      h(
        'button',
        { class: `tab${t.id === current ? ' active' : ''}`, 'aria-current': t.id === current ? 'page' : null, onclick: () => ctx.go(t.id) },
        icon(t.svg),
        h('span', {}, t.label),
      ),
    );
    // The add button sits in the middle of the bar, so it never covers an amount.
    tabs.splice(tabs.length / 2, 0, fab);
    nav.replaceChildren(...tabs);
  }

  root.replaceChildren(view, nav);
  await render();
  const notice = takeConnectNotice();
  if (notice) toast(notice.message, notice.kind);
  window.addEventListener('online', () => { if (isViewOnly()) void refreshView(ctx, false); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && isViewOnly()) void refreshView(ctx, false); });
  if (isViewOnly()) void refreshView(ctx, false); // not awaited: opening offline still shows the last copy

  // Never block startup on this: some browsers leave persist() pending until a prompt is answered.
  if (storage === 'indexeddb') {
    void requestPersistence().then((result) => {
      ctx.persistence = result;
      if (current === 'settings') void render();
    });
  }
}

/** Offline support. A new version installs in the background and takes over the next time the app opens. */
function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register('/sw.js')
    .then((reg) => {
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            toast('Actualización lista. Cierra y vuelve a abrir Lumet.');
          }
        });
      });
    })
    .catch(() => {
      /* offline mode is a bonus; the app works without it */
    });
}

/** Shown instead of a blank screen when startup crashes or hangs. It never touches stored data. */
function showStartupFailure(reason: string): void {
  const root = document.getElementById('app');
  if (!root || (root.querySelector('#view')?.childElementCount ?? 0) > 0) return; // a screen is drawn: nothing to rescue
  root.replaceChildren(
    h(
      'div',
      { class: 'startup-fail' },
      h('h1', {}, 'Lumet no pudo abrir tus datos'),
      h('p', {}, 'Tus movimientos no se han borrado. Intenta de nuevo y, si sigue igual, mándame este texto.'),
      h('pre', {}, reason),
      h('button', { class: 'btn primary', onclick: () => location.reload() }, 'Reintentar'),
      h('p', { class: 'footnote center' }, `Lumet v${__APP_VERSION__} · build ${__BUILD_ID__}`),
    ),
  );
}

guardStartup(start, showStartupFailure);
registerServiceWorker();
