import { describe, expect, it } from 'vitest';
import { CACHE_PREFIX, renderServiceWorker, versionFrom } from './service-worker';

type Handler = (event: Record<string, unknown>) => void;

/** Runs the generated worker against a tiny fake of the service-worker globals. */
function boot(version: string, files: string[], network: Record<string, string> = {}) {
  const handlers: Record<string, Handler> = {};
  const stores = new Map<string, Map<string, string>>();
  const fetched: string[] = [];
  let claimed = false;

  const norm = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, 'https://app.test').pathname;
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const s = stores.get(name)!;
      return {
        addAll: async (urls: string[]) => {
          for (const u of urls) {
            if (!(u in network)) throw new Error(`offline: ${u}`);
            s.set(u, network[u]!);
          }
        },
        match: async (r: string | { url: string }, _o?: unknown) => s.get(norm(r)),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (k: string) => stores.delete(k),
  };
  const self = {
    location: { origin: 'https://app.test' },
    addEventListener: (type: string, fn: Handler) => (handlers[type] = fn),
    clients: { claim: async () => { claimed = true; } },
  };
  const fetchFn = async (r: { url: string }) => {
    fetched.push(norm(r));
    return network[norm(r)] ?? 'NETWORK';
  };
  new Function('self', 'caches', 'fetch', 'URL', renderServiceWorker({ version, files }))(self, caches, fetchFn, URL);

  const run = async (type: string, event: Record<string, unknown>) => {
    let pending: Promise<unknown> | undefined;
    handlers[type]!({ ...event, waitUntil: (p: Promise<unknown>) => (pending = p), respondWith: (p: Promise<unknown>) => (pending = p) });
    return pending;
  };
  return { run, stores, fetched, claimed: () => claimed };
}

const FILES = ['/', '/assets/app.js', '/manifest.json'];
const NET = { '/': '<html>', '/assets/app.js': 'js', '/manifest.json': '{}' };
const req = (url: string, mode = 'cors', method = 'GET') => ({ url: `https://app.test${url}`, mode, method });

describe('service worker', () => {
  it('precaches every file on install under a versioned cache name', async () => {
    const sw = boot('abc', FILES, NET);
    await sw.run('install', {});
    expect([...sw.stores.keys()]).toEqual([`${CACHE_PREFIX}abc`]);
    expect([...sw.stores.get(`${CACHE_PREFIX}abc`)!.keys()].sort()).toEqual([...FILES].sort());
  });

  it('fails install atomically if a file cannot be fetched', async () => {
    const sw = boot('abc', FILES, { '/': '<html>' });
    await expect(sw.run('install', {})).rejects.toThrow('offline');
  });

  it('serves cached files without touching the network', async () => {
    const sw = boot('abc', FILES, NET);
    await sw.run('install', {});
    expect(await sw.run('fetch', { request: req('/assets/app.js') })).toBe('js');
    expect(sw.fetched).toEqual([]);
  });

  it('serves the app shell for any navigation, including with query/hash routes', async () => {
    const sw = boot('abc', FILES, NET);
    await sw.run('install', {});
    expect(await sw.run('fetch', { request: req('/', 'navigate') })).toBe('<html>');
    expect(await sw.run('fetch', { request: req('/?x=1', 'navigate') })).toBe('<html>');
  });

  it('never lists /index.html (the host redirects it, and redirected responses break navigations)', () => {
    expect(renderServiceWorker({ version: 'v', files: ['/', '/a.js'] })).not.toContain('/index.html');
  });

  it('lets non-GET and cross-origin requests pass untouched', async () => {
    const sw = boot('abc', FILES, NET);
    await sw.run('install', {});
    expect(await sw.run('fetch', { request: req('/x', 'cors', 'POST') })).toBeUndefined();
    expect(await sw.run('fetch', { request: { url: 'https://other.test/a.js', mode: 'cors', method: 'GET' } })).toBeUndefined();
  });

  it('falls back to the network for unknown files', async () => {
    const sw = boot('abc', FILES, { ...NET, '/other.json': 'data' });
    await sw.run('install', {});
    expect(await sw.run('fetch', { request: req('/other.json') })).toBe('data');
    expect(sw.fetched).toEqual(['/other.json']);
  });

  it('activate removes only older lumet caches and claims clients', async () => {
    const sw = boot('new', FILES, NET);
    sw.stores.set(`${CACHE_PREFIX}old`, new Map());
    sw.stores.set('unrelated-cache', new Map());
    await sw.run('install', {});
    await sw.run('activate', {});
    expect([...sw.stores.keys()].sort()).toEqual([`${CACHE_PREFIX}new`, 'unrelated-cache']);
    expect(sw.claimed()).toBe(true);
  });
});

describe('versionFrom', () => {
  const a = [{ path: '/a', digest: '1' }, { path: '/b', digest: '2' }];
  it('is stable regardless of input order', () => {
    expect(versionFrom(a)).toBe(versionFrom([...a].reverse()));
  });
  it('changes when content or paths change', () => {
    const base = versionFrom(a);
    expect(versionFrom([{ path: '/a', digest: '1' }, { path: '/b', digest: '3' }])).not.toBe(base);
    expect(versionFrom([{ path: '/a', digest: '1' }, { path: '/c', digest: '2' }])).not.toBe(base);
  });
  it('is 8 hex characters', () => {
    expect(versionFrom(a)).toMatch(/^[0-9a-f]{8}$/);
  });
});
