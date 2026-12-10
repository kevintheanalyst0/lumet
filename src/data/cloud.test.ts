import { describe, expect, it, vi } from 'vitest';
import { CloudClient, CloudError, loadCreds, saveCreds, clearCreds, type CloudCreds, type CloudSession } from './cloud';
import { CloudSync, DEBOUNCE_MS, fetchCloudBackup, type SyncStatus } from './cloud-sync';
import { CryptoError, decryptText, encryptText } from './crypto';
import type { Snapshot } from './database';

const FAST = 1000; // PBKDF2 iterations in tests

describe('crypto', () => {
  it('round-trips and never leaves the plaintext in the envelope', async () => {
    const env = await encryptText('{"saldo":12345}', 'frase secreta', FAST);
    expect(env.startsWith('lumet1.')).toBe(true);
    expect(env).not.toContain('saldo');
    expect(await decryptText(env, 'frase secreta', FAST)).toBe('{"saldo":12345}');
  });
  it('uses a fresh salt and iv each time', async () => {
    expect(await encryptText('x', 'p', FAST)).not.toBe(await encryptText('x', 'p', FAST));
  });
  it('rejects a wrong passphrase and tampering the same way', async () => {
    const env = await encryptText('hola', 'bien', FAST);
    await expect(decryptText(env, 'mal', FAST)).rejects.toMatchObject({ code: 'bad-passphrase' });
    const parts = env.split('.'); parts[3] = parts[3]!.slice(0, -2) + (parts[3]!.endsWith('AA') ? 'BB' : 'AA');
    await expect(decryptText(parts.join('.'), 'bien', FAST)).rejects.toBeInstanceOf(CryptoError);
  });
  it('flags a malformed envelope', async () => {
    await expect(decryptText('basura', 'p', FAST)).rejects.toMatchObject({ code: 'malformed' });
  });
});

type Call = { url: string; init: RequestInit };
function fakeNet(handler: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => { const c = { url, init }; calls.push(c); return handler(c); }) as unknown as typeof fetch;
  return { calls, fetchFn };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const tokens = (n: number) => ({ access_token: `a${n}`, refresh_token: `r${n}`, expires_in: 3600, user: { id: 'u1' } });
const cfg = (fetchFn: typeof fetch, now = () => 1_000_000) => ({ url: 'https://x.test', key: 'pub', fetchFn, now });

describe('CloudClient', () => {
  it('signs in with the password grant and reports bad credentials clearly', async () => {
    const ok = fakeNet(() => json(tokens(1)));
    const s = await new CloudClient(cfg(ok.fetchFn)).signIn('a@b.c', 'pw');
    expect(s).toMatchObject({ userId: 'u1', accessToken: 'a1', refreshToken: 'r1', expiresAt: 1_000_000 + 3_600_000 });
    expect(ok.calls[0]!.url).toBe('https://x.test/auth/v1/token?grant_type=password');
    expect(JSON.parse(ok.calls[0]!.init.body as string)).toEqual({ email: 'a@b.c', password: 'pw' });
    const bad = fakeNet(() => json({ error: 'x' }, 400));
    await expect(new CloudClient(cfg(bad.fetchFn)).signIn('a', 'b')).rejects.toMatchObject({ code: 'auth' });
  });
  it('reports a network failure as such', async () => {
    const down = (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
    await expect(new CloudClient(cfg(down)).signIn('a', 'b')).rejects.toMatchObject({ code: 'network' });
  });
  it('refreshes only when the token is about to expire', async () => {
    const net = fakeNet(() => json(tokens(2)));
    const c = new CloudClient(cfg(net.fetchFn));
    const live: CloudSession = { userId: 'u1', accessToken: 'a1', refreshToken: 'r1', expiresAt: 1_000_000 + 600_000 };
    expect(await c.fresh(live)).toBe(live);
    expect(net.calls).toHaveLength(0);
    const old = await c.fresh({ ...live, expiresAt: 1_000_000 + 30_000 });
    expect(old.refreshToken).toBe('r2');
  });
  it('upserts one row for the user with the user token', async () => {
    const net = fakeNet(() => new Response(null, { status: 201 }));
    await new CloudClient(cfg(net.fetchFn)).upload({ userId: 'u1', accessToken: 'tok', refreshToken: 'r', expiresAt: 0 }, 'CIPHER');
    const c = net.calls[0]!;
    expect(c.url).toBe('https://x.test/rest/v1/lumet_backups?on_conflict=user_id');
    expect((c.init.headers as Record<string, string>)['Authorization']).toBe('Bearer tok');
    expect((c.init.headers as Record<string, string>)['Prefer']).toContain('merge-duplicates');
    expect(JSON.parse(c.init.body as string)).toMatchObject({ user_id: 'u1', payload: 'CIPHER' });
  });
  it('maps rejected sessions and server errors', async () => {
    const s: CloudSession = { userId: 'u1', accessToken: 't', refreshToken: 'r', expiresAt: 0 };
    await expect(new CloudClient(cfg(fakeNet(() => json({}, 401)).fetchFn)).upload(s, 'x')).rejects.toMatchObject({ code: 'auth' });
    await expect(new CloudClient(cfg(fakeNet(() => json({}, 500)).fetchFn)).download(s)).rejects.toMatchObject({ code: 'server' });
  });
  it('downloads the row, or null when there is none', async () => {
    const s: CloudSession = { userId: 'u1', accessToken: 't', refreshToken: 'r', expiresAt: 0 };
    expect(await new CloudClient(cfg(fakeNet(() => json([{ payload: 'P', updated_at: 'T' }])).fetchFn)).download(s)).toEqual({ payload: 'P', updatedAt: 'T' });
    expect(await new CloudClient(cfg(fakeNet(() => json([])).fetchFn)).download(s)).toBeNull();
  });
});

describe('credentials storage', () => {
  it('saves, loads, ignores garbage and clears', () => {
    const mem = new Map<string, string>();
    const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
    const c: CloudCreds = { email: 'a@b.c', passphrase: 'p', session: { userId: 'u', accessToken: 'a', refreshToken: 'r', expiresAt: 1 } };
    expect(loadCreds(st)).toBeUndefined();
    saveCreds(c, st); expect(loadCreds(st)).toEqual(c);
    mem.set('lumet.cloud', '{oops'); expect(loadCreds(st)).toBeUndefined();
    saveCreds(c, st); clearCreds(st); expect(loadCreds(st)).toBeUndefined();
  });
});

describe('CloudSync', () => {
  const creds: CloudCreds = { email: 'a@b.c', passphrase: 'frase', session: { userId: 'u1', accessToken: 'a', refreshToken: 'r', expiresAt: 9e12 } };
  const filled: Snapshot = { accounts: [{ id: 'a' }], movements: [{ id: 'm1' }], meta: [{ id: 'lastBackup' }] };
  function setup(snap: () => Snapshot, upload = vi.fn(async () => undefined)) {
    let status: SyncStatus = {}; let saved = creds; const timers: (() => void)[] = [];
    const client = { fresh: async (s: CloudSession) => s, upload } as unknown as CloudClient;
    const sync = new CloudSync({
      client, getCreds: () => saved, saveCreds: (c) => { saved = c; }, snapshot: async () => snap(),
      loadStatus: () => status, saveStatus: (s) => { status = s; }, now: () => new Date('2026-11-13T10:00:00Z'),
      setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => { timers.pop(); }, encrypt: async (p) => `ENC(${p.length})`,
    });
    return { sync, upload, timers, status: () => status };
  }
  it('debounces: many changes, one timer, one upload', async () => {
    const t = setup(() => filled);
    t.sync.schedule(); t.sync.schedule(); t.sync.schedule();
    expect(t.timers).toHaveLength(1);
    t.timers[0]!(); await t.sync.flush();
    expect(t.upload).toHaveBeenCalledTimes(1);
    expect(t.status().lastOkAt).toBe('2026-11-13T10:00:00.000Z');
    expect(DEBOUNCE_MS).toBeGreaterThan(0);
  });
  it('skips unchanged data, uploads when it changes, ignores meta noise', async () => {
    let snap = filled; const t = setup(() => snap);
    await t.sync.flush(); await t.sync.flush(); expect(t.upload).toHaveBeenCalledTimes(1);
    snap = { ...filled, meta: [{ id: 'lastBackup', at: 'x' } as never] }; await t.sync.flush(); expect(t.upload).toHaveBeenCalledTimes(1);
    snap = { ...filled, movements: [{ id: 'm1' }, { id: 'm2' }] }; await t.sync.flush(); expect(t.upload).toHaveBeenCalledTimes(2);
  });
  it('never uploads an empty database', async () => {
    const t = setup(() => ({ accounts: [], movements: [] }));
    expect(await t.sync.flush(true)).toBe(false); expect(t.upload).not.toHaveBeenCalled();
  });
  it('records the failure, keeps the last success, and retries on the next change', async () => {
    const up = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new CloudError('server', 'No se pudo subir el respaldo (500)')).mockResolvedValue(undefined);
    let snap = filled; const t = setup(() => snap, up);
    await t.sync.flush();
    snap = { ...filled, movements: [{ id: 'm1' }, { id: 'm2' }] };
    expect(await t.sync.flush()).toBe(false);
    expect(t.status()).toMatchObject({ error: 'No se pudo subir el respaldo (500)', lastOkAt: '2026-11-13T10:00:00.000Z' });
    expect(await t.sync.flush()).toBe(true); expect(t.status().error).toBeUndefined();
  });
  it('being offline is a quiet pending state, not an error; the next success clears it', async () => {
    const up = vi.fn().mockRejectedValueOnce(new CloudError('network', 'Sin conexión con la nube')).mockResolvedValue(undefined);
    const t = setup(() => filled, up);
    expect(await t.sync.flush()).toBe(false);
    expect(t.status()).toMatchObject({ pending: true }); expect(t.status().error).toBeUndefined();
    expect(await t.sync.flush()).toBe(true);
    expect(t.status().pending).toBeUndefined();
  });
  it('does nothing without credentials', async () => {
    const t = setup(() => filled); const s2 = new CloudSync({ ...(t.sync as any).d, getCreds: () => undefined });
    s2.schedule(); expect(t.timers).toHaveLength(0); expect(await s2.flush()).toBe(false);
  });
  it('the uploaded payload decrypts back to the same backup (full path)', async () => {
    let sent = ''; const client = { fresh: async (s: CloudSession) => s, upload: async (_s: unknown, p: string) => { sent = p; }, download: async () => ({ payload: sent, updatedAt: 'T' }) } as unknown as CloudClient;
    const sync = new CloudSync({ client, getCreds: () => creds, saveCreds() {}, snapshot: async () => filled, loadStatus: () => ({}), saveStatus() {} });
    await sync.flush();
    expect(sent).not.toContain('m1');
    const got = await fetchCloudBackup(client, creds);
    expect(got?.file.data['movements']).toEqual([{ id: 'm1' }]);
    await expect(fetchCloudBackup(client, { ...creds, passphrase: 'otra' })).rejects.toMatchObject({ code: 'bad-passphrase' });
  });
});
